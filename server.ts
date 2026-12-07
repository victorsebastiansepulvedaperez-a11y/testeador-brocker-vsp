import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { WebSocket, WebSocketServer } from 'ws';

import { createApiApp } from './server/app';
import { verifySessionToken } from './server/security';
import { evaluateAlertCondition } from './server/alertEvaluator';
import type { MarketEngine } from './server/marketEngine';
import type { AssetSignal } from './src/lib/types';

function resolveServerPort(): number {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg.startsWith('--port=')) {
      const parsed = Number(arg.slice('--port='.length));
      if (Number.isInteger(parsed) && parsed > 0) return parsed;
    } else if (arg === '--port' && args[i + 1]) {
      const parsed = Number(args[i + 1]);
      if (Number.isInteger(parsed) && parsed > 0) return parsed;
    }
  }
  const envPort = Number(process.env.PORT);
  const isProdMode = process.env.NODE_ENV === 'production';
  // In container dev mode PORT=8080 belongs to nginx proxy; app must listen on 3000
  if (!isProdMode && envPort === 8080) {
    return 3000;
  }
  return Number.isInteger(envPort) && envPort > 0 ? envPort : 3000;
}

const PORT = resolveServerPort();
const isProd = process.env.NODE_ENV === 'production';

// Track active WebSocket clients per userId
const wsClientsByUser = new Map<string, Set<{ ws: WebSocket; deviceId: string }>>();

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

async function startServer() {
  const {
    app,
    market,
    store,
    syncCapitalQuotesSafe,
    dispatchNativePushToUser,
    evaluateUserRiskGuards,
    executeAutomatedTradeCycle,
  } = createApiApp({
    broadcastToUser,
    broadcastMarketTicks,
    broadcastMarketSignals,
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  // Setup Vite (lazy async init so port 3000 binds immediately for health checks) or Production Static
  if (!isProd) {
    const viteReady = import('vite').then(({ createServer: createViteServer }) =>
      createViteServer({
        server: {
          middlewareMode: true,
          hmr: false,
          watch: process.env.DISABLE_HMR === 'true' ? null : undefined,
        },
        appType: 'spa',
      }),
    );
    viteReady.catch((err) => {
      console.error('Vite middleware initialization error:', err);
    });
    app.use((req, res, next) => {
      viteReady
        .then((vite) => {
          vite.middlewares(req, res, next);
        })
        .catch(next);
    });
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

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
      if (!user.vaultLocked) {
        if (user.tradingRules?.autoTradeEnabled) {
          void executeAutomatedTradeCycle(user);
        } else if (user.positions.length > 0) {
          void evaluateUserRiskGuards(user);
        }
      }
      if (userChanged) {
        broadcastToUser(user.userId, 'workspace:sync', store.toPublicWorkspace(user));
      }
    }
    if (storeDirty) store.save();
  }, 2000);

  // Periodic live Capital.com + non-Binance fallback price sync (every 2s / 6s throttled)
  setInterval(() => {
    let triggeredCapital = false;
    for (const user of store.getAllUsers()) {
      const cap =
        user.exchanges.find((e) => e.provider === 'Capital.com' && e.status === 'Verificado') ||
        user.exchanges.find((e) => e.provider === 'Capital.com');
      if (cap) {
        const creds = store.getDecryptedExchangeCredentials(user.userId, cap.id);
        if (creds?.identifier) {
          triggeredCapital = true;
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
    if (!triggeredCapital) {
      void market.syncLivePublicFallbackQuotes().then((updated) => {
        if (updated) {
          broadcastMarketTicks(market.getAssets());
          broadcastMarketSignals(market.getSignals('1H'));
        }
      });
    }
  }, 2000);

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Vértice Bursátil running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
