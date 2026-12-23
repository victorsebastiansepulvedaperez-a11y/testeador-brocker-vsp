import type {
  BollingerPoint,
  Candle,
  MACDResult,
  MT5IndicatorSignal,
  TechnicalSnapshot,
} from './types';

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

export interface StochasticPoint {
  k: number | null;
  d: number | null;
}

/**
 * MetaTrader 5 standard Stochastic Oscillator (%K with slowing, %D SMA signal)
 */
export function calculateStochastic(
  candles: Candle[],
  kPeriod = 14,
  dPeriod = 3,
  slowing = 3,
): StochasticPoint[] {
  const result: StochasticPoint[] = candles.map(() => ({ k: null, d: null }));
  if (candles.length < kPeriod) return result;

  const rawK: (number | null)[] = new Array(candles.length).fill(null);
  for (let i = kPeriod - 1; i < candles.length; i++) {
    let lowest = Infinity;
    let highest = -Infinity;
    for (let j = i - kPeriod + 1; j <= i; j++) {
      if (candles[j].low < lowest) lowest = candles[j].low;
      if (candles[j].high > highest) highest = candles[j].high;
    }
    const range = highest - lowest;
    rawK[i] = range > 0 ? ((candles[i].close - lowest) / range) * 100 : 50;
  }

  const slowK: (number | null)[] = new Array(candles.length).fill(null);
  for (let i = kPeriod - 1 + slowing - 1; i < candles.length; i++) {
    let sum = 0;
    let count = 0;
    for (let j = i - slowing + 1; j <= i; j++) {
      if (rawK[j] !== null) {
        sum += rawK[j]!;
        count += 1;
      }
    }
    if (count === slowing) {
      slowK[i] = Number((sum / slowing).toFixed(2));
    }
  }

  for (let i = kPeriod - 1 + slowing - 1 + dPeriod - 1; i < candles.length; i++) {
    let sum = 0;
    let count = 0;
    for (let j = i - dPeriod + 1; j <= i; j++) {
      if (slowK[j] !== null) {
        sum += slowK[j]!;
        count += 1;
      }
    }
    const kVal = slowK[i];
    result[i] = {
      k: kVal,
      d: count === dPeriod ? Number((sum / dPeriod).toFixed(2)) : null,
    };
  }

  for (let i = 0; i < candles.length; i++) {
    if (result[i].k === null && slowK[i] !== null) {
      result[i].k = slowK[i];
    }
  }

  return result;
}

export interface ADXPoint {
  adx: number | null;
  plusDI: number | null;
  minusDI: number | null;
}

/**
 * MetaTrader 5 standard Wilder ADX (Average Directional Index) with +DI / -DI
 */
