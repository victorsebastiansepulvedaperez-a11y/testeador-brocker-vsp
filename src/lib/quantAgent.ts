import { runBacktest } from './backtest';
import { computeTechnicalSnapshot } from './indicators';
import type {
  Asset,
  BacktestStrategy,
  Candle,
  QuantitativeAnalysis,
} from './types';

const STRATEGY_LABELS: Record<BacktestStrategy, string> = {
  ema_crossover: 'Cruce EMA',
  rsi_reversion: 'Reversión RSI',
  macd_trend: 'Tendencia MACD',
  bollinger_breakout: 'Ruptura Bollinger',
};

function mirrorCandlesForShort(candles: Candle[]): Candle[] {
  if (candles.length === 0) return [];
  const anchor = candles[0].close || 1;
  return candles.map((c) => {
    const mirror = (p: number) => Math.max(0.0001, anchor * 2 - p);
    const open = mirror(c.open);
    const close = mirror(c.close);
    return {
      time: c.time,
      open,
      high: Math.max(open, close, mirror(c.low)),
      low: Math.min(open, close, mirror(c.high)),
      close,
      volume: c.volume,
    };
  });
}

/**
 * Pure quantitative & MetaTrader 5 style statistical analyzer using the asset's
 * own OHLC history, spread cost relative to ATR, trend regime (ADX), 8-indicator
 * consensus matrix, and 4-strategy historical backtest expectancy.
 */
