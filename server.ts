import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { WebSocket, WebSocketServer } from 'ws';
import { GoogleGenAI, Type } from '@google/genai';
import QRCode from 'qrcode';
import { createServer as createViteServer } from 'vite';

import { MarketEngine } from './server/marketEngine';
import { VaultStore, type StoredUser } from './server/store';
import {
  buildTotpUri,
  encryptSecret,
  generateTotpSecret,
  maskApiKey,
  signSessionToken,
  verifyPassword,
  verifySessionToken,
  verifyTotpCode,
} from './server/security';
import { evaluateAlertCondition } from './server/alertEvaluator';
import {
  cancelBinanceSpotOrder,
  fetchBinanceAccountBalances,
  fetchBinanceKlines,
  fetchBinanceOpenOrders,
  mapSymbolToBinance,
  placeBinanceSpotOrder,
} from './server/binance';
import {
  closeCapitalPosition,
  createCapitalSession,
  fetchCapitalAccountSnapshot,
  fetchCapitalMarketsQuotes,
  fetchCapitalPrices,
  placeCapitalOrder,
  type CapitalCredentials,
} from './server/capital';
import {
  getVapidPublicKey,
  isValidPushSubscription,
  sendPushNotificationToSubscriptions,
  type PushSignalPayload,
} from './server/push';
import { computeTechnicalSnapshot } from './src/lib/indicators';
import { runBacktest } from './src/lib/backtest';
import type {
  AIRecommendation,
  AlertIndicator,
  AlertOperator,
  AssetSignal,
  BacktestConfig,
  ExchangeConnection,
  MarketAlert,
  OrderSide,
  OrderType,
  Timeframe,
} from './src/lib/types';

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

interface AuthedRequest extends Request {
  auth?: {
    user: StoredUser;
    deviceId: string;
  };
}

const market = new MarketEngine();
const store = new VaultStore();

// Track active WebSocket clients per userId
const wsClientsByUser = new Map<string, Set<{ ws: WebSocket; deviceId: string }>>();
const pendingBiometricChallenges = new Map<string, { challenge: string; userId: string; exp: number }>();

function broadcastToUser(userId: string, event: string, data: unknown) {
  const set = wsClientsByUser.get(userId);
  if (!set) return;
  const payload = JSON.stringify({ event, data });
  for (const client of set) {
    if (client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(payload);
    }
  }
}

function broadcastMarketTicks(assets: ReturnType<MarketEngine['getAssets']>) {
  const payload = JSON.stringify({ event: 'market:tick', data: assets });
  for (const set of wsClientsByUser.values()) {
    for (const client of set) {
      if (client.ws.readyState === WebSocket.OPEN) {
        client.ws.send(payload);
      }
    }
  }
}

function broadcastMarketSignals(signals: AssetSignal[]) {
  const payload = JSON.stringify({ event: 'market:signals', data: signals });
  for (const set of wsClientsByUser.values()) {
    for (const client of set) {
      if (client.ws.readyState === WebSocket.OPEN) {
        client.ws.send(payload);
      }
    }
  }
}

let lastCapitalQuoteSyncAt = 0;
async function syncCapitalQuotesSafe(creds: CapitalCredentials, force = false): Promise<void> {
  if (!force && Date.now() - lastCapitalQuoteSyncAt < 10_000) return;
  lastCapitalQuoteSyncAt = Date.now();
  try {
    const quotes = await fetchCapitalMarketsQuotes(creds);
    if (quotes.length === 0) return;
    const updated = market.applyExternalMarketQuotes(
      quotes.map((q) => ({
        symbol: q.symbol,
        price: q.mid,
        high: q.high,
        low: q.low,
        changePct: q.changePct,
      })),
      creds.mode === 'Live' ? 'Capital.com Live' : 'Capital.com Demo',
    );
    if (updated) {
      broadcastMarketTicks(market.getAssets());
      broadcastMarketSignals(market.getSignals('1H'));
    }
  } catch {
    // Non-blocking quote sync
  }
}

function dispatchNativePushToUser(user: StoredUser, payload: PushSignalPayload): void {
  const subs = user.pushSubscriptions;
  if (!subs || subs.length === 0) return;
  void sendPushNotificationToSubscriptions(subs, payload).then(({ expiredEndpoints }) => {
    if (expiredEndpoints.length > 0) {
      store.pruneExpiredPushSubscriptions(user.userId, expiredEndpoints);
    }
  });
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Sesión requerida. Inicia sesión para continuar.' });
    return;
  }
  const token = authHeader.slice(7).trim();
  const payload = verifySessionToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Token de sesión inválido o expirado.' });
    return;
  }
  const user = store.getUserById(payload.userId);
  if (!user) {
    res.status(401).json({ error: 'Usuario no encontrado.' });
    return;
  }
  req.auth = { user, deviceId: payload.deviceId };
  next();
}

