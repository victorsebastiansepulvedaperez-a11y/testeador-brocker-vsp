import {
  calculateBollingerBands,
  calculateEMA,
  calculateMACD,
  calculateRSI,
} from './indicators';
import type { BacktestConfig, BacktestEquityPoint, BacktestResult, BacktestTrade, Candle } from './types';

export function runBacktest(candles: Candle[], config: BacktestConfig): BacktestResult {
  const emptyResult: BacktestResult = {
    config,
    finalEquity: config.initialCapital,
    totalReturnPct: 0,
    maxDrawdownPct: 0,
    sharpeRatio: 0,
    winRatePct: 0,
    profitFactor: 0,
    totalTrades: 0,
    winningTrades: 0,
    losingTrades: 0,
    equityCurve: [],
    trades: [],
  };

  if (candles.length < 35 || config.initialCapital <= 0) {
    return emptyResult;
  }

  const closes = candles.map((c) => c.close);
  const ema20 = calculateEMA(closes, 20);
  const ema50 = calculateEMA(closes, 50);
  const rsi14 = calculateRSI(closes, 14);
  const macd = calculateMACD(closes, 12, 26, 9);
  const bollinger = calculateBollingerBands(closes, 20, 2);

  let cash = config.initialCapital;
  let positionQty = 0;
  let entryPrice = 0;
  let entryTime = 0;
  let peakEquity = config.initialCapital;
  let maxDrawdownPct = 0;

  const trades: BacktestTrade[] = [];
  const equityCurve: BacktestEquityPoint[] = [];
  const periodicReturns: number[] = [];
  let prevEquity = config.initialCapital;

  const commissionRate = Math.max(0, config.commissionPct) / 100;
  const sizeFraction = Math.min(1, Math.max(0.05, config.positionSizePct / 100));

  for (let i = 1; i < candles.length; i++) {
    const candle = candles[i];
    const price = candle.close;

    // Check stop loss / take profit if in position
    if (positionQty > 0) {
      const stopPrice = entryPrice * (1 - config.stopLossPct / 100);
      const targetPrice = entryPrice * (1 + config.takeProfitPct / 100);

      let exitReason: string | null = null;
      let execPrice = price;

      if (config.stopLossPct > 0 && candle.low <= stopPrice) {
        exitReason = 'Stop-Loss alcanzado';
        execPrice = stopPrice;
      } else if (config.takeProfitPct > 0 && candle.high >= targetPrice) {
        exitReason = 'Take-Profit alcanzado';
        execPrice = targetPrice;
      } else {
        // Strategy exit signal
        const shouldSell = evaluateExitSignal(config.strategy, i, closes, ema20, ema50, rsi14, macd, bollinger);
        if (shouldSell) {
          exitReason = 'Señal técnica de salida';
          execPrice = price;
        }
      }

      if (exitReason) {
        const grossProceeds = positionQty * execPrice;
        const fee = grossProceeds * commissionRate;
        const netProceeds = grossProceeds - fee;
        const entryCost = positionQty * entryPrice * (1 + commissionRate);
        const pnl = netProceeds - entryCost;
        const returnPct = entryCost > 0 ? (pnl / entryCost) * 100 : 0;

        cash += netProceeds;
        trades.push({
          id: trades.length + 1,
          entryTime,
          exitTime: candle.time,
          side: 'LONG',
          entryPrice,
          exitPrice: execPrice,
          quantity: positionQty,
          pnl: Number(pnl.toFixed(2)),
          returnPct: Number(returnPct.toFixed(2)),
          reason: exitReason,
        });
        positionQty = 0;
        entryPrice = 0;
      }
    }

    // Check entry signal if flat
    if (positionQty === 0) {
      const shouldBuy = evaluateEntrySignal(config.strategy, i, closes, ema20, ema50, rsi14, macd, bollinger);
      if (shouldBuy && cash > 10) {
        const budget = cash * sizeFraction;
        const qty = budget / (price * (1 + commissionRate));
        if (qty > 0) {
          const totalCost = qty * price * (1 + commissionRate);
          cash -= totalCost;
          positionQty = qty;
          entryPrice = price;
          entryTime = candle.time;
        }
      }
    }

    const equity = cash + positionQty * price;
    if (equity > peakEquity) peakEquity = equity;
    const drawdownPct = peakEquity > 0 ? ((peakEquity - equity) / peakEquity) * 100 : 0;
    if (drawdownPct > maxDrawdownPct) maxDrawdownPct = drawdownPct;

    if (prevEquity > 0) {
      periodicReturns.push((equity - prevEquity) / prevEquity);
    }
    prevEquity = equity;

    equityCurve.push({
      time: candle.time,
      equity: Number(equity.toFixed(2)),
      drawdownPct: Number(drawdownPct.toFixed(2)),
    });
  }

  // Close open position at end of window for final valuation
  const lastCandle = candles[candles.length - 1];
  if (positionQty > 0) {
    const grossProceeds = positionQty * lastCandle.close;
    const fee = grossProceeds * commissionRate;
    const netProceeds = grossProceeds - fee;
    const entryCost = positionQty * entryPrice * (1 + commissionRate);
    const pnl = netProceeds - entryCost;
    const returnPct = entryCost > 0 ? (pnl / entryCost) * 100 : 0;
    cash += netProceeds;
    trades.push({
      id: trades.length + 1,
      entryTime,
      exitTime: lastCandle.time,
      side: 'LONG',
      entryPrice,
      exitPrice: lastCandle.close,
      quantity: positionQty,
      pnl: Number(pnl.toFixed(2)),
      returnPct: Number(returnPct.toFixed(2)),
      reason: 'Cierre al final del periodo',
    });
  }

  const finalEquity = Number(cash.toFixed(2));
  const totalReturnPct = Number((((finalEquity - config.initialCapital) / config.initialCapital) * 100).toFixed(2));
  const winningTrades = trades.filter((t) => t.pnl > 0).length;
  const losingTrades = trades.filter((t) => t.pnl <= 0).length;
  const winRatePct = trades.length > 0 ? Number(((winningTrades / trades.length) * 100).toFixed(1)) : 0;

  const grossProfit = trades.filter((t) => t.pnl > 0).reduce((acc, t) => acc + t.pnl, 0);
  const grossLoss = Math.abs(trades.filter((t) => t.pnl < 0).reduce((acc, t) => acc + t.pnl, 0));
  const profitFactor =
    grossLoss > 0 ? Number((grossProfit / grossLoss).toFixed(2)) : grossProfit > 0 ? 3.5 : 0;

  const avgRet =
    periodicReturns.length > 0
      ? periodicReturns.reduce((a, b) => a + b, 0) / periodicReturns.length
      : 0;
  const stdRet =
    periodicReturns.length > 1
      ? Math.sqrt(
          periodicReturns.reduce((acc, r) => acc + (r - avgRet) ** 2, 0) /
            (periodicReturns.length - 1),
        )
      : 0;
  const sharpeRatio = stdRet > 0 ? Number(((avgRet / stdRet) * Math.sqrt(252)).toFixed(2)) : 0;

  return {
    config,
    finalEquity,
    totalReturnPct,
    maxDrawdownPct: Number(maxDrawdownPct.toFixed(2)),
    sharpeRatio,
    winRatePct,
    profitFactor,
    totalTrades: trades.length,
    winningTrades,
    losingTrades,
    equityCurve,
    trades,
  };
}