export function computeQuantitativeAnalysis(
  asset: Asset,
  candles: Candle[],
  sideHint?: 'COMPRAR' | 'VENDER' | 'ESPERAR',
): QuantitativeAnalysis {
  const snap = computeTechnicalSnapshot(candles);
  const indicators = snap.mt5Indicators ?? [];
  const buyVotes = snap.mt5BuyVotes ?? 0;
  const sellVotes = snap.mt5SellVotes ?? 0;
  const neutralVotes = snap.mt5NeutralVotes ?? 0;
  const totalIndicators = indicators.length || 8;

  // Bar return & volatility distribution from historical candles
  const returnsPct: number[] = [];
  let upBars = 0;
  let absMoveSum = 0;
  for (let i = 1; i < candles.length; i++) {
    const prev = candles[i - 1].close;
    const curr = candles[i].close;
    if (prev > 0) {
      const r = ((curr - prev) / prev) * 100;
      returnsPct.push(r);
      absMoveSum += Math.abs(r);
    }
    if (candles[i].close >= candles[i].open) upBars += 1;
  }

  const meanReturn =
    returnsPct.length > 0 ? returnsPct.reduce((a, b) => a + b, 0) / returnsPct.length : 0;
  const variance =
    returnsPct.length > 1
      ? returnsPct.reduce((acc, r) => acc + (r - meanReturn) ** 2, 0) / (returnsPct.length - 1)
      : 0;
  const volatilityPct = Number(Math.sqrt(Math.max(0, variance)).toFixed(3));
  const avgBarMovePct =
    returnsPct.length > 0 ? Number((absMoveSum / returnsPct.length).toFixed(3)) : 0;
  const upBarProbabilityPct =
    candles.length > 0 ? Number(((upBars / candles.length) * 100).toFixed(1)) : 50;

  // Spread cost vs ATR check (crucial quant filter so fees don't eat profits)
  const price = asset.price || snap.price || 1;
  const atr = snap.atr14 && snap.atr14 > 0 ? snap.atr14 : price * 0.005;
  let spreadPct: number | null = null;
  let spreadToAtrPct: number | null = null;
  let spreadOk = true;
  if (typeof asset.bid === 'number' && typeof asset.offer === 'number' && asset.offer > asset.bid) {
    const spread = asset.offer - asset.bid;
    spreadPct = Number(((spread / price) * 100).toFixed(4));
    spreadToAtrPct = Number(((spread / atr) * 100).toFixed(1));
    spreadOk = spreadToAtrPct <= 35;
  }

  // ADX Trend Regime
  const adx = snap.adx14 ?? null;
  const regime: QuantitativeAnalysis['regime'] =
    adx !== null && adx >= 25
      ? 'Tendencia Fuerte'
      : adx !== null && adx >= 18
        ? 'Tendencia Moderada'
        : 'Rango Lateral';

  // Determine MT5 indicator consensus action
  let action: QuantitativeAnalysis['action'] = 'ESPERAR';
  if (buyVotes >= sellVotes + 2 && buyVotes >= 3) {
    action = 'COMPRAR';
  } else if (sellVotes >= buyVotes + 2 && sellVotes >= 3) {
    action = 'VENDER';
  } else if (sideHint === 'COMPRAR' && buyVotes > sellVotes) {
    action = 'COMPRAR';
  } else if (sideHint === 'VENDER' && sellVotes > buyVotes) {
    action = 'VENDER';
  }

  // Run 4-strategy historical backtest on this asset's own candle history
  const strategies: BacktestStrategy[] = [
    'ema_crossover',
    'macd_trend',
    'rsi_reversion',
    'bollinger_breakout',
  ];
  const isCrypto = asset.category === 'Cripto';
  const slPct = isCrypto ? 1.0 : 0.5;
  const tpPct = isCrypto ? 2.0 : 1.0;

  let bestStrategy: BacktestStrategy = 'ema_crossover';
  let bestScore = -Infinity;
  let winRatePct = 50;
  let profitFactor = 1;
  let maxDrawdownPct = 0;
  let sharpeRatio = 0;
  let totalTrades = 0;
  let avgWinPct = tpPct;
  let avgLossPct = slPct;

  if (candles.length >= 40) {
    const btSeries = action === 'VENDER' ? mirrorCandlesForShort(candles) : candles;
    for (const strategy of strategies) {
      const bt = runBacktest(btSeries, {
        symbol: asset.symbol,
        timeframe: '15m',
        strategy,
        initialCapital: 10_000,
        positionSizePct: 25,
        stopLossPct: slPct,
        takeProfitPct: tpPct,
        commissionPct: 0.08,
        candleCount: btSeries.length,
      });
      if (bt.totalTrades === 0) continue;
      const rankScore = bt.profitFactor * 40 + bt.winRatePct * 0.6 - bt.maxDrawdownPct * 1.5;
      if (rankScore > bestScore) {
        bestScore = rankScore;
        bestStrategy = strategy;
        winRatePct = Number(bt.winRatePct.toFixed(1));
        profitFactor = Number(bt.profitFactor.toFixed(2));
        maxDrawdownPct = Number(bt.maxDrawdownPct.toFixed(2));
        sharpeRatio = Number(bt.sharpeRatio.toFixed(2));
        totalTrades = bt.totalTrades;

        const wins = bt.trades.filter((t) => t.returnPct > 0);
        const losses = bt.trades.filter((t) => t.returnPct <= 0);
        if (wins.length > 0) {
          avgWinPct = wins.reduce((s, t) => s + t.returnPct, 0) / wins.length;
        }
        if (losses.length > 0) {
          avgLossPct = Math.abs(losses.reduce((s, t) => s + t.returnPct, 0) / losses.length);
        }
      }
    }
  }

  // Mathematical Expectancy: E = (WinProb * AvgWin) - (LossProb * AvgLoss)
  const p = winRatePct / 100;
  const expectancyPct =
    totalTrades > 0
      ? Number((p * avgWinPct - (1 - p) * avgLossPct).toFixed(3))
      : Number((p * tpPct - (1 - p) * slPct).toFixed(3));
  const expectancyUsdPer100 = Number(expectancyPct.toFixed(2));

  // Conservative fractional Kelly (capped 0.25%..2.0% risk per trade)
  const rr = avgLossPct > 0 ? Math.max(0.5, avgWinPct / avgLossPct) : snap.riskRewardRatio;
  const rawKelly = rr > 0 ? p - (1 - p) / rr : 0;
  const suggestedRiskPct = Number(
    Math.min(2.0, Math.max(0.25, rawKelly > 0 ? rawKelly * 100 * 0.25 : 0.5)).toFixed(2),
  );

  // Calibrated Quantitative Probability (45..95%)
  const dominantVotes = Math.max(buyVotes, sellVotes);
  const voteRatio = totalIndicators > 0 ? dominantVotes / totalIndicators : 0;
  let prob = 50 + (voteRatio - 0.35) * 42;
  if (action === 'ESPERAR') prob = Math.min(56, Math.max(42, prob));
  if (totalTrades >= 2) {
    if (expectancyPct > 0.15 && profitFactor >= 1.25) prob += 8;
    else if (expectancyPct > 0 && profitFactor >= 1.0) prob += 3;
    else if (expectancyPct < -0.15) prob -= 8;
  }
  if (regime === 'Tendencia Fuerte' && action !== 'ESPERAR') prob += 5;
  if (!spreadOk) prob -= 9;
  if (maxDrawdownPct > 12) prob -= 4;

  const quantProbabilityPct = Math.round(Math.min(96, Math.max(30, prob)));

  const grade: QuantitativeAnalysis['grade'] =
    action !== 'ESPERAR' && quantProbabilityPct >= 78 && expectancyPct >= 0 && spreadOk
      ? 'A'
      : quantProbabilityPct >= 66 && spreadOk
        ? 'B'
        : quantProbabilityPct >= 52
          ? 'C'
          : 'D';

  const reasons: string[] = [];
  if (action === 'COMPRAR') {
    reasons.push(`Matriz MT5 alcista: ${buyVotes}/${totalIndicators} indicadores votan COMPRAR (${sellVotes} venta).`);
  } else if (action === 'VENDER') {
    reasons.push(`Matriz MT5 bajista: ${sellVotes}/${totalIndicators} indicadores votan VENDER (${buyVotes} compra).`);
  } else {
    reasons.push(`Consenso MT5 mixto (${buyVotes} compra / ${sellVotes} venta / ${neutralVotes} neutral): sin ventaja clara.`);
  }

  if (totalTrades > 0) {
    reasons.push(
      `Backtest (${STRATEGY_LABELS[bestStrategy]}): ${winRatePct}% aciertos en ${totalTrades} ops · PF ${profitFactor} · Esperanza ${expectancyPct >= 0 ? '+' : ''}${expectancyPct}%.`,
    );
  }
  reasons.push(
    `Régimen ${regime}${adx !== null ? ` (ADX ${adx.toFixed(1)})` : ''} · Drawdown máx ${maxDrawdownPct}%.`,
  );
  if (spreadToAtrPct !== null) {
    reasons.push(
      spreadOk
        ? `Spread saludable (${spreadToAtrPct}% del ATR).`
        : `Alerta: spread alto (${spreadToAtrPct}% del ATR), reduce margen de ganancia.`,
    );
  }

  const summary =
    action === 'ESPERAR'
      ? `Calificación ${grade} · Esperar ventaja estadística (${buyVotes}/${totalIndicators} compra vs ${sellVotes}/${totalIndicators} venta, esperanza ${expectancyPct >= 0 ? '+' : ''}${expectancyPct}%).`
      : `Calificación ${grade} · Probabilidad cuantitativa ${quantProbabilityPct}% para ${action} (${dominantVotes}/${totalIndicators} indicadores MT5, PF ${profitFactor}, esperanza ${expectancyPct >= 0 ? '+' : ''}${expectancyPct}%).`;

  return {
    symbol: asset.symbol,
    sampleSize: candles.length,
    regime,
    action,
    quantProbabilityPct,
    grade,
    buyVotes,
    sellVotes,
    neutralVotes,
    totalIndicators,
    indicators,
    bestStrategy: STRATEGY_LABELS[bestStrategy],
    winRatePct,
    profitFactor,
    maxDrawdownPct,
    sharpeRatio,
    expectancyPct,
    expectancyUsdPer100,
    totalTrades,
    volatilityPct,
    avgBarMovePct,
    upBarProbabilityPct,
    spreadPct,
    spreadToAtrPct,
    spreadOk,
    riskRewardRatio: Number(rr.toFixed(2)),
    suggestedRiskPct,
    summary,
    reasons,
  };
}