export function calculateADX(candles: Candle[], period = 14): ADXPoint[] {
  const result: ADXPoint[] = candles.map(() => ({ adx: null, plusDI: null, minusDI: null }));
  if (candles.length < period * 2) return result;

  const trs: number[] = new Array(candles.length).fill(0);
  const plusDMs: number[] = new Array(candles.length).fill(0);
  const minusDMs: number[] = new Array(candles.length).fill(0);

  for (let i = 1; i < candles.length; i++) {
    const upMove = candles[i].high - candles[i - 1].high;
    const downMove = candles[i - 1].low - candles[i].low;
    plusDMs[i] = upMove > downMove && upMove > 0 ? upMove : 0;
    minusDMs[i] = downMove > upMove && downMove > 0 ? downMove : 0;
    trs[i] = Math.max(
      candles[i].high - candles[i].low,
      Math.abs(candles[i].high - candles[i - 1].close),
      Math.abs(candles[i].low - candles[i - 1].close),
    );
  }

  let smoothTr = 0;
  let smoothPlus = 0;
  let smoothMinus = 0;
  for (let i = 1; i <= period; i++) {
    smoothTr += trs[i];
    smoothPlus += plusDMs[i];
    smoothMinus += minusDMs[i];
  }

  const dxValues: (number | null)[] = new Array(candles.length).fill(null);
  const computeDI = (tr: number, pdm: number, mdm: number) => {
    const pdi = tr > 0 ? (pdm / tr) * 100 : 0;
    const mdi = tr > 0 ? (mdm / tr) * 100 : 0;
    const sum = pdi + mdi;
    const dx = sum > 0 ? (Math.abs(pdi - mdi) / sum) * 100 : 0;
    return { pdi, mdi, dx };
  };

  let initDI = computeDI(smoothTr, smoothPlus, smoothMinus);
  dxValues[period] = initDI.dx;
  result[period] = {
    adx: null,
    plusDI: Number(initDI.pdi.toFixed(2)),
    minusDI: Number(initDI.mdi.toFixed(2)),
  };

  for (let i = period + 1; i < candles.length; i++) {
    smoothTr = smoothTr - smoothTr / period + trs[i];
    smoothPlus = smoothPlus - smoothPlus / period + plusDMs[i];
    smoothMinus = smoothMinus - smoothMinus / period + minusDMs[i];
    initDI = computeDI(smoothTr, smoothPlus, smoothMinus);
    dxValues[i] = initDI.dx;
    result[i] = {
      adx: null,
      plusDI: Number(initDI.pdi.toFixed(2)),
      minusDI: Number(initDI.mdi.toFixed(2)),
    };
  }

  const adxStart = period * 2 - 1;
  let dxSum = 0;
  for (let i = period; i <= adxStart; i++) {
    dxSum += dxValues[i] ?? 0;
  }
  let adx = dxSum / period;
  result[adxStart].adx = Number(adx.toFixed(2));

  for (let i = adxStart + 1; i < candles.length; i++) {
    adx = (adx * (period - 1) + (dxValues[i] ?? 0)) / period;
    result[i].adx = Number(adx.toFixed(2));
  }

  return result;
}

/**
 * Commodity Channel Index (CCI) — standard MT5 oscillator
 */
export function calculateCCI(candles: Candle[], period = 20): (number | null)[] {
  const result: (number | null)[] = new Array(candles.length).fill(null);
  if (candles.length < period || period <= 0) return result;

  const tp = candles.map((c) => (c.high + c.low + c.close) / 3);
  for (let i = period - 1; i < candles.length; i++) {
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) sum += tp[j];
    const sma = sum / period;
    let madSum = 0;
    for (let j = i - period + 1; j <= i; j++) madSum += Math.abs(tp[j] - sma);
    const mad = madSum / period;
    result[i] = mad > 0 ? Number(((tp[i] - sma) / (0.015 * mad)).toFixed(2)) : 0;
  }
  return result;
}

/**
 * Williams %R (-100 to 0) — standard MT5 momentum indicator
 */
