// server/app.ts
import "dotenv/config";
import express from "express";
import crypto3 from "node:crypto";
import { GoogleGenAI } from "@google/genai";
import QRCode from "qrcode";

// src/lib/indicators.ts
function calculateSMA(values, period) {
  if (period <= 0) return values.map(() => null);
  const result = new Array(values.length).fill(null);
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
function calculateEMA(values, period) {
  if (period <= 0 || values.length < period) return values.map(() => null);
  const result = new Array(values.length).fill(null);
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
function calculateRSI(closes, period = 14) {
  const result = new Array(closes.length).fill(null);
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
function calculateMACD(closes, fastPeriod = 12, slowPeriod = 26, signalPeriod = 9) {
  const fastEma = calculateEMA(closes, fastPeriod);
  const slowEma = calculateEMA(closes, slowPeriod);
  const macdLine = closes.map((_, i) => {
    const f = fastEma[i];
    const s = slowEma[i];
    if (f === null || s === null) return null;
    return Number((f - s).toFixed(6));
  });
  const validMacdValues = [];
  const validIndices = [];
  macdLine.forEach((v, idx) => {
    if (v !== null) {
      validMacdValues.push(v);
      validIndices.push(idx);
    }
  });
  const signalRaw = calculateEMA(validMacdValues, signalPeriod);
  const signalLine = new Array(closes.length).fill(null);
  const histogram = new Array(closes.length).fill(null);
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
function calculateBollingerBands(closes, period = 20, stdDevMultiplier = 2) {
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
      lower: Number((mid - stdDevMultiplier * stdDev).toFixed(6))
    };
  });
}
function calculateATR(candles, period = 14) {
  const result = new Array(candles.length).fill(null);
  if (candles.length <= period || period <= 0) return result;
  const trs = [];
  for (let i = 0; i < candles.length; i++) {
    if (i === 0) {
      trs.push(candles[i].high - candles[i].low);
    } else {
      const prevClose = candles[i - 1].close;
      const tr = Math.max(
        candles[i].high - candles[i].low,
        Math.abs(candles[i].high - prevClose),
        Math.abs(candles[i].low - prevClose)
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
function calculateStochastic(candles, kPeriod = 14, dPeriod = 3, slowing = 3) {
  const result = candles.map(() => ({ k: null, d: null }));
  if (candles.length < kPeriod) return result;
  const rawK = new Array(candles.length).fill(null);
  for (let i = kPeriod - 1; i < candles.length; i++) {
    let lowest = Infinity;
    let highest = -Infinity;
    for (let j = i - kPeriod + 1; j <= i; j++) {
      if (candles[j].low < lowest) lowest = candles[j].low;
      if (candles[j].high > highest) highest = candles[j].high;
    }
    const range = highest - lowest;
    rawK[i] = range > 0 ? (candles[i].close - lowest) / range * 100 : 50;
  }
  const slowK = new Array(candles.length).fill(null);
  for (let i = kPeriod - 1 + slowing - 1; i < candles.length; i++) {
    let sum = 0;
    let count = 0;
    for (let j = i - slowing + 1; j <= i; j++) {
      if (rawK[j] !== null) {
        sum += rawK[j];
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
        sum += slowK[j];
        count += 1;
      }
    }
    const kVal = slowK[i];
    result[i] = {
      k: kVal,
      d: count === dPeriod ? Number((sum / dPeriod).toFixed(2)) : null
    };
  }
  for (let i = 0; i < candles.length; i++) {
    if (result[i].k === null && slowK[i] !== null) {
      result[i].k = slowK[i];
    }
  }
  return result;
}
function calculateADX(candles, period = 14) {
  const result = candles.map(() => ({ adx: null, plusDI: null, minusDI: null }));
  if (candles.length < period * 2) return result;
  const trs = new Array(candles.length).fill(0);
  const plusDMs = new Array(candles.length).fill(0);
  const minusDMs = new Array(candles.length).fill(0);
  for (let i = 1; i < candles.length; i++) {
    const upMove = candles[i].high - candles[i - 1].high;
    const downMove = candles[i - 1].low - candles[i].low;
    plusDMs[i] = upMove > downMove && upMove > 0 ? upMove : 0;
    minusDMs[i] = downMove > upMove && downMove > 0 ? downMove : 0;
    trs[i] = Math.max(
      candles[i].high - candles[i].low,
      Math.abs(candles[i].high - candles[i - 1].close),
      Math.abs(candles[i].low - candles[i - 1].close)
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
  const dxValues = new Array(candles.length).fill(null);
  const computeDI = (tr, pdm, mdm) => {
    const pdi = tr > 0 ? pdm / tr * 100 : 0;
    const mdi = tr > 0 ? mdm / tr * 100 : 0;
    const sum = pdi + mdi;
    const dx = sum > 0 ? Math.abs(pdi - mdi) / sum * 100 : 0;
    return { pdi, mdi, dx };
  };
  let initDI = computeDI(smoothTr, smoothPlus, smoothMinus);
  dxValues[period] = initDI.dx;
  result[period] = {
    adx: null,
    plusDI: Number(initDI.pdi.toFixed(2)),
    minusDI: Number(initDI.mdi.toFixed(2))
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
      minusDI: Number(initDI.mdi.toFixed(2))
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
function calculateCCI(candles, period = 20) {
  const result = new Array(candles.length).fill(null);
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
function calculateWilliamsR(candles, period = 14) {
  const result = new Array(candles.length).fill(null);
  if (candles.length < period || period <= 0) return result;
  for (let i = period - 1; i < candles.length; i++) {
    let highest = -Infinity;
    let lowest = Infinity;
    for (let j = i - period + 1; j <= i; j++) {
      if (candles[j].high > highest) highest = candles[j].high;
      if (candles[j].low < lowest) lowest = candles[j].low;
    }
    const range = highest - lowest;
    result[i] = range > 0 ? Number(((highest - candles[i].close) / range * -100).toFixed(2)) : -50;
  }
  return result;
}
function computeTechnicalSnapshot(candles) {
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
      trend: "Neutral",
      action: "MANTENER",
      confidence: 50,
      suggestedEntry: 0,
      suggestedStopLoss: 0,
      suggestedTakeProfit: 0,
      riskRewardRatio: 2,
      reasons: ["Datos insuficientes para an\xE1lisis t\xE9cnico."]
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
  const emaSpreadRatio = price > 0 && ema20 !== null && ema50 !== null ? Math.abs(ema20 - ema50) / price : 0;
  const strongBullEma = ema20 !== null && ema50 !== null && emaSpreadRatio >= 25e-5 && ema20 > ema50 && price > ema20;
  const strongBearEma = ema20 !== null && ema50 !== null && emaSpreadRatio >= 25e-5 && ema20 < ema50 && price < ema20;
  let score = 0;
  const reasons = [];
  if (ema20 !== null && ema50 !== null) {
    if (strongBullEma) {
      score += 2;
      reasons.push("Precio sobre EMA 20 y cruce alcista EMA 20 > EMA 50.");
    } else if (strongBearEma) {
      score -= 2;
      reasons.push("Precio bajo EMA 20 y cruce bajista EMA 20 < EMA 50.");
    } else if (price > ema20 && prevEma20 !== null && ema20 > prevEma20 && emaSpreadRatio >= 15e-5) {
      score += 1;
      reasons.push("Precio recuperando sobre EMA 20 con pendiente alcista.");
    } else if (price < ema20 && prevEma20 !== null && ema20 < prevEma20 && emaSpreadRatio >= 15e-5) {
      score -= 1;
      reasons.push("Precio presionado bajo EMA 20 con pendiente bajista.");
    } else {
      reasons.push("Medias m\xF3viles EMA 20 y EMA 50 en zona de consolidaci\xF3n.");
    }
  }
  if (rsi14 !== null) {
    if (strongBullEma && (macd ?? 0) >= 0) {
      if (rsi14 > 78) {
        score -= 1;
        reasons.push(`RSI (14) en ${rsi14.toFixed(1)} advierte extensi\xF3n extrema alcista.`);
      } else if (rsi14 >= 53) {
        score += 1;
        reasons.push(`RSI (14) en ${rsi14.toFixed(1)} confirma impulso alcista.`);
      } else if (rsi14 <= 47) {
        score -= 1;
        reasons.push(`RSI (14) en ${rsi14.toFixed(1)} muestra p\xE9rdida de impulso.`);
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
      reasons.push(`RSI (14) en ${rsi14.toFixed(1)} advierte sobrecompra t\xE9cnica.`);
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
      reasons.push("Histograma MACD positivo respalda presi\xF3n compradora.");
    } else if (macdHistogram < 0) {
      if ((macd ?? 0) <= 0) {
        score -= 1;
        if (prevHist !== null && macdHistogram < prevHist) {
          score -= 0.5;
        }
      } else {
        score -= 0.5;
      }
      reasons.push("Histograma MACD negativo se\xF1ala presi\xF3n vendedora.");
    }
  }
  if (bb.lower !== null && bb.upper !== null && bb.upper > bb.lower) {
    const bbPos = (price - bb.lower) / (bb.upper - bb.lower);
    if (bbPos <= 0.08 && !strongBearEma) {
      score += 1;
      reasons.push("Cotizaci\xF3n tocando banda inferior de Bollinger.");
    } else if (bbPos >= 0.92 && !strongBullEma) {
      score -= 1;
      reasons.push("Cotizaci\xF3n extendida contra banda superior de Bollinger.");
    }
  }
  const trend = score >= 2 ? "Alcista" : score <= -2 ? "Bajista" : "Neutral";
  const action = score >= 2 ? "COMPRAR" : score <= -2 ? "VENDER" : "MANTENER";
  const confidence = Math.min(95, Math.max(48, Math.round(52 + Math.abs(score) * 7.2)));
  const riskUnit = Math.max(atr14 * 1.5, price * 8e-3);
  const suggestedEntry = price;
  const suggestedStopLoss = action === "VENDER" ? price + riskUnit : Math.max(1e-4, price - riskUnit);
  const suggestedTakeProfit = action === "VENDER" ? Math.max(1e-4, price - riskUnit * 2.2) : price + riskUnit * 2.2;
  const riskRewardRatio = 2.2;
  const mt5Indicators = [];
  const emaVerdict = strongBullEma ? "COMPRAR" : strongBearEma ? "VENDER" : ema20 !== null && price > ema20 && ema50 !== null && ema20 >= ema50 ? "COMPRAR" : ema20 !== null && price < ema20 && ema50 !== null && ema20 <= ema50 ? "VENDER" : "NEUTRAL";
  mt5Indicators.push({
    name: "EMA 20 / 50",
    value: ema20 !== null && ema50 !== null ? `${ema20.toFixed(4)} / ${ema50.toFixed(4)}` : "N/D",
    verdict: emaVerdict,
    note: emaVerdict === "COMPRAR" ? "Estructura alcista" : emaVerdict === "VENDER" ? "Estructura bajista" : "Cruce lateral"
  });
  const rsiVerdict = rsi14 === null ? "NEUTRAL" : rsi14 <= 32 || strongBullEma && rsi14 >= 53 && rsi14 <= 75 ? "COMPRAR" : rsi14 >= 68 || strongBearEma && rsi14 <= 47 && rsi14 >= 25 ? "VENDER" : "NEUTRAL";
  mt5Indicators.push({
    name: "RSI (14)",
    value: rsi14 !== null ? rsi14.toFixed(1) : "N/D",
    verdict: rsiVerdict,
    note: rsi14 === null ? "Sin datos" : rsi14 <= 32 ? "Sobreventa" : rsi14 >= 68 ? "Sobrecompra" : rsiVerdict === "COMPRAR" ? "Impulso alcista" : rsiVerdict === "VENDER" ? "Impulso bajista" : "Zona neutra"
  });
  const stochK = stoch.k;
  const stochD = stoch.d;
  const stochVerdict = stochK === null ? "NEUTRAL" : stochK <= 22 || stochD !== null && stochK > stochD && stochK < 78 ? "COMPRAR" : stochK >= 78 || stochD !== null && stochK < stochD && stochK > 22 ? "VENDER" : "NEUTRAL";
  mt5Indicators.push({
    name: "Estoc\xE1stico (14,3,3)",
    value: stochK !== null ? `%K ${stochK.toFixed(1)} / %D ${stochD?.toFixed(1) ?? "\u2014"}` : "N/D",
    verdict: stochVerdict,
    note: stochK === null ? "Sin datos" : stochK <= 22 ? "Sobreventa (rebote)" : stochK >= 78 ? "Sobrecompra (giro)" : stochVerdict === "COMPRAR" ? "Cruce %K > %D" : stochVerdict === "VENDER" ? "Cruce %K < %D" : "Sin cruce claro"
  });
  const macdVerdict = macdHistogram === null ? "NEUTRAL" : macdHistogram > 0 ? "COMPRAR" : macdHistogram < 0 ? "VENDER" : "NEUTRAL";
  mt5Indicators.push({
    name: "MACD (12,26,9)",
    value: macdHistogram !== null ? `Hist ${macdHistogram.toFixed(5)}` : "N/D",
    verdict: macdVerdict,
    note: macdVerdict === "COMPRAR" ? "Momentum positivo" : macdVerdict === "VENDER" ? "Momentum negativo" : "Equilibrio"
  });
  const bbPosValue = bb.lower !== null && bb.upper !== null && bb.upper > bb.lower ? (price - bb.lower) / (bb.upper - bb.lower) : null;
  const bbVerdict = bbPosValue === null ? "NEUTRAL" : bbPosValue <= 0.15 ? "COMPRAR" : bbPosValue >= 0.85 ? "VENDER" : "NEUTRAL";
  mt5Indicators.push({
    name: "Bollinger (20,2)",
    value: bbPosValue !== null ? `${Math.round(bbPosValue * 100)}% banda` : "N/D",
    verdict: bbVerdict,
    note: bbVerdict === "COMPRAR" ? "Cerca banda inferior" : bbVerdict === "VENDER" ? "Cerca banda superior" : "Dentro del canal"
  });
  const adx14 = adxPt.adx;
  const plusDI = adxPt.plusDI;
  const minusDI = adxPt.minusDI;
  const adxVerdict = adx14 === null || plusDI === null || minusDI === null ? "NEUTRAL" : adx14 >= 20 && plusDI > minusDI + 2 ? "COMPRAR" : adx14 >= 20 && minusDI > plusDI + 2 ? "VENDER" : "NEUTRAL";
  mt5Indicators.push({
    name: "ADX (14) / DI",
    value: adx14 !== null ? `${adx14.toFixed(1)} (+${plusDI?.toFixed(0) ?? 0}/-${minusDI?.toFixed(0) ?? 0})` : "N/D",
    verdict: adxVerdict,
    note: adx14 === null ? "Sin datos" : adx14 >= 25 ? `Tendencia fuerte (${adxVerdict === "COMPRAR" ? "alcista" : adxVerdict === "VENDER" ? "bajista" : "mixta"})` : adx14 >= 18 ? "Tendencia moderada" : "Rango lateral d\xE9bil"
  });
  const cciVerdict = cci20 === null ? "NEUTRAL" : cci20 <= -100 || strongBullEma && cci20 > 35 ? "COMPRAR" : cci20 >= 100 || strongBearEma && cci20 < -35 ? "VENDER" : "NEUTRAL";
  mt5Indicators.push({
    name: "CCI (20)",
    value: cci20 !== null ? cci20.toFixed(1) : "N/D",
    verdict: cciVerdict,
    note: cci20 === null ? "Sin datos" : cci20 <= -100 ? "Desviaci\xF3n baja (compra)" : cci20 >= 100 ? "Desviaci\xF3n alta (venta)" : "Rango medio"
  });
  const willVerdict = williamsR === null ? "NEUTRAL" : williamsR <= -80 ? "COMPRAR" : williamsR >= -20 ? "VENDER" : "NEUTRAL";
  mt5Indicators.push({
    name: "Williams %R (14)",
    value: williamsR !== null ? williamsR.toFixed(1) : "N/D",
    verdict: willVerdict,
    note: williamsR === null ? "Sin datos" : williamsR <= -80 ? "Sobreventa extrema" : williamsR >= -20 ? "Sobrecompra extrema" : "Zona media"
  });
  const mt5BuyVotes = mt5Indicators.filter((i) => i.verdict === "COMPRAR").length;
  const mt5SellVotes = mt5Indicators.filter((i) => i.verdict === "VENDER").length;
  const mt5NeutralVotes = mt5Indicators.filter((i) => i.verdict === "NEUTRAL").length;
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
    reasons
  };
}

// server/marketEngine.ts
var ASSET_SEEDS = [
  {
    symbol: "NVDA",
    name: "NVIDIA Corp.",
    category: "Acciones",
    exchange: "NASDAQ",
    basePrice: 146.8,
    volatility: 85e-4,
    decimals: 2,
    currency: "USD",
    drift: 5e-4
  },
  {
    symbol: "AAPL",
    name: "Apple Inc.",
    category: "Acciones",
    exchange: "NASDAQ",
    basePrice: 234.45,
    volatility: 52e-4,
    decimals: 2,
    currency: "USD",
    drift: 3e-4
  },
  {
    symbol: "MSFT",
    name: "Microsoft Corp.",
    category: "Acciones",
    exchange: "NASDAQ",
    basePrice: 429.2,
    volatility: 48e-4,
    decimals: 2,
    currency: "USD",
    drift: 3e-4
  },
  {
    symbol: "SPY",
    name: "SPDR S&P 500 ETF",
    category: "ETF",
    exchange: "NYSE Arca",
    basePrice: 598.4,
    volatility: 32e-4,
    decimals: 2,
    currency: "USD",
    drift: 25e-5
  },
  {
    symbol: "BTC-USD",
    name: "Bitcoin / USD",
    category: "Cripto",
    exchange: "Capital.com",
    basePrice: 94620,
    volatility: 0.0115,
    decimals: 2,
    currency: "USD",
    drift: 6e-4
  },
  {
    symbol: "ETH-USD",
    name: "Ethereum / USD",
    category: "Cripto",
    exchange: "Capital.com",
    basePrice: 3425.5,
    volatility: 0.013,
    decimals: 2,
    currency: "USD",
    drift: 45e-5
  },
  {
    symbol: "SOL-USD",
    name: "Solana / USD",
    category: "Cripto",
    exchange: "Capital.com",
    basePrice: 195.4,
    volatility: 0.016,
    decimals: 2,
    currency: "USD",
    drift: 5e-4
  },
  {
    symbol: "BNB-USD",
    name: "BNB / USD",
    category: "Cripto",
    exchange: "Capital.com",
    basePrice: 645.2,
    volatility: 0.012,
    decimals: 2,
    currency: "USD",
    drift: 4e-4
  },
  {
    symbol: "EUR/USD",
    name: "Euro / D\xF3lar EEUU",
    category: "Divisas",
    exchange: "FX Interbank",
    basePrice: 1.0842,
    volatility: 18e-4,
    decimals: 4,
    currency: "USD",
    drift: 5e-5
  },
  {
    symbol: "GBP/USD",
    name: "Libra / D\xF3lar EEUU",
    category: "Divisas",
    exchange: "FX Interbank",
    basePrice: 1.2684,
    volatility: 21e-4,
    decimals: 4,
    currency: "USD",
    drift: 4e-5
  },
  {
    symbol: "USD/JPY",
    name: "D\xF3lar EEUU / Yen",
    category: "Divisas",
    exchange: "FX Interbank",
    basePrice: 150.42,
    volatility: 22e-4,
    decimals: 3,
    currency: "JPY",
    drift: 5e-5
  },
  {
    symbol: "XAU/USD",
    name: "Oro Spot (Onza)",
    category: "Materias Primas",
    exchange: "COMEX / Spot",
    basePrice: 2684.3,
    volatility: 42e-4,
    decimals: 2,
    currency: "USD",
    drift: 3e-4
  }
];
var TIMEFRAME_MS = {
  "1m": 6e4,
  "5m": 5 * 6e4,
  "15m": 15 * 6e4,
  "1H": 60 * 6e4,
  "1D": 24 * 60 * 6e4
};
function seededRandom(seed) {
  let state = seed % 2147483647;
  if (state <= 0) state += 2147483646;
  return () => {
    state = state * 16807 % 2147483647;
    return (state - 1) / 2147483646;
  };
}
var MarketEngine = class {
  constructor() {
    this.assets = /* @__PURE__ */ new Map();
    this.candles = /* @__PURE__ */ new Map();
    this.newsFeed = [];
    this.lastExternalSync = 0;
    this.lastPublicFallbackAt = 0;
    this.lastPublicCandlesAt = 0;
    this.inFlightPublicFallback = null;
    this.initializeMarket();
  }
  initializeMarket() {
    const now = Date.now();
    ASSET_SEEDS.forEach((seed, idx) => {
      const rand = seededRandom(1e3 + idx * 77);
      const tfMap = /* @__PURE__ */ new Map();
      ["1m", "5m", "15m", "1H", "1D"].forEach((tf, tfIdx) => {
        const stepMs = TIMEFRAME_MS[tf];
        const count = 180;
        const list = [];
        const tfVolScale = tf === "1m" ? 0.35 : tf === "5m" ? 0.55 : tf === "15m" ? 0.75 : tf === "1H" ? 1 : 1.8;
        let price = seed.basePrice * (0.94 + rand() * 0.06);
        for (let i = count; i >= 1; i--) {
          const time = Math.floor((now - i * stepMs) / stepMs) * stepMs;
          const wave = Math.sin((count - i + tfIdx * 3) / 7) * seed.volatility * 0.65;
          const noise = (rand() - 0.48) * seed.volatility * tfVolScale * 2;
          const open = price;
          const close = Math.max(
            seed.basePrice * 0.5,
            Number((open * (1 + seed.drift + wave + noise)).toFixed(seed.decimals))
          );
          const wickUp = Math.abs((rand() * 0.8 + 0.15) * seed.volatility * tfVolScale * open);
          const wickDown = Math.abs((rand() * 0.8 + 0.15) * seed.volatility * tfVolScale * open);
          const high = Number((Math.max(open, close) + wickUp).toFixed(seed.decimals));
          const low = Number(Math.max(1e-4, Math.min(open, close) - wickDown).toFixed(seed.decimals));
          const volume = Math.round((15e3 + rand() * 85e3) * (seed.category === "Cripto" ? 0.4 : 12));
          list.push({ time, open, high, low, close, volume });
          price = close;
        }
        tfMap.set(tf, list);
      });
      const hourly = tfMap.get("1H");
      const last = hourly[hourly.length - 1];
      const open24h = hourly[Math.max(0, hourly.length - 24)].open;
      const slice24 = hourly.slice(-24);
      const high24h = Math.max(...slice24.map((c) => c.high));
      const low24h = Math.min(...slice24.map((c) => c.low));
      const volume24h = slice24.reduce((acc, c) => acc + c.volume, 0);
      const changePct = Number(((last.close - open24h) / open24h * 100).toFixed(2));
      this.candles.set(seed.symbol, tfMap);
      this.assets.set(seed.symbol, {
        symbol: seed.symbol,
        name: seed.name,
        category: seed.category,
        exchange: seed.exchange,
        dataSource: "Simulador",
        price: last.close,
        open24h,
        high24h,
        low24h,
        volume24h,
        changePct,
        decimals: seed.decimals,
        currency: seed.currency
      });
    });
    this.newsFeed = this.buildBaselineNews(now);
  }
  buildBaselineNews(now) {
    return [
      {
        id: "news-1",
        title: "Demanda institucional de infraestructura de c\xF3mputo impulsa volumen r\xE9cord en semiconductores",
        summary: "Los flujos de \xF3rdenes en NVDA y MSFT muestran acumulaci\xF3n neta por encima de la media m\xF3vil exponencial de 20 sesiones tras nuevos contratos de centros de datos.",
        source: "Reuters Mercados",
        publishedAt: now - 18 * 6e4,
        category: "Acciones",
        symbols: ["NVDA", "MSFT", "SPY"],
        sentiment: "Positivo",
        impact: "Alto"
      },
      {
        id: "news-2",
        title: "Bitcoin consolida liquidez sobre soporte clave mientras crecen entradas netas en ETF spot",
        summary: "Los contratos de BTC-USD y ETH-USD en Capital.com reflejan compresi\xF3n de volatilidad intrad\xEDa ante la expectativa de datos macroecon\xF3micos.",
        source: "Bloomberg L\xEDnea",
        publishedAt: now - 47 * 6e4,
        category: "Cripto",
        symbols: ["BTC-USD", "ETH-USD"],
        sentiment: "Positivo",
        impact: "Alto"
      },
      {
        id: "news-3",
        title: "Minutas monetarias moderan rendimientos de bonos del Tesoro y fortalecen al Oro Spot",
        summary: "La estabilidad en las tasas reales impulsa cobertura en XAU/USD y reduce la presi\xF3n bajista de corto plazo en el cruce EUR/USD.",
        source: "Financial Times",
        publishedAt: now - 2 * 36e5,
        category: "Macro",
        symbols: ["XAU/USD", "EUR/USD", "SPY"],
        sentiment: "Neutral",
        impact: "Alto"
      },
      {
        id: "news-4",
        title: "Apple acelera adopci\xF3n de servicios recurrentes y ampl\xEDa margen operativo trimestral",
        summary: "Analistas destacan la resiliencia de ingresos por servicios de AAPL frente a ciclos de hardware, manteniendo flujo de caja libre s\xF3lido.",
        source: "WSJ Markets",
        publishedAt: now - 4 * 36e5,
        category: "Acciones",
        symbols: ["AAPL", "SPY"],
        sentiment: "Positivo",
        impact: "Medio"
      },
      {
        id: "news-5",
        title: "Actualizaci\xF3n de escalabilidad en red Ethereum reduce comisiones promedio de liquidaci\xF3n",
        summary: "Mayor actividad en contratos inteligentes eleva el volumen transaccional de ETH-USD con menor congesti\xF3n en capa base.",
        source: "CoinDesk",
        publishedAt: now - 6 * 36e5,
        category: "Cripto",
        symbols: ["ETH-USD"],
        sentiment: "Positivo",
        impact: "Medio"
      },
      {
        id: "news-6",
        title: "Volatilidad cambiaria en Europa ante publicaci\xF3n de PMI manufacturero mixto",
        summary: "El par EUR/USD opera dentro de un rango estrecho mientras operadores ajustan coberturas previas al cierre semanal.",
        source: "EFE Econom\xEDa",
        publishedAt: now - 9 * 36e5,
        category: "Macro",
        symbols: ["EUR/USD"],
        sentiment: "Negativo",
        impact: "Medio"
      }
    ];
  }
  parseYahooCandlesFromResponse(data, decimals) {
    const res = data?.chart?.result?.[0];
    const ts = res?.timestamp;
    const q = res?.indicators?.quote?.[0];
    if (!Array.isArray(ts) || !q || !Array.isArray(q.close)) return [];
    const out = [];
    for (let i = 0; i < ts.length; i++) {
      const close = q.close[i];
      const open = q.open?.[i] ?? close;
      const high = q.high?.[i] ?? close;
      const low = q.low?.[i] ?? close;
      if (typeof ts[i] === "number" && typeof open === "number" && typeof high === "number" && typeof low === "number" && typeof close === "number" && Number.isFinite(close) && close > 0) {
        out.push({
          time: ts[i] * 1e3,
          open: Number(open.toFixed(decimals)),
          high: Number(Math.max(open, close, high).toFixed(decimals)),
          low: Number(Math.max(1e-4, Math.min(open, close, low)).toFixed(decimals)),
          close: Number(close.toFixed(decimals)),
          volume: typeof q.volume?.[i] === "number" && Number.isFinite(q.volume[i]) ? Math.round(q.volume[i]) : 0
        });
      }
    }
    return out;
  }
  async syncLivePublicFallbackQuotes(skipSymbols = /* @__PURE__ */ new Set()) {
    if (this.inFlightPublicFallback) {
      return this.inFlightPublicFallback;
    }
    if (Date.now() - this.lastPublicFallbackAt < 6e3) {
      return false;
    }
    const runner = (async () => {
      const now = Date.now();
      this.lastPublicFallbackAt = now;
      const shouldRefreshCandles = now - this.lastPublicCandlesAt >= 28e3;
      if (shouldRefreshCandles) {
        this.lastPublicCandlesAt = now;
      }
      const quotes = [];
      const fetchWithTimeout = async (url, ms = 3200) => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), ms);
        try {
          const res = await fetch(url, {
            signal: controller.signal,
            headers: { "User-Agent": "Mozilla/5.0" }
          });
          if (!res.ok) return null;
          return await res.json();
        } catch {
          return null;
        } finally {
          clearTimeout(timer);
        }
      };
      const cryptoSymbols = ["BTC-USD", "ETH-USD", "SOL-USD"].filter((s) => !skipSymbols.has(s));
      const cryptoResults = await Promise.allSettled(
        cryptoSymbols.map(async (sym) => {
          const data = await fetchWithTimeout(
            `https://api.coinbase.com/v2/prices/${encodeURIComponent(sym)}/spot`
          );
          const price = Number(data?.data?.amount);
          if (shouldRefreshCandles) {
            const assetMeta = this.assets.get(sym);
            const decimals = assetMeta?.decimals ?? 2;
            const candleJobs = [
              ["5m", 300],
              ["15m", 900],
              ["1H", 3600]
            ];
            await Promise.allSettled(
              candleJobs.map(async ([tfKey, gran]) => {
                const rawArr = await fetchWithTimeout(
                  `https://api.exchange.coinbase.com/products/${encodeURIComponent(sym)}/candles?granularity=${gran}`,
                  3500
                );
                if (!Array.isArray(rawArr) || rawArr.length < 20) return;
                const parsed = rawArr.filter((row) => Array.isArray(row) && row.length >= 6).map((row) => ({
                  time: Number(row[0]) * 1e3,
                  low: Number(Number(row[1]).toFixed(decimals)),
                  high: Number(Number(row[2]).toFixed(decimals)),
                  open: Number(Number(row[3]).toFixed(decimals)),
                  close: Number(Number(row[4]).toFixed(decimals)),
                  volume: Math.round(Number(row[5]) || 0)
                })).sort((a, b) => a.time - b.time).slice(-140);
                if (parsed.length >= 20) {
                  this.setExternalCandles(
                    sym,
                    tfKey,
                    parsed,
                    assetMeta?.dataSource.startsWith("Capital.com") ? assetMeta.dataSource : "Mercado en Vivo"
                  );
                }
              })
            );
          }
          if (Number.isFinite(price) && price > 0) {
            return { symbol: sym, price };
          }
          return null;
        })
      );
      for (const r of cryptoResults) {
        if (r.status === "fulfilled" && r.value) quotes.push(r.value);
      }
      const yahooPairs = [
        ["EUR/USD", "EURUSD=X"],
        ["GBP/USD", "GBPUSD=X"],
        ["USD/JPY", "USDJPY=X"],
        ["XAU/USD", "GC=F"],
        ["BNB-USD", "BNB-USD"],
        ["NVDA", "NVDA"],
        ["AAPL", "AAPL"],
        ["MSFT", "MSFT"],
        ["SPY", "SPY"]
      ];
      const yahooQuotesToFetch = yahooPairs.filter(
        ([sym]) => !skipSymbols.has(sym) || shouldRefreshCandles
      );
      const yahooResults = await Promise.allSettled(
        yahooQuotesToFetch.map(async ([sym, ticker]) => {
          const assetMeta = this.assets.get(sym);
          const decimals = assetMeta?.decimals ?? 2;
          const data = await fetchWithTimeout(
            `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?interval=5m&range=1d`
          );
          if (shouldRefreshCandles && data) {
            const candles5m = this.parseYahooCandlesFromResponse(data, decimals);
            if (candles5m.length >= 25) {
              const targetSource = assetMeta?.dataSource.startsWith("Capital.com") ? assetMeta.dataSource : "Mercado en Vivo";
              this.setExternalCandles(sym, "5m", candles5m.slice(-140), targetSource);
            }
            const [res15m, res1h] = await Promise.allSettled([
              fetchWithTimeout(
                `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?interval=15m&range=5d`,
                3500
              ),
              fetchWithTimeout(
                `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?interval=1h&range=1mo`,
                3500
              )
            ]);
            const sourceLabel = assetMeta?.dataSource.startsWith("Capital.com") ? assetMeta.dataSource : "Mercado en Vivo";
            if (res15m.status === "fulfilled" && res15m.value) {
              const c15 = this.parseYahooCandlesFromResponse(
                res15m.value,
                decimals
              );
              if (c15.length >= 25) {
                this.setExternalCandles(sym, "15m", c15.slice(-140), sourceLabel);
              }
            }
            if (res1h.status === "fulfilled" && res1h.value) {
              const c1h = this.parseYahooCandlesFromResponse(
                res1h.value,
                decimals
              );
              if (c1h.length >= 25) {
                this.setExternalCandles(sym, "1H", c1h.slice(-140), sourceLabel);
              }
            }
          }
          if (skipSymbols.has(sym)) return null;
          const meta = data?.chart?.result?.[0]?.meta;
          const price = Number(meta?.regularMarketPrice);
          const prev = Number(meta?.chartPreviousClose);
          if (!Number.isFinite(price) || price <= 0) return null;
          const changePct = Number.isFinite(prev) && prev > 0 ? (price - prev) / prev * 100 : void 0;
          return {
            symbol: sym,
            price,
            high: Number.isFinite(Number(meta?.regularMarketDayHigh)) ? Number(meta?.regularMarketDayHigh) : void 0,
            low: Number.isFinite(Number(meta?.regularMarketDayLow)) ? Number(meta?.regularMarketDayLow) : void 0,
            changePct
          };
        })
      );
      for (const r of yahooResults) {
        if (r.status === "fulfilled" && r.value) quotes.push(r.value);
      }
      if (quotes.length === 0) return shouldRefreshCandles;
      return this.applyExternalMarketQuotes(quotes, "Mercado en Vivo") || shouldRefreshCandles;
    })().finally(() => {
      this.inFlightPublicFallback = null;
    });
    this.inFlightPublicFallback = runner;
    return runner;
  }
  setExternalCandles(symbol, timeframe, candles, dataSource) {
    if (candles.length === 0) return;
    let tfMap = this.candles.get(symbol);
    if (!tfMap) {
      tfMap = /* @__PURE__ */ new Map();
      this.candles.set(symbol, tfMap);
    }
    const asset = this.assets.get(symbol);
    const decimals = asset?.decimals ?? 2;
    const last = candles[candles.length - 1];
    tfMap.forEach((existingList, tfKey) => {
      if (tfKey === timeframe || existingList.length === 0) return;
      const existingLast = existingList[existingList.length - 1];
      if (existingLast && existingLast.close > 0) {
        const diffRatio = Math.abs(existingLast.close - last.close) / last.close;
        if (diffRatio > 0.08) {
          const factor = last.close / existingLast.close;
          for (const c of existingList) {
            c.open = Number((c.open * factor).toFixed(decimals));
            c.high = Number((c.high * factor).toFixed(decimals));
            c.low = Number((c.low * factor).toFixed(decimals));
            c.close = Number((c.close * factor).toFixed(decimals));
          }
        }
      }
    });
    tfMap.set(timeframe, candles);
    if (asset) {
      asset.price = Number(last.close.toFixed(asset.decimals));
      asset.dataSource = dataSource;
      const lookback = candles.slice(-24);
      const openRef = lookback[0]?.open || last.open;
      asset.open24h = Number(openRef.toFixed(asset.decimals));
      asset.high24h = Number(Math.max(...lookback.map((c) => c.high)).toFixed(asset.decimals));
      asset.low24h = Number(Math.min(...lookback.map((c) => c.low)).toFixed(asset.decimals));
      if (openRef > 0) {
        asset.changePct = Number(((last.close - openRef) / openRef * 100).toFixed(2));
      }
    }
  }
  applyExternalMarketQuotes(quotes, dataSource) {
    let updatedAny = false;
    for (const q of quotes) {
      if (!Number.isFinite(q.price) || q.price <= 0) continue;
      const asset = this.assets.get(q.symbol);
      if (!asset) continue;
      const prevSource = asset.dataSource;
      const nextPrice = Number(q.price.toFixed(asset.decimals));
      asset.price = nextPrice;
      if (q.bid && q.bid > 0) asset.bid = Number(q.bid.toFixed(asset.decimals));
      if (q.offer && q.offer > 0) asset.offer = Number(q.offer.toFixed(asset.decimals));
      asset.dataSource = dataSource;
      if (q.high && q.high > 0) asset.high24h = Number(q.high.toFixed(asset.decimals));
      if (q.low && q.low > 0) asset.low24h = Number(q.low.toFixed(asset.decimals));
      if (typeof q.changePct === "number" && Number.isFinite(q.changePct)) {
        asset.changePct = Number(q.changePct.toFixed(2));
        asset.open24h = Number((nextPrice / (1 + asset.changePct / 100)).toFixed(asset.decimals));
      }
      const tfMap = this.candles.get(q.symbol);
      tfMap?.forEach((list) => {
        const tail = list[list.length - 1];
        if (!tail) return;
        const diffRatio = tail.close > 0 ? Math.abs(tail.close - nextPrice) / nextPrice : 0;
        if ((prevSource === "Simulador" || diffRatio > 0.015) && tail.close > 0) {
          const factor = nextPrice / tail.close;
          for (const c of list) {
            c.open = Number((c.open * factor).toFixed(asset.decimals));
            c.high = Number((c.high * factor).toFixed(asset.decimals));
            c.low = Number((c.low * factor).toFixed(asset.decimals));
            c.close = Number((c.close * factor).toFixed(asset.decimals));
          }
        } else {
          tail.close = nextPrice;
          tail.high = Math.max(tail.high, nextPrice);
          tail.low = Math.min(tail.low, nextPrice);
        }
      });
      updatedAny = true;
    }
    return updatedAny;
  }
  tick() {
    const now = Date.now();
    const updated = [];
    for (const seed of ASSET_SEEDS) {
      const asset = this.assets.get(seed.symbol);
      const tfMap = this.candles.get(seed.symbol);
      if (!asset || !tfMap) continue;
      if (asset.dataSource !== "Simulador") {
        updated.push({ ...asset });
        continue;
      }
      const randomShock = (Math.random() - 0.495) * seed.volatility * 0.35;
      const nextPrice = Number(
        Math.max(1e-4, asset.price * (1 + randomShock)).toFixed(seed.decimals)
      );
      asset.price = nextPrice;
      asset.high24h = Math.max(asset.high24h, nextPrice);
      asset.low24h = Math.min(asset.low24h, nextPrice);
      asset.changePct = Number(((nextPrice - asset.open24h) / asset.open24h * 100).toFixed(2));
      asset.volume24h += Math.round(Math.random() * 250);
      ["1m", "5m", "15m", "1H", "1D"].forEach((tf) => {
        const list = tfMap.get(tf);
        if (!list || list.length === 0) return;
        const stepMs = TIMEFRAME_MS[tf];
        const bucket = Math.floor(now / stepMs) * stepMs;
        const last = list[list.length - 1];
        if (last.time === bucket) {
          last.close = nextPrice;
          last.high = Math.max(last.high, nextPrice);
          last.low = Math.min(last.low, nextPrice);
          last.volume += Math.round(Math.random() * 120);
        } else {
          list.push({
            time: bucket,
            open: last.close,
            high: Math.max(last.close, nextPrice),
            low: Math.min(last.close, nextPrice),
            close: nextPrice,
            volume: Math.round(1200 + Math.random() * 4e3)
          });
          if (list.length > 260) {
            list.shift();
          }
        }
      });
      updated.push({ ...asset });
    }
    return updated;
  }
  getAssets() {
    return Array.from(this.assets.values()).map((a) => ({ ...a }));
  }
  getAsset(symbol) {
    const found = this.assets.get(symbol);
    return found ? { ...found } : void 0;
  }
  getCandles(symbol, timeframe = "1H", limit = 160) {
    const tfMap = this.candles.get(symbol);
    const list = tfMap?.get(timeframe) ?? [];
    return list.slice(-limit).map((c) => ({ ...c }));
  }
  getNews(symbolFilter) {
    if (!symbolFilter || symbolFilter === "ALL") {
      return this.newsFeed;
    }
    return this.newsFeed.filter(
      (n) => n.symbols.includes(symbolFilter) || n.category === symbolFilter
    );
  }
  getSignals(timeframe = "1H") {
    const now = Date.now();
    const signals = [];
    for (const asset of this.assets.values()) {
      const candles = this.getCandles(asset.symbol, timeframe, 120);
      const snap = computeTechnicalSnapshot(candles);
      signals.push({
        symbol: asset.symbol,
        name: asset.name,
        category: asset.category,
        exchange: asset.exchange,
        dataSource: asset.dataSource,
        price: asset.price,
        changePct: asset.changePct,
        decimals: asset.decimals,
        action: snap.action,
        confidence: snap.confidence,
        trend: snap.trend,
        rsi14: snap.rsi14,
        suggestedEntry: snap.suggestedEntry,
        suggestedStopLoss: snap.suggestedStopLoss,
        suggestedTakeProfit: snap.suggestedTakeProfit,
        riskRewardRatio: snap.riskRewardRatio,
        reasons: snap.reasons,
        updatedAt: now
      });
    }
    const actionRank = {
      COMPRAR: 2,
      VENDER: 1,
      MANTENER: 0
    };
    return signals.sort((a, b) => {
      const rankDiff = actionRank[b.action] - actionRank[a.action];
      if (rankDiff !== 0) return rankDiff;
      return b.confidence - a.confidence;
    });
  }
};

// server/store.ts
import fs2 from "node:fs";
import os2 from "node:os";
import path2 from "node:path";
import crypto2 from "node:crypto";

// src/lib/riskEngine.ts
var DEFAULT_TRADING_RULES = {
  scheduleEnabled: true,
  startTime: "06:00",
  endTime: "10:00",
  timezone: "America/Santiago",
  fixedDollarRuleEnabled: true,
  fixedDollarTakeProfitUsd: 1,
  fixedDollarStopLossUsd: 1,
  maxLossStopEnabled: true,
  maxLossStopUsd: 2,
  secondStopLossEnabled: true,
  tpActivationPct: 50,
  tpTrailingDropPct: 10,
  autoTradeEnabled: false,
  autoTradeMinConfidence: 80,
  autoTradeAmountUsd: 100,
  autoTradeMaxPositions: 3,
  autoTradeSideMode: "BOTH",
  autoTradeScope: "FAVORITES",
  autoTradeTargetExchangeId: "AUTO",
  autoTradeCloseOnOppositeSignal: true,
  autoTradeSignalSource: "HYBRID",
  quantFilterEnabled: false
};
var DEFAULT_FAVORITE_SYMBOLS = ["EUR/USD", "GBP/USD", "USD/JPY", "XAU/USD"];
function sanitizeTradingRules(partial) {
  const base = DEFAULT_TRADING_RULES;
  if (!partial) return { ...base };
  const validTime = (val, fallback) => {
    if (typeof val !== "string") return fallback;
    const match = val.trim().match(/^(\d{1,2}):(\d{2})$/);
    if (!match) return fallback;
    const h = Number(match[1]);
    const m = Number(match[2]);
    if (h < 0 || h > 23 || m < 0 || m > 59) return fallback;
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  };
  let timezone = base.timezone;
  if (typeof partial.timezone === "string" && partial.timezone.trim()) {
    try {
      new Intl.DateTimeFormat("en-GB", { timeZone: partial.timezone.trim() }).format(/* @__PURE__ */ new Date());
      timezone = partial.timezone.trim();
    } catch {
      timezone = base.timezone;
    }
  }
  const fixedTp = Number(partial.fixedDollarTakeProfitUsd);
  const fixedSl = Number(partial.fixedDollarStopLossUsd);
  const maxLossAmt = Number(partial.maxLossStopUsd);
  const tpAct = Number(partial.tpActivationPct);
  const tpDrop = Number(partial.tpTrailingDropPct);
  const autoMinConf = Number(partial.autoTradeMinConfidence);
  const autoAmt = Number(partial.autoTradeAmountUsd);
  const autoMaxPos = Number(partial.autoTradeMaxPositions);
  const sideMode = partial.autoTradeSideMode === "BUY_ONLY" || partial.autoTradeSideMode === "SELL_ONLY" || partial.autoTradeSideMode === "BOTH" ? partial.autoTradeSideMode : base.autoTradeSideMode;
  const scope = partial.autoTradeScope === "ALL" || partial.autoTradeScope === "FAVORITES" ? partial.autoTradeScope : base.autoTradeScope;
  const signalSource = partial.autoTradeSignalSource === "HYBRID" || partial.autoTradeSignalSource === "TECHNICAL" || partial.autoTradeSignalSource === "AI_NEWS" ? partial.autoTradeSignalSource : base.autoTradeSignalSource;
  const rawTarget = typeof partial.autoTradeTargetExchangeId === "string" && partial.autoTradeTargetExchangeId.trim() ? partial.autoTradeTargetExchangeId.trim().slice(0, 64) : base.autoTradeTargetExchangeId;
  const targetExchangeId = rawTarget === "SIMULATOR" ? "AUTO" : rawTarget;
  return {
    scheduleEnabled: typeof partial.scheduleEnabled === "boolean" ? partial.scheduleEnabled : base.scheduleEnabled,
    startTime: validTime(partial.startTime, base.startTime),
    endTime: validTime(partial.endTime, base.endTime),
    timezone,
    fixedDollarRuleEnabled: typeof partial.fixedDollarRuleEnabled === "boolean" ? partial.fixedDollarRuleEnabled : base.fixedDollarRuleEnabled,
    fixedDollarTakeProfitUsd: Number.isFinite(fixedTp) && fixedTp >= 0.1 && fixedTp <= 1e5 ? Number(fixedTp.toFixed(2)) : base.fixedDollarTakeProfitUsd,
    fixedDollarStopLossUsd: Number.isFinite(fixedSl) && fixedSl >= 0.1 && fixedSl <= 1e5 ? Number(fixedSl.toFixed(2)) : base.fixedDollarStopLossUsd,
    maxLossStopEnabled: typeof partial.maxLossStopEnabled === "boolean" ? partial.maxLossStopEnabled : base.maxLossStopEnabled,
    maxLossStopUsd: Number.isFinite(maxLossAmt) && maxLossAmt >= 0.1 && maxLossAmt <= 1e5 ? Number(maxLossAmt.toFixed(2)) : base.maxLossStopUsd,
    secondStopLossEnabled: typeof partial.secondStopLossEnabled === "boolean" ? partial.secondStopLossEnabled : base.secondStopLossEnabled,
    tpActivationPct: Number.isFinite(tpAct) && tpAct >= 10 && tpAct <= 95 ? Number(tpAct.toFixed(1)) : base.tpActivationPct,
    tpTrailingDropPct: Number.isFinite(tpDrop) && tpDrop >= 1 && tpDrop <= 80 ? Number(tpDrop.toFixed(1)) : base.tpTrailingDropPct,
    autoTradeEnabled: typeof partial.autoTradeEnabled === "boolean" ? partial.autoTradeEnabled : base.autoTradeEnabled,
    autoTradeMinConfidence: Number.isFinite(autoMinConf) && autoMinConf >= 50 && autoMinConf <= 99 ? Math.round(autoMinConf) : base.autoTradeMinConfidence,
    autoTradeAmountUsd: Number.isFinite(autoAmt) && autoAmt >= 1 && autoAmt <= 1e5 ? Number(autoAmt.toFixed(2)) : base.autoTradeAmountUsd,
    autoTradeMaxPositions: Number.isFinite(autoMaxPos) && autoMaxPos >= 1 && autoMaxPos <= 10 ? Math.round(autoMaxPos) : base.autoTradeMaxPositions,
    autoTradeSideMode: sideMode,
    autoTradeScope: scope,
    autoTradeTargetExchangeId: targetExchangeId,
    autoTradeCloseOnOppositeSignal: typeof partial.autoTradeCloseOnOppositeSignal === "boolean" ? partial.autoTradeCloseOnOppositeSignal : base.autoTradeCloseOnOppositeSignal,
    autoTradeSignalSource: signalSource,
    quantFilterEnabled: typeof partial.quantFilterEnabled === "boolean" ? partial.quantFilterEnabled : base.quantFilterEnabled
  };
}
function parseMinutes(hhmm) {
  const [hStr, mStr] = hhmm.split(":");
  return Number(hStr) * 60 + Number(mStr);
}
function evaluateTradingSchedule(rules, nowMs = Date.now()) {
  const date = new Date(nowMs);
  let hour = date.getHours();
  let minute = date.getMinutes();
  let second = date.getSeconds();
  let tzUsed = rules.timezone;
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: rules.timezone,
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false
    }).formatToParts(date);
    const getPart = (type) => Number(parts.find((p) => p.type === type)?.value ?? 0);
    hour = getPart("hour") % 24;
    minute = getPart("minute");
    second = getPart("second");
  } catch {
    tzUsed = "Local";
  }
  const nowMinutes = hour * 60 + minute;
  const startMin = parseMinutes(rules.startTime);
  const endMin = parseMinutes(rules.endTime);
  let isWithinWindow = false;
  if (startMin === endMin) {
    isWithinWindow = true;
  } else if (startMin < endMin) {
    isWithinWindow = nowMinutes >= startMin && nowMinutes < endMin;
  } else {
    isWithinWindow = nowMinutes >= startMin || nowMinutes < endMin;
  }
  const currentTimeLabel = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:${String(second).padStart(2, "0")}`;
  return {
    scheduleEnabled: rules.scheduleEnabled,
    isWithinWindow,
    canOpenNewTrades: !rules.scheduleEnabled || isWithinWindow,
    currentTimeLabel,
    windowLabel: `${rules.startTime} - ${rules.endTime}`,
    timezone: tzUsed
  };
}
function evaluatePositionRiskGuard(pos, rules) {
  const decimals = pos.decimals ?? 2;
  const tpTargetUsdFallback = pos.fallbackTpTargetUsd ?? 20;
  let hasPriceTp = false;
  let tpDistance = 0;
  let currentMove = 0;
  let priceProgressPct = 0;
  if (pos.takeProfit && pos.takeProfit > 0 && pos.entryPrice > 0) {
    if (pos.side === "BUY" && pos.takeProfit > pos.entryPrice) {
      hasPriceTp = true;
      tpDistance = pos.takeProfit - pos.entryPrice;
      currentMove = pos.currentPrice - pos.entryPrice;
    } else if (pos.side === "SELL" && pos.takeProfit < pos.entryPrice) {
      hasPriceTp = true;
      tpDistance = pos.entryPrice - pos.takeProfit;
      currentMove = pos.entryPrice - pos.currentPrice;
    }
  }
  if (hasPriceTp && tpDistance > 0) {
    priceProgressPct = currentMove / tpDistance * 100;
  }
  const dollarProgressPct = rules.fixedDollarRuleEnabled && rules.fixedDollarTakeProfitUsd > 0 ? pos.uplUsd / rules.fixedDollarTakeProfitUsd * 100 : 0;
  const progressPct = rules.fixedDollarRuleEnabled ? Math.max(priceProgressPct, dollarProgressPct) : hasPriceTp && tpDistance > 0 ? priceProgressPct : tpTargetUsdFallback > 0 ? pos.uplUsd / tpTargetUsdFallback * 100 : 0;
  const nextPeakUsd = Math.max(pos.prevPeakUsd ?? 0, pos.uplUsd, 0);
  const nextPeakProgressPct = Math.max(pos.prevPeakProgressPct ?? 0, progressPct, 0);
  const dropFactor = 1 - rules.tpTrailingDropPct / 100;
  const secondSlArmed = rules.secondStopLossEnabled && nextPeakProgressPct >= rules.tpActivationPct;
  const secondSlFloorUsd = secondSlArmed && nextPeakUsd > 0 ? Number((nextPeakUsd * dropFactor).toFixed(2)) : null;
  let secondSlPrice = null;
  if (secondSlArmed && hasPriceTp && tpDistance > 0) {
    const lockedPct = nextPeakProgressPct * dropFactor;
    const rawPrice = pos.side === "BUY" ? pos.entryPrice + tpDistance * (lockedPct / 100) : pos.entryPrice - tpDistance * (lockedPct / 100);
    secondSlPrice = Number(rawPrice.toFixed(decimals));
  }
  if (rules.fixedDollarRuleEnabled) {
    if (pos.uplUsd >= rules.fixedDollarTakeProfitUsd) {
      return {
        shouldClose: true,
        triggerType: "FIXED_DOLLAR_TP",
        reason: `Take-Profit programado ($${rules.fixedDollarTakeProfitUsd.toFixed(2)} USD) alcanzado en ${pos.symbol}: +$${pos.uplUsd.toFixed(2)} USD.`,
        nextPeakUsd,
        nextPeakProgressPct,
        progressPct,
        secondSlArmed,
        secondSlFloorUsd,
        secondSlPrice
      };
    }
    if (pos.uplUsd <= -Math.abs(rules.fixedDollarStopLossUsd)) {
      return {
        shouldClose: true,
        triggerType: "FIXED_DOLLAR_SL",
        reason: `Stop-Loss programado (-$${Math.abs(rules.fixedDollarStopLossUsd).toFixed(2)} USD) ejecutado en ${pos.symbol}: $${pos.uplUsd.toFixed(2)} USD.`,
        nextPeakUsd,
        nextPeakProgressPct,
        progressPct,
        secondSlArmed,
        secondSlFloorUsd,
        secondSlPrice
      };
    }
  }
  const maxLossUsd = Math.abs(rules.maxLossStopUsd ?? 2);
  if (rules.maxLossStopEnabled !== false && maxLossUsd > 0 && pos.uplUsd <= -maxLossUsd) {
    return {
      shouldClose: true,
      triggerType: "MAX_DOLLAR_SL",
      reason: `Stop-Loss m\xE1ximo (-$${maxLossUsd.toFixed(2)} USD) ejecutado en ${pos.symbol}: $${pos.uplUsd.toFixed(2)} USD (protegido sin esperar ca\xEDda mayor).`,
      nextPeakUsd,
      nextPeakProgressPct,
      progressPct,
      secondSlArmed,
      secondSlFloorUsd,
      secondSlPrice
    };
  }
  if (pos.stopLoss && pos.stopLoss > 0) {
    const hitSl = pos.side === "BUY" ? pos.currentPrice <= pos.stopLoss : pos.currentPrice >= pos.stopLoss;
    if (hitSl) {
      return {
        shouldClose: true,
        triggerType: "PRIMARY_SL",
        reason: `Stop-Loss 1 ejecutado en ${pos.symbol} a $${pos.currentPrice.toFixed(decimals)}.`,
        nextPeakUsd,
        nextPeakProgressPct,
        progressPct,
        secondSlArmed,
        secondSlFloorUsd,
        secondSlPrice
      };
    }
  }
  if (hasPriceTp && priceProgressPct >= 100) {
    return {
      shouldClose: true,
      triggerType: "PRIMARY_TP",
      reason: `Take-Profit completo alcanzado en ${pos.symbol}: +$${pos.uplUsd.toFixed(2)} USD.`,
      nextPeakUsd,
      nextPeakProgressPct,
      progressPct,
      secondSlArmed,
      secondSlFloorUsd,
      secondSlPrice
    };
  }
  if (secondSlArmed) {
    const lockedProgressPct = nextPeakProgressPct * dropFactor;
    const hitByUsd = secondSlFloorUsd !== null && nextPeakUsd > 0 && pos.uplUsd <= secondSlFloorUsd;
    const hitByPrice = hasPriceTp && !rules.fixedDollarRuleEnabled && priceProgressPct <= lockedProgressPct;
    const hitBackBelowHalfway = nextPeakProgressPct >= rules.tpActivationPct && progressPct < rules.tpActivationPct && pos.uplUsd < nextPeakUsd;
    const hitZeroGuard = nextPeakUsd > 0 && pos.uplUsd <= Math.max(0.05, nextPeakUsd * 0.25);
    if (hitByUsd || hitByPrice || hitBackBelowHalfway || hitZeroGuard) {
      return {
        shouldClose: true,
        triggerType: "SECOND_SL_TP",
        reason: hitBackBelowHalfway ? `Trailing Stop ${rules.tpActivationPct}% ejecutado en ${pos.symbol}: alcanz\xF3 ${nextPeakProgressPct.toFixed(0)}% (+$${nextPeakUsd.toFixed(2)}) y comenz\xF3 a retroceder bajo ${rules.tpActivationPct}% \u2014 cerr\xF3 en +$${pos.uplUsd.toFixed(2)} USD.` : `Trailing Stop ${rules.tpActivationPct}% ejecutado en ${pos.symbol}: asegur\xF3 +$${pos.uplUsd.toFixed(2)} USD tras alcanzar ${nextPeakProgressPct.toFixed(0)}% (+$${nextPeakUsd.toFixed(2)}) y retroceder ${rules.tpTrailingDropPct}%.`,
        nextPeakUsd,
        nextPeakProgressPct,
        progressPct,
        secondSlArmed,
        secondSlFloorUsd,
        secondSlPrice
      };
    }
  }
  return {
    shouldClose: false,
    triggerType: null,
    reason: null,
    nextPeakUsd,
    nextPeakProgressPct,
    progressPct,
    secondSlArmed,
    secondSlFloorUsd,
    secondSlPrice
  };
}

// server/security.ts
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
function resolveWritableDataDir() {
  if (process.env.VERCEL) {
    return path.join(os.tmpdir(), "vertice-bursatil-data");
  }
  return path.resolve(process.cwd(), ".data");
}
function deriveDeterministicServerlessSecret(purpose) {
  const materials = [
    process.env.APP_LOGIN_PASSWORD?.trim(),
    process.env.APP_LOGIN_EMAIL?.trim(),
    process.env.CAPITAL_API_PASSWORD?.trim(),
    process.env.CAPITAL_API_KEY?.trim(),
    process.env.GEMINI_API_KEY?.trim(),
    process.env.VERCEL_PROJECT_ID?.trim()
  ].filter((v) => Boolean(v));
  if (materials.length === 0) return null;
  return crypto.createHmac("sha256", materials.join("|")).update(`vertice-bursatil:${purpose}:v1`).digest("hex");
}
function loadOrCreateMasterSecret(envVarName, filename) {
  const fromEnv = process.env[envVarName]?.trim();
  if (fromEnv) return fromEnv;
  if (process.env.VERCEL) {
    const derived = deriveDeterministicServerlessSecret(envVarName);
    if (derived) return derived;
  }
  try {
    const dir = resolveWritableDataDir();
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const filePath = path.join(dir, filename);
    if (fs.existsSync(filePath)) {
      const existing = fs.readFileSync(filePath, "utf8").trim();
      if (existing.length >= 32) return existing;
    }
    const generated = crypto.randomBytes(32).toString("hex");
    fs.writeFileSync(filePath, generated, { encoding: "utf8", mode: 384 });
    return generated;
  } catch {
    return deriveDeterministicServerlessSecret(envVarName) || crypto.randomBytes(32).toString("hex");
  }
}
var SESSION_SECRET = loadOrCreateMasterSecret("SESSION_SECRET", ".session-master.key");
var VAULT_KEY_SOURCE = loadOrCreateMasterSecret("VAULT_ENCRYPTION_KEY", ".vault-master.key");
var VAULT_KEY = crypto.createHash("sha256").update(VAULT_KEY_SOURCE).digest();
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}
function verifyPassword(password, stored) {
  const parts = stored.split(":");
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, "hex");
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}
function timingSafeEqualStrings(a, b) {
  const hashA = crypto.createHash("sha256").update(a, "utf8").digest();
  const hashB = crypto.createHash("sha256").update(b, "utf8").digest();
  return crypto.timingSafeEqual(hashA, hashB);
}
function encryptSecret(plaintext) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", VAULT_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`;
}
function decryptSecret(payload) {
  try {
    const [ivHex, tagHex, dataHex] = payload.split(":");
    if (!ivHex || !tagHex || !dataHex) return null;
    const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      VAULT_KEY,
      Buffer.from(ivHex, "hex")
    );
    decipher.setAuthTag(Buffer.from(tagHex, "hex"));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataHex, "hex")),
      decipher.final()
    ]);
    return decrypted.toString("utf8");
  } catch {
    return null;
  }
}
function maskApiKey(apiKey) {
  const trimmed = apiKey.trim();
  if (trimmed.length <= 6) return "\u2022\u2022\u2022\u2022\u2022\u2022";
  return `${trimmed.slice(0, 4)}\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022${trimmed.slice(-4)}`;
}
var BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function generateTotpSecret(bytes = 20) {
  const buf = crypto.randomBytes(bytes);
  let bits = 0;
  let value = 0;
  let output = "";
  for (const byte of buf) {
    value = value << 8 | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[value >>> bits - 5 & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[value << 5 - bits & 31];
  }
  return output;
}
function decodeBase32(secret) {
  const clean = secret.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const bytes = [];
  for (const char of clean) {
    const idx = BASE32_ALPHABET.indexOf(char);
    if (idx === -1) continue;
    value = value << 5 | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push(value >>> bits - 8 & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}
function generateTotpCode(secret, timestampMs = Date.now(), stepSeconds = 30) {
  const key = decodeBase32(secret);
  const counter = Math.floor(timestampMs / 1e3 / stepSeconds);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(BigInt(counter));
  const hmac = crypto.createHmac("sha1", key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 15;
  const code = (hmac[offset] & 127) << 24 | (hmac[offset + 1] & 255) << 16 | (hmac[offset + 2] & 255) << 8 | hmac[offset + 3] & 255;
  return String(code % 1e6).padStart(6, "0");
}
function verifyTotpCode(secret, token, timestampMs = Date.now(), windowSteps = 1) {
  const normalized = token.replace(/\s+/g, "");
  if (!/^\d{6}$/.test(normalized)) return false;
  for (let delta = -windowSteps; delta <= windowSteps; delta++) {
    const candidate = generateTotpCode(secret, timestampMs + delta * 3e4);
    if (crypto.timingSafeEqual(Buffer.from(candidate), Buffer.from(normalized))) {
      return true;
    }
  }
  return false;
}
function buildTotpUri(secret, accountLabel, issuer = "VerticeBursatil") {
  const label = encodeURIComponent(`${issuer}:${accountLabel}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}
function signSessionToken(payload, ttlMs = 1e3 * 60 * 60 * 24 * 7) {
  const fullPayload = {
    ...payload,
    exp: Date.now() + ttlMs
  };
  const data = Buffer.from(JSON.stringify(fullPayload)).toString("base64url");
  const sig = crypto.createHmac("sha256", SESSION_SECRET).update(data).digest("base64url");
  return `${data}.${sig}`;
}
function verifySessionToken(token) {
  try {
    const [data, sig] = token.split(".");
    if (!data || !sig) return null;
    const expectedSig = crypto.createHmac("sha256", SESSION_SECRET).update(data).digest("base64url");
    const sigBuf = Buffer.from(sig);
    const expectedBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
      return null;
    }
    const parsed = JSON.parse(Buffer.from(data, "base64url").toString("utf8"));
    if (!parsed.userId || !parsed.exp || parsed.exp < Date.now()) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

// server/quant/types.ts
var DEFAULT_RISK_MANAGER_CONFIG = {
  maxRiskPerTradePct: 1,
  maxSpreadPct: 0.35,
  maxVolatilityPct: 4,
  maxDailyLossPct: 3,
  dynamicSizingEnabled: false,
  defaultStopLossPct: 1
};

// server/quant/riskManager.ts
function round(value, decimals = 6) {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}
function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}
function sanitizeRiskManagerConfig(input) {
  const base = DEFAULT_RISK_MANAGER_CONFIG;
  return {
    maxRiskPerTradePct: clamp(
      Number.isFinite(input?.maxRiskPerTradePct) ? Number(input?.maxRiskPerTradePct) : base.maxRiskPerTradePct,
      0.1,
      10
    ),
    maxSpreadPct: clamp(
      Number.isFinite(input?.maxSpreadPct) ? Number(input?.maxSpreadPct) : base.maxSpreadPct,
      0.01,
      5
    ),
    maxVolatilityPct: clamp(
      Number.isFinite(input?.maxVolatilityPct) ? Number(input?.maxVolatilityPct) : base.maxVolatilityPct,
      0.1,
      25
    ),
    maxDailyLossPct: clamp(
      Number.isFinite(input?.maxDailyLossPct) ? Number(input?.maxDailyLossPct) : base.maxDailyLossPct,
      0.25,
      25
    ),
    dynamicSizingEnabled: typeof input?.dynamicSizingEnabled === "boolean" ? input.dynamicSizingEnabled : base.dynamicSizingEnabled,
    defaultStopLossPct: clamp(
      Number.isFinite(input?.defaultStopLossPct) ? Number(input?.defaultStopLossPct) : base.defaultStopLossPct,
      0.1,
      20
    )
  };
}
var RiskManager = class {
  constructor(config) {
    this.config = sanitizeRiskManagerConfig(config);
  }
  getConfig() {
    return { ...this.config };
  }
  /**
   * Computes exact lot/unit size so potential loss at Stop-Loss equals equity * maxRiskPerTradePct%.
   */
  calculateDynamicPositionSize(params) {
    const equity = Math.max(0, params.accountEquity);
    const price = Math.max(1e-6, params.referencePrice);
    const maxRiskUsd = equity * (this.config.maxRiskPerTradePct / 100);
    let stopLossDistance = 0;
    let sizingMethod = "DEFAULT_PCT";
    if (typeof params.stopLossPrice === "number" && Number.isFinite(params.stopLossPrice) && params.stopLossPrice > 0 && Math.abs(price - params.stopLossPrice) > 0) {
      stopLossDistance = Math.abs(price - params.stopLossPrice);
      sizingMethod = "STOP_LOSS";
    } else if (typeof params.atr === "number" && Number.isFinite(params.atr) && params.atr > 0) {
      stopLossDistance = params.atr * 1.5;
      sizingMethod = "ATR";
    } else {
      stopLossDistance = price * (this.config.defaultStopLossPct / 100);
      sizingMethod = "DEFAULT_PCT";
    }
    const rawQty = stopLossDistance > 0 && maxRiskUsd > 0 ? maxRiskUsd / stopLossDistance : 0;
    const minDealSize = typeof params.minDealSize === "number" && params.minDealSize > 0 ? params.minDealSize : 1e-4;
    const stepSize = typeof params.stepSize === "number" && params.stepSize > 0 ? params.stepSize : 0;
    let recommendedQuantity = rawQty;
    if (stepSize > 0) {
      recommendedQuantity = Math.floor(rawQty / stepSize) * stepSize;
    }
    recommendedQuantity = round(Math.max(0, recommendedQuantity), 6);
    if (recommendedQuantity > 0 && recommendedQuantity < minDealSize && maxRiskUsd >= minDealSize * stopLossDistance) {
      recommendedQuantity = minDealSize;
    }
    return {
      recommendedQuantity,
      estimatedRiskUsd: round(recommendedQuantity * stopLossDistance, 2),
      stopLossDistance: round(stopLossDistance, 6),
      sizingMethod
    };
  }
  checkSpreadAndVolatility(params) {
    const reasons = [];
    const price = Math.max(1e-6, params.referencePrice);
    let spread = 0;
    if (typeof params.spread === "number" && Number.isFinite(params.spread) && params.spread >= 0) {
      spread = params.spread;
    } else if (typeof params.bid === "number" && typeof params.offer === "number" && Number.isFinite(params.bid) && Number.isFinite(params.offer) && params.offer >= params.bid) {
      spread = params.offer - params.bid;
    }
    const spreadPct = spread / price * 100;
    if (spreadPct > this.config.maxSpreadPct) {
      reasons.push(
        `Spread excesivo: ${spreadPct.toFixed(3)}% supera el m\xE1ximo permitido (${this.config.maxSpreadPct.toFixed(2)}%).`
      );
    }
    let volatilityPct = null;
    if (typeof params.atr === "number" && Number.isFinite(params.atr) && params.atr >= 0) {
      volatilityPct = params.atr / price * 100;
      if (volatilityPct > this.config.maxVolatilityPct) {
        reasons.push(
          `Volatilidad ATR extrema: ${volatilityPct.toFixed(2)}% supera el umbral (${this.config.maxVolatilityPct.toFixed(2)}%).`
        );
      }
    }
    return {
      spread: round(spread, 6),
      spreadPct: round(spreadPct, 4),
      volatilityPct: volatilityPct === null ? null : round(volatilityPct, 4),
      passed: reasons.length === 0,
      reasons
    };
  }
  evaluateDailyCircuitBreaker(dailyRealizedPnl, accountEquity, now = /* @__PURE__ */ new Date()) {
    const dateKey = now.toISOString().slice(0, 10);
    const equity = Math.max(0, accountEquity);
    const maxDailyLossUsd = equity * (this.config.maxDailyLossPct / 100);
    const realizedLoss = dailyRealizedPnl < 0 ? Math.abs(dailyRealizedPnl) : 0;
    const dailyLossPct = equity > 0 ? realizedLoss / equity * 100 : 0;
    const remainingBufferUsd = Math.max(0, maxDailyLossUsd - realizedLoss);
    const tripped = maxDailyLossUsd > 0 && realizedLoss >= maxDailyLossUsd;
    return {
      state: tripped ? "TRIPPED" : "OPEN",
      dateKey,
      dailyRealizedPnl: round(dailyRealizedPnl, 2),
      dailyLossPct: round(dailyLossPct, 2),
      maxDailyLossPct: this.config.maxDailyLossPct,
      maxDailyLossUsd: round(maxDailyLossUsd, 2),
      remainingBufferUsd: round(remainingBufferUsd, 2),
      reason: tripped ? `Circuit Breaker diario activado: p\xE9rdida realizada -$${realizedLoss.toFixed(2)} (${dailyLossPct.toFixed(2)}%) alcanz\xF3 el l\xEDmite de ${this.config.maxDailyLossPct.toFixed(2)}% ($${maxDailyLossUsd.toFixed(2)}).` : void 0
    };
  }
  validatePreTrade(request, now = /* @__PURE__ */ new Date()) {
    const reasons = [];
    const circuitBreaker = this.evaluateDailyCircuitBreaker(
      request.dailyRealizedPnl,
      request.accountEquity,
      now
    );
    const isOpeningRisk = request.side === "BUY" || request.side === "SHORT";
    if (isOpeningRisk && circuitBreaker.state === "TRIPPED" && circuitBreaker.reason) {
      reasons.push(circuitBreaker.reason);
    }
    const marketCheck = this.checkSpreadAndVolatility({
      referencePrice: request.referencePrice,
      bid: request.bid,
      offer: request.offer,
      spread: request.spread,
      atr: request.atr
    });
    if (isOpeningRisk && !marketCheck.passed) {
      reasons.push(...marketCheck.reasons);
    }
    const sizing = this.calculateDynamicPositionSize({
      accountEquity: request.accountEquity,
      referencePrice: request.referencePrice,
      stopLossPrice: request.stopLossPrice,
      atr: request.atr,
      minDealSize: request.minDealSize,
      stepSize: request.stepSize
    });
    const finalQuantity = isOpeningRisk && this.config.dynamicSizingEnabled && sizing.recommendedQuantity > 0 ? sizing.recommendedQuantity : request.requestedQuantity;
    if (!Number.isFinite(finalQuantity) || finalQuantity <= 0) {
      reasons.push("Cantidad de operaci\xF3n inv\xE1lida tras validaci\xF3n de tama\xF1o de posici\xF3n.");
    }
    const estimatedRiskUsd = round(finalQuantity * sizing.stopLossDistance, 2);
    if (isOpeningRisk && request.accountEquity > 0 && !this.config.dynamicSizingEnabled && request.source === "AUTO") {
      const notionalMaxRisk = request.accountEquity * (this.config.maxRiskPerTradePct / 100);
      if (estimatedRiskUsd > Math.max(notionalMaxRisk * 3, 5)) {
        reasons.push(
          `Riesgo estimado ($${estimatedRiskUsd.toFixed(2)}) excede el l\xEDmite de seguridad del Risk Manager para orden autom\xE1tica.`
        );
      }
    }
    return {
      allowed: reasons.length === 0,
      reasons,
      requestedQuantity: round(request.requestedQuantity, 6),
      recommendedQuantity: sizing.recommendedQuantity,
      finalQuantity: round(finalQuantity, 6),
      estimatedRiskUsd,
      stopLossDistance: sizing.stopLossDistance,
      spread: marketCheck.spread,
      spreadPct: marketCheck.spreadPct,
      volatilityPct: marketCheck.volatilityPct,
      circuitBreaker,
      sizingMethod: sizing.sizingMethod
    };
  }
};
function computeDailyRealizedPnl(transactions, now = /* @__PURE__ */ new Date()) {
  const todayKey = now.toISOString().slice(0, 10);
  let sum = 0;
  for (const tx of transactions) {
    if (typeof tx.pnl !== "number" || !Number.isFinite(tx.pnl)) continue;
    const iso = typeof tx.timestamp === "number" ? new Date(tx.timestamp).toISOString() : typeof tx.timestamp === "string" ? tx.timestamp : "";
    if (iso.slice(0, 10) === todayKey) {
      sum += tx.pnl;
    }
  }
  return round(sum, 2);
}

// server/quant/telemetry.ts
function round2(value, decimals = 6) {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}
function calculateSlippage(side, requestedPrice, executedPrice) {
  if (typeof executedPrice !== "number" || !Number.isFinite(executedPrice) || !Number.isFinite(requestedPrice) || requestedPrice <= 0) {
    return { slippage: null, slippageBps: null };
  }
  const isBuyDirection = side === "BUY" || side === "COVER";
  const rawSlippage = isBuyDirection ? executedPrice - requestedPrice : requestedPrice - executedPrice;
  const slippageBps = rawSlippage / requestedPrice * 1e4;
  return {
    slippage: round2(rawSlippage, 6),
    slippageBps: round2(slippageBps, 2)
  };
}
function buildOrderTelemetryEntry(input) {
  const { slippage, slippageBps } = calculateSlippage(
    input.side,
    input.requestedPrice,
    input.executedPrice
  );
  const ts = input.timestamp ?? (/* @__PURE__ */ new Date()).toISOString();
  const id = `tel-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  return {
    id,
    timestamp: ts,
    symbol: input.symbol,
    side: input.side,
    source: input.source,
    orderType: input.orderType,
    status: input.status,
    requestedPrice: round2(input.requestedPrice, 6),
    executedPrice: typeof input.executedPrice === "number" && Number.isFinite(input.executedPrice) ? round2(input.executedPrice, 6) : null,
    slippage,
    slippageBps,
    spread: input.decision.spread,
    spreadPct: input.decision.spreadPct,
    requestedQuantity: input.decision.requestedQuantity,
    finalQuantity: input.decision.finalQuantity,
    dealReference: input.dealReference,
    rejectionReason: input.rejectionReason,
    riskSnapshot: {
      allowed: input.decision.allowed,
      sizingMethod: input.decision.sizingMethod,
      recommendedQuantity: input.decision.recommendedQuantity,
      estimatedRiskUsd: input.decision.estimatedRiskUsd,
      volatilityPct: input.decision.volatilityPct,
      circuitBreakerState: input.decision.circuitBreaker.state,
      dailyLossPct: input.decision.circuitBreaker.dailyLossPct
    }
  };
}
var OrderTelemetryLogger = class {
  constructor(options) {
    this.maxEntries = options?.maxEntries ?? 200;
    this.emitConsoleLogs = options?.emitConsoleLogs ?? true;
  }
  record(targetList, input) {
    const entry = buildOrderTelemetryEntry(input);
    const existing = Array.isArray(targetList) ? targetList : [];
    const nextList = [entry, ...existing].slice(0, this.maxEntries);
    if (this.emitConsoleLogs) {
      const payload = {
        event: "ORDER_TELEMETRY",
        timestamp: entry.timestamp,
        symbol: entry.symbol,
        side: entry.side,
        source: entry.source,
        status: entry.status,
        requestedPrice: entry.requestedPrice,
        executedPrice: entry.executedPrice,
        slippage: entry.slippage,
        slippageBps: entry.slippageBps,
        spread: entry.spread,
        spreadPct: entry.spreadPct,
        qty: entry.finalQuantity,
        dealReference: entry.dealReference ?? null,
        rejectionReason: entry.rejectionReason ?? null,
        circuitBreaker: entry.riskSnapshot.circuitBreakerState
      };
      if (entry.status === "EXECUTED") {
        console.info(JSON.stringify(payload));
      } else {
        console.warn(JSON.stringify(payload));
      }
    }
    return { entry, nextList };
  }
};

// server/store.ts
var DATA_DIR = process.env.VERCEL ? path2.join(os2.tmpdir(), "vertice-bursatil-data") : path2.resolve(process.cwd(), ".data");
var STORE_PATH = path2.join(DATA_DIR, "vault-store.json");
var VaultStore = class {
  constructor() {
    this.data = { users: {} };
    this.lastDiskMtimeMs = 0;
    this.load();
  }
  normalizeUserIntegrity(user) {
    let dirty = false;
    const filteredExchanges = (user.exchanges || []).filter(
      (ex) => ex.provider === "Capital.com"
    );
    if (filteredExchanges.length !== (user.exchanges || []).length) {
      user.exchanges = filteredExchanges;
      dirty = true;
    }
    if (typeof user.aiAnalysisEnabled !== "boolean") {
      user.aiAnalysisEnabled = true;
      dirty = true;
    }
    if (!Array.isArray(user.favoriteSymbols)) {
      user.favoriteSymbols = [...DEFAULT_FAVORITE_SYMBOLS];
      dirty = true;
    }
    if (user.refreshIntervalSec !== 2 && user.refreshIntervalSec !== 5) {
      user.refreshIntervalSec = 2;
      dirty = true;
    }
    const sanitizedRules = sanitizeTradingRules(user.tradingRules);
    if (!user.tradingRules || JSON.stringify(user.tradingRules) !== JSON.stringify(sanitizedRules)) {
      user.tradingRules = sanitizedRules;
      dirty = true;
    }
    if (!user.positionPeaks || typeof user.positionPeaks !== "object") {
      user.positionPeaks = {};
      dirty = true;
    }
    const sanitizedQuantCfg = sanitizeRiskManagerConfig(user.quantRiskConfig);
    if (!user.quantRiskConfig || JSON.stringify(user.quantRiskConfig) !== JSON.stringify(sanitizedQuantCfg)) {
      user.quantRiskConfig = sanitizedQuantCfg;
      dirty = true;
    }
    if (!Array.isArray(user.orderTelemetry)) {
      user.orderTelemetry = [];
      dirty = true;
    } else if (user.orderTelemetry.length > 200) {
      user.orderTelemetry = user.orderTelemetry.slice(0, 200);
      dirty = true;
    }
    if (user.cashBalance !== 0) {
      user.cashBalance = 0;
      dirty = true;
    }
    if (Array.isArray(user.positions) && user.positions.length > 0) {
      user.positions = [];
      dirty = true;
    }
    if (Array.isArray(user.transactions)) {
      const cleanedTx = user.transactions.filter(
        (tx) => tx.id !== "TX-9041" && tx.id !== "TX-9042" && !tx.exchange.includes("Simulador") && !tx.exchange.includes("B\xF3veda")
      );
      if (cleanedTx.length !== user.transactions.length) {
        user.transactions = cleanedTx;
        dirty = true;
      }
    }
    return dirty;
  }
  syncFromDiskIfNewer() {
    try {
      if (!fs2.existsSync(STORE_PATH)) return;
      const stat = fs2.statSync(STORE_PATH);
      if (stat.mtimeMs > this.lastDiskMtimeMs) {
        this.load();
      }
    } catch {
    }
  }
  load() {
    try {
      if (fs2.existsSync(STORE_PATH)) {
        const stat = fs2.statSync(STORE_PATH);
        const raw = fs2.readFileSync(STORE_PATH, "utf8");
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.users === "object") {
          this.data = parsed;
          this.lastDiskMtimeMs = stat.mtimeMs;
          let dirty = false;
          for (const user of Object.values(this.data.users)) {
            if (this.normalizeUserIntegrity(user)) {
              dirty = true;
            }
          }
          if (dirty) {
            this.save();
          }
        }
      }
    } catch {
      this.data = { users: {} };
    }
  }
  save() {
    try {
      if (!fs2.existsSync(DATA_DIR)) {
        fs2.mkdirSync(DATA_DIR, { recursive: true });
      }
      const tmp = `${STORE_PATH}.tmp`;
      fs2.writeFileSync(tmp, JSON.stringify(this.data, null, 2), "utf8");
      fs2.renameSync(tmp, STORE_PATH);
      try {
        this.lastDiskMtimeMs = fs2.statSync(STORE_PATH).mtimeMs;
      } catch {
        this.lastDiskMtimeMs = Date.now();
      }
    } catch {
    }
  }
  syncEnvCapitalConnector(user) {
    if (!user.isOwner && user.userId !== "demo-vault") {
      return;
    }
    const apiKey = process.env.CAPITAL_API_KEY?.trim();
    const identifier = process.env.CAPITAL_IDENTIFIER?.trim();
    const apiPassword = process.env.CAPITAL_API_PASSWORD?.trim();
    if (!apiKey || !identifier || !apiPassword) {
      const before = user.exchanges.length;
      user.exchanges = user.exchanges.filter((ex) => ex.id !== "EX-ENV-CAPITAL");
      if (user.exchanges.length !== before) {
        this.save();
      }
      return;
    }
    if (user.envCapitalDismissed) {
      return;
    }
    const rawMode = process.env.CAPITAL_MODE?.trim().toLowerCase() || "";
    const mode = rawMode === "live" || rawMode === "real" ? "Live" : "Paper";
    const label = mode === "Live" ? "Capital.com Real (Env)" : "Capital.com Demo (Env)";
    const maskedKey = maskApiKey(apiKey);
    const existingIdx = user.exchanges.findIndex((ex) => ex.id === "EX-ENV-CAPITAL");
    const connector = {
      id: "EX-ENV-CAPITAL",
      provider: "Capital.com",
      label,
      mode,
      maskedKey,
      encryptedApiKey: encryptSecret(apiKey),
      encryptedApiSecret: encryptSecret(apiPassword),
      encryptedIdentifier: encryptSecret(identifier),
      status: "Verificado",
      lastSyncAt: Date.now(),
      autoSync: true
    };
    if (existingIdx >= 0) {
      const prev = user.exchanges[existingIdx];
      const prevSecret = decryptSecret(prev.encryptedApiSecret);
      const prevId = prev.encryptedIdentifier ? decryptSecret(prev.encryptedIdentifier) : null;
      if (prev.maskedKey !== maskedKey || prev.mode !== mode || prevSecret !== apiPassword || prevId !== identifier) {
        user.exchanges[existingIdx] = connector;
        this.save();
      }
      return;
    }
    user.exchanges.unshift(connector);
    this.save();
  }
  ensureDemoUser() {
    const existing = this.data.users["demo-vault"];
    if (existing) {
      const changed = this.normalizeUserIntegrity(existing);
      if (changed) this.save();
      this.syncEnvCapitalConnector(existing);
      return existing;
    }
    const now = Date.now();
    const demo = {
      userId: "demo-vault",
      email: "operador@verticebursatil.io",
      displayName: "Portafolio Principal",
      passwordHash: null,
      isDemo: true,
      twoFactorEnabled: false,
      totpSecret: null,
      pendingTotpSecret: null,
      biometricEnabled: false,
      passkeys: [],
      vaultLocked: false,
      riskProfile: "Moderado",
      theme: "dark",
      autoSignalsEnabled: true,
      aiAnalysisEnabled: true,
      favoriteSymbols: [...DEFAULT_FAVORITE_SYMBOLS],
      refreshIntervalSec: 2,
      tradingRules: { ...DEFAULT_TRADING_RULES },
      positionPeaks: {},
      cashBalance: 0,
      positions: [],
      transactions: [],
      alerts: [
        {
          id: "ALT-101",
          symbol: "EUR/USD",
          indicator: "RSI",
          operator: "BELOW",
          threshold: 35,
          active: true,
          triggeredCount: 0,
          createdAt: now - 864e5,
          channel: "App + Push"
        },
        {
          id: "ALT-102",
          symbol: "XAU/USD",
          indicator: "PRICE",
          operator: "ABOVE",
          threshold: 2760,
          active: true,
          triggeredCount: 0,
          createdAt: now - 432e5,
          channel: "App + Push"
        }
      ],
      notifications: [
        {
          id: "NOTIF-1",
          title: "Sincronizaci\xF3n Capital.com activa",
          message: "Tu b\xF3veda opera sincronizada con Capital.com y protecci\xF3n de doble Stop-Loss.",
          severity: "info",
          createdAt: now - 12e5,
          read: false
        }
      ],
      exchanges: [],
      devices: []
    };
    this.data.users[demo.userId] = demo;
    this.syncEnvCapitalConnector(demo);
    this.save();
    return demo;
  }
  getEnvLoginConfig() {
    const stripWrappingQuotes = (val) => {
      const trimmed = val?.trim();
      if (!trimmed) return null;
      if (trimmed.length >= 2 && (trimmed.startsWith('"') && trimmed.endsWith('"') || trimmed.startsWith("'") && trimmed.endsWith("'"))) {
        const inner = trimmed.slice(1, -1).trim();
        return inner || null;
      }
      return trimmed;
    };
    const email = stripWrappingQuotes(process.env.APP_LOGIN_EMAIL)?.toLowerCase() || null;
    const password = stripWrappingQuotes(process.env.APP_LOGIN_PASSWORD);
    return { email, password };
  }
  isEnvLoginActive() {
    return Boolean(this.getEnvLoginConfig().password);
  }
  getOwnerUser() {
    this.syncFromDiskIfNewer();
    const owner = this.data.users["owner-vault"] || Object.values(this.data.users).find((u) => u.isOwner === true);
    if (owner) {
      if (this.normalizeUserIntegrity(owner)) {
        this.save();
      }
      this.syncEnvCapitalConnector(owner);
    }
    return owner;
  }
  ensureEnvOwnerUser(emailHint) {
    const envCfg = this.getEnvLoginConfig();
    if (!envCfg.password) {
      return void 0;
    }
    const existing = this.getOwnerUser();
    if (existing) {
      return existing;
    }
    const email = (envCfg.email || emailHint || "").trim().toLowerCase();
    if (!email) {
      return void 0;
    }
    const owner = this.buildStarterOwnerUser(email, "Portafolio Principal", null);
    this.data.users[owner.userId] = owner;
    this.syncEnvCapitalConnector(owner);
    this.save();
    return owner;
  }
  isSetupRequired() {
    if (this.isEnvLoginActive()) {
      return false;
    }
    const owner = this.getOwnerUser();
    return !Boolean(owner?.passwordHash);
  }
  buildStarterOwnerUser(email, displayName, passwordHash) {
    const now = Date.now();
    return {
      userId: "owner-vault",
      email: email.trim().toLowerCase(),
      displayName: displayName.trim() || "Portafolio Principal",
      passwordHash,
      isDemo: false,
      isOwner: true,
      twoFactorEnabled: false,
      totpSecret: null,
      pendingTotpSecret: null,
      biometricEnabled: false,
      passkeys: [],
      vaultLocked: false,
      riskProfile: "Moderado",
      theme: "dark",
      autoSignalsEnabled: true,
      aiAnalysisEnabled: true,
      favoriteSymbols: [...DEFAULT_FAVORITE_SYMBOLS],
      refreshIntervalSec: 2,
      tradingRules: { ...DEFAULT_TRADING_RULES },
      positionPeaks: {},
      cashBalance: 0,
      positions: [],
      transactions: [],
      alerts: [
        {
          id: "ALT-101",
          symbol: "EUR/USD",
          indicator: "RSI",
          operator: "BELOW",
          threshold: 35,
          active: true,
          triggeredCount: 0,
          createdAt: now - 864e5,
          channel: "App + Push"
        }
      ],
      notifications: [
        {
          id: "NOTIF-1",
          title: "Acceso privado Capital.com protegido",
          message: "Tu terminal opera con horario programado (06:00\u201310:00) y doble Stop-Loss activo.",
          severity: "success",
          createdAt: now - 6e5,
          read: false
        }
      ],
      exchanges: [],
      devices: []
    };
  }
  claimOwnerAccount(email, password, displayName) {
    if (!this.isSetupRequired()) {
      throw new Error("La cuenta principal ya fue configurada.");
    }
    const existing = this.getOwnerUser();
    const normalizedEmail = email.trim().toLowerCase();
    const hashed = hashPassword(password);
    if (existing) {
      existing.email = normalizedEmail;
      existing.passwordHash = hashed;
      existing.isDemo = false;
      existing.isOwner = true;
      if (displayName?.trim()) existing.displayName = displayName.trim();
      this.syncEnvCapitalConnector(existing);
      this.save();
      return existing;
    }
    const owner = this.buildStarterOwnerUser(
      normalizedEmail,
      displayName || "Portafolio Principal",
      hashed
    );
    this.data.users[owner.userId] = owner;
    this.syncEnvCapitalConnector(owner);
    this.save();
    return owner;
  }
  verifyLoginCredentials(email, password) {
    const normalizedEmail = email.trim().toLowerCase();
    const envCfg = this.getEnvLoginConfig();
    if (envCfg.password) {
      if (envCfg.email && !timingSafeEqualStrings(normalizedEmail, envCfg.email)) {
        return null;
      }
      if (!timingSafeEqualStrings(password, envCfg.password)) {
        return null;
      }
      let owner = this.getOwnerUser();
      if (owner) {
        let dirty = false;
        if (!envCfg.email && owner.email.toLowerCase() !== normalizedEmail) {
          return null;
        }
        if (owner.email !== normalizedEmail) {
          owner.email = normalizedEmail;
          dirty = true;
        }
        if (owner.isDemo || !owner.isOwner) {
          owner.isDemo = false;
          owner.isOwner = true;
          dirty = true;
        }
        this.syncEnvCapitalConnector(owner);
        if (dirty) this.save();
        return owner;
      }
      owner = this.buildStarterOwnerUser(normalizedEmail, "Portafolio Principal", null);
      this.data.users[owner.userId] = owner;
      this.syncEnvCapitalConnector(owner);
      this.save();
      return owner;
    }
    const user = this.getUserByEmail(normalizedEmail);
    if (!user || !user.passwordHash || !verifyPassword(password, user.passwordHash)) {
      return null;
    }
    return user;
  }
  verifyUserPasswordSecret(user, password) {
    const envCfg = this.getEnvLoginConfig();
    if (envCfg.password && user.isOwner) {
      return timingSafeEqualStrings(password, envCfg.password);
    }
    return Boolean(user.passwordHash && verifyPassword(password, user.passwordHash));
  }
  updateOwnerPassword(user, currentPassword, newPassword) {
    if (this.isEnvLoginActive()) {
      return {
        ok: false,
        error: "La contrase\xF1a est\xE1 controlada por la variable de entorno APP_LOGIN_PASSWORD del servidor. Actual\xEDzala en Vercel o Settings > Secrets."
      };
    }
    if (!user.passwordHash || !verifyPassword(currentPassword, user.passwordHash)) {
      return { ok: false, error: "La contrase\xF1a actual no coincide." };
    }
    user.passwordHash = hashPassword(newPassword);
    this.save();
    return { ok: true };
  }
  getUserById(userId) {
    this.syncFromDiskIfNewer();
    const user = this.data.users[userId];
    if (user) {
      if (this.normalizeUserIntegrity(user)) {
        this.save();
      }
      this.syncEnvCapitalConnector(user);
    }
    return user;
  }
  getUserByEmail(email) {
    this.syncFromDiskIfNewer();
    const normalized = email.trim().toLowerCase();
    const user = Object.values(this.data.users).find((u) => u.email.toLowerCase() === normalized);
    if (user) {
      if (this.normalizeUserIntegrity(user)) {
        this.save();
      }
      this.syncEnvCapitalConnector(user);
    }
    return user;
  }
  createUser(email, displayName, password) {
    const userId = `usr-${crypto2.randomUUID().slice(0, 8)}`;
    const now = Date.now();
    const user = {
      userId,
      email: email.trim().toLowerCase(),
      displayName: displayName.trim() || email.split("@")[0],
      passwordHash: hashPassword(password),
      isDemo: false,
      twoFactorEnabled: false,
      totpSecret: null,
      pendingTotpSecret: null,
      biometricEnabled: false,
      passkeys: [],
      vaultLocked: false,
      riskProfile: "Moderado",
      theme: "dark",
      autoSignalsEnabled: true,
      aiAnalysisEnabled: true,
      favoriteSymbols: [...DEFAULT_FAVORITE_SYMBOLS],
      refreshIntervalSec: 2,
      tradingRules: { ...DEFAULT_TRADING_RULES },
      positionPeaks: {},
      cashBalance: 0,
      positions: [],
      transactions: [],
      alerts: [],
      notifications: [
        {
          id: `NOTIF-${crypto2.randomUUID().slice(0, 6)}`,
          title: "Cuenta personal creada",
          message: "Activa la autenticaci\xF3n 2FA o biometr\xEDa para blindar tus operaciones.",
          severity: "success",
          createdAt: now,
          read: false
        }
      ],
      exchanges: [],
      devices: []
    };
    this.data.users[userId] = user;
    this.save();
    return user;
  }
  getAllUsers() {
    return Object.values(this.data.users);
  }
  upsertDevice(userId, device) {
    const user = this.data.users[userId];
    if (!user) return;
    const idx = user.devices.findIndex((d) => d.id === device.id);
    if (idx >= 0) {
      user.devices[idx] = device;
    } else {
      user.devices.unshift(device);
      if (user.devices.length > 8) user.devices.pop();
    }
    this.save();
  }
  markDeviceOffline(userId, deviceId) {
    const user = this.data.users[userId];
    if (!user) return;
    const dev = user.devices.find((d) => d.id === deviceId);
    if (dev) {
      dev.online = false;
      dev.lastActiveAt = Date.now();
      this.save();
    }
  }
  upsertPushSubscription(userId, sub) {
    const user = this.data.users[userId];
    if (!user) return;
    if (!Array.isArray(user.pushSubscriptions)) {
      user.pushSubscriptions = [];
    }
    const idx = user.pushSubscriptions.findIndex((s) => s.endpoint === sub.endpoint);
    if (idx >= 0) {
      user.pushSubscriptions[idx] = sub;
    } else {
      user.pushSubscriptions.unshift(sub);
      if (user.pushSubscriptions.length > 10) {
        user.pushSubscriptions.pop();
      }
    }
    this.save();
  }
  removePushSubscription(userId, endpoint) {
    const user = this.data.users[userId];
    if (!user || !Array.isArray(user.pushSubscriptions)) return;
    const next = user.pushSubscriptions.filter((s) => s.endpoint !== endpoint);
    if (next.length !== user.pushSubscriptions.length) {
      user.pushSubscriptions = next;
      this.save();
    }
  }
  pruneExpiredPushSubscriptions(userId, expiredEndpoints) {
    if (expiredEndpoints.length === 0) return;
    const user = this.data.users[userId];
    if (!user || !Array.isArray(user.pushSubscriptions)) return;
    const expiredSet = new Set(expiredEndpoints);
    const next = user.pushSubscriptions.filter((s) => !expiredSet.has(s.endpoint));
    if (next.length !== user.pushSubscriptions.length) {
      user.pushSubscriptions = next;
      this.save();
    }
  }
  getDecryptedExchangeCredentials(userId, exchangeId) {
    const user = this.data.users[userId];
    if (!user) return null;
    const ex = user.exchanges.find((e) => e.id === exchangeId);
    if (!ex) return null;
    const apiKey = decryptSecret(ex.encryptedApiKey);
    const apiSecret = decryptSecret(ex.encryptedApiSecret);
    if (!apiKey || !apiSecret) return null;
    const identifier = ex.encryptedIdentifier ? decryptSecret(ex.encryptedIdentifier) ?? void 0 : void 0;
    return { connection: ex, apiKey, apiSecret, identifier };
  }
  toPublicWorkspace(user) {
    const cleanRules = sanitizeTradingRules(user.tradingRules);
    return {
      user: {
        userId: user.userId,
        email: user.email,
        displayName: user.displayName,
        isDemo: user.isDemo,
        twoFactorEnabled: user.twoFactorEnabled,
        biometricEnabled: user.biometricEnabled,
        passkeys: user.passkeys.map(({ id, label, createdAt, lastUsedAt }) => ({
          id,
          label,
          createdAt,
          lastUsedAt
        })),
        vaultLocked: user.vaultLocked,
        riskProfile: user.riskProfile,
        theme: user.theme,
        autoSignalsEnabled: user.autoSignalsEnabled ?? true,
        aiAnalysisEnabled: user.aiAnalysisEnabled ?? true,
        favoriteSymbols: Array.isArray(user.favoriteSymbols) ? user.favoriteSymbols : [...DEFAULT_FAVORITE_SYMBOLS],
        refreshIntervalSec: user.refreshIntervalSec === 5 ? 5 : 2,
        tradingRules: cleanRules
      },
      cashBalance: Number(user.cashBalance.toFixed(2)),
      positions: user.positions,
      transactions: user.transactions,
      alerts: user.alerts,
      notifications: user.notifications,
      exchanges: user.exchanges.filter((ex) => ex.provider === "Capital.com").map(({ id, provider, label, mode, maskedKey, status, lastSyncAt, autoSync }) => ({
        id,
        provider,
        label,
        mode,
        maskedKey,
        status,
        lastSyncAt,
        autoSync
      })),
      devices: user.devices
    };
  }
};

// server/alertEvaluator.ts
function evaluateAlertCondition(alert, asset, candles) {
  if (!alert.active || alert.symbol !== asset.symbol) {
    return { triggered: false };
  }
  if (alert.lastTriggeredAt && Date.now() - alert.lastTriggeredAt < 45e3) {
    return { triggered: false };
  }
  const snap = computeTechnicalSnapshot(candles);
  if (alert.indicator === "PRICE") {
    if (alert.operator === "ABOVE" && asset.price >= alert.threshold) {
      return {
        triggered: true,
        reason: `${asset.symbol} super\xF3 ${alert.threshold} (actual: ${asset.price})`
      };
    }
    if (alert.operator === "BELOW" && asset.price <= alert.threshold) {
      return {
        triggered: true,
        reason: `${asset.symbol} cay\xF3 por debajo de ${alert.threshold} (actual: ${asset.price})`
      };
    }
  }
  if (alert.indicator === "RSI" && snap.rsi14 !== null) {
    if (alert.operator === "BELOW" && snap.rsi14 <= alert.threshold) {
      return {
        triggered: true,
        reason: `${asset.symbol} RSI(14) en ${snap.rsi14.toFixed(1)} (umbral \u2264 ${alert.threshold})`
      };
    }
    if (alert.operator === "ABOVE" && snap.rsi14 >= alert.threshold) {
      return {
        triggered: true,
        reason: `${asset.symbol} RSI(14) en ${snap.rsi14.toFixed(1)} (umbral \u2265 ${alert.threshold})`
      };
    }
  }
  if (alert.indicator === "EMA20_CROSS" && snap.ema20 !== null) {
    if (alert.operator === "CROSS_UP" && asset.price > snap.ema20) {
      return {
        triggered: true,
        reason: `${asset.symbol} cruz\xF3 al alza su EMA 20 (${snap.ema20.toFixed(asset.decimals)})`
      };
    }
    if (alert.operator === "CROSS_DOWN" && asset.price < snap.ema20) {
      return {
        triggered: true,
        reason: `${asset.symbol} cruz\xF3 a la baja su EMA 20 (${snap.ema20.toFixed(asset.decimals)})`
      };
    }
  }
  if (alert.indicator === "MACD_CROSS" && snap.macdHistogram !== null) {
    if (alert.operator === "CROSS_UP" && snap.macdHistogram > 0) {
      return {
        triggered: true,
        reason: `${asset.symbol} gener\xF3 cruce alcista en histograma MACD`
      };
    }
    if (alert.operator === "CROSS_DOWN" && snap.macdHistogram < 0) {
      return {
        triggered: true,
        reason: `${asset.symbol} gener\xF3 cruce bajista en histograma MACD`
      };
    }
  }
  if (alert.indicator === "CHANGE_PCT") {
    if (alert.operator === "ABOVE" && asset.changePct >= alert.threshold) {
      return {
        triggered: true,
        reason: `${asset.symbol} registra variaci\xF3n diaria de +${asset.changePct}%`
      };
    }
    if (alert.operator === "BELOW" && asset.changePct <= alert.threshold) {
      return {
        triggered: true,
        reason: `${asset.symbol} registra variaci\xF3n diaria de ${asset.changePct}%`
      };
    }
  }
  return { triggered: false };
}

// server/metaAi.ts
var DEFAULT_META_BASE_URL = "https://api.llama.com/compat/v1";
var DEFAULT_META_MODEL = "Llama-4-Maverick-17B-128E-Instruct-FP8";
var FALLBACK_META_MODEL = "Llama-3.3-70B-Instruct";
function getMetaApiConfig() {
  const apiKey = process.env.META_API_KEY?.trim() || process.env.LLAMA_API_KEY?.trim() || "";
  if (!apiKey || apiKey === "MY_META_API_KEY" || apiKey === "MY_LLAMA_API_KEY") {
    return null;
  }
  const rawBase = process.env.META_API_BASE_URL?.trim() || DEFAULT_META_BASE_URL;
  const baseUrl = rawBase.replace(/\/+$/, "");
  const model = process.env.META_LLAMA_MODEL?.trim() || DEFAULT_META_MODEL;
  return { apiKey, baseUrl, model };
}
function extractTextFromMetaResponse(payload) {
  if (!payload || typeof payload !== "object") return "";
  const data = payload;
  if (Array.isArray(data.choices) && data.choices.length > 0) {
    const first = data.choices[0];
    const msg = first?.message;
    if (typeof msg?.content === "string") {
      return msg.content;
    }
    if (Array.isArray(msg?.content)) {
      return msg.content.map((part) => {
        if (typeof part === "string") return part;
        if (part && typeof part === "object" && typeof part.text === "string") {
          return part.text;
        }
        return "";
      }).join("");
    }
  }
  if (data.completion_message && typeof data.completion_message === "object") {
    const comp = data.completion_message;
    if (typeof comp.content === "string") return comp.content;
    if (comp.content && typeof comp.content === "object") {
      const textVal = comp.content.text;
      if (typeof textVal === "string") return textVal;
    }
  }
  return "";
}
function decodeXmlEntities(text) {
  return text.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&#x27;/g, "'").trim();
}
function parseGoogleNewsRss(xml, limit = 6) {
  const items = [];
  const itemRegex = /<item>([\s\S]*?)<\/item>/gi;
  let match;
  while ((match = itemRegex.exec(xml)) !== null && items.length < limit) {
    const block = match[1];
    const titleMatch = /<title>([\s\S]*?)<\/title>/i.exec(block);
    const linkMatch = /<link>([\s\S]*?)<\/link>/i.exec(block);
    const pubMatch = /<pubDate>([\s\S]*?)<\/pubDate>/i.exec(block);
    const title = titleMatch ? decodeXmlEntities(titleMatch[1]) : "";
    const uri = linkMatch ? decodeXmlEntities(linkMatch[1]) : "";
    const pubDate = pubMatch ? decodeXmlEntities(pubMatch[1]) : void 0;
    if (title && uri.startsWith("http")) {
      items.push({ title, uri, pubDate });
    }
  }
  return items;
}
function buildCurrencySearchQuery(symbol, assetName) {
  const upper = symbol.toUpperCase();
  if (upper === "EUR/USD") return "EUR/USD Euro Dollar ECB Federal Reserve forex";
  if (upper === "GBP/USD") return "GBP/USD British Pound Bank of England forex";
  if (upper === "USD/JPY") return "USD/JPY Japanese Yen Bank of Japan forex";
  if (upper === "XAU/USD") return "Gold price XAU USD inflation Federal Reserve";
  if (upper === "BTC-USD") return "Bitcoin BTC USD crypto market news";
  if (upper === "ETH-USD") return "Ethereum ETH USD crypto news";
  if (upper === "SOL-USD") return "Solana SOL crypto market news";
  return `${symbol} ${assetName} market financial news`;
}
async function fetchLiveCurrencyNews(symbol, assetName, limit = 5) {
  const query = buildCurrencySearchQuery(symbol, assetName);
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=es-419&gl=US&ceid=US:es-419`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2800);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; VerticeBursatil/1.0)",
        Accept: "application/rss+xml, application/xml, text/xml"
      }
    });
    if (!res.ok) {
      return { headlines: [], sources: [] };
    }
    const xml = await res.text();
    const headlines = parseGoogleNewsRss(xml, limit);
    const sources = headlines.map((h) => ({
      title: h.title.slice(0, 120),
      uri: h.uri
    }));
    return { headlines, sources };
  } catch {
    return { headlines: [], sources: [] };
  } finally {
    clearTimeout(timer);
  }
}
async function callMetaLlamaChat(params) {
  const startedAt = Date.now();
  const modelsToTry = params.config.model === FALLBACK_META_MODEL ? [params.config.model] : [params.config.model, FALLBACK_META_MODEL];
  let lastError = null;
  for (let i = 0; i < modelsToTry.length; i++) {
    const modelName = modelsToTry[i];
    const endpoint = `${params.config.baseUrl}/chat/completions`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 14e3);
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${params.config.apiKey}`
        },
        body: JSON.stringify({
          model: modelName,
          messages: [
            { role: "system", content: params.systemInstruction },
            { role: "user", content: params.prompt }
          ],
          temperature: params.temperature ?? 0.2,
          max_tokens: params.maxTokens ?? 1100,
          response_format: { type: "json_object" }
        })
      });
      const rawText = await response.text();
      let jsonBody = null;
      try {
        jsonBody = JSON.parse(rawText);
      } catch {
      }
      if (!response.ok) {
        const errMsg = jsonBody?.error && typeof jsonBody.error === "object" ? String(jsonBody.error.message || rawText) : typeof jsonBody?.error === "string" ? String(jsonBody.error) : rawText || `HTTP ${response.status}`;
        const isModelMissing = response.status === 404 || errMsg.toLowerCase().includes("model") || errMsg.toLowerCase().includes("not found");
        if (isModelMissing && i < modelsToTry.length - 1) {
          lastError = new Error(errMsg);
          continue;
        }
        throw new Error(`Meta API (${response.status}): ${errMsg.slice(0, 220)}`);
      }
      const text = extractTextFromMetaResponse(jsonBody);
      if (!text.trim()) {
        throw new Error("La API de Meta devolvi\xF3 una respuesta vac\xEDa.");
      }
      return {
        text,
        modelUsed: modelName,
        latencyMs: Date.now() - startedAt
      };
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        lastError = new Error("Tiempo de espera agotado al consultar la API de Meta.");
      } else {
        lastError = err instanceof Error ? err : new Error("Error consultando la API de Meta.");
      }
      if (i === modelsToTry.length - 1) {
        throw lastError;
      }
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError || new Error("No se pudo obtener respuesta de Meta API.");
}

