import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import QRCode from 'qrcode';

import { MarketEngine } from './marketEngine';
import { VaultStore, type StoredUser } from './store';
import {
  buildTotpUri,
  encryptSecret,
  generateTotpSecret,
  maskApiKey,
  signSessionToken,
  verifySessionToken,
  verifyTotpCode,
} from './security';
import { evaluateAlertCondition } from './alertEvaluator';
import {
  callMetaLlamaChat,
  fetchLiveCurrencyNews,
  getMetaApiConfig,
} from './metaAi';
import {
  CapitalBrokerClient,
  cancelCapitalWorkingOrder,
  closeCapitalPosition,
  computeCapitalOrderQuantity,
  createCapitalSession,
  fetchCapitalAccountSnapshot,
  fetchCapitalMarketsQuotes,
  fetchCapitalPrices,
  isCapitalInRateLimitCooldown,
  mapSymbolToCapitalEpic,
  placeCapitalOrder,
  type CapitalCredentials,
} from './capital';
import {
  OrderTelemetryLogger,
  RiskManager,
  computeDailyRealizedPnl,
  sanitizeRiskManagerConfig,
  type RiskManagerConfig,
} from './quant';
import {
  DEMO_SAMPLE_TRADES,
  calculateQuantMetrics,
  transactionsToQuantTrades,
} from '../src/utils/quantMetrics';
import {
  getVapidPublicKey,
  isValidPushSubscription,
  sendPushNotificationToSubscriptions,
  type PushSignalPayload,
} from './push';
import { computeTechnicalSnapshot } from '../src/lib/indicators';
import { computeQuantitativeAnalysis } from '../src/lib/quantAgent';
import { runBacktest } from '../src/lib/backtest';
import {
  ALL_AUTO_TRADE_TIMEFRAMES,
  analyzeAssetAllChartsForAutoTrade,
} from '../src/lib/autoTrader';
import {
  evaluatePositionRiskGuard,
  evaluateTradingSchedule,
  sanitizeTradingRules,
} from '../src/lib/riskEngine';
import type {
  AIProviderPreference,
  AIProvidersStatus,
  AIRecommendation,
  AlertIndicator,
  AlertOperator,
  AssetSignal,
  AutoTradeDiagnostics,
  AutoTradeSignal,
  BacktestConfig,
  Candle,
  CapitalPosition,
  CardAIVerdict,
  CurrencyRoomAnalysis,
  ExchangeConnection,
  GroundingSourceLink,
  MarketAlert,
  OrderSide,
  OrderType,
  Timeframe,
} from '../src/lib/types';

export interface AuthedRequest extends Request {
  auth?: {
    user: StoredUser;
    deviceId: string;
  };
}

export interface RealtimeHooks {
  broadcastToUser?: (userId: string, event: string, data: unknown) => void;
  broadcastMarketTicks?: (assets: ReturnType<MarketEngine['getAssets']>) => void;
  broadcastMarketSignals?: (signals: AssetSignal[]) => void;
}

export interface GuardStatusEntry {
  secondSlArmed: boolean;
  secondSlFloorUsd: number | null;
  secondSlPrice: number | null;
  progressPct: number;
  peakUsd: number;
}

export interface AutoClosedEvent {
  source: 'LOCAL' | 'CAPITAL';
  symbol: string;
  triggerType: string;
  reason: string;
  pnl: number;
}

export interface AutoOpenedEvent {
  source: 'LOCAL' | 'CAPITAL';
  symbol: string;
  side: OrderSide;
  confidence: number;
  quantity: number;
  price: number;
  reason: string;
}

