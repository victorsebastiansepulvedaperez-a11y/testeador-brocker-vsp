import type { BollingerPoint, Candle, MACDResult, TechnicalSnapshot } from './types';

export function calculateSMA(values: number[], period: number): (number | null)[] {
  if (period <= 0) return values.map(() => null);
  const result: (number | null)[] = new Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) {
      sum -= values[i - period];
    }
    if (i >= period - 1) {
      result[i] = Number((sum / period).toFixed(6));
    }
  }
  return result;
}

export function calculateEMA(values: number[], period: number): (number | null)[] {
  if (period <= 0 || values.length < period) return values.map(() => null);
  const result: (number | null)[] = new Array(values.length).fill(null);
  const k = 2 / (period + 1);
  let initialSum = 0;
  for (let i = 0; i < period; i++) {
    initialSum += values[i];
  }
  let ema = initialSum / period;
  result[period - 1] = Number(ema.toFixed(6));
  for (let i = period; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
    result[i] = Number(ema.toFixed(6));
  }
  return result;
}

export function calculateRSI(closes: number[], period = 14): (number | null)[] {
  const result: (number | null)[] = new Array(closes.length).fill(null);
  if (closes.length <= period || period <= 0) return result;

  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gainSum += diff;
    else lossSum += Math.abs(diff);
  }

  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;

  const firstRs = avgLoss === 0 ? 100 : avgGain / avgLoss;
  result[period] = Number((avgLoss === 0 ? 100 : 100 - 100 / (1 + firstRs)).toFixed(2));

  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? Math.abs(diff) : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    if (avgLoss === 0) {
      result[i] = 100;
    } else {
      const rs = avgGain / avgLoss;
      result[i] = Number((100 - 100 / (1 + rs)).toFixed(2));
    }
  }
  return result;
}

export function calculateMACD(
  closes: number[],
  fastPeriod = 12,
  slowPeriod = 26,
  signalPeriod = 9,
): MACDResult {
  const fastEma = calculateEMA(closes, fastPeriod);
  const slowEma = calculateEMA(closes, slowPeriod);

  const macdLine: (number | null)[] = closes.map((_, i) => {
    const f = fastEma[i];
    const s = slowEma[i];
    if (f === null || s === null) return null;
    return Number((f - s).toFixed(6));
  });

  const validMacdValues: number[] = [];
  const validIndices: number[] = [];
  macdLine.forEach((v, idx) => {
    if (v !== null) {
      validMacdValues.push(v);
      validIndices.push(idx);
    }
  });

  const signalRaw = calculateEMA(validMacdValues, signalPeriod);
  const signalLine: (number | null)[] = new Array(closes.length).fill(null);
  const histogram: (number | null)[] = new Array(closes.length).fill(null);

  signalRaw.forEach((sigVal, j) => {
    const originalIdx = validIndices[j];
    if (sigVal !== null) {
      signalLine[originalIdx] = sigVal;
      const m = macdLine[originalIdx];
      if (m !== null) {
        histogram[originalIdx] = Number((m - sigVal).toFixed(6));
      }
    }
  });

  return { macd: macdLine, signal: signalLine, histogram };
}

export function calculateBollingerBands(
  closes: number[],
  period = 20,
  stdDevMultiplier = 2,
): BollingerPoint[] {
  const sma = calculateSMA(closes, period);
  return closes.map((_, i) => {
    const mid = sma[i];
    if (mid === null || i < period - 1) {
      return { upper: null, middle: null, lower: null };
    }
    let variance = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const diff = closes[j] - mid;
      variance += diff * diff;
    }
    const stdDev = Math.sqrt(variance / period);
    return {
      upper: Number((mid + stdDevMultiplier * stdDev).toFixed(6)),
      middle: mid,
      lower: Number((mid - stdDevMultiplier * stdDev).toFixed(6)),
    };
  });
}