// server/capital.ts
var sessionCache = /* @__PURE__ */ new Map();
var inFlightSessionCache = /* @__PURE__ */ new Map();
var sessionCooldownByKey = /* @__PURE__ */ new Map();
function isCapitalInRateLimitCooldown(creds) {
  const until = sessionCooldownByKey.get(getCacheKey(creds)) ?? 0;
  return Date.now() < until;
}
var EPIC_MAP = {
  NVDA: "NVDA",
  AAPL: "AAPL",
  MSFT: "MSFT",
  SPY: "SPY",
  "BTC-USD": "BTCUSD",
  "ETH-USD": "ETHUSD",
  "SOL-USD": "SOLUSD",
  "BNB-USD": "BNBUSD",
  "EUR/USD": "EURUSD",
  "GBP/USD": "GBPUSD",
  "USD/JPY": "USDJPY",
  "XAU/USD": "GOLD"
};
var RESOLUTION_MAP = {
  "1m": "MINUTE",
  "5m": "MINUTE_5",
  "15m": "MINUTE_15",
  "1H": "HOUR",
  "1D": "DAY"
};
function getCapitalBaseUrl(mode) {
  return mode === "Live" ? "https://api-capital.backend-capital.com" : "https://demo-api-capital.backend-capital.com";
}
function mapSymbolToCapitalEpic(symbol) {
  return EPIC_MAP[symbol] ?? null;
}
function mapTimeframeToCapitalResolution(tf) {
  return RESOLUTION_MAP[tf] ?? "HOUR";
}
var REVERSE_EPIC_MAP = Object.fromEntries(
  Object.entries(EPIC_MAP).map(([sym, epic]) => [epic, sym])
);
function formatCapitalErrorMessage(rawCode, context) {
  const code = rawCode.trim();
  const minTpMatch = code.match(/error\.invalid\.takeprofit\.minvalue:\s*([0-9.]+)/i);
  if (minTpMatch) {
    return `Capital.com exige que el Take-Profit sea mayor a ${minTpMatch[1]} para comprar ${context?.epic || "este activo"}.`;
  }
  const maxTpMatch = code.match(/error\.invalid\.takeprofit\.maxvalue:\s*([0-9.]+)/i);
  if (maxTpMatch) {
    return `Capital.com exige que el Take-Profit sea menor a ${maxTpMatch[1]} para vender ${context?.epic || "este activo"}.`;
  }
  const minSlMatch = code.match(/error\.invalid\.stoploss\.minvalue:\s*([0-9.]+)/i);
  if (minSlMatch) {
    return `Capital.com exige que el Stop-Loss sea mayor a ${minSlMatch[1]}.`;
  }
  const maxSlMatch = code.match(/error\.invalid\.stoploss\.maxvalue:\s*([0-9.]+)/i);
  if (maxSlMatch) {
    return `Capital.com exige que el Stop-Loss sea menor a ${maxSlMatch[1]}.`;
  }
  if (/error\.market\.closed/i.test(code)) {
    return `El mercado ${context?.epic || ""} est\xE1 cerrado ahora en Capital.com. Usa orden L\xEDmite o prueba un activo abierto 24h (BTC-USD, ETH-USD, EUR/USD).`;
  }
  if (/error\.invalid\.size/i.test(code)) {
    return `El tama\xF1o/cantidad de la orden no cumple el m\xEDnimo permitido en Capital.com (${code}).`;
  }
  if (/error\.insufficient\.funds|not enough/i.test(code)) {
    return "Margen o saldo disponible insuficiente en Capital.com para abrir esa cantidad.";
  }
  if (/too-many\.requests|rate.?limit/i.test(code)) {
    return "Capital.com alcanz\xF3 el l\xEDmite temporal de consultas; esperando unos segundos para reconectar autom\xE1ticamente.";
  }
  return code;
}
function parseCapitalMarketsQuotes(raw) {
  const markets = raw?.markets;
  if (!Array.isArray(markets)) return [];
  const out = [];
  for (const m of markets) {
    const epic = String(m.epic || "");
    const symbol = REVERSE_EPIC_MAP[epic];
    const bid = Number(m.bid);
    const offer = Number(m.offer);
    if (!symbol || !Number.isFinite(bid) || !Number.isFinite(offer) || bid <= 0 || offer <= 0) {
      continue;
    }
    out.push({
      symbol,
      epic,
      bid,
      offer,
      mid: (bid + offer) / 2,
      high: Number.isFinite(Number(m.high)) ? Number(m.high) : void 0,
      low: Number.isFinite(Number(m.low)) ? Number(m.low) : void 0,
      changePct: Number.isFinite(Number(m.percentageChange)) ? Number(m.percentageChange) : void 0,
      marketStatus: m.marketStatus
    });
  }
  return out;
}
function parseCapitalSingleMarketQuote(epic, raw) {
  const data = raw;
  const resolvedEpic = String(data?.instrument?.epic || epic || "");
  const symbol = REVERSE_EPIC_MAP[resolvedEpic];
  const bid = Number(data?.snapshot?.bid);
  const offer = Number(data?.snapshot?.offer);
  if (!symbol || !Number.isFinite(bid) || !Number.isFinite(offer) || bid <= 0 || offer <= 0) {
    return null;
  }
  return {
    symbol,
    epic: resolvedEpic,
    bid,
    offer,
    mid: (bid + offer) / 2,
    high: Number.isFinite(Number(data.snapshot?.high)) ? Number(data.snapshot?.high) : void 0,
    low: Number.isFinite(Number(data.snapshot?.low)) ? Number(data.snapshot?.low) : void 0,
    changePct: Number.isFinite(Number(data.snapshot?.percentageChange)) ? Number(data.snapshot?.percentageChange) : void 0,
    marketStatus: data.snapshot?.marketStatus
  };
}
function normalizeCapitalOrderLevels(params) {
  const { side, referencePrice, minStopDistance, stopLoss, takeProfit, decimals = 2 } = params;
  const safeMinDist = Math.max(minStopDistance, referencePrice * 25e-4);
  const defaultSlDist = Math.max(safeMinDist * 2, referencePrice * 0.02);
  const defaultTpDist = Math.max(safeMinDist * 3, referencePrice * 0.04);
  const round4 = (v) => Number(v.toFixed(decimals));
  let stopLevel = stopLoss && stopLoss > 0 ? stopLoss : void 0;
  let profitLevel = takeProfit && takeProfit > 0 ? takeProfit : void 0;
  if (side === "BUY") {
    if (stopLevel !== void 0 && (stopLevel >= referencePrice - safeMinDist || stopLevel < referencePrice * 0.4)) {
      stopLevel = round4(referencePrice - defaultSlDist);
    }
    if (profitLevel !== void 0 && (profitLevel <= referencePrice + safeMinDist || profitLevel < referencePrice * 0.4)) {
      profitLevel = round4(referencePrice + defaultTpDist);
    }
  } else {
    if (stopLevel !== void 0 && (stopLevel <= referencePrice + safeMinDist || stopLevel > referencePrice * 1.8)) {
      stopLevel = round4(referencePrice + defaultSlDist);
    }
    if (profitLevel !== void 0 && (profitLevel >= referencePrice - safeMinDist || profitLevel > referencePrice * 1.8 || profitLevel <= 0)) {
      profitLevel = round4(Math.max(1e-4, referencePrice - defaultTpDist));
    }
  }
  return { stopLevel, profitLevel };
}
function parseCapitalPrices(raw) {
  const prices = raw?.prices;
  if (!Array.isArray(prices)) return [];
  const mid = (pair) => {
    if (!pair) return null;
    const b = Number(pair.bid);
    const a = Number(pair.ask);
    if (Number.isFinite(b) && Number.isFinite(a)) return (b + a) / 2;
    if (Number.isFinite(b)) return b;
    if (Number.isFinite(a)) return a;
    return null;
  };
  const candles = [];
  for (const row of prices) {
    const rawTime = row.snapshotTimeUTC || row.snapshotTime || "";
    const iso = rawTime.endsWith("Z") ? rawTime : `${rawTime}Z`;
    const time = Date.parse(iso);
    const open = mid(row.openPrice);
    const high = mid(row.highPrice);
    const low = mid(row.lowPrice);
    const close = mid(row.closePrice);
    if (Number.isFinite(time) && open !== null && high !== null && low !== null && close !== null) {
      candles.push({
        time,
        open,
        high,
        low,
        close,
        volume: Number.isFinite(Number(row.lastTradedVolume)) ? Number(row.lastTradedVolume) : 0
      });
    }
  }
  return candles;
}
function parseCapitalAccounts(raw) {
  const accounts = raw?.accounts;
  if (!Array.isArray(accounts)) return [];
  return accounts.map((a) => ({
    accountId: String(a.accountId),
    accountName: String(a.accountName || a.accountType || "Cuenta Capital.com"),
    accountType: String(a.accountType || "CFD"),
    preferred: Boolean(a.preferred),
    currency: String(a.currency || "USD"),
    balance: Number(a.balance?.balance ?? 0),
    deposit: Number(a.balance?.deposit ?? 0),
    profitLoss: Number(a.balance?.profitLoss ?? 0),
    available: Number(a.balance?.available ?? 0)
  }));
}
function parseCapitalPositions(raw) {
  const list = raw?.positions;
  if (!Array.isArray(list)) return [];
  return list.filter((item) => item.position && item.market).map((item) => ({
    dealId: String(item.position.dealId),
    epic: String(item.market.epic),
    instrumentName: String(item.market.instrumentName || item.market.epic),
    direction: item.position.direction,
    size: Number(item.position.size),
    level: Number(item.position.level),
    bid: Number(item.market.bid),
    offer: Number(item.market.offer),
    upl: Number(item.position.upl ?? 0),
    currency: String(item.position.currency || "USD"),
    stopLevel: item.position.stopLevel ? Number(item.position.stopLevel) : void 0,
    profitLevel: item.position.profitLevel ? Number(item.position.profitLevel) : void 0
  }));
}
function parseCapitalWorkingOrders(raw) {
  const list = raw?.workingOrders;
  if (!Array.isArray(list)) return [];
  return list.filter((item) => item.workingOrderData).map((item) => ({
    dealId: String(item.workingOrderData.dealId),
    epic: String(item.workingOrderData.epic),
    direction: item.workingOrderData.direction,
    orderSize: Number(item.workingOrderData.orderSize),
    orderLevel: Number(item.workingOrderData.orderLevel),
    type: String(item.workingOrderData.type),
    currencyCode: String(item.workingOrderData.currencyCode || "USD")
  }));
}
function getCacheKey(creds) {
  return `${creds.mode}:${creds.identifier}:${creds.apiKey.slice(0, 8)}`;
}
async function createCapitalSession(creds) {
  const key = getCacheKey(creds);
  const cooldownUntil = sessionCooldownByKey.get(key) ?? 0;
  if (Date.now() < cooldownUntil) {
    const secs = Math.max(1, Math.ceil((cooldownUntil - Date.now()) / 1e3));
    throw new Error(
      `Capital.com alcanz\xF3 l\xEDmite temporal de consultas; esperando ${secs}s para reconectar autom\xE1ticamente.`
    );
  }
  const baseUrl = getCapitalBaseUrl(creds.mode);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8e3);
  try {
    const res = await fetch(`${baseUrl}/api/v1/session`, {
      method: "POST",
      headers: {
        "X-CAP-API-KEY": creds.apiKey,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        identifier: creds.identifier,
        password: creds.apiPassword,
        encryptedPassword: false
      }),
      signal: controller.signal
    });
    const text = await res.text();
    let parsed = {};
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = {};
    }
    if (!res.ok) {
      const code = parsed.errorCode || `HTTP ${res.status}`;
      if (res.status === 429 || /too-many\.requests/i.test(code)) {
        sessionCooldownByKey.set(key, Date.now() + 35e3);
        throw new Error(
          `Capital.com ${creds.mode === "Paper" ? "Demo" : "Live"} alcanz\xF3 l\xEDmite temporal de consultas (${code}). Esperando 35s para reconectar autom\xE1ticamente.`
        );
      }
      throw new Error(
        `Capital.com ${creds.mode === "Paper" ? "Demo" : "Live"} rechaz\xF3 el inicio de sesi\xF3n (${code}). Verifica tu correo, API Key y contrase\xF1a de API.`
      );
    }
    const cst = res.headers.get("CST") || res.headers.get("cst") || "";
    const securityToken = res.headers.get("X-SECURITY-TOKEN") || res.headers.get("x-security-token") || "";
    if (!cst || !securityToken) {
      throw new Error("Capital.com no devolvi\xF3 los tokens de sesi\xF3n (CST / X-SECURITY-TOKEN).");
    }
    const now = Date.now();
    const session = {
      cst,
      securityToken,
      createdAt: now,
      expiresAt: now + 8 * 6e4
    };
    sessionCooldownByKey.delete(key);
    sessionCache.set(key, session);
    return session;
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new Error(
        `Tiempo de espera agotado conectando con Capital.com ${creds.mode === "Paper" ? "Demo" : "Live"}.`
      );
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
async function getActiveSession(creds, forceRefresh = false) {
  const key = getCacheKey(creds);
  const cached = sessionCache.get(key);
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    return cached;
  }
  const existing = inFlightSessionCache.get(key);
  if (existing) {
    return existing;
  }
  const pending = createCapitalSession(creds).finally(() => {
    inFlightSessionCache.delete(key);
  });
  inFlightSessionCache.set(key, pending);
  return pending;
}
async function capitalRequest(creds, path4, options = {}, retryOn401 = true) {
  const session = await getActiveSession(creds, false);
  const baseUrl = getCapitalBaseUrl(creds.mode);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8e3);
  try {
    const res = await fetch(`${baseUrl}${path4}`, {
      method: options.method ?? "GET",
      headers: {
        "X-CAP-API-KEY": creds.apiKey,
        CST: session.cst,
        "X-SECURITY-TOKEN": session.securityToken,
        ...options.body ? { "Content-Type": "application/json" } : {}
      },
      body: options.body ? JSON.stringify(options.body) : void 0,
      signal: controller.signal
    });
    if (res.status === 401 && retryOn401) {
      const key = getCacheKey(creds);
      const currentCached = sessionCache.get(key);
      if (!currentCached) {
        await getActiveSession(creds, true);
        return capitalRequest(creds, path4, options, false);
      }
      if (currentCached.cst !== session.cst) {
        return capitalRequest(creds, path4, options, false);
      }
      if (Date.now() - session.createdAt > 5e3) {
        sessionCache.delete(key);
        await getActiveSession(creds, true);
        return capitalRequest(creds, path4, options, false);
      }
    }
    const text = await res.text();
    let parsed = {};
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { errorCode: text };
    }
    if (!res.ok) {
      const errObj = parsed;
      const rawCode = String(errObj.errorCode || res.status);
      if (res.status === 429 || /too-many\.requests/i.test(rawCode)) {
        const key = getCacheKey(creds);
        sessionCooldownByKey.set(key, Math.max(sessionCooldownByKey.get(key) ?? 0, Date.now() + 15e3));
      }
      const translated = formatCapitalErrorMessage(rawCode);
      throw new Error(
        translated === rawCode ? `Capital.com ${creds.mode === "Paper" ? "Demo" : "Live"} error (${rawCode}).` : translated
      );
    }
    return parsed;
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new Error(`Tiempo de espera agotado en Capital.com ${creds.mode === "Paper" ? "Demo" : "Live"}.`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
async function fetchCapitalAccountSnapshot(creds) {
  const [accRaw, posRaw, ordRaw] = await Promise.all([
    capitalRequest(creds, "/api/v1/accounts"),
    capitalRequest(creds, "/api/v1/positions"),
    capitalRequest(creds, "/api/v1/workingorders")
  ]);
  return {
    accounts: parseCapitalAccounts(accRaw),
    positions: parseCapitalPositions(posRaw),
    workingOrders: parseCapitalWorkingOrders(ordRaw)
  };
}
async function fetchCapitalPrices(creds, appSymbol, timeframe, max = 160) {
  const epic = mapSymbolToCapitalEpic(appSymbol);
  if (!epic) return [];
  const resolution = mapTimeframeToCapitalResolution(timeframe);
  const raw = await capitalRequest(
    creds,
    `/api/v1/prices/${encodeURIComponent(epic)}?resolution=${resolution}&max=${max}`
  );
  return parseCapitalPrices(raw);
}
async function fetchCapitalMarketsQuotes(creds) {
  const allEpics = Object.values(EPIC_MAP);
  const byEpic = /* @__PURE__ */ new Map();
  try {
    const raw = await capitalRequest(
      creds,
      `/api/v1/markets?epics=${encodeURIComponent(allEpics.join(","))}`
    );
    for (const q of parseCapitalMarketsQuotes(raw)) {
      byEpic.set(q.epic, q);
    }
  } catch {
  }
  const missingEpics = allEpics.filter((epic) => !byEpic.has(epic));
  if (missingEpics.length > 0) {
    const settled = await Promise.allSettled(
      missingEpics.map(async (epic) => {
        const raw = await capitalRequest(creds, `/api/v1/markets/${encodeURIComponent(epic)}`);
        return parseCapitalSingleMarketQuote(epic, raw);
      })
    );
    for (const res of settled) {
      if (res.status === "fulfilled" && res.value) {
        byEpic.set(res.value.epic, res.value);
      }
    }
  }
  return Array.from(byEpic.values());
}
function computeCapitalOrderQuantity(symbol, price, amountUsd) {
  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(amountUsd) || amountUsd <= 0) {
    return 0;
  }
  const upper = symbol.toUpperCase();
  if (upper === "USD/JPY") {
    return Math.max(100, Math.round(amountUsd));
  }
  if (upper === "EUR/USD" || upper === "GBP/USD") {
    return Math.max(100, Math.round(amountUsd / price));
  }
  const raw = amountUsd / price;
  if (price >= 1e4) return Math.max(1e-3, Number(raw.toFixed(4)));
  if (price >= 2e3) return Math.max(5e-3, Number(raw.toFixed(4)));
  if (price >= 20) return Math.max(0.01, Number(raw.toFixed(3)));
  return Math.max(0.5, Number(raw.toFixed(2)));
}
async function placeCapitalOrder(creds, input) {
  const epic = mapSymbolToCapitalEpic(input.appSymbol);
  if (!epic) {
    throw new Error(`No se encontr\xF3 s\xEDmbolo (epic) en Capital.com para ${input.appSymbol}.`);
  }
  let liveBid = 0;
  let liveOffer = 0;
  let minDist = 0;
  let minDealSize = 0;
  let decimals = input.appSymbol === "EUR/USD" || input.appSymbol === "GBP/USD" ? 4 : input.appSymbol === "USD/JPY" ? 3 : 2;
  let marketStatus = "TRADEABLE";
  try {
    const info = await capitalRequest(
      creds,
      `/api/v1/markets/${encodeURIComponent(epic)}`
    );
    liveBid = Number(info.snapshot?.bid || 0);
    liveOffer = Number(info.snapshot?.offer || 0);
    marketStatus = String(info.snapshot?.marketStatus || "TRADEABLE");
    if (info.snapshot?.decimalPlacesFactor && info.snapshot.decimalPlacesFactor >= 1e3) {
      decimals = 4;
    }
    const ruleVal = Number(info.dealingRules?.minStopOrProfitDistance?.value || 0);
    const ruleUnit = info.dealingRules?.minStopOrProfitDistance?.unit;
    const mid = liveBid > 0 && liveOffer > 0 ? (liveBid + liveOffer) / 2 : 0;
    if (ruleVal > 0) {
      minDist = ruleUnit === "PERCENTAGE" && mid > 0 ? mid * ruleVal / 100 : ruleVal;
    }
    const dealMin = Number(info.dealingRules?.minDealSize?.value || 0);
    if (Number.isFinite(dealMin) && dealMin > 0) {
      minDealSize = dealMin;
    }
  } catch {
  }
  if (input.orderType === "MARKET" && marketStatus === "CLOSED") {
    throw new Error(formatCapitalErrorMessage("error.market.closed", { epic, side: input.side }));
  }
  const refPrice = input.orderType === "MARKET" ? input.side === "BUY" ? liveOffer || liveBid : liveBid || liveOffer : Number(input.limitPrice) || liveOffer || liveBid;
  let orderSize = Number(input.quantity.toFixed(4));
  if (minDealSize > 0 && orderSize < minDealSize) {
    const estUsdNotional = input.appSymbol.endsWith("/JPY") ? minDealSize : minDealSize * refPrice;
    if (refPrice > 0 && estUsdNotional <= 2500) {
      orderSize = minDealSize;
    } else {
      throw new Error(`El tama\xF1o m\xEDnimo en Capital.com para ${epic} es ${minDealSize}.`);
    }
  }
  const { stopLevel, profitLevel } = refPrice > 0 ? normalizeCapitalOrderLevels({
    side: input.side,
    referencePrice: refPrice,
    minStopDistance: minDist,
    stopLoss: input.stopLoss,
    takeProfit: input.takeProfit,
    decimals
  }) : { stopLevel: input.stopLoss, profitLevel: input.takeProfit };
  if (input.orderType === "MARKET") {
    const body2 = {
      epic,
      direction: input.side,
      size: orderSize
    };
    if (stopLevel && stopLevel > 0) body2.stopLevel = stopLevel;
    if (profitLevel && profitLevel > 0) body2.profitLevel = profitLevel;
    const res2 = await capitalRequest(creds, "/api/v1/positions", {
      method: "POST",
      body: body2
    });
    return {
      dealReference: res2.dealReference || "OK",
      epic,
      direction: input.side,
      size: orderSize,
      orderType: "MARKET",
      referencePrice: refPrice > 0 ? refPrice : void 0,
      executedPrice: refPrice > 0 ? refPrice : void 0,
      bid: liveBid > 0 ? liveBid : void 0,
      offer: liveOffer > 0 ? liveOffer : void 0,
      spread: liveBid > 0 && liveOffer >= liveBid ? Number((liveOffer - liveBid).toFixed(6)) : void 0
    };
  }
  if (!input.limitPrice || input.limitPrice <= 0) {
    throw new Error("Ingresa un precio objetivo v\xE1lido para orden L\xEDmite/Stop en Capital.com.");
  }
  const body = {
    epic,
    direction: input.side,
    size: Number(input.quantity.toFixed(4)),
    level: input.limitPrice,
    type: input.orderType === "STOP" ? "STOP" : "LIMIT"
  };
  if (stopLevel && stopLevel > 0) body.stopLevel = stopLevel;
  if (profitLevel && profitLevel > 0) body.profitLevel = profitLevel;
  const res = await capitalRequest(creds, "/api/v1/workingorders", {
    method: "POST",
    body
  });
  return {
    dealReference: res.dealReference || "OK",
    epic,
    direction: input.side,
    size: Number(input.quantity.toFixed(4)),
    orderType: input.orderType,
    referencePrice: refPrice > 0 ? refPrice : void 0,
    executedPrice: input.limitPrice,
    bid: liveBid > 0 ? liveBid : void 0,
    offer: liveOffer > 0 ? liveOffer : void 0,
    spread: liveBid > 0 && liveOffer >= liveBid ? Number((liveOffer - liveBid).toFixed(6)) : void 0
  };
}
async function closeCapitalPosition(creds, dealId) {
  await capitalRequest(creds, `/api/v1/positions/${encodeURIComponent(dealId)}`, {
    method: "DELETE"
  });
}
async function cancelCapitalWorkingOrder(creds, dealId) {
  await capitalRequest(creds, `/api/v1/workingorders/${encodeURIComponent(dealId)}`, {
    method: "DELETE"
  });
}
async function fetchCapitalLiveQuoteMetadata(creds, appSymbol) {
  const epic = mapSymbolToCapitalEpic(appSymbol);
  if (!epic) return null;
  try {
    const info = await capitalRequest(
      creds,
      `/api/v1/markets/${encodeURIComponent(epic)}`
    );
    const bid = Number(info.snapshot?.bid || 0);
    const offer = Number(info.snapshot?.offer || 0);
    const spread = bid > 0 && offer >= bid ? Number((offer - bid).toFixed(6)) : 0;
    const minDealSize = Number(info.dealingRules?.minDealSize?.value || 0);
    return {
      epic,
      bid,
      offer,
      spread,
      minDealSize: Number.isFinite(minDealSize) && minDealSize > 0 ? minDealSize : 0,
      marketStatus: String(info.snapshot?.marketStatus || "TRADEABLE")
    };
  } catch {
    return null;
  }
}
var CapitalBrokerClient = class {
  constructor(creds) {
    this.creds = creds;
  }
  authenticate(forceRefresh = false) {
    return getActiveSession(this.creds, forceRefresh);
  }
  isRateLimited() {
    return isCapitalInRateLimitCooldown(this.creds);
  }
  getAccountSnapshot() {
    return fetchCapitalAccountSnapshot(this.creds);
  }
  getMarketQuotes() {
    return fetchCapitalMarketsQuotes(this.creds);
  }
  getLiveQuoteMetadata(appSymbol) {
    return fetchCapitalLiveQuoteMetadata(this.creds, appSymbol);
  }
  getHistoricalPrices(appSymbol, timeframe, max = 160) {
    return fetchCapitalPrices(this.creds, appSymbol, timeframe, max);
  }
  placeOrder(input) {
    return placeCapitalOrder(this.creds, input);
  }
  closePosition(dealId) {
    return closeCapitalPosition(this.creds, dealId);
  }
  cancelWorkingOrder(dealId) {
    return cancelCapitalWorkingOrder(this.creds, dealId);
  }
};