export interface ApiAppContext {
  app: express.Express;
  market: MarketEngine;
  store: VaultStore;
  syncCapitalQuotesSafe: (creds: CapitalCredentials, force?: boolean) => Promise<void>;
  dispatchNativePushToUser: (user: StoredUser, payload: PushSignalPayload) => void;
  evaluateUserRiskGuards: (
    user: StoredUser,
    capitalSnap?: {
      creds: CapitalCredentials;
      positions: CapitalPosition[];
    },
  ) => Promise<{
    closedEvents: AutoClosedEvent[];
    guardStatuses: Record<string, GuardStatusEntry>;
  }>;
  executeAutomatedTradeCycle: (
    user: StoredUser,
    capitalSnap?: {
      creds: CapitalCredentials;
      positions: CapitalPosition[];
      exchangeLabel?: string;
    },
    primaryTimeframe?: Timeframe,
  ) => Promise<{
    closedEvents: AutoClosedEvent[];
    openedEvents: AutoOpenedEvent[];
    guardStatuses: Record<string, GuardStatusEntry>;
    candidates: AutoTradeSignal[];
    autoTradeDiagnostics: AutoTradeDiagnostics;
  }>;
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

function getAIProvidersStatus(): AIProvidersStatus {
  const metaCfg = getMetaApiConfig();
  const gemini = getGeminiClient();
  return {
    metaConfigured: Boolean(metaCfg),
    geminiConfigured: Boolean(gemini),
    metaModel: metaCfg?.model || 'Llama-4-Maverick-17B-128E-Instruct-FP8',
    defaultProvider: metaCfg ? 'META' : gemini ? 'GEMINI' : null,
  };
}

export function createApiApp(hooks: RealtimeHooks = {}): ApiAppContext {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  const market = new MarketEngine();
  const store = new VaultStore();
  const orderTelemetry = new OrderTelemetryLogger({ maxEntries: 200, emitConsoleLogs: true });
  const lastKnownEquityByUser = new Map<string, { equity: number; available: number; updatedAt: number }>();
  const pendingBiometricChallenges = new Map<
    string,
    { challenge: string; userId: string; exp: number }
  >();

  function resolveUserEquity(user: StoredUser, fallbackEquity = 1000): { equity: number; available: number } {
    const cached = lastKnownEquityByUser.get(user.userId);
    if (cached && cached.equity > 0) {
      return { equity: cached.equity, available: cached.available };
    }
    return { equity: fallbackEquity, available: fallbackEquity };
  }

  function recordCapitalEquity(userId: string, accounts: Array<{ preferred?: boolean; balance: number; available: number; profitLoss?: number }>) {
    if (!Array.isArray(accounts) || accounts.length === 0) return;
    const primary = accounts.find((a) => a.preferred) ?? accounts[0];
    const equity = Number(primary.balance || 0) + Number(primary.profitLoss || 0);
    const available = Number(primary.available || primary.balance || 0);
    if (equity > 0) {
      lastKnownEquityByUser.set(userId, { equity, available, updatedAt: Date.now() });
    }
  }

  const broadcastToUser = (userId: string, event: string, data: unknown) => {
    hooks.broadcastToUser?.(userId, event, data);
  };

  let lastServerlessTickAt = 0;
  function maybeTickServerless() {
    if (!process.env.VERCEL) return;
    const now = Date.now();
    if (now - lastServerlessTickAt >= 2000) {
      lastServerlessTickAt = now;
      market.tick();
    }
  }

  let lastCapitalQuoteSyncAt = 0;
  let lastCapitalCoveredSymbols = new Set<string>();
  let inFlightCapitalSync: Promise<Set<string>> | null = null;

  async function syncCapitalQuotesWithCoverage(
    creds: CapitalCredentials,
    force = false,
  ): Promise<Set<string>> {
    if (isCapitalInRateLimitCooldown(creds)) {
      return new Set(lastCapitalCoveredSymbols);
    }
    if (inFlightCapitalSync) {
      return inFlightCapitalSync;
    }
    if (!force && Date.now() - lastCapitalQuoteSyncAt < 3_500 && lastCapitalCoveredSymbols.size > 0) {
      return new Set(lastCapitalCoveredSymbols);
    }

    const runner = (async (): Promise<Set<string>> => {
      lastCapitalQuoteSyncAt = Date.now();
      try {
        const quotes = await fetchCapitalMarketsQuotes(creds);
        if (quotes.length === 0) {
          return new Set(lastCapitalCoveredSymbols);
        }
        const covered = new Set(quotes.map((q) => q.symbol));
        lastCapitalCoveredSymbols = covered;
        const updated = market.applyExternalMarketQuotes(
          quotes.map((q) => ({
            symbol: q.symbol,
            price: q.mid,
            bid: q.bid,
            offer: q.offer,
            high: q.high,
            low: q.low,
            changePct: q.changePct,
          })),
          creds.mode === 'Live' ? 'Capital.com Live' : 'Capital.com Demo',
        );
        if (updated) {
          hooks.broadcastMarketTicks?.(market.getAssets());
          hooks.broadcastMarketSignals?.(market.getSignals('1H'));
        }
        return covered;
      } catch {
        return new Set(lastCapitalCoveredSymbols);
      }
    })().finally(() => {
      inFlightCapitalSync = null;
    });

    inFlightCapitalSync = runner;
    return runner;
  }

  async function syncCapitalQuotesSafe(creds: CapitalCredentials, force = false): Promise<void> {
    await syncCapitalQuotesWithCoverage(creds, force);
  }

  const capitalCandleSyncAt = new Map<string, number>();
  let inFlightPoolCandleSync: Promise<void> | null = null;

  async function syncPoolCapitalCandlesSafe(
    creds: CapitalCredentials,
    symbols: string[],
    envLabel: 'Capital.com Live' | 'Capital.com Demo',
  ): Promise<void> {
    if (isCapitalInRateLimitCooldown(creds)) {
      return;
    }
    if (inFlightPoolCandleSync) {
      return inFlightPoolCandleSync;
    }
    const now = Date.now();
    const tfs: Timeframe[] = ['5m', '15m', '1H'];
    const targets = symbols.slice(0, 3);
    const stalePairs: Array<{ symbol: string; tf: Timeframe }> = [];
    for (const sym of targets) {
      for (const tf of tfs) {
        const key = `${sym}:${tf}`;
        if (now - (capitalCandleSyncAt.get(key) ?? 0) >= 55_000) {
          stalePairs.push({ symbol: sym, tf });
        }
      }
    }
    if (stalePairs.length === 0) return;

    const runner = (async () => {
      for (const { symbol, tf } of stalePairs) {
        capitalCandleSyncAt.set(`${symbol}:${tf}`, Date.now());
      }
      for (const { symbol, tf } of stalePairs) {
        if (isCapitalInRateLimitCooldown(creds)) break;
        try {
          const capCandles = await fetchCapitalPrices(creds, symbol, tf, 120);
          if (capCandles.length > 0) {
            market.setExternalCandles(symbol, tf, capCandles, envLabel);
          }
        } catch {
          // Skip individual symbol/timeframe errors without failing the pool sync
        }
      }
    })().finally(() => {
      inFlightPoolCandleSync = null;
    });

    inFlightPoolCandleSync = runner;
    await runner;
  }

  async function syncMarketForUser(user: StoredUser, force = false): Promise<void> {
    const capEx =
      user.exchanges.find((e) => e.provider === 'Capital.com' && e.status === 'Verificado') ||
      user.exchanges.find((e) => e.provider === 'Capital.com');

    let covered = new Set<string>();
    let capCreds: CapitalCredentials | null = null;
    let capEnvLabel: 'Capital.com Live' | 'Capital.com Demo' = 'Capital.com Demo';

    if (capEx) {
      const creds = store.getDecryptedExchangeCredentials(user.userId, capEx.id);
      if (creds?.identifier) {
        capCreds = {
          apiKey: creds.apiKey,
          identifier: creds.identifier,
          apiPassword: creds.apiSecret,
          mode: capEx.mode,
        };
        capEnvLabel = capEx.mode === 'Live' ? 'Capital.com Live' : 'Capital.com Demo';
        covered = await syncCapitalQuotesWithCoverage(capCreds, force);
      }
    }

    if (capCreds) {
      const favList =
        user.favoriteSymbols && user.favoriteSymbols.length > 0
          ? user.favoriteSymbols
          : ['EUR/USD', 'BTC-USD', 'GBP/USD', 'XAU/USD'];
      await syncPoolCapitalCandlesSafe(capCreds, favList, capEnvLabel);
    }

    const fallbackUpdated = await market.syncLivePublicFallbackQuotes(covered);
    if (fallbackUpdated) {
      hooks.broadcastMarketTicks?.(market.getAssets());
    }
  }

  function mergeRequestTradingRules(user: StoredUser, incoming: unknown): boolean {
    if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
      return false;
    }
    user.tradingRules = sanitizeTradingRules({
      ...sanitizeTradingRules(user.tradingRules),
      ...(incoming as Record<string, unknown>),
    });
    return true;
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

  async function evaluateUserRiskGuards(
    user: StoredUser,
    capitalSnap?: {
      creds: CapitalCredentials;
      positions: CapitalPosition[];
    },
  ): Promise<{
    closedEvents: AutoClosedEvent[];
    guardStatuses: Record<string, GuardStatusEntry>;
  }> {
    const rules = sanitizeTradingRules(user.tradingRules);
    if (!user.positionPeaks) user.positionPeaks = {};
    const closedEvents: AutoClosedEvent[] = [];
    const guardStatuses: Record<string, GuardStatusEntry> = {};
    let dirty = false;
    const now = Date.now();

    const activeLocalKeys = new Set<string>();
    const positionsSnapshot = [...user.positions];

    for (const pos of positionsSnapshot) {
      const asset = market.getAsset(pos.symbol);
      const currentPrice = asset?.price ?? pos.avgEntryPrice;
      const decimals = asset?.decimals ?? 2;
      const posSide: OrderSide = pos.side === 'SELL' ? 'SELL' : 'BUY';
      const uplUsd = Number(
        (
          (posSide === 'SELL'
            ? pos.avgEntryPrice - currentPrice
            : currentPrice - pos.avgEntryPrice) * pos.quantity
        ).toFixed(2),
      );
      const peakKey = `LOCAL:${pos.symbol}`;
      activeLocalKeys.add(peakKey);

      const prevPeak = user.positionPeaks[peakKey];
      const decision = evaluatePositionRiskGuard(
        {
          id: peakKey,
          symbol: pos.symbol,
          side: posSide,
          entryPrice: pos.avgEntryPrice,
          currentPrice,
          quantity: pos.quantity,
          uplUsd,
          stopLoss: pos.stopLoss,
          takeProfit: pos.takeProfit,
          decimals,
          prevPeakUsd: prevPeak?.peakUsd,
          prevPeakProgressPct: prevPeak?.peakProgressPct,
        },
        rules,
      );

      if (decision.shouldClose && decision.reason) {
        const gross = pos.quantity * currentPrice;
        const fee = Number((gross * 0.0008).toFixed(2));
        const returnedCash =
          posSide === 'SELL'
            ? Math.max(0, pos.quantity * pos.avgEntryPrice + uplUsd - fee)
            : Math.max(0, gross - fee);
        const realizedPnl = Number((uplUsd - fee).toFixed(2));

        user.cashBalance += returnedCash;
        user.positions = user.positions.filter((p) => p.symbol !== pos.symbol);
        delete user.positionPeaks[peakKey];
        lastAutoTradeAtByUserSymbol.set(`${user.userId}:${pos.symbol}`, now);

        user.transactions.unshift({
          id: `TX-${Math.floor(1000 + Math.random() * 9000)}`,
          timestamp: now,
          symbol: pos.symbol,
          type: posSide === 'SELL' ? 'COMPRA' : 'VENTA',
          orderType: 'MARKET',
          quantity: pos.quantity,
          price: Number(currentPrice.toFixed(decimals)),
          total: Number(gross.toFixed(2)),
          fee,
          pnl: realizedPnl,
          exchange: pos.exchangeSource || 'Simulador Local',
          notes: decision.reason,
        });

        const notif = {
          id: `NOTIF-${crypto.randomUUID().slice(0, 6)}`,
          title: `Cierre automático: ${pos.symbol}`,
          message: decision.reason,
          symbol: pos.symbol,
          severity: (realizedPnl >= 0 ? 'success' : 'warning') as 'success' | 'warning',
          createdAt: now,
          read: false,
        };
        user.notifications.unshift(notif);
        if (user.notifications.length > 40) user.notifications.pop();
        broadcastToUser(user.userId, 'notification:new', notif);
        dispatchNativePushToUser(user, notif);

        closedEvents.push({
          source: 'LOCAL',
          symbol: pos.symbol,
          triggerType: decision.triggerType || 'AUTO',
          reason: decision.reason,
          pnl: realizedPnl,
        });
        dirty = true;
      } else {
        const changedPeak =
          !prevPeak ||
          Math.abs(prevPeak.peakUsd - decision.nextPeakUsd) > 0.01 ||
          Math.abs(prevPeak.peakProgressPct - decision.nextPeakProgressPct) > 0.1;
        if (changedPeak) {
          user.positionPeaks[peakKey] = {
            peakUsd: decision.nextPeakUsd,
            peakProgressPct: decision.nextPeakProgressPct,
            updatedAt: now,
          };
          dirty = true;
        }
        guardStatuses[peakKey] = {
          secondSlArmed: decision.secondSlArmed,
          secondSlFloorUsd: decision.secondSlFloorUsd,
          secondSlPrice: decision.secondSlPrice,
          progressPct: Number(decision.progressPct.toFixed(1)),
          peakUsd: Number(decision.nextPeakUsd.toFixed(2)),
        };
      }
    }

    for (const key of Object.keys(user.positionPeaks)) {
      if (key.startsWith('LOCAL:') && !activeLocalKeys.has(key)) {
        delete user.positionPeaks[key];
        dirty = true;
      }
    }

    if (capitalSnap) {
      const activeCapKeys = new Set<string>();
      for (const capPos of capitalSnap.positions) {
        const peakKey = `CAP:${capPos.dealId}`;
        activeCapKeys.add(peakKey);
        const decimals =
          capPos.epic.includes('EURUSD') || capPos.epic.includes('GBPUSD')
            ? 4
            : capPos.epic.includes('USDJPY')
              ? 3
              : 2;
        const currentPrice =
          capPos.direction === 'BUY'
            ? capPos.bid || capPos.offer || capPos.level
            : capPos.offer || capPos.bid || capPos.level;

        const prevPeak = user.positionPeaks[peakKey];
        const notional = capPos.epic.includes('USDJPY') ? capPos.size : capPos.size * capPos.level;
        const fallbackTpTargetUsd = Math.max(4, Math.min(40, Number((notional * 0.02).toFixed(2))));
        const decision = evaluatePositionRiskGuard(
          {
            id: peakKey,
            symbol: capPos.epic,
            side: capPos.direction,
            entryPrice: capPos.level,
            currentPrice,
            quantity: capPos.size,
            uplUsd: capPos.upl,
            stopLoss: capPos.stopLevel,
            takeProfit: capPos.profitLevel,
            decimals,
            prevPeakUsd: prevPeak?.peakUsd,
            prevPeakProgressPct: prevPeak?.peakProgressPct,
            fallbackTpTargetUsd,
          },
          rules,
        );

        if (decision.shouldClose && decision.reason) {
          try {
            await closeCapitalPosition(capitalSnap.creds, capPos.dealId);
            delete user.positionPeaks[peakKey];

            const envLabel =
              capitalSnap.creds.mode === 'Live' ? 'Capital.com Live' : 'Capital.com Demo';
            user.transactions.unshift({
              id: `CAP-AUTO-${capPos.dealId.slice(0, 8)}`,
              timestamp: now,
              symbol: capPos.epic,
              type: 'VENTA',
              orderType: 'MARKET',
              quantity: capPos.size,
              price: Number(currentPrice.toFixed(decimals)),
              total: Number((capPos.size * currentPrice).toFixed(2)),
              fee: 0,
              pnl: Number(capPos.upl.toFixed(2)),
              exchange: envLabel,
              notes: decision.reason,
            });

            const notif = {
              id: `NOTIF-${crypto.randomUUID().slice(0, 6)}`,
              title: `Capital.com cierre automático: ${capPos.epic}`,
              message: decision.reason,
              symbol: capPos.epic,
              severity: (capPos.upl >= 0 ? 'success' : 'warning') as 'success' | 'warning',
              createdAt: now,
              read: false,
            };
            user.notifications.unshift(notif);
            if (user.notifications.length > 40) user.notifications.pop();
            broadcastToUser(user.userId, 'notification:new', notif);
            dispatchNativePushToUser(user, notif);

            closedEvents.push({
              source: 'CAPITAL',
              symbol: capPos.epic,
              triggerType: decision.triggerType || 'AUTO',
              reason: decision.reason,
              pnl: Number(capPos.upl.toFixed(2)),
            });
            dirty = true;
          } catch {
            // Keep position state if Capital API temporarily rejects close
          }
        } else {
          const changedPeak =
            !prevPeak ||
            Math.abs(prevPeak.peakUsd - decision.nextPeakUsd) > 0.01 ||
            Math.abs(prevPeak.peakProgressPct - decision.nextPeakProgressPct) > 0.1;
          if (changedPeak) {
            user.positionPeaks[peakKey] = {
              peakUsd: decision.nextPeakUsd,
              peakProgressPct: decision.nextPeakProgressPct,
              updatedAt: now,
            };
            dirty = true;
          }
          guardStatuses[peakKey] = {
            secondSlArmed: decision.secondSlArmed,
            secondSlFloorUsd: decision.secondSlFloorUsd,
            secondSlPrice: decision.secondSlPrice,
            progressPct: Number(decision.progressPct.toFixed(1)),
            peakUsd: Number(decision.nextPeakUsd.toFixed(2)),
          };
        }
      }

      for (const key of Object.keys(user.positionPeaks)) {
        if (key.startsWith('CAP:') && !activeCapKeys.has(key)) {
          delete user.positionPeaks[key];
          dirty = true;
        }
      }
    }

    if (dirty) {
      store.save();
      broadcastToUser(user.userId, 'workspace:sync', store.toPublicWorkspace(user));
    }

    return { closedEvents, guardStatuses };
  }

  const lastAutoTradeAtByUserSymbol = new Map<string, number>();
  const aiVerdictsByUser = new Map<string, Map<string, CardAIVerdict>>();
  const autoTradeErrorsByUser = new Map<
    string,
    Array<{ symbol: string; error: string; at: number }>
  >();
  const lastAutoErrNotifAt = new Map<string, number>();
  const lastBgAiScanAtByUser = new Map<string, number>();
  type AutoCycleResult = {
    closedEvents: AutoClosedEvent[];
    openedEvents: AutoOpenedEvent[];
    guardStatuses: Record<string, GuardStatusEntry>;
    candidates: AutoTradeSignal[];
    autoTradeDiagnostics: AutoTradeDiagnostics;
  };
  const inFlightAutoCycleByUser = new Map<string, Promise<AutoCycleResult>>();

  function upsertUserAiVerdict(userId: string, verdict: CardAIVerdict): void {
    let userMap = aiVerdictsByUser.get(userId);
    if (!userMap) {
      userMap = new Map();
      aiVerdictsByUser.set(userId, userMap);
    }
    userMap.set(verdict.symbol, verdict);
  }

  function getValidUserAiVerdict(userId: string, symbol: string): CardAIVerdict | undefined {
    const verdict = aiVerdictsByUser.get(userId)?.get(symbol);
    if (!verdict) return undefined;
    if (Date.now() - verdict.updatedAt > 20 * 60_000) return undefined;
    return verdict;
  }

  function recordAutoTradeError(user: StoredUser, symbol: string, error: string): void {
    const now = Date.now();
    const list = (autoTradeErrorsByUser.get(user.userId) ?? []).filter(
      (e) => now - e.at < 15 * 60_000,
    );
    list.unshift({ symbol, error, at: now });
    autoTradeErrorsByUser.set(user.userId, list.slice(0, 5));

    const notifKey = `${user.userId}:${symbol}:${error.slice(0, 40)}`;
    if (now - (lastAutoErrNotifAt.get(notifKey) ?? 0) >= 60_000) {
      lastAutoErrNotifAt.set(notifKey, now);
      const notif = {
        id: `NOTIF-${crypto.randomUUID().slice(0, 6)}`,
        title: `Auto-Trade rechazado (${symbol})`,
        message: error,
        symbol,
        severity: 'warning' as const,
        createdAt: now,
        read: false,
      };
      user.notifications.unshift(notif);
      if (user.notifications.length > 40) user.notifications.pop();
      broadcastToUser(user.userId, 'notification:new', notif);
      store.save();
    }
  }

  function getScopedPoolForUser(user: StoredUser) {
    const rules = sanitizeTradingRules(user.tradingRules);
    const favSet = new Set(user.favoriteSymbols ?? []);
    const allAssets = market.getAssets();
    const scopedAssets =
      rules.autoTradeScope === 'FAVORITES' && favSet.size > 0
        ? allAssets.filter((a) => favSet.has(a.symbol))
        : allAssets;
    return scopedAssets.length > 0 ? scopedAssets : allAssets;
  }

  function maybeTriggerBackgroundAiScan(user: StoredUser): void {
    const rules = sanitizeTradingRules(user.tradingRules);
    const effectiveSource =
      rules.autoTradeSignalSource === 'TECHNICAL' ||
      (user.aiAnalysisEnabled === false && rules.autoTradeSignalSource !== 'AI_NEWS')
        ? 'TECHNICAL'
        : rules.autoTradeSignalSource || 'HYBRID';
    if (!rules.autoTradeEnabled || user.vaultLocked || effectiveSource === 'TECHNICAL') {
      return;
    }
    if (!getMetaApiConfig() && !getGeminiClient()) {
      return;
    }
    const now = Date.now();
    if (now - (lastBgAiScanAtByUser.get(user.userId) ?? 0) < 90_000) {
      return;
    }
    lastBgAiScanAtByUser.set(user.userId, now);

    const targetAssets = getScopedPoolForUser(user).slice(0, 6);
    if (targetAssets.length === 0) return;

    const snapshotsSummary = targetAssets
      .map((a) => {
        const candles = market.getCandles(a.symbol, '15m', 90);
        const snap = computeTechnicalSnapshot(candles);
        return `- ${a.symbol} (${a.name}, ${a.dataSource}): Precio $${a.price.toFixed(a.decimals)}, Var24h ${a.changePct}%, RSI ${snap.rsi14?.toFixed(1) ?? 'N/D'}, Tendencia ${snap.trend}, SL ref $${snap.suggestedStopLoss.toFixed(a.decimals)}, TP ref $${snap.suggestedTakeProfit.toFixed(a.decimals)}`;
      })
      .join('\n');

    const todayStr = new Date().toISOString().slice(0, 10);
    const prompt = `Fecha actual: ${todayStr}.
Revisa noticias económicas y geopolíticas mundiales reales de HOY y evalúa objetivamente si conviene COMPRAR, VENDER o ESPERAR en temporalidad 15m para estos activos:

${snapshotsSummary}

Responde EXCLUSIVAMENTE con un objeto JSON válido con la clave "verdicts":
{
  "verdicts": {
    "SIMBOLO": {
      "action": "COMPRAR" | "VENDER" | "ESPERAR",
      "confidence": número 10..99,
      "macroReason": "1 frase concreta con el factor real que justifica la señal.",
      "stopLoss": número,
      "takeProfit": número
    }
  }
}`;

    void runUnifiedAIJson({
      preferred: 'AUTO',
      systemInstruction:
        'Analiza de forma verídica usando eventos mundiales actuales e indicadores en vivo. Devuelve únicamente JSON válido en español.',
      prompt,
      liveNewsQuery: { symbol: targetAssets[0].symbol, name: 'forex crypto gold stocks' },
    })
      .then(({ parsed, sources }) => {
        const rawVerdicts =
          parsed.verdicts && typeof parsed.verdicts === 'object'
            ? (parsed.verdicts as Record<string, Record<string, unknown>>)
            : {};
        const ts = Date.now();
        for (const a of targetAssets) {
          const entry = rawVerdicts[a.symbol];
          if (!entry) continue;
          const rawAct = String(entry.action || '').toUpperCase();
          const action: CardAIVerdict['action'] =
            rawAct === 'COMPRAR' || rawAct === 'VENDER' ? rawAct : 'ESPERAR';
          const slNum = Number(entry.stopLoss);
          const tpNum = Number(entry.takeProfit);
          upsertUserAiVerdict(user.userId, {
            symbol: a.symbol,
            action,
            confidence: Math.min(99, Math.max(10, Number(entry.confidence) || 65)),
            macroReason:
              typeof entry.macroReason === 'string' && entry.macroReason.trim()
                ? entry.macroReason.trim()
                : 'Evaluado con noticias globales e indicadores en vivo.',
            stopLoss:
              Number.isFinite(slNum) && slNum > a.price * 0.45 && slNum < a.price * 1.8
                ? Number(slNum.toFixed(a.decimals))
                : undefined,
            takeProfit:
              Number.isFinite(tpNum) && tpNum > a.price * 0.45 && tpNum < a.price * 1.8
                ? Number(tpNum.toFixed(a.decimals))
                : undefined,
            sources,
            updatedAt: ts,
          });
        }
      })
      .catch(() => {
        // Silent background refresh failure — live charts remain authoritative unless AI_NEWS strictly chosen
      });
  }

  function scanUserAutoTradeSignals(
    user: StoredUser,
    primaryTimeframe: Timeframe = '15m',
  ): AutoTradeSignal[] {
    const rules = sanitizeTradingRules(user.tradingRules);
    const pool = getScopedPoolForUser(user);
    const now = Date.now();
    const effectiveSource =
      rules.autoTradeSignalSource === 'TECHNICAL' ||
      (user.aiAnalysisEnabled === false && rules.autoTradeSignalSource !== 'AI_NEWS')
        ? 'TECHNICAL'
        : rules.autoTradeSignalSource || 'HYBRID';

    const evaluated = pool.map((asset) => {
      const byTf: Partial<Record<Timeframe, Candle[]>> = {};
      for (const tf of ALL_AUTO_TRADE_TIMEFRAMES) {
        byTf[tf] = market.getCandles(asset.symbol, tf, 90);
      }
      const aiVerdict =
        effectiveSource !== 'TECHNICAL'
          ? getValidUserAiVerdict(user.userId, asset.symbol)
          : undefined;

      return analyzeAssetAllChartsForAutoTrade({
        asset,
        candlesByTimeframe: byTf,
        minConfidence: rules.autoTradeMinConfidence,
        primaryTimeframe,
        signalSource: effectiveSource,
        quantFilterEnabled: Boolean(rules.quantFilterEnabled),
        aiVerdict,
        evaluatedAt: now,
      });
    });

    evaluated.sort((a, b) => {
      if (a.eligible !== b.eligible) return a.eligible ? -1 : 1;
      return b.confidence - a.confidence;
    });
    return evaluated;
  }

  async function executeAutomatedTradeCycle(
    user: StoredUser,
    capitalSnap?: {
      creds: CapitalCredentials;
      positions: CapitalPosition[];
      exchangeLabel?: string;
    },
    primaryTimeframe: Timeframe = '15m',
  ): Promise<AutoCycleResult> {
    const activeLock = inFlightAutoCycleByUser.get(user.userId);
    if (activeLock) {
      return activeLock;
    }

    const runner = runAutomatedTradeCycleInner(user, capitalSnap, primaryTimeframe).finally(() => {
      inFlightAutoCycleByUser.delete(user.userId);
    });
    inFlightAutoCycleByUser.set(user.userId, runner);
    return runner;
  }

  async function runAutomatedTradeCycleInner(
    user: StoredUser,
    capitalSnap?: {
      creds: CapitalCredentials;
      positions: CapitalPosition[];
      exchangeLabel?: string;
    },
    primaryTimeframe: Timeframe = '15m',
  ): Promise<AutoCycleResult> {
    const rules = sanitizeTradingRules(user.tradingRules);
    const now = Date.now();

    // Resolve target Capital.com execution venue strictly
    let targetCapitalCreds: CapitalCredentials | null = null;
    let targetCapitalLabel = 'Capital.com';
    let resolvedCapitalSnap = capitalSnap;
    let capitalFetchError: string | null = null;

    if (resolvedCapitalSnap) {
      targetCapitalCreds = resolvedCapitalSnap.creds;
      targetCapitalLabel =
        resolvedCapitalSnap.exchangeLabel ||
        (resolvedCapitalSnap.creds.mode === 'Live' ? 'Capital.com Live' : 'Capital.com Demo');
    } else if (
      rules.autoTradeTargetExchangeId &&
      rules.autoTradeTargetExchangeId !== 'AUTO' &&
      rules.autoTradeTargetExchangeId !== 'SIMULATOR'
    ) {
      const cap = user.exchanges.find(
        (e) => e.id === rules.autoTradeTargetExchangeId && e.provider === 'Capital.com',
      );
      if (cap) {
        const creds = store.getDecryptedExchangeCredentials(user.userId, cap.id);
        if (creds?.identifier) {
          targetCapitalCreds = {
            apiKey: creds.apiKey,
            identifier: creds.identifier,
            apiPassword: creds.apiSecret,
            mode: cap.mode,
          };
          targetCapitalLabel = `${cap.label} (${cap.mode === 'Paper' ? 'Demo' : 'Live'})`;
        }
      }
    } else {
      const cap =
        user.exchanges.find((e) => e.provider === 'Capital.com' && e.status === 'Verificado') ||
        user.exchanges.find((e) => e.provider === 'Capital.com');
      if (cap) {
        const creds = store.getDecryptedExchangeCredentials(user.userId, cap.id);
        if (creds?.identifier) {
          targetCapitalCreds = {
            apiKey: creds.apiKey,
            identifier: creds.identifier,
            apiPassword: creds.apiSecret,
            mode: cap.mode,
          };
          targetCapitalLabel = `${cap.label} (${cap.mode === 'Paper' ? 'Demo' : 'Live'})`;
        }
      }
    }

    if (targetCapitalCreds && !resolvedCapitalSnap && rules.autoTradeEnabled && !user.vaultLocked) {
      try {
        const liveSnap = await fetchCapitalAccountSnapshot(targetCapitalCreds);
        recordCapitalEquity(user.userId, liveSnap.accounts);
        resolvedCapitalSnap = {
          creds: targetCapitalCreds,
          positions: liveSnap.positions,
          exchangeLabel: targetCapitalLabel,
        };
      } catch (err: unknown) {
        capitalFetchError =
          err instanceof Error ? err.message : 'No se pudo consultar Capital.com.';
        recordAutoTradeError(user, 'Capital.com', capitalFetchError);
        targetCapitalCreds = null;
      }
    }

    if (rules.autoTradeEnabled && !user.vaultLocked) {
      const poolSymbols = getScopedPoolForUser(user).map((a) => a.symbol);
      if (targetCapitalCreds) {
        const envLbl =
          targetCapitalCreds.mode === 'Live' ? 'Capital.com Live' : 'Capital.com Demo';
        await syncPoolCapitalCandlesSafe(targetCapitalCreds, poolSymbols, envLbl);
      } else {
        await market.syncLivePublicFallbackQuotes();
      }
      maybeTriggerBackgroundAiScan(user);
    }

    const { closedEvents, guardStatuses } = await evaluateUserRiskGuards(
      user,
      resolvedCapitalSnap
        ? { creds: resolvedCapitalSnap.creds, positions: resolvedCapitalSnap.positions }
        : undefined,
    );

    const candidates = scanUserAutoTradeSignals(user, primaryTimeframe);
    const openedEvents: AutoOpenedEvent[] = [];
    const schedule = evaluateTradingSchedule(rules, now);
    const recentErrors = (autoTradeErrorsByUser.get(user.userId) ?? []).filter(
      (e) => now - e.at < 15 * 60_000,
    );

    if (!rules.autoTradeEnabled) {
      return {
        closedEvents,
        openedEvents,
        guardStatuses,
        candidates,
        autoTradeDiagnostics: {
          blockedBy: 'DISABLED',
          message: 'Automatización pausada.',
          scheduleWindowLabel: schedule.windowLabel,
          currentTimeLabel: schedule.currentTimeLabel,
          openPositionsCount: resolvedCapitalSnap?.positions.length ?? 0,
          maxPositions: rules.autoTradeMaxPositions,
          lastErrors: recentErrors,
          evaluatedAt: now,
        },
      };
    }

    if (user.vaultLocked) {
      return {
        closedEvents,
        openedEvents,
        guardStatuses,
        candidates,
        autoTradeDiagnostics: {
          blockedBy: 'LOCKED',
          message: 'La bóveda está bloqueada. Desbloquéala para operar automáticamente.',
          scheduleWindowLabel: schedule.windowLabel,
          currentTimeLabel: schedule.currentTimeLabel,
          openPositionsCount: resolvedCapitalSnap?.positions.length ?? 0,
          maxPositions: rules.autoTradeMaxPositions,
          lastErrors: recentErrors,
          evaluatedAt: now,
        },
      };
    }

    if (!targetCapitalCreds) {
      return {
        closedEvents,
        openedEvents,
        guardStatuses,
        candidates,
        autoTradeDiagnostics: {
          blockedBy: 'NO_CAPITAL',
          message:
            capitalFetchError ||
            'Conecta o verifica tu cuenta de Capital.com en Seguridad y APIs para enviar órdenes.',
          scheduleWindowLabel: schedule.windowLabel,
          currentTimeLabel: schedule.currentTimeLabel,
          openPositionsCount: 0,
          maxPositions: rules.autoTradeMaxPositions,
          lastErrors: recentErrors,
          evaluatedAt: now,
        },
      };
    }

    for (const closed of closedEvents) {
      lastAutoTradeAtByUserSymbol.set(`${user.userId}:${closed.symbol}`, now);
    }

    const currentPositions: CapitalPosition[] = [...(resolvedCapitalSnap?.positions ?? [])];
    let dirty = false;

    // 1. Optional automatic opposite-signal closing (closes BUY when VENDER >= threshold, or SELL when COMPRAR >= threshold)
    if (rules.autoTradeCloseOnOppositeSignal !== false && currentPositions.length > 0) {
      for (const cand of candidates) {
        if (!cand.eligible) continue;
        if (cand.action !== 'COMPRAR' && cand.action !== 'VENDER') continue;
        const desiredSide: OrderSide = cand.action === 'COMPRAR' ? 'BUY' : 'SELL';
        const capEpic = mapSymbolToCapitalEpic(cand.symbol);
        const oppositeOpen = currentPositions.filter(
          (p) =>
            (p.epic === cand.symbol || (capEpic ? p.epic === capEpic : false)) &&
            p.direction !== desiredSide,
        );
        for (const opp of oppositeOpen) {
          try {
            await closeCapitalPosition(targetCapitalCreds, opp.dealId);
            const idx = currentPositions.findIndex((p) => p.dealId === opp.dealId);
            if (idx >= 0) currentPositions.splice(idx, 1);
            if (user.positionPeaks) {
              delete user.positionPeaks[`CAP:${opp.dealId}`];
            }
            lastAutoTradeAtByUserSymbol.set(`${user.userId}:${cand.symbol}`, now);

            const closeReason = `Cierre por señal contraria ${cand.action} ${cand.confidence}% en ${cand.symbol}`;
            const closePrice = opp.direction === 'BUY' ? opp.bid || opp.level : opp.offer || opp.level;
            user.transactions.unshift({
              id: `AUTO-REV-${opp.dealId.slice(0, 7)}`,
              timestamp: now,
              symbol: cand.symbol,
              type: opp.direction === 'BUY' ? 'VENTA' : 'COMPRA',
              orderType: 'MARKET',
              quantity: opp.size,
              price: Number(closePrice.toFixed(cand.decimals)),
              total: Number((opp.size * closePrice).toFixed(2)),
              fee: 0,
              pnl: Number(opp.upl.toFixed(2)),
              exchange: targetCapitalLabel,
              notes: closeReason,
            });
            const notif = {
              id: `NOTIF-${crypto.randomUUID().slice(0, 6)}`,
              title: `Auto-Cierre contrario: ${cand.symbol}`,
              message: closeReason,
              symbol: cand.symbol,
              severity: (opp.upl >= 0 ? 'success' : 'warning') as 'success' | 'warning',
              createdAt: now,
              read: false,
            };
            user.notifications.unshift(notif);
            if (user.notifications.length > 40) user.notifications.pop();
            broadcastToUser(user.userId, 'notification:new', notif);
            dispatchNativePushToUser(user, notif);

            closedEvents.push({
              source: 'CAPITAL',
              symbol: cand.symbol,
              triggerType: 'OPPOSITE_SIGNAL',
              reason: closeReason,
              pnl: Number(opp.upl.toFixed(2)),
            });
            dirty = true;
          } catch (err: unknown) {
            const errMsg =
              err instanceof Error ? err.message : 'No se pudo cerrar la posición contraria.';
            recordAutoTradeError(user, cand.symbol, errMsg);
          }
        }
      }
    }

    if (!schedule.canOpenNewTrades) {
      if (dirty) {
        store.save();
        broadcastToUser(user.userId, 'workspace:sync', store.toPublicWorkspace(user));
      }
      return {
        closedEvents,
        openedEvents,
        guardStatuses,
        candidates,
        autoTradeDiagnostics: {
          blockedBy: 'SCHEDULE',
          message: `Bloqueado por horario (${schedule.windowLabel} ${schedule.timezone} · hora actual ${schedule.currentTimeLabel}). Desactiva el horario si deseas operar a cualquier hora.`,
          scheduleWindowLabel: schedule.windowLabel,
          currentTimeLabel: schedule.currentTimeLabel,
          openPositionsCount: currentPositions.length,
          maxPositions: rules.autoTradeMaxPositions,
          lastErrors: recentErrors,
          evaluatedAt: now,
        },
      };
    }

    if (currentPositions.length >= rules.autoTradeMaxPositions) {
      if (dirty) {
        store.save();
        broadcastToUser(user.userId, 'workspace:sync', store.toPublicWorkspace(user));
      }
      return {
        closedEvents,
        openedEvents,
        guardStatuses,
        candidates,
        autoTradeDiagnostics: {
          blockedBy: 'MAX_POSITIONS',
          message: `Límite máximo alcanzado: ${currentPositions.length}/${rules.autoTradeMaxPositions} posiciones abiertas simultáneas.`,
          scheduleWindowLabel: schedule.windowLabel,
          currentTimeLabel: schedule.currentTimeLabel,
          openPositionsCount: currentPositions.length,
          maxPositions: rules.autoTradeMaxPositions,
          lastErrors: recentErrors,
          evaluatedAt: now,
        },
      };
    }

    let skippedReason: string | null = null;

    for (const cand of candidates) {
      if (!cand.eligible) continue;
      if (cand.action !== 'COMPRAR' && cand.action !== 'VENDER') continue;
      const desiredSide: OrderSide = cand.action === 'COMPRAR' ? 'BUY' : 'SELL';
      if (rules.autoTradeSideMode === 'BUY_ONLY' && desiredSide !== 'BUY') {
        skippedReason = `${cand.symbol} dio señal VENDER ${cand.confidence}%, pero tienes seleccionado "Solo Comprar".`;
        continue;
      }
      if (rules.autoTradeSideMode === 'SELL_ONLY' && desiredSide !== 'SELL') {
        skippedReason = `${cand.symbol} dio señal COMPRAR ${cand.confidence}%, pero tienes seleccionado "Solo Vender".`;
        continue;
      }

      const cooldownAt = lastAutoTradeAtByUserSymbol.get(`${user.userId}:${cand.symbol}`) ?? 0;
      if (now - cooldownAt < 4000) {
        skippedReason = `${cand.symbol} en enfriamiento de 4s tras operación reciente.`;
        continue;
      }

      const asset = market.getAsset(cand.symbol);
      if (!asset || asset.price <= 0) continue;

      const capEpic = mapSymbolToCapitalEpic(asset.symbol);
      const sameDirectionOpen = currentPositions.some(
        (p) =>
          (p.epic === asset.symbol || (capEpic ? p.epic === capEpic : false)) &&
          p.direction === desiredSide,
      );
      if (sameDirectionOpen) {
        skippedReason = `${asset.symbol} ya tiene una posición abierta en ${desiredSide}.`;
        continue;
      }

      const anyDirectionOpen = currentPositions.some(
        (p) => p.epic === asset.symbol || (capEpic ? p.epic === capEpic : false),
      );
      if (anyDirectionOpen) {
        skippedReason = `${asset.symbol} ya tiene una posición contraria abierta (activa "Cerrar contrarias").`;
        continue;
      }

      const qty = computeCapitalOrderQuantity(asset.symbol, asset.price, rules.autoTradeAmountUsd);
      if (qty <= 0) continue;

      const { equity: userEquity, available: userAvailable } = resolveUserEquity(
        user,
        Math.max(100, rules.autoTradeAmountUsd * Math.max(1, rules.autoTradeMaxPositions)),
      );
      const brokerClient = new CapitalBrokerClient(targetCapitalCreds);
      const riskManager = new RiskManager(user.quantRiskConfig);
      const quoteMeta = await brokerClient.getLiveQuoteMetadata(asset.symbol);
      const assetSpread =
        quoteMeta?.spread ??
        (asset.bid && asset.offer && asset.offer >= asset.bid ? asset.offer - asset.bid : 0);
      const refPrice =
        desiredSide === 'BUY'
          ? quoteMeta?.offer || asset.offer || asset.price
          : quoteMeta?.bid || asset.bid || asset.price;
      const autoSnap = computeTechnicalSnapshot(market.getCandles(asset.symbol, '1H'));
      const preTrade = riskManager.validatePreTrade({
        symbol: asset.symbol,
        side: desiredSide,
        source: 'AUTO',
        orderType: 'MARKET',
        accountEquity: userEquity,
        availableBalance: userAvailable,
        requestedQuantity: qty,
        referencePrice: refPrice,
        bid: quoteMeta?.bid || asset.bid,
        offer: quoteMeta?.offer || asset.offer,
        spread: assetSpread,
        stopLossPrice: cand.stopLoss,
        atr: autoSnap.atr14 ?? undefined,
        dailyRealizedPnl: computeDailyRealizedPnl(user.transactions),
        minDealSize: quoteMeta?.minDealSize,
      });

      if (!preTrade.allowed) {
        const rejectReason = preTrade.reasons.join(' | ');
        const { nextList } = orderTelemetry.record(user.orderTelemetry, {
          symbol: asset.symbol,
          side: desiredSide,
          source: 'AUTO',
          orderType: 'MARKET',
          status: 'REJECTED',
          requestedPrice: refPrice,
          decision: preTrade,
          rejectionReason: rejectReason,
        });
        user.orderTelemetry = nextList;
        lastAutoTradeAtByUserSymbol.set(`${user.userId}:${asset.symbol}`, now);
        recordAutoTradeError(user, asset.symbol, `RiskManager: ${rejectReason}`);
        skippedReason = `${asset.symbol}: ${rejectReason}`;
        dirty = true;
        continue;
      }

      const ruleNote = `Auto-Trade ${cand.confidence}% (${cand.alignedTimeframes}/${cand.totalTimeframes} gráficos · Hist ${cand.historicalWinRatePct}%) · SL/TP +$${rules.fixedDollarTakeProfitUsd}/-$${rules.fixedDollarStopLossUsd} · Trailing ${rules.tpActivationPct}%`;

      try {
        const capOrder = await brokerClient.placeOrder({
          appSymbol: asset.symbol,
          side: desiredSide,
          orderType: 'MARKET',
          quantity: preTrade.finalQuantity,
          stopLoss: cand.stopLoss,
          takeProfit: cand.takeProfit,
        });
        const { nextList } = orderTelemetry.record(user.orderTelemetry, {
          symbol: asset.symbol,
          side: desiredSide,
          source: 'AUTO',
          orderType: 'MARKET',
          status: 'EXECUTED',
          requestedPrice: refPrice,
          executedPrice: capOrder.executedPrice ?? refPrice,
          decision: {
            ...preTrade,
            spread: capOrder.spread ?? preTrade.spread,
            spreadPct:
              capOrder.spread && refPrice > 0
                ? Number(((capOrder.spread / refPrice) * 100).toFixed(4))
                : preTrade.spreadPct,
          },
          dealReference: capOrder.dealReference,
        });
        user.orderTelemetry = nextList;
        lastAutoTradeAtByUserSymbol.set(`${user.userId}:${asset.symbol}`, now);

        const executedFill = capOrder.executedPrice ?? asset.price;
        user.transactions.unshift({
          id: `AUTO-${capOrder.dealReference.slice(0, 7)}`,
          timestamp: now,
          symbol: asset.symbol,
          type: desiredSide === 'BUY' ? 'COMPRA' : 'VENTA',
          orderType: 'MARKET',
          quantity: capOrder.size,
          price: Number(executedFill.toFixed(asset.decimals)),
          total: Number((capOrder.size * executedFill).toFixed(2)),
          fee: 0,
          exchange: targetCapitalLabel,
          notes: `${ruleNote} · Ref ${capOrder.dealReference}`,
        });

        const notif = {
          id: `NOTIF-${crypto.randomUUID().slice(0, 6)}`,
          title: `Auto-Trade ${desiredSide === 'BUY' ? 'Compra' : 'Venta'}: ${asset.symbol} (${cand.confidence}%)`,
          message: `${ruleNote}`,
          symbol: asset.symbol,
          severity: 'success' as const,
          createdAt: now,
          read: false,
        };
        user.notifications.unshift(notif);
        if (user.notifications.length > 40) user.notifications.pop();
        broadcastToUser(user.userId, 'notification:new', notif);
        dispatchNativePushToUser(user, notif);

        openedEvents.push({
          source: 'CAPITAL',
          symbol: asset.symbol,
          side: desiredSide,
          confidence: cand.confidence,
          quantity: capOrder.size,
          price: executedFill,
          reason: ruleNote,
        });
        dirty = true;
        break;
      } catch (err: unknown) {
        lastAutoTradeAtByUserSymbol.set(`${user.userId}:${asset.symbol}`, now);
        const errMsg =
          err instanceof Error ? err.message : 'Error ejecutando orden automática en Capital.com.';
        const { nextList } = orderTelemetry.record(user.orderTelemetry, {
          symbol: asset.symbol,
          side: desiredSide,
          source: 'AUTO',
          orderType: 'MARKET',
          status: 'BROKER_ERROR',
          requestedPrice: refPrice,
          decision: preTrade,
          rejectionReason: errMsg,
        });
        user.orderTelemetry = nextList;
        recordAutoTradeError(user, asset.symbol, errMsg);
        skippedReason = `${asset.symbol}: ${errMsg}`;
        dirty = true;
        continue;
      }
    }

    if (dirty) {
      store.save();
      broadcastToUser(user.userId, 'workspace:sync', store.toPublicWorkspace(user));
    }

    const updatedErrors = (autoTradeErrorsByUser.get(user.userId) ?? []).filter(
      (e) => now - e.at < 15 * 60_000,
    );
    const readyCount = candidates.filter((c) => c.eligible).length;
    const diagMessage =
      openedEvents.length > 0
        ? `Orden ejecutada automáticamente: ${openedEvents[0].side} ${openedEvents[0].symbol} (${openedEvents[0].confidence}%).`
        : skippedReason
          ? skippedReason
          : readyCount > 0
            ? `${readyCount} activo(s) listos >= ${rules.autoTradeMinConfidence}% listos para ejecutar.`
            : `Vigilando en tiempo real: esperando señal >= ${rules.autoTradeMinConfidence}%.`;

    return {
      closedEvents,
      openedEvents,
      guardStatuses,
      candidates,
      autoTradeDiagnostics: {
        blockedBy: 'NONE',
        message: diagMessage,
        scheduleWindowLabel: schedule.windowLabel,
        currentTimeLabel: schedule.currentTimeLabel,
        openPositionsCount: currentPositions.length + openedEvents.length,
        maxPositions: rules.autoTradeMaxPositions,
        lastErrors: updatedErrors,
        evaluatedAt: now,
      },
    };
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
    let user = store.getUserById(payload.userId);
    if (!user && payload.userId === 'owner-vault' && store.isEnvLoginActive()) {
      user = store.ensureEnvOwnerUser(payload.email);
    }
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

  // Health
  app.get('/api/health', (_req, res) => {
    const aiStatus = getAIProvidersStatus();
    res.json({
      status: 'ok',
      time: Date.now(),
      serverless: Boolean(process.env.VERCEL),
      capitalEnvConfigured: Boolean(
        process.env.CAPITAL_API_KEY?.trim() &&
          process.env.CAPITAL_IDENTIFIER?.trim() &&
          process.env.CAPITAL_API_PASSWORD?.trim(),
      ),
      metaAiConfigured: aiStatus.metaConfigured,
      geminiConfigured: aiStatus.geminiConfigured,
    });
  });

  app.get('/api/ai/status', requireAuth, (_req: AuthedRequest, res) => {
    res.json(getAIProvidersStatus());
  });

  // Authenticated Market Routes
  app.get('/api/market/assets', requireAuth, async (req: AuthedRequest, res) => {
    await syncMarketForUser(req.auth!.user);
    maybeTickServerless();
    res.json({ assets: market.getAssets() });
  });

  app.get('/api/market/signals', requireAuth, async (req: AuthedRequest, res) => {
    await syncMarketForUser(req.auth!.user);
    maybeTickServerless();
    const tf = (req.query.timeframe as Timeframe) || '1H';
    const validTf: Timeframe[] = ['1m', '5m', '15m', '1H', '1D'];
    const timeframe: Timeframe = validTf.includes(tf) ? tf : '1H';
    res.json({ timeframe, signals: market.getSignals(timeframe) });
  });

  app.get('/api/market/charts', requireAuth, async (req: AuthedRequest, res) => {
    await syncMarketForUser(req.auth!.user);
    maybeTickServerless();
    const tf = (req.query.timeframe as Timeframe) || '1H';
    const validTf: Timeframe[] = ['1m', '5m', '15m', '1H', '1D'];
    const timeframe: Timeframe = validTf.includes(tf) ? tf : '1H';
    const rawLimit = Number(req.query.limit) || 120;
    const limit = Math.min(160, Math.max(24, rawLimit));
    const assets = market.getAssets();
    const charts: Record<string, Candle[]> = {};
    for (const asset of assets) {
      charts[asset.symbol] = market.getCandles(asset.symbol, timeframe, limit);
    }
    res.json({ timeframe, charts });
  });

  app.get('/api/market/candles/:symbol', requireAuth, async (req: AuthedRequest, res) => {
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

    const user = req.auth!.user;
    let capitalCandlesLoaded = false;
    const capEx =
      user.exchanges.find((e) => e.provider === 'Capital.com' && e.status === 'Verificado') ||
      user.exchanges.find((e) => e.provider === 'Capital.com');
    if (capEx) {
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
            capitalCandlesLoaded = true;
          }
        } catch {
          // Fall back cleanly if Capital.com price endpoint rejects an asset or times out
        }
      }
    }

    if (!capitalCandlesLoaded) {
      await syncMarketForUser(user);
    }

    const updatedAsset = market.getAsset(symbol) ?? asset;
    const candles = market.getCandles(symbol, timeframe, 160);
    const snapshot = computeTechnicalSnapshot(candles);
    res.json({ asset: updatedAsset, timeframe, candles, snapshot });
  });

  app.get('/api/news', requireAuth, (req, res) => {
    const symbol = typeof req.query.symbol === 'string' ? req.query.symbol : 'ALL';
    res.json({ news: market.getNews(symbol) });
  });

  app.post('/api/backtest', requireAuth, (req, res) => {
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
  app.get('/api/auth/status', (_req, res) => {
    res.json({
      requiresLogin: true,
      needsSetup: store.isSetupRequired(),
      envControlled: store.isEnvLoginActive(),
      serverless: Boolean(process.env.VERCEL),
    });
  });

  app.post('/api/auth/setup', (req, res) => {
    if (!store.isSetupRequired()) {
      res.status(409).json({
        error: 'El acceso privado ya está configurado. Inicia sesión con tu usuario y clave.',
      });
      return;
    }

    const { email, displayName, password, deviceId: reqDevId, deviceName, platform } = req.body as {
      email?: string;
      displayName?: string;
      password?: string;
      deviceId?: string;
      deviceName?: string;
      platform?: string;
    };

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      res.status(400).json({ error: 'Ingresa un correo electrónico válido.' });
      return;
    }
    if (!password || password.length < 8) {
      res.status(400).json({ error: 'La contraseña debe tener al menos 8 caracteres.' });
      return;
    }

    const owner = store.claimOwnerAccount(email, password, displayName);
    const deviceId =
      typeof reqDevId === 'string' && reqDevId.trim()
        ? reqDevId.trim().slice(0, 48)
        : `dev-${crypto.randomUUID().slice(0, 8)}`;
    store.upsertDevice(owner.userId, {
      id: deviceId,
      name: deviceName?.slice(0, 60) || 'Dispositivo Principal',
      platform: platform?.slice(0, 40) || 'Web',
      lastActiveAt: Date.now(),
      online: true,
    });

    const token = signSessionToken({ userId: owner.userId, deviceId, email: owner.email });
    res.status(201).json({
      token,
      deviceId,
      envControlled: store.isEnvLoginActive(),
      serverless: Boolean(process.env.VERCEL),
      workspace: store.toPublicWorkspace(owner),
    });
  });

  app.post('/api/auth/demo', (_req, res) => {
    res.status(403).json({
      error: 'El acceso demo automático está deshabilitado. Inicia sesión con tus credenciales.',
    });
  });

  app.post('/api/auth/register', (_req, res) => {
    res.status(403).json({
      error: 'El registro público está deshabilitado en este terminal privado.',
    });
  });

  app.post('/api/auth/login', (req, res) => {
    if (store.isSetupRequired()) {
      res.status(409).json({
        error: 'Primero configura tu usuario y clave inicial de acceso.',
      });
      return;
    }

    const { email, password, totpCode, deviceId: reqDevId, deviceName, platform } = req.body as {
      email?: string;
      password?: string;
      totpCode?: string;
      deviceId?: string;
      deviceName?: string;
      platform?: string;
    };

    if (!email || !password) {
      res.status(400).json({ error: 'Correo y contraseña requeridos.' });
      return;
    }

    const user = store.verifyLoginCredentials(email, password);
    if (!user) {
      res.status(401).json({
        error: store.isEnvLoginActive()
          ? 'Usuario o clave incorrectos. Verifica que el correo (sin espacios ni ".cor") y la contraseña coincidan exactamente con APP_LOGIN_EMAIL y APP_LOGIN_PASSWORD en Vercel.'
          : 'Usuario o clave incorrectos.',
      });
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

    const deviceId =
      typeof reqDevId === 'string' && reqDevId.trim()
        ? reqDevId.trim().slice(0, 48)
        : `dev-${crypto.randomUUID().slice(0, 8)}`;
    store.upsertDevice(user.userId, {
      id: deviceId,
      name: deviceName?.slice(0, 60) || 'Dispositivo Verificado',
      platform: platform?.slice(0, 40) || 'Web',
      lastActiveAt: Date.now(),
      online: true,
    });

    const token = signSessionToken({ userId: user.userId, deviceId, email: user.email });
    res.json({
      token,
      deviceId,
      envControlled: store.isEnvLoginActive(),
      serverless: Boolean(process.env.VERCEL),
      workspace: store.toPublicWorkspace(user),
    });
  });

  // Protected Workspace Routes
  app.get('/api/workspace', requireAuth, (req: AuthedRequest, res) => {
    res.json({ workspace: store.toPublicWorkspace(req.auth!.user) });
  });

  app.post('/api/user/preferences', requireAuth, (req: AuthedRequest, res) => {
    const user = req.auth!.user;
    const {
      theme,
      riskProfile,
      autoSignalsEnabled,
      aiAnalysisEnabled,
      favoriteSymbols,
      refreshIntervalSec,
      tradingRules,
    } = req.body as {
      theme?: 'dark' | 'light';
      riskProfile?: 'Conservador' | 'Moderado' | 'Agresivo';
      autoSignalsEnabled?: boolean;
      aiAnalysisEnabled?: boolean;
      favoriteSymbols?: unknown;
      refreshIntervalSec?: unknown;
      tradingRules?: Record<string, unknown>;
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
    if (typeof aiAnalysisEnabled === 'boolean') {
      user.aiAnalysisEnabled = aiAnalysisEnabled;
    }
    if (Array.isArray(favoriteSymbols)) {
      const validSymbols = new Set(market.getAssets().map((a) => a.symbol));
      const cleanFavs = Array.from(
        new Set(
          favoriteSymbols
            .filter((s): s is string => typeof s === 'string')
            .map((s) => s.trim())
            .filter((s) => validSymbols.has(s)),
        ),
      );
      user.favoriteSymbols = cleanFavs;
    }
    if (refreshIntervalSec === 2 || refreshIntervalSec === 5) {
      user.refreshIntervalSec = refreshIntervalSec;
    }
    if (tradingRules && typeof tradingRules === 'object') {
      user.tradingRules = sanitizeTradingRules({
        ...sanitizeTradingRules(user.tradingRules),
        ...tradingRules,
      });
    }

    store.save();
    const workspace = store.toPublicWorkspace(user);
    broadcastToUser(user.userId, 'workspace:sync', workspace);
    res.json({ workspace });
  });

  app.post('/api/portfolio/funds', requireAuth, requireUnlocked, (_req: AuthedRequest, res) => {
    res.status(400).json({
      error:
        'Los depósitos, retiros y saldo disponible se gestionan directamente en tu cuenta oficial de Capital.com.',
    });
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
      exchangeId,
      tradingRules,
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
      tradingRules?: unknown;
    };

    if (mergeRequestTradingRules(user, tradingRules)) {
      store.save();
    }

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

    const rules = sanitizeTradingRules(user.tradingRules);
    const schedule = evaluateTradingSchedule(rules);
    if (!schedule.canOpenNewTrades) {
      res.status(403).json({
        error: `Fuera de horario de operación (${schedule.windowLabel} ${schedule.timezone}). Hora actual: ${schedule.currentTimeLabel}. Desactiva el horario en la barra de control si necesitas operar en modo prueba.`,
      });
      return;
    }

    const targetConnector =
      (exchangeId && exchangeId !== 'SIMULATOR'
        ? user.exchanges.find((ex) => ex.id === exchangeId && ex.provider === 'Capital.com')
        : undefined) ||
      user.exchanges.find((ex) => ex.provider === 'Capital.com' && ex.status === 'Verificado') ||
      user.exchanges.find((ex) => ex.provider === 'Capital.com');

    if (!targetConnector) {
      res.status(400).json({
        error: 'Conecta tu cuenta de Capital.com (Demo o Real) en Seguridad y APIs para enviar órdenes.',
      });
      return;
    }

    const creds = store.getDecryptedExchangeCredentials(user.userId, targetConnector.id);
    if (!creds || !creds.identifier) {
      res.status(400).json({
        error:
          'No se pudieron descifrar las credenciales de Capital.com. Vuelve a vincular tu cuenta en Seguridad y APIs.',
      });
      return;
    }

    const execPrice =
      orderType === 'LIMIT' && Number(limitPrice) > 0 ? Number(limitPrice) : asset.price;

    const brokerClient = new CapitalBrokerClient({
      apiKey: creds.apiKey,
      identifier: creds.identifier,
      apiPassword: creds.apiSecret,
      mode: creds.connection.mode,
    });
    const riskManager = new RiskManager(user.quantRiskConfig);
    const quoteMeta = await brokerClient.getLiveQuoteMetadata(asset.symbol);
    const resolvedSpread =
      quoteMeta?.spread ??
      (asset.bid && asset.offer && asset.offer >= asset.bid ? asset.offer - asset.bid : 0);
    const refPrice =
      orderType === 'MARKET' || !orderType
        ? side === 'BUY'
          ? quoteMeta?.offer || asset.offer || execPrice
          : quoteMeta?.bid || asset.bid || execPrice
        : execPrice;
    const { equity: userEquity, available: userAvailable } = resolveUserEquity(
      user,
      Math.max(1000, rules.autoTradeAmountUsd * Math.max(1, rules.autoTradeMaxPositions)),
    );
    const techSnap = computeTechnicalSnapshot(market.getCandles(asset.symbol, '1H'));
    const preTrade = riskManager.validatePreTrade({
      symbol: asset.symbol,
      side,
      source: 'MANUAL',
      orderType: orderType || 'MARKET',
      accountEquity: userEquity,
      availableBalance: userAvailable,
      requestedQuantity: qty,
      referencePrice: refPrice,
      bid: quoteMeta?.bid || asset.bid,
      offer: quoteMeta?.offer || asset.offer,
      spread: resolvedSpread,
      stopLossPrice: Number(stopLoss) > 0 ? Number(stopLoss) : undefined,
      atr: techSnap.atr14 ?? undefined,
      dailyRealizedPnl: computeDailyRealizedPnl(user.transactions),
      minDealSize: quoteMeta?.minDealSize,
    });

    if (!preTrade.allowed) {
      const rejectReason = preTrade.reasons.join(' | ');
      const { entry, nextList } = orderTelemetry.record(user.orderTelemetry, {
        symbol: asset.symbol,
        side,
        source: 'MANUAL',
        orderType: orderType || 'MARKET',
        status: 'REJECTED',
        requestedPrice: refPrice,
        decision: preTrade,
        rejectionReason: rejectReason,
      });
      user.orderTelemetry = nextList;
      store.save();
      res.status(403).json({
        error: `Orden bloqueada por Risk Manager: ${rejectReason}`,
        riskDecision: preTrade,
        telemetry: entry,
      });
      return;
    }

    try {
      const capitalOrder = await brokerClient.placeOrder({
        appSymbol: asset.symbol,
        side,
        orderType: orderType || 'MARKET',
        quantity: preTrade.finalQuantity,
        limitPrice: orderType !== 'MARKET' ? Number(limitPrice) : undefined,
        stopLoss: Number(stopLoss) > 0 ? Number(stopLoss) : undefined,
        takeProfit: Number(takeProfit) > 0 ? Number(takeProfit) : undefined,
      });

      const executedFill = capitalOrder.executedPrice ?? execPrice;
      const { entry: telemetryEntry, nextList } = orderTelemetry.record(user.orderTelemetry, {
        symbol: asset.symbol,
        side,
        source: 'MANUAL',
        orderType: orderType || 'MARKET',
        status: 'EXECUTED',
        requestedPrice: refPrice,
        executedPrice: executedFill,
        decision: {
          ...preTrade,
          spread: capitalOrder.spread ?? preTrade.spread,
          spreadPct:
            capitalOrder.spread && refPrice > 0
              ? Number(((capitalOrder.spread / refPrice) * 100).toFixed(4))
              : preTrade.spreadPct,
        },
        dealReference: capitalOrder.dealReference,
      });
      user.orderTelemetry = nextList;

      const envLabel = creds.connection.mode === 'Paper' ? 'Capital.com Demo' : 'Capital.com Live';

      user.transactions.unshift({
        id: `CAP-${capitalOrder.dealReference.slice(0, 8)}`,
        timestamp: Date.now(),
        symbol: asset.symbol,
        type: side === 'BUY' ? 'COMPRA' : 'VENTA',
        orderType: orderType || 'MARKET',
        quantity: capitalOrder.size,
        price: Number(executedFill.toFixed(asset.decimals)),
        total: Number((capitalOrder.size * executedFill).toFixed(2)),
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
      res.json({ workspace, capitalOrder, riskDecision: preTrade, telemetry: telemetryEntry });
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : 'Error ejecutando la operación en Capital.com.';
      const { nextList } = orderTelemetry.record(user.orderTelemetry, {
        symbol: asset.symbol,
        side,
        source: 'MANUAL',
        orderType: orderType || 'MARKET',
        status: 'BROKER_ERROR',
        requestedPrice: refPrice,
        decision: preTrade,
        rejectionReason: message,
      });
      user.orderTelemetry = nextList;
      store.save();
      res.status(400).json({ error: message });
    }
  });

  // Quantitative Analytics, RiskManager Config & Order Telemetry Routes
  app.get('/api/quant/analytics', requireAuth, (req: AuthedRequest, res) => {
    const user = req.auth!.user;
    const useSample = req.query.sample === 'true' || req.query.sample === '1';
    const initialEquityParam = Number(req.query.initialEquity);
    const { equity: cachedEquity } = resolveUserEquity(
      user,
      Number.isFinite(initialEquityParam) && initialEquityParam > 0 ? initialEquityParam : 1000,
    );
    const initialEquity =
      Number.isFinite(initialEquityParam) && initialEquityParam > 0
        ? initialEquityParam
        : cachedEquity;

    const realTrades = transactionsToQuantTrades(user.transactions);
    const usingSampleData = useSample || realTrades.length < 3;
    const tradesForMetrics = usingSampleData ? DEMO_SAMPLE_TRADES : realTrades;

    const metrics = calculateQuantMetrics(tradesForMetrics, {
      initialEquity: usingSampleData ? Math.max(initialEquity, 1000) : initialEquity,
      monteCarloIterations: 500,
      monteCarloSeed: 42,
    });
    const config = sanitizeRiskManagerConfig(user.quantRiskConfig);
    const riskManager = new RiskManager(config);
    const dailyRealizedPnl = computeDailyRealizedPnl(user.transactions);
    const circuitBreaker = riskManager.evaluateDailyCircuitBreaker(dailyRealizedPnl, initialEquity);

    res.json({
      metrics,
      realTradesCount: realTrades.length,
      usingSampleData,
      equityReference: initialEquity,
      riskConfig: config,
      circuitBreaker,
      telemetry: Array.isArray(user.orderTelemetry) ? user.orderTelemetry.slice(0, 60) : [],
      generatedAt: Date.now(),
    });
  });

  app.patch('/api/quant/config', requireAuth, requireUnlocked, (req: AuthedRequest, res) => {
    const user = req.auth!.user;
    const incoming = (req.body ?? {}) as Partial<RiskManagerConfig>;
    const current = sanitizeRiskManagerConfig(user.quantRiskConfig);
    const updated = sanitizeRiskManagerConfig({
      ...current,
      ...incoming,
    });
    user.quantRiskConfig = updated;
    store.save();

    const { equity } = resolveUserEquity(user, 1000);
    const riskManager = new RiskManager(updated);
    const circuitBreaker = riskManager.evaluateDailyCircuitBreaker(
      computeDailyRealizedPnl(user.transactions),
      equity,
    );

    res.json({
      riskConfig: updated,
      circuitBreaker,
    });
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

    const validProviders: ExchangeConnection['provider'][] = ['Capital.com'];
    if (!provider || !validProviders.includes(provider)) {
      res.status(400).json({ error: 'Solo se admite el broker Capital.com.' });
      return;
    }
    if (!apiKey || apiKey.trim().length < 6 || !apiSecret || apiSecret.trim().length < 6) {
      res.status(400).json({ error: 'API Key y Contraseña de API deben tener al menos 6 caracteres.' });
      return;
    }

    const cleanMode: 'Live' | 'Paper' = mode === 'Live' ? 'Live' : 'Paper';
    const cleanKey = apiKey.trim();
    const cleanSecret = apiSecret.trim();
    const cleanIdentifier = identifier?.trim() || '';

    if (!cleanIdentifier) {
      res.status(400).json({
        error: 'Para conectar Capital.com ingresa también tu correo de acceso (Identifier).',
      });
      return;
    }

    let status: ExchangeConnection['status'] = 'Conectado';
    let message = 'API de Capital.com cifrada con AES-256-GCM y vinculada.';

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

    user.exchanges.unshift({
      id: `EX-${crypto.randomUUID().slice(0, 6).toUpperCase()}`,
      provider: 'Capital.com',
      label:
        label?.trim().slice(0, 40) ||
        `Capital.com ${cleanMode === 'Paper' ? 'Demo' : 'Real'}`,
      mode: cleanMode,
      maskedKey: maskApiKey(cleanKey),
      encryptedApiKey: encryptSecret(cleanKey),
      encryptedApiSecret: encryptSecret(cleanSecret),
      encryptedIdentifier: encryptSecret(cleanIdentifier),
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
    const ex = user.exchanges.find((e) => e.id === req.params.id && e.provider === 'Capital.com');
    if (!ex) {
      res.status(404).json({ error: 'Conector de Capital.com no encontrado.' });
      return;
    }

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
    } catch (err: unknown) {
      ex.status = 'Error';
      store.save();
      const workspace = store.toPublicWorkspace(user);
      broadcastToUser(user.userId, 'workspace:sync', workspace);
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Fallo al verificar credenciales con Capital.com.',
      });
    }
  });

  // Live Risk Guard + Automated Buy/Sell evaluation endpoint
  app.post('/api/risk/evaluate', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.auth!.user;
    if (mergeRequestTradingRules(user, req.body?.tradingRules)) {
      store.save();
    }
    const rawTf = req.body?.timeframe as Timeframe | undefined;
    const primaryTf: Timeframe =
      rawTf && ALL_AUTO_TRADE_TIMEFRAMES.includes(rawTf) ? rawTf : '15m';

    if (user.vaultLocked) {
      const rules = sanitizeTradingRules(user.tradingRules);
      const schedule = evaluateTradingSchedule(rules);
      res.json({
        workspace: store.toPublicWorkspace(user),
        closedEvents: [],
        openedEvents: [],
        guardStatuses: {},
        autoTradeCandidates: scanUserAutoTradeSignals(user, primaryTf),
        autoTradeDiagnostics: {
          blockedBy: 'LOCKED',
          message: 'La bóveda está bloqueada.',
          scheduleWindowLabel: schedule.windowLabel,
          currentTimeLabel: schedule.currentTimeLabel,
          lastErrors: [],
          evaluatedAt: Date.now(),
        } satisfies AutoTradeDiagnostics,
      });
      return;
    }
    const {
      closedEvents,
      openedEvents,
      guardStatuses,
      candidates,
      autoTradeDiagnostics,
    } = await executeAutomatedTradeCycle(user, undefined, primaryTf);
    res.json({
      workspace: store.toPublicWorkspace(user),
      closedEvents,
      openedEvents,
      guardStatuses,
      autoTradeCandidates: candidates,
      autoTradeDiagnostics,
    });
  });

  app.post('/api/autotrade/scan', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.auth!.user;
    if (mergeRequestTradingRules(user, req.body?.tradingRules)) {
      store.save();
    }
    const rawTf = req.body?.timeframe as Timeframe | undefined;
    const primaryTf: Timeframe =
      rawTf && ALL_AUTO_TRADE_TIMEFRAMES.includes(rawTf) ? rawTf : '15m';

    await syncMarketForUser(user);
    const rules = sanitizeTradingRules(user.tradingRules);
    const schedule = evaluateTradingSchedule(rules);
    if (user.vaultLocked || !rules.autoTradeEnabled) {
      const candidates = scanUserAutoTradeSignals(user, primaryTf);
      res.json({
        workspace: store.toPublicWorkspace(user),
        candidates,
        closedEvents: [],
        openedEvents: [],
        guardStatuses: {},
        schedule,
        autoTradeDiagnostics: {
          blockedBy: user.vaultLocked ? 'LOCKED' : 'DISABLED',
          message: user.vaultLocked
            ? 'La bóveda está bloqueada.'
            : `Escaneo informativo (${candidates.filter((c) => c.eligible).length} señales >= ${rules.autoTradeMinConfidence}%). Activa "Automatizar Compra / Venta" para ejecutar.`,
          scheduleWindowLabel: schedule.windowLabel,
          currentTimeLabel: schedule.currentTimeLabel,
          lastErrors: autoTradeErrorsByUser.get(user.userId) ?? [],
          evaluatedAt: Date.now(),
        } satisfies AutoTradeDiagnostics,
      });
      return;
    }
    const {
      closedEvents,
      openedEvents,
      guardStatuses,
      candidates,
      autoTradeDiagnostics,
    } = await executeAutomatedTradeCycle(user, undefined, primaryTf);
    res.json({
      workspace: store.toPublicWorkspace(user),
      candidates,
      closedEvents,
      openedEvents,
      guardStatuses,
      schedule,
      autoTradeDiagnostics,
    });
  });

  // One-tap Close All Positions & Cancel Pending Orders (Capital.com + Simulador Local)
  app.post('/api/positions/close-all', requireAuth, requireUnlocked, async (req: AuthedRequest, res) => {
    const user = req.auth!.user;
    const now = Date.now();
    let closedLocalCount = 0;
    let closedCapitalPositions = 0;
    let cancelledCapitalOrders = 0;
    const errors: string[] = [];

    // 1. Close all local simulator positions (Long & Short)
    const localPositions = [...user.positions];
    for (const pos of localPositions) {
      const asset = market.getAsset(pos.symbol);
      const execPrice = asset?.price ?? pos.avgEntryPrice;
      const decimals = asset?.decimals ?? 2;
      const posSide: OrderSide = pos.side === 'SELL' ? 'SELL' : 'BUY';
      const gross = pos.quantity * execPrice;
      const fee = Number((gross * 0.0008).toFixed(2));
      const uplUsd =
        posSide === 'SELL'
          ? (pos.avgEntryPrice - execPrice) * pos.quantity
          : (execPrice - pos.avgEntryPrice) * pos.quantity;
      const realizedPnl = Number((uplUsd - fee).toFixed(2));
      const returnedCash =
        posSide === 'SELL'
          ? Math.max(0, pos.quantity * pos.avgEntryPrice + uplUsd - fee)
          : Math.max(0, gross - fee);
      user.cashBalance += returnedCash;

      user.transactions.unshift({
        id: `TX-${Math.floor(1000 + Math.random() * 9000)}`,
        timestamp: now,
        symbol: pos.symbol,
        type: posSide === 'SELL' ? 'COMPRA' : 'VENTA',
        orderType: 'MARKET',
        quantity: pos.quantity,
        price: Number(execPrice.toFixed(decimals)),
        total: Number(gross.toFixed(2)),
        fee,
        pnl: realizedPnl,
        exchange: pos.exchangeSource || 'Simulador Local',
        notes: 'Cierre masivo al toque (Cerrar Todas)',
      });
      closedLocalCount += 1;
    }
    user.positions = [];

    // 2. Close all open positions & working orders in connected Capital.com accounts
    const capitalConnectors = user.exchanges.filter((e) => e.provider === 'Capital.com');
    for (const cap of capitalConnectors) {
      const creds = store.getDecryptedExchangeCredentials(user.userId, cap.id);
      if (!creds?.identifier) continue;
      const credsPayload: CapitalCredentials = {
        apiKey: creds.apiKey,
        identifier: creds.identifier,
        apiPassword: creds.apiSecret,
        mode: cap.mode,
      };
      try {
        const snap = await fetchCapitalAccountSnapshot(credsPayload);
        for (const capPos of snap.positions) {
          try {
            await closeCapitalPosition(credsPayload, capPos.dealId);
            closedCapitalPositions += 1;
            user.transactions.unshift({
              id: `CAP-ALL-${capPos.dealId.slice(0, 7)}`,
              timestamp: now,
              symbol: capPos.epic,
              type: 'VENTA',
              orderType: 'MARKET',
              quantity: capPos.size,
              price: capPos.bid || capPos.level,
              total: Number((capPos.size * (capPos.bid || capPos.level)).toFixed(2)),
              fee: 0,
              pnl: Number(capPos.upl.toFixed(2)),
              exchange: cap.label,
              notes: 'Cierre masivo al toque en Capital.com',
            });
          } catch (err: unknown) {
            errors.push(`${capPos.epic}: ${err instanceof Error ? err.message : 'Error al cerrar'}`);
          }
        }
        for (const ord of snap.workingOrders) {
          try {
            await cancelCapitalWorkingOrder(credsPayload, ord.dealId);
            cancelledCapitalOrders += 1;
          } catch (err: unknown) {
            errors.push(`Orden ${ord.epic}: ${err instanceof Error ? err.message : 'Error al cancelar'}`);
          }
        }
      } catch (err: unknown) {
        errors.push(`${cap.label}: ${err instanceof Error ? err.message : 'Error consultando Capital.com'}`);
      }
    }

    user.positionPeaks = {};
    const totalClosed = closedLocalCount + closedCapitalPositions + cancelledCapitalOrders;
    const summaryMsg =
      totalClosed > 0
        ? `Cierre masivo completado: ${closedCapitalPositions} pos. Capital.com, ${cancelledCapitalOrders} órdenes Capital.com y ${closedLocalCount} pos. locales cerradas.`
        : 'No había posiciones abiertas ni órdenes pendientes por cerrar.';

    if (totalClosed > 0) {
      user.notifications.unshift({
        id: `NOTIF-${crypto.randomUUID().slice(0, 6)}`,
        title: 'Cierre Masivo Ejecutado',
        message: summaryMsg,
        severity: 'info',
        createdAt: now,
        read: false,
      });
      if (user.notifications.length > 40) user.notifications.pop();
    }

    store.save();
    const workspace = store.toPublicWorkspace(user);
    broadcastToUser(user.userId, 'workspace:sync', workspace);
    res.json({
      ok: errors.length === 0,
      workspace,
      closedLocalCount,
      closedCapitalPositions,
      cancelledCapitalOrders,
      errors,
      message: summaryMsg,
    });
  });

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
      const rawHeaderRules = req.headers['x-trading-rules'];
      if (typeof rawHeaderRules === 'string' && rawHeaderRules.trim()) {
        try {
          if (mergeRequestTradingRules(user, JSON.parse(rawHeaderRules))) {
            store.save();
          }
        } catch {
          // ignore malformed header JSON
        }
      }

      const credsPayload: CapitalCredentials = {
        apiKey: creds.apiKey,
        identifier: creds.identifier,
        apiPassword: creds.apiSecret,
        mode: target.mode,
      };
      let [snap] = await Promise.all([
        fetchCapitalAccountSnapshot(credsPayload),
        syncCapitalQuotesWithCoverage(credsPayload),
      ]);

      let autoClosedEvents: AutoClosedEvent[] = [];
      let autoOpenedEvents: AutoOpenedEvent[] = [];
      let guardStatuses: Record<string, GuardStatusEntry> = {};
      let autoTradeCandidates: AutoTradeSignal[] = [];
      let autoTradeDiagnostics: AutoTradeDiagnostics | undefined;

      if (req.query.autoGuard === '1' && !user.vaultLocked) {
        const evalResult = await executeAutomatedTradeCycle(user, {
          creds: credsPayload,
          positions: snap.positions,
          exchangeLabel: `${target.label} (${target.mode === 'Paper' ? 'Demo' : 'Live'})`,
        });
        autoClosedEvents = evalResult.closedEvents;
        autoOpenedEvents = evalResult.openedEvents;
        guardStatuses = evalResult.guardStatuses;
        autoTradeCandidates = evalResult.candidates;
        autoTradeDiagnostics = evalResult.autoTradeDiagnostics;
        if (
          autoClosedEvents.some((ev) => ev.source === 'CAPITAL') ||
          autoOpenedEvents.some((ev) => ev.source === 'CAPITAL')
        ) {
          try {
            snap = await fetchCapitalAccountSnapshot(credsPayload);
          } catch {
            // Keep prior snapshot filtered if refresh fails transiently
          }
        }
      }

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
        autoClosedEvents,
        autoOpenedEvents,
        guardStatuses,
        autoTradeCandidates,
        autoTradeDiagnostics,
        workspace:
          autoClosedEvents.length > 0 || autoOpenedEvents.length > 0
            ? store.toPublicWorkspace(user)
            : undefined,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error consultando cuenta en Capital.com.';
      const isTransient = /too-many\.requests|límite temporal|Tiempo de espera agotado|rate.?limit/i.test(
        msg,
      );
      if (!isTransient) {
        target.status = 'Error';
        store.save();
      }
      res.status(isTransient ? 429 : 400).json({
        error: msg,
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
    if (req.params.id === 'EX-ENV-CAPITAL') {
      user.envCapitalDismissed = true;
    }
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
      if (!store.verifyUserPasswordSecret(user, String(password || ''))) {
        res.status(401).json({ error: 'Contraseña incorrecta.' });
        return;
      }
    } else {
      res.status(401).json({ error: 'Se requiere autenticación con contraseña, 2FA o biometría.' });
      return;
    }

    user.vaultLocked = false;
    store.save();
    const workspace = store.toPublicWorkspace(user);
    broadcastToUser(user.userId, 'workspace:sync', workspace);
    res.json({ workspace });
  });

  app.post('/api/security/password', requireAuth, requireUnlocked, (req: AuthedRequest, res) => {
    const user = req.auth!.user;
    const { currentPassword, newPassword } = req.body as {
      currentPassword?: string;
      newPassword?: string;
    };
    if (!newPassword || newPassword.length < 8) {
      res.status(400).json({ error: 'La nueva contraseña debe tener al menos 8 caracteres.' });
      return;
    }
    const result = store.updateOwnerPassword(user, String(currentPassword || ''), newPassword);
    if (!result.ok) {
      res.status(400).json({ error: result.error || 'No se pudo actualizar la contraseña.' });
      return;
    }
    res.json({ ok: true, message: 'Contraseña de acceso actualizada correctamente.' });
  });

  function extractGroundingSources(response: unknown): GroundingSourceLink[] {
    const resp = response as {
      candidates?: Array<{
        groundingMetadata?: {
          groundingChunks?: Array<{ web?: { uri?: string; title?: string } }>;
        };
      }>;
    };
    const chunks = resp?.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
    const seen = new Set<string>();
    const links: GroundingSourceLink[] = [];
    for (const chunk of chunks) {
      const uri = chunk?.web?.uri?.trim();
      if (!uri || seen.has(uri)) continue;
      seen.add(uri);
      links.push({
        title: chunk?.web?.title?.trim() || 'Fuente de noticias',
        uri,
      });
      if (links.length >= 6) break;
    }
    return links;
  }

  function extractJsonObject(rawText: string): Record<string, unknown> | null {
    const cleaned = rawText
      .replace(/```json\s*/gi, '')
      .replace(/```/g, '')
      .trim();
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start < 0 || end <= start) return null;
    try {
      const parsed = JSON.parse(cleaned.slice(start, end + 1)) as unknown;
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  }

  async function runUnifiedAIJson(params: {
    preferred?: AIProviderPreference;
    systemInstruction: string;
    prompt: string;
    liveNewsQuery?: { symbol: string; name: string };
  }): Promise<{
    parsed: Record<string, unknown>;
    sources: GroundingSourceLink[];
    providerUsed: 'META' | 'GEMINI';
    modelUsed: string;
    latencyMs: number;
  }> {
    const metaCfg = getMetaApiConfig();
    const gemini = getGeminiClient();
    const pref: AIProviderPreference =
      params.preferred === 'META' || params.preferred === 'GEMINI' ? params.preferred : 'AUTO';

    if (pref === 'META' && !metaCfg) {
      throw Object.assign(
        new Error(
          'Clave META_API_KEY (o LLAMA_API_KEY) no configurada en el servidor. Agrégala en las variables de entorno (Vercel o Secrets) para activar Meta Llama en tiempo real.',
        ),
        { statusCode: 503 },
      );
    }
    if (pref === 'GEMINI' && !gemini) {
      throw Object.assign(
        new Error(
          'Clave GEMINI_API_KEY no configurada en el servidor. Configúrala en Vercel o Secrets para usar Gemini con Google Search.',
        ),
        { statusCode: 503 },
      );
    }
    if (!metaCfg && !gemini) {
      throw Object.assign(
        new Error(
          'No hay clave IA configurada en el servidor. Configura META_API_KEY (Meta Llama en tiempo real) o GEMINI_API_KEY en Vercel / Secrets.',
        ),
        { statusCode: 503 },
      );
    }

    const order: Array<'META' | 'GEMINI'> =
      pref === 'META'
        ? ['META']
        : pref === 'GEMINI'
          ? ['GEMINI']
          : metaCfg && gemini
            ? ['META', 'GEMINI']
            : metaCfg
              ? ['META']
              : ['GEMINI'];

    let lastErr: Error | null = null;
    for (const provider of order) {
      if (provider === 'META' && metaCfg) {
        try {
          const newsRes = params.liveNewsQuery
            ? await fetchLiveCurrencyNews(params.liveNewsQuery.symbol, params.liveNewsQuery.name, 5)
            : { headlines: [], sources: [] };
          const newsBlock =
            newsRes.headlines.length > 0
              ? `\nTITULARES REALES DE INTERNET EN DIRECTO PARA ${params.liveNewsQuery!.symbol}:\n${newsRes.headlines
                  .map((h, idx) => `${idx + 1}. ${h.title}${h.pubDate ? ` (${h.pubDate})` : ''}`)
                  .join('\n')}\n`
              : '\n(No se recibieron titulares RSS externos en este segundo; basa la evaluación en las métricas técnicas y noticias del mercado disponibles.)\n';

          const metaPrompt = `${params.prompt}\n${newsBlock}\nIMPORTANTE: Devuelve exclusivamente un único objeto JSON válido sin bloques markdown ni texto extra.`;
          const resMeta = await callMetaLlamaChat({
            config: metaCfg,
            systemInstruction: params.systemInstruction,
            prompt: metaPrompt,
          });
          const parsed = extractJsonObject(resMeta.text);
          if (!parsed) {
            throw new Error('La API de Meta no devolvió un JSON válido.');
          }
          return {
            parsed,
            sources: newsRes.sources,
            providerUsed: 'META',
            modelUsed: resMeta.modelUsed,
            latencyMs: resMeta.latencyMs,
          };
        } catch (err: unknown) {
          lastErr = err instanceof Error ? err : new Error('Error consultando API de Meta.');
        }
      }

      if (provider === 'GEMINI' && gemini) {
        const startedAt = Date.now();
        try {
          const response = await gemini.models.generateContent({
            model: 'gemini-4-hydrogen',
            contents: params.prompt,
            config: {
              systemInstruction: params.systemInstruction,
              tools: [{ googleSearch: {} }],
            },
          });
          const sources = extractGroundingSources(response);
          const parsed = extractJsonObject(response.text ?? '');
          if (!parsed) {
            throw new Error('Gemini no devolvió un objeto JSON válido.');
          }
          return {
            parsed,
            sources,
            providerUsed: 'GEMINI',
            modelUsed: 'gemini-4-hydrogen',
            latencyMs: Date.now() - startedAt,
          };
        } catch (err: unknown) {
          lastErr = err instanceof Error ? err : new Error('Error consultando Gemini.');
        }
      }
    }

    throw lastErr || new Error('No se pudo completar el análisis IA.');
  }

  // AI Trading Recommendation grounded on live world news (Meta Llama or Gemini API)
  app.post('/api/ai/recommend', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.auth!.user;
    const { symbol, timeframe, marketScope, aiProvider } = req.body as {
      symbol?: string;
      timeframe?: Timeframe;
      marketScope?: string;
      aiProvider?: AIProviderPreference;
    };
    const targetSymbol = symbol || 'NVDA';
    const tf: Timeframe =
      timeframe && ['1m', '5m', '15m', '1H', '1D'].includes(timeframe) ? timeframe : '1H';

    await syncMarketForUser(user);

    const asset = market.getAsset(targetSymbol);
    if (!asset) {
      res.status(404).json({ error: 'Activo no encontrado.' });
      return;
    }

    const candles = market.getCandles(targetSymbol, tf, 90);
    const snap = computeTechnicalSnapshot(candles);
    const allSignals = market.getSignals(tf);
    const scopeText =
      typeof marketScope === 'string' && marketScope.trim()
        ? marketScope.trim().slice(0, 80)
        : asset.exchange;
    const scopeSignals = allSignals
      .filter((s) => scopeText === 'Todas las bolsas' || s.exchange === asset.exchange || s.category === asset.category)
      .slice(0, 6)
      .map((s) => `${s.symbol} (${s.exchange}): $${s.price.toFixed(s.decimals)} [${s.action} ${s.confidence}%, var ${s.changePct.toFixed(2)}%]`)
      .join(' | ');

    const todayStr = new Date().toISOString().slice(0, 10);
    const prompt = `Fecha actual: ${todayStr}.
Eres un estratega cuantitativo y macroeconómico institucional. Consulta noticias mundiales reales (tasas de interés, Fed/BCE/BoJ, conflictos geopolíticos, aranceles, datos de inflación/empleo y noticias directas del activo) que estén afectando HOY al mercado "${scopeText}" y especialmente a ${asset.symbol} (${asset.name}).

IMPORTANTE: Evalúa de forma verídica y objetiva si conviene COMPRAR, VENDER o ESPERAR combinando las noticias mundiales reales con los datos en vivo del broker (${asset.dataSource}):
- Bolsa / Mercado: ${scopeText}
- Otros activos en este mercado: ${scopeSignals || asset.symbol}
- Activo principal: ${asset.symbol} (${asset.name}) | Fuente precio: ${asset.dataSource}
- Precio en vivo actual: ${asset.price} ${asset.currency}${asset.bid ? ` (Bid ${asset.bid} / Ask ${asset.offer ?? asset.price})` : ''} | Variación 24h: ${asset.changePct}%
- Temporalidad: ${tf}
- Indicadores técnicos en vivo:
  * EMA 20: ${snap.ema20?.toFixed(asset.decimals) ?? 'N/D'} | EMA 50: ${snap.ema50?.toFixed(asset.decimals) ?? 'N/D'}
  * RSI (14): ${snap.rsi14?.toFixed(2) ?? 'N/D'} | MACD Hist: ${snap.macdHistogram?.toFixed(4) ?? 'N/D'}
  * Bollinger: Sup ${snap.bollingerUpper?.toFixed(asset.decimals) ?? 'N/D'} / Inf ${snap.bollingerLower?.toFixed(asset.decimals) ?? 'N/D'}
  * Soporte: ${snap.support.toFixed(asset.decimals)} | Resistencia: ${snap.resistance.toFixed(asset.decimals)} | ATR(14): ${snap.atr14?.toFixed(asset.decimals) ?? 'N/D'}
- Perfil de riesgo: ${user.riskProfile} | Broker conectado: Capital.com

Responde EXCLUSIVAMENTE en español con un único objeto JSON válido (sin texto adicional fuera del JSON) con esta estructura exacta:
{
  "action": "COMPRAR" | "VENDER" | "ESPERAR",
  "confidence": número entre 10 y 99,
  "entryPrice": número cercano al precio en vivo (${asset.price}),
  "stopLoss": número realista de protección,
  "takeProfit": número objetivo realista,
  "riskReward": "1:X.X",
  "suggestedAllocationPct": número entre 1 y 25,
  "macroContext": "Resumen breve de 2 frases con los problemas mundiales, decisiones económicas o noticias reales que impactan este activo.",
  "thesis": "Explicación honesta y fundamentada combinando macro mundial + análisis técnico.",
  "brokerSteps": ["Paso 1...", "Paso 2...", "Paso 3..."],
  "riskWarning": "Advertencia objetiva de riesgo."
}`;

    try {
      const { parsed, sources } = await runUnifiedAIJson({
        preferred: aiProvider,
        systemInstruction:
          'Eres un analista financiero verídico. Evalúa noticias actuales de economía y geopolítica mundial e indicadores técnicos en tiempo real antes de responder. Responde solo un objeto JSON válido en español. No inventes eventos ni prometas ganancias seguras.',
        prompt,
        liveNewsQuery: { symbol: asset.symbol, name: asset.name },
      });

      const rawAction = String(parsed.action || '').toUpperCase();
      const action: AIRecommendation['action'] =
        rawAction === 'COMPRAR' || rawAction === 'VENDER' ? rawAction : 'ESPERAR';

      const recommendation: AIRecommendation = {
        symbol: asset.symbol,
        action,
        confidence: Math.min(99, Math.max(10, Number(parsed.confidence) || 65)),
        entryPrice: Number(parsed.entryPrice) > 0 ? Number(parsed.entryPrice) : snap.suggestedEntry,
        stopLoss: Number(parsed.stopLoss) > 0 ? Number(parsed.stopLoss) : snap.suggestedStopLoss,
        takeProfit: Number(parsed.takeProfit) > 0 ? Number(parsed.takeProfit) : snap.suggestedTakeProfit,
        riskReward: typeof parsed.riskReward === 'string' && parsed.riskReward ? parsed.riskReward : '1:2.2',
        suggestedAllocationPct: Math.min(35, Math.max(1, Number(parsed.suggestedAllocationPct) || 5)),
        macroContext:
          typeof parsed.macroContext === 'string' && parsed.macroContext.trim()
            ? parsed.macroContext.trim()
            : undefined,
        thesis:
          typeof parsed.thesis === 'string' && parsed.thesis.trim()
            ? parsed.thesis.trim()
            : snap.reasons.join(' '),
        brokerSteps:
          Array.isArray(parsed.brokerSteps) && parsed.brokerSteps.length > 0
            ? parsed.brokerSteps.map((s) => String(s))
            : [
                'Verifica el spread Bid/Ask actual antes de confirmar en Capital.com.',
                'Configura el Stop-Loss y Take-Profit sugeridos en la boleta.',
              ],
        riskWarning:
          typeof parsed.riskWarning === 'string' && parsed.riskWarning.trim()
            ? parsed.riskWarning.trim()
            : 'El mercado financiero conlleva riesgo real de pérdida por noticias macro imprevistas.',
        sources,
        modeUsed: 'AI_WEB',
        generatedAt: Date.now(),
      };
      upsertUserAiVerdict(user.userId, {
        symbol: recommendation.symbol,
        action: recommendation.action,
        confidence: recommendation.confidence,
        macroReason: recommendation.macroContext || recommendation.thesis,
        stopLoss: recommendation.stopLoss,
        takeProfit: recommendation.takeProfit,
        sources: recommendation.sources,
        updatedAt: recommendation.generatedAt,
      });
      res.json({ recommendation });
    } catch (err: unknown) {
      const statusCode = (err as { statusCode?: number })?.statusCode;
      const msg = err instanceof Error ? err.message : 'Error al consultar el servicio de IA.';
      const status =
        statusCode === 503
          ? 503
          : msg.includes('403') || msg.includes('401') || msg.includes('PERMISSION_DENIED')
            ? 403
            : msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')
              ? 429
              : 502;
      res.status(status).json({
        error: statusCode === 503 ? msg : `Error del asesor IA: ${msg}`,
      });
    }
  });

  // Batch AI + World News evaluation for Watchlist / Favorite Cards (Meta Llama or Gemini)
  app.post('/api/ai/scan-favorites', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.auth!.user;
    const { symbols, timeframe, aiProvider } = req.body as {
      symbols?: unknown;
      timeframe?: Timeframe;
      aiProvider?: AIProviderPreference;
    };
    const tf: Timeframe =
      timeframe && ['1m', '5m', '15m', '1H', '1D'].includes(timeframe) ? timeframe : '1H';

    await syncMarketForUser(user);

    const requested = Array.isArray(symbols)
      ? symbols.filter((s): s is string => typeof s === 'string').map((s) => s.trim())
      : user.favoriteSymbols && user.favoriteSymbols.length > 0
        ? user.favoriteSymbols
        : ['BTC-USD', 'EUR/USD', 'GBP/USD', 'USD/JPY', 'XAU/USD', 'NVDA'];

    const targetAssets = requested
      .map((sym) => market.getAsset(sym))
      .filter((a): a is NonNullable<typeof a> => Boolean(a))
      .slice(0, 6);

    if (targetAssets.length === 0) {
      res.status(400).json({ error: 'No se encontraron símbolos válidos para evaluar.' });
      return;
    }

    const snapshotsSummary = targetAssets
      .map((a) => {
        const candles = market.getCandles(a.symbol, tf, 90);
        const snap = computeTechnicalSnapshot(candles);
        const q = computeQuantitativeAnalysis(a, candles);
        return `- ${a.symbol} (${a.name}, ${a.dataSource}): Precio $${a.price.toFixed(a.decimals)}, Var24h ${a.changePct}%, RSI ${snap.rsi14?.toFixed(1) ?? 'N/D'}, Estocástico %K ${snap.stochK?.toFixed(1) ?? 'N/D'}/%D ${snap.stochD?.toFixed(1) ?? 'N/D'}, ADX ${snap.adx14?.toFixed(1) ?? 'N/D'} (${q.regime}), CCI ${snap.cci20?.toFixed(1) ?? 'N/D'}, MT5 ${q.buyVotes}C/${q.sellVotes}V/${q.totalIndicators}, Backtest ${q.winRatePct}% PF ${q.profitFactor} Esp ${q.expectancyPct}%, Grado Quant ${q.grade}, SL ref $${snap.suggestedStopLoss.toFixed(a.decimals)}, TP ref $${snap.suggestedTakeProfit.toFixed(a.decimals)}`;
      })
      .join('\n');

    const todayStr = new Date().toISOString().slice(0, 10);
    const prompt = `Fecha actual: ${todayStr}.
Actúa como AGENTE CUANTITATIVO + ANALISTA MACROECONÓMICO.
Combina dos fuentes reales: (1) noticias económicas y geopolíticas mundiales reales de HOY en Internet (bancos centrales, dólar, conflictos, inflación, regulación cripto, bolsas globales) y (2) el cálculo MT5/cuantitativo histórico de cada activo (Estocástico, ADX, CCI, backtest, esperanza matemática y spread/ATR) en temporalidad ${tf}:

${snapshotsSummary}

Responde EXCLUSIVAMENTE con un objeto JSON válido con la clave "verdicts", donde cada clave es el símbolo exacto del activo:
{
  "verdicts": {
    "SIMBOLO": {
      "action": "COMPRAR" | "VENDER" | "ESPERAR",
      "confidence": número 10..99,
      "macroReason": "1 frase concreta citando la noticia mundial o factor técnico real que justifica la señal.",
      "stopLoss": número,
      "takeProfit": número
    }
  }
}`;

    try {
      const { parsed, sources, providerUsed, modelUsed, latencyMs } = await runUnifiedAIJson({
        preferred: aiProvider,
        systemInstruction:
          'Analiza de forma verídica usando eventos mundiales actuales e indicadores en vivo. Devuelve únicamente JSON válido en español.',
        prompt,
        liveNewsQuery: { symbol: targetAssets[0].symbol, name: 'forex crypto gold stocks' },
      });

      const rawVerdicts =
        parsed.verdicts && typeof parsed.verdicts === 'object'
          ? (parsed.verdicts as Record<string, Record<string, unknown>>)
          : {};

      const now = Date.now();
      const verdicts: Record<string, CardAIVerdict> = {};
      for (const a of targetAssets) {
        const entry = rawVerdicts[a.symbol];
        if (!entry) continue;
        const rawAct = String(entry.action || '').toUpperCase();
        const action: CardAIVerdict['action'] =
          rawAct === 'COMPRAR' || rawAct === 'VENDER' ? rawAct : 'ESPERAR';
        const slNum = Number(entry.stopLoss);
        const tpNum = Number(entry.takeProfit);
        const validSl =
          Number.isFinite(slNum) && slNum > a.price * 0.45 && slNum < a.price * 1.8
            ? Number(slNum.toFixed(a.decimals))
            : undefined;
        const validTp =
          Number.isFinite(tpNum) && tpNum > a.price * 0.45 && tpNum < a.price * 1.8
            ? Number(tpNum.toFixed(a.decimals))
            : undefined;

        verdicts[a.symbol] = {
          symbol: a.symbol,
          action,
          confidence: Math.min(99, Math.max(10, Number(entry.confidence) || 65)),
          macroReason:
            typeof entry.macroReason === 'string' && entry.macroReason.trim()
              ? entry.macroReason.trim()
              : 'Evaluado con noticias globales e indicadores en vivo.',
          stopLoss: validSl,
          takeProfit: validTp,
          sources,
          updatedAt: now,
        };
        upsertUserAiVerdict(user.userId, verdicts[a.symbol]);
      }

      res.json({ verdicts, sources, providerUsed, modelUsed, latencyMs, generatedAt: now });
    } catch (err: unknown) {
      const statusCode = (err as { statusCode?: number })?.statusCode;
      const msg = err instanceof Error ? err.message : 'Error al evaluar favoritos con IA.';
      const status =
        statusCode === 503
          ? 503
          : msg.includes('403') || msg.includes('401') || msg.includes('PERMISSION_DENIED')
            ? 403
            : msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')
              ? 429
              : 502;
      res.status(status).json({
        error: statusCode === 503 ? msg : `Error evaluando mercado con IA: ${msg}`,
      });
    }
  });

  // Dedicated Live Single-Currency AI Workstation (Meta Llama Real-Time + Gemini + World News + Conversational Q&A + Voice)
  app.post('/api/ai/currency-room', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.auth!.user;
    const { symbol, timeframe, question, history, aiProvider } = req.body as {
      symbol?: string;
      timeframe?: Timeframe;
      question?: string;
      history?: Array<{ role?: string; text?: string }>;
      aiProvider?: AIProviderPreference;
    };

    const targetSymbol = (symbol || 'EUR/USD').trim();
    const tf: Timeframe =
      timeframe && ['1m', '5m', '15m', '1H', '1D'].includes(timeframe) ? timeframe : '15m';

    await syncMarketForUser(user);

    const asset = market.getAsset(targetSymbol);
    if (!asset) {
      res.status(404).json({ error: 'Divisa o activo no encontrado.' });
      return;
    }

    const byTf: Partial<Record<Timeframe, Candle[]>> = {};
    for (const frame of ALL_AUTO_TRADE_TIMEFRAMES) {
      byTf[frame] = market.getCandles(asset.symbol, frame, 90);
    }

    const snap = computeTechnicalSnapshot(byTf[tf] || []);
    const quant = computeQuantitativeAnalysis(asset, byTf[tf] || []);
    const multiTf = analyzeAssetAllChartsForAutoTrade({
      asset,
      candlesByTimeframe: byTf,
      minConfidence: user.tradingRules?.autoTradeMinConfidence ?? 80,
      quantFilterEnabled: Boolean(user.tradingRules?.quantFilterEnabled),
    });

    // Optional live Capital.com position/account context for this specific currency
    let capitalContextLine = 'Cuenta Capital.com sincronizada en el terminal.';
    const capConnector =
      user.exchanges.find((e) => e.provider === 'Capital.com' && e.status === 'Verificado') ||
      user.exchanges.find((e) => e.provider === 'Capital.com');
    if (capConnector) {
      const creds = store.getDecryptedExchangeCredentials(user.userId, capConnector.id);
      if (creds?.identifier) {
        try {
          const capSnap = await fetchCapitalAccountSnapshot({
            apiKey: creds.apiKey,
            identifier: creds.identifier,
            apiPassword: creds.apiSecret,
            mode: creds.connection.mode,
          });
          const acc = capSnap.accounts.find((a) => a.preferred) || capSnap.accounts[0];
          const capEpic = mapSymbolToCapitalEpic(asset.symbol);
          const matchingPos = capSnap.positions.filter(
            (p) => p.epic === asset.symbol || (capEpic && p.epic === capEpic),
          );
          if (acc) {
            capitalContextLine = `Capital.com (${capConnector.mode === 'Paper' ? 'Demo' : 'Live'}): Disponible ${acc.available.toFixed(2)} ${acc.currency} | Balance ${acc.balance.toFixed(2)} ${acc.currency} | P&L vivo ${acc.profitLoss.toFixed(2)} | Posiciones en ${asset.symbol}: ${matchingPos.length > 0 ? matchingPos.map((p) => `${p.direction} ${p.size} uds (UPL ${p.upl.toFixed(2)})`).join(', ') : 'Ninguna'}.`;
          }
        } catch {
          // Keep clean fallback text if broker API momentarily times out
        }
      }
    }

    const tfSummary = ALL_AUTO_TRADE_TIMEFRAMES.map(
      (f) => `${f}: ${multiTf.timeframeActions[f] === 'MANTENER' ? 'ESPERAR' : multiTf.timeframeActions[f]}`,
    ).join(' | ');

    const recentHistory = Array.isArray(history)
      ? history
          .slice(-6)
          .filter((h) => h && typeof h.text === 'string' && h.text.trim())
          .map((h) => `${h.role === 'user' ? 'Operador' : 'Analista IA'}: ${String(h.text).trim().slice(0, 260)}`)
          .join('\n')
      : '';

    const todayStr = new Date().toISOString().slice(0, 10);
    const spread =
      typeof asset.bid === 'number' && typeof asset.offer === 'number'
        ? (asset.offer - asset.bid).toFixed(asset.decimals)
        : 'N/D';

    const userQuestionBlock =
      typeof question === 'string' && question.trim()
        ? `PREGUNTA DIRECTA DEL OPERADOR SOBRE ${asset.symbol}: "${question.trim().slice(0, 400)}"`
        : `El operador está observando la sala en vivo de ${asset.symbol} y necesita saber con total claridad si ESTE es el momento de COMPRAR, VENDER o ESPERAR, qué noticias mundiales mueven específicamente a ${asset.symbol} hoy y qué muestran todos sus indicadores.`;

    const prompt = `Fecha actual: ${todayStr}.
Trabajas EN VIVO como analista cuantitativo y macroeconómico conversacional EXCLUSIVAMENTE para el instrumento/divisa: ${asset.symbol} (${asset.name}).

PASO 1 — NOTICIAS MUNDIALES EN INTERNET SOLO DE ${asset.symbol}:
Analiza las noticias económicas, decisiones de bancos centrales, inflación, empleo, geopolítica o eventos de última hora que estén afectando ESPECÍFICAMENTE a ${asset.symbol} (${asset.name}) HOY. No incluyas noticias de otras empresas o divisas que no muevan directamente a ${asset.symbol}.

PASO 2 — MEDICIÓN COMPLETA EN VIVO DEL GRÁFICO (${asset.dataSource}):
- Precio actual: ${asset.price.toFixed(asset.decimals)} ${asset.currency} | Bid: ${asset.bid?.toFixed(asset.decimals) ?? 'N/D'} | Ask: ${asset.offer?.toFixed(asset.decimals) ?? 'N/D'} | Spread: ${spread} | Variación 24h: ${asset.changePct}%
- Temporalidad principal observada: ${tf}
- EMA 20: ${snap.ema20?.toFixed(asset.decimals) ?? 'N/D'} | EMA 50: ${snap.ema50?.toFixed(asset.decimals) ?? 'N/D'} | Tendencia: ${snap.trend}
- RSI (14): ${snap.rsi14?.toFixed(2) ?? 'N/D'}
- MACD: ${snap.macd?.toFixed(5) ?? 'N/D'} | Señal: ${snap.macdSignal?.toFixed(5) ?? 'N/D'} | Histograma: ${snap.macdHistogram?.toFixed(5) ?? 'N/D'}
- Bandas de Bollinger: Sup ${snap.bollingerUpper?.toFixed(asset.decimals) ?? 'N/D'} | Media ${snap.bollingerMiddle?.toFixed(asset.decimals) ?? 'N/D'} | Inf ${snap.bollingerLower?.toFixed(asset.decimals) ?? 'N/D'}
- Estocástico (14,3,3): %K ${snap.stochK?.toFixed(2) ?? 'N/D'} | %D ${snap.stochD?.toFixed(2) ?? 'N/D'}
- ADX (14): ${snap.adx14?.toFixed(2) ?? 'N/D'} (+DI ${snap.plusDI?.toFixed(1) ?? 'N/D'} / -DI ${snap.minusDI?.toFixed(1) ?? 'N/D'}) | Régimen: ${quant.regime}
- CCI (20): ${snap.cci20?.toFixed(1) ?? 'N/D'} | Williams %R (14): ${snap.williamsR?.toFixed(1) ?? 'N/D'}
- Consenso Matriz MetaTrader 5 (8 indicadores): ${quant.buyVotes} COMPRAR / ${quant.sellVotes} VENDER / ${quant.neutralVotes} NEUTRAL -> Veredicto MT5: ${quant.action} (${quant.quantProbabilityPct}% prob. | Grado ${quant.grade})
- ATR (14): ${snap.atr14?.toFixed(asset.decimals) ?? 'N/D'} | Soporte: ${snap.support.toFixed(asset.decimals)} | Resistencia: ${snap.resistance.toFixed(asset.decimals)}
- Lectura simultánea de los 5 gráficos: ${tfSummary} (Alineados: ${multiTf.alignedTimeframes}/${multiTf.totalTimeframes})
- Historial y Estadística Cuantitativa (${asset.symbol}): Mejor estrategia ${quant.bestStrategy} | Acierto ${quant.winRatePct}% en ${quant.totalTrades} ops | Factor ganancia ${quant.profitFactor} | Drawdown máx ${quant.maxDrawdownPct}% | Esperanza matemática ${quant.expectancyPct}% (${quant.expectancyUsdPer100 >= 0 ? '+' : ''}$${quant.expectancyUsdPer100}/$100) | Volatilidad/vela ${quant.volatilityPct}% | Spread/ATR ${quant.spreadToAtrPct !== null ? `${quant.spreadToAtrPct}% (${quant.spreadOk ? 'OK' : 'ALTO'})` : 'N/D'} | Riesgo Kelly sugerido ${quant.suggestedRiskPct}%
- Cuenta real del operador: ${capitalContextLine}

${recentHistory ? `CONVERSACIÓN RECIENTE:\n${recentHistory}\n` : ''}
${userQuestionBlock}

Responde EXCLUSIVAMENTE en español con un único objeto JSON válido (sin markdown ni texto fuera del JSON) con esta estructura exacta:
{
  "action": "COMPRAR" | "VENDER" | "ESPERAR",
  "confidence": número entre 10 y 99,
  "entryPrice": número cercano al precio actual (${asset.price}),
  "stopLoss": número técnico realista,
  "takeProfit": número técnico realista,
  "riskReward": "1:X.X",
  "worldNewsSummary": "Resumen claro de 2 a 3 frases sobre las noticias mundiales REALES encontradas hoy que afectan directamente a ${asset.symbol}.",
  "conversationalReply": "Respuesta directa en tono conversacional cercano y claro hablando con el operador sobre ${asset.symbol}: explica por qué SÍ o NO es el momento de comprar o vender combinando RSI/EMA/MACD/Bollinger/5 temporalidades y las noticias mundiales.",
  "spokenSummary": "Frase corta y natural de máximo 2 oraciones lista para ser leída en voz alta, comenzando con el veredicto claro (ejemplo: 'Atención en Euro Dólar: ahora es momento de comprar con 84 por ciento de confianza porque...')."
}`;

    try {
      const { parsed, sources, providerUsed, modelUsed, latencyMs } = await runUnifiedAIJson({
        preferred: aiProvider,
        systemInstruction:
          'Eres un copiloto financiero en vivo especializado en una única divisa/activo a la vez. Evalúa noticias mundiales reales, mide todos los indicadores del gráfico en tiempo real con honestidad y responde SOLO JSON válido en español.',
        prompt,
        liveNewsQuery: { symbol: asset.symbol, name: asset.name },
      });

      const rawAction = String(parsed.action || '').toUpperCase();
      const action: CurrencyRoomAnalysis['action'] =
        rawAction === 'COMPRAR' || rawAction === 'VENDER' ? rawAction : 'ESPERAR';

      const confidence = Math.min(99, Math.max(10, Number(parsed.confidence) || multiTf.confidence));
      const entryPrice = Number(parsed.entryPrice) > 0 ? Number(parsed.entryPrice) : asset.price;
      const stopLoss =
        Number(parsed.stopLoss) > 0 ? Number(parsed.stopLoss) : multiTf.stopLoss;
      const takeProfit =
        Number(parsed.takeProfit) > 0 ? Number(parsed.takeProfit) : multiTf.takeProfit;

      const worldNewsSummary =
        typeof parsed.worldNewsSummary === 'string' && parsed.worldNewsSummary.trim()
          ? parsed.worldNewsSummary.trim()
          : `Sin eventos macro disruptivos adicionales reportados para ${asset.symbol}; el movimiento sigue dominado por flujo técnico en ${tf}.`;

      const conversationalReply =
        typeof parsed.conversationalReply === 'string' && parsed.conversationalReply.trim()
          ? parsed.conversationalReply.trim()
          : `Revisando ${asset.symbol} en vivo: la señal actual es ${action} (${confidence}%). ${snap.reasons.join(' ')}`;

      const spokenSummary =
        typeof parsed.spokenSummary === 'string' && parsed.spokenSummary.trim()
          ? parsed.spokenSummary.trim()
          : action === 'COMPRAR'
            ? `En ${asset.name}, ahora es momento de comprar con ${confidence} por ciento de confianza.`
            : action === 'VENDER'
              ? `En ${asset.name}, ahora es momento de vender con ${confidence} por ciento de confianza.`
              : `En ${asset.name}, conviene esperar antes de entrar; la confianza actual es de ${confidence} por ciento.`;

      const analysis: CurrencyRoomAnalysis = {
        symbol: asset.symbol,
        timeframe: tf,
        action,
        confidence,
        entryPrice,
        stopLoss,
        takeProfit,
        riskReward:
          typeof parsed.riskReward === 'string' && parsed.riskReward.trim()
            ? parsed.riskReward.trim()
            : `1:${snap.riskRewardRatio}`,
        worldNewsSummary,
        conversationalReply,
        spokenSummary,
        providerUsed,
        modelUsed,
        latencyMs,
        multiTimeframe: {
          alignedTimeframes: multiTf.alignedTimeframes,
          totalTimeframes: multiTf.totalTimeframes,
          timeframeActions: multiTf.timeframeActions,
          historicalWinRatePct: multiTf.historicalWinRatePct,
          historicalTrades: multiTf.historicalTrades,
          profitFactor: multiTf.profitFactor,
          eligible: multiTf.eligible,
        },
        sources,
        generatedAt: Date.now(),
      };
      upsertUserAiVerdict(user.userId, {
        symbol: analysis.symbol,
        action: analysis.action,
        confidence: analysis.confidence,
        macroReason: analysis.worldNewsSummary,
        stopLoss: analysis.stopLoss,
        takeProfit: analysis.takeProfit,
        sources: analysis.sources,
        updatedAt: analysis.generatedAt,
      });

      res.json({ analysis });
    } catch (err: unknown) {
      const statusCode = (err as { statusCode?: number })?.statusCode;
      const msg = err instanceof Error ? err.message : 'Error consultando la Sala en Vivo IA.';
      const status =
        statusCode === 503
          ? 503
          : msg.includes('403') || msg.includes('401') || msg.includes('PERMISSION_DENIED')
            ? 403
            : msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')
              ? 429
              : 502;
      res.status(status).json({
        error: statusCode === 503 ? msg : `Error en Sala en Vivo IA (${asset.symbol}): ${msg}`,
      });
    }
  });

  return {
    app,
    market,
    store,
    syncCapitalQuotesSafe,
    dispatchNativePushToUser,
    evaluateUserRiskGuards,
    executeAutomatedTradeCycle,
  };
}

let cachedSingleton: ApiAppContext | null = null;
export function getApiApp(): ApiAppContext {
  if (!cachedSingleton) {
    cachedSingleton = createApiApp();
  }
  return cachedSingleton;
}
