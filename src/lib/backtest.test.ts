import test from 'node:test';
import assert from 'node:assert/strict';
import { runBacktest } from './backtest';
import type { Candle } from './types';

function makeCyclicalCandles(count: number): Candle[] {
  return Array.from({ length: count }, (_, i) => {
    const wave = Math.sin(i / 6) * 12 + i * 0.25;
    const close = Number((100 + wave).toFixed(2));
    return {
      time: 1700000000000 + i * 3600_000,
      open: close - 0.6,
      high: close + 1.8,
      low: close - 1.7,
      close,
      volume: 5000 + i * 50,
    };
  });
}

test('runBacktest executes trades and produces valid metrics and equity curve', () => {
  const candles = makeCyclicalCandles(160);
  const res = runBacktest(candles, {
    symbol: 'NVDA',
    timeframe: '1H',
    strategy: 'rsi_reversion',
    initialCapital: 10000,
    positionSizePct: 50,
    stopLossPct: 4,
    takeProfitPct: 8,
    commissionPct: 0.1,
    candleCount: 160,
  });

  assert.equal(res.equityCurve.length, 159);
  assert.ok(res.finalEquity > 0);
  assert.ok(res.maxDrawdownPct >= 0);
  assert.ok(res.totalTrades >= 1);
  assert.equal(res.winningTrades + res.losingTrades, res.totalTrades);
});

test('runBacktest returns safe baseline when candle count is too small', () => {
  const res = runBacktest(makeCyclicalCandles(10), {
    symbol: 'AAPL',
    timeframe: '1D',
    strategy: 'ema_crossover',
    initialCapital: 5000,
    positionSizePct: 25,
    stopLossPct: 3,
    takeProfitPct: 6,
    commissionPct: 0.1,
    candleCount: 10,
  });
  assert.equal(res.finalEquity, 5000);
  assert.equal(res.totalTrades, 0);
});