// src/utils/quantMetrics.ts
var DEFAULT_INITIAL_EQUITY = 1e4;
var DEFAULT_PERIODS_PER_YEAR = 252;
var DEFAULT_MC_ITERATIONS = 500;
var DEFAULT_CONFIDENCE = 0.95;
function round3(value, decimals = 4) {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}
function createSeededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = state + 1831565813 >>> 0;
    let t = Math.imul(state ^ state >>> 15, 1 | state);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const clamped = Math.min(1, Math.max(0, p));
  const idx = (sorted.length - 1) * clamped;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  const weight = idx - lo;
  return sorted[lo] * (1 - weight) + sorted[hi] * weight;
}
function resolveNetPnl(trade) {
  if (Number.isFinite(trade.netPnl)) return trade.netPnl;
  return (Number.isFinite(trade.grossPnl) ? trade.grossPnl : 0) - (Number.isFinite(trade.costs) ? trade.costs : 0);
}
function buildEquityCurve(trades, initialEquity = DEFAULT_INITIAL_EQUITY) {
  const safeInitial = initialEquity > 0 ? initialEquity : DEFAULT_INITIAL_EQUITY;
  const ordered = [...trades].sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
  );
  let equity = safeInitial;
  let peak = safeInitial;
  const curve = [
    {
      index: 0,
      timestamp: ordered[0]?.timestamp ?? (/* @__PURE__ */ new Date(0)).toISOString(),
      equity: round3(equity, 2),
      drawdownAbs: 0,
      drawdownPct: 0
    }
  ];
  ordered.forEach((trade, idx) => {
    equity += resolveNetPnl(trade);
    if (equity > peak) peak = equity;
    const drawdownAbs = Math.max(0, peak - equity);
    const drawdownPct = peak > 0 ? drawdownAbs / peak * 100 : 0;
    curve.push({
      index: idx + 1,
      timestamp: trade.timestamp,
      equity: round3(equity, 2),
      drawdownAbs: round3(drawdownAbs, 2),
      drawdownPct: round3(drawdownPct, 2),
      tradeId: trade.id
    });
  });
  return curve;
}
function calculateWinRate(trades) {
  let winningTrades = 0;
  let losingTrades = 0;
  let breakevenTrades = 0;
  for (const trade of trades) {
    const net = resolveNetPnl(trade);
    if (net > 0) winningTrades += 1;
    else if (net < 0) losingTrades += 1;
    else breakevenTrades += 1;
  }
  const total = trades.length;
  return {
    winningTrades,
    losingTrades,
    breakevenTrades,
    winRatePct: total > 0 ? round3(winningTrades / total * 100, 2) : 0
  };
}
function calculateProfitFactor(trades) {
  let grossProfit = 0;
  let grossLoss = 0;
  for (const trade of trades) {
    const net = resolveNetPnl(trade);
    if (net > 0) grossProfit += net;
    else if (net < 0) grossLoss += Math.abs(net);
  }
  const profitFactor = grossLoss > 0 ? round3(grossProfit / grossLoss, 2) : grossProfit > 0 ? null : 0;
  return {
    grossProfit: round3(grossProfit, 2),
    grossLoss: round3(grossLoss, 2),
    profitFactor
  };
}
function calculateExpectancy(trades, initialEquity = DEFAULT_INITIAL_EQUITY) {
  if (trades.length === 0) {
    return {
      expectancy: 0,
      expectancyPct: 0,
      averageWin: 0,
      averageLoss: 0,
      payoffRatio: 0
    };
  }
  const wins = [];
  const losses = [];
  let totalNet = 0;
  for (const trade of trades) {
    const net = resolveNetPnl(trade);
    totalNet += net;
    if (net > 0) wins.push(net);
    else if (net < 0) losses.push(Math.abs(net));
  }
  const averageWin = wins.length > 0 ? wins.reduce((s, v) => s + v, 0) / wins.length : 0;
  const averageLoss = losses.length > 0 ? losses.reduce((s, v) => s + v, 0) / losses.length : 0;
  const winProb = wins.length / trades.length;
  const lossProb = losses.length / trades.length;
  const expectancy = winProb * averageWin - lossProb * averageLoss;
  const safeCheck = totalNet / trades.length;
  const finalExpectancy = Number.isFinite(expectancy) ? expectancy : safeCheck;
  const baseEquity = initialEquity > 0 ? initialEquity : DEFAULT_INITIAL_EQUITY;
  return {
    expectancy: round3(finalExpectancy, 2),
    expectancyPct: round3(finalExpectancy / baseEquity * 100, 4),
    averageWin: round3(averageWin, 2),
    averageLoss: round3(averageLoss, 2),
    payoffRatio: averageLoss > 0 ? round3(averageWin / averageLoss, 2) : averageWin > 0 ? null : 0
  };
}
function calculateMaxDrawdown(equityCurve) {
  if (equityCurve.length === 0) {
    return { maxDrawdownAbs: 0, maxDrawdownPct: 0 };
  }
  let peak = equityCurve[0].equity;
  let maxDrawdownAbs = 0;
  let maxDrawdownPct = 0;
  for (const point of equityCurve) {
    if (point.equity > peak) peak = point.equity;
    const ddAbs = Math.max(0, peak - point.equity);
    const ddPct = peak > 0 ? ddAbs / peak * 100 : 0;
    if (ddAbs > maxDrawdownAbs) maxDrawdownAbs = ddAbs;
    if (ddPct > maxDrawdownPct) maxDrawdownPct = ddPct;
  }
  return {
    maxDrawdownAbs: round3(maxDrawdownAbs, 2),
    maxDrawdownPct: round3(maxDrawdownPct, 2)
  };
}
function extractPeriodicReturns(equityCurve) {
  const returns = [];
  for (let i = 1; i < equityCurve.length; i += 1) {
    const prev = equityCurve[i - 1].equity;
    const curr = equityCurve[i].equity;
    if (prev > 0) {
      returns.push((curr - prev) / prev);
    }
  }
  return returns;
}
function calculateSharpeRatio(returns, riskFreeRateAnnual = 0, periodsPerYear = DEFAULT_PERIODS_PER_YEAR) {
  if (returns.length < 2) return 0;
  const rfPerPeriod = riskFreeRateAnnual / periodsPerYear;
  const excess = returns.map((r) => r - rfPerPeriod);
  const mean = excess.reduce((sum, r) => sum + r, 0) / excess.length;
  const variance = excess.reduce((sum, r) => sum + (r - mean) ** 2, 0) / (excess.length - 1);
  const stdDev = Math.sqrt(variance);
  if (stdDev === 0) return 0;
  return round3(mean / stdDev * Math.sqrt(periodsPerYear), 2);
}
function calculateSortinoRatio(returns, riskFreeRateAnnual = 0, periodsPerYear = DEFAULT_PERIODS_PER_YEAR) {
  if (returns.length < 2) return 0;
  const rfPerPeriod = riskFreeRateAnnual / periodsPerYear;
  const excess = returns.map((r) => r - rfPerPeriod);
  const mean = excess.reduce((sum, r) => sum + r, 0) / excess.length;
  const downsideSquares = excess.map((r) => r < 0 ? r * r : 0);
  const downsideVariance = downsideSquares.reduce((sum, v) => sum + v, 0) / excess.length;
  const downsideDeviation = Math.sqrt(downsideVariance);
  if (downsideDeviation === 0) {
    return mean > 0 ? round3(mean * Math.sqrt(periodsPerYear) * 10, 2) : 0;
  }
  return round3(mean / downsideDeviation * Math.sqrt(periodsPerYear), 2);
}
function runMonteCarloSimulation(trades, initialEquity = DEFAULT_INITIAL_EQUITY, config = {}) {
  const iterations = Math.max(50, Math.min(5e3, Math.floor(config.iterations ?? DEFAULT_MC_ITERATIONS)));
  const confidenceLevel = config.confidenceLevel ?? DEFAULT_CONFIDENCE;
  const safeInitial = initialEquity > 0 ? initialEquity : DEFAULT_INITIAL_EQUITY;
  if (trades.length === 0) {
    return {
      iterations,
      confidenceLevel,
      medianDrawdownPct: 0,
      medianDrawdownAbs: 0,
      p95DrawdownPct: 0,
      p95DrawdownAbs: 0,
      worstDrawdownPct: 0,
      worstDrawdownAbs: 0,
      medianFinalEquity: round3(safeInitial, 2),
      p05FinalEquity: round3(safeInitial, 2),
      p95FinalEquity: round3(safeInitial, 2),
      sampleCurves: [[round3(safeInitial, 2)]]
    };
  }
  const pnlList = trades.map(resolveNetPnl);
  const rng = typeof config.seed === "number" ? createSeededRandom(config.seed) : Math.random;
  const ddPcts = [];
  const ddAbsList = [];
  const finalEquities = [];
  const sampleCurves = [];
  const maxSampleCurves = 12;
  for (let i = 0; i < iterations; i += 1) {
    const shuffled = pnlList.slice();
    for (let j = shuffled.length - 1; j > 0; j -= 1) {
      const k = Math.floor(rng() * (j + 1));
      const tmp = shuffled[j];
      shuffled[j] = shuffled[k];
      shuffled[k] = tmp;
    }
    let equity = safeInitial;
    let peak = safeInitial;
    let maxDdAbs = 0;
    let maxDdPct = 0;
    const captureCurve = i < maxSampleCurves;
    const curve = captureCurve ? [round3(equity, 2)] : [];
    for (let t = 0; t < shuffled.length; t += 1) {
      equity += shuffled[t];
      if (equity > peak) peak = equity;
      const ddAbs = Math.max(0, peak - equity);
      const ddPct = peak > 0 ? ddAbs / peak * 100 : 0;
      if (ddAbs > maxDdAbs) maxDdAbs = ddAbs;
      if (ddPct > maxDdPct) maxDdPct = ddPct;
      if (captureCurve) curve.push(round3(equity, 2));
    }
    ddPcts.push(maxDdPct);
    ddAbsList.push(maxDdAbs);
    finalEquities.push(equity);
    if (captureCurve) sampleCurves.push(curve);
  }
  ddPcts.sort((a, b) => a - b);
  ddAbsList.sort((a, b) => a - b);
  finalEquities.sort((a, b) => a - b);
  return {
    iterations,
    confidenceLevel,
    medianDrawdownPct: round3(percentile(ddPcts, 0.5), 2),
    medianDrawdownAbs: round3(percentile(ddAbsList, 0.5), 2),
    p95DrawdownPct: round3(percentile(ddPcts, confidenceLevel), 2),
    p95DrawdownAbs: round3(percentile(ddAbsList, confidenceLevel), 2),
    worstDrawdownPct: round3(ddPcts[ddPcts.length - 1] ?? 0, 2),
    worstDrawdownAbs: round3(ddAbsList[ddAbsList.length - 1] ?? 0, 2),
    medianFinalEquity: round3(percentile(finalEquities, 0.5), 2),
    p05FinalEquity: round3(percentile(finalEquities, 1 - confidenceLevel), 2),
    p95FinalEquity: round3(percentile(finalEquities, confidenceLevel), 2),
    sampleCurves
  };
}
function calculateQuantMetrics(trades, config = {}) {
  const initialEquity = typeof config.initialEquity === "number" && config.initialEquity > 0 ? config.initialEquity : DEFAULT_INITIAL_EQUITY;
  const riskFreeRateAnnual = config.riskFreeRateAnnual ?? 0;
  const periodsPerYear = config.periodsPerYear ?? DEFAULT_PERIODS_PER_YEAR;
  const equityCurve = buildEquityCurve(trades, initialEquity);
  const finalEquity = equityCurve[equityCurve.length - 1]?.equity ?? initialEquity;
  const totalCosts = trades.reduce((sum, t) => sum + (Number.isFinite(t.costs) ? t.costs : 0), 0);
  const netProfit = trades.reduce((sum, t) => sum + resolveNetPnl(t), 0);
  const { winningTrades, losingTrades, breakevenTrades, winRatePct } = calculateWinRate(trades);
  const { grossProfit, grossLoss, profitFactor } = calculateProfitFactor(trades);
  const { expectancy, expectancyPct, averageWin, averageLoss, payoffRatio } = calculateExpectancy(
    trades,
    initialEquity
  );
  const { maxDrawdownAbs, maxDrawdownPct } = calculateMaxDrawdown(equityCurve);
  const returns = extractPeriodicReturns(equityCurve);
  const sharpeRatio = calculateSharpeRatio(returns, riskFreeRateAnnual, periodsPerYear);
  const sortinoRatio = calculateSortinoRatio(returns, riskFreeRateAnnual, periodsPerYear);
  const monteCarlo = runMonteCarloSimulation(trades, initialEquity, {
    iterations: config.monteCarloIterations ?? DEFAULT_MC_ITERATIONS,
    seed: config.monteCarloSeed ?? 42,
    confidenceLevel: DEFAULT_CONFIDENCE
  });
  return {
    totalTrades: trades.length,
    winningTrades,
    losingTrades,
    breakevenTrades,
    winRatePct,
    grossProfit,
    grossLoss,
    totalCosts: round3(totalCosts, 2),
    netProfit: round3(netProfit, 2),
    profitFactor,
    expectancy,
    expectancyPct,
    averageWin,
    averageLoss,
    payoffRatio,
    maxDrawdownAbs,
    maxDrawdownPct,
    sharpeRatio,
    sortinoRatio,
    initialEquity: round3(initialEquity, 2),
    finalEquity: round3(finalEquity, 2),
    returnPct: round3((finalEquity - initialEquity) / initialEquity * 100, 2),
    equityCurve,
    monteCarlo
  };
}
function transactionsToQuantTrades(transactions) {
  const closed = [];
  for (const tx of transactions) {
    if (typeof tx.pnl !== "number" || !Number.isFinite(tx.pnl)) continue;
    const isBuySide = tx.type.toUpperCase().includes("BUY") || tx.type.toUpperCase().includes("COMPRA") || tx.type.toUpperCase().includes("COVER");
    const costs = Number.isFinite(tx.fee) && tx.fee >= 0 ? tx.fee : 0;
    const grossPnl = tx.pnl + costs;
    const tsIso = typeof tx.timestamp === "number" ? new Date(tx.timestamp).toISOString() : String(tx.timestamp);
    closed.push({
      id: tx.id,
      symbol: tx.symbol,
      side: isBuySide ? "BUY" : "SELL",
      quantity: Math.abs(tx.quantity),
      entryPrice: tx.price,
      exitPrice: tx.price,
      grossPnl: round3(grossPnl, 4),
      costs: round3(costs, 4),
      netPnl: round3(tx.pnl, 4),
      timestamp: tsIso
    });
  }
  return closed.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
}
var DEMO_SAMPLE_TRADES = [
  { id: "sim-1", symbol: "EUR/USD", side: "BUY", quantity: 1e3, entryPrice: 1.082, exitPrice: 1.0855, grossPnl: 3.5, costs: 0.3, netPnl: 3.2, spreadPct: 0.02, timestamp: "2026-11-01T10:15:00Z" },
  { id: "sim-2", symbol: "GBP/USD", side: "SELL", quantity: 1e3, entryPrice: 1.269, exitPrice: 1.271, grossPnl: -2, costs: 0.35, netPnl: -2.35, spreadPct: 0.03, timestamp: "2026-11-02T14:20:00Z" },
  { id: "sim-3", symbol: "USD/JPY", side: "BUY", quantity: 1e3, entryPrice: 152.1, exitPrice: 152.9, grossPnl: 5.2, costs: 0.4, netPnl: 4.8, spreadPct: 0.02, timestamp: "2026-11-03T09:40:00Z" },
  { id: "sim-4", symbol: "XAU/USD", side: "BUY", quantity: 1, entryPrice: 2678, exitPrice: 2684.5, grossPnl: 6.5, costs: 0.65, netPnl: 5.85, spreadPct: 0.04, timestamp: "2026-11-04T16:10:00Z" },
  { id: "sim-5", symbol: "EUR/USD", side: "SELL", quantity: 1e3, entryPrice: 1.089, exitPrice: 1.0908, grossPnl: -1.8, costs: 0.3, netPnl: -2.1, spreadPct: 0.02, timestamp: "2026-11-05T11:05:00Z" },
  { id: "sim-6", symbol: "GBP/USD", side: "BUY", quantity: 1e3, entryPrice: 1.264, exitPrice: 1.2682, grossPnl: 4.2, costs: 0.35, netPnl: 3.85, spreadPct: 0.03, timestamp: "2026-11-06T13:30:00Z" },
  { id: "sim-7", symbol: "USD/JPY", side: "SELL", quantity: 1e3, entryPrice: 153.4, exitPrice: 153.68, grossPnl: -1.9, costs: 0.35, netPnl: -2.25, spreadPct: 0.02, timestamp: "2026-11-07T08:50:00Z" },
  { id: "sim-8", symbol: "XAU/USD", side: "SELL", quantity: 1, entryPrice: 2691, exitPrice: 2686, grossPnl: 5, costs: 0.65, netPnl: 4.35, spreadPct: 0.04, timestamp: "2026-11-08T15:00:00Z" },
  { id: "sim-9", symbol: "EUR/USD", side: "BUY", quantity: 1e3, entryPrice: 1.081, exitPrice: 1.0838, grossPnl: 2.8, costs: 0.3, netPnl: 2.5, spreadPct: 0.02, timestamp: "2026-11-09T10:00:00Z" },
  { id: "sim-10", symbol: "GBP/USD", side: "SELL", quantity: 1e3, entryPrice: 1.272, exitPrice: 1.2742, grossPnl: -2.2, costs: 0.35, netPnl: -2.55, spreadPct: 0.03, timestamp: "2026-11-10T17:15:00Z" },
  { id: "sim-11", symbol: "USD/JPY", side: "BUY", quantity: 1e3, entryPrice: 151.8, exitPrice: 152.55, grossPnl: 4.9, costs: 0.4, netPnl: 4.5, spreadPct: 0.02, timestamp: "2026-11-11T12:20:00Z" },
  { id: "sim-12", symbol: "XAU/USD", side: "BUY", quantity: 1, entryPrice: 2672, exitPrice: 2670.3, grossPnl: -1.7, costs: 0.65, netPnl: -2.35, spreadPct: 0.04, timestamp: "2026-11-12T14:45:00Z" },
  { id: "sim-13", symbol: "EUR/USD", side: "BUY", quantity: 1e3, entryPrice: 1.079, exitPrice: 1.0842, grossPnl: 5.2, costs: 0.3, netPnl: 4.9, spreadPct: 0.02, timestamp: "2026-11-13T09:10:00Z" },
  { id: "sim-14", symbol: "GBP/USD", side: "BUY", quantity: 1e3, entryPrice: 1.261, exitPrice: 1.2649, grossPnl: 3.9, costs: 0.35, netPnl: 3.55, spreadPct: 0.03, timestamp: "2026-11-14T11:55:00Z" },
  { id: "sim-15", symbol: "USD/JPY", side: "SELL", quantity: 1e3, entryPrice: 154, exitPrice: 153.45, grossPnl: 3.6, costs: 0.35, netPnl: 3.25, spreadPct: 0.02, timestamp: "2026-11-15T16:30:00Z" },
  { id: "sim-16", symbol: "XAU/USD", side: "BUY", quantity: 1, entryPrice: 2681, exitPrice: 2688.2, grossPnl: 7.2, costs: 0.65, netPnl: 6.55, spreadPct: 0.04, timestamp: "2026-11-16T13:15:00Z" },
  { id: "sim-17", symbol: "EUR/USD", side: "SELL", quantity: 1e3, entryPrice: 1.088, exitPrice: 1.0894, grossPnl: -1.4, costs: 0.3, netPnl: -1.7, spreadPct: 0.02, timestamp: "2026-11-17T10:35:00Z" },
  { id: "sim-18", symbol: "GBP/USD", side: "SELL", quantity: 1e3, entryPrice: 1.275, exitPrice: 1.2705, grossPnl: 4.5, costs: 0.35, netPnl: 4.15, spreadPct: 0.03, timestamp: "2026-11-18T15:25:00Z" }
];

