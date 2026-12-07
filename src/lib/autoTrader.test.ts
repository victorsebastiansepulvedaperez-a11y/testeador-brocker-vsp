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

test('analyzeAssetAllChartsForAutoTrade respects 60% and 70% thresholds when 2-3 timeframes align without opposition', () => {
  const upCandles = buildTrendingCandles('UP', 90);
  const chopCandles = buildTrendingCandles('CHOP', 90);
  const byTf: Partial<Record<Timeframe, Candle[]>> = {
    '1m': chopCandles,
    '5m': upCandles,
    '15m': upCandles,
    '1H': upCandles,
    '1D': chopCandles,
  };
  const at60 = analyzeAssetAllChartsForAutoTrade({
    asset: { ...SAMPLE_ASSET, price: upCandles[89].close },
    candlesByTimeframe: byTf,
    minConfidence: 60,
  });
  const at70 = analyzeAssetAllChartsForAutoTrade({
    asset: { ...SAMPLE_ASSET, price: upCandles[89].close },
    candlesByTimeframe: byTf,
    minConfidence: 70,
  });

  assert.equal(at60.action, 'COMPRAR');
  assert.ok(at60.confidence >= 70, `Expected >= 70 with 3/5 aligned charts, got ${at60.confidence}`);
  assert.equal(at60.eligible, true);
  assert.equal(at70.eligible, true);
});

test('analyzeAssetAllChartsForAutoTrade blends AI verdict in HYBRID mode and ignores it in TECHNICAL mode', () => {
  const upCandles = buildTrendingCandles('UP', 90);
  const chopCandles = buildTrendingCandles('CHOP', 90);
  const byTf: Partial<Record<Timeframe, Candle[]>> = {
    '1m': chopCandles,
    '5m': upCandles,
    '15m': upCandles,
    '1H': chopCandles,
    '1D': chopCandles,
  };

  const hybridRes = analyzeAssetAllChartsForAutoTrade({
    asset: { ...SAMPLE_ASSET, price: upCandles[89].close },
    candlesByTimeframe: byTf,
    minConfidence: 70,
    signalSource: 'HYBRID',
    aiVerdict: {
      symbol: 'EUR/USD',
      action: 'COMPRAR',
      confidence: 82,
      macroReason: 'BCE mantiene tono restrictivo frente a datos de EE.UU.',
      updatedAt: Date.now(),
    },
  });
  assert.equal(hybridRes.action, 'COMPRAR');
  assert.equal(hybridRes.signalOrigin, 'HIBRIDO');
  assert.equal(hybridRes.eligible, true);

  const techRes = analyzeAssetAllChartsForAutoTrade({
    asset: { ...SAMPLE_ASSET, price: upCandles[89].close },
    candlesByTimeframe: byTf,
    minConfidence: 60,
    signalSource: 'TECHNICAL',
    aiVerdict: {
      symbol: 'EUR/USD',
      action: 'VENDER',
      confidence: 90,
      macroReason: 'Should be ignored in TECHNICAL mode',
      updatedAt: Date.now(),
    },
  });
  assert.equal(techRes.action, 'COMPRAR');
  assert.equal(techRes.signalOrigin, 'GRAFICOS');
});

test('analyzeAssetAllChartsForAutoTrade follows AI_NEWS verdict directly when signalSource is AI_NEWS', () => {
  const chopCandles = buildTrendingCandles('CHOP', 90);
  const byTf: Partial<Record<Timeframe, Candle[]>> = {
    '1m': chopCandles,
    '5m': chopCandles,
    '15m': chopCandles,
    '1H': chopCandles,
    '1D': chopCandles,
  };

  const aiBuy = analyzeAssetAllChartsForAutoTrade({
    asset: SAMPLE_ASSET,
    candlesByTimeframe: byTf,
    minConfidence: 60,
    signalSource: 'AI_NEWS',
    aiVerdict: {
      symbol: 'EUR/USD',
      action: 'VENDER',
      confidence: 68,
      macroReason: 'Noticia macro bajista confirmada.',
      updatedAt: Date.now(),
    },
  });

  assert.equal(aiBuy.action, 'VENDER');
  assert.equal(aiBuy.confidence, 68);
  assert.equal(aiBuy.eligible, true);
  assert.equal(aiBuy.signalOrigin, 'IA_NOTICIAS');
});