export function calculateWilliamsR(candles: Candle[], period = 14): (number | null)[] {
  const result: (number | null)[] = new Array(candles.length).fill(null);
  if (candles.length < period || period <= 0) return result;

  for (let i = period - 1; i < candles.length; i++) {
    let highest = -Infinity;
    let lowest = Infinity;
    for (let j = i - period + 1; j <= i; j++) {
      if (candles[j].high > highest) highest = candles[j].high;
      if (candles[j].low < lowest) lowest = candles[j].low;
    }
    const range = highest - lowest;
    result[i] =
      range > 0 ? Number((((highest - candles[i].close) / range) * -100).toFixed(2)) : -50;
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
  const stochArr = calculateStochastic(candles, 14, 3, 3);
  const adxArr = calculateADX(candles, 14);
  const cciArr = calculateCCI(candles, 20);
  const willArr = calculateWilliamsR(candles, 14);

  const ema20 = ema20Arr[lastIdx];
  const ema50 = ema50Arr[lastIdx];
  const rsi14 = rsiArr[lastIdx];
  const macd = macdRes.macd[lastIdx];
  const macdSignal = macdRes.signal[lastIdx];
  const macdHistogram = macdRes.histogram[lastIdx];
  const bb = bbArr[lastIdx];
  const atr14 = atrArr[lastIdx] ?? price * 0.015;
  const stoch = stochArr[lastIdx];
  const adxPt = adxArr[lastIdx];
  const cci20 = cciArr[lastIdx];
  const williamsR = willArr[lastIdx];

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

  // Build full 8-indicator MetaTrader 5 style consensus matrix
  const mt5Indicators: MT5IndicatorSignal[] = [];

  const emaVerdict: MT5IndicatorSignal['verdict'] = strongBullEma
    ? 'COMPRAR'
    : strongBearEma
      ? 'VENDER'
      : ema20 !== null && price > ema20 && ema50 !== null && ema20 >= ema50
        ? 'COMPRAR'
        : ema20 !== null && price < ema20 && ema50 !== null && ema20 <= ema50
          ? 'VENDER'
          : 'NEUTRAL';
  mt5Indicators.push({
    name: 'EMA 20 / 50',
    value: ema20 !== null && ema50 !== null ? `${ema20.toFixed(4)} / ${ema50.toFixed(4)}` : 'N/D',
    verdict: emaVerdict,
    note:
      emaVerdict === 'COMPRAR'
        ? 'Estructura alcista'
        : emaVerdict === 'VENDER'
          ? 'Estructura bajista'
          : 'Cruce lateral',
  });

  const rsiVerdict: MT5IndicatorSignal['verdict'] =
    rsi14 === null
      ? 'NEUTRAL'
      : rsi14 <= 32 || (strongBullEma && rsi14 >= 53 && rsi14 <= 75)
        ? 'COMPRAR'
        : rsi14 >= 68 || (strongBearEma && rsi14 <= 47 && rsi14 >= 25)
          ? 'VENDER'
          : 'NEUTRAL';
  mt5Indicators.push({
    name: 'RSI (14)',
    value: rsi14 !== null ? rsi14.toFixed(1) : 'N/D',
    verdict: rsiVerdict,
    note:
      rsi14 === null
        ? 'Sin datos'
        : rsi14 <= 32
          ? 'Sobreventa'
          : rsi14 >= 68
            ? 'Sobrecompra'
            : rsiVerdict === 'COMPRAR'
              ? 'Impulso alcista'
              : rsiVerdict === 'VENDER'
                ? 'Impulso bajista'
                : 'Zona neutra',
  });

  const stochK = stoch.k;
  const stochD = stoch.d;
  const stochVerdict: MT5IndicatorSignal['verdict'] =
    stochK === null
      ? 'NEUTRAL'
      : stochK <= 22 || (stochD !== null && stochK > stochD && stochK < 78)
        ? 'COMPRAR'
        : stochK >= 78 || (stochD !== null && stochK < stochD && stochK > 22)
          ? 'VENDER'
          : 'NEUTRAL';
  mt5Indicators.push({
    name: 'Estocástico (14,3,3)',
    value: stochK !== null ? `%K ${stochK.toFixed(1)} / %D ${stochD?.toFixed(1) ?? '—'}` : 'N/D',
    verdict: stochVerdict,
    note:
      stochK === null
        ? 'Sin datos'
        : stochK <= 22
          ? 'Sobreventa (rebote)'
          : stochK >= 78
            ? 'Sobrecompra (giro)'
            : stochVerdict === 'COMPRAR'
              ? 'Cruce %K > %D'
              : stochVerdict === 'VENDER'
                ? 'Cruce %K < %D'
                : 'Sin cruce claro',
  });

  const macdVerdict: MT5IndicatorSignal['verdict'] =
    macdHistogram === null
      ? 'NEUTRAL'
      : macdHistogram > 0
        ? 'COMPRAR'
        : macdHistogram < 0
          ? 'VENDER'
          : 'NEUTRAL';
  mt5Indicators.push({
    name: 'MACD (12,26,9)',
    value: macdHistogram !== null ? `Hist ${macdHistogram.toFixed(5)}` : 'N/D',
    verdict: macdVerdict,
    note:
      macdVerdict === 'COMPRAR'
        ? 'Momentum positivo'
        : macdVerdict === 'VENDER'
          ? 'Momentum negativo'
          : 'Equilibrio',
  });

  const bbPosValue =
    bb.lower !== null && bb.upper !== null && bb.upper > bb.lower
      ? (price - bb.lower) / (bb.upper - bb.lower)
      : null;
  const bbVerdict: MT5IndicatorSignal['verdict'] =
    bbPosValue === null
      ? 'NEUTRAL'
      : bbPosValue <= 0.15
        ? 'COMPRAR'
        : bbPosValue >= 0.85
          ? 'VENDER'
          : 'NEUTRAL';
  mt5Indicators.push({
    name: 'Bollinger (20,2)',
    value: bbPosValue !== null ? `${Math.round(bbPosValue * 100)}% banda` : 'N/D',
    verdict: bbVerdict,
    note:
      bbVerdict === 'COMPRAR'
        ? 'Cerca banda inferior'
        : bbVerdict === 'VENDER'
          ? 'Cerca banda superior'
          : 'Dentro del canal',
  });

  const adx14 = adxPt.adx;
  const plusDI = adxPt.plusDI;
  const minusDI = adxPt.minusDI;
  const adxVerdict: MT5IndicatorSignal['verdict'] =
    adx14 === null || plusDI === null || minusDI === null
      ? 'NEUTRAL'
      : adx14 >= 20 && plusDI > minusDI + 2
        ? 'COMPRAR'
        : adx14 >= 20 && minusDI > plusDI + 2
          ? 'VENDER'
          : 'NEUTRAL';
  mt5Indicators.push({
    name: 'ADX (14) / DI',
    value:
      adx14 !== null
        ? `${adx14.toFixed(1)} (+${plusDI?.toFixed(0) ?? 0}/-${minusDI?.toFixed(0) ?? 0})`
        : 'N/D',
    verdict: adxVerdict,
    note:
      adx14 === null
        ? 'Sin datos'
        : adx14 >= 25
          ? `Tendencia fuerte (${adxVerdict === 'COMPRAR' ? 'alcista' : adxVerdict === 'VENDER' ? 'bajista' : 'mixta'})`
          : adx14 >= 18
            ? 'Tendencia moderada'
            : 'Rango lateral débil',
  });

  const cciVerdict: MT5IndicatorSignal['verdict'] =
    cci20 === null
      ? 'NEUTRAL'
      : cci20 <= -100 || (strongBullEma && cci20 > 35)
        ? 'COMPRAR'
        : cci20 >= 100 || (strongBearEma && cci20 < -35)
          ? 'VENDER'
          : 'NEUTRAL';
  mt5Indicators.push({
    name: 'CCI (20)',
    value: cci20 !== null ? cci20.toFixed(1) : 'N/D',
    verdict: cciVerdict,
    note:
      cci20 === null
        ? 'Sin datos'
        : cci20 <= -100
          ? 'Desviación baja (compra)'
          : cci20 >= 100
            ? 'Desviación alta (venta)'
            : 'Rango medio',
  });

  const willVerdict: MT5IndicatorSignal['verdict'] =
    williamsR === null
      ? 'NEUTRAL'
      : williamsR <= -80
        ? 'COMPRAR'
        : williamsR >= -20
          ? 'VENDER'
          : 'NEUTRAL';
  mt5Indicators.push({
    name: 'Williams %R (14)',
    value: williamsR !== null ? williamsR.toFixed(1) : 'N/D',
    verdict: willVerdict,
    note:
      williamsR === null
        ? 'Sin datos'
        : williamsR <= -80
          ? 'Sobreventa extrema'
          : williamsR >= -20
            ? 'Sobrecompra extrema'
            : 'Zona media',
  });

  const mt5BuyVotes = mt5Indicators.filter((i) => i.verdict === 'COMPRAR').length;
  const mt5SellVotes = mt5Indicators.filter((i) => i.verdict === 'VENDER').length;
  const mt5NeutralVotes = mt5Indicators.filter((i) => i.verdict === 'NEUTRAL').length;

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
    stochK,
    stochD,
    adx14,
    plusDI,
    minusDI,
    cci20,
    williamsR,
    mt5Indicators,
    mt5BuyVotes,
    mt5SellVotes,
    mt5NeutralVotes,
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