// server/push.ts
import fs3 from "node:fs";
import os3 from "node:os";
import path3 from "node:path";
import * as webpush from "web-push";
var DATA_DIR2 = process.env.VERCEL ? path3.join(os3.tmpdir(), "vertice-bursatil-data") : path3.resolve(process.cwd(), ".data");
var VAPID_FILE = path3.join(DATA_DIR2, ".vapid-keys.json");
var cachedKeys = null;
var configured = false;
function loadOrCreateVapidKeys() {
  if (cachedKeys) return cachedKeys;
  const envPub = process.env.VAPID_PUBLIC_KEY?.trim();
  const envPriv = process.env.VAPID_PRIVATE_KEY?.trim();
  if (envPub && envPriv) {
    cachedKeys = { publicKey: envPub, privateKey: envPriv };
    return cachedKeys;
  }
  try {
    if (fs3.existsSync(VAPID_FILE)) {
      const parsed = JSON.parse(fs3.readFileSync(VAPID_FILE, "utf8"));
      if (parsed.publicKey && parsed.privateKey) {
        cachedKeys = { publicKey: parsed.publicKey, privateKey: parsed.privateKey };
        return cachedKeys;
      }
    }
  } catch {
  }
  const generated = webpush.generateVAPIDKeys();
  cachedKeys = {
    publicKey: generated.publicKey,
    privateKey: generated.privateKey
  };
  try {
    if (!fs3.existsSync(DATA_DIR2)) {
      fs3.mkdirSync(DATA_DIR2, { recursive: true });
    }
    fs3.writeFileSync(VAPID_FILE, JSON.stringify(cachedKeys, null, 2), { mode: 384 });
  } catch {
  }
  return cachedKeys;
}
function ensureConfigured() {
  const keys = loadOrCreateVapidKeys();
  if (!configured) {
    webpush.setVapidDetails(
      "mailto:notificaciones@verticebursatil.io",
      keys.publicKey,
      keys.privateKey
    );
    configured = true;
  }
  return keys;
}
function getVapidPublicKey() {
  return ensureConfigured().publicKey;
}
function isValidPushSubscription(input) {
  if (!input || typeof input !== "object") return false;
  const sub = input;
  if (typeof sub.endpoint !== "string" || !sub.endpoint.trim()) return false;
  try {
    const parsedUrl = new URL(sub.endpoint);
    if (parsedUrl.protocol !== "https:" && parsedUrl.hostname !== "localhost") {
      return false;
    }
  } catch {
    return false;
  }
  if (!sub.keys || typeof sub.keys !== "object") return false;
  if (typeof sub.keys.p256dh !== "string" || sub.keys.p256dh.trim().length < 16) return false;
  if (typeof sub.keys.auth !== "string" || sub.keys.auth.trim().length < 8) return false;
  return true;
}
async function sendPushNotificationToSubscriptions(subscriptions, payload) {
  if (!subscriptions || subscriptions.length === 0) {
    return { sent: 0, expiredEndpoints: [] };
  }
  ensureConfigured();
  const body = JSON.stringify({
    id: payload.id,
    title: payload.title,
    message: payload.message,
    symbol: payload.symbol,
    severity: payload.severity ?? "info",
    url: payload.url || (payload.symbol ? `/?symbol=${encodeURIComponent(payload.symbol)}` : "/")
  });
  let sent = 0;
  const expiredEndpoints = [];
  await Promise.all(
    subscriptions.map(async (sub) => {
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: {
              p256dh: sub.keys.p256dh,
              auth: sub.keys.auth
            }
          },
          body,
          { TTL: 60 }
        );
        sent += 1;
      } catch (err) {
        const statusCode = err?.statusCode;
        if (statusCode === 404 || statusCode === 410) {
          expiredEndpoints.push(sub.endpoint);
        }
      }
    })
  );
  return { sent, expiredEndpoints };
}