export function calculateATR(candles: Candle[], period = 14): (number | null)[] {
  const result: (number | null)[] = new Array(candles.length).fill(null);
  if (candles.length <= period || period <= 0) return result;

  const trs: number[] = [];
  for (let i = 0; i < candles.length; i++) {
    if (i === 0) {
      trs.push(candles[i].high - candles[i].low);
    } else {
      const prevClose = candles[i - 1].close;
      const tr = Math.max(
        candles[i].high - candles[i].low,
        Math.abs(candles[i].high - prevClose),
        Math.abs(candles[i].low - prevClose),
      );
      trs.push(tr);
    }
  }

  let atrSum = 0;
  for (let i = 1; i <= period; i++) {
    atrSum += trs[i];
  }
  let atr = atrSum / period;
  result[period] = Number(atr.toFixed(6));

  for (let i = period + 1; i < candles.length; i++) {
    atr = (atr * (period - 1) + trs[i]) / period;
    result[i] = Number(atr.toFixed(6));
  }
  return result;
}

export function computeTechnicalSnapshot(candles: Candle[]): TechnicalSnapshot {
  if (candles.length === 0) {
    return {
      price: 0,
      ema20: null,
      ema50: null,
      rsi14: null,
      macd: null,
      macdSignal: null,
      macdHistogram: null,
      bollingerUpper: null,
      bollingerMiddle: null,
      bollingerLower: null,
      atr14: null,
      support: 0,
      resistance: 0,
      trend: 'Neutral',
      action: 'MANTENER',
      confidence: 50,
      suggestedEntry: 0,
      suggestedStopLoss: 0,
      suggestedTakeProfit: 0,
      riskRewardRatio: 2,
      reasons: ['Datos insuficientes para análisis técnico.'],
    };
  }

  const closes = candles.map((c) => c.close);
  const lastIdx = candles.length - 1;
  const price = closes[lastIdx];

  const ema20Arr = calculateEMA(closes, 20);
  const ema50Arr = calculateEMA(closes, 50);
  const rsiArr = calculateRSI(closes, 14);
  const macdRes = calculateMACD(closes, 12, 26, 9);
  const bbArr = calculateBollingerBands(closes, 20, 2);
  const atrArr = calculateATR(candles, 14);

  const ema20 = ema20Arr[lastIdx];
  const ema50 = ema50Arr[lastIdx];
  const rsi14 = rsiArr[lastIdx];
  const macd = macdRes.macd[lastIdx];
  const macdSignal = macdRes.signal[lastIdx];
  const macdHistogram = macdRes.histogram[lastIdx];
  const bb = bbArr[lastIdx];
  const atr14 = atrArr[lastIdx] ?? price * 0.015;

  const lookback = candles.slice(-30);
  const support = Math.min(...lookback.map((c) => c.low));
  const resistance = Math.max(...lookback.map((c) => c.high));

  const prevEma20 = lastIdx >= 3 ? ema20Arr[lastIdx - 3] : null;
  const prevHist = lastIdx >= 1 ? macdRes.histogram[lastIdx - 1] : null;
  const emaSpreadRatio =
    price > 0 && ema20 !== null && ema50 !== null ? Math.abs(ema20 - ema50) / price : 0;
  const strongBullEma =
    ema20 !== null && ema50 !== null && emaSpreadRatio >= 0.00025 && ema20 > ema50 && price > ema20;
  const strongBearEma =
    ema20 !== null && ema50 !== null && emaSpreadRatio >= 0.00025 && ema20 < ema50 && price < ema20;

  let score = 0;
  const reasons: string[] = [];

  if (ema20 !== null && ema50 !== null) {
    if (strongBullEma) {
      score += 2;
      reasons.push('Precio sobre EMA 20 y cruce alcista EMA 20 > EMA 50.');
    } else if (strongBearEma) {
      score -= 2;
      reasons.push('Precio bajo EMA 20 y cruce bajista EMA 20 < EMA 50.');
    } else if (price > ema20 && prevEma20 !== null && ema20 > prevEma20 && emaSpreadRatio >= 0.00015) {
      score += 1;
      reasons.push('Precio recuperando sobre EMA 20 con pendiente alcista.');
    } else if (price < ema20 && prevEma20 !== null && ema20 < prevEma20 && emaSpreadRatio >= 0.00015) {
      score -= 1;
      reasons.push('Precio presionado bajo EMA 20 con pendiente bajista.');
    } else {
      reasons.push('Medias móviles EMA 20 y EMA 50 en zona de consolidación.');
    }
  }

  if (rsi14 !== null) {
    if (strongBullEma && (macd ?? 0) >= 0) {
      if (rsi14 > 78) {
        score -= 1;
        reasons.push(`RSI (14) en ${rsi14.toFixed(1)} advierte extensión extrema alcista.`);
      } else if (rsi14 >= 53) {
        score += 1;
        reasons.push(`RSI (14) en ${rsi14.toFixed(1)} confirma impulso alcista.`);
      } else if (rsi14 <= 47) {
        score -= 1;
        reasons.push(`RSI (14) en ${rsi14.toFixed(1)} muestra pérdida de impulso.`);
      }
    } else if (strongBearEma && (macd ?? 0) <= 0) {
      if (rsi14 < 22) {
        score += 1;
        reasons.push(`RSI (14) en ${rsi14.toFixed(1)} advierte sobreventa extrema.`);
      } else if (rsi14 <= 47) {
        score -= 1;
        reasons.push(`RSI (14) en ${rsi14.toFixed(1)} confirma impulso bajista.`);
      } else if (rsi14 >= 53) {
        score += 1;
        reasons.push(`RSI (14) en ${rsi14.toFixed(1)} muestra rebote relativo.`);
      }
    } else if (rsi14 < 35) {
      score += 2;
      reasons.push(`RSI (14) en ${rsi14.toFixed(1)} indica sobreventa y posible rebote.`);
    } else if (rsi14 > 70) {
      score -= 2;
      reasons.push(`RSI (14) en ${rsi14.toFixed(1)} advierte sobrecompra técnica.`);
    } else if (rsi14 >= 53) {
      score += 1;
      reasons.push(`RSI (14) en ${rsi14.toFixed(1)} mantiene impulso positivo.`);
    } else if (rsi14 <= 47) {
      score -= 1;
      reasons.push(`RSI (14) en ${rsi14.toFixed(1)} muestra debilidad relativa.`);
    }
  }

  if (macdHistogram !== null) {
    if (macdHistogram > 0) {
      if ((macd ?? 0) >= 0) {
        score += 1;
        if (prevHist !== null && macdHistogram > prevHist) {
          score += 0.5;
        }
      } else {
        score += 0.5;
      }
      reasons.push('Histograma MACD positivo respalda presión compradora.');
    } else if (macdHistogram < 0) {
      if ((macd ?? 0) <= 0) {
        score -= 1;
        if (prevHist !== null && macdHistogram < prevHist) {
          score -= 0.5;
        }
      } else {
        score -= 0.5;
      }
      reasons.push('Histograma MACD negativo señala presión vendedora.');
    }
  }

  if (bb.lower !== null && bb.upper !== null && bb.upper > bb.lower) {
    const bbPos = (price - bb.lower) / (bb.upper - bb.lower);
    if (bbPos <= 0.08 && !strongBearEma) {
      score += 1;
      reasons.push('Cotización tocando banda inferior de Bollinger.');
    } else if (bbPos >= 0.92 && !strongBullEma) {
      score -= 1;
      reasons.push('Cotización extendida contra banda superior de Bollinger.');
    }
  }

  const trend: TechnicalSnapshot['trend'] =
    score >= 2 ? 'Alcista' : score <= -2 ? 'Bajista' : 'Neutral';

  const action: TechnicalSnapshot['action'] =
    score >= 2 ? 'COMPRAR' : score <= -2 ? 'VENDER' : 'MANTENER';

  const confidence = Math.min(95, Math.max(48, Math.round(52 + Math.abs(score) * 7.2)));

  const riskUnit = Math.max(atr14 * 1.5, price * 0.008);
  const suggestedEntry = price;
  const suggestedStopLoss =
    action === 'VENDER' ? price + riskUnit : Math.max(0.0001, price - riskUnit);
  const suggestedTakeProfit =
    action === 'VENDER' ? Math.max(0.0001, price - riskUnit * 2.2) : price + riskUnit * 2.2;
  const riskRewardRatio = 2.2;

  return {
    price,
    ema20,
    ema50,
    rsi14,
    macd,
    macdSignal,
    macdHistogram,
    bollingerUpper: bb.upper,
    bollingerMiddle: bb.middle,
    bollingerLower: bb.lower,
    atr14,
    support,
    resistance,
    trend,
    action,
    confidence,
    suggestedEntry,
    suggestedStopLoss,
    suggestedTakeProfit,
    riskRewardRatio,
    reasons,
  };
}
