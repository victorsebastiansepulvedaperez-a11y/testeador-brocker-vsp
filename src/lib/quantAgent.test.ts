import test from 'node:test';
import assert from 'node:assert/strict';
import { computeQuantitativeAnalysis } from './quantAgent';
import { analyzeAssetAllChartsForAutoTrade, ALL_AUTO_TRADE_TIMEFRAMES } from './autoTrader';
import type { Asset, Candle, Timeframe } from './types';

function makeCandles(direction: 'UP' | 'DOWN', count = 100): Candle[] {
  let price = 1.1;
  const start = Date.now() - count * 60_000;
  return Array.from({ length: count }, (_, i) => {
    const prev = price;
    const step =
      direction === 'UP'
        ? i % 3 === 0
          ? -0.00035
          : 0.0006
        : i % 3 === 0
          ? 0.00035
          : -0.0006;
    price = Number((prev + step).toFixed(5));
    return {
      time: start + i * 60_000,
      open: prev,
      high: Math.max(prev, price) + 0.0003,
      low: Math.min(prev, price) - 0.0003,
      close: price,
      volume: 2000 + i * 15,
    };
  });
}

const BASE_ASSET: Asset = {
  symbol: 'EUR/USD',
  name: 'Euro / Dólar',
  category: 'Divisas',
  exchange: 'FX',
  dataSource: 'Capital.com Demo',
  price: 1.12,
  bid: 1.1199,
  offer: 1.1201,
  open24h: 1.1,
  high24h: 1.125,
  low24h: 1.098,
  volume24h: 500000,
  changePct: 1.8,
  decimals: 4,
  currency: 'USD',
};

test('computeQuantitativeAnalysis computes 8 MT5 votes, spread/ATR health, expectancy, and grade', () => {
  const candles = makeCandles('UP', 100);
  const quant = computeQuantitativeAnalysis(
    { ...BASE_ASSET, price: candles[99].close, bid: candles[99].close - 0.0001, offer: candles[99].close + 0.0001 },
    candles,
  );

  assert.equal(quant.totalIndicators, 8);
  assert.equal(quant.buyVotes + quant.sellVotes + quant.neutralVotes, 8);
  assert.equal(quant.spreadOk, true);
  assert.ok(quant.quantProbabilityPct >= 30 && quant.quantProbabilityPct <= 96);
  assert.ok(['A', 'B', 'C', 'D'].includes(quant.grade));
  assert.ok(Number.isFinite(quant.expectancyPct));
  assert.ok(quant.reasons.length >= 2);
});

test('computeQuantitativeAnalysis flags excessive spread relative to ATR and lowers grade', () => {
  const candles = makeCandles('UP', 90);
  const last = candles[89].close;
  const quantWideSpread = computeQuantitativeAnalysis(
    { ...BASE_ASSET, price: last, bid: last - 0.005, offer: last + 0.005 },
    candles,
  );

  assert.equal(quantWideSpread.spreadOk, false);
  assert.ok((quantWideSpread.spreadToAtrPct ?? 0) > 35);
  assert.ok(quantWideSpread.grade !== 'A');
});

test('analyzeAssetAllChartsForAutoTrade blocks trade when quantFilterEnabled is true and spread is excessive', () => {
  const candles = makeCandles('UP', 90);
  const last = candles[89].close;
  const byTf: Partial<Record<Timeframe, Candle[]>> = {};
  for (const tf of ALL_AUTO_TRADE_TIMEFRAMES) byTf[tf] = candles;

  const wideAsset: Asset = { ...BASE_ASSET, price: last, bid: last - 0.01, offer: last + 0.01 };
  const blocked = analyzeAssetAllChartsForAutoTrade({
    asset: wideAsset,
    candlesByTimeframe: byTf,
    minConfidence: 60,
    signalSource: 'TECHNICAL',
    quantFilterEnabled: true,
  });

  assert.equal(blocked.eligible, false);
  assert.ok(blocked.mt5TotalIndicators === 8);
});