function evaluateEntrySignal(
  strategy: BacktestConfig['strategy'],
  i: number,
  closes: number[],
  ema20: (number | null)[],
  ema50: (number | null)[],
  rsi14: (number | null)[],
  macd: ReturnType<typeof calculateMACD>,
  bollinger: ReturnType<typeof calculateBollingerBands>,
): boolean {
  if (strategy === 'ema_crossover') {
    const e20 = ema20[i];
    const e50 = ema50[i];
    const pe20 = ema20[i - 1];
    const pe50 = ema50[i - 1];
    return e20 !== null && e50 !== null && pe20 !== null && pe50 !== null && pe20 <= pe50 && e20 > e50;
  }
  if (strategy === 'rsi_reversion') {
    const r = rsi14[i];
    const pr = rsi14[i - 1];
    return r !== null && pr !== null && pr < 35 && r >= 35;
  }
  if (strategy === 'macd_trend') {
    const h = macd.histogram[i];
    const ph = macd.histogram[i - 1];
    return h !== null && ph !== null && ph <= 0 && h > 0;
  }
  if (strategy === 'bollinger_breakout') {
    const bb = bollinger[i];
    const pbb = bollinger[i - 1];
    return (
      bb.lower !== null &&
      pbb.lower !== null &&
      closes[i - 1] <= pbb.lower &&
      closes[i] > bb.lower
    );
  }
  return false;
}

function evaluateExitSignal(
  strategy: BacktestConfig['strategy'],
  i: number,
  closes: number[],
  ema20: (number | null)[],
  ema50: (number | null)[],
  rsi14: (number | null)[],
  macd: ReturnType<typeof calculateMACD>,
  bollinger: ReturnType<typeof calculateBollingerBands>,
): boolean {
  if (strategy === 'ema_crossover') {
    const e20 = ema20[i];
    const e50 = ema50[i];
    return e20 !== null && e50 !== null && e20 < e50;
  }
  if (strategy === 'rsi_reversion') {
    const r = rsi14[i];
    return r !== null && r >= 68;
  }
  if (strategy === 'macd_trend') {
    const h = macd.histogram[i];
    return h !== null && h < 0;
  }
  if (strategy === 'bollinger_breakout') {
    const bb = bollinger[i];
    return bb.upper !== null && closes[i] >= bb.upper;
  }
  return false;
}