// src/lib/backtest.ts
function runBacktest(candles, config) {
  const emptyResult = {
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
    trades: []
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
  const trades = [];
  const equityCurve = [];
  const periodicReturns = [];
  let prevEquity = config.initialCapital;
  const commissionRate = Math.max(0, config.commissionPct) / 100;
  const sizeFraction = Math.min(1, Math.max(0.05, config.positionSizePct / 100));
  for (let i = 1; i < candles.length; i++) {
    const candle = candles[i];
    const price = candle.close;
    if (positionQty > 0) {
      const stopPrice = entryPrice * (1 - config.stopLossPct / 100);
      const targetPrice = entryPrice * (1 + config.takeProfitPct / 100);
      let exitReason = null;
      let execPrice = price;
      if (config.stopLossPct > 0 && candle.low <= stopPrice) {
        exitReason = "Stop-Loss alcanzado";
        execPrice = stopPrice;
      } else if (config.takeProfitPct > 0 && candle.high >= targetPrice) {
        exitReason = "Take-Profit alcanzado";
        execPrice = targetPrice;
      } else {
        const shouldSell = evaluateExitSignal(config.strategy, i, closes, ema20, ema50, rsi14, macd, bollinger);
        if (shouldSell) {
          exitReason = "Se\xF1al t\xE9cnica de salida";
          execPrice = price;
        }
      }
      if (exitReason) {
        const grossProceeds = positionQty * execPrice;
        const fee = grossProceeds * commissionRate;
        const netProceeds = grossProceeds - fee;
        const entryCost = positionQty * entryPrice * (1 + commissionRate);
        const pnl = netProceeds - entryCost;
        const returnPct = entryCost > 0 ? pnl / entryCost * 100 : 0;
        cash += netProceeds;
        trades.push({
          id: trades.length + 1,
          entryTime,
          exitTime: candle.time,
          side: "LONG",
          entryPrice,
          exitPrice: execPrice,
          quantity: positionQty,
          pnl: Number(pnl.toFixed(2)),
          returnPct: Number(returnPct.toFixed(2)),
          reason: exitReason
        });
        positionQty = 0;
        entryPrice = 0;
      }
    }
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
    const drawdownPct = peakEquity > 0 ? (peakEquity - equity) / peakEquity * 100 : 0;
    if (drawdownPct > maxDrawdownPct) maxDrawdownPct = drawdownPct;
    if (prevEquity > 0) {
      periodicReturns.push((equity - prevEquity) / prevEquity);
    }
    prevEquity = equity;
    equityCurve.push({
      time: candle.time,
      equity: Number(equity.toFixed(2)),
      drawdownPct: Number(drawdownPct.toFixed(2))
    });
  }
  const lastCandle = candles[candles.length - 1];
  if (positionQty > 0) {
    const grossProceeds = positionQty * lastCandle.close;
    const fee = grossProceeds * commissionRate;
    const netProceeds = grossProceeds - fee;
    const entryCost = positionQty * entryPrice * (1 + commissionRate);
    const pnl = netProceeds - entryCost;
    const returnPct = entryCost > 0 ? pnl / entryCost * 100 : 0;
    cash += netProceeds;
    trades.push({
      id: trades.length + 1,
      entryTime,
      exitTime: lastCandle.time,
      side: "LONG",
      entryPrice,
      exitPrice: lastCandle.close,
      quantity: positionQty,
      pnl: Number(pnl.toFixed(2)),
      returnPct: Number(returnPct.toFixed(2)),
      reason: "Cierre al final del periodo"
    });
  }
  const finalEquity = Number(cash.toFixed(2));
  const totalReturnPct = Number(((finalEquity - config.initialCapital) / config.initialCapital * 100).toFixed(2));
  const winningTrades = trades.filter((t) => t.pnl > 0).length;
  const losingTrades = trades.filter((t) => t.pnl <= 0).length;
  const winRatePct = trades.length > 0 ? Number((winningTrades / trades.length * 100).toFixed(1)) : 0;
  const grossProfit = trades.filter((t) => t.pnl > 0).reduce((acc, t) => acc + t.pnl, 0);
  const grossLoss = Math.abs(trades.filter((t) => t.pnl < 0).reduce((acc, t) => acc + t.pnl, 0));
  const profitFactor = grossLoss > 0 ? Number((grossProfit / grossLoss).toFixed(2)) : grossProfit > 0 ? 3.5 : 0;
  const avgRet = periodicReturns.length > 0 ? periodicReturns.reduce((a, b) => a + b, 0) / periodicReturns.length : 0;
  const stdRet = periodicReturns.length > 1 ? Math.sqrt(
    periodicReturns.reduce((acc, r) => acc + (r - avgRet) ** 2, 0) / (periodicReturns.length - 1)
  ) : 0;
  const sharpeRatio = stdRet > 0 ? Number((avgRet / stdRet * Math.sqrt(252)).toFixed(2)) : 0;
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
    trades
  };
}
function evaluateEntrySignal(strategy, i, closes, ema20, ema50, rsi14, macd, bollinger) {
  if (strategy === "ema_crossover") {
    const e20 = ema20[i];
    const e50 = ema50[i];
    const pe20 = ema20[i - 1];
    const pe50 = ema50[i - 1];
    return e20 !== null && e50 !== null && pe20 !== null && pe50 !== null && pe20 <= pe50 && e20 > e50;
  }
  if (strategy === "rsi_reversion") {
    const r = rsi14[i];
    const pr = rsi14[i - 1];
    return r !== null && pr !== null && pr < 35 && r >= 35;
  }
  if (strategy === "macd_trend") {
    const h = macd.histogram[i];
    const ph = macd.histogram[i - 1];
    return h !== null && ph !== null && ph <= 0 && h > 0;
  }
  if (strategy === "bollinger_breakout") {
    const bb = bollinger[i];
    const pbb = bollinger[i - 1];
    return bb.lower !== null && pbb.lower !== null && closes[i - 1] <= pbb.lower && closes[i] > bb.lower;
  }
  return false;
}
function evaluateExitSignal(strategy, i, closes, ema20, ema50, rsi14, macd, bollinger) {
  if (strategy === "ema_crossover") {
    const e20 = ema20[i];
    const e50 = ema50[i];
    return e20 !== null && e50 !== null && e20 < e50;
  }
  if (strategy === "rsi_reversion") {
    const r = rsi14[i];
    return r !== null && r >= 68;
  }
  if (strategy === "macd_trend") {
    const h = macd.histogram[i];
    return h !== null && h < 0;
  }
  if (strategy === "bollinger_breakout") {
    const bb = bollinger[i];
    return bb.upper !== null && closes[i] >= bb.upper;
  }
  return false;
}

