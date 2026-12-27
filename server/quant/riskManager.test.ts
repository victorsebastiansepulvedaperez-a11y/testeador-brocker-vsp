import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RiskManager,
  computeDailyRealizedPnl,
  sanitizeRiskManagerConfig,
} from './riskManager';
import { OrderTelemetryLogger, calculateSlippage } from './telemetry';

test('calculates dynamic position size from equity risk % and stop loss distance', () => {
  const rm = new RiskManager({ maxRiskPerTradePct: 1 });
  const sizing = rm.calculateDynamicPositionSize({
    accountEquity: 10_000,
    referencePrice: 100,
    stopLossPrice: 95,
  });
  // Max risk = $100, distance = $5 => 20 units
  assert.equal(sizing.sizingMethod, 'STOP_LOSS');
  assert.equal(sizing.recommendedQuantity, 20);
  assert.equal(sizing.estimatedRiskUsd, 100);
});

test('falls back to 1.5x ATR when stopLossPrice is absent', () => {
  const rm = new RiskManager({ maxRiskPerTradePct: 2 });
  const sizing = rm.calculateDynamicPositionSize({
    accountEquity: 5_000,
    referencePrice: 200,
    atr: 4,
  });
  // Max risk = $100, 1.5 * ATR = 6 => floor/round ~16.666667
  assert.equal(sizing.sizingMethod, 'ATR');
  assert.ok(Math.abs(sizing.recommendedQuantity - 16.666667) < 0.001);
});

test('blocks order when spread exceeds maxSpreadPct threshold', () => {
  const rm = new RiskManager({ maxSpreadPct: 0.2, dynamicSizingEnabled: false });
  const decision = rm.validatePreTrade({
    symbol: 'EUR/USD',
    side: 'BUY',
    source: 'MANUAL',
    orderType: 'MARKET',
    accountEquity: 10_000,
    availableBalance: 10_000,
    requestedQuantity: 1000,
    referencePrice: 1.08,
    bid: 1.075,
    offer: 1.08, // spread = 0.005 => 0.463%
    dailyRealizedPnl: 0,
  });
  assert.equal(decision.allowed, false);
  assert.ok(decision.reasons.some((r) => r.includes('Spread excesivo')));
});

test('trips daily circuit breaker at maxDailyLossPct while allowing closing SELL orders', () => {
  const rm = new RiskManager({ maxDailyLossPct: 3 });
  const openDecision = rm.validatePreTrade({
    symbol: 'EUR/USD',
    side: 'BUY',
    source: 'AUTO',
    orderType: 'MARKET',
    accountEquity: 1000,
    availableBalance: 970,
    requestedQuantity: 100,
    referencePrice: 1.08,
    bid: 1.0799,
    offer: 1.0801,
    dailyRealizedPnl: -35, // -3.5% <= -3%
  });
  assert.equal(openDecision.allowed, false);
  assert.equal(openDecision.circuitBreaker.state, 'TRIPPED');

  const closeDecision = rm.validatePreTrade({
    symbol: 'EUR/USD',
    side: 'SELL',
    source: 'MANUAL',
    orderType: 'MARKET',
    accountEquity: 1000,
    availableBalance: 970,
    requestedQuantity: 100,
    referencePrice: 1.08,
    bid: 1.0799,
    offer: 1.0801,
    dailyRealizedPnl: -35,
  });
  assert.equal(closeDecision.allowed, true);
});

test('applies dynamic sizing override when dynamicSizingEnabled is true', () => {
  const rm = new RiskManager({
    maxRiskPerTradePct: 1,
    dynamicSizingEnabled: true,
    maxSpreadPct: 0.5,
  });
  const decision = rm.validatePreTrade({
    symbol: 'AAPL',
    side: 'BUY',
    source: 'MANUAL',
    orderType: 'MARKET',
    accountEquity: 10_000,
    availableBalance: 10_000,
    requestedQuantity: 500,
    referencePrice: 200,
    stopLossPrice: 190, // dist 10 => max risk $100 => 10 units
    spread: 0.05,
    dailyRealizedPnl: 0,
  });
  assert.equal(decision.allowed, true);
  assert.equal(decision.finalQuantity, 10);
  assert.equal(decision.recommendedQuantity, 10);
});

test('computes daily realized PnL across ISO and numeric timestamps', () => {
  const now = new Date('2026-12-27T15:00:00.000Z');
  const total = computeDailyRealizedPnl(
    [
      { timestamp: '2026-12-27T10:00:00.000Z', pnl: -12.5 },
      { timestamp: now.getTime(), pnl: 5.0 },
      { timestamp: '2026-12-26T23:59:59.000Z', pnl: -100 },
    ],
    now,
  );
  assert.equal(total, -7.5);
});

test('calculates slippage and logs structured order telemetry entries', () => {
  const buySlip = calculateSlippage('BUY', 100, 100.25);
  assert.equal(buySlip.slippage, 0.25);
  assert.equal(buySlip.slippageBps, 25);

  const sellSlip = calculateSlippage('SELL', 100, 100.25);
  assert.equal(sellSlip.slippage, -0.25);
  assert.equal(sellSlip.slippageBps, -25);

  const rm = new RiskManager(sanitizeRiskManagerConfig({ maxSpreadPct: 0.5 }));
  const decision = rm.validatePreTrade({
    symbol: 'NVDA',
    side: 'BUY',
    source: 'MANUAL',
    orderType: 'MARKET',
    accountEquity: 10_000,
    availableBalance: 10_000,
    requestedQuantity: 2,
    referencePrice: 130,
    spread: 0.05,
    dailyRealizedPnl: 0,
  });
  const logger = new OrderTelemetryLogger({ maxEntries: 5, emitConsoleLogs: false });
  const { entry, nextList } = logger.record([], {
    symbol: 'NVDA',
    side: 'BUY',
    source: 'MANUAL',
    orderType: 'MARKET',
    status: 'EXECUTED',
    requestedPrice: 130,
    executedPrice: 130.13,
    decision,
    dealReference: 'REF-123',
  });
  assert.equal(nextList.length, 1);
  assert.equal(entry.slippage, 0.13);
  assert.equal(entry.slippageBps, 10);
  assert.equal(entry.dealReference, 'REF-123');
});