function requireUnlocked(req: AuthedRequest, res: Response, next: NextFunction) {
  if (req.auth?.user.vaultLocked) {
    res.status(423).json({ error: 'La bóveda está bloqueada. Verifica tu identidad para operar.' });
    return;
  }
  next();
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // Health
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', time: Date.now() });
  });

  // Public Market Routes
  app.get('/api/market/assets', (_req, res) => {
    res.json({ assets: market.getAssets() });
  });

  app.get('/api/market/signals', (req, res) => {
    const tf = (req.query.timeframe as Timeframe) || '1H';
    const validTf: Timeframe[] = ['1m', '5m', '15m', '1H', '1D'];
    const timeframe: Timeframe = validTf.includes(tf) ? tf : '1H';
    res.json({ timeframe, signals: market.getSignals(timeframe) });
  });

  app.get('/api/market/candles/:symbol', async (req, res) => {
    const symbol = decodeURIComponent(req.params.symbol);
    const timeframe = (req.query.timeframe as Timeframe) || '1H';
    const validTf: Timeframe[] = ['1m', '5m', '15m', '1H', '1D'];
    if (!validTf.includes(timeframe)) {
      res.status(400).json({ error: 'Temporalidad inválida.' });
      return;
    }
    const asset = market.getAsset(symbol);
    if (!asset) {
      res.status(404).json({ error: 'Activo no encontrado.' });
      return;
    }

    let loadedCapital = false;
    const authHeader = req.headers.authorization;
    if (authHeader?.startsWith('Bearer ')) {
      const tokenPayload = verifySessionToken(authHeader.slice(7).trim());
      if (tokenPayload) {
        const user = store.getUserById(tokenPayload.userId);
        const capEx = user?.exchanges.find((e) => e.provider === 'Capital.com');
        if (user && capEx) {
          const creds = store.getDecryptedExchangeCredentials(user.userId, capEx.id);
          if (creds?.identifier) {
            try {
              const capCandles = await fetchCapitalPrices(
                {
                  apiKey: creds.apiKey,
                  identifier: creds.identifier,
                  apiPassword: creds.apiSecret,
                  mode: capEx.mode,
                },
                symbol,
                timeframe,
                160,
              );
              if (capCandles.length > 0) {
                market.setExternalCandles(
                  symbol,
                  timeframe,
                  capCandles,
                  capEx.mode === 'Live' ? 'Capital.com Live' : 'Capital.com Demo',
                );
                loadedCapital = true;
              }
            } catch {
              // Fall back cleanly if Capital.com price endpoint rejects an asset or times out
            }
          }
        }
      }
    }

    if (!loadedCapital && mapSymbolToBinance(symbol)) {
      const preferMode = req.query.mode === 'Live' ? 'Live' : 'Paper';
      const tryModes: Array<'Paper' | 'Live'> =
        preferMode === 'Live' ? ['Live', 'Paper'] : ['Paper', 'Live'];
      for (const mode of tryModes) {
        try {
          const liveCandles = await fetchBinanceKlines(symbol, timeframe, mode, 160);
          if (liveCandles.length > 0) {
            market.setExternalCandles(
              symbol,
              timeframe,
              liveCandles,
              mode === 'Live' ? 'Binance Live' : 'Binance Testnet',
            );
            break;
          }
        } catch {
          // Try next endpoint or fall back to cached candles
        }
      }
    }

    const updatedAsset = market.getAsset(symbol) ?? asset;
    const candles = market.getCandles(symbol, timeframe, 160);
    const snapshot = computeTechnicalSnapshot(candles);
    res.json({ asset: updatedAsset, timeframe, candles, snapshot });
  });

  app.get('/api/news', (req, res) => {
    const symbol = typeof req.query.symbol === 'string' ? req.query.symbol : 'ALL';
    res.json({ news: market.getNews(symbol) });
  });

  app.post('/api/backtest', (req, res) => {
    const body = req.body as Partial<BacktestConfig>;
    const symbol = typeof body.symbol === 'string' ? body.symbol : 'NVDA';
    const timeframe: Timeframe =
      body.timeframe && ['1m', '5m', '15m', '1H', '1D'].includes(body.timeframe)
        ? body.timeframe
        : '1H';
    const strategy = body.strategy || 'ema_crossover';
    const initialCapital = Number(body.initialCapital) || 10000;
    const positionSizePct = Number(body.positionSizePct) || 50;
    const stopLossPct = Number(body.stopLossPct) || 4;
    const takeProfitPct = Number(body.takeProfitPct) || 8;
    const commissionPct = Number(body.commissionPct) >= 0 ? Number(body.commissionPct) : 0.1;
    const candleCount = Math.min(240, Math.max(60, Number(body.candleCount) || 160));

    if (initialCapital < 100 || initialCapital > 10_000_000) {
      res.status(400).json({ error: 'Capital inicial debe estar entre $100 y $10,000,000.' });
      return;
    }

    const candles = market.getCandles(symbol, timeframe, candleCount);
    if (candles.length < 40) {
      res.status(404).json({ error: 'No hay suficientes velas históricas para este activo.' });
      return;
    }

    const result = runBacktest(candles, {
      symbol,
      timeframe,
      strategy,
      initialCapital,
      positionSizePct,
      stopLossPct,
      takeProfitPct,
      commissionPct,
      candleCount,
    });
    res.json({ result });
  });

  // Auth Routes
  app.post('/api/auth/demo', (req, res) => {
    const demo = store.ensureDemoUser();
    const deviceId =
      typeof req.body?.deviceId === 'string' && req.body.deviceId.trim()
        ? req.body.deviceId.trim().slice(0, 48)
        : `dev-${crypto.randomUUID().slice(0, 8)}`;
    const deviceName =
      typeof req.body?.deviceName === 'string' && req.body.deviceName.trim()
        ? req.body.deviceName.trim().slice(0, 60)
        : 'Navegador Web';
    const platform =
      typeof req.body?.platform === 'string' && req.body.platform.trim()
        ? req.body.platform.trim().slice(0, 40)
        : 'Desktop';

    store.upsertDevice(demo.userId, {
      id: deviceId,
      name: deviceName,
      platform,
      lastActiveAt: Date.now(),
      online: true,
    });

    const token = signSessionToken({ userId: demo.userId, deviceId });
    res.json({
      token,
      deviceId,
      workspace: store.toPublicWorkspace(demo),
    });
  });

  app.post('/api/auth/register', (req, res) => {
    const { email, displayName, password, deviceName, platform } = req.body as {
      email?: string;
      displayName?: string;
      password?: string;
      deviceName?: string;
      platform?: string;
    };

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Ingresa un correo electrónico válido.' });
      return;
    }
    if (!password || password.length < 8) {
      res.status(400).json({ error: 'La contraseña debe tener al menos 8 caracteres.' });
      return;
    }
    if (store.getUserByEmail(email)) {
      res.status(409).json({ error: 'Ya existe una cuenta registrada con este correo.' });
      return;
    }

    const user = store.createUser(email, displayName || '', password);
    const deviceId = `dev-${crypto.randomUUID().slice(0, 8)}`;
    store.upsertDevice(user.userId, {
      id: deviceId,
      name: deviceName?.slice(0, 60) || 'Dispositivo Principal',
      platform: platform?.slice(0, 40) || 'Web',
      lastActiveAt: Date.now(),
      online: true,
    });

    const token = signSessionToken({ userId: user.userId, deviceId });
    res.status(201).json({
      token,
      deviceId,
      workspace: store.toPublicWorkspace(user),
    });
  });

  app.post('/api/auth/login', (req, res) => {
    const { email, password, totpCode, deviceName, platform } = req.body as {
      email?: string;
      password?: string;
      totpCode?: string;
      deviceName?: string;
      platform?: string;
    };

    if (!email || !password) {
      res.status(400).json({ error: 'Correo y contraseña requeridos.' });
      return;
    }

    const user = store.getUserByEmail(email);
    if (!user || !user.passwordHash || !verifyPassword(password, user.passwordHash)) {
      res.status(401).json({ error: 'Credenciales inválidas.' });
      return;
    }

    if (user.twoFactorEnabled && user.totpSecret) {
      if (!totpCode) {
        res.status(200).json({ requires2FA: true });
        return;
      }
      if (!verifyTotpCode(user.totpSecret, totpCode)) {
        res.status(401).json({ error: 'Código 2FA de 6 dígitos incorrecto.' });
        return;
      }
    }

    const deviceId = `dev-${crypto.randomUUID().slice(0, 8)}`;
    store.upsertDevice(user.userId, {
      id: deviceId,
      name: deviceName?.slice(0, 60) || 'Dispositivo Verificado',
      platform: platform?.slice(0, 40) || 'Web',
      lastActiveAt: Date.now(),
      online: true,
    });

    const token = signSessionToken({ userId: user.userId, deviceId });
    res.json({
      token,
      deviceId,
      workspace: store.toPublicWorkspace(user),
    });
  });

  // Protected Workspace Routes
  app.get('/api/workspace', requireAuth, (req: AuthedRequest, res) => {
    res.json({ workspace: store.toPublicWorkspace(req.auth!.user) });
  });

  app.post('/api/user/preferences', requireAuth, (req: AuthedRequest, res) => {
    const user = req.auth!.user;
    const { theme, riskProfile, autoSignalsEnabled } = req.body as {
      theme?: 'dark' | 'light';
      riskProfile?: 'Conservador' | 'Moderado' | 'Agresivo';
      autoSignalsEnabled?: boolean;
    };

    if (theme === 'dark' || theme === 'light') {
      user.theme = theme;
    }
    if (riskProfile && ['Conservador', 'Moderado', 'Agresivo'].includes(riskProfile)) {
      user.riskProfile = riskProfile;
    }
    if (typeof autoSignalsEnabled === 'boolean') {
      user.autoSignalsEnabled = autoSignalsEnabled;
    }
    store.save();
    const workspace = store.toPublicWorkspace(user);
    broadcastToUser(user.userId, 'workspace:sync', workspace);
    res.json({ workspace });
  });

  app.post('/api/portfolio/funds', requireAuth, requireUnlocked, (req: AuthedRequest, res) => {
    const user = req.auth!.user;
    const { action, amount, notes } = req.body as {
      action?: 'DEPOSIT' | 'WITHDRAW';
      amount?: number;
      notes?: string;
    };

    const parsedAmount = Number(amount);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0 || parsedAmount > 5_000_000) {
      res.status(400).json({ error: 'Monto inválido para movimiento de fondos.' });
      return;
    }

    if (action === 'WITHDRAW' && parsedAmount > user.cashBalance) {
      res.status(400).json({ error: 'Saldo en efectivo insuficiente para retiro.' });
      return;
    }

    if (action === 'WITHDRAW') {
      user.cashBalance -= parsedAmount;
    } else {
      user.cashBalance += parsedAmount;
    }

    user.transactions.unshift({
      id: `TX-${Math.floor(1000 + Math.random() * 9000)}`,
      timestamp: Date.now(),
      symbol: 'USD',
      type: action === 'WITHDRAW' ? 'RETIRO' : 'DEPÓSITO',
      orderType: 'TRANSFER',
      quantity: 1,
      price: parsedAmount,
      total: parsedAmount,
      fee: 0,
      exchange: 'Bóveda Bancaria',
      notes:
        notes?.trim().slice(0, 140) ||
        (action === 'WITHDRAW' ? 'Retiro verificado a cuenta destino' : 'Depósito verificado en bóveda'),
    });

    store.save();
    const workspace = store.toPublicWorkspace(user);
    broadcastToUser(user.userId, 'workspace:sync', workspace);
    res.json({ workspace });
  });

  app.post('/api/orders', requireAuth, requireUnlocked, async (req: AuthedRequest, res) => {
    const user = req.auth!.user;
    const {
      symbol,
      side,
      orderType,
      quantity,
      limitPrice,
      stopLoss,
      takeProfit,
      exchange,
      exchangeId,
    } = req.body as {
      symbol?: string;
      side?: OrderSide;
      orderType?: OrderType;
      quantity?: number;
      limitPrice?: number;
      stopLoss?: number;
      takeProfit?: number;
      exchange?: string;
      exchangeId?: string;
    };

    if (!symbol || (side !== 'BUY' && side !== 'SELL')) {
      res.status(400).json({ error: 'Parámetros de orden incompletos.' });
      return;
    }
    const asset = market.getAsset(symbol);
    if (!asset) {
      res.status(404).json({ error: 'Activo no encontrado.' });
      return;
    }

    const qty = Number(quantity);
    if (!Number.isFinite(qty) || qty <= 0) {
      res.status(400).json({ error: 'La cantidad debe ser mayor a cero.' });
      return;
    }

    const execPrice =
      orderType === 'LIMIT' && Number(limitPrice) > 0 ? Number(limitPrice) : asset.price;
    const gross = qty * execPrice;
    const fee = Number((gross * 0.0008).toFixed(2));
    const exchangeName = exchange?.trim().slice(0, 40) || asset.exchange;

    // Real Binance Spot execution (Testnet Paper or Live) when a Binance connector is selected
    if (exchangeId && exchangeId !== 'SIMULATOR') {
      const creds = store.getDecryptedExchangeCredentials(user.userId, exchangeId);
      if (!creds) {
        res.status(400).json({
          error:
            'No se pudieron descifrar las claves del exchange. Elimina y vuelve a conectar tu API en Seguridad y APIs.',
        });
        return;
      }

      if (creds.connection.provider === 'Binance') {
        if (!mapSymbolToBinance(asset.symbol)) {
          res.status(400).json({
            error: `El conector Binance Spot solo ejecuta pares cripto (BTC-USD, ETH-USD, SOL-USD, BNB-USD). Selecciona "Simulador Local" para operar ${asset.symbol}.`,
          });
          return;
        }

        try {
          const binanceOrder = await placeBinanceSpotOrder({
            apiKey: creds.apiKey,
            apiSecret: creds.apiSecret,
            mode: creds.connection.mode,
            appSymbol: asset.symbol,
            side,
            orderType: orderType || 'MARKET',
            quantity: qty,
            limitPrice: orderType === 'LIMIT' ? Number(limitPrice) : undefined,
          });

          const executedPrice = binanceOrder.avgPrice > 0 ? binanceOrder.avgPrice : execPrice;
          const executedTotal =
            binanceOrder.cummulativeQuoteQty > 0
              ? binanceOrder.cummulativeQuoteQty
              : qty * executedPrice;
          const envLabel = creds.connection.mode === 'Paper' ? 'Binance Testnet' : 'Binance Live';

          user.transactions.unshift({
            id: `BNB-${binanceOrder.orderId}`,
            timestamp: Date.now(),
            symbol: asset.symbol,
            type: side === 'BUY' ? 'COMPRA' : 'VENTA',
            orderType: orderType || 'MARKET',
            quantity: binanceOrder.executedQty > 0 ? binanceOrder.executedQty : Number(qty.toFixed(6)),
            price: Number(executedPrice.toFixed(asset.decimals)),
            total: Number(executedTotal.toFixed(2)),
            fee: Number((executedTotal * 0.001).toFixed(2)),
            exchange: `${creds.connection.label} (${envLabel})`,
            notes: `Binance Order #${binanceOrder.orderId} · Estado: ${binanceOrder.status}`,
          });

          user.notifications.unshift({
            id: `NOTIF-${crypto.randomUUID().slice(0, 6)}`,
            title: `${envLabel}: ${side === 'BUY' ? 'Compra' : 'Venta'} ${asset.symbol}`,
            message: `Orden #${binanceOrder.orderId} (${binanceOrder.status}) por ${qty} ${asset.symbol}.`,
            symbol: asset.symbol,
            severity: 'success',
            createdAt: Date.now(),
            read: false,
          });
          if (user.notifications.length > 40) user.notifications.pop();

          creds.connection.status = 'Verificado';
          creds.connection.lastSyncAt = Date.now();
          store.save();
          const workspace = store.toPublicWorkspace(user);
          broadcastToUser(user.userId, 'workspace:sync', workspace);
          res.json({ workspace, binanceOrder });
          return;
        } catch (err: unknown) {
          const message =
            err instanceof Error ? err.message : 'Error ejecutando la orden en Binance.';
          res.status(400).json({ error: message });
          return;
        }
      }

      if (creds.connection.provider === 'Capital.com') {
        if (!creds.identifier) {
          res.status(400).json({
            error: 'Falta el correo de inicio de sesión (identifier) de Capital.com. Revoca y vuelve a conectar el broker.',
          });
          return;
        }

        try {
          const capitalOrder = await placeCapitalOrder(
            {
              apiKey: creds.apiKey,
              identifier: creds.identifier,
              apiPassword: creds.apiSecret,
              mode: creds.connection.mode,
            },
            {
              appSymbol: asset.symbol,
              side,
              orderType: orderType || 'MARKET',
              quantity: qty,
              limitPrice: orderType !== 'MARKET' ? Number(limitPrice) : undefined,
              stopLoss: Number(stopLoss) > 0 ? Number(stopLoss) : undefined,
              takeProfit: Number(takeProfit) > 0 ? Number(takeProfit) : undefined,
            },
          );

          const envLabel = creds.connection.mode === 'Paper' ? 'Capital.com Demo' : 'Capital.com Live';

          user.transactions.unshift({
            id: `CAP-${capitalOrder.dealReference.slice(0, 8)}`,
            timestamp: Date.now(),
            symbol: asset.symbol,
            type: side === 'BUY' ? 'COMPRA' : 'VENTA',
            orderType: orderType || 'MARKET',
            quantity: capitalOrder.size,
            price: Number(execPrice.toFixed(asset.decimals)),
            total: Number((capitalOrder.size * execPrice).toFixed(2)),
            fee: 0,
            exchange: `${creds.connection.label} (${envLabel})`,
            notes: `Capital.com Ref: ${capitalOrder.dealReference} · Epic: ${capitalOrder.epic}`,
          });

          user.notifications.unshift({
            id: `NOTIF-${crypto.randomUUID().slice(0, 6)}`,
            title: `${envLabel}: ${side === 'BUY' ? 'Compra' : 'Venta'} ${asset.symbol}`,
            message: `Posición enviada (${capitalOrder.size} ${capitalOrder.epic}) · Ref ${capitalOrder.dealReference}.`,
            symbol: asset.symbol,
            severity: 'success',
            createdAt: Date.now(),
            read: false,
          });
          if (user.notifications.length > 40) user.notifications.pop();

          creds.connection.status = 'Verificado';
          creds.connection.lastSyncAt = Date.now();
          store.save();
          const workspace = store.toPublicWorkspace(user);
          broadcastToUser(user.userId, 'workspace:sync', workspace);
          res.json({ workspace, capitalOrder });
          return;
        } catch (err: unknown) {
          const message =
            err instanceof Error ? err.message : 'Error ejecutando la operación en Capital.com.';
          res.status(400).json({ error: message });
          return;
        }
      }
    }

    if (side === 'BUY') {
      const totalCost = gross + fee;
      if (totalCost > user.cashBalance) {
        res.status(400).json({
          error: `Efectivo insuficiente. Requieres $${totalCost.toFixed(2)} USD y dispones de $${user.cashBalance.toFixed(2)} USD.`,
        });
        return;
      }

      user.cashBalance -= totalCost;
      const existing = user.positions.find((p) => p.symbol === asset.symbol);
      if (existing) {
        const newQty = existing.quantity + qty;
        existing.avgEntryPrice = Number(
          ((existing.avgEntryPrice * existing.quantity + gross) / newQty).toFixed(asset.decimals),
        );
        existing.quantity = Number(newQty.toFixed(6));
        if (Number(stopLoss) > 0) existing.stopLoss = Number(stopLoss);
        if (Number(takeProfit) > 0) existing.takeProfit = Number(takeProfit);
        existing.updatedAt = Date.now();
      } else {
        user.positions.unshift({
          symbol: asset.symbol,
          name: asset.name,
          category: asset.category,
          quantity: Number(qty.toFixed(6)),
          avgEntryPrice: execPrice,
          stopLoss: Number(stopLoss) > 0 ? Number(stopLoss) : undefined,
          takeProfit: Number(takeProfit) > 0 ? Number(takeProfit) : undefined,
          exchangeSource: exchangeName,
          updatedAt: Date.now(),
        });
      }

      user.transactions.unshift({
        id: `TX-${Math.floor(1000 + Math.random() * 9000)}`,
        timestamp: Date.now(),
        symbol: asset.symbol,
        type: 'COMPRA',
        orderType: orderType || 'MARKET',
        quantity: Number(qty.toFixed(6)),
        price: execPrice,
        total: Number(gross.toFixed(2)),
        fee,
        exchange: exchangeName,
        notes: `Orden ${orderType || 'MARKET'} ejecutada`,
      });
    } else {
      const existingIdx = user.positions.findIndex((p) => p.symbol === asset.symbol);
      if (existingIdx < 0) {
        res.status(400).json({ error: `No tienes posición abierta en ${asset.symbol} para vender.` });
        return;
      }
      const pos = user.positions[existingIdx];
      if (qty > pos.quantity + 1e-8) {
        res.status(400).json({
          error: `Cantidad supera tu tenencia actual (${pos.quantity} ${asset.symbol}).`,
        });
        return;
      }

      const netProceeds = gross - fee;
      const realizedPnl = Number(((execPrice - pos.avgEntryPrice) * qty - fee).toFixed(2));
      user.cashBalance += netProceeds;

      const remaining = Number((pos.quantity - qty).toFixed(6));
      if (remaining <= 0.000001) {
        user.positions.splice(existingIdx, 1);
      } else {
        pos.quantity = remaining;
        pos.updatedAt = Date.now();
      }

      user.transactions.unshift({
        id: `TX-${Math.floor(1000 + Math.random() * 9000)}`,
        timestamp: Date.now(),
        symbol: asset.symbol,
        type: 'VENTA',
        orderType: orderType || 'MARKET',
        quantity: Number(qty.toFixed(6)),
        price: execPrice,
        total: Number(gross.toFixed(2)),
        fee,
        pnl: realizedPnl,
        exchange: exchangeName,
        notes: `Venta ${orderType || 'MARKET'} ejecutada`,
      });
    }

    user.notifications.unshift({
      id: `NOTIF-${crypto.randomUUID().slice(0, 6)}`,
      title: `Orden ejecutada: ${side === 'BUY' ? 'Compra' : 'Venta'} ${asset.symbol}`,
      message: `${qty} ${asset.symbol} a $${execPrice.toFixed(asset.decimals)} vía ${exchangeName}.`,
      symbol: asset.symbol,
      severity: 'success',
      createdAt: Date.now(),
      read: false,
    });
    if (user.notifications.length > 40) user.notifications.pop();

    store.save();
    const workspace = store.toPublicWorkspace(user);
    broadcastToUser(user.userId, 'workspace:sync', workspace);
    res.json({ workspace });
  });

  // Market Alerts Routes
  app.post('/api/alerts', requireAuth, (req: AuthedRequest, res) => {
    const user = req.auth!.user;
    const { symbol, indicator, operator, threshold } = req.body as {
      symbol?: string;
      indicator?: AlertIndicator;
      operator?: AlertOperator;
      threshold?: number;
    };

    if (!symbol || !market.getAsset(symbol)) {
      res.status(400).json({ error: 'Activo inválido para la alerta.' });
      return;
    }
    const validIndicators: AlertIndicator[] = ['PRICE', 'RSI', 'EMA20_CROSS', 'MACD_CROSS', 'CHANGE_PCT'];
    const validOperators: AlertOperator[] = ['ABOVE', 'BELOW', 'CROSS_UP', 'CROSS_DOWN'];
    if (!indicator || !validIndicators.includes(indicator) || !operator || !validOperators.includes(operator)) {
      res.status(400).json({ error: 'Indicador u operador inválido.' });
      return;
    }
    const numThreshold = Number(threshold);
    if (!Number.isFinite(numThreshold)) {
      res.status(400).json({ error: 'Valor umbral inválido.' });
      return;
    }

    const newAlert: MarketAlert = {
      id: `ALT-${crypto.randomUUID().slice(0, 6).toUpperCase()}`,
      symbol,
      indicator,
      operator,
      threshold: numThreshold,
      active: true,
      triggeredCount: 0,
      createdAt: Date.now(),
      channel: 'App + Push',
    };

    user.alerts.unshift(newAlert);
    // Immediately evaluate once so user gets instant feedback if condition already holds
    const asset = market.getAsset(symbol)!;
    const candles = market.getCandles(symbol, '1H', 100);
    const check = evaluateAlertCondition(newAlert, asset, candles);
    if (check.triggered && check.reason) {
      newAlert.triggeredCount += 1;
      newAlert.lastTriggeredAt = Date.now();
      const notif = {
        id: `NOTIF-${crypto.randomUUID().slice(0, 6)}`,
        title: `Alerta activada: ${symbol}`,
        message: check.reason,
        symbol,
        severity: 'alert' as const,
        createdAt: Date.now(),
        read: false,
      };
      user.notifications.unshift(notif);
      broadcastToUser(user.userId, 'notification:new', notif);
      dispatchNativePushToUser(user, notif);
    }

    store.save();
    const workspace = store.toPublicWorkspace(user);
    broadcastToUser(user.userId, 'workspace:sync', workspace);
    res.status(201).json({ workspace, alert: newAlert });
  });

  app.patch('/api/alerts/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = req.auth!.user;
    const alert = user.alerts.find((a) => a.id === req.params.id);
    if (!alert) {
      res.status(404).json({ error: 'Alerta no encontrada.' });
      return;
    }
    if (typeof req.body?.active === 'boolean') {
      alert.active = req.body.active;
    }
    store.save();
    const workspace = store.toPublicWorkspace(user);
    broadcastToUser(user.userId, 'workspace:sync', workspace);
    res.json({ workspace });
  });

  app.delete('/api/alerts/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = req.auth!.user;
    user.alerts = user.alerts.filter((a) => a.id !== req.params.id);
    store.save();
    const workspace = store.toPublicWorkspace(user);
    broadcastToUser(user.userId, 'workspace:sync', workspace);
    res.json({ workspace });
  });

  app.post('/api/notifications/read', requireAuth, (req: AuthedRequest, res) => {
    const user = req.auth!.user;
    user.notifications.forEach((n) => {
      n.read = true;
    });
    store.save();
    const workspace = store.toPublicWorkspace(user);
    broadcastToUser(user.userId, 'workspace:sync', workspace);
    res.json({ workspace });
  });

  // Web Push Notifications (Service Worker + VAPID)
  app.get('/api/push/vapid-public-key', requireAuth, (_req, res) => {
    res.json({ publicKey: getVapidPublicKey() });
  });

  app.post('/api/push/subscribe', requireAuth, (req: AuthedRequest, res) => {
    const user = req.auth!.user;
    const subscription = (req.body as { subscription?: unknown })?.subscription;
    if (!isValidPushSubscription(subscription)) {
      res.status(400).json({ error: 'Suscripción Push inválida.' });
      return;
    }

    store.upsertPushSubscription(user.userId, {
      endpoint: subscription.endpoint,
      keys: subscription.keys,
      userAgent: String(req.headers['user-agent'] || '').slice(0, 120),
      createdAt: Date.now(),
    });
    res.status(201).json({ ok: true, count: user.pushSubscriptions?.length ?? 1 });
  });

  app.post('/api/push/unsubscribe', requireAuth, (req: AuthedRequest, res) => {
    const user = req.auth!.user;
    const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint : '';
    if (endpoint) {
      store.removePushSubscription(user.userId, endpoint);
    }
    res.json({ ok: true, count: user.pushSubscriptions?.length ?? 0 });
  });

  app.post('/api/push/test', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.auth!.user;
    const topSignal = market.getSignals('1H')[0];
    const testPayload: PushSignalPayload = {
      id: `PUSH-TEST-${crypto.randomUUID().slice(0, 6)}`,
      title: topSignal
        ? `Señal de prueba: ${topSignal.action} ${topSignal.symbol}`
        : 'Alerta de prueba Vértice Bursátil',
      message: topSignal
        ? `Confianza ${topSignal.confidence}% · Entrada $${topSignal.suggestedEntry.toFixed(topSignal.decimals)} · SL $${topSignal.suggestedStopLoss.toFixed(topSignal.decimals)} · TP $${topSignal.suggestedTakeProfit.toFixed(topSignal.decimals)}`
        : 'Las notificaciones push en segundo plano están activas.',
      symbol: topSignal?.symbol || 'NVDA',
      severity: 'info',
    };

    const subs = user.pushSubscriptions ?? [];
    let sent = 0;
    if (subs.length > 0) {
      const result = await sendPushNotificationToSubscriptions(subs, testPayload);
      sent = result.sent;
      if (result.expiredEndpoints.length > 0) {
        store.pruneExpiredPushSubscriptions(user.userId, result.expiredEndpoints);
      }
    }
    res.json({ ok: true, sent, notification: testPayload });
  });

  // External Exchange API Connectors (Encrypted at rest)
  app.post('/api/exchanges', requireAuth, requireUnlocked, async (req: AuthedRequest, res) => {
    const user = req.auth!.user;
    const { provider, label, mode, apiKey, apiSecret, identifier } = req.body as {
      provider?: ExchangeConnection['provider'];
      label?: string;
      mode?: 'Live' | 'Paper';
      apiKey?: string;
      apiSecret?: string;
      identifier?: string;
    };

    const validProviders: ExchangeConnection['provider'][] = [
      'Capital.com',
      'Binance',
      'Interactive Brokers',
      'Alpaca',
      'Coinbase Pro',
      'Kraken',
    ];
    if (!provider || !validProviders.includes(provider)) {
      res.status(400).json({ error: 'Proveedor de exchange o broker inválido.' });
      return;
    }
    if (!apiKey || apiKey.trim().length < 6 || !apiSecret || apiSecret.trim().length < 6) {
      res.status(400).json({ error: 'API Key y Contraseña/Secret deben tener al menos 6 caracteres.' });
      return;
    }

    const cleanMode: 'Live' | 'Paper' = mode === 'Live' ? 'Live' : 'Paper';
    const cleanKey = apiKey.trim();
    const cleanSecret = apiSecret.trim();
    const cleanIdentifier = identifier?.trim() || '';

    if (provider === 'Capital.com' && !cleanIdentifier) {
      res.status(400).json({
        error: 'Para conectar Capital.com ingresa también tu correo de acceso (Identifier).',
      });
      return;
    }

    let status: ExchangeConnection['status'] = 'Conectado';
    let message = `API de ${provider} cifrada con AES-256-GCM y vinculada.`;

    if (provider === 'Capital.com') {
      try {
        await createCapitalSession({
          apiKey: cleanKey,
          identifier: cleanIdentifier,
          apiPassword: cleanSecret,
          mode: cleanMode,
        });
        const snap = await fetchCapitalAccountSnapshot({
          apiKey: cleanKey,
          identifier: cleanIdentifier,
          apiPassword: cleanSecret,
          mode: cleanMode,
        });
        void syncCapitalQuotesSafe(
          {
            apiKey: cleanKey,
            identifier: cleanIdentifier,
            apiPassword: cleanSecret,
            mode: cleanMode,
          },
          true,
        );
        status = 'Verificado';
        const acc = snap.accounts.find((a) => a.preferred) || snap.accounts[0];
        const envName = cleanMode === 'Paper' ? 'Capital.com Demo' : 'Capital.com Live (Real)';
        message = acc
          ? `${envName} verificado. Cuenta ${acc.accountName}: ${acc.available.toFixed(2)} ${acc.currency} disponibles.`
          : `${envName} verificado correctamente.`;
      } catch (err: unknown) {
        res.status(400).json({
          error:
            err instanceof Error
              ? err.message
              : 'No se pudo autenticar contra Capital.com.',
        });
        return;
      }
    } else if (provider === 'Binance') {
      try {
        const balances = await fetchBinanceAccountBalances(cleanKey, cleanSecret, cleanMode);
        status = 'Verificado';
        const usdt = balances.find((b) => b.asset === 'USDT');
        const envName = cleanMode === 'Paper' ? 'Binance Spot Testnet (Demo)' : 'Binance Spot Live (Real)';
        message = `${envName} verificado correctamente. Saldo USDT disponible: ${(usdt?.free ?? 0).toFixed(2)}.`;
      } catch (err: unknown) {
        const msg =
          err instanceof Error
            ? err.message
            : 'No se pudo autenticar contra Binance. Verifica tu API Key, API Secret y entorno (Paper/Live).';
        res.status(400).json({ error: msg });
        return;
      }
    } else {
      status = 'Verificado';
    }

    user.exchanges.unshift({
      id: `EX-${crypto.randomUUID().slice(0, 6).toUpperCase()}`,
      provider,
      label:
        label?.trim().slice(0, 40) ||
        `${provider} ${cleanMode === 'Paper' ? 'Demo' : 'Real'}`,
      mode: cleanMode,
      maskedKey: maskApiKey(cleanKey),
      encryptedApiKey: encryptSecret(cleanKey),
      encryptedApiSecret: encryptSecret(cleanSecret),
      ...(cleanIdentifier ? { encryptedIdentifier: encryptSecret(cleanIdentifier) } : {}),
      status,
      lastSyncAt: Date.now(),
      autoSync: true,
    });

    store.save();
    const workspace = store.toPublicWorkspace(user);
    broadcastToUser(user.userId, 'workspace:sync', workspace);
    res.status(201).json({ workspace, message });
  });

  app.post('/api/exchanges/:id/test', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.auth!.user;
    const ex = user.exchanges.find((e) => e.id === req.params.id);
    if (!ex) {
      res.status(404).json({ error: 'Conector no encontrado.' });
      return;
    }

    if (ex.provider === 'Capital.com') {
      const creds = store.getDecryptedExchangeCredentials(user.userId, ex.id);
      if (!creds || !creds.identifier) {
        ex.status = 'Error';
        store.save();
        res.status(400).json({
          error:
            'No se pudieron descifrar las credenciales tras reiniciar el servidor. Revoca y vuelve a conectar Capital.com.',
        });
        return;
      }
      try {
        const snap = await fetchCapitalAccountSnapshot({
          apiKey: creds.apiKey,
          identifier: creds.identifier,
          apiPassword: creds.apiSecret,
          mode: ex.mode,
        });
        ex.status = 'Verificado';
        ex.lastSyncAt = Date.now();
        store.save();
        const workspace = store.toPublicWorkspace(user);
        broadcastToUser(user.userId, 'workspace:sync', workspace);
        const acc = snap.accounts.find((a) => a.preferred) || snap.accounts[0];
        res.json({
          workspace,
          message: acc
            ? `Conexión verificada con Capital.com ${ex.mode === 'Paper' ? 'Demo' : 'Live'}. Disponible: ${acc.available.toFixed(2)} ${acc.currency}.`
            : `Conexión verificada con Capital.com ${ex.mode === 'Paper' ? 'Demo' : 'Live'}.`,
        });
        return;
      } catch (err: unknown) {
        ex.status = 'Error';
        store.save();
        const workspace = store.toPublicWorkspace(user);
        broadcastToUser(user.userId, 'workspace:sync', workspace);
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Fallo al verificar credenciales con Capital.com.',
        });
        return;
      }
    }

    if (ex.provider === 'Binance') {
      const creds = store.getDecryptedExchangeCredentials(user.userId, ex.id);
      if (!creds) {
        ex.status = 'Error';
        store.save();
        res.status(400).json({
          error:
            'No se pudieron descifrar las claves tras reiniciar el servidor. Revoca este conector y vuelve a ingresar tus claves.',
        });
        return;
      }
      try {
        const balances = await fetchBinanceAccountBalances(creds.apiKey, creds.apiSecret, ex.mode);
        ex.status = 'Verificado';
        ex.lastSyncAt = Date.now();
        store.save();
        const workspace = store.toPublicWorkspace(user);
        broadcastToUser(user.userId, 'workspace:sync', workspace);
        const usdt = balances.find((b) => b.asset === 'USDT');
        res.json({
          workspace,
          balances,
          message: `Conexión real verificada con Binance ${ex.mode === 'Paper' ? 'Testnet' : 'Live'}. USDT libre: ${(usdt?.free ?? 0).toFixed(2)}.`,
        });
        return;
      } catch (err: unknown) {
        ex.status = 'Error';
        store.save();
        const workspace = store.toPublicWorkspace(user);
        broadcastToUser(user.userId, 'workspace:sync', workspace);
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Fallo al verificar credenciales con Binance.',
        });
        return;
      }
    }

    ex.status = 'Verificado';
    ex.lastSyncAt = Date.now();
    store.save();
    const workspace = store.toPublicWorkspace(user);
    broadcastToUser(user.userId, 'workspace:sync', workspace);
    res.json({ workspace, message: `Conexión cifrada verificada con ${ex.provider}.` });
  });

  app.get('/api/binance/account', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.auth!.user;
    const requestedId = typeof req.query.exchangeId === 'string' ? req.query.exchangeId : undefined;
    const target = requestedId
      ? user.exchanges.find((e) => e.id === requestedId && e.provider === 'Binance')
      : user.exchanges.find((e) => e.provider === 'Binance');

    if (!target) {
      res.status(404).json({ error: 'No tienes una cuenta de Binance conectada.' });
      return;
    }

    const creds = store.getDecryptedExchangeCredentials(user.userId, target.id);
    if (!creds) {
      res.status(400).json({
        error:
          'Las claves de Binance no pudieron descifrarse en esta sesión. Vuelve a conectar tu API Key y Secret.',
      });
      return;
    }

    try {
      const [balances, openOrders] = await Promise.all([
        fetchBinanceAccountBalances(creds.apiKey, creds.apiSecret, target.mode),
        fetchBinanceOpenOrders(creds.apiKey, creds.apiSecret, target.mode),
      ]);
      target.status = 'Verificado';
      target.lastSyncAt = Date.now();
      store.save();
      res.json({
        exchange: {
          id: target.id,
          label: target.label,
          mode: target.mode,
          maskedKey: target.maskedKey,
          lastSyncAt: target.lastSyncAt,
        },
        balances,
        openOrders,
      });
    } catch (err: unknown) {
      target.status = 'Error';
      store.save();
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Error consultando cuenta en Binance.',
      });
    }
  });

  app.delete(
    '/api/binance/order/:symbol/:orderId',
    requireAuth,
    requireUnlocked,
    async (req: AuthedRequest, res) => {
      const user = req.auth!.user;
      const exchangeId = typeof req.query.exchangeId === 'string' ? req.query.exchangeId : undefined;
      const target = exchangeId
        ? user.exchanges.find((e) => e.id === exchangeId && e.provider === 'Binance')
        : user.exchanges.find((e) => e.provider === 'Binance');

      if (!target) {
        res.status(404).json({ error: 'Conector de Binance no encontrado.' });
        return;
      }

      const creds = store.getDecryptedExchangeCredentials(user.userId, target.id);
      if (!creds) {
        res.status(400).json({ error: 'Credenciales de Binance no disponibles.' });
        return;
      }

      const binanceSymbol = req.params.symbol.toUpperCase();
      const orderId = Number(req.params.orderId);
      if (!binanceSymbol || !Number.isFinite(orderId)) {
        res.status(400).json({ error: 'Parámetros de orden inválidos.' });
        return;
      }

      try {
        await cancelBinanceSpotOrder(
          creds.apiKey,
          creds.apiSecret,
          target.mode,
          binanceSymbol,
          orderId,
        );
        res.json({ ok: true, message: `Orden #${orderId} cancelada en Binance.` });
      } catch (err: unknown) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'No se pudo cancelar la orden en Binance.',
        });
      }
    },
  );

  app.get('/api/capital/account', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.auth!.user;
    const requestedId = typeof req.query.exchangeId === 'string' ? req.query.exchangeId : undefined;
    const target = requestedId
      ? user.exchanges.find((e) => e.id === requestedId && e.provider === 'Capital.com')
      : user.exchanges.find((e) => e.provider === 'Capital.com');

    if (!target) {
      res.status(404).json({ error: 'No tienes una cuenta de Capital.com conectada.' });
      return;
    }

    const creds = store.getDecryptedExchangeCredentials(user.userId, target.id);
    if (!creds || !creds.identifier) {
      target.status = 'Error';
      store.save();
      res.json({
        needsReconnect: true,
        error:
          'Las credenciales de Capital.com fueron guardadas en una sesión anterior y deben volver a vincularse una vez en Seguridad y APIs.',
      });
      return;
    }

    try {
      const credsPayload: CapitalCredentials = {
        apiKey: creds.apiKey,
        identifier: creds.identifier,
        apiPassword: creds.apiSecret,
        mode: target.mode,
      };
      const snap = await fetchCapitalAccountSnapshot(credsPayload);
      void syncCapitalQuotesSafe(credsPayload);
      target.status = 'Verificado';
      target.lastSyncAt = Date.now();
      store.save();
      res.json({
        exchange: {
          id: target.id,
          label: target.label,
          mode: target.mode,
          maskedKey: target.maskedKey,
          lastSyncAt: target.lastSyncAt,
        },
        ...snap,
      });
    } catch (err: unknown) {
      target.status = 'Error';
      store.save();
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Error consultando cuenta en Capital.com.',
      });
    }
  });

  app.delete(
    '/api/capital/position/:dealId',
    requireAuth,
    requireUnlocked,
    async (req: AuthedRequest, res) => {
      const user = req.auth!.user;
      const exchangeId = typeof req.query.exchangeId === 'string' ? req.query.exchangeId : undefined;
      const target = exchangeId
        ? user.exchanges.find((e) => e.id === exchangeId && e.provider === 'Capital.com')
        : user.exchanges.find((e) => e.provider === 'Capital.com');

      if (!target) {
        res.status(404).json({ error: 'Conector de Capital.com no encontrado.' });
        return;
      }

      const creds = store.getDecryptedExchangeCredentials(user.userId, target.id);
      if (!creds || !creds.identifier) {
        res.status(400).json({ error: 'Credenciales de Capital.com no disponibles.' });
        return;
      }

      try {
        await closeCapitalPosition(
          {
            apiKey: creds.apiKey,
            identifier: creds.identifier,
            apiPassword: creds.apiSecret,
            mode: target.mode,
          },
          req.params.dealId,
        );
        res.json({ ok: true, message: 'Posición cerrada en Capital.com.' });
      } catch (err: unknown) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'No se pudo cerrar la posición en Capital.com.',
        });
      }
    },
  );

  app.delete('/api/exchanges/:id', requireAuth, requireUnlocked, (req: AuthedRequest, res) => {
    const user = req.auth!.user;
    user.exchanges = user.exchanges.filter((e) => e.id !== req.params.id);
    store.save();
    const workspace = store.toPublicWorkspace(user);
    broadcastToUser(user.userId, 'workspace:sync', workspace);
    res.json({ workspace });
  });

  // 2FA TOTP Setup & Enable/Disable
  app.post('/api/security/2fa/setup', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.auth!.user;
    const secret = generateTotpSecret();
    user.pendingTotpSecret = secret;
    store.save();
    const otpauthUri = buildTotpUri(secret, user.email);
    const qrDataUrl = await QRCode.toDataURL(otpauthUri, { width: 180, margin: 1 });
    res.json({ secret, otpauthUri, qrDataUrl });
  });

  app.post('/api/security/2fa/enable', requireAuth, (req: AuthedRequest, res) => {
    const user = req.auth!.user;
    const code = String(req.body?.code || '');
    if (!user.pendingTotpSecret) {
      res.status(400).json({ error: 'Genera primero la clave secreta 2FA.' });
      return;
    }
    if (!verifyTotpCode(user.pendingTotpSecret, code)) {
      res.status(400).json({ error: 'El código de 6 dígitos no coincide. Verifica la hora de tu dispositivo.' });
      return;
    }
    user.totpSecret = user.pendingTotpSecret;
    user.pendingTotpSecret = null;
    user.twoFactorEnabled = true;
    user.notifications.unshift({
      id: `NOTIF-${crypto.randomUUID().slice(0, 6)}`,
      title: 'Autenticación 2FA activada',
      message: 'Tu bóveda ahora exige verificación TOTP de 6 dígitos.',
      severity: 'success',
      createdAt: Date.now(),
      read: false,
    });
    store.save();
    const workspace = store.toPublicWorkspace(user);
    broadcastToUser(user.userId, 'workspace:sync', workspace);
    res.json({ workspace });
  });

  app.post('/api/security/2fa/disable', requireAuth, requireUnlocked, (req: AuthedRequest, res) => {
    const user = req.auth!.user;
    const code = String(req.body?.code || '');
    if (user.twoFactorEnabled && user.totpSecret && !verifyTotpCode(user.totpSecret, code)) {
      res.status(400).json({ error: 'Código 2FA inválido para desactivar.' });
      return;
    }
    user.twoFactorEnabled = false;
    user.totpSecret = null;
    store.save();
    const workspace = store.toPublicWorkspace(user);
    broadcastToUser(user.userId, 'workspace:sync', workspace);
    res.json({ workspace });
  });

  // Biometric WebAuthn / Passkey Registration & Challenge
  app.post('/api/security/biometric/challenge', requireAuth, (req: AuthedRequest, res) => {
    const user = req.auth!.user;
    const challenge = crypto.randomBytes(32).toString('base64url');
    pendingBiometricChallenges.set(user.userId, {
      challenge,
      userId: user.userId,
      exp: Date.now() + 120_000,
    });
    res.json({ challenge, rpId: req.hostname });
  });

  app.post('/api/security/biometric/register', requireAuth, (req: AuthedRequest, res) => {
    const user = req.auth!.user;
    const { credentialId, label } = req.body as { credentialId?: string; label?: string };
    if (!credentialId || credentialId.trim().length < 6) {
      res.status(400).json({ error: 'Credencial biométrica inválida.' });
      return;
    }
    user.passkeys.unshift({
      id: credentialId.trim().slice(0, 128),
      label: label?.trim().slice(0, 50) || 'Biometría del Dispositivo',
      createdAt: Date.now(),
      publicKeyHint: crypto.createHash('sha256').update(credentialId).digest('hex').slice(0, 16),
    });
    user.biometricEnabled = true;
    store.save();
    const workspace = store.toPublicWorkspace(user);
    broadcastToUser(user.userId, 'workspace:sync', workspace);
    res.status(201).json({ workspace });
  });

  app.delete('/api/security/biometric/:id', requireAuth, requireUnlocked, (req: AuthedRequest, res) => {
    const user = req.auth!.user;
    user.passkeys = user.passkeys.filter((p) => p.id !== req.params.id);
    if (user.passkeys.length === 0) user.biometricEnabled = false;
    store.save();
    const workspace = store.toPublicWorkspace(user);
    broadcastToUser(user.userId, 'workspace:sync', workspace);
    res.json({ workspace });
  });

  // Vault Lock & Unlock
  app.post('/api/security/lock', requireAuth, (req: AuthedRequest, res) => {
    const user = req.auth!.user;
    user.vaultLocked = true;
    store.save();
    const workspace = store.toPublicWorkspace(user);
    broadcastToUser(user.userId, 'workspace:sync', workspace);
    res.json({ workspace });
  });

  app.post('/api/security/unlock', requireAuth, (req: AuthedRequest, res) => {
    const user = req.auth!.user;
    const { method, code, password, credentialId } = req.body as {
      method?: 'totp' | 'biometric' | 'password' | 'quick';
      code?: string;
      password?: string;
      credentialId?: string;
    };

    if (method === 'totp') {
      if (!user.twoFactorEnabled || !user.totpSecret || !verifyTotpCode(user.totpSecret, String(code || ''))) {
        res.status(401).json({ error: 'Código 2FA de 6 dígitos incorrecto.' });
        return;
      }
    } else if (method === 'biometric') {
      const found = user.passkeys.find((p) => p.id === credentialId);
      if (!user.biometricEnabled || !found) {
        res.status(401).json({ error: 'Verificación biométrica no reconocida.' });
        return;
      }
      found.lastUsedAt = Date.now();
    } else if (method === 'password') {
      if (!user.passwordHash || !verifyPassword(String(password || ''), user.passwordHash)) {
        res.status(401).json({ error: 'Contraseña incorrecta.' });
        return;
      }
    } else {
      // Quick unlock allowed ONLY if neither 2FA nor password nor biometrics is enforced
      if (user.twoFactorEnabled || user.biometricEnabled || !user.isDemo) {
        res.status(401).json({ error: 'Se requiere autenticación 2FA, biometría o contraseña.' });
        return;
      }
    }

    user.vaultLocked = false;
    store.save();
    const workspace = store.toPublicWorkspace(user);
    broadcastToUser(user.userId, 'workspace:sync', workspace);
    res.json({ workspace });
  });

  // AI Trading Recommendation (Server-side Gemini API)
  app.post('/api/ai/recommend', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.auth!.user;
    const { symbol, timeframe } = req.body as { symbol?: string; timeframe?: Timeframe };
    const targetSymbol = symbol || 'NVDA';
    const tf: Timeframe =
      timeframe && ['1m', '5m', '15m', '1H', '1D'].includes(timeframe) ? timeframe : '1H';

    const asset = market.getAsset(targetSymbol);
    if (!asset) {
      res.status(404).json({ error: 'Activo no encontrado.' });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'Clave GEMINI_API_KEY no configurada en el servidor. Configúrala en Settings > Secrets para activar las recomendaciones personalizadas con IA.',
      });
      return;
    }

    const candles = market.getCandles(targetSymbol, tf, 90);
    const snap = computeTechnicalSnapshot(candles);
    const position = user.positions.find((p) => p.symbol === targetSymbol);

    const prompt = `Eres un estratega cuantitativo institucional de bolsa y mercados financieros. Analiza los siguientes datos reales en tiempo real y responde EXCLUSIVAMENTE en español con un plan claro para operar en un broker:

Activo: ${asset.symbol} (${asset.name}) | Mercado: ${asset.exchange}
Precio actual: ${asset.price} ${asset.currency} | Variación 24h: ${asset.changePct}%
Temporalidad analizada: ${tf}
Indicadores técnicos calculados:
- EMA 20: ${snap.ema20?.toFixed(asset.decimals) ?? 'N/D'}
- EMA 50: ${snap.ema50?.toFixed(asset.decimals) ?? 'N/D'}
- RSI (14): ${snap.rsi14?.toFixed(2) ?? 'N/D'}
- MACD Histograma: ${snap.macdHistogram?.toFixed(4) ?? 'N/D'}
- Bandas Bollinger: Superior ${snap.bollingerUpper?.toFixed(asset.decimals) ?? 'N/D'}, Inferior ${snap.bollingerLower?.toFixed(asset.decimals) ?? 'N/D'}
- Soporte reciente: ${snap.support.toFixed(asset.decimals)} | Resistencia reciente: ${snap.resistance.toFixed(asset.decimals)}
- ATR(14): ${snap.atr14?.toFixed(asset.decimals) ?? 'N/D'}

Perfil de riesgo del inversor: ${user.riskProfile}
Efectivo disponible: $${user.cashBalance.toFixed(2)} USD
Posición abierta actual en ${asset.symbol}: ${position ? `${position.quantity} unidades a promedio $${position.avgEntryPrice}` : 'Ninguna'}

Genera una recomendación accionable indicando acción (COMPRAR, VENDER o ESPERAR), nivel de confianza (0-100), precio de entrada, stop-loss, take-profit, ratio riesgo/beneficio, porcentaje sugerido de capital y 3 a 4 pasos concretos de cómo ejecutar la orden en un broker (tipo de orden, colocación de stop-loss y gestión de riesgo).`;

    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction:
            'Responde únicamente JSON válido en español profesional financiero. No prometas retornos garantizados.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              action: { type: Type.STRING, description: 'COMPRAR, VENDER o ESPERAR' },
              confidence: { type: Type.NUMBER, description: 'Porcentaje de confianza entre 0 y 100' },
              entryPrice: { type: Type.NUMBER },
              stopLoss: { type: Type.NUMBER },
              takeProfit: { type: Type.NUMBER },
              riskReward: { type: Type.STRING, description: 'Ej. 1:2.3' },
              suggestedAllocationPct: { type: Type.NUMBER },
              thesis: { type: Type.STRING },
              brokerSteps: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              riskWarning: { type: Type.STRING },
            },
            required: [
              'action',
              'confidence',
              'entryPrice',
              'stopLoss',
              'takeProfit',
              'riskReward',
              'suggestedAllocationPct',
              'thesis',
              'brokerSteps',
              'riskWarning',
            ],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim()) as Omit<
        AIRecommendation,
        'symbol' | 'generatedAt'
      >;
      const recommendation: AIRecommendation = {
        symbol: asset.symbol,
        action:
          parsed.action === 'COMPRAR' || parsed.action === 'VENDER' ? parsed.action : 'ESPERAR',
        confidence: Math.min(99, Math.max(10, Number(parsed.confidence) || 65)),
        entryPrice: Number(parsed.entryPrice) || snap.suggestedEntry,
        stopLoss: Number(parsed.stopLoss) || snap.suggestedStopLoss,
        takeProfit: Number(parsed.takeProfit) || snap.suggestedTakeProfit,
        riskReward: parsed.riskReward || '1:2.2',
        suggestedAllocationPct: Math.min(35, Math.max(1, Number(parsed.suggestedAllocationPct) || 5)),
        thesis: parsed.thesis || snap.reasons.join(' '),
        brokerSteps:
          Array.isArray(parsed.brokerSteps) && parsed.brokerSteps.length > 0
            ? parsed.brokerSteps
            : [
                'Selecciona orden Límite en tu broker para evitar deslizamiento.',
                'Configura el Stop-Loss inmediatamente al enviar la orden.',
              ],
        riskWarning:
          parsed.riskWarning ||
          'El trading bursátil conlleva riesgo de pérdida. Valida tu tamaño de posición antes de operar.',
        generatedAt: Date.now(),
      };
      res.json({ recommendation });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error al consultar el servicio de IA.';
      const status = msg.includes('403') || msg.includes('PERMISSION_DENIED')
        ? 403
        : msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')
          ? 429
          : 502;
      res.status(status).json({
        error: `Error del asesor IA: ${msg}`,
      });
    }
  });

  // Setup Vite or Production Static
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws, req) => {
    const url = new URL(req.url || '/ws', `http://${req.headers.host || 'localhost'}`);
    const token = url.searchParams.get('token') || '';
    const deviceName = url.searchParams.get('deviceName') || 'Dispositivo Web';
    const platform = url.searchParams.get('platform') || 'Navegador';
    const payload = verifySessionToken(token);

    if (!payload) {
      ws.close(4001, 'Unauthorized');
      return;
    }

    const user = store.getUserById(payload.userId);
    if (!user) {
      ws.close(4001, 'User not found');
      return;
    }

    let userSet = wsClientsByUser.get(user.userId);
    if (!userSet) {
      userSet = new Set();
      wsClientsByUser.set(user.userId, userSet);
    }
    const entry = { ws, deviceId: payload.deviceId };
    userSet.add(entry);

    store.upsertDevice(user.userId, {
      id: payload.deviceId,
      name: deviceName.slice(0, 60),
      platform: platform.slice(0, 40),
      lastActiveAt: Date.now(),
      online: true,
    });
    broadcastToUser(user.userId, 'workspace:sync', store.toPublicWorkspace(user));

    ws.on('close', () => {
      userSet?.delete(entry);
      const stillConnected = Array.from(userSet || []).some(
        (c) => c.deviceId === payload.deviceId,
      );
      if (!stillConnected) {
        store.markDeviceOffline(user.userId, payload.deviceId);
        broadcastToUser(user.userId, 'workspace:sync', store.toPublicWorkspace(user));
      }
    });
  });

  // Real-time Market Tick + Auto-Signal Radar + Alert Engine loop (every 2.5s)
  const lastAutoSignalBySymbol = new Map<string, { action: AssetSignal['action']; notifiedAt: number }>();
  for (const sig of market.getSignals('1H')) {
    lastAutoSignalBySymbol.set(sig.symbol, { action: sig.action, notifiedAt: 0 });
  }

  setInterval(() => {
    const updatedAssets = market.tick();
    broadcastMarketTicks(updatedAssets);

    const liveSignals = market.getSignals('1H');
    broadcastMarketSignals(liveSignals);

    const now = Date.now();
    const triggeredAutoSignals: AssetSignal[] = [];
    for (const sig of liveSignals) {
      const prev = lastAutoSignalBySymbol.get(sig.symbol);
      const isActionable = (sig.action === 'COMPRAR' || sig.action === 'VENDER') && sig.confidence >= 66;
      const flippedIntoSignal = prev ? prev.action !== sig.action : true;
      const cooldownElapsed = prev ? now - prev.notifiedAt >= 5 * 60_000 : true;

      if (isActionable && flippedIntoSignal && cooldownElapsed) {
        triggeredAutoSignals.push(sig);
        lastAutoSignalBySymbol.set(sig.symbol, { action: sig.action, notifiedAt: now });
      } else if (prev && prev.action !== sig.action) {
        lastAutoSignalBySymbol.set(sig.symbol, { action: sig.action, notifiedAt: prev.notifiedAt });
      }
    }

    let storeDirty = false;
    for (const user of store.getAllUsers()) {
      let userChanged = false;

      if (user.autoSignalsEnabled !== false && triggeredAutoSignals.length > 0) {
        for (const sig of triggeredAutoSignals.slice(0, 2)) {
          const notif = {
            id: `NOTIF-${crypto.randomUUID().slice(0, 6)}`,
            title: `Señal automática: ${sig.action} ${sig.symbol}`,
            message: `Confianza ${sig.confidence}% · Entrada $${sig.suggestedEntry.toFixed(sig.decimals)} · Stop-Loss $${sig.suggestedStopLoss.toFixed(sig.decimals)} · Take-Profit $${sig.suggestedTakeProfit.toFixed(sig.decimals)}`,
            symbol: sig.symbol,
            severity: (sig.action === 'COMPRAR' ? 'success' : 'warning') as 'success' | 'warning',
            createdAt: now,
            read: false,
          };
          user.notifications.unshift(notif);
          if (user.notifications.length > 40) user.notifications.pop();
          broadcastToUser(user.userId, 'notification:new', notif);
          dispatchNativePushToUser(user, notif);
          userChanged = true;
          storeDirty = true;
        }
      }

      for (const alert of user.alerts) {
        if (!alert.active) continue;
        const asset = updatedAssets.find((a) => a.symbol === alert.symbol);
        if (!asset) continue;
        const candles = market.getCandles(asset.symbol, '1H', 80);
        const result = evaluateAlertCondition(alert, asset, candles);
        if (result.triggered && result.reason) {
          alert.triggeredCount += 1;
          alert.lastTriggeredAt = now;
          const notif = {
            id: `NOTIF-${crypto.randomUUID().slice(0, 6)}`,
            title: `Alerta de indicador: ${asset.symbol}`,
            message: result.reason,
            symbol: asset.symbol,
            severity: 'alert' as const,
            createdAt: now,
            read: false,
          };
          user.notifications.unshift(notif);
          if (user.notifications.length > 40) user.notifications.pop();
          broadcastToUser(user.userId, 'notification:new', notif);
          dispatchNativePushToUser(user, notif);
          userChanged = true;
          storeDirty = true;
        }
      }
      if (userChanged) {
        broadcastToUser(user.userId, 'workspace:sync', store.toPublicWorkspace(user));
      }
    }
    if (storeDirty) store.save();
  }, 2500);

  // Periodic real public Binance & Capital.com price sync (every 15s)
  setInterval(() => {
    let syncedCapital = false;
    for (const user of store.getAllUsers()) {
      const cap = user.exchanges.find((e) => e.provider === 'Capital.com' && e.status === 'Verificado');
      if (cap) {
        const creds = store.getDecryptedExchangeCredentials(user.userId, cap.id);
        if (creds?.identifier) {
          syncedCapital = true;
          void syncCapitalQuotesSafe({
            apiKey: creds.apiKey,
            identifier: creds.identifier,
            apiPassword: creds.apiSecret,
            mode: cap.mode,
          });
          break;
        }
      }
    }
    if (!syncedCapital) {
      void market.syncLivePublicFeeds();
    }
  }, 15_000);

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Vértice Bursátil running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