// src/lib/quantAgent.ts
var STRATEGY_LABELS = {
  ema_crossover: "Cruce EMA",
  rsi_reversion: "Reversi\xF3n RSI",
  macd_trend: "Tendencia MACD",
  bollinger_breakout: "Ruptura Bollinger"
};
function mirrorCandlesForShort(candles) {
  if (candles.length === 0) return [];
  const anchor = candles[0].close || 1;
  return candles.map((c) => {
    const mirror = (p) => Math.max(1e-4, anchor * 2 - p);
    const open = mirror(c.open);
    const close = mirror(c.close);
    return {
      time: c.time,
      open,
      high: Math.max(open, close, mirror(c.low)),
      low: Math.min(open, close, mirror(c.high)),
      close,
      volume: c.volume
    };
  });
}
function computeQuantitativeAnalysis(asset, candles, sideHint) {
  const snap = computeTechnicalSnapshot(candles);
  const indicators = snap.mt5Indicators ?? [];
  const buyVotes = snap.mt5BuyVotes ?? 0;
  const sellVotes = snap.mt5SellVotes ?? 0;
  const neutralVotes = snap.mt5NeutralVotes ?? 0;
  const totalIndicators = indicators.length || 8;
  const returnsPct = [];
  let upBars = 0;
  let absMoveSum = 0;
  for (let i = 1; i < candles.length; i++) {
    const prev = candles[i - 1].close;
    const curr = candles[i].close;
    if (prev > 0) {
      const r = (curr - prev) / prev * 100;
      returnsPct.push(r);
      absMoveSum += Math.abs(r);
    }
    if (candles[i].close >= candles[i].open) upBars += 1;
  }
  const meanReturn = returnsPct.length > 0 ? returnsPct.reduce((a, b) => a + b, 0) / returnsPct.length : 0;
  const variance = returnsPct.length > 1 ? returnsPct.reduce((acc, r) => acc + (r - meanReturn) ** 2, 0) / (returnsPct.length - 1) : 0;
  const volatilityPct = Number(Math.sqrt(Math.max(0, variance)).toFixed(3));
  const avgBarMovePct = returnsPct.length > 0 ? Number((absMoveSum / returnsPct.length).toFixed(3)) : 0;
  const upBarProbabilityPct = candles.length > 0 ? Number((upBars / candles.length * 100).toFixed(1)) : 50;
  const price = asset.price || snap.price || 1;
  const atr = snap.atr14 && snap.atr14 > 0 ? snap.atr14 : price * 5e-3;
  let spreadPct = null;
  let spreadToAtrPct = null;
  let spreadOk = true;
  if (typeof asset.bid === "number" && typeof asset.offer === "number" && asset.offer > asset.bid) {
    const spread = asset.offer - asset.bid;
    spreadPct = Number((spread / price * 100).toFixed(4));
    spreadToAtrPct = Number((spread / atr * 100).toFixed(1));
    spreadOk = spreadToAtrPct <= 35;
  }
  const adx = snap.adx14 ?? null;
  const regime = adx !== null && adx >= 25 ? "Tendencia Fuerte" : adx !== null && adx >= 18 ? "Tendencia Moderada" : "Rango Lateral";
  let action = "ESPERAR";
  if (buyVotes >= sellVotes + 2 && buyVotes >= 3) {
    action = "COMPRAR";
  } else if (sellVotes >= buyVotes + 2 && sellVotes >= 3) {
    action = "VENDER";
  } else if (sideHint === "COMPRAR" && buyVotes > sellVotes) {
    action = "COMPRAR";
  } else if (sideHint === "VENDER" && sellVotes > buyVotes) {
    action = "VENDER";
  }
  const strategies = [
    "ema_crossover",
    "macd_trend",
    "rsi_reversion",
    "bollinger_breakout"
  ];
  const isCrypto = asset.category === "Cripto";
  const slPct = isCrypto ? 1 : 0.5;
  const tpPct = isCrypto ? 2 : 1;
  let bestStrategy = "ema_crossover";
  let bestScore = -Infinity;
  let winRatePct = 50;
  let profitFactor = 1;
  let maxDrawdownPct = 0;
  let sharpeRatio = 0;
  let totalTrades = 0;
  let avgWinPct = tpPct;
  let avgLossPct = slPct;
  if (candles.length >= 40) {
    const btSeries = action === "VENDER" ? mirrorCandlesForShort(candles) : candles;
    for (const strategy of strategies) {
      const bt = runBacktest(btSeries, {
        symbol: asset.symbol,
        timeframe: "15m",
        strategy,
        initialCapital: 1e4,
        positionSizePct: 25,
        stopLossPct: slPct,
        takeProfitPct: tpPct,
        commissionPct: 0.08,
        candleCount: btSeries.length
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
  const p = winRatePct / 100;
  const expectancyPct = totalTrades > 0 ? Number((p * avgWinPct - (1 - p) * avgLossPct).toFixed(3)) : Number((p * tpPct - (1 - p) * slPct).toFixed(3));
  const expectancyUsdPer100 = Number(expectancyPct.toFixed(2));
  const rr = avgLossPct > 0 ? Math.max(0.5, avgWinPct / avgLossPct) : snap.riskRewardRatio;
  const rawKelly = rr > 0 ? p - (1 - p) / rr : 0;
  const suggestedRiskPct = Number(
    Math.min(2, Math.max(0.25, rawKelly > 0 ? rawKelly * 100 * 0.25 : 0.5)).toFixed(2)
  );
  const dominantVotes = Math.max(buyVotes, sellVotes);
  const voteRatio = totalIndicators > 0 ? dominantVotes / totalIndicators : 0;
  let prob = 50 + (voteRatio - 0.35) * 42;
  if (action === "ESPERAR") prob = Math.min(56, Math.max(42, prob));
  if (totalTrades >= 2) {
    if (expectancyPct > 0.15 && profitFactor >= 1.25) prob += 8;
    else if (expectancyPct > 0 && profitFactor >= 1) prob += 3;
    else if (expectancyPct < -0.15) prob -= 8;
  }
  if (regime === "Tendencia Fuerte" && action !== "ESPERAR") prob += 5;
  if (!spreadOk) prob -= 9;
  if (maxDrawdownPct > 12) prob -= 4;
  const quantProbabilityPct = Math.round(Math.min(96, Math.max(30, prob)));
  const grade = action !== "ESPERAR" && quantProbabilityPct >= 78 && expectancyPct >= 0 && spreadOk ? "A" : quantProbabilityPct >= 66 && spreadOk ? "B" : quantProbabilityPct >= 52 ? "C" : "D";
  const reasons = [];
  if (action === "COMPRAR") {
    reasons.push(`Matriz MT5 alcista: ${buyVotes}/${totalIndicators} indicadores votan COMPRAR (${sellVotes} venta).`);
  } else if (action === "VENDER") {
    reasons.push(`Matriz MT5 bajista: ${sellVotes}/${totalIndicators} indicadores votan VENDER (${buyVotes} compra).`);
  } else {
    reasons.push(`Consenso MT5 mixto (${buyVotes} compra / ${sellVotes} venta / ${neutralVotes} neutral): sin ventaja clara.`);
  }
  if (totalTrades > 0) {
    reasons.push(
      `Backtest (${STRATEGY_LABELS[bestStrategy]}): ${winRatePct}% aciertos en ${totalTrades} ops \xB7 PF ${profitFactor} \xB7 Esperanza ${expectancyPct >= 0 ? "+" : ""}${expectancyPct}%.`
    );
  }
  reasons.push(
    `R\xE9gimen ${regime}${adx !== null ? ` (ADX ${adx.toFixed(1)})` : ""} \xB7 Drawdown m\xE1x ${maxDrawdownPct}%.`
  );
  if (spreadToAtrPct !== null) {
    reasons.push(
      spreadOk ? `Spread saludable (${spreadToAtrPct}% del ATR).` : `Alerta: spread alto (${spreadToAtrPct}% del ATR), reduce margen de ganancia.`
    );
  }
  const summary = action === "ESPERAR" ? `Calificaci\xF3n ${grade} \xB7 Esperar ventaja estad\xEDstica (${buyVotes}/${totalIndicators} compra vs ${sellVotes}/${totalIndicators} venta, esperanza ${expectancyPct >= 0 ? "+" : ""}${expectancyPct}%).` : `Calificaci\xF3n ${grade} \xB7 Probabilidad cuantitativa ${quantProbabilityPct}% para ${action} (${dominantVotes}/${totalIndicators} indicadores MT5, PF ${profitFactor}, esperanza ${expectancyPct >= 0 ? "+" : ""}${expectancyPct}%).`;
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
    reasons
  };
}

// src/lib/autoTrader.ts
var ALL_AUTO_TRADE_TIMEFRAMES = ["1m", "5m", "15m", "1H", "1D"];
var TIMEFRAME_WEIGHTS = {
  "1m": 0.7,
  "5m": 1,
  "15m": 1.45,
  "1H": 1.6,
  "1D": 1.1
};
function invertCandlesForShortBacktest(candles) {
  if (candles.length === 0) return [];
  const anchor = candles[0].close || 1;
  return candles.map((c) => {
    const mirror = (p) => Math.max(1e-4, anchor * 2 - p);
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
      volume: c.volume
    };
  });
}
function analyzeAssetAllChartsForAutoTrade({
  asset,
  candlesByTimeframe,
  minConfidence = 80,
  primaryTimeframe = "15m",
  signalSource = "HYBRID",
  quantFilterEnabled = false,
  aiVerdict,
  evaluatedAt = Date.now()
}) {
  const timeframeActions = {
    "1m": "MANTENER",
    "5m": "MANTENER",
    "15m": "MANTENER",
    "1H": "MANTENER",
    "1D": "MANTENER"
  };
  let weightedScore = 0;
  let totalWeight = 0;
  let buyCount = 0;
  let sellCount = 0;
  let buyWeightedConf = 0;
  let buyWeightTotal = 0;
  let sellWeightedConf = 0;
  let sellWeightTotal = 0;
  let primarySnap = computeTechnicalSnapshot(
    candlesByTimeframe[primaryTimeframe] ?? candlesByTimeframe["15m"] ?? candlesByTimeframe["1H"] ?? []
  );
  for (const tf of ALL_AUTO_TRADE_TIMEFRAMES) {
    const tfCandles = candlesByTimeframe[tf] ?? [];
    if (tfCandles.length < 20) continue;
    const snap = computeTechnicalSnapshot(tfCandles);
    if (tf === primaryTimeframe || tf === "1H" && primarySnap.price === 0) {
      primarySnap = snap;
    }
    let effectiveAction = snap.action;
    let effectiveConf = snap.confidence;
    const emaSpreadRatio = snap.price > 0 && snap.ema20 !== null && snap.ema50 !== null ? Math.abs(snap.ema20 - snap.ema50) / snap.price : 0;
    if (effectiveAction === "MANTENER" && snap.ema20 !== null && snap.ema50 !== null && emaSpreadRatio >= 2e-4) {
      if (snap.ema20 > snap.ema50 && snap.price > snap.ema20 && (snap.macdHistogram ?? 0) >= 0) {
        effectiveAction = "COMPRAR";
        effectiveConf = Math.max(effectiveConf, 66);
      } else if (snap.ema20 < snap.ema50 && snap.price < snap.ema20 && (snap.macdHistogram ?? 0) <= 0) {
        effectiveAction = "VENDER";
        effectiveConf = Math.max(effectiveConf, 66);
      }
    }
    timeframeActions[tf] = effectiveAction;
    const w = TIMEFRAME_WEIGHTS[tf];
    totalWeight += w;
    if (effectiveAction === "COMPRAR") {
      buyCount += 1;
      weightedScore += w * (effectiveConf / 100);
      buyWeightedConf += effectiveConf * w;
      buyWeightTotal += w;
    } else if (effectiveAction === "VENDER") {
      sellCount += 1;
      weightedScore -= w * (effectiveConf / 100);
      sellWeightedConf += effectiveConf * w;
      sellWeightTotal += w;
    }
  }
  let action = "ESPERAR";
  let alignedTimeframes = 0;
  let oppositeCount = 0;
  let oppositeWeight = 0;
  let alignedWeight = 0;
  let baseConfidence = 50;
  if (buyWeightTotal > sellWeightTotal && weightedScore > 0.25 && buyWeightTotal > 0) {
    action = "COMPRAR";
    alignedTimeframes = buyCount;
    oppositeCount = sellCount;
    alignedWeight = buyWeightTotal;
    oppositeWeight = sellWeightTotal;
    baseConfidence = buyWeightedConf / buyWeightTotal;
  } else if (sellWeightTotal > buyWeightTotal && weightedScore < -0.25 && sellWeightTotal > 0) {
    action = "VENDER";
    alignedTimeframes = sellCount;
    oppositeCount = buyCount;
    alignedWeight = sellWeightTotal;
    oppositeWeight = buyWeightTotal;
    baseConfidence = sellWeightedConf / sellWeightTotal;
  } else {
    baseConfidence = totalWeight > 0 ? 52 : 45;
  }
  const histCandles = (candlesByTimeframe[primaryTimeframe] && candlesByTimeframe[primaryTimeframe].length >= 40 ? candlesByTimeframe[primaryTimeframe] : void 0) || (candlesByTimeframe["15m"] && candlesByTimeframe["15m"].length >= 40 ? candlesByTimeframe["15m"] : void 0) || (candlesByTimeframe["1H"] && candlesByTimeframe["1H"].length >= 40 ? candlesByTimeframe["1H"] : void 0) || candlesByTimeframe["5m"] || candlesByTimeframe["1D"] || candlesByTimeframe["1m"] || [];
  let historicalWinRatePct = 50;
  let historicalTrades = 0;
  let profitFactor = 1;
  if (histCandles.length >= 40) {
    const isCrypto = asset.category === "Cripto";
    const slPct = isCrypto ? 1 : 0.5;
    const tpPct = isCrypto ? 2 : 1;
    const btSeries = action === "VENDER" ? invertCandlesForShortBacktest(histCandles) : histCandles;
    const btEma = runBacktest(btSeries, {
      symbol: asset.symbol,
      timeframe: "15m",
      strategy: "ema_crossover",
      initialCapital: 1e4,
      positionSizePct: 25,
      stopLossPct: slPct,
      takeProfitPct: tpPct,
      commissionPct: 0.08,
      candleCount: btSeries.length
    });
    const btMacd = runBacktest(btSeries, {
      symbol: asset.symbol,
      timeframe: "15m",
      strategy: "macd_trend",
      initialCapital: 1e4,
      positionSizePct: 25,
      stopLossPct: slPct,
      takeProfitPct: tpPct,
      commissionPct: 0.08,
      candleCount: btSeries.length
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
      histReturnPct = (endClose - startClose) / startClose * 100;
    }
    let upBars = 0;
    let downBars = 0;
    for (const c of slice.slice(-12)) {
      if (c.close >= c.open) upBars += 1;
      else downBars += 1;
    }
    recentDirectionalRatio = action === "VENDER" ? downBars / 12 : upBars / 12;
  }
  let confidence = baseConfidence;
  let signalOrigin = "GRAFICOS";
  const reasons = [];
  if (action !== "ESPERAR") {
    if (alignedTimeframes >= 5) {
      confidence += 13;
      reasons.push("Confluencia total 5/5 gr\xE1ficos (1m, 5m, 15m, 1H, 1D).");
    } else if (alignedTimeframes === 4) {
      confidence += 8;
      reasons.push("Fuerte confluencia en 4/5 gr\xE1ficos analizados.");
    } else if (alignedTimeframes === 3) {
      confidence += 4;
      reasons.push("Confluencia s\xF3lida en 3/5 gr\xE1ficos.");
    } else if (alignedTimeframes === 2) {
      reasons.push("Confluencia intrad\xEDa en 2/5 gr\xE1ficos (resto neutral).");
    } else {
      confidence -= 5;
      reasons.push("Se\xF1al concentrada en 1 gr\xE1fico principal.");
    }
    if (oppositeCount > 0) {
      const oppPenalty = Math.round(
        oppositeCount * 5 + oppositeWeight / Math.max(alignedWeight, 0.5) * 10
      );
      confidence -= oppPenalty;
      reasons.push(`${oppositeCount} gr\xE1fico(s) muestran se\xF1al contraria.`);
    }
    if (historicalTrades >= 2) {
      if (historicalWinRatePct >= 55 && profitFactor >= 1.2) {
        confidence += 4;
        reasons.push(
          `Historial del gr\xE1fico favorable (${historicalWinRatePct}% aciertos \xB7 PF ${profitFactor}).`
        );
      } else if (historicalWinRatePct < 35 && profitFactor < 0.85) {
        confidence -= 5;
        reasons.push(`Historial reciente d\xE9bil (${historicalWinRatePct}% aciertos).`);
      } else {
        reasons.push(`Historial evaluado (${historicalWinRatePct}% aciertos en ${historicalTrades} ops).`);
      }
    }
    const histAligned = action === "COMPRAR" && histReturnPct > 0.03 || action === "VENDER" && histReturnPct < -0.03;
    const histOpposed = action === "COMPRAR" && histReturnPct < -0.25 || action === "VENDER" && histReturnPct > 0.25;
    if (histAligned && recentDirectionalRatio >= 0.55) {
      confidence += 3;
      reasons.push("Historial reciente de velas confirma la tendencia.");
    } else if (histOpposed) {
      confidence -= 5;
    }
  } else {
    reasons.push(`Gr\xE1ficos sin direcci\xF3n unificada todav\xEDa (esperando >= ${minConfidence}%).`);
  }
  const quant = computeQuantitativeAnalysis(asset, histCandles, action);
  const technicalActionSnapshot = action;
  const technicalConfidenceSnapshot = action === "ESPERAR" ? Math.max(35, Math.min(58, Math.round(confidence))) : Math.max(40, Math.min(99, Math.round(confidence)));
  if (quantFilterEnabled && action !== "ESPERAR") {
    if (!quant.spreadOk) {
      confidence -= 15;
      reasons.push(`Filtro Cuantitativo: spread alto (${quant.spreadToAtrPct}% del ATR).`);
    }
    if (quant.totalTrades >= 3 && quant.expectancyPct < -0.1) {
      confidence -= 10;
      reasons.push(`Filtro Cuantitativo: esperanza hist\xF3rica negativa (${quant.expectancyPct}%).`);
    } else if (quant.totalTrades >= 3 && quant.expectancyPct > 0.1 && quant.spreadOk) {
      confidence += 3;
      reasons.push(`Filtro Cuantitativo aprueba (+${quant.expectancyPct}% esperanza \xB7 Grado ${quant.grade}).`);
    }
  }
  if (signalSource !== "TECHNICAL" && aiVerdict) {
    if (aiVerdict.action !== "ESPERAR") {
      if (action === aiVerdict.action) {
        signalOrigin = "HIBRIDO";
        const blended = Math.round(confidence * 0.58 + aiVerdict.confidence * 0.42) + 3;
        confidence = Math.max(confidence + 3, blended);
        reasons.unshift(
          `IA + Noticias confirman ${action} (${aiVerdict.confidence}%): ${aiVerdict.macroReason}`
        );
      } else if (action === "ESPERAR") {
        const heavyOpp = aiVerdict.action === "COMPRAR" && sellWeightTotal > buyWeightTotal + 1.5 || aiVerdict.action === "VENDER" && buyWeightTotal > sellWeightTotal + 1.5;
        if (!heavyOpp && (signalSource === "AI_NEWS" || aiVerdict.confidence >= minConfidence)) {
          action = aiVerdict.action;
          signalOrigin = "IA_NOTICIAS";
          confidence = signalSource === "AI_NEWS" ? aiVerdict.confidence : Math.round(aiVerdict.confidence * 0.88 + 8);
          alignedTimeframes = aiVerdict.action === "COMPRAR" ? buyCount : sellCount;
          reasons.unshift(
            `IA + Noticias mundiales se\xF1alan ${action} (${aiVerdict.confidence}%): ${aiVerdict.macroReason}`
          );
        }
      } else {
        confidence -= 12;
        reasons.unshift(
          `IA + Noticias diverge (${aiVerdict.action} ${aiVerdict.confidence}%): ${aiVerdict.macroReason}`
        );
      }
    } else if (signalSource === "AI_NEWS") {
      action = "ESPERAR";
      signalOrigin = "IA_NOTICIAS";
      confidence = Math.min(58, aiVerdict.confidence);
      reasons.unshift(`IA + Noticias recomienda ESPERAR (${aiVerdict.confidence}%): ${aiVerdict.macroReason}`);
    }
  } else if (signalSource === "AI_NEWS" && !aiVerdict) {
    action = "ESPERAR";
    signalOrigin = "IA_NOTICIAS";
    confidence = 48;
    reasons.unshift("Esperando evaluaci\xF3n de IA + Noticias Mundiales para autorizar entrada.");
  }
  const finalConfidence = action === "ESPERAR" ? Math.max(35, Math.min(58, Math.round(confidence))) : Math.max(40, Math.min(99, Math.round(confidence)));
  const price = asset.price || primarySnap.price;
  const riskUnit = Math.max(
    (primarySnap.atr14 ?? price * 8e-3) * 1.5,
    price * 4e-3
  );
  const stopLoss = aiVerdict?.stopLoss && aiVerdict.stopLoss > 0 && (action === "VENDER" && aiVerdict.stopLoss > price || action === "COMPRAR" && aiVerdict.stopLoss < price) ? Number(aiVerdict.stopLoss.toFixed(asset.decimals)) : Number(
    (action === "VENDER" ? price + riskUnit : Math.max(1e-4, price - riskUnit)).toFixed(
      asset.decimals
    )
  );
  const takeProfit = aiVerdict?.takeProfit && aiVerdict.takeProfit > 0 && (action === "VENDER" && aiVerdict.takeProfit < price || action === "COMPRAR" && aiVerdict.takeProfit > price) ? Number(aiVerdict.takeProfit.toFixed(asset.decimals)) : Number(
    (action === "VENDER" ? Math.max(1e-4, price - riskUnit * 2.2) : price + riskUnit * 2.2).toFixed(asset.decimals)
  );
  const quantBlocked = quantFilterEnabled && signalSource !== "AI_NEWS" && (!quant.spreadOk || quant.totalTrades >= 3 && quant.expectancyPct < -0.25);
  return {
    symbol: asset.symbol,
    name: asset.name,
    category: asset.category,
    price,
    decimals: asset.decimals,
    action,
    confidence: finalConfidence,
    eligible: (action === "COMPRAR" || action === "VENDER") && finalConfidence >= minConfidence && !quantBlocked,
    alignedTimeframes,
    totalTimeframes: ALL_AUTO_TRADE_TIMEFRAMES.length,
    timeframeActions,
    historicalWinRatePct,
    historicalTrades,
    profitFactor,
    stopLoss,
    takeProfit,
    reasons,
    signalOrigin,
    aiAction: aiVerdict?.action,
    aiConfidence: aiVerdict?.confidence,
    technicalAction: technicalActionSnapshot,
    technicalConfidence: technicalConfidenceSnapshot,
    mt5BuyVotes: quant.buyVotes,
    mt5SellVotes: quant.sellVotes,
    mt5TotalIndicators: quant.totalIndicators,
    stochK: primarySnap.stochK ?? null,
    stochD: primarySnap.stochD ?? null,
    adx14: primarySnap.adx14 ?? null,
    cci20: primarySnap.cci20 ?? null,
    williamsR: primarySnap.williamsR ?? null,
    expectancyPct: quant.expectancyPct,
    maxDrawdownPct: quant.maxDrawdownPct,
    spreadToAtrPct: quant.spreadToAtrPct,
    quantGrade: quant.grade,
    quantRegime: quant.regime,
    evaluatedAt
  };
}

// server/app.ts
function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === "MY_GEMINI_API_KEY") return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build"
      }
    }
  });
}
function getAIProvidersStatus() {
  const metaCfg = getMetaApiConfig();
  const gemini = getGeminiClient();
  return {
    metaConfigured: Boolean(metaCfg),
    geminiConfigured: Boolean(gemini),
    metaModel: metaCfg?.model || "Llama-4-Maverick-17B-128E-Instruct-FP8",
    defaultProvider: metaCfg ? "META" : gemini ? "GEMINI" : null
  };
}
function createApiApp(hooks = {}) {
  const app = express();
  app.use(express.json({ limit: "1mb" }));
  const market = new MarketEngine();
  const store = new VaultStore();
  const orderTelemetry = new OrderTelemetryLogger({ maxEntries: 200, emitConsoleLogs: true });
  const lastKnownEquityByUser = /* @__PURE__ */ new Map();
  const pendingBiometricChallenges = /* @__PURE__ */ new Map();
  function resolveUserEquity(user, fallbackEquity = 1e3) {
    const cached = lastKnownEquityByUser.get(user.userId);
    if (cached && cached.equity > 0) {
      return { equity: cached.equity, available: cached.available };
    }
    return { equity: fallbackEquity, available: fallbackEquity };
  }
  function recordCapitalEquity(userId, accounts) {
    if (!Array.isArray(accounts) || accounts.length === 0) return;
    const primary = accounts.find((a) => a.preferred) ?? accounts[0];
    const equity = Number(primary.balance || 0) + Number(primary.profitLoss || 0);
    const available = Number(primary.available || primary.balance || 0);
    if (equity > 0) {
      lastKnownEquityByUser.set(userId, { equity, available, updatedAt: Date.now() });
    }
  }
  const broadcastToUser = (userId, event, data) => {
    hooks.broadcastToUser?.(userId, event, data);
  };
  let lastServerlessTickAt = 0;
  function maybeTickServerless() {
    if (!process.env.VERCEL) return;
    const now = Date.now();
    if (now - lastServerlessTickAt >= 2e3) {
      lastServerlessTickAt = now;
      market.tick();
    }
  }
  let lastCapitalQuoteSyncAt = 0;
  let lastCapitalCoveredSymbols = /* @__PURE__ */ new Set();
  let inFlightCapitalSync = null;
  async function syncCapitalQuotesWithCoverage(creds, force = false) {
    if (isCapitalInRateLimitCooldown(creds)) {
      return new Set(lastCapitalCoveredSymbols);
    }
    if (inFlightCapitalSync) {
      return inFlightCapitalSync;
    }
    if (!force && Date.now() - lastCapitalQuoteSyncAt < 3500 && lastCapitalCoveredSymbols.size > 0) {
      return new Set(lastCapitalCoveredSymbols);
    }
    const runner = (async () => {
      lastCapitalQuoteSyncAt = Date.now();
      try {
        const quotes = await fetchCapitalMarketsQuotes(creds);
        if (quotes.length === 0) {
          return new Set(lastCapitalCoveredSymbols);
        }
        const covered = new Set(quotes.map((q) => q.symbol));
        lastCapitalCoveredSymbols = covered;
        const updated = market.applyExternalMarketQuotes(
          quotes.map((q) => ({
            symbol: q.symbol,
            price: q.mid,
            bid: q.bid,
            offer: q.offer,
            high: q.high,
            low: q.low,
            changePct: q.changePct
          })),
          creds.mode === "Live" ? "Capital.com Live" : "Capital.com Demo"
        );
        if (updated) {
          hooks.broadcastMarketTicks?.(market.getAssets());
          hooks.broadcastMarketSignals?.(market.getSignals("1H"));
        }
        return covered;
      } catch {
        return new Set(lastCapitalCoveredSymbols);
      }
    })().finally(() => {
      inFlightCapitalSync = null;
    });
    inFlightCapitalSync = runner;
    return runner;
  }
  async function syncCapitalQuotesSafe(creds, force = false) {
    await syncCapitalQuotesWithCoverage(creds, force);
  }
  const capitalCandleSyncAt = /* @__PURE__ */ new Map();
  let inFlightPoolCandleSync = null;
  async function syncPoolCapitalCandlesSafe(creds, symbols, envLabel) {
    if (isCapitalInRateLimitCooldown(creds)) {
      return;
    }
    if (inFlightPoolCandleSync) {
      return inFlightPoolCandleSync;
    }
    const now = Date.now();
    const tfs = ["5m", "15m", "1H"];
    const targets = symbols.slice(0, 3);
    const stalePairs = [];
    for (const sym of targets) {
      for (const tf of tfs) {
        const key = `${sym}:${tf}`;
        if (now - (capitalCandleSyncAt.get(key) ?? 0) >= 55e3) {
          stalePairs.push({ symbol: sym, tf });
        }
      }
    }
    if (stalePairs.length === 0) return;
    const runner = (async () => {
      for (const { symbol, tf } of stalePairs) {
        capitalCandleSyncAt.set(`${symbol}:${tf}`, Date.now());
      }
      for (const { symbol, tf } of stalePairs) {
        if (isCapitalInRateLimitCooldown(creds)) break;
        try {
          const capCandles = await fetchCapitalPrices(creds, symbol, tf, 120);
          if (capCandles.length > 0) {
            market.setExternalCandles(symbol, tf, capCandles, envLabel);
          }
        } catch {
        }
      }
    })().finally(() => {
      inFlightPoolCandleSync = null;
    });
    inFlightPoolCandleSync = runner;
    await runner;
  }
  async function syncMarketForUser(user, force = false) {
    const capEx = user.exchanges.find((e) => e.provider === "Capital.com" && e.status === "Verificado") || user.exchanges.find((e) => e.provider === "Capital.com");
    let covered = /* @__PURE__ */ new Set();
    let capCreds = null;
    let capEnvLabel = "Capital.com Demo";
    if (capEx) {
      const creds = store.getDecryptedExchangeCredentials(user.userId, capEx.id);
      if (creds?.identifier) {
        capCreds = {
          apiKey: creds.apiKey,
          identifier: creds.identifier,
          apiPassword: creds.apiSecret,
          mode: capEx.mode
        };
        capEnvLabel = capEx.mode === "Live" ? "Capital.com Live" : "Capital.com Demo";
        covered = await syncCapitalQuotesWithCoverage(capCreds, force);
      }
    }
    if (capCreds) {
      const favList = user.favoriteSymbols && user.favoriteSymbols.length > 0 ? user.favoriteSymbols : ["EUR/USD", "BTC-USD", "GBP/USD", "XAU/USD"];
      await syncPoolCapitalCandlesSafe(capCreds, favList, capEnvLabel);
    }
    const fallbackUpdated = await market.syncLivePublicFallbackQuotes(covered);
    if (fallbackUpdated) {
      hooks.broadcastMarketTicks?.(market.getAssets());
    }
  }
  function mergeRequestTradingRules(user, incoming) {
    if (!incoming || typeof incoming !== "object" || Array.isArray(incoming)) {
      return false;
    }
    user.tradingRules = sanitizeTradingRules({
      ...sanitizeTradingRules(user.tradingRules),
      ...incoming
    });
    return true;
  }
  function dispatchNativePushToUser(user, payload) {
    const subs = user.pushSubscriptions;
    if (!subs || subs.length === 0) return;
    void sendPushNotificationToSubscriptions(subs, payload).then(({ expiredEndpoints }) => {
      if (expiredEndpoints.length > 0) {
        store.pruneExpiredPushSubscriptions(user.userId, expiredEndpoints);
      }
    });
  }
  async function evaluateUserRiskGuards(user, capitalSnap) {
    const rules = sanitizeTradingRules(user.tradingRules);
    if (!user.positionPeaks) user.positionPeaks = {};
    const closedEvents = [];
    const guardStatuses = {};
    let dirty = false;
    const now = Date.now();
    const activeLocalKeys = /* @__PURE__ */ new Set();
    const positionsSnapshot = [...user.positions];
    for (const pos of positionsSnapshot) {
      const asset = market.getAsset(pos.symbol);
      const currentPrice = asset?.price ?? pos.avgEntryPrice;
      const decimals = asset?.decimals ?? 2;
      const posSide = pos.side === "SELL" ? "SELL" : "BUY";
      const uplUsd = Number(
        ((posSide === "SELL" ? pos.avgEntryPrice - currentPrice : currentPrice - pos.avgEntryPrice) * pos.quantity).toFixed(2)
      );
      const peakKey = `LOCAL:${pos.symbol}`;
      activeLocalKeys.add(peakKey);
      const prevPeak = user.positionPeaks[peakKey];
      const decision = evaluatePositionRiskGuard(
        {
          id: peakKey,
          symbol: pos.symbol,
          side: posSide,
          entryPrice: pos.avgEntryPrice,
          currentPrice,
          quantity: pos.quantity,
          uplUsd,
          stopLoss: pos.stopLoss,
          takeProfit: pos.takeProfit,
          decimals,
          prevPeakUsd: prevPeak?.peakUsd,
          prevPeakProgressPct: prevPeak?.peakProgressPct
        },
        rules
      );
      if (decision.shouldClose && decision.reason) {
        const gross = pos.quantity * currentPrice;
        const fee = Number((gross * 8e-4).toFixed(2));
        const returnedCash = posSide === "SELL" ? Math.max(0, pos.quantity * pos.avgEntryPrice + uplUsd - fee) : Math.max(0, gross - fee);
        const realizedPnl = Number((uplUsd - fee).toFixed(2));
        user.cashBalance += returnedCash;
        user.positions = user.positions.filter((p) => p.symbol !== pos.symbol);
        delete user.positionPeaks[peakKey];
        lastAutoTradeAtByUserSymbol.set(`${user.userId}:${pos.symbol}`, now);
        user.transactions.unshift({
          id: `TX-${Math.floor(1e3 + Math.random() * 9e3)}`,
          timestamp: now,
          symbol: pos.symbol,
          type: posSide === "SELL" ? "COMPRA" : "VENTA",
          orderType: "MARKET",
          quantity: pos.quantity,
          price: Number(currentPrice.toFixed(decimals)),
          total: Number(gross.toFixed(2)),
          fee,
          pnl: realizedPnl,
          exchange: pos.exchangeSource || "Simulador Local",
          notes: decision.reason
        });
        const notif = {
          id: `NOTIF-${crypto3.randomUUID().slice(0, 6)}`,
          title: `Cierre autom\xE1tico: ${pos.symbol}`,
          message: decision.reason,
          symbol: pos.symbol,
          severity: realizedPnl >= 0 ? "success" : "warning",
          createdAt: now,
          read: false
        };
        user.notifications.unshift(notif);
        if (user.notifications.length > 40) user.notifications.pop();
        broadcastToUser(user.userId, "notification:new", notif);
        dispatchNativePushToUser(user, notif);
        closedEvents.push({
          source: "LOCAL",
          symbol: pos.symbol,
          triggerType: decision.triggerType || "AUTO",
          reason: decision.reason,
          pnl: realizedPnl
        });
        dirty = true;
      } else {
        const changedPeak = !prevPeak || Math.abs(prevPeak.peakUsd - decision.nextPeakUsd) > 0.01 || Math.abs(prevPeak.peakProgressPct - decision.nextPeakProgressPct) > 0.1;
        if (changedPeak) {
          user.positionPeaks[peakKey] = {
            peakUsd: decision.nextPeakUsd,
            peakProgressPct: decision.nextPeakProgressPct,
            updatedAt: now
          };
          dirty = true;
        }
        guardStatuses[peakKey] = {
          secondSlArmed: decision.secondSlArmed,
          secondSlFloorUsd: decision.secondSlFloorUsd,
          secondSlPrice: decision.secondSlPrice,
          progressPct: Number(decision.progressPct.toFixed(1)),
          peakUsd: Number(decision.nextPeakUsd.toFixed(2))
        };
      }
    }
    for (const key of Object.keys(user.positionPeaks)) {
      if (key.startsWith("LOCAL:") && !activeLocalKeys.has(key)) {
        delete user.positionPeaks[key];
        dirty = true;
      }
    }
    if (capitalSnap) {
      const activeCapKeys = /* @__PURE__ */ new Set();
      for (const capPos of capitalSnap.positions) {
        const peakKey = `CAP:${capPos.dealId}`;
        activeCapKeys.add(peakKey);
        const decimals = capPos.epic.includes("EURUSD") || capPos.epic.includes("GBPUSD") ? 4 : capPos.epic.includes("USDJPY") ? 3 : 2;
        const currentPrice = capPos.direction === "BUY" ? capPos.bid || capPos.offer || capPos.level : capPos.offer || capPos.bid || capPos.level;
        const prevPeak = user.positionPeaks[peakKey];
        const notional = capPos.epic.includes("USDJPY") ? capPos.size : capPos.size * capPos.level;
        const fallbackTpTargetUsd = Math.max(4, Math.min(40, Number((notional * 0.02).toFixed(2))));
        const decision = evaluatePositionRiskGuard(
          {
            id: peakKey,
            symbol: capPos.epic,
            side: capPos.direction,
            entryPrice: capPos.level,
            currentPrice,
            quantity: capPos.size,
            uplUsd: capPos.upl,
            stopLoss: capPos.stopLevel,
            takeProfit: capPos.profitLevel,
            decimals,
            prevPeakUsd: prevPeak?.peakUsd,
            prevPeakProgressPct: prevPeak?.peakProgressPct,
            fallbackTpTargetUsd
          },
          rules
        );
        if (decision.shouldClose && decision.reason) {
          try {
            await closeCapitalPosition(capitalSnap.creds, capPos.dealId);
            delete user.positionPeaks[peakKey];
            const envLabel = capitalSnap.creds.mode === "Live" ? "Capital.com Live" : "Capital.com Demo";
            user.transactions.unshift({
              id: `CAP-AUTO-${capPos.dealId.slice(0, 8)}`,
              timestamp: now,
              symbol: capPos.epic,
              type: "VENTA",
              orderType: "MARKET",
              quantity: capPos.size,
              price: Number(currentPrice.toFixed(decimals)),
              total: Number((capPos.size * currentPrice).toFixed(2)),
              fee: 0,
              pnl: Number(capPos.upl.toFixed(2)),
              exchange: envLabel,
              notes: decision.reason
            });
            const notif = {
              id: `NOTIF-${crypto3.randomUUID().slice(0, 6)}`,
              title: `Capital.com cierre autom\xE1tico: ${capPos.epic}`,
              message: decision.reason,
              symbol: capPos.epic,
              severity: capPos.upl >= 0 ? "success" : "warning",
              createdAt: now,
              read: false
            };
            user.notifications.unshift(notif);
            if (user.notifications.length > 40) user.notifications.pop();
            broadcastToUser(user.userId, "notification:new", notif);
            dispatchNativePushToUser(user, notif);
            closedEvents.push({
              source: "CAPITAL",
              symbol: capPos.epic,
              triggerType: decision.triggerType || "AUTO",
              reason: decision.reason,
              pnl: Number(capPos.upl.toFixed(2))
            });
            dirty = true;
          } catch {
          }
        } else {
          const changedPeak = !prevPeak || Math.abs(prevPeak.peakUsd - decision.nextPeakUsd) > 0.01 || Math.abs(prevPeak.peakProgressPct - decision.nextPeakProgressPct) > 0.1;
          if (changedPeak) {
            user.positionPeaks[peakKey] = {
              peakUsd: decision.nextPeakUsd,
              peakProgressPct: decision.nextPeakProgressPct,
              updatedAt: now
            };
            dirty = true;
          }
          guardStatuses[peakKey] = {
            secondSlArmed: decision.secondSlArmed,
            secondSlFloorUsd: decision.secondSlFloorUsd,
            secondSlPrice: decision.secondSlPrice,
            progressPct: Number(decision.progressPct.toFixed(1)),
            peakUsd: Number(decision.nextPeakUsd.toFixed(2))
          };
        }
      }
      for (const key of Object.keys(user.positionPeaks)) {
        if (key.startsWith("CAP:") && !activeCapKeys.has(key)) {
          delete user.positionPeaks[key];
          dirty = true;
        }
      }
    }
    if (dirty) {
      store.save();
      broadcastToUser(user.userId, "workspace:sync", store.toPublicWorkspace(user));
    }
    return { closedEvents, guardStatuses };
  }
  const lastAutoTradeAtByUserSymbol = /* @__PURE__ */ new Map();
  const aiVerdictsByUser = /* @__PURE__ */ new Map();
  const autoTradeErrorsByUser = /* @__PURE__ */ new Map();
  const lastAutoErrNotifAt = /* @__PURE__ */ new Map();
  const lastBgAiScanAtByUser = /* @__PURE__ */ new Map();
  const inFlightAutoCycleByUser = /* @__PURE__ */ new Map();
  function upsertUserAiVerdict(userId, verdict) {
    let userMap = aiVerdictsByUser.get(userId);
    if (!userMap) {
      userMap = /* @__PURE__ */ new Map();
      aiVerdictsByUser.set(userId, userMap);
    }
    userMap.set(verdict.symbol, verdict);
  }
  function getValidUserAiVerdict(userId, symbol) {
    const verdict = aiVerdictsByUser.get(userId)?.get(symbol);
    if (!verdict) return void 0;
    if (Date.now() - verdict.updatedAt > 20 * 6e4) return void 0;
    return verdict;
  }
  function recordAutoTradeError(user, symbol, error) {
    const now = Date.now();
    const list = (autoTradeErrorsByUser.get(user.userId) ?? []).filter(
      (e) => now - e.at < 15 * 6e4
    );
    list.unshift({ symbol, error, at: now });
    autoTradeErrorsByUser.set(user.userId, list.slice(0, 5));
    const notifKey = `${user.userId}:${symbol}:${error.slice(0, 40)}`;
    if (now - (lastAutoErrNotifAt.get(notifKey) ?? 0) >= 6e4) {
      lastAutoErrNotifAt.set(notifKey, now);
      const notif = {
        id: `NOTIF-${crypto3.randomUUID().slice(0, 6)}`,
        title: `Auto-Trade rechazado (${symbol})`,
        message: error,
        symbol,
        severity: "warning",
        createdAt: now,
        read: false
      };
      user.notifications.unshift(notif);
      if (user.notifications.length > 40) user.notifications.pop();
      broadcastToUser(user.userId, "notification:new", notif);
      store.save();
    }
  }
  function getScopedPoolForUser(user) {
    const rules = sanitizeTradingRules(user.tradingRules);
    const favSet = new Set(user.favoriteSymbols ?? []);
    const allAssets = market.getAssets();
    const scopedAssets = rules.autoTradeScope === "FAVORITES" && favSet.size > 0 ? allAssets.filter((a) => favSet.has(a.symbol)) : allAssets;
    return scopedAssets.length > 0 ? scopedAssets : allAssets;
  }
  function maybeTriggerBackgroundAiScan(user) {
    const rules = sanitizeTradingRules(user.tradingRules);
    const effectiveSource = rules.autoTradeSignalSource === "TECHNICAL" || user.aiAnalysisEnabled === false && rules.autoTradeSignalSource !== "AI_NEWS" ? "TECHNICAL" : rules.autoTradeSignalSource || "HYBRID";
    if (!rules.autoTradeEnabled || user.vaultLocked || effectiveSource === "TECHNICAL") {
      return;
    }
    if (!getMetaApiConfig() && !getGeminiClient()) {
      return;
    }
    const now = Date.now();
    if (now - (lastBgAiScanAtByUser.get(user.userId) ?? 0) < 9e4) {
      return;
    }
    lastBgAiScanAtByUser.set(user.userId, now);
    const targetAssets = getScopedPoolForUser(user).slice(0, 6);
    if (targetAssets.length === 0) return;
    const snapshotsSummary = targetAssets.map((a) => {
      const candles = market.getCandles(a.symbol, "15m", 90);
      const snap = computeTechnicalSnapshot(candles);
      return `- ${a.symbol} (${a.name}, ${a.dataSource}): Precio $${a.price.toFixed(a.decimals)}, Var24h ${a.changePct}%, RSI ${snap.rsi14?.toFixed(1) ?? "N/D"}, Tendencia ${snap.trend}, SL ref $${snap.suggestedStopLoss.toFixed(a.decimals)}, TP ref $${snap.suggestedTakeProfit.toFixed(a.decimals)}`;
    }).join("\n");
    const todayStr = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
    const prompt = `Fecha actual: ${todayStr}.
Revisa noticias econ\xF3micas y geopol\xEDticas mundiales reales de HOY y eval\xFAa objetivamente si conviene COMPRAR, VENDER o ESPERAR en temporalidad 15m para estos activos:

${snapshotsSummary}

Responde EXCLUSIVAMENTE con un objeto JSON v\xE1lido con la clave "verdicts":
{
  "verdicts": {
    "SIMBOLO": {
      "action": "COMPRAR" | "VENDER" | "ESPERAR",
      "confidence": n\xFAmero 10..99,
      "macroReason": "1 frase concreta con el factor real que justifica la se\xF1al.",
      "stopLoss": n\xFAmero,
      "takeProfit": n\xFAmero
    }
  }
}`;
    void runUnifiedAIJson({
      preferred: "AUTO",
      systemInstruction: "Analiza de forma ver\xEDdica usando eventos mundiales actuales e indicadores en vivo. Devuelve \xFAnicamente JSON v\xE1lido en espa\xF1ol.",
      prompt,
      liveNewsQuery: { symbol: targetAssets[0].symbol, name: "forex crypto gold stocks" }
    }).then(({ parsed, sources }) => {
      const rawVerdicts = parsed.verdicts && typeof parsed.verdicts === "object" ? parsed.verdicts : {};
      const ts = Date.now();
      for (const a of targetAssets) {
        const entry = rawVerdicts[a.symbol];
        if (!entry) continue;
        const rawAct = String(entry.action || "").toUpperCase();
        const action = rawAct === "COMPRAR" || rawAct === "VENDER" ? rawAct : "ESPERAR";
        const slNum = Number(entry.stopLoss);
        const tpNum = Number(entry.takeProfit);
        upsertUserAiVerdict(user.userId, {
          symbol: a.symbol,
          action,
          confidence: Math.min(99, Math.max(10, Number(entry.confidence) || 65)),
          macroReason: typeof entry.macroReason === "string" && entry.macroReason.trim() ? entry.macroReason.trim() : "Evaluado con noticias globales e indicadores en vivo.",
          stopLoss: Number.isFinite(slNum) && slNum > a.price * 0.45 && slNum < a.price * 1.8 ? Number(slNum.toFixed(a.decimals)) : void 0,
          takeProfit: Number.isFinite(tpNum) && tpNum > a.price * 0.45 && tpNum < a.price * 1.8 ? Number(tpNum.toFixed(a.decimals)) : void 0,
          sources,
          updatedAt: ts
        });
      }
    }).catch(() => {
    });
  }
  function scanUserAutoTradeSignals(user, primaryTimeframe = "15m") {
    const rules = sanitizeTradingRules(user.tradingRules);
    const pool = getScopedPoolForUser(user);
    const now = Date.now();
    const effectiveSource = rules.autoTradeSignalSource === "TECHNICAL" || user.aiAnalysisEnabled === false && rules.autoTradeSignalSource !== "AI_NEWS" ? "TECHNICAL" : rules.autoTradeSignalSource || "HYBRID";
    const evaluated = pool.map((asset) => {
      const byTf = {};
      for (const tf of ALL_AUTO_TRADE_TIMEFRAMES) {
        byTf[tf] = market.getCandles(asset.symbol, tf, 90);
      }
      const aiVerdict = effectiveSource !== "TECHNICAL" ? getValidUserAiVerdict(user.userId, asset.symbol) : void 0;
      return analyzeAssetAllChartsForAutoTrade({
        asset,
        candlesByTimeframe: byTf,
        minConfidence: rules.autoTradeMinConfidence,
        primaryTimeframe,
        signalSource: effectiveSource,
        quantFilterEnabled: Boolean(rules.quantFilterEnabled),
        aiVerdict,
        evaluatedAt: now
      });
    });
    evaluated.sort((a, b) => {
      if (a.eligible !== b.eligible) return a.eligible ? -1 : 1;
      return b.confidence - a.confidence;
    });
    return evaluated;
  }
  async function executeAutomatedTradeCycle(user, capitalSnap, primaryTimeframe = "15m") {
    const activeLock = inFlightAutoCycleByUser.get(user.userId);
    if (activeLock) {
      return activeLock;
    }
    const runner = runAutomatedTradeCycleInner(user, capitalSnap, primaryTimeframe).finally(() => {
      inFlightAutoCycleByUser.delete(user.userId);
    });
    inFlightAutoCycleByUser.set(user.userId, runner);
    return runner;
  }
  async function runAutomatedTradeCycleInner(user, capitalSnap, primaryTimeframe = "15m") {
    const rules = sanitizeTradingRules(user.tradingRules);
    const now = Date.now();
    let targetCapitalCreds = null;
    let targetCapitalLabel = "Capital.com";
    let resolvedCapitalSnap = capitalSnap;
    let capitalFetchError = null;
    if (resolvedCapitalSnap) {
      targetCapitalCreds = resolvedCapitalSnap.creds;
      targetCapitalLabel = resolvedCapitalSnap.exchangeLabel || (resolvedCapitalSnap.creds.mode === "Live" ? "Capital.com Live" : "Capital.com Demo");
    } else if (rules.autoTradeTargetExchangeId && rules.autoTradeTargetExchangeId !== "AUTO" && rules.autoTradeTargetExchangeId !== "SIMULATOR") {
      const cap = user.exchanges.find(
        (e) => e.id === rules.autoTradeTargetExchangeId && e.provider === "Capital.com"
      );
      if (cap) {
        const creds = store.getDecryptedExchangeCredentials(user.userId, cap.id);
        if (creds?.identifier) {
          targetCapitalCreds = {
            apiKey: creds.apiKey,
            identifier: creds.identifier,
            apiPassword: creds.apiSecret,
            mode: cap.mode
          };
          targetCapitalLabel = `${cap.label} (${cap.mode === "Paper" ? "Demo" : "Live"})`;
        }
      }
    } else {
      const cap = user.exchanges.find((e) => e.provider === "Capital.com" && e.status === "Verificado") || user.exchanges.find((e) => e.provider === "Capital.com");
      if (cap) {
        const creds = store.getDecryptedExchangeCredentials(user.userId, cap.id);
        if (creds?.identifier) {
          targetCapitalCreds = {
            apiKey: creds.apiKey,
            identifier: creds.identifier,
            apiPassword: creds.apiSecret,
            mode: cap.mode
          };
          targetCapitalLabel = `${cap.label} (${cap.mode === "Paper" ? "Demo" : "Live"})`;
        }
      }
    }
    if (targetCapitalCreds && !resolvedCapitalSnap && rules.autoTradeEnabled && !user.vaultLocked) {
      try {
        const liveSnap = await fetchCapitalAccountSnapshot(targetCapitalCreds);
        resolvedCapitalSnap = {
          creds: targetCapitalCreds,
          positions: liveSnap.positions,
          exchangeLabel: targetCapitalLabel
        };
      } catch (err) {
        capitalFetchError = err instanceof Error ? err.message : "No se pudo consultar Capital.com.";
        recordAutoTradeError(user, "Capital.com", capitalFetchError);
        targetCapitalCreds = null;
      }
    }
    if (rules.autoTradeEnabled && !user.vaultLocked) {
      const poolSymbols = getScopedPoolForUser(user).map((a) => a.symbol);
      if (targetCapitalCreds) {
        const envLbl = targetCapitalCreds.mode === "Live" ? "Capital.com Live" : "Capital.com Demo";
        await syncPoolCapitalCandlesSafe(targetCapitalCreds, poolSymbols, envLbl);
      } else {
        await market.syncLivePublicFallbackQuotes();
      }
      maybeTriggerBackgroundAiScan(user);
    }
    const { closedEvents, guardStatuses } = await evaluateUserRiskGuards(
      user,
      resolvedCapitalSnap ? { creds: resolvedCapitalSnap.creds, positions: resolvedCapitalSnap.positions } : void 0
    );
    const candidates = scanUserAutoTradeSignals(user, primaryTimeframe);
    const openedEvents = [];
    const schedule = evaluateTradingSchedule(rules, now);
    const recentErrors = (autoTradeErrorsByUser.get(user.userId) ?? []).filter(
      (e) => now - e.at < 15 * 6e4
    );
    if (!rules.autoTradeEnabled) {
      return {
        closedEvents,
        openedEvents,
        guardStatuses,
        candidates,
        autoTradeDiagnostics: {
          blockedBy: "DISABLED",
          message: "Automatizaci\xF3n pausada.",
          scheduleWindowLabel: schedule.windowLabel,
          currentTimeLabel: schedule.currentTimeLabel,
          openPositionsCount: resolvedCapitalSnap?.positions.length ?? 0,
          maxPositions: rules.autoTradeMaxPositions,
          lastErrors: recentErrors,
          evaluatedAt: now
        }
      };
    }
    if (user.vaultLocked) {
      return {
        closedEvents,
        openedEvents,
        guardStatuses,
        candidates,
        autoTradeDiagnostics: {
          blockedBy: "LOCKED",
          message: "La b\xF3veda est\xE1 bloqueada. Desbloqu\xE9ala para operar autom\xE1ticamente.",
          scheduleWindowLabel: schedule.windowLabel,
          currentTimeLabel: schedule.currentTimeLabel,
          openPositionsCount: resolvedCapitalSnap?.positions.length ?? 0,
          maxPositions: rules.autoTradeMaxPositions,
          lastErrors: recentErrors,
          evaluatedAt: now
        }
      };
    }
    if (!targetCapitalCreds) {
      return {
        closedEvents,
        openedEvents,
        guardStatuses,
        candidates,
        autoTradeDiagnostics: {
          blockedBy: "NO_CAPITAL",
          message: capitalFetchError || "Conecta o verifica tu cuenta de Capital.com en Seguridad y APIs para enviar \xF3rdenes.",
          scheduleWindowLabel: schedule.windowLabel,
          currentTimeLabel: schedule.currentTimeLabel,
          openPositionsCount: 0,
          maxPositions: rules.autoTradeMaxPositions,
          lastErrors: recentErrors,
          evaluatedAt: now
        }
      };
    }
    for (const closed of closedEvents) {
      lastAutoTradeAtByUserSymbol.set(`${user.userId}:${closed.symbol}`, now);
    }
    const currentPositions = [...resolvedCapitalSnap?.positions ?? []];
    let dirty = false;
    if (rules.autoTradeCloseOnOppositeSignal !== false && currentPositions.length > 0) {
      for (const cand of candidates) {
        if (!cand.eligible) continue;
        if (cand.action !== "COMPRAR" && cand.action !== "VENDER") continue;
        const desiredSide = cand.action === "COMPRAR" ? "BUY" : "SELL";
        const capEpic = mapSymbolToCapitalEpic(cand.symbol);
        const oppositeOpen = currentPositions.filter(
          (p) => (p.epic === cand.symbol || (capEpic ? p.epic === capEpic : false)) && p.direction !== desiredSide
        );
        for (const opp of oppositeOpen) {
          try {
            await closeCapitalPosition(targetCapitalCreds, opp.dealId);
            const idx = currentPositions.findIndex((p) => p.dealId === opp.dealId);
            if (idx >= 0) currentPositions.splice(idx, 1);
            if (user.positionPeaks) {
              delete user.positionPeaks[`CAP:${opp.dealId}`];
            }
            lastAutoTradeAtByUserSymbol.set(`${user.userId}:${cand.symbol}`, now);
            const closeReason = `Cierre por se\xF1al contraria ${cand.action} ${cand.confidence}% en ${cand.symbol}`;
            const closePrice = opp.direction === "BUY" ? opp.bid || opp.level : opp.offer || opp.level;
            user.transactions.unshift({
              id: `AUTO-REV-${opp.dealId.slice(0, 7)}`,
              timestamp: now,
              symbol: cand.symbol,
              type: opp.direction === "BUY" ? "VENTA" : "COMPRA",
              orderType: "MARKET",
              quantity: opp.size,
              price: Number(closePrice.toFixed(cand.decimals)),
              total: Number((opp.size * closePrice).toFixed(2)),
              fee: 0,
              pnl: Number(opp.upl.toFixed(2)),
              exchange: targetCapitalLabel,
              notes: closeReason
            });
            const notif = {
              id: `NOTIF-${crypto3.randomUUID().slice(0, 6)}`,
              title: `Auto-Cierre contrario: ${cand.symbol}`,
              message: closeReason,
              symbol: cand.symbol,
              severity: opp.upl >= 0 ? "success" : "warning",
              createdAt: now,
              read: false
            };
            user.notifications.unshift(notif);
            if (user.notifications.length > 40) user.notifications.pop();
            broadcastToUser(user.userId, "notification:new", notif);
            dispatchNativePushToUser(user, notif);
            closedEvents.push({
              source: "CAPITAL",
              symbol: cand.symbol,
              triggerType: "OPPOSITE_SIGNAL",
              reason: closeReason,
              pnl: Number(opp.upl.toFixed(2))
            });
            dirty = true;
          } catch (err) {
            const errMsg = err instanceof Error ? err.message : "No se pudo cerrar la posici\xF3n contraria.";
            recordAutoTradeError(user, cand.symbol, errMsg);
          }
        }
      }
    }
    if (!schedule.canOpenNewTrades) {
      if (dirty) {
        store.save();
        broadcastToUser(user.userId, "workspace:sync", store.toPublicWorkspace(user));
      }
      return {
        closedEvents,
        openedEvents,
        guardStatuses,
        candidates,
        autoTradeDiagnostics: {
          blockedBy: "SCHEDULE",
          message: `Bloqueado por horario (${schedule.windowLabel} ${schedule.timezone} \xB7 hora actual ${schedule.currentTimeLabel}). Desactiva el horario si deseas operar a cualquier hora.`,
          scheduleWindowLabel: schedule.windowLabel,
          currentTimeLabel: schedule.currentTimeLabel,
          openPositionsCount: currentPositions.length,
          maxPositions: rules.autoTradeMaxPositions,
          lastErrors: recentErrors,
          evaluatedAt: now
        }
      };
    }
    if (currentPositions.length >= rules.autoTradeMaxPositions) {
      if (dirty) {
        store.save();
        broadcastToUser(user.userId, "workspace:sync", store.toPublicWorkspace(user));
      }
      return {
        closedEvents,
        openedEvents,
        guardStatuses,
        candidates,
        autoTradeDiagnostics: {
          blockedBy: "MAX_POSITIONS",
          message: `L\xEDmite m\xE1ximo alcanzado: ${currentPositions.length}/${rules.autoTradeMaxPositions} posiciones abiertas simult\xE1neas.`,
          scheduleWindowLabel: schedule.windowLabel,
          currentTimeLabel: schedule.currentTimeLabel,
          openPositionsCount: currentPositions.length,
          maxPositions: rules.autoTradeMaxPositions,
          lastErrors: recentErrors,
          evaluatedAt: now
        }
      };
    }
    let skippedReason = null;
    for (const cand of candidates) {
      if (!cand.eligible) continue;
      if (cand.action !== "COMPRAR" && cand.action !== "VENDER") continue;
      const desiredSide = cand.action === "COMPRAR" ? "BUY" : "SELL";
      if (rules.autoTradeSideMode === "BUY_ONLY" && desiredSide !== "BUY") {
        skippedReason = `${cand.symbol} dio se\xF1al VENDER ${cand.confidence}%, pero tienes seleccionado "Solo Comprar".`;
        continue;
      }
      if (rules.autoTradeSideMode === "SELL_ONLY" && desiredSide !== "SELL") {
        skippedReason = `${cand.symbol} dio se\xF1al COMPRAR ${cand.confidence}%, pero tienes seleccionado "Solo Vender".`;
        continue;
      }
      const cooldownAt = lastAutoTradeAtByUserSymbol.get(`${user.userId}:${cand.symbol}`) ?? 0;
      if (now - cooldownAt < 4e3) {
        skippedReason = `${cand.symbol} en enfriamiento de 4s tras operaci\xF3n reciente.`;
        continue;
      }
      const asset = market.getAsset(cand.symbol);
      if (!asset || asset.price <= 0) continue;
      const capEpic = mapSymbolToCapitalEpic(asset.symbol);
      const sameDirectionOpen = currentPositions.some(
        (p) => (p.epic === asset.symbol || (capEpic ? p.epic === capEpic : false)) && p.direction === desiredSide
      );
      if (sameDirectionOpen) {
        skippedReason = `${asset.symbol} ya tiene una posici\xF3n abierta en ${desiredSide}.`;
        continue;
      }
      const anyDirectionOpen = currentPositions.some(
        (p) => p.epic === asset.symbol || (capEpic ? p.epic === capEpic : false)
      );
      if (anyDirectionOpen) {
        skippedReason = `${asset.symbol} ya tiene una posici\xF3n contraria abierta (activa "Cerrar contrarias").`;
        continue;
      }
      const qty = computeCapitalOrderQuantity(asset.symbol, asset.price, rules.autoTradeAmountUsd);
      if (qty <= 0) continue;
      if (resolvedCapitalSnap?.accounts) {
        recordCapitalEquity(user.userId, resolvedCapitalSnap.accounts);
      }
      const { equity: userEquity, available: userAvailable } = resolveUserEquity(
        user,
        Math.max(100, rules.autoTradeAmountUsd * Math.max(1, rules.autoTradeMaxPositions))
      );
      const brokerClient = new CapitalBrokerClient(targetCapitalCreds);
      const riskManager = new RiskManager(user.quantRiskConfig);
      const quoteMeta = await brokerClient.getLiveQuoteMetadata(asset.symbol);
      const assetSpread = quoteMeta?.spread ?? (asset.bid && asset.offer && asset.offer >= asset.bid ? asset.offer - asset.bid : 0);
      const refPrice = desiredSide === "BUY" ? quoteMeta?.offer || asset.offer || asset.price : quoteMeta?.bid || asset.bid || asset.price;
      const autoSnap = computeTechnicalSnapshot(market.getCandles(asset.symbol, "1H"), asset.price);
      const preTrade = riskManager.validatePreTrade({
        symbol: asset.symbol,
        side: desiredSide,
        source: "AUTO",
        orderType: "MARKET",
        accountEquity: userEquity,
        availableBalance: userAvailable,
        requestedQuantity: qty,
        referencePrice: refPrice,
        bid: quoteMeta?.bid || asset.bid,
        offer: quoteMeta?.offer || asset.offer,
        spread: assetSpread,
        stopLossPrice: cand.stopLoss,
        atr: autoSnap.atr14 ?? void 0,
        dailyRealizedPnl: computeDailyRealizedPnl(user.transactions),
        minDealSize: quoteMeta?.minDealSize
      });
      if (!preTrade.allowed) {
        const rejectReason = preTrade.reasons.join(" | ");
        const { nextList } = orderTelemetry.record(user.orderTelemetry, {
          symbol: asset.symbol,
          side: desiredSide,
          source: "AUTO",
          orderType: "MARKET",
          status: "REJECTED",
          requestedPrice: refPrice,
          decision: preTrade,
          rejectionReason: rejectReason
        });
        user.orderTelemetry = nextList;
        lastAutoTradeAtByUserSymbol.set(`${user.userId}:${asset.symbol}`, now);
        recordAutoTradeError(user, asset.symbol, `RiskManager: ${rejectReason}`);
        skippedReason = `${asset.symbol}: ${rejectReason}`;
        dirty = true;
        continue;
      }
      const ruleNote = `Auto-Trade ${cand.confidence}% (${cand.alignedTimeframes}/${cand.totalTimeframes} gr\xE1ficos \xB7 Hist ${cand.historicalWinRatePct}%) \xB7 SL/TP +$${rules.fixedDollarTakeProfitUsd}/-$${rules.fixedDollarStopLossUsd} \xB7 Trailing ${rules.tpActivationPct}%`;
      try {
        const capOrder = await brokerClient.placeOrder({
          appSymbol: asset.symbol,
          side: desiredSide,
          orderType: "MARKET",
          quantity: preTrade.finalQuantity,
          stopLoss: cand.stopLoss,
          takeProfit: cand.takeProfit
        });
        const { nextList } = orderTelemetry.record(user.orderTelemetry, {
          symbol: asset.symbol,
          side: desiredSide,
          source: "AUTO",
          orderType: "MARKET",
          status: "EXECUTED",
          requestedPrice: refPrice,
          executedPrice: capOrder.executedPrice ?? refPrice,
          decision: {
            ...preTrade,
            spread: capOrder.spread ?? preTrade.spread,
            spreadPct: capOrder.spread && refPrice > 0 ? Number((capOrder.spread / refPrice * 100).toFixed(4)) : preTrade.spreadPct
          },
          dealReference: capOrder.dealReference
        });
        user.orderTelemetry = nextList;
        lastAutoTradeAtByUserSymbol.set(`${user.userId}:${asset.symbol}`, now);
        const executedFill = capOrder.executedPrice ?? asset.price;
        user.transactions.unshift({
          id: `AUTO-${capOrder.dealReference.slice(0, 7)}`,
          timestamp: now,
          symbol: asset.symbol,
          type: desiredSide === "BUY" ? "COMPRA" : "VENTA",
          orderType: "MARKET",
          quantity: capOrder.size,
          price: Number(executedFill.toFixed(asset.decimals)),
          total: Number((capOrder.size * executedFill).toFixed(2)),
          fee: 0,
          exchange: targetCapitalLabel,
          notes: `${ruleNote} \xB7 Ref ${capOrder.dealReference}`
        });
        const notif = {
          id: `NOTIF-${crypto3.randomUUID().slice(0, 6)}`,
          title: `Auto-Trade ${desiredSide === "BUY" ? "Compra" : "Venta"}: ${asset.symbol} (${cand.confidence}%)`,
          message: `${ruleNote}`,
          symbol: asset.symbol,
          severity: "success",
          createdAt: now,
          read: false
        };
        user.notifications.unshift(notif);
        if (user.notifications.length > 40) user.notifications.pop();
        broadcastToUser(user.userId, "notification:new", notif);
        dispatchNativePushToUser(user, notif);
        openedEvents.push({
          source: "CAPITAL",
          symbol: asset.symbol,
          side: desiredSide,
          confidence: cand.confidence,
          quantity: capOrder.size,
          price: executedFill,
          reason: ruleNote
        });
        dirty = true;
        break;
      } catch (err) {
        lastAutoTradeAtByUserSymbol.set(`${user.userId}:${asset.symbol}`, now);
        const errMsg = err instanceof Error ? err.message : "Error ejecutando orden autom\xE1tica en Capital.com.";
        const { nextList } = orderTelemetry.record(user.orderTelemetry, {
          symbol: asset.symbol,
          side: desiredSide,
          source: "AUTO",
          orderType: "MARKET",
          status: "BROKER_ERROR",
          requestedPrice: refPrice,
          decision: preTrade,
          rejectionReason: errMsg
        });
        user.orderTelemetry = nextList;
        recordAutoTradeError(user, asset.symbol, errMsg);
        skippedReason = `${asset.symbol}: ${errMsg}`;
        dirty = true;
        continue;
      }
    }
    if (dirty) {
      store.save();
      broadcastToUser(user.userId, "workspace:sync", store.toPublicWorkspace(user));
    }
    const updatedErrors = (autoTradeErrorsByUser.get(user.userId) ?? []).filter(
      (e) => now - e.at < 15 * 6e4
    );
    const readyCount = candidates.filter((c) => c.eligible).length;
    const diagMessage = openedEvents.length > 0 ? `Orden ejecutada autom\xE1ticamente: ${openedEvents[0].side} ${openedEvents[0].symbol} (${openedEvents[0].confidence}%).` : skippedReason ? skippedReason : readyCount > 0 ? `${readyCount} activo(s) listos >= ${rules.autoTradeMinConfidence}% listos para ejecutar.` : `Vigilando en tiempo real: esperando se\xF1al >= ${rules.autoTradeMinConfidence}%.`;
    return {
      closedEvents,
      openedEvents,
      guardStatuses,
      candidates,
      autoTradeDiagnostics: {
        blockedBy: "NONE",
        message: diagMessage,
        scheduleWindowLabel: schedule.windowLabel,
        currentTimeLabel: schedule.currentTimeLabel,
        openPositionsCount: currentPositions.length + openedEvents.length,
        maxPositions: rules.autoTradeMaxPositions,
        lastErrors: updatedErrors,
        evaluatedAt: now
      }
    };
  }
  function requireAuth(req, res, next) {
    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith("Bearer ")) {
      res.status(401).json({ error: "Sesi\xF3n requerida. Inicia sesi\xF3n para continuar." });
      return;
    }
    const token = authHeader.slice(7).trim();
    const payload = verifySessionToken(token);
    if (!payload) {
      res.status(401).json({ error: "Token de sesi\xF3n inv\xE1lido o expirado." });
      return;
    }
    let user = store.getUserById(payload.userId);
    if (!user && payload.userId === "owner-vault" && store.isEnvLoginActive()) {
      user = store.ensureEnvOwnerUser(payload.email);
    }
    if (!user) {
      res.status(401).json({ error: "Usuario no encontrado." });
      return;
    }
    req.auth = { user, deviceId: payload.deviceId };
    next();
  }
  function requireUnlocked(req, res, next) {
    if (req.auth?.user.vaultLocked) {
      res.status(423).json({ error: "La b\xF3veda est\xE1 bloqueada. Verifica tu identidad para operar." });
      return;
    }
    next();
  }
  app.get("/api/health", (_req, res) => {
    const aiStatus = getAIProvidersStatus();
    res.json({
      status: "ok",
      time: Date.now(),
      serverless: Boolean(process.env.VERCEL),
      capitalEnvConfigured: Boolean(
        process.env.CAPITAL_API_KEY?.trim() && process.env.CAPITAL_IDENTIFIER?.trim() && process.env.CAPITAL_API_PASSWORD?.trim()
      ),
      metaAiConfigured: aiStatus.metaConfigured,
      geminiConfigured: aiStatus.geminiConfigured
    });
  });
  app.get("/api/ai/status", requireAuth, (_req, res) => {
    res.json(getAIProvidersStatus());
  });
  app.get("/api/market/assets", requireAuth, async (req, res) => {
    await syncMarketForUser(req.auth.user);
    maybeTickServerless();
    res.json({ assets: market.getAssets() });
  });
  app.get("/api/market/signals", requireAuth, async (req, res) => {
    await syncMarketForUser(req.auth.user);
    maybeTickServerless();
    const tf = req.query.timeframe || "1H";
    const validTf = ["1m", "5m", "15m", "1H", "1D"];
    const timeframe = validTf.includes(tf) ? tf : "1H";
    res.json({ timeframe, signals: market.getSignals(timeframe) });
  });
  app.get("/api/market/charts", requireAuth, async (req, res) => {
    await syncMarketForUser(req.auth.user);
    maybeTickServerless();
    const tf = req.query.timeframe || "1H";
    const validTf = ["1m", "5m", "15m", "1H", "1D"];
    const timeframe = validTf.includes(tf) ? tf : "1H";
    const rawLimit = Number(req.query.limit) || 120;
    const limit = Math.min(160, Math.max(24, rawLimit));
    const assets = market.getAssets();
    const charts = {};
    for (const asset of assets) {
      charts[asset.symbol] = market.getCandles(asset.symbol, timeframe, limit);
    }
    res.json({ timeframe, charts });
  });
  app.get("/api/market/candles/:symbol", requireAuth, async (req, res) => {
    const symbol = decodeURIComponent(req.params.symbol);
    const timeframe = req.query.timeframe || "1H";
    const validTf = ["1m", "5m", "15m", "1H", "1D"];
    if (!validTf.includes(timeframe)) {
      res.status(400).json({ error: "Temporalidad inv\xE1lida." });
      return;
    }
    const asset = market.getAsset(symbol);
    if (!asset) {
      res.status(404).json({ error: "Activo no encontrado." });
      return;
    }
    const user = req.auth.user;
    let capitalCandlesLoaded = false;
    const capEx = user.exchanges.find((e) => e.provider === "Capital.com" && e.status === "Verificado") || user.exchanges.find((e) => e.provider === "Capital.com");
    if (capEx) {
      const creds = store.getDecryptedExchangeCredentials(user.userId, capEx.id);
      if (creds?.identifier) {
        try {
          const capCandles = await fetchCapitalPrices(
            {
              apiKey: creds.apiKey,
              identifier: creds.identifier,
              apiPassword: creds.apiSecret,
              mode: capEx.mode
            },
            symbol,
            timeframe,
            160
          );
          if (capCandles.length > 0) {
            market.setExternalCandles(
              symbol,
              timeframe,
              capCandles,
              capEx.mode === "Live" ? "Capital.com Live" : "Capital.com Demo"
            );
            capitalCandlesLoaded = true;
          }
        } catch {
        }
      }
    }
    if (!capitalCandlesLoaded) {
      await syncMarketForUser(user);
    }
    const updatedAsset = market.getAsset(symbol) ?? asset;
    const candles = market.getCandles(symbol, timeframe, 160);
    const snapshot = computeTechnicalSnapshot(candles);
    res.json({ asset: updatedAsset, timeframe, candles, snapshot });
  });
  app.get("/api/news", requireAuth, (req, res) => {
    const symbol = typeof req.query.symbol === "string" ? req.query.symbol : "ALL";
    res.json({ news: market.getNews(symbol) });
  });
  app.post("/api/backtest", requireAuth, (req, res) => {
    const body = req.body;
    const symbol = typeof body.symbol === "string" ? body.symbol : "NVDA";
    const timeframe = body.timeframe && ["1m", "5m", "15m", "1H", "1D"].includes(body.timeframe) ? body.timeframe : "1H";
    const strategy = body.strategy || "ema_crossover";
    const initialCapital = Number(body.initialCapital) || 1e4;
    const positionSizePct = Number(body.positionSizePct) || 50;
    const stopLossPct = Number(body.stopLossPct) || 4;
    const takeProfitPct = Number(body.takeProfitPct) || 8;
    const commissionPct = Number(body.commissionPct) >= 0 ? Number(body.commissionPct) : 0.1;
    const candleCount = Math.min(240, Math.max(60, Number(body.candleCount) || 160));
    if (initialCapital < 100 || initialCapital > 1e7) {
      res.status(400).json({ error: "Capital inicial debe estar entre $100 y $10,000,000." });
      return;
    }
    const candles = market.getCandles(symbol, timeframe, candleCount);
    if (candles.length < 40) {
      res.status(404).json({ error: "No hay suficientes velas hist\xF3ricas para este activo." });
      return;
    }
    const result = runBacktest(candles, {
      symbol,
      timeframe,
      strategy,
      initialCapital,
      positionSizePct,
      stopLossPct,
      takeProfitPct,
      commissionPct,
      candleCount
    });
    res.json({ result });
  });
  app.get("/api/auth/status", (_req, res) => {
    res.json({
      requiresLogin: true,
      needsSetup: store.isSetupRequired(),
      envControlled: store.isEnvLoginActive(),
      serverless: Boolean(process.env.VERCEL)
    });
  });
  app.post("/api/auth/setup", (req, res) => {
    if (!store.isSetupRequired()) {
      res.status(409).json({
        error: "El acceso privado ya est\xE1 configurado. Inicia sesi\xF3n con tu usuario y clave."
      });
      return;
    }
    const { email, displayName, password, deviceId: reqDevId, deviceName, platform } = req.body;
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      res.status(400).json({ error: "Ingresa un correo electr\xF3nico v\xE1lido." });
      return;
    }
    if (!password || password.length < 8) {
      res.status(400).json({ error: "La contrase\xF1a debe tener al menos 8 caracteres." });
      return;
    }
    const owner = store.claimOwnerAccount(email, password, displayName);
    const deviceId = typeof reqDevId === "string" && reqDevId.trim() ? reqDevId.trim().slice(0, 48) : `dev-${crypto3.randomUUID().slice(0, 8)}`;
    store.upsertDevice(owner.userId, {
      id: deviceId,
      name: deviceName?.slice(0, 60) || "Dispositivo Principal",
      platform: platform?.slice(0, 40) || "Web",
      lastActiveAt: Date.now(),
      online: true
    });
    const token = signSessionToken({ userId: owner.userId, deviceId, email: owner.email });
    res.status(201).json({
      token,
      deviceId,
      envControlled: store.isEnvLoginActive(),
      serverless: Boolean(process.env.VERCEL),
      workspace: store.toPublicWorkspace(owner)
    });
  });
  app.post("/api/auth/demo", (_req, res) => {
    res.status(403).json({
      error: "El acceso demo autom\xE1tico est\xE1 deshabilitado. Inicia sesi\xF3n con tus credenciales."
    });
  });
  app.post("/api/auth/register", (_req, res) => {
    res.status(403).json({
      error: "El registro p\xFAblico est\xE1 deshabilitado en este terminal privado."
    });
  });
  app.post("/api/auth/login", (req, res) => {
    if (store.isSetupRequired()) {
      res.status(409).json({
        error: "Primero configura tu usuario y clave inicial de acceso."
      });
      return;
    }
    const { email, password, totpCode, deviceId: reqDevId, deviceName, platform } = req.body;
    if (!email || !password) {
      res.status(400).json({ error: "Correo y contrase\xF1a requeridos." });
      return;
    }
    const user = store.verifyLoginCredentials(email, password);
    if (!user) {
      res.status(401).json({
        error: store.isEnvLoginActive() ? 'Usuario o clave incorrectos. Verifica que el correo (sin espacios ni ".cor") y la contrase\xF1a coincidan exactamente con APP_LOGIN_EMAIL y APP_LOGIN_PASSWORD en Vercel.' : "Usuario o clave incorrectos."
      });
      return;
    }
    if (user.twoFactorEnabled && user.totpSecret) {
      if (!totpCode) {
        res.status(200).json({ requires2FA: true });
        return;
      }
      if (!verifyTotpCode(user.totpSecret, totpCode)) {
        res.status(401).json({ error: "C\xF3digo 2FA de 6 d\xEDgitos incorrecto." });
        return;
      }
    }
    const deviceId = typeof reqDevId === "string" && reqDevId.trim() ? reqDevId.trim().slice(0, 48) : `dev-${crypto3.randomUUID().slice(0, 8)}`;
    store.upsertDevice(user.userId, {
      id: deviceId,
      name: deviceName?.slice(0, 60) || "Dispositivo Verificado",
      platform: platform?.slice(0, 40) || "Web",
      lastActiveAt: Date.now(),
      online: true
    });
    const token = signSessionToken({ userId: user.userId, deviceId, email: user.email });
    res.json({
      token,
      deviceId,
      envControlled: store.isEnvLoginActive(),
      serverless: Boolean(process.env.VERCEL),
      workspace: store.toPublicWorkspace(user)
    });
  });
  app.get("/api/workspace", requireAuth, (req, res) => {
    res.json({ workspace: store.toPublicWorkspace(req.auth.user) });
  });
  app.post("/api/user/preferences", requireAuth, (req, res) => {
    const user = req.auth.user;
    const {
      theme,
      riskProfile,
      autoSignalsEnabled,
      aiAnalysisEnabled,
      favoriteSymbols,
      refreshIntervalSec,
      tradingRules
    } = req.body;
    if (theme === "dark" || theme === "light") {
      user.theme = theme;
    }
    if (riskProfile && ["Conservador", "Moderado", "Agresivo"].includes(riskProfile)) {
      user.riskProfile = riskProfile;
    }
    if (typeof autoSignalsEnabled === "boolean") {
      user.autoSignalsEnabled = autoSignalsEnabled;
    }
    if (typeof aiAnalysisEnabled === "boolean") {
      user.aiAnalysisEnabled = aiAnalysisEnabled;
    }
    if (Array.isArray(favoriteSymbols)) {
      const validSymbols = new Set(market.getAssets().map((a) => a.symbol));
      const cleanFavs = Array.from(
        new Set(
          favoriteSymbols.filter((s) => typeof s === "string").map((s) => s.trim()).filter((s) => validSymbols.has(s))
        )
      );
      user.favoriteSymbols = cleanFavs;
    }
    if (refreshIntervalSec === 2 || refreshIntervalSec === 5) {
      user.refreshIntervalSec = refreshIntervalSec;
    }
    if (tradingRules && typeof tradingRules === "object") {
      user.tradingRules = sanitizeTradingRules({
        ...sanitizeTradingRules(user.tradingRules),
        ...tradingRules
      });
    }
    store.save();
    const workspace = store.toPublicWorkspace(user);
    broadcastToUser(user.userId, "workspace:sync", workspace);
    res.json({ workspace });
  });
  app.post("/api/portfolio/funds", requireAuth, requireUnlocked, (_req, res) => {
    res.status(400).json({
      error: "Los dep\xF3sitos, retiros y saldo disponible se gestionan directamente en tu cuenta oficial de Capital.com."
    });
  });
  app.post("/api/orders", requireAuth, requireUnlocked, async (req, res) => {
    const user = req.auth.user;
    const {
      symbol,
      side,
      orderType,
      quantity,
      limitPrice,
      stopLoss,
      takeProfit,
      exchangeId,
      tradingRules
    } = req.body;
    if (mergeRequestTradingRules(user, tradingRules)) {
      store.save();
    }
    if (!symbol || side !== "BUY" && side !== "SELL") {
      res.status(400).json({ error: "Par\xE1metros de orden incompletos." });
      return;
    }
    const asset = market.getAsset(symbol);
    if (!asset) {
      res.status(404).json({ error: "Activo no encontrado." });
      return;
    }
    const qty = Number(quantity);
    if (!Number.isFinite(qty) || qty <= 0) {
      res.status(400).json({ error: "La cantidad debe ser mayor a cero." });
      return;
    }
    const rules = sanitizeTradingRules(user.tradingRules);
    const schedule = evaluateTradingSchedule(rules);
    if (!schedule.canOpenNewTrades) {
      res.status(403).json({
        error: `Fuera de horario de operaci\xF3n (${schedule.windowLabel} ${schedule.timezone}). Hora actual: ${schedule.currentTimeLabel}. Desactiva el horario en la barra de control si necesitas operar en modo prueba.`
      });
      return;
    }
    const targetConnector = (exchangeId && exchangeId !== "SIMULATOR" ? user.exchanges.find((ex) => ex.id === exchangeId && ex.provider === "Capital.com") : void 0) || user.exchanges.find((ex) => ex.provider === "Capital.com" && ex.status === "Verificado") || user.exchanges.find((ex) => ex.provider === "Capital.com");
    if (!targetConnector) {
      res.status(400).json({
        error: "Conecta tu cuenta de Capital.com (Demo o Real) en Seguridad y APIs para enviar \xF3rdenes."
      });
      return;
    }
    const creds = store.getDecryptedExchangeCredentials(user.userId, targetConnector.id);
    if (!creds || !creds.identifier) {
      res.status(400).json({
        error: "No se pudieron descifrar las credenciales de Capital.com. Vuelve a vincular tu cuenta en Seguridad y APIs."
      });
      return;
    }
    const execPrice = orderType === "LIMIT" && Number(limitPrice) > 0 ? Number(limitPrice) : asset.price;
    const brokerClient = new CapitalBrokerClient({
      apiKey: creds.apiKey,
      identifier: creds.identifier,
      apiPassword: creds.apiSecret,
      mode: creds.connection.mode
    });
    const riskManager = new RiskManager(user.quantRiskConfig);
    const quoteMeta = await brokerClient.getLiveQuoteMetadata(asset.symbol);
    const resolvedSpread = quoteMeta?.spread ?? (asset.bid && asset.offer && asset.offer >= asset.bid ? asset.offer - asset.bid : 0);
    const refPrice = orderType === "MARKET" || !orderType ? side === "BUY" ? quoteMeta?.offer || asset.offer || execPrice : quoteMeta?.bid || asset.bid || execPrice : execPrice;
    const { equity: userEquity, available: userAvailable } = resolveUserEquity(
      user,
      Math.max(1e3, rules.autoTradeAmountUsd * Math.max(1, rules.autoTradeMaxPositions))
    );
    const techSnap = computeTechnicalSnapshot(market.getCandles(asset.symbol, "1H"), asset.price);
    const preTrade = riskManager.validatePreTrade({
      symbol: asset.symbol,
      side,
      source: "MANUAL",
      orderType: orderType || "MARKET",
      accountEquity: userEquity,
      availableBalance: userAvailable,
      requestedQuantity: qty,
      referencePrice: refPrice,
      bid: quoteMeta?.bid || asset.bid,
      offer: quoteMeta?.offer || asset.offer,
      spread: resolvedSpread,
      stopLossPrice: Number(stopLoss) > 0 ? Number(stopLoss) : void 0,
      atr: techSnap.atr14 ?? void 0,
      dailyRealizedPnl: computeDailyRealizedPnl(user.transactions),
      minDealSize: quoteMeta?.minDealSize
    });
    if (!preTrade.allowed) {
      const rejectReason = preTrade.reasons.join(" | ");
      const { entry, nextList } = orderTelemetry.record(user.orderTelemetry, {
        symbol: asset.symbol,
        side,
        source: "MANUAL",
        orderType: orderType || "MARKET",
        status: "REJECTED",
        requestedPrice: refPrice,
        decision: preTrade,
        rejectionReason: rejectReason
      });
      user.orderTelemetry = nextList;
      store.save();
      res.status(403).json({
        error: `Orden bloqueada por Risk Manager: ${rejectReason}`,
        riskDecision: preTrade,
        telemetry: entry
      });
      return;
    }
    try {
      const capitalOrder = await brokerClient.placeOrder({
        appSymbol: asset.symbol,
        side,
        orderType: orderType || "MARKET",
        quantity: preTrade.finalQuantity,
        limitPrice: orderType !== "MARKET" ? Number(limitPrice) : void 0,
        stopLoss: Number(stopLoss) > 0 ? Number(stopLoss) : void 0,
        takeProfit: Number(takeProfit) > 0 ? Number(takeProfit) : void 0
      });
      const executedFill = capitalOrder.executedPrice ?? execPrice;
      const { entry: telemetryEntry, nextList } = orderTelemetry.record(user.orderTelemetry, {
        symbol: asset.symbol,
        side,
        source: "MANUAL",
        orderType: orderType || "MARKET",
        status: "EXECUTED",
        requestedPrice: refPrice,
        executedPrice: executedFill,
        decision: {
          ...preTrade,
          spread: capitalOrder.spread ?? preTrade.spread,
          spreadPct: capitalOrder.spread && refPrice > 0 ? Number((capitalOrder.spread / refPrice * 100).toFixed(4)) : preTrade.spreadPct
        },
        dealReference: capitalOrder.dealReference
      });
      user.orderTelemetry = nextList;
      const envLabel = creds.connection.mode === "Paper" ? "Capital.com Demo" : "Capital.com Live";
      user.transactions.unshift({
        id: `CAP-${capitalOrder.dealReference.slice(0, 8)}`,
        timestamp: Date.now(),
        symbol: asset.symbol,
        type: side === "BUY" ? "COMPRA" : "VENTA",
        orderType: orderType || "MARKET",
        quantity: capitalOrder.size,
        price: Number(executedFill.toFixed(asset.decimals)),
        total: Number((capitalOrder.size * executedFill).toFixed(2)),
        fee: 0,
        exchange: `${creds.connection.label} (${envLabel})`,
        notes: `Capital.com Ref: ${capitalOrder.dealReference} \xB7 Epic: ${capitalOrder.epic}`
      });
      user.notifications.unshift({
        id: `NOTIF-${crypto3.randomUUID().slice(0, 6)}`,
        title: `${envLabel}: ${side === "BUY" ? "Compra" : "Venta"} ${asset.symbol}`,
        message: `Posici\xF3n enviada (${capitalOrder.size} ${capitalOrder.epic}) \xB7 Ref ${capitalOrder.dealReference}.`,
        symbol: asset.symbol,
        severity: "success",
        createdAt: Date.now(),
        read: false
      });
      if (user.notifications.length > 40) user.notifications.pop();
      creds.connection.status = "Verificado";
      creds.connection.lastSyncAt = Date.now();
      store.save();
      const workspace = store.toPublicWorkspace(user);
      broadcastToUser(user.userId, "workspace:sync", workspace);
      res.json({ workspace, capitalOrder, riskDecision: preTrade, telemetry: telemetryEntry });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Error ejecutando la operaci\xF3n en Capital.com.";
      const { nextList } = orderTelemetry.record(user.orderTelemetry, {
        symbol: asset.symbol,
        side,
        source: "MANUAL",
        orderType: orderType || "MARKET",
        status: "BROKER_ERROR",
        requestedPrice: refPrice,
        decision: preTrade,
        rejectionReason: message
      });
      user.orderTelemetry = nextList;
      store.save();
      res.status(400).json({ error: message });
    }
  });
  app.get("/api/quant/analytics", requireAuth, (req, res) => {
    const user = req.auth.user;
    const useSample = req.query.sample === "true" || req.query.sample === "1";
    const initialEquityParam = Number(req.query.initialEquity);
    const { equity: cachedEquity } = resolveUserEquity(
      user,
      Number.isFinite(initialEquityParam) && initialEquityParam > 0 ? initialEquityParam : 1e3
    );
    const initialEquity = Number.isFinite(initialEquityParam) && initialEquityParam > 0 ? initialEquityParam : cachedEquity;
    const realTrades = transactionsToQuantTrades(user.transactions);
    const usingSampleData = useSample || realTrades.length < 3;
    const tradesForMetrics = usingSampleData ? DEMO_SAMPLE_TRADES : realTrades;
    const metrics = calculateQuantMetrics(tradesForMetrics, {
      initialEquity: usingSampleData ? Math.max(initialEquity, 1e3) : initialEquity,
      monteCarloIterations: 500,
      monteCarloSeed: 42
    });
    const config = sanitizeRiskManagerConfig(user.quantRiskConfig);
    const riskManager = new RiskManager(config);
    const dailyRealizedPnl = computeDailyRealizedPnl(user.transactions);
    const circuitBreaker = riskManager.evaluateDailyCircuitBreaker(dailyRealizedPnl, initialEquity);
    res.json({
      metrics,
      realTradesCount: realTrades.length,
      usingSampleData,
      equityReference: initialEquity,
      riskConfig: config,
      circuitBreaker,
      telemetry: Array.isArray(user.orderTelemetry) ? user.orderTelemetry.slice(0, 60) : [],
      generatedAt: Date.now()
    });
  });
  app.patch("/api/quant/config", requireAuth, requireUnlocked, (req, res) => {
    const user = req.auth.user;
    const incoming = req.body ?? {};
    const current = sanitizeRiskManagerConfig(user.quantRiskConfig);
    const updated = sanitizeRiskManagerConfig({
      ...current,
      ...incoming
    });
    user.quantRiskConfig = updated;
    store.save();
    const { equity } = resolveUserEquity(user, 1e3);
    const riskManager = new RiskManager(updated);
    const circuitBreaker = riskManager.evaluateDailyCircuitBreaker(
      computeDailyRealizedPnl(user.transactions),
      equity
    );
    res.json({
      riskConfig: updated,
      circuitBreaker
    });
  });
  app.post("/api/alerts", requireAuth, (req, res) => {
    const user = req.auth.user;
    const { symbol, indicator, operator, threshold } = req.body;
    if (!symbol || !market.getAsset(symbol)) {
      res.status(400).json({ error: "Activo inv\xE1lido para la alerta." });
      return;
    }
    const validIndicators = ["PRICE", "RSI", "EMA20_CROSS", "MACD_CROSS", "CHANGE_PCT"];
    const validOperators = ["ABOVE", "BELOW", "CROSS_UP", "CROSS_DOWN"];
    if (!indicator || !validIndicators.includes(indicator) || !operator || !validOperators.includes(operator)) {
      res.status(400).json({ error: "Indicador u operador inv\xE1lido." });
      return;
    }
    const numThreshold = Number(threshold);
    if (!Number.isFinite(numThreshold)) {
      res.status(400).json({ error: "Valor umbral inv\xE1lido." });
      return;
    }
    const newAlert = {
      id: `ALT-${crypto3.randomUUID().slice(0, 6).toUpperCase()}`,
      symbol,
      indicator,
      operator,
      threshold: numThreshold,
      active: true,
      triggeredCount: 0,
      createdAt: Date.now(),
      channel: "App + Push"
    };
    user.alerts.unshift(newAlert);
    const asset = market.getAsset(symbol);
    const candles = market.getCandles(symbol, "1H", 100);
    const check = evaluateAlertCondition(newAlert, asset, candles);
    if (check.triggered && check.reason) {
      newAlert.triggeredCount += 1;
      newAlert.lastTriggeredAt = Date.now();
      const notif = {
        id: `NOTIF-${crypto3.randomUUID().slice(0, 6)}`,
        title: `Alerta activada: ${symbol}`,
        message: check.reason,
        symbol,
        severity: "alert",
        createdAt: Date.now(),
        read: false
      };
      user.notifications.unshift(notif);
      broadcastToUser(user.userId, "notification:new", notif);
      dispatchNativePushToUser(user, notif);
    }
    store.save();
    const workspace = store.toPublicWorkspace(user);
    broadcastToUser(user.userId, "workspace:sync", workspace);
    res.status(201).json({ workspace, alert: newAlert });
  });
  app.patch("/api/alerts/:id", requireAuth, (req, res) => {
    const user = req.auth.user;
    const alert = user.alerts.find((a) => a.id === req.params.id);
    if (!alert) {
      res.status(404).json({ error: "Alerta no encontrada." });
      return;
    }
    if (typeof req.body?.active === "boolean") {
      alert.active = req.body.active;
    }
    store.save();
    const workspace = store.toPublicWorkspace(user);
    broadcastToUser(user.userId, "workspace:sync", workspace);
    res.json({ workspace });
  });
  app.delete("/api/alerts/:id", requireAuth, (req, res) => {
    const user = req.auth.user;
    user.alerts = user.alerts.filter((a) => a.id !== req.params.id);
    store.save();
    const workspace = store.toPublicWorkspace(user);
    broadcastToUser(user.userId, "workspace:sync", workspace);
    res.json({ workspace });
  });
  app.post("/api/notifications/read", requireAuth, (req, res) => {
    const user = req.auth.user;
    user.notifications.forEach((n) => {
      n.read = true;
    });
    store.save();
    const workspace = store.toPublicWorkspace(user);
    broadcastToUser(user.userId, "workspace:sync", workspace);
    res.json({ workspace });
  });
  app.get("/api/push/vapid-public-key", requireAuth, (_req, res) => {
    res.json({ publicKey: getVapidPublicKey() });
  });
  app.post("/api/push/subscribe", requireAuth, (req, res) => {
    const user = req.auth.user;
    const subscription = req.body?.subscription;
    if (!isValidPushSubscription(subscription)) {
      res.status(400).json({ error: "Suscripci\xF3n Push inv\xE1lida." });
      return;
    }
    store.upsertPushSubscription(user.userId, {
      endpoint: subscription.endpoint,
      keys: subscription.keys,
      userAgent: String(req.headers["user-agent"] || "").slice(0, 120),
      createdAt: Date.now()
    });
    res.status(201).json({ ok: true, count: user.pushSubscriptions?.length ?? 1 });
  });
  app.post("/api/push/unsubscribe", requireAuth, (req, res) => {
    const user = req.auth.user;
    const endpoint = typeof req.body?.endpoint === "string" ? req.body.endpoint : "";
    if (endpoint) {
      store.removePushSubscription(user.userId, endpoint);
    }
    res.json({ ok: true, count: user.pushSubscriptions?.length ?? 0 });
  });
  app.post("/api/push/test", requireAuth, async (req, res) => {
    const user = req.auth.user;
    const topSignal = market.getSignals("1H")[0];
    const testPayload = {
      id: `PUSH-TEST-${crypto3.randomUUID().slice(0, 6)}`,
      title: topSignal ? `Se\xF1al de prueba: ${topSignal.action} ${topSignal.symbol}` : "Alerta de prueba V\xE9rtice Burs\xE1til",
      message: topSignal ? `Confianza ${topSignal.confidence}% \xB7 Entrada $${topSignal.suggestedEntry.toFixed(topSignal.decimals)} \xB7 SL $${topSignal.suggestedStopLoss.toFixed(topSignal.decimals)} \xB7 TP $${topSignal.suggestedTakeProfit.toFixed(topSignal.decimals)}` : "Las notificaciones push en segundo plano est\xE1n activas.",
      symbol: topSignal?.symbol || "NVDA",
      severity: "info"
    };
    const subs = user.pushSubscriptions ?? [];
    let sent = 0;
    if (subs.length > 0) {
      const result = await sendPushNotificationToSubscriptions(subs, testPayload);
      sent = result.sent;
      if (result.expiredEndpoints.length > 0) {
        store.pruneExpiredPushSubscriptions(user.userId, result.expiredEndpoints);
      }
    }
    res.json({ ok: true, sent, notification: testPayload });
  });
  app.post("/api/exchanges", requireAuth, requireUnlocked, async (req, res) => {
    const user = req.auth.user;
    const { provider, label, mode, apiKey, apiSecret, identifier } = req.body;
    const validProviders = ["Capital.com"];
    if (!provider || !validProviders.includes(provider)) {
      res.status(400).json({ error: "Solo se admite el broker Capital.com." });
      return;
    }
    if (!apiKey || apiKey.trim().length < 6 || !apiSecret || apiSecret.trim().length < 6) {
      res.status(400).json({ error: "API Key y Contrase\xF1a de API deben tener al menos 6 caracteres." });
      return;
    }
    const cleanMode = mode === "Live" ? "Live" : "Paper";
    const cleanKey = apiKey.trim();
    const cleanSecret = apiSecret.trim();
    const cleanIdentifier = identifier?.trim() || "";
    if (!cleanIdentifier) {
      res.status(400).json({
        error: "Para conectar Capital.com ingresa tambi\xE9n tu correo de acceso (Identifier)."
      });
      return;
    }
    let status = "Conectado";
    let message = "API de Capital.com cifrada con AES-256-GCM y vinculada.";
    try {
      await createCapitalSession({
        apiKey: cleanKey,
        identifier: cleanIdentifier,
        apiPassword: cleanSecret,
        mode: cleanMode
      });
      const snap = await fetchCapitalAccountSnapshot({
        apiKey: cleanKey,
        identifier: cleanIdentifier,
        apiPassword: cleanSecret,
        mode: cleanMode
      });
      void syncCapitalQuotesSafe(
        {
          apiKey: cleanKey,
          identifier: cleanIdentifier,
          apiPassword: cleanSecret,
          mode: cleanMode
        },
        true
      );
      status = "Verificado";
      const acc = snap.accounts.find((a) => a.preferred) || snap.accounts[0];
      const envName = cleanMode === "Paper" ? "Capital.com Demo" : "Capital.com Live (Real)";
      message = acc ? `${envName} verificado. Cuenta ${acc.accountName}: ${acc.available.toFixed(2)} ${acc.currency} disponibles.` : `${envName} verificado correctamente.`;
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : "No se pudo autenticar contra Capital.com."
      });
      return;
    }
    user.exchanges.unshift({
      id: `EX-${crypto3.randomUUID().slice(0, 6).toUpperCase()}`,
      provider: "Capital.com",
      label: label?.trim().slice(0, 40) || `Capital.com ${cleanMode === "Paper" ? "Demo" : "Real"}`,
      mode: cleanMode,
      maskedKey: maskApiKey(cleanKey),
      encryptedApiKey: encryptSecret(cleanKey),
      encryptedApiSecret: encryptSecret(cleanSecret),
      encryptedIdentifier: encryptSecret(cleanIdentifier),
      status,
      lastSyncAt: Date.now(),
      autoSync: true
    });
    store.save();
    const workspace = store.toPublicWorkspace(user);
    broadcastToUser(user.userId, "workspace:sync", workspace);
    res.status(201).json({ workspace, message });
  });
  app.post("/api/exchanges/:id/test", requireAuth, async (req, res) => {
    const user = req.auth.user;
    const ex = user.exchanges.find((e) => e.id === req.params.id && e.provider === "Capital.com");
    if (!ex) {
      res.status(404).json({ error: "Conector de Capital.com no encontrado." });
      return;
    }
    const creds = store.getDecryptedExchangeCredentials(user.userId, ex.id);
    if (!creds || !creds.identifier) {
      ex.status = "Error";
      store.save();
      res.status(400).json({
        error: "No se pudieron descifrar las credenciales tras reiniciar el servidor. Revoca y vuelve a conectar Capital.com."
      });
      return;
    }
    try {
      const snap = await fetchCapitalAccountSnapshot({
        apiKey: creds.apiKey,
        identifier: creds.identifier,
        apiPassword: creds.apiSecret,
        mode: ex.mode
      });
      ex.status = "Verificado";
      ex.lastSyncAt = Date.now();
      store.save();
      const workspace = store.toPublicWorkspace(user);
      broadcastToUser(user.userId, "workspace:sync", workspace);
      const acc = snap.accounts.find((a) => a.preferred) || snap.accounts[0];
      res.json({
        workspace,
        message: acc ? `Conexi\xF3n verificada con Capital.com ${ex.mode === "Paper" ? "Demo" : "Live"}. Disponible: ${acc.available.toFixed(2)} ${acc.currency}.` : `Conexi\xF3n verificada con Capital.com ${ex.mode === "Paper" ? "Demo" : "Live"}.`
      });
    } catch (err) {
      ex.status = "Error";
      store.save();
      const workspace = store.toPublicWorkspace(user);
      broadcastToUser(user.userId, "workspace:sync", workspace);
      res.status(400).json({
        error: err instanceof Error ? err.message : "Fallo al verificar credenciales con Capital.com."
      });
    }
  });
  app.post("/api/risk/evaluate", requireAuth, async (req, res) => {
    const user = req.auth.user;
    if (mergeRequestTradingRules(user, req.body?.tradingRules)) {
      store.save();
    }
    const rawTf = req.body?.timeframe;
    const primaryTf = rawTf && ALL_AUTO_TRADE_TIMEFRAMES.includes(rawTf) ? rawTf : "15m";
    if (user.vaultLocked) {
      const rules = sanitizeTradingRules(user.tradingRules);
      const schedule = evaluateTradingSchedule(rules);
      res.json({
        workspace: store.toPublicWorkspace(user),
        closedEvents: [],
        openedEvents: [],
        guardStatuses: {},
        autoTradeCandidates: scanUserAutoTradeSignals(user, primaryTf),
        autoTradeDiagnostics: {
          blockedBy: "LOCKED",
          message: "La b\xF3veda est\xE1 bloqueada.",
          scheduleWindowLabel: schedule.windowLabel,
          currentTimeLabel: schedule.currentTimeLabel,
          lastErrors: [],
          evaluatedAt: Date.now()
        }
      });
      return;
    }
    const {
      closedEvents,
      openedEvents,
      guardStatuses,
      candidates,
      autoTradeDiagnostics
    } = await executeAutomatedTradeCycle(user, void 0, primaryTf);
    res.json({
      workspace: store.toPublicWorkspace(user),
      closedEvents,
      openedEvents,
      guardStatuses,
      autoTradeCandidates: candidates,
      autoTradeDiagnostics
    });
  });
  app.post("/api/autotrade/scan", requireAuth, async (req, res) => {
    const user = req.auth.user;
    if (mergeRequestTradingRules(user, req.body?.tradingRules)) {
      store.save();
    }
    const rawTf = req.body?.timeframe;
    const primaryTf = rawTf && ALL_AUTO_TRADE_TIMEFRAMES.includes(rawTf) ? rawTf : "15m";
    await syncMarketForUser(user);
    const rules = sanitizeTradingRules(user.tradingRules);
    const schedule = evaluateTradingSchedule(rules);
    if (user.vaultLocked || !rules.autoTradeEnabled) {
      const candidates2 = scanUserAutoTradeSignals(user, primaryTf);
      res.json({
        workspace: store.toPublicWorkspace(user),
        candidates: candidates2,
        closedEvents: [],
        openedEvents: [],
        guardStatuses: {},
        schedule,
        autoTradeDiagnostics: {
          blockedBy: user.vaultLocked ? "LOCKED" : "DISABLED",
          message: user.vaultLocked ? "La b\xF3veda est\xE1 bloqueada." : `Escaneo informativo (${candidates2.filter((c) => c.eligible).length} se\xF1ales >= ${rules.autoTradeMinConfidence}%). Activa "Automatizar Compra / Venta" para ejecutar.`,
          scheduleWindowLabel: schedule.windowLabel,
          currentTimeLabel: schedule.currentTimeLabel,
          lastErrors: autoTradeErrorsByUser.get(user.userId) ?? [],
          evaluatedAt: Date.now()
        }
      });
      return;
    }
    const {
      closedEvents,
      openedEvents,
      guardStatuses,
      candidates,
      autoTradeDiagnostics
    } = await executeAutomatedTradeCycle(user, void 0, primaryTf);
    res.json({
      workspace: store.toPublicWorkspace(user),
      candidates,
      closedEvents,
      openedEvents,
      guardStatuses,
      schedule,
      autoTradeDiagnostics
    });
  });
  app.post("/api/positions/close-all", requireAuth, requireUnlocked, async (req, res) => {
    const user = req.auth.user;
    const now = Date.now();
    let closedLocalCount = 0;
    let closedCapitalPositions = 0;
    let cancelledCapitalOrders = 0;
    const errors = [];
    const localPositions = [...user.positions];
    for (const pos of localPositions) {
      const asset = market.getAsset(pos.symbol);
      const execPrice = asset?.price ?? pos.avgEntryPrice;
      const decimals = asset?.decimals ?? 2;
      const posSide = pos.side === "SELL" ? "SELL" : "BUY";
      const gross = pos.quantity * execPrice;
      const fee = Number((gross * 8e-4).toFixed(2));
      const uplUsd = posSide === "SELL" ? (pos.avgEntryPrice - execPrice) * pos.quantity : (execPrice - pos.avgEntryPrice) * pos.quantity;
      const realizedPnl = Number((uplUsd - fee).toFixed(2));
      const returnedCash = posSide === "SELL" ? Math.max(0, pos.quantity * pos.avgEntryPrice + uplUsd - fee) : Math.max(0, gross - fee);
      user.cashBalance += returnedCash;
      user.transactions.unshift({
        id: `TX-${Math.floor(1e3 + Math.random() * 9e3)}`,
        timestamp: now,
        symbol: pos.symbol,
        type: posSide === "SELL" ? "COMPRA" : "VENTA",
        orderType: "MARKET",
        quantity: pos.quantity,
        price: Number(execPrice.toFixed(decimals)),
        total: Number(gross.toFixed(2)),
        fee,
        pnl: realizedPnl,
        exchange: pos.exchangeSource || "Simulador Local",
        notes: "Cierre masivo al toque (Cerrar Todas)"
      });
      closedLocalCount += 1;
    }
    user.positions = [];
    const capitalConnectors = user.exchanges.filter((e) => e.provider === "Capital.com");
    for (const cap of capitalConnectors) {
      const creds = store.getDecryptedExchangeCredentials(user.userId, cap.id);
      if (!creds?.identifier) continue;
      const credsPayload = {
        apiKey: creds.apiKey,
        identifier: creds.identifier,
        apiPassword: creds.apiSecret,
        mode: cap.mode
      };
      try {
        const snap = await fetchCapitalAccountSnapshot(credsPayload);
        for (const capPos of snap.positions) {
          try {
            await closeCapitalPosition(credsPayload, capPos.dealId);
            closedCapitalPositions += 1;
            user.transactions.unshift({
              id: `CAP-ALL-${capPos.dealId.slice(0, 7)}`,
              timestamp: now,
              symbol: capPos.epic,
              type: "VENTA",
              orderType: "MARKET",
              quantity: capPos.size,
              price: capPos.bid || capPos.level,
              total: Number((capPos.size * (capPos.bid || capPos.level)).toFixed(2)),
              fee: 0,
              pnl: Number(capPos.upl.toFixed(2)),
              exchange: cap.label,
              notes: "Cierre masivo al toque en Capital.com"
            });
          } catch (err) {
            errors.push(`${capPos.epic}: ${err instanceof Error ? err.message : "Error al cerrar"}`);
          }
        }
        for (const ord of snap.workingOrders) {
          try {
            await cancelCapitalWorkingOrder(credsPayload, ord.dealId);
            cancelledCapitalOrders += 1;
          } catch (err) {
            errors.push(`Orden ${ord.epic}: ${err instanceof Error ? err.message : "Error al cancelar"}`);
          }
        }
      } catch (err) {
        errors.push(`${cap.label}: ${err instanceof Error ? err.message : "Error consultando Capital.com"}`);
      }
    }
    user.positionPeaks = {};
    const totalClosed = closedLocalCount + closedCapitalPositions + cancelledCapitalOrders;
    const summaryMsg = totalClosed > 0 ? `Cierre masivo completado: ${closedCapitalPositions} pos. Capital.com, ${cancelledCapitalOrders} \xF3rdenes Capital.com y ${closedLocalCount} pos. locales cerradas.` : "No hab\xEDa posiciones abiertas ni \xF3rdenes pendientes por cerrar.";
    if (totalClosed > 0) {
      user.notifications.unshift({
        id: `NOTIF-${crypto3.randomUUID().slice(0, 6)}`,
        title: "Cierre Masivo Ejecutado",
        message: summaryMsg,
        severity: "info",
        createdAt: now,
        read: false
      });
      if (user.notifications.length > 40) user.notifications.pop();
    }
    store.save();
    const workspace = store.toPublicWorkspace(user);
    broadcastToUser(user.userId, "workspace:sync", workspace);
    res.json({
      ok: errors.length === 0,
      workspace,
      closedLocalCount,
      closedCapitalPositions,
      cancelledCapitalOrders,
      errors,
      message: summaryMsg
    });
  });
  app.get("/api/capital/account", requireAuth, async (req, res) => {
    const user = req.auth.user;
    const requestedId = typeof req.query.exchangeId === "string" ? req.query.exchangeId : void 0;
    const target = requestedId ? user.exchanges.find((e) => e.id === requestedId && e.provider === "Capital.com") : user.exchanges.find((e) => e.provider === "Capital.com");
    if (!target) {
      res.status(404).json({ error: "No tienes una cuenta de Capital.com conectada." });
      return;
    }
    const creds = store.getDecryptedExchangeCredentials(user.userId, target.id);
    if (!creds || !creds.identifier) {
      target.status = "Error";
      store.save();
      res.json({
        needsReconnect: true,
        error: "Las credenciales de Capital.com fueron guardadas en una sesi\xF3n anterior y deben volver a vincularse una vez en Seguridad y APIs."
      });
      return;
    }
    try {
      const rawHeaderRules = req.headers["x-trading-rules"];
      if (typeof rawHeaderRules === "string" && rawHeaderRules.trim()) {
        try {
          if (mergeRequestTradingRules(user, JSON.parse(rawHeaderRules))) {
            store.save();
          }
        } catch {
        }
      }
      const credsPayload = {
        apiKey: creds.apiKey,
        identifier: creds.identifier,
        apiPassword: creds.apiSecret,
        mode: target.mode
      };
      let [snap] = await Promise.all([
        fetchCapitalAccountSnapshot(credsPayload),
        syncCapitalQuotesWithCoverage(credsPayload)
      ]);
      let autoClosedEvents = [];
      let autoOpenedEvents = [];
      let guardStatuses = {};
      let autoTradeCandidates = [];
      let autoTradeDiagnostics;
      if (req.query.autoGuard === "1" && !user.vaultLocked) {
        const evalResult = await executeAutomatedTradeCycle(user, {
          creds: credsPayload,
          positions: snap.positions,
          exchangeLabel: `${target.label} (${target.mode === "Paper" ? "Demo" : "Live"})`
        });
        autoClosedEvents = evalResult.closedEvents;
        autoOpenedEvents = evalResult.openedEvents;
        guardStatuses = evalResult.guardStatuses;
        autoTradeCandidates = evalResult.candidates;
        autoTradeDiagnostics = evalResult.autoTradeDiagnostics;
        if (autoClosedEvents.some((ev) => ev.source === "CAPITAL") || autoOpenedEvents.some((ev) => ev.source === "CAPITAL")) {
          try {
            snap = await fetchCapitalAccountSnapshot(credsPayload);
          } catch {
          }
        }
      }
      target.status = "Verificado";
      target.lastSyncAt = Date.now();
      store.save();
      res.json({
        exchange: {
          id: target.id,
          label: target.label,
          mode: target.mode,
          maskedKey: target.maskedKey,
          lastSyncAt: target.lastSyncAt
        },
        ...snap,
        autoClosedEvents,
        autoOpenedEvents,
        guardStatuses,
        autoTradeCandidates,
        autoTradeDiagnostics,
        workspace: autoClosedEvents.length > 0 || autoOpenedEvents.length > 0 ? store.toPublicWorkspace(user) : void 0
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Error consultando cuenta en Capital.com.";
      const isTransient = /too-many\.requests|límite temporal|Tiempo de espera agotado|rate.?limit/i.test(
        msg
      );
      if (!isTransient) {
        target.status = "Error";
        store.save();
      }
      res.status(isTransient ? 429 : 400).json({
        error: msg
      });
    }
  });
  app.delete(
    "/api/capital/position/:dealId",
    requireAuth,
    requireUnlocked,
    async (req, res) => {
      const user = req.auth.user;
      const exchangeId = typeof req.query.exchangeId === "string" ? req.query.exchangeId : void 0;
      const target = exchangeId ? user.exchanges.find((e) => e.id === exchangeId && e.provider === "Capital.com") : user.exchanges.find((e) => e.provider === "Capital.com");
      if (!target) {
        res.status(404).json({ error: "Conector de Capital.com no encontrado." });
        return;
      }
      const creds = store.getDecryptedExchangeCredentials(user.userId, target.id);
      if (!creds || !creds.identifier) {
        res.status(400).json({ error: "Credenciales de Capital.com no disponibles." });
        return;
      }
      try {
        await closeCapitalPosition(
          {
            apiKey: creds.apiKey,
            identifier: creds.identifier,
            apiPassword: creds.apiSecret,
            mode: target.mode
          },
          req.params.dealId
        );
        res.json({ ok: true, message: "Posici\xF3n cerrada en Capital.com." });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : "No se pudo cerrar la posici\xF3n en Capital.com."
        });
      }
    }
  );
  app.delete("/api/exchanges/:id", requireAuth, requireUnlocked, (req, res) => {
    const user = req.auth.user;
    if (req.params.id === "EX-ENV-CAPITAL") {
      user.envCapitalDismissed = true;
    }
    user.exchanges = user.exchanges.filter((e) => e.id !== req.params.id);
    store.save();
    const workspace = store.toPublicWorkspace(user);
    broadcastToUser(user.userId, "workspace:sync", workspace);
    res.json({ workspace });
  });
  app.post("/api/security/2fa/setup", requireAuth, async (req, res) => {
    const user = req.auth.user;
    const secret = generateTotpSecret();
    user.pendingTotpSecret = secret;
    store.save();
    const otpauthUri = buildTotpUri(secret, user.email);
    const qrDataUrl = await QRCode.toDataURL(otpauthUri, { width: 180, margin: 1 });
    res.json({ secret, otpauthUri, qrDataUrl });
  });
  app.post("/api/security/2fa/enable", requireAuth, (req, res) => {
    const user = req.auth.user;
    const code = String(req.body?.code || "");
    if (!user.pendingTotpSecret) {
      res.status(400).json({ error: "Genera primero la clave secreta 2FA." });
      return;
    }
    if (!verifyTotpCode(user.pendingTotpSecret, code)) {
      res.status(400).json({ error: "El c\xF3digo de 6 d\xEDgitos no coincide. Verifica la hora de tu dispositivo." });
      return;
    }
    user.totpSecret = user.pendingTotpSecret;
    user.pendingTotpSecret = null;
    user.twoFactorEnabled = true;
    user.notifications.unshift({
      id: `NOTIF-${crypto3.randomUUID().slice(0, 6)}`,
      title: "Autenticaci\xF3n 2FA activada",
      message: "Tu b\xF3veda ahora exige verificaci\xF3n TOTP de 6 d\xEDgitos.",
      severity: "success",
      createdAt: Date.now(),
      read: false
    });
    store.save();
    const workspace = store.toPublicWorkspace(user);
    broadcastToUser(user.userId, "workspace:sync", workspace);
    res.json({ workspace });
  });
  app.post("/api/security/2fa/disable", requireAuth, requireUnlocked, (req, res) => {
    const user = req.auth.user;
    const code = String(req.body?.code || "");
    if (user.twoFactorEnabled && user.totpSecret && !verifyTotpCode(user.totpSecret, code)) {
      res.status(400).json({ error: "C\xF3digo 2FA inv\xE1lido para desactivar." });
      return;
    }
    user.twoFactorEnabled = false;
    user.totpSecret = null;
    store.save();
    const workspace = store.toPublicWorkspace(user);
    broadcastToUser(user.userId, "workspace:sync", workspace);
    res.json({ workspace });
  });
  app.post("/api/security/biometric/challenge", requireAuth, (req, res) => {
    const user = req.auth.user;
    const challenge = crypto3.randomBytes(32).toString("base64url");
    pendingBiometricChallenges.set(user.userId, {
      challenge,
      userId: user.userId,
      exp: Date.now() + 12e4
    });
    res.json({ challenge, rpId: req.hostname });
  });
  app.post("/api/security/biometric/register", requireAuth, (req, res) => {
    const user = req.auth.user;
    const { credentialId, label } = req.body;
    if (!credentialId || credentialId.trim().length < 6) {
      res.status(400).json({ error: "Credencial biom\xE9trica inv\xE1lida." });
      return;
    }
    user.passkeys.unshift({
      id: credentialId.trim().slice(0, 128),
      label: label?.trim().slice(0, 50) || "Biometr\xEDa del Dispositivo",
      createdAt: Date.now(),
      publicKeyHint: crypto3.createHash("sha256").update(credentialId).digest("hex").slice(0, 16)
    });
    user.biometricEnabled = true;
    store.save();
    const workspace = store.toPublicWorkspace(user);
    broadcastToUser(user.userId, "workspace:sync", workspace);
    res.status(201).json({ workspace });
  });
  app.delete("/api/security/biometric/:id", requireAuth, requireUnlocked, (req, res) => {
    const user = req.auth.user;
    user.passkeys = user.passkeys.filter((p) => p.id !== req.params.id);
    if (user.passkeys.length === 0) user.biometricEnabled = false;
    store.save();
    const workspace = store.toPublicWorkspace(user);
    broadcastToUser(user.userId, "workspace:sync", workspace);
    res.json({ workspace });
  });
  app.post("/api/security/lock", requireAuth, (req, res) => {
    const user = req.auth.user;
    user.vaultLocked = true;
    store.save();
    const workspace = store.toPublicWorkspace(user);
    broadcastToUser(user.userId, "workspace:sync", workspace);
    res.json({ workspace });
  });
  app.post("/api/security/unlock", requireAuth, (req, res) => {
    const user = req.auth.user;
    const { method, code, password, credentialId } = req.body;
    if (method === "totp") {
      if (!user.twoFactorEnabled || !user.totpSecret || !verifyTotpCode(user.totpSecret, String(code || ""))) {
        res.status(401).json({ error: "C\xF3digo 2FA de 6 d\xEDgitos incorrecto." });
        return;
      }
    } else if (method === "biometric") {
      const found = user.passkeys.find((p) => p.id === credentialId);
      if (!user.biometricEnabled || !found) {
        res.status(401).json({ error: "Verificaci\xF3n biom\xE9trica no reconocida." });
        return;
      }
      found.lastUsedAt = Date.now();
    } else if (method === "password") {
      if (!store.verifyUserPasswordSecret(user, String(password || ""))) {
        res.status(401).json({ error: "Contrase\xF1a incorrecta." });
        return;
      }
    } else {
      res.status(401).json({ error: "Se requiere autenticaci\xF3n con contrase\xF1a, 2FA o biometr\xEDa." });
      return;
    }
    user.vaultLocked = false;
    store.save();
    const workspace = store.toPublicWorkspace(user);
    broadcastToUser(user.userId, "workspace:sync", workspace);
    res.json({ workspace });
  });
  app.post("/api/security/password", requireAuth, requireUnlocked, (req, res) => {
    const user = req.auth.user;
    const { currentPassword, newPassword } = req.body;
    if (!newPassword || newPassword.length < 8) {
      res.status(400).json({ error: "La nueva contrase\xF1a debe tener al menos 8 caracteres." });
      return;
    }
    const result = store.updateOwnerPassword(user, String(currentPassword || ""), newPassword);
    if (!result.ok) {
      res.status(400).json({ error: result.error || "No se pudo actualizar la contrase\xF1a." });
      return;
    }
    res.json({ ok: true, message: "Contrase\xF1a de acceso actualizada correctamente." });
  });
  function extractGroundingSources(response) {
    const resp = response;
    const chunks = resp?.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
    const seen = /* @__PURE__ */ new Set();
    const links = [];
    for (const chunk of chunks) {
      const uri = chunk?.web?.uri?.trim();
      if (!uri || seen.has(uri)) continue;
      seen.add(uri);
      links.push({
        title: chunk?.web?.title?.trim() || "Fuente de noticias",
        uri
      });
      if (links.length >= 6) break;
    }
    return links;
  }
  function extractJsonObject(rawText) {
    const cleaned = rawText.replace(/```json\s*/gi, "").replace(/```/g, "").trim();
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start < 0 || end <= start) return null;
    try {
      const parsed = JSON.parse(cleaned.slice(start, end + 1));
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
  async function runUnifiedAIJson(params) {
    const metaCfg = getMetaApiConfig();
    const gemini = getGeminiClient();
    const pref = params.preferred === "META" || params.preferred === "GEMINI" ? params.preferred : "AUTO";
    if (pref === "META" && !metaCfg) {
      throw Object.assign(
        new Error(
          "Clave META_API_KEY (o LLAMA_API_KEY) no configurada en el servidor. Agr\xE9gala en las variables de entorno (Vercel o Secrets) para activar Meta Llama en tiempo real."
        ),
        { statusCode: 503 }
      );
    }
    if (pref === "GEMINI" && !gemini) {
      throw Object.assign(
        new Error(
          "Clave GEMINI_API_KEY no configurada en el servidor. Config\xFArala en Vercel o Secrets para usar Gemini con Google Search."
        ),
        { statusCode: 503 }
      );
    }
    if (!metaCfg && !gemini) {
      throw Object.assign(
        new Error(
          "No hay clave IA configurada en el servidor. Configura META_API_KEY (Meta Llama en tiempo real) o GEMINI_API_KEY en Vercel / Secrets."
        ),
        { statusCode: 503 }
      );
    }
    const order = pref === "META" ? ["META"] : pref === "GEMINI" ? ["GEMINI"] : metaCfg && gemini ? ["META", "GEMINI"] : metaCfg ? ["META"] : ["GEMINI"];
    let lastErr = null;
    for (const provider of order) {
      if (provider === "META" && metaCfg) {
        try {
          const newsRes = params.liveNewsQuery ? await fetchLiveCurrencyNews(params.liveNewsQuery.symbol, params.liveNewsQuery.name, 5) : { headlines: [], sources: [] };
          const newsBlock = newsRes.headlines.length > 0 ? `
TITULARES REALES DE INTERNET EN DIRECTO PARA ${params.liveNewsQuery.symbol}:
${newsRes.headlines.map((h, idx) => `${idx + 1}. ${h.title}${h.pubDate ? ` (${h.pubDate})` : ""}`).join("\n")}
` : "\n(No se recibieron titulares RSS externos en este segundo; basa la evaluaci\xF3n en las m\xE9tricas t\xE9cnicas y noticias del mercado disponibles.)\n";
          const metaPrompt = `${params.prompt}
${newsBlock}
IMPORTANTE: Devuelve exclusivamente un \xFAnico objeto JSON v\xE1lido sin bloques markdown ni texto extra.`;
          const resMeta = await callMetaLlamaChat({
            config: metaCfg,
            systemInstruction: params.systemInstruction,
            prompt: metaPrompt
          });
          const parsed = extractJsonObject(resMeta.text);
          if (!parsed) {
            throw new Error("La API de Meta no devolvi\xF3 un JSON v\xE1lido.");
          }
          return {
            parsed,
            sources: newsRes.sources,
            providerUsed: "META",
            modelUsed: resMeta.modelUsed,
            latencyMs: resMeta.latencyMs
          };
        } catch (err) {
          lastErr = err instanceof Error ? err : new Error("Error consultando API de Meta.");
        }
      }
      if (provider === "GEMINI" && gemini) {
        const startedAt = Date.now();
        try {
          const response = await gemini.models.generateContent({
            model: "gemini-4-hydrogen",
            contents: params.prompt,
            config: {
              systemInstruction: params.systemInstruction,
              tools: [{ googleSearch: {} }]
            }
          });
          const sources = extractGroundingSources(response);
          const parsed = extractJsonObject(response.text ?? "");
          if (!parsed) {
            throw new Error("Gemini no devolvi\xF3 un objeto JSON v\xE1lido.");
          }
          return {
            parsed,
            sources,
            providerUsed: "GEMINI",
            modelUsed: "gemini-4-hydrogen",
            latencyMs: Date.now() - startedAt
          };
        } catch (err) {
          lastErr = err instanceof Error ? err : new Error("Error consultando Gemini.");
        }
      }
    }
    throw lastErr || new Error("No se pudo completar el an\xE1lisis IA.");
  }
  app.post("/api/ai/recommend", requireAuth, async (req, res) => {
    const user = req.auth.user;
    const { symbol, timeframe, marketScope, aiProvider } = req.body;
    const targetSymbol = symbol || "NVDA";
    const tf = timeframe && ["1m", "5m", "15m", "1H", "1D"].includes(timeframe) ? timeframe : "1H";
    await syncMarketForUser(user);
    const asset = market.getAsset(targetSymbol);
    if (!asset) {
      res.status(404).json({ error: "Activo no encontrado." });
      return;
    }
    const candles = market.getCandles(targetSymbol, tf, 90);
    const snap = computeTechnicalSnapshot(candles);
    const allSignals = market.getSignals(tf);
    const scopeText = typeof marketScope === "string" && marketScope.trim() ? marketScope.trim().slice(0, 80) : asset.exchange;
    const scopeSignals = allSignals.filter((s) => scopeText === "Todas las bolsas" || s.exchange === asset.exchange || s.category === asset.category).slice(0, 6).map((s) => `${s.symbol} (${s.exchange}): $${s.price.toFixed(s.decimals)} [${s.action} ${s.confidence}%, var ${s.changePct.toFixed(2)}%]`).join(" | ");
    const todayStr = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
    const prompt = `Fecha actual: ${todayStr}.
Eres un estratega cuantitativo y macroecon\xF3mico institucional. Consulta noticias mundiales reales (tasas de inter\xE9s, Fed/BCE/BoJ, conflictos geopol\xEDticos, aranceles, datos de inflaci\xF3n/empleo y noticias directas del activo) que est\xE9n afectando HOY al mercado "${scopeText}" y especialmente a ${asset.symbol} (${asset.name}).

IMPORTANTE: Eval\xFAa de forma ver\xEDdica y objetiva si conviene COMPRAR, VENDER o ESPERAR combinando las noticias mundiales reales con los datos en vivo del broker (${asset.dataSource}):
- Bolsa / Mercado: ${scopeText}
- Otros activos en este mercado: ${scopeSignals || asset.symbol}
- Activo principal: ${asset.symbol} (${asset.name}) | Fuente precio: ${asset.dataSource}
- Precio en vivo actual: ${asset.price} ${asset.currency}${asset.bid ? ` (Bid ${asset.bid} / Ask ${asset.offer ?? asset.price})` : ""} | Variaci\xF3n 24h: ${asset.changePct}%
- Temporalidad: ${tf}
- Indicadores t\xE9cnicos en vivo:
  * EMA 20: ${snap.ema20?.toFixed(asset.decimals) ?? "N/D"} | EMA 50: ${snap.ema50?.toFixed(asset.decimals) ?? "N/D"}
  * RSI (14): ${snap.rsi14?.toFixed(2) ?? "N/D"} | MACD Hist: ${snap.macdHistogram?.toFixed(4) ?? "N/D"}
  * Bollinger: Sup ${snap.bollingerUpper?.toFixed(asset.decimals) ?? "N/D"} / Inf ${snap.bollingerLower?.toFixed(asset.decimals) ?? "N/D"}
  * Soporte: ${snap.support.toFixed(asset.decimals)} | Resistencia: ${snap.resistance.toFixed(asset.decimals)} | ATR(14): ${snap.atr14?.toFixed(asset.decimals) ?? "N/D"}
- Perfil de riesgo: ${user.riskProfile} | Broker conectado: Capital.com

Responde EXCLUSIVAMENTE en espa\xF1ol con un \xFAnico objeto JSON v\xE1lido (sin texto adicional fuera del JSON) con esta estructura exacta:
{
  "action": "COMPRAR" | "VENDER" | "ESPERAR",
  "confidence": n\xFAmero entre 10 y 99,
  "entryPrice": n\xFAmero cercano al precio en vivo (${asset.price}),
  "stopLoss": n\xFAmero realista de protecci\xF3n,
  "takeProfit": n\xFAmero objetivo realista,
  "riskReward": "1:X.X",
  "suggestedAllocationPct": n\xFAmero entre 1 y 25,
  "macroContext": "Resumen breve de 2 frases con los problemas mundiales, decisiones econ\xF3micas o noticias reales que impactan este activo.",
  "thesis": "Explicaci\xF3n honesta y fundamentada combinando macro mundial + an\xE1lisis t\xE9cnico.",
  "brokerSteps": ["Paso 1...", "Paso 2...", "Paso 3..."],
  "riskWarning": "Advertencia objetiva de riesgo."
}`;
    try {
      const { parsed, sources } = await runUnifiedAIJson({
        preferred: aiProvider,
        systemInstruction: "Eres un analista financiero ver\xEDdico. Eval\xFAa noticias actuales de econom\xEDa y geopol\xEDtica mundial e indicadores t\xE9cnicos en tiempo real antes de responder. Responde solo un objeto JSON v\xE1lido en espa\xF1ol. No inventes eventos ni prometas ganancias seguras.",
        prompt,
        liveNewsQuery: { symbol: asset.symbol, name: asset.name }
      });
      const rawAction = String(parsed.action || "").toUpperCase();
      const action = rawAction === "COMPRAR" || rawAction === "VENDER" ? rawAction : "ESPERAR";
      const recommendation = {
        symbol: asset.symbol,
        action,
        confidence: Math.min(99, Math.max(10, Number(parsed.confidence) || 65)),
        entryPrice: Number(parsed.entryPrice) > 0 ? Number(parsed.entryPrice) : snap.suggestedEntry,
        stopLoss: Number(parsed.stopLoss) > 0 ? Number(parsed.stopLoss) : snap.suggestedStopLoss,
        takeProfit: Number(parsed.takeProfit) > 0 ? Number(parsed.takeProfit) : snap.suggestedTakeProfit,
        riskReward: typeof parsed.riskReward === "string" && parsed.riskReward ? parsed.riskReward : "1:2.2",
        suggestedAllocationPct: Math.min(35, Math.max(1, Number(parsed.suggestedAllocationPct) || 5)),
        macroContext: typeof parsed.macroContext === "string" && parsed.macroContext.trim() ? parsed.macroContext.trim() : void 0,
        thesis: typeof parsed.thesis === "string" && parsed.thesis.trim() ? parsed.thesis.trim() : snap.reasons.join(" "),
        brokerSteps: Array.isArray(parsed.brokerSteps) && parsed.brokerSteps.length > 0 ? parsed.brokerSteps.map((s) => String(s)) : [
          "Verifica el spread Bid/Ask actual antes de confirmar en Capital.com.",
          "Configura el Stop-Loss y Take-Profit sugeridos en la boleta."
        ],
        riskWarning: typeof parsed.riskWarning === "string" && parsed.riskWarning.trim() ? parsed.riskWarning.trim() : "El mercado financiero conlleva riesgo real de p\xE9rdida por noticias macro imprevistas.",
        sources,
        modeUsed: "AI_WEB",
        generatedAt: Date.now()
      };
      upsertUserAiVerdict(user.userId, {
        symbol: recommendation.symbol,
        action: recommendation.action,
        confidence: recommendation.confidence,
        macroReason: recommendation.macroContext || recommendation.thesis,
        stopLoss: recommendation.stopLoss,
        takeProfit: recommendation.takeProfit,
        sources: recommendation.sources,
        updatedAt: recommendation.generatedAt
      });
      res.json({ recommendation });
    } catch (err) {
      const statusCode = err?.statusCode;
      const msg = err instanceof Error ? err.message : "Error al consultar el servicio de IA.";
      const status = statusCode === 503 ? 503 : msg.includes("403") || msg.includes("401") || msg.includes("PERMISSION_DENIED") ? 403 : msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED") ? 429 : 502;
      res.status(status).json({
        error: statusCode === 503 ? msg : `Error del asesor IA: ${msg}`
      });
    }
  });
  app.post("/api/ai/scan-favorites", requireAuth, async (req, res) => {
    const user = req.auth.user;
    const { symbols, timeframe, aiProvider } = req.body;
    const tf = timeframe && ["1m", "5m", "15m", "1H", "1D"].includes(timeframe) ? timeframe : "1H";
    await syncMarketForUser(user);
    const requested = Array.isArray(symbols) ? symbols.filter((s) => typeof s === "string").map((s) => s.trim()) : user.favoriteSymbols && user.favoriteSymbols.length > 0 ? user.favoriteSymbols : ["BTC-USD", "EUR/USD", "GBP/USD", "USD/JPY", "XAU/USD", "NVDA"];
    const targetAssets = requested.map((sym) => market.getAsset(sym)).filter((a) => Boolean(a)).slice(0, 6);
    if (targetAssets.length === 0) {
      res.status(400).json({ error: "No se encontraron s\xEDmbolos v\xE1lidos para evaluar." });
      return;
    }
    const snapshotsSummary = targetAssets.map((a) => {
      const candles = market.getCandles(a.symbol, tf, 90);
      const snap = computeTechnicalSnapshot(candles);
      const q = computeQuantitativeAnalysis(a, candles);
      return `- ${a.symbol} (${a.name}, ${a.dataSource}): Precio $${a.price.toFixed(a.decimals)}, Var24h ${a.changePct}%, RSI ${snap.rsi14?.toFixed(1) ?? "N/D"}, Estoc\xE1stico %K ${snap.stochK?.toFixed(1) ?? "N/D"}/%D ${snap.stochD?.toFixed(1) ?? "N/D"}, ADX ${snap.adx14?.toFixed(1) ?? "N/D"} (${q.regime}), CCI ${snap.cci20?.toFixed(1) ?? "N/D"}, MT5 ${q.buyVotes}C/${q.sellVotes}V/${q.totalIndicators}, Backtest ${q.winRatePct}% PF ${q.profitFactor} Esp ${q.expectancyPct}%, Grado Quant ${q.grade}, SL ref $${snap.suggestedStopLoss.toFixed(a.decimals)}, TP ref $${snap.suggestedTakeProfit.toFixed(a.decimals)}`;
    }).join("\n");
    const todayStr = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
    const prompt = `Fecha actual: ${todayStr}.
Act\xFAa como AGENTE CUANTITATIVO + ANALISTA MACROECON\xD3MICO.
Combina dos fuentes reales: (1) noticias econ\xF3micas y geopol\xEDticas mundiales reales de HOY en Internet (bancos centrales, d\xF3lar, conflictos, inflaci\xF3n, regulaci\xF3n cripto, bolsas globales) y (2) el c\xE1lculo MT5/cuantitativo hist\xF3rico de cada activo (Estoc\xE1stico, ADX, CCI, backtest, esperanza matem\xE1tica y spread/ATR) en temporalidad ${tf}:

${snapshotsSummary}

Responde EXCLUSIVAMENTE con un objeto JSON v\xE1lido con la clave "verdicts", donde cada clave es el s\xEDmbolo exacto del activo:
{
  "verdicts": {
    "SIMBOLO": {
      "action": "COMPRAR" | "VENDER" | "ESPERAR",
      "confidence": n\xFAmero 10..99,
      "macroReason": "1 frase concreta citando la noticia mundial o factor t\xE9cnico real que justifica la se\xF1al.",
      "stopLoss": n\xFAmero,
      "takeProfit": n\xFAmero
    }
  }
}`;
    try {
      const { parsed, sources, providerUsed, modelUsed, latencyMs } = await runUnifiedAIJson({
        preferred: aiProvider,
        systemInstruction: "Analiza de forma ver\xEDdica usando eventos mundiales actuales e indicadores en vivo. Devuelve \xFAnicamente JSON v\xE1lido en espa\xF1ol.",
        prompt,
        liveNewsQuery: { symbol: targetAssets[0].symbol, name: "forex crypto gold stocks" }
      });
      const rawVerdicts = parsed.verdicts && typeof parsed.verdicts === "object" ? parsed.verdicts : {};
      const now = Date.now();
      const verdicts = {};
      for (const a of targetAssets) {
        const entry = rawVerdicts[a.symbol];
        if (!entry) continue;
        const rawAct = String(entry.action || "").toUpperCase();
        const action = rawAct === "COMPRAR" || rawAct === "VENDER" ? rawAct : "ESPERAR";
        const slNum = Number(entry.stopLoss);
        const tpNum = Number(entry.takeProfit);
        const validSl = Number.isFinite(slNum) && slNum > a.price * 0.45 && slNum < a.price * 1.8 ? Number(slNum.toFixed(a.decimals)) : void 0;
        const validTp = Number.isFinite(tpNum) && tpNum > a.price * 0.45 && tpNum < a.price * 1.8 ? Number(tpNum.toFixed(a.decimals)) : void 0;
        verdicts[a.symbol] = {
          symbol: a.symbol,
          action,
          confidence: Math.min(99, Math.max(10, Number(entry.confidence) || 65)),
          macroReason: typeof entry.macroReason === "string" && entry.macroReason.trim() ? entry.macroReason.trim() : "Evaluado con noticias globales e indicadores en vivo.",
          stopLoss: validSl,
          takeProfit: validTp,
          sources,
          updatedAt: now
        };
        upsertUserAiVerdict(user.userId, verdicts[a.symbol]);
      }
      res.json({ verdicts, sources, providerUsed, modelUsed, latencyMs, generatedAt: now });
    } catch (err) {
      const statusCode = err?.statusCode;
      const msg = err instanceof Error ? err.message : "Error al evaluar favoritos con IA.";
      const status = statusCode === 503 ? 503 : msg.includes("403") || msg.includes("401") || msg.includes("PERMISSION_DENIED") ? 403 : msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED") ? 429 : 502;
      res.status(status).json({
        error: statusCode === 503 ? msg : `Error evaluando mercado con IA: ${msg}`
      });
    }
  });
  app.post("/api/ai/currency-room", requireAuth, async (req, res) => {
    const user = req.auth.user;
    const { symbol, timeframe, question, history, aiProvider } = req.body;
    const targetSymbol = (symbol || "EUR/USD").trim();
    const tf = timeframe && ["1m", "5m", "15m", "1H", "1D"].includes(timeframe) ? timeframe : "15m";
    await syncMarketForUser(user);
    const asset = market.getAsset(targetSymbol);
    if (!asset) {
      res.status(404).json({ error: "Divisa o activo no encontrado." });
      return;
    }
    const byTf = {};
    for (const frame of ALL_AUTO_TRADE_TIMEFRAMES) {
      byTf[frame] = market.getCandles(asset.symbol, frame, 90);
    }
    const snap = computeTechnicalSnapshot(byTf[tf] || []);
    const quant = computeQuantitativeAnalysis(asset, byTf[tf] || []);
    const multiTf = analyzeAssetAllChartsForAutoTrade({
      asset,
      candlesByTimeframe: byTf,
      minConfidence: user.tradingRules?.autoTradeMinConfidence ?? 80,
      quantFilterEnabled: Boolean(user.tradingRules?.quantFilterEnabled)
    });
    let capitalContextLine = "Cuenta Capital.com sincronizada en el terminal.";
    const capConnector = user.exchanges.find((e) => e.provider === "Capital.com" && e.status === "Verificado") || user.exchanges.find((e) => e.provider === "Capital.com");
    if (capConnector) {
      const creds = store.getDecryptedExchangeCredentials(user.userId, capConnector.id);
      if (creds?.identifier) {
        try {
          const capSnap = await fetchCapitalAccountSnapshot({
            apiKey: creds.apiKey,
            identifier: creds.identifier,
            apiPassword: creds.apiSecret,
            mode: creds.connection.mode
          });
          const acc = capSnap.accounts.find((a) => a.preferred) || capSnap.accounts[0];
          const capEpic = mapSymbolToCapitalEpic(asset.symbol);
          const matchingPos = capSnap.positions.filter(
            (p) => p.epic === asset.symbol || capEpic && p.epic === capEpic
          );
          if (acc) {
            capitalContextLine = `Capital.com (${capConnector.mode === "Paper" ? "Demo" : "Live"}): Disponible ${acc.available.toFixed(2)} ${acc.currency} | Balance ${acc.balance.toFixed(2)} ${acc.currency} | P&L vivo ${acc.profitLoss.toFixed(2)} | Posiciones en ${asset.symbol}: ${matchingPos.length > 0 ? matchingPos.map((p) => `${p.direction} ${p.size} uds (UPL ${p.upl.toFixed(2)})`).join(", ") : "Ninguna"}.`;
          }
        } catch {
        }
      }
    }
    const tfSummary = ALL_AUTO_TRADE_TIMEFRAMES.map(
      (f) => `${f}: ${multiTf.timeframeActions[f] === "MANTENER" ? "ESPERAR" : multiTf.timeframeActions[f]}`
    ).join(" | ");
    const recentHistory = Array.isArray(history) ? history.slice(-6).filter((h) => h && typeof h.text === "string" && h.text.trim()).map((h) => `${h.role === "user" ? "Operador" : "Analista IA"}: ${String(h.text).trim().slice(0, 260)}`).join("\n") : "";
    const todayStr = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
    const spread = typeof asset.bid === "number" && typeof asset.offer === "number" ? (asset.offer - asset.bid).toFixed(asset.decimals) : "N/D";
    const userQuestionBlock = typeof question === "string" && question.trim() ? `PREGUNTA DIRECTA DEL OPERADOR SOBRE ${asset.symbol}: "${question.trim().slice(0, 400)}"` : `El operador est\xE1 observando la sala en vivo de ${asset.symbol} y necesita saber con total claridad si ESTE es el momento de COMPRAR, VENDER o ESPERAR, qu\xE9 noticias mundiales mueven espec\xEDficamente a ${asset.symbol} hoy y qu\xE9 muestran todos sus indicadores.`;
    const prompt = `Fecha actual: ${todayStr}.
Trabajas EN VIVO como analista cuantitativo y macroecon\xF3mico conversacional EXCLUSIVAMENTE para el instrumento/divisa: ${asset.symbol} (${asset.name}).

PASO 1 \u2014 NOTICIAS MUNDIALES EN INTERNET SOLO DE ${asset.symbol}:
Analiza las noticias econ\xF3micas, decisiones de bancos centrales, inflaci\xF3n, empleo, geopol\xEDtica o eventos de \xFAltima hora que est\xE9n afectando ESPEC\xCDFICAMENTE a ${asset.symbol} (${asset.name}) HOY. No incluyas noticias de otras empresas o divisas que no muevan directamente a ${asset.symbol}.

PASO 2 \u2014 MEDICI\xD3N COMPLETA EN VIVO DEL GR\xC1FICO (${asset.dataSource}):
- Precio actual: ${asset.price.toFixed(asset.decimals)} ${asset.currency} | Bid: ${asset.bid?.toFixed(asset.decimals) ?? "N/D"} | Ask: ${asset.offer?.toFixed(asset.decimals) ?? "N/D"} | Spread: ${spread} | Variaci\xF3n 24h: ${asset.changePct}%
- Temporalidad principal observada: ${tf}
- EMA 20: ${snap.ema20?.toFixed(asset.decimals) ?? "N/D"} | EMA 50: ${snap.ema50?.toFixed(asset.decimals) ?? "N/D"} | Tendencia: ${snap.trend}
- RSI (14): ${snap.rsi14?.toFixed(2) ?? "N/D"}
- MACD: ${snap.macd?.toFixed(5) ?? "N/D"} | Se\xF1al: ${snap.macdSignal?.toFixed(5) ?? "N/D"} | Histograma: ${snap.macdHistogram?.toFixed(5) ?? "N/D"}
- Bandas de Bollinger: Sup ${snap.bollingerUpper?.toFixed(asset.decimals) ?? "N/D"} | Media ${snap.bollingerMiddle?.toFixed(asset.decimals) ?? "N/D"} | Inf ${snap.bollingerLower?.toFixed(asset.decimals) ?? "N/D"}
- Estoc\xE1stico (14,3,3): %K ${snap.stochK?.toFixed(2) ?? "N/D"} | %D ${snap.stochD?.toFixed(2) ?? "N/D"}
- ADX (14): ${snap.adx14?.toFixed(2) ?? "N/D"} (+DI ${snap.plusDI?.toFixed(1) ?? "N/D"} / -DI ${snap.minusDI?.toFixed(1) ?? "N/D"}) | R\xE9gimen: ${quant.regime}
- CCI (20): ${snap.cci20?.toFixed(1) ?? "N/D"} | Williams %R (14): ${snap.williamsR?.toFixed(1) ?? "N/D"}
- Consenso Matriz MetaTrader 5 (8 indicadores): ${quant.buyVotes} COMPRAR / ${quant.sellVotes} VENDER / ${quant.neutralVotes} NEUTRAL -> Veredicto MT5: ${quant.action} (${quant.quantProbabilityPct}% prob. | Grado ${quant.grade})
- ATR (14): ${snap.atr14?.toFixed(asset.decimals) ?? "N/D"} | Soporte: ${snap.support.toFixed(asset.decimals)} | Resistencia: ${snap.resistance.toFixed(asset.decimals)}
- Lectura simult\xE1nea de los 5 gr\xE1ficos: ${tfSummary} (Alineados: ${multiTf.alignedTimeframes}/${multiTf.totalTimeframes})
- Historial y Estad\xEDstica Cuantitativa (${asset.symbol}): Mejor estrategia ${quant.bestStrategy} | Acierto ${quant.winRatePct}% en ${quant.totalTrades} ops | Factor ganancia ${quant.profitFactor} | Drawdown m\xE1x ${quant.maxDrawdownPct}% | Esperanza matem\xE1tica ${quant.expectancyPct}% (${quant.expectancyUsdPer100 >= 0 ? "+" : ""}$${quant.expectancyUsdPer100}/$100) | Volatilidad/vela ${quant.volatilityPct}% | Spread/ATR ${quant.spreadToAtrPct !== null ? `${quant.spreadToAtrPct}% (${quant.spreadOk ? "OK" : "ALTO"})` : "N/D"} | Riesgo Kelly sugerido ${quant.suggestedRiskPct}%
- Cuenta real del operador: ${capitalContextLine}

${recentHistory ? `CONVERSACI\xD3N RECIENTE:
${recentHistory}
` : ""}
${userQuestionBlock}

Responde EXCLUSIVAMENTE en espa\xF1ol con un \xFAnico objeto JSON v\xE1lido (sin markdown ni texto fuera del JSON) con esta estructura exacta:
{
  "action": "COMPRAR" | "VENDER" | "ESPERAR",
  "confidence": n\xFAmero entre 10 y 99,
  "entryPrice": n\xFAmero cercano al precio actual (${asset.price}),
  "stopLoss": n\xFAmero t\xE9cnico realista,
  "takeProfit": n\xFAmero t\xE9cnico realista,
  "riskReward": "1:X.X",
  "worldNewsSummary": "Resumen claro de 2 a 3 frases sobre las noticias mundiales REALES encontradas hoy que afectan directamente a ${asset.symbol}.",
  "conversationalReply": "Respuesta directa en tono conversacional cercano y claro hablando con el operador sobre ${asset.symbol}: explica por qu\xE9 S\xCD o NO es el momento de comprar o vender combinando RSI/EMA/MACD/Bollinger/5 temporalidades y las noticias mundiales.",
  "spokenSummary": "Frase corta y natural de m\xE1ximo 2 oraciones lista para ser le\xEDda en voz alta, comenzando con el veredicto claro (ejemplo: 'Atenci\xF3n en Euro D\xF3lar: ahora es momento de comprar con 84 por ciento de confianza porque...')."
}`;
    try {
      const { parsed, sources, providerUsed, modelUsed, latencyMs } = await runUnifiedAIJson({
        preferred: aiProvider,
        systemInstruction: "Eres un copiloto financiero en vivo especializado en una \xFAnica divisa/activo a la vez. Eval\xFAa noticias mundiales reales, mide todos los indicadores del gr\xE1fico en tiempo real con honestidad y responde SOLO JSON v\xE1lido en espa\xF1ol.",
        prompt,
        liveNewsQuery: { symbol: asset.symbol, name: asset.name }
      });
      const rawAction = String(parsed.action || "").toUpperCase();
      const action = rawAction === "COMPRAR" || rawAction === "VENDER" ? rawAction : "ESPERAR";
      const confidence = Math.min(99, Math.max(10, Number(parsed.confidence) || multiTf.confidence));
      const entryPrice = Number(parsed.entryPrice) > 0 ? Number(parsed.entryPrice) : asset.price;
      const stopLoss = Number(parsed.stopLoss) > 0 ? Number(parsed.stopLoss) : multiTf.stopLoss;
      const takeProfit = Number(parsed.takeProfit) > 0 ? Number(parsed.takeProfit) : multiTf.takeProfit;
      const worldNewsSummary = typeof parsed.worldNewsSummary === "string" && parsed.worldNewsSummary.trim() ? parsed.worldNewsSummary.trim() : `Sin eventos macro disruptivos adicionales reportados para ${asset.symbol}; el movimiento sigue dominado por flujo t\xE9cnico en ${tf}.`;
      const conversationalReply = typeof parsed.conversationalReply === "string" && parsed.conversationalReply.trim() ? parsed.conversationalReply.trim() : `Revisando ${asset.symbol} en vivo: la se\xF1al actual es ${action} (${confidence}%). ${snap.reasons.join(" ")}`;
      const spokenSummary = typeof parsed.spokenSummary === "string" && parsed.spokenSummary.trim() ? parsed.spokenSummary.trim() : action === "COMPRAR" ? `En ${asset.name}, ahora es momento de comprar con ${confidence} por ciento de confianza.` : action === "VENDER" ? `En ${asset.name}, ahora es momento de vender con ${confidence} por ciento de confianza.` : `En ${asset.name}, conviene esperar antes de entrar; la confianza actual es de ${confidence} por ciento.`;
      const analysis = {
        symbol: asset.symbol,
        timeframe: tf,
        action,
        confidence,
        entryPrice,
        stopLoss,
        takeProfit,
        riskReward: typeof parsed.riskReward === "string" && parsed.riskReward.trim() ? parsed.riskReward.trim() : `1:${snap.riskRewardRatio}`,
        worldNewsSummary,
        conversationalReply,
        spokenSummary,
        providerUsed,
        modelUsed,
        latencyMs,
        multiTimeframe: {
          alignedTimeframes: multiTf.alignedTimeframes,
          totalTimeframes: multiTf.totalTimeframes,
          timeframeActions: multiTf.timeframeActions,
          historicalWinRatePct: multiTf.historicalWinRatePct,
          historicalTrades: multiTf.historicalTrades,
          profitFactor: multiTf.profitFactor,
          eligible: multiTf.eligible
        },
        sources,
        generatedAt: Date.now()
      };
      upsertUserAiVerdict(user.userId, {
        symbol: analysis.symbol,
        action: analysis.action,
        confidence: analysis.confidence,
        macroReason: analysis.worldNewsSummary,
        stopLoss: analysis.stopLoss,
        takeProfit: analysis.takeProfit,
        sources: analysis.sources,
        updatedAt: analysis.generatedAt
      });
      res.json({ analysis });
    } catch (err) {
      const statusCode = err?.statusCode;
      const msg = err instanceof Error ? err.message : "Error consultando la Sala en Vivo IA.";
      const status = statusCode === 503 ? 503 : msg.includes("403") || msg.includes("401") || msg.includes("PERMISSION_DENIED") ? 403 : msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED") ? 429 : 502;
      res.status(status).json({
        error: statusCode === 503 ? msg : `Error en Sala en Vivo IA (${asset.symbol}): ${msg}`
      });
    }
  });
  return {
    app,
    market,
    store,
    syncCapitalQuotesSafe,
    dispatchNativePushToUser,
    evaluateUserRiskGuards,
    executeAutomatedTradeCycle
  };
}
var cachedSingleton = null;
function getApiApp() {
  if (!cachedSingleton) {
    cachedSingleton = createApiApp();
  }
  return cachedSingleton;
}

// server/vercel-entry.ts
function restoreVercelApiPath(req) {
  const rawUrl = req.url || "/";
  const parsed = new URL(rawUrl, "http://localhost");
  const pathParam = parsed.searchParams.get("__path");
  if (pathParam !== null) {
    parsed.searchParams.delete("__path");
    const cleanPath = pathParam.replace(/^\/+/, "");
    const qs = parsed.searchParams.toString();
    req.url = `/api/${cleanPath}${qs ? `?${qs}` : ""}`;
  }
}
function handler(req, res) {
  try {
    restoreVercelApiPath(req);
    const { app } = getApiApp();
    return app(req, res);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Error interno en el servidor serverless.";
    console.error("[vercel-api] Fatal handler error:", err);
    res.statusCode = 500;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ error: message }));
  }
}
export {
  handler as default
};
