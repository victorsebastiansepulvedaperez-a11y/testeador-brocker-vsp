import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeAssetAllChartsForAutoTrade, ALL_AUTO_TRADE_TIMEFRAMES } from './autoTrader';
import type { Asset, Candle, Timeframe } from './types';

function buildTrendingCandles(direction: 'UP' | 'DOWN' | 'CHOP', count = 90): Candle[] {
  const candles: Candle[] = [];
  let price = 1.1;
  const start = Date.now() - count * 60_000;
  for (let i = 0; i < count; i++) {
    const prev = price;
    if (direction === 'UP') {
      // Healthy uptrend with periodic pullbacks (keeps RSI ~58-66, above EMA20 > EMA50)
      const step = i % 3 === 0 ? -0.0004 : 0.00055;
      price = Number((prev + step).toFixed(5));
    } else if (direction === 'DOWN') {
      // Healthy downtrend with periodic bounces (keeps RSI ~35-43, below EMA20 < EMA50)
      const step = i % 3 === 0 ? 0.0004 : -0.00055;
      price = Number((prev + step).toFixed(5));
    } else {
      price = Number((1.1 + (i % 2 === 0 ? 0.001 : -0.001)).toFixed(5));
    }
    candles.push({
      time: start + i * 60_000,
      open: prev,
      high: Math.max(prev, price) + 0.00025,
      low: Math.min(prev, price) - 0.00025,
      close: price,
      volume: 1500 + i * 10,
    });
  }
  return candles;
}

const SAMPLE_ASSET: Asset = {
  symbol: 'EUR/USD',
  name: 'Euro / Dólar',
  category: 'Divisas',
  exchange: 'FX',
  dataSource: 'Mercado en Vivo',
  price: 1.18,
  open24h: 1.15,
  high24h: 1.185,
  low24h: 1.148,
  volume24h: 250000,
  changePct: 2.6,
  decimals: 4,
  currency: 'USD',
};

test('analyzeAssetAllChartsForAutoTrade marks strong multi-timeframe BUY trend >= 80% as eligible', () => {
  const byTf: Partial<Record<Timeframe, Candle[]>> = {};
  for (const tf of ALL_AUTO_TRADE_TIMEFRAMES) {
    byTf[tf] = buildTrendingCandles('UP', 90);
  }
  const result = analyzeAssetAllChartsForAutoTrade({
    asset: { ...SAMPLE_ASSET, price: byTf['15m']![89].close },
    candlesByTimeframe: byTf,
    minConfidence: 80,
  });

  assert.equal(result.action, 'COMPRAR');
  assert.ok(result.confidence >= 80, `Expected confidence >= 80, got ${result.confidence}`);
  assert.equal(result.eligible, true);
  assert.ok(result.alignedTimeframes >= 4);
});

test('analyzeAssetAllChartsForAutoTrade marks strong multi-timeframe SELL trend >= 80% as eligible', () => {
  const byTf: Partial<Record<Timeframe, Candle[]>> = {};
  for (const tf of ALL_AUTO_TRADE_TIMEFRAMES) {
    byTf[tf] = buildTrendingCandles('DOWN', 90);
  }
  const result = analyzeAssetAllChartsForAutoTrade({
    asset: { ...SAMPLE_ASSET, price: byTf['15m']![89].close },
    candlesByTimeframe: byTf,
    minConfidence: 80,
  });

  assert.equal(result.action, 'VENDER');
  assert.ok(result.confidence >= 80, `Expected confidence >= 80, got ${result.confidence}`);
  assert.equal(result.eligible, true);
});

test('analyzeAssetAllChartsForAutoTrade stays below 80% and ineligible when timeframes conflict', () => {
  const byTf: Partial<Record<Timeframe, Candle[]>> = {
    '1m': buildTrendingCandles('UP', 90),
    '5m': buildTrendingCandles('DOWN', 90),
    '15m': buildTrendingCandles('UP', 90),
    '1H': buildTrendingCandles('DOWN', 90),
    '1D': buildTrendingCandles('CHOP', 90),
  };
  const result = analyzeAssetAllChartsForAutoTrade({
    asset: SAMPLE_ASSET,
    candlesByTimeframe: byTf,
    minConfidence: 80,
  });

  assert.ok(result.confidence < 80, `Expected confidence < 80, got ${result.confidence}`);
  assert.equal(result.eligible, false);
});
