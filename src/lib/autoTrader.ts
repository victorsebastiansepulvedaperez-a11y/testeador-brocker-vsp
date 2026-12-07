import { runBacktest } from './backtest';
import { computeTechnicalSnapshot } from './indicators';
import type { Asset, AutoTradeSignal, Candle, CardAIVerdict, Timeframe } from './types';

export const ALL_AUTO_TRADE_TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '1H', '1D'];

const TIMEFRAME_WEIGHTS: Record<Timeframe, number> = {
  '1m': 0.9,
  '5m': 1.1,
  '15m': 1.35,
  '1H': 1.5,
  '1D': 1.05,
};

export interface AnalyzeAllChartsParams {
  asset: Asset;
  candlesByTimeframe: Partial<Record<Timeframe, Candle[]>>;
  minConfidence?: number;
  aiVerdict?: CardAIVerdict;
  evaluatedAt?: number;
}

function invertCandlesForShortBacktest(candles: Candle[]): Candle[] {
  if (candles.length === 0) return [];
  const anchor = candles[0].close || 1;
  return candles.map((c) => {
    const mirror = (p: number) => Math.max(0.0001, anchor * 2 - p);
    const open = mirror(c.open);
    const close = mirror(c.close);
    const high = Math.max(open, close, mirror(c.low));
    const low = Math.min(open, close, mirror(c.high));
    return {
      time: c.time,
      open,
      high,
      low,
      close,
      volume: c.volume,
    };
  });
}

export function analyzeAssetAllChartsForAutoTrade({
  asset,
  candlesByTimeframe,
  minConfidence = 80,
  aiVerdict,
  evaluatedAt = Date.now(),
}: AnalyzeAllChartsParams): AutoTradeSignal {
  const timeframeActions: Record<Timeframe, 'COMPRAR' | 'VENDER' | 'MANTENER'> = {
    '1m': 'MANTENER',
    '5m': 'MANTENER',
    '15m': 'MANTENER',
    '1H': 'MANTENER',
    '1D': 'MANTENER',
  };

  let weightedScore = 0;
  let totalWeight = 0;
  let buyCount = 0;
  let sellCount = 0;
  let buyWeightedConf = 0;
  let buyWeightTotal = 0;
  let sellWeightedConf = 0;
  let sellWeightTotal = 0;
  let primarySnap = computeTechnicalSnapshot(candlesByTimeframe['15m'] ?? candlesByTimeframe['1H'] ?? []);

  for (const tf of ALL_AUTO_TRADE_TIMEFRAMES) {
    const tfCandles = candlesByTimeframe[tf] ?? [];
    if (tfCandles.length < 20) continue;
    const snap = computeTechnicalSnapshot(tfCandles);
    if (tf === '15m' || (tf === '1H' && primarySnap.price === 0)) {
      primarySnap = snap;
    }

    // Determine effective timeframe direction combining snap.action + EMA structure + MACD momentum
    let effectiveAction = snap.action;
    let effectiveConf = snap.confidence;

    if (
      effectiveAction === 'MANTENER' &&
      snap.ema20 !== null &&
      snap.ema50 !== null
    ) {
      if (snap.ema20 > snap.ema50 && snap.price > snap.ema20 && (snap.macdHistogram ?? 0) >= 0) {
        effectiveAction = 'COMPRAR';
        effectiveConf = Math.max(effectiveConf, 72);
      } else if (snap.ema20 < snap.ema50 && snap.price < snap.ema20 && (snap.macdHistogram ?? 0) <= 0) {
        effectiveAction = 'VENDER';
        effectiveConf = Math.max(effectiveConf, 72);
      }
    }

    timeframeActions[tf] = effectiveAction;
    const w = TIMEFRAME_WEIGHTS[tf];
    totalWeight += w;

    if (effectiveAction === 'COMPRAR') {
      buyCount += 1;
      weightedScore += w * (effectiveConf / 100);
      buyWeightedConf += effectiveConf * w;
      buyWeightTotal += w;
    } else if (effectiveAction === 'VENDER') {
      sellCount += 1;
      weightedScore -= w * (effectiveConf / 100);
      sellWeightedConf += effectiveConf * w;
      sellWeightTotal += w;
    }
  }

  let action: AutoTradeSignal['action'] = 'ESPERAR';
  let alignedTimeframes = 0;
  let oppositeCount = 0;
  let baseConfidence = 50;

  if (buyCount > sellCount && weightedScore > 0.15 && buyWeightTotal > 0) {
    action = 'COMPRAR';
    alignedTimeframes = buyCount;
    oppositeCount = sellCount;
    baseConfidence = buyWeightedConf / buyWeightTotal;
  } else if (sellCount > buyCount && weightedScore < -0.15 && sellWeightTotal > 0) {
    action = 'VENDER';
    alignedTimeframes = sellCount;
    oppositeCount = buyCount;
    baseConfidence = sellWeightedConf / sellWeightTotal;
  } else {
    baseConfidence = totalWeight > 0 ? 52 : 45;
  }

  // Historical chart evaluation (backtest on matching side + historical candle slope & consistency)
  const histCandles =
    (candlesByTimeframe['15m'] && candlesByTimeframe['15m'].length >= 40
      ? candlesByTimeframe['15m']
      : undefined) ||
    (candlesByTimeframe['1H'] && candlesByTimeframe['1H'].length >= 40
      ? candlesByTimeframe['1H']
      : undefined) ||
    candlesByTimeframe['5m'] ||
    candlesByTimeframe['1D'] ||
    candlesByTimeframe['1m'] ||
    [];

  let historicalWinRatePct = 50;
  let historicalTrades = 0;
  let profitFactor = 1;

  if (histCandles.length >= 40) {
    const isCrypto = asset.category === 'Cripto';
    const slPct = isCrypto ? 1.0 : 0.5;
    const tpPct = isCrypto ? 2.0 : 1.0;
    const btSeries = action === 'VENDER' ? invertCandlesForShortBacktest(histCandles) : histCandles;
    const btEma = runBacktest(btSeries, {
      symbol: asset.symbol,
      timeframe: '15m',
      strategy: 'ema_crossover',
      initialCapital: 10_000,
      positionSizePct: 25,
      stopLossPct: slPct,
      takeProfitPct: tpPct,
      commissionPct: 0.08,
      candleCount: btSeries.length,
    });
    const btMacd = runBacktest(btSeries, {
      symbol: asset.symbol,
      timeframe: '15m',
      strategy: 'macd_trend',
      initialCapital: 10_000,
      positionSizePct: 25,
      stopLossPct: slPct,
      takeProfitPct: tpPct,
      commissionPct: 0.08,
      candleCount: btSeries.length,
    });
    const chosen = btEma.winRatePct >= btMacd.winRatePct && btEma.totalTrades > 0 ? btEma : btMacd;
    historicalTrades = chosen.totalTrades;
    if (chosen.totalTrades > 0) {
      historicalWinRatePct = Number(chosen.winRatePct.toFixed(1));
      profitFactor = Number(chosen.profitFactor.toFixed(2));
    }
  }

  let histReturnPct = 0;
  let recentDirectionalRatio = 0.5;
  if (histCandles.length >= 16) {
    const slice = histCandles.slice(-24);
    const startClose = slice[0].close;
    const endClose = slice[slice.length - 1].close;
    if (startClose > 0) {
      histReturnPct = ((endClose - startClose) / startClose) * 100;
    }
    let upBars = 0;
    let downBars = 0;
    for (const c of slice.slice(-12)) {
      if (c.close >= c.open) upBars += 1;
      else downBars += 1;
    }
    recentDirectionalRatio = action === 'VENDER' ? downBars / 12 : upBars / 12;
  }

  let confidence = baseConfidence;
  const reasons: string[] = [];

  if (action !== 'ESPERAR') {
    if (alignedTimeframes >= 5) {
      confidence += 12;
      reasons.push('Confluencia total 5/5 gráficos (1m, 5m, 15m, 1H, 1D).');
    } else if (alignedTimeframes === 4) {
      confidence += 7;
      reasons.push('Fuerte confluencia en 4/5 gráficos analizados.');
    } else if (alignedTimeframes === 3) {
      confidence += 3;
      reasons.push('Confluencia moderada en 3/5 gráficos.');
    } else {
      confidence -= 12;
      reasons.push(`Baja confluencia (${alignedTimeframes}/5 gráficos).`);
    }

    if (oppositeCount > 0) {
      confidence -= oppositeCount * 9;
      reasons.push(`${oppositeCount} gráfico(s) muestran señal contraria.`);
    }

    if (historicalTrades >= 2) {
      if (historicalWinRatePct >= 55 && profitFactor >= 1.2) {
        confidence += 5;
        reasons.push(
          `Historial del gráfico favorable (${historicalWinRatePct}% aciertos · PF ${profitFactor}).`,
        );
      } else if (historicalWinRatePct < 35 && profitFactor < 0.85) {
        confidence -= 5;
        reasons.push(`Historial reciente débil (${historicalWinRatePct}% aciertos).`);
      } else {
        reasons.push(`Historial evaluado (${historicalWinRatePct}% aciertos en ${historicalTrades} ops).`);
      }
    }

    const histAligned =
      (action === 'COMPRAR' && histReturnPct > 0.03) ||
      (action === 'VENDER' && histReturnPct < -0.03);
    const histOpposed =
      (action === 'COMPRAR' && histReturnPct < -0.15) ||
      (action === 'VENDER' && histReturnPct > 0.15);

    if (histAligned && recentDirectionalRatio >= 0.55) {
      confidence += 4;
      reasons.push('Historial reciente de velas confirma la tendencia.');
    } else if (histOpposed) {
      confidence -= 7;
    }

    if (aiVerdict) {
      if (aiVerdict.action === action && aiVerdict.confidence >= 70) {
        confidence += 4;
        reasons.push(`IA + Noticias confirman ${action} (${aiVerdict.confidence}%).`);
      } else if (aiVerdict.action !== 'ESPERAR' && aiVerdict.action !== action) {
        confidence -= 12;
        reasons.push(`IA + Noticias diverge (${aiVerdict.action} ${aiVerdict.confidence}%).`);
      }
    }
  } else {
    reasons.push('Gráficos e historial sin dirección unificada todavía (esperando >= 80%).');
  }

  const finalConfidence =
    action === 'ESPERAR'
      ? Math.max(35, Math.min(58, Math.round(confidence)))
      : Math.max(35, Math.min(99, Math.round(confidence)));

  const price = asset.price || primarySnap.price;
  const riskUnit = Math.max(
    (primarySnap.atr14 ?? price * 0.008) * 1.5,
    price * 0.004,
  );
  const stopLoss = Number(
    (action === 'VENDER' ? price + riskUnit : Math.max(0.0001, price - riskUnit)).toFixed(
      asset.decimals,
    ),
  );
  const takeProfit = Number(
    (action === 'VENDER' ? Math.max(0.0001, price - riskUnit * 2.2) : price + riskUnit * 2.2).toFixed(
      asset.decimals,
    ),
  );

  return {
    symbol: asset.symbol,
    name: asset.name,
    category: asset.category,
    price,
    decimals: asset.decimals,
    action,
    confidence: finalConfidence,
    eligible: (action === 'COMPRAR' || action === 'VENDER') && finalConfidence >= minConfidence,
    alignedTimeframes,
    totalTimeframes: ALL_AUTO_TRADE_TIMEFRAMES.length,
    timeframeActions,
    historicalWinRatePct,
    historicalTrades,
    profitFactor,
    stopLoss,
    takeProfit,
    reasons,
    evaluatedAt,
  };
}
