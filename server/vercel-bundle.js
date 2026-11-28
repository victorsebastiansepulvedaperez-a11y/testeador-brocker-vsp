// server/app.ts
import "dotenv/config";
import express from "express";
import crypto4 from "node:crypto";
import { GoogleGenAI, Type } from "@google/genai";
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
  let score = 0;
  const reasons = [];
  if (ema20 !== null && ema50 !== null) {
    if (ema20 > ema50 && price > ema20) {
      score += 2;
      reasons.push("Precio sobre EMA 20 y cruce alcista EMA 20 > EMA 50.");
    } else if (ema20 < ema50 && price < ema20) {
      score -= 2;
      reasons.push("Precio bajo EMA 20 y cruce bajista EMA 20 < EMA 50.");
    } else {
      reasons.push("Medias m\xF3viles EMA 20 y EMA 50 en zona de consolidaci\xF3n.");
    }
  }
  if (rsi14 !== null) {
    if (rsi14 < 35) {
      score += 2;
      reasons.push(`RSI (14) en ${rsi14.toFixed(1)} indica sobreventa y posible rebote.`);
    } else if (rsi14 > 70) {
      score -= 2;
      reasons.push(`RSI (14) en ${rsi14.toFixed(1)} advierte sobrecompra t\xE9cnica.`);
    } else if (rsi14 >= 50) {
      score += 1;
      reasons.push(`RSI (14) en ${rsi14.toFixed(1)} mantiene impulso positivo.`);
    } else {
      score -= 1;
      reasons.push(`RSI (14) en ${rsi14.toFixed(1)} muestra debilidad relativa.`);
    }
  }
  if (macdHistogram !== null) {
    if (macdHistogram > 0) {
      score += 1;
      reasons.push("Histograma MACD positivo respalda presi\xF3n compradora.");
    } else if (macdHistogram < 0) {
      score -= 1;
      reasons.push("Histograma MACD negativo se\xF1ala presi\xF3n vendedora.");
    }
  }
  if (bb.lower !== null && bb.upper !== null) {
    if (price <= bb.lower * 1.005) {
      score += 1;
      reasons.push("Cotizaci\xF3n tocando banda inferior de Bollinger.");
    } else if (price >= bb.upper * 0.995) {
      score -= 1;
      reasons.push("Cotizaci\xF3n extendida contra banda superior de Bollinger.");
    }
  }
  const trend = score >= 2 ? "Alcista" : score <= -2 ? "Bajista" : "Neutral";
  const action = score >= 2 ? "COMPRAR" : score <= -2 ? "VENDER" : "MANTENER";
  const confidence = Math.min(92, Math.max(48, 55 + Math.abs(score) * 7));
  const riskUnit = Math.max(atr14 * 1.5, price * 8e-3);
  const suggestedEntry = price;
  const suggestedStopLoss = action === "VENDER" ? price + riskUnit : Math.max(1e-4, price - riskUnit);
  const suggestedTakeProfit = action === "VENDER" ? Math.max(1e-4, price - riskUnit * 2.2) : price + riskUnit * 2.2;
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
    exchange: "Binance Spot",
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
    exchange: "Binance Spot",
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
    exchange: "Binance Spot",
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
    exchange: "Binance Spot",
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
    void this.syncLivePublicFeeds();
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
        summary: "El libro de \xF3rdenes en Binance Spot refleja compresi\xF3n de volatilidad intrad\xEDa en BTC-USD y ETH-USD ante la expectativa de datos macroecon\xF3micos.",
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
  async syncLivePublicFeeds(preferMode = "Paper") {
    if (Date.now() - this.lastExternalSync < 12e3) return;
    this.lastExternalSync = Date.now();
    const endpoints = preferMode === "Live" ? [
      {
        url: 'https://api.binance.com/api/v3/ticker/24hr?symbols=["BTCUSDT","ETHUSDT","SOLUSDT","BNBUSDT"]',
        source: "Binance Live"
      },
      {
        url: 'https://testnet.binance.vision/api/v3/ticker/24hr?symbols=["BTCUSDT","ETHUSDT","SOLUSDT","BNBUSDT"]',
        source: "Binance Testnet"
      }
    ] : [
      {
        url: 'https://testnet.binance.vision/api/v3/ticker/24hr?symbols=["BTCUSDT","ETHUSDT","SOLUSDT","BNBUSDT"]',
        source: "Binance Testnet"
      },
      {
        url: 'https://api.binance.com/api/v3/ticker/24hr?symbols=["BTCUSDT","ETHUSDT","SOLUSDT","BNBUSDT"]',
        source: "Binance Live"
      }
    ];
    const reverseMap = {
      BTCUSDT: "BTC-USD",
      ETHUSDT: "ETH-USD",
      SOLUSDT: "SOL-USD",
      BNBUSDT: "BNB-USD"
    };
    for (const ep of endpoints) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 3500);
        const res = await fetch(ep.url, { signal: controller.signal });
        clearTimeout(timer);
        if (!res.ok) continue;
        const items = await res.json();
        for (const item of items) {
          const mappedSymbol = reverseMap[item.symbol];
          if (!mappedSymbol) continue;
          const asset = this.assets.get(mappedSymbol);
          const price = Number(item.lastPrice);
          if (asset && Number.isFinite(price) && price > 0) {
            asset.price = Number(price.toFixed(asset.decimals));
            asset.dataSource = ep.source;
            if (item.openPrice && Number(item.openPrice) > 0) {
              asset.open24h = Number(Number(item.openPrice).toFixed(asset.decimals));
            }
            asset.changePct = Number(Number(item.priceChangePercent).toFixed(2));
            const h = Number(item.highPrice);
            const l = Number(item.lowPrice);
            if (Number.isFinite(h) && h > 0) asset.high24h = Number(h.toFixed(asset.decimals));
            if (Number.isFinite(l) && l > 0) asset.low24h = Number(l.toFixed(asset.decimals));
            if (item.volume && Number.isFinite(Number(item.volume))) {
              asset.volume24h = Math.round(Number(item.volume));
            }
            const tfMap = this.candles.get(mappedSymbol);
            tfMap?.forEach((list) => {
              const last = list[list.length - 1];
              if (last) {
                last.close = asset.price;
                last.high = Math.max(last.high, asset.price);
                last.low = Math.min(last.low, asset.price);
              }
            });
          }
        }
        return;
      } catch {
      }
    }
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
      const nextPrice = Number(q.price.toFixed(asset.decimals));
      asset.price = nextPrice;
      asset.dataSource = dataSource;
      if (q.high && q.high > 0) asset.high24h = Number(q.high.toFixed(asset.decimals));
      if (q.low && q.low > 0) asset.low24h = Number(q.low.toFixed(asset.decimals));
      if (typeof q.changePct === "number" && Number.isFinite(q.changePct)) {
        asset.changePct = Number(q.changePct.toFixed(2));
      }
      const tfMap = this.candles.get(q.symbol);
      tfMap?.forEach((list) => {
        const tail = list[list.length - 1];
        if (!tail) return;
        const diffRatio = tail.close > 0 ? Math.abs(tail.close - nextPrice) / nextPrice : 0;
        if (diffRatio > 0.08 && tail.close > 0) {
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
function loadOrCreateMasterSecret(envVarName, filename) {
  const fromEnv = process.env[envVarName]?.trim();
  if (fromEnv) return fromEnv;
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
    return crypto.randomBytes(32).toString("hex");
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

// server/store.ts
var DATA_DIR = process.env.VERCEL ? path2.join(os2.tmpdir(), "vertice-bursatil-data") : path2.resolve(process.cwd(), ".data");
var STORE_PATH = path2.join(DATA_DIR, "vault-store.json");
var VaultStore = class {
  constructor() {
    this.data = { users: {} };
    this.load();
  }
  load() {
    try {
      if (fs2.existsSync(STORE_PATH)) {
        const raw = fs2.readFileSync(STORE_PATH, "utf8");
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.users === "object") {
          this.data = parsed;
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
      const hadFakeBinance = existing.exchanges.some(
        (ex) => ex.id === "EX-1" && ex.maskedKey.startsWith("bnb_")
      );
      if (hadFakeBinance) {
        existing.exchanges = existing.exchanges.filter((ex) => ex.id !== "EX-1");
        this.save();
      }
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
      cashBalance: 28450,
      positions: [
        {
          symbol: "NVDA",
          name: "NVIDIA Corp.",
          category: "Acciones",
          quantity: 45,
          avgEntryPrice: 132.4,
          stopLoss: 124,
          takeProfit: 162,
          exchangeSource: "Alpaca Markets",
          updatedAt: now - 864e5 * 3
        },
        {
          symbol: "BTC-USD",
          name: "Bitcoin / USD",
          category: "Cripto",
          quantity: 0.18,
          avgEntryPrice: 88200,
          stopLoss: 84e3,
          takeProfit: 102e3,
          exchangeSource: "Binance Spot",
          updatedAt: now - 864e5 * 2
        },
        {
          symbol: "SPY",
          name: "SPDR S&P 500 ETF",
          category: "ETF",
          quantity: 18,
          avgEntryPrice: 576.5,
          stopLoss: 555,
          takeProfit: 625,
          exchangeSource: "Interactive Brokers",
          updatedAt: now - 864e5 * 5
        }
      ],
      transactions: [
        {
          id: "TX-9041",
          timestamp: now - 864e5 * 5,
          symbol: "USD",
          type: "DEP\xD3SITO",
          orderType: "TRANSFER",
          quantity: 1,
          price: 55e3,
          total: 55e3,
          fee: 0,
          exchange: "Transferencia Bancaria SPEI/ACH",
          notes: "Fondeo inicial verificado en b\xF3veda"
        },
        {
          id: "TX-9042",
          timestamp: now - 864e5 * 5 + 36e5,
          symbol: "SPY",
          type: "COMPRA",
          orderType: "LIMIT",
          quantity: 18,
          price: 576.5,
          total: 10377,
          fee: 2.5,
          exchange: "Interactive Brokers",
          notes: "Entrada n\xFAcleo \xEDndice S&P 500"
        },
        {
          id: "TX-9043",
          timestamp: now - 864e5 * 3,
          symbol: "NVDA",
          type: "COMPRA",
          orderType: "LIMIT",
          quantity: 45,
          price: 132.4,
          total: 5958,
          fee: 1.95,
          exchange: "Alpaca Markets",
          notes: "Ruptura de EMA 20 con confirmaci\xF3n de volumen"
        },
        {
          id: "TX-9044",
          timestamp: now - 864e5 * 2,
          symbol: "BTC-USD",
          type: "COMPRA",
          orderType: "MARKET",
          quantity: 0.18,
          price: 88200,
          total: 15876,
          fee: 15.88,
          exchange: "Binance Spot",
          notes: "Acumulaci\xF3n en soporte institucional"
        }
      ],
      alerts: [
        {
          id: "ALT-101",
          symbol: "NVDA",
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
          symbol: "BTC-USD",
          indicator: "PRICE",
          operator: "ABOVE",
          threshold: 98e3,
          active: true,
          triggeredCount: 0,
          createdAt: now - 432e5,
          channel: "App + Push"
        }
      ],
      notifications: [
        {
          id: "NOTIF-1",
          title: "Sincronizaci\xF3n multi-dispositivo activa",
          message: "Tu b\xF3veda est\xE1 sincronizada en tiempo real con cifrado de extremo a extremo.",
          severity: "info",
          createdAt: now - 12e5,
          read: false
        }
      ],
      exchanges: [
        {
          id: "EX-2",
          provider: "Alpaca",
          label: "Alpaca Acciones EEUU",
          mode: "Paper",
          maskedKey: maskApiKey("PKALPACA7744112299"),
          encryptedApiKey: encryptSecret("PKALPACA7744112299"),
          encryptedApiSecret: encryptSecret("SKALPACA_demo_0000"),
          status: "Verificado",
          lastSyncAt: now - 36e5,
          autoSync: true
        }
      ],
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
    const owner = this.data.users["owner-vault"] || Object.values(this.data.users).find((u) => u.isOwner === true);
    if (owner) {
      this.syncEnvCapitalConnector(owner);
    }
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
      cashBalance: 28450,
      positions: [
        {
          symbol: "NVDA",
          name: "NVIDIA Corp.",
          category: "Acciones",
          quantity: 45,
          avgEntryPrice: 132.4,
          stopLoss: 124,
          takeProfit: 162,
          exchangeSource: "Simulador Local",
          updatedAt: now - 864e5 * 3
        },
        {
          symbol: "BTC-USD",
          name: "Bitcoin / USD",
          category: "Cripto",
          quantity: 0.18,
          avgEntryPrice: 88200,
          stopLoss: 84e3,
          takeProfit: 102e3,
          exchangeSource: "Simulador Local",
          updatedAt: now - 864e5 * 2
        }
      ],
      transactions: [
        {
          id: "TX-9041",
          timestamp: now - 864e5 * 5,
          symbol: "USD",
          type: "DEP\xD3SITO",
          orderType: "TRANSFER",
          quantity: 1,
          price: 55e3,
          total: 55e3,
          fee: 0,
          exchange: "B\xF3veda Principal",
          notes: "Fondeo inicial de cuenta privada"
        }
      ],
      alerts: [
        {
          id: "ALT-101",
          symbol: "NVDA",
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
          title: "Acceso privado protegido activo",
          message: "Tu terminal y conectores de broker est\xE1n resguardados bajo sesi\xF3n autenticada.",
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
    const user = this.data.users[userId];
    if (user) {
      this.syncEnvCapitalConnector(user);
    }
    return user;
  }
  getUserByEmail(email) {
    const normalized = email.trim().toLowerCase();
    const user = Object.values(this.data.users).find((u) => u.email.toLowerCase() === normalized);
    if (user) {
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
      cashBalance: 1e4,
      positions: [],
      transactions: [
        {
          id: `TX-${Math.floor(1e3 + Math.random() * 9e3)}`,
          timestamp: now,
          symbol: "USD",
          type: "DEP\xD3SITO",
          orderType: "TRANSFER",
          quantity: 1,
          price: 1e4,
          total: 1e4,
          fee: 0,
          exchange: "B\xF3veda Inicial",
          notes: "Capital inicial de cuenta personal"
        }
      ],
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
        autoSignalsEnabled: user.autoSignalsEnabled ?? true
      },
      cashBalance: Number(user.cashBalance.toFixed(2)),
      positions: user.positions,
      transactions: user.transactions,
      alerts: user.alerts,
      notifications: user.notifications,
      exchanges: user.exchanges.map(
        ({ id, provider, label, mode, maskedKey, status, lastSyncAt, autoSync }) => ({
          id,
          provider,
          label,
          mode,
          maskedKey,
          status,
          lastSyncAt,
          autoSync
        })
      ),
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

// server/binance.ts
import crypto3 from "node:crypto";
var SYMBOL_MAP = {
  "BTC-USD": "BTCUSDT",
  "ETH-USD": "ETHUSDT",
  "SOL-USD": "SOLUSDT",
  "BNB-USD": "BNBUSDT"
};
var TIMEFRAME_MAP = {
  "1m": "1m",
  "5m": "5m",
  "15m": "15m",
  "1H": "1h",
  "1D": "1d"
};
function getBinanceBaseUrl(mode) {
  return mode === "Live" ? "https://api.binance.com" : "https://testnet.binance.vision";
}
function mapSymbolToBinance(symbol) {
  return SYMBOL_MAP[symbol] ?? null;
}
function mapTimeframeToBinance(tf) {
  return TIMEFRAME_MAP[tf] ?? "1h";
}
function signBinanceQuery(params, apiSecret) {
  const search = new URLSearchParams();
  for (const [key, val] of Object.entries(params)) {
    if (val !== void 0 && val !== "") {
      search.append(key, String(val));
    }
  }
  const query = search.toString();
  const signature = crypto3.createHmac("sha256", apiSecret).update(query).digest("hex");
  return `${query}&signature=${signature}`;
}
function parseBinanceKlines(raw) {
  if (!Array.isArray(raw)) return [];
  const candles = [];
  for (const row of raw) {
    if (!Array.isArray(row) || row.length < 6) continue;
    const time = Number(row[0]);
    const open = Number(row[1]);
    const high = Number(row[2]);
    const low = Number(row[3]);
    const close = Number(row[4]);
    const volume = Number(row[5]);
    if (Number.isFinite(time) && Number.isFinite(open) && Number.isFinite(high) && Number.isFinite(low) && Number.isFinite(close)) {
      candles.push({ time, open, high, low, close, volume: Number.isFinite(volume) ? volume : 0 });
    }
  }
  return candles;
}
function parseBinanceBalances(rawAccount) {
  const balances = rawAccount?.balances;
  if (!Array.isArray(balances)) return [];
  const major = /* @__PURE__ */ new Set(["USDT", "BTC", "ETH", "BNB", "SOL", "BUSD", "USDC"]);
  return balances.map((b) => ({
    asset: String(b.asset),
    free: Number(b.free),
    locked: Number(b.locked)
  })).filter((b) => (b.free > 0 || b.locked > 0 || major.has(b.asset)) && Number.isFinite(b.free)).sort((a, b) => {
    const aActive = a.free + a.locked > 0 ? 1 : 0;
    const bActive = b.free + b.locked > 0 ? 1 : 0;
    if (aActive !== bActive) return bActive - aActive;
    return a.asset.localeCompare(b.asset);
  });
}
async function binanceRequest(mode, path4, options = {}) {
  const baseUrl = getBinanceBaseUrl(mode);
  const method = options.method ?? "GET";
  const params = { ...options.params || {} };
  let queryString = "";
  if (options.signed) {
    if (!options.apiKey || !options.apiSecret) {
      throw new Error("Faltan API Key o API Secret de Binance.");
    }
    params.timestamp = Date.now();
    params.recvWindow = 1e4;
    queryString = signBinanceQuery(params, options.apiSecret);
  } else {
    const search = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== void 0 && v !== "") search.append(k, String(v));
    }
    queryString = search.toString();
  }
  const url = `${baseUrl}${path4}${queryString ? `?${queryString}` : ""}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7e3);
  try {
    const headers = {};
    if (options.apiKey) {
      headers["X-MBX-APIKEY"] = options.apiKey;
    }
    const res = await fetch(url, {
      method,
      headers,
      signal: controller.signal
    });
    const text = await res.text();
    let parsed = {};
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { msg: text };
    }
    if (!res.ok) {
      const errObj = parsed;
      const detail = errObj.msg || `HTTP ${res.status}`;
      throw new Error(
        `Binance ${mode === "Paper" ? "Testnet" : "Live"} rechaz\xF3 la solicitud (${errObj.code ?? res.status}): ${detail}`
      );
    }
    return parsed;
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new Error(`Tiempo de espera agotado conectando con Binance ${mode === "Paper" ? "Testnet" : "Live"}.`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
async function fetchBinanceKlines(appSymbol, timeframe, mode = "Paper", limit = 160) {
  const binanceSymbol = mapSymbolToBinance(appSymbol);
  if (!binanceSymbol) return [];
  const raw = await binanceRequest(mode, "/api/v3/klines", {
    params: {
      symbol: binanceSymbol,
      interval: mapTimeframeToBinance(timeframe),
      limit
    }
  });
  return parseBinanceKlines(raw);
}
async function fetchBinanceAccountBalances(apiKey, apiSecret, mode) {
  const raw = await binanceRequest(mode, "/api/v3/account", {
    method: "GET",
    apiKey,
    apiSecret,
    signed: true
  });
  return parseBinanceBalances(raw);
}
async function placeBinanceSpotOrder(input) {
  const binanceSymbol = mapSymbolToBinance(input.appSymbol);
  if (!binanceSymbol) {
    throw new Error(`El activo ${input.appSymbol} no es un par Spot de Binance.`);
  }
  const binanceType = input.orderType === "LIMIT" ? "LIMIT" : "MARKET";
  const params = {
    symbol: binanceSymbol,
    side: input.side,
    type: binanceType,
    quantity: Number(input.quantity.toFixed(6))
  };
  if (binanceType === "LIMIT") {
    if (!input.limitPrice || input.limitPrice <= 0) {
      throw new Error("Ingresa un precio l\xEDmite v\xE1lido para la orden en Binance.");
    }
    params.timeInForce = "GTC";
    params.price = Number(input.limitPrice.toFixed(2));
  }
  const res = await binanceRequest(input.mode, "/api/v3/order", {
    method: "POST",
    apiKey: input.apiKey,
    apiSecret: input.apiSecret,
    params,
    signed: true
  });
  const executedQty = Number(res.executedQty) || 0;
  const quoteQty = Number(res.cummulativeQuoteQty) || 0;
  const avgPrice = executedQty > 0 && quoteQty > 0 ? quoteQty / executedQty : Number(res.price) || input.limitPrice || 0;
  return {
    orderId: res.orderId,
    symbol: res.symbol,
    status: res.status,
    side: res.side,
    type: res.type,
    executedQty,
    cummulativeQuoteQty: quoteQty,
    avgPrice
  };
}
async function fetchBinanceOpenOrders(apiKey, apiSecret, mode, appSymbol) {
  const binanceSymbol = appSymbol ? mapSymbolToBinance(appSymbol) ?? void 0 : void 0;
  const raw = await binanceRequest(mode, "/api/v3/openOrders", {
    method: "GET",
    apiKey,
    apiSecret,
    params: binanceSymbol ? { symbol: binanceSymbol } : {},
    signed: true
  });
  if (!Array.isArray(raw)) return [];
  return raw.map((o) => ({
    orderId: o.orderId,
    symbol: o.symbol,
    side: o.side,
    type: o.type,
    price: Number(o.price),
    origQty: Number(o.origQty),
    executedQty: Number(o.executedQty),
    status: o.status,
    time: o.time
  }));
}
async function cancelBinanceSpotOrder(apiKey, apiSecret, mode, binanceSymbol, orderId) {
  await binanceRequest(mode, "/api/v3/order", {
    method: "DELETE",
    apiKey,
    apiSecret,
    params: {
      symbol: binanceSymbol,
      orderId
    },
    signed: true
  });
}

// server/capital.ts
var sessionCache = /* @__PURE__ */ new Map();
var inFlightSessionCache = /* @__PURE__ */ new Map();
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
function normalizeCapitalOrderLevels(params) {
  const { side, referencePrice, minStopDistance, stopLoss, takeProfit, decimals = 2 } = params;
  const safeMinDist = Math.max(minStopDistance, referencePrice * 25e-4);
  const defaultSlDist = Math.max(safeMinDist * 2, referencePrice * 0.02);
  const defaultTpDist = Math.max(safeMinDist * 3, referencePrice * 0.04);
  const round = (v) => Number(v.toFixed(decimals));
  let stopLevel = stopLoss && stopLoss > 0 ? stopLoss : void 0;
  let profitLevel = takeProfit && takeProfit > 0 ? takeProfit : void 0;
  if (side === "BUY") {
    if (stopLevel !== void 0 && (stopLevel >= referencePrice - safeMinDist || stopLevel < referencePrice * 0.4)) {
      stopLevel = round(referencePrice - defaultSlDist);
    }
    if (profitLevel !== void 0 && (profitLevel <= referencePrice + safeMinDist || profitLevel < referencePrice * 0.4)) {
      profitLevel = round(referencePrice + defaultTpDist);
    }
  } else {
    if (stopLevel !== void 0 && (stopLevel <= referencePrice + safeMinDist || stopLevel > referencePrice * 1.8)) {
      stopLevel = round(referencePrice + defaultSlDist);
    }
    if (profitLevel !== void 0 && (profitLevel >= referencePrice - safeMinDist || profitLevel > referencePrice * 1.8 || profitLevel <= 0)) {
      profitLevel = round(Math.max(1e-4, referencePrice - defaultTpDist));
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
      throw new Error(
        `Capital.com ${creds.mode === "Paper" ? "Demo" : "Live"} rechaz\xF3 el inicio de sesi\xF3n (${code}). Verifica tu correo, API Key y contrase\xF1a de API.`
      );
    }
    const cst = res.headers.get("CST") || res.headers.get("cst") || "";
    const securityToken = res.headers.get("X-SECURITY-TOKEN") || res.headers.get("x-security-token") || "";
    if (!cst || !securityToken) {
      throw new Error("Capital.com no devolvi\xF3 los tokens de sesi\xF3n (CST / X-SECURITY-TOKEN).");
    }
    const session = {
      cst,
      securityToken,
      expiresAt: Date.now() + 8 * 6e4
    };
    sessionCache.set(getCacheKey(creds), session);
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
      sessionCache.delete(getCacheKey(creds));
      await getActiveSession(creds, true);
      return capitalRequest(creds, path4, options, false);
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
  const epics = Object.values(EPIC_MAP).join(",");
  const raw = await capitalRequest(creds, `/api/v1/markets?epics=${encodeURIComponent(epics)}`);
  return parseCapitalMarketsQuotes(raw);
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
  let decimals = input.appSymbol === "EUR/USD" ? 4 : 2;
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
    if (refPrice > 0 && minDealSize * refPrice <= 2500) {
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
      orderType: "MARKET"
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
    orderType: input.orderType
  };
}
async function closeCapitalPosition(creds, dealId) {
  await capitalRequest(creds, `/api/v1/positions/${encodeURIComponent(dealId)}`, {
    method: "DELETE"
  });
}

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
function createApiApp(hooks = {}) {
  const app = express();
  app.use(express.json({ limit: "1mb" }));
  const market = new MarketEngine();
  const store = new VaultStore();
  const pendingBiometricChallenges = /* @__PURE__ */ new Map();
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
  async function syncCapitalQuotesSafe(creds, force = false) {
    if (!force && Date.now() - lastCapitalQuoteSyncAt < 1e4) return;
    lastCapitalQuoteSyncAt = Date.now();
    try {
      const quotes = await fetchCapitalMarketsQuotes(creds);
      if (quotes.length === 0) return;
      const updated = market.applyExternalMarketQuotes(
        quotes.map((q) => ({
          symbol: q.symbol,
          price: q.mid,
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
    } catch {
    }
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
    const user = store.getUserById(payload.userId);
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
    res.json({
      status: "ok",
      time: Date.now(),
      serverless: Boolean(process.env.VERCEL),
      capitalEnvConfigured: Boolean(
        process.env.CAPITAL_API_KEY?.trim() && process.env.CAPITAL_IDENTIFIER?.trim() && process.env.CAPITAL_API_PASSWORD?.trim()
      )
    });
  });
  app.get("/api/market/assets", requireAuth, (_req, res) => {
    maybeTickServerless();
    res.json({ assets: market.getAssets() });
  });
  app.get("/api/market/signals", requireAuth, (req, res) => {
    maybeTickServerless();
    const tf = req.query.timeframe || "1H";
    const validTf = ["1m", "5m", "15m", "1H", "1D"];
    const timeframe = validTf.includes(tf) ? tf : "1H";
    res.json({ timeframe, signals: market.getSignals(timeframe) });
  });
  app.get("/api/market/charts", requireAuth, (req, res) => {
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
    let loadedCapital = false;
    const user = req.auth.user;
    const capEx = user.exchanges.find((e) => e.provider === "Capital.com");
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
            loadedCapital = true;
          }
        } catch {
        }
      }
    }
    if (!loadedCapital && mapSymbolToBinance(symbol)) {
      const preferMode = req.query.mode === "Live" ? "Live" : "Paper";
      const tryModes = preferMode === "Live" ? ["Live", "Paper"] : ["Paper", "Live"];
      for (const mode of tryModes) {
        try {
          const liveCandles = await fetchBinanceKlines(symbol, timeframe, mode, 160);
          if (liveCandles.length > 0) {
            market.setExternalCandles(
              symbol,
              timeframe,
              liveCandles,
              mode === "Live" ? "Binance Live" : "Binance Testnet"
            );
            break;
          }
        } catch {
        }
      }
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
    const deviceId = typeof reqDevId === "string" && reqDevId.trim() ? reqDevId.trim().slice(0, 48) : `dev-${crypto4.randomUUID().slice(0, 8)}`;
    store.upsertDevice(owner.userId, {
      id: deviceId,
      name: deviceName?.slice(0, 60) || "Dispositivo Principal",
      platform: platform?.slice(0, 40) || "Web",
      lastActiveAt: Date.now(),
      online: true
    });
    const token = signSessionToken({ userId: owner.userId, deviceId });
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
    const deviceId = typeof reqDevId === "string" && reqDevId.trim() ? reqDevId.trim().slice(0, 48) : `dev-${crypto4.randomUUID().slice(0, 8)}`;
    store.upsertDevice(user.userId, {
      id: deviceId,
      name: deviceName?.slice(0, 60) || "Dispositivo Verificado",
      platform: platform?.slice(0, 40) || "Web",
      lastActiveAt: Date.now(),
      online: true
    });
    const token = signSessionToken({ userId: user.userId, deviceId });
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
    const { theme, riskProfile, autoSignalsEnabled } = req.body;
    if (theme === "dark" || theme === "light") {
      user.theme = theme;
    }
    if (riskProfile && ["Conservador", "Moderado", "Agresivo"].includes(riskProfile)) {
      user.riskProfile = riskProfile;
    }
    if (typeof autoSignalsEnabled === "boolean") {
      user.autoSignalsEnabled = autoSignalsEnabled;
    }
    store.save();
    const workspace = store.toPublicWorkspace(user);
    broadcastToUser(user.userId, "workspace:sync", workspace);
    res.json({ workspace });
  });
  app.post("/api/portfolio/funds", requireAuth, requireUnlocked, (req, res) => {
    const user = req.auth.user;
    const { action, amount, notes } = req.body;
    const parsedAmount = Number(amount);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0 || parsedAmount > 5e6) {
      res.status(400).json({ error: "Monto inv\xE1lido para movimiento de fondos." });
      return;
    }
    if (action === "WITHDRAW" && parsedAmount > user.cashBalance) {
      res.status(400).json({ error: "Saldo en efectivo insuficiente para retiro." });
      return;
    }
    if (action === "WITHDRAW") {
      user.cashBalance -= parsedAmount;
    } else {
      user.cashBalance += parsedAmount;
    }
    user.transactions.unshift({
      id: `TX-${Math.floor(1e3 + Math.random() * 9e3)}`,
      timestamp: Date.now(),
      symbol: "USD",
      type: action === "WITHDRAW" ? "RETIRO" : "DEP\xD3SITO",
      orderType: "TRANSFER",
      quantity: 1,
      price: parsedAmount,
      total: parsedAmount,
      fee: 0,
      exchange: "B\xF3veda Bancaria",
      notes: notes?.trim().slice(0, 140) || (action === "WITHDRAW" ? "Retiro verificado a cuenta destino" : "Dep\xF3sito verificado en b\xF3veda")
    });
    store.save();
    const workspace = store.toPublicWorkspace(user);
    broadcastToUser(user.userId, "workspace:sync", workspace);
    res.json({ workspace });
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
      exchange,
      exchangeId
    } = req.body;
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
    const execPrice = orderType === "LIMIT" && Number(limitPrice) > 0 ? Number(limitPrice) : asset.price;
    const gross = qty * execPrice;
    const fee = Number((gross * 8e-4).toFixed(2));
    const exchangeName = exchange?.trim().slice(0, 40) || asset.exchange;
    if (exchangeId && exchangeId !== "SIMULATOR") {
      const creds = store.getDecryptedExchangeCredentials(user.userId, exchangeId);
      if (!creds) {
        res.status(400).json({
          error: "No se pudieron descifrar las claves del exchange. Elimina y vuelve a conectar tu API en Seguridad y APIs."
        });
        return;
      }
      if (creds.connection.provider === "Binance") {
        if (!mapSymbolToBinance(asset.symbol)) {
          res.status(400).json({
            error: `El conector Binance Spot solo ejecuta pares cripto (BTC-USD, ETH-USD, SOL-USD, BNB-USD). Selecciona "Simulador Local" para operar ${asset.symbol}.`
          });
          return;
        }
        try {
          const binanceOrder = await placeBinanceSpotOrder({
            apiKey: creds.apiKey,
            apiSecret: creds.apiSecret,
            mode: creds.connection.mode,
            appSymbol: asset.symbol,
            side,
            orderType: orderType || "MARKET",
            quantity: qty,
            limitPrice: orderType === "LIMIT" ? Number(limitPrice) : void 0
          });
          const executedPrice = binanceOrder.avgPrice > 0 ? binanceOrder.avgPrice : execPrice;
          const executedTotal = binanceOrder.cummulativeQuoteQty > 0 ? binanceOrder.cummulativeQuoteQty : qty * executedPrice;
          const envLabel = creds.connection.mode === "Paper" ? "Binance Testnet" : "Binance Live";
          user.transactions.unshift({
            id: `BNB-${binanceOrder.orderId}`,
            timestamp: Date.now(),
            symbol: asset.symbol,
            type: side === "BUY" ? "COMPRA" : "VENTA",
            orderType: orderType || "MARKET",
            quantity: binanceOrder.executedQty > 0 ? binanceOrder.executedQty : Number(qty.toFixed(6)),
            price: Number(executedPrice.toFixed(asset.decimals)),
            total: Number(executedTotal.toFixed(2)),
            fee: Number((executedTotal * 1e-3).toFixed(2)),
            exchange: `${creds.connection.label} (${envLabel})`,
            notes: `Binance Order #${binanceOrder.orderId} \xB7 Estado: ${binanceOrder.status}`
          });
          user.notifications.unshift({
            id: `NOTIF-${crypto4.randomUUID().slice(0, 6)}`,
            title: `${envLabel}: ${side === "BUY" ? "Compra" : "Venta"} ${asset.symbol}`,
            message: `Orden #${binanceOrder.orderId} (${binanceOrder.status}) por ${qty} ${asset.symbol}.`,
            symbol: asset.symbol,
            severity: "success",
            createdAt: Date.now(),
            read: false
          });
          if (user.notifications.length > 40) user.notifications.pop();
          creds.connection.status = "Verificado";
          creds.connection.lastSyncAt = Date.now();
          store.save();
          const workspace2 = store.toPublicWorkspace(user);
          broadcastToUser(user.userId, "workspace:sync", workspace2);
          res.json({ workspace: workspace2, binanceOrder });
          return;
        } catch (err) {
          const message = err instanceof Error ? err.message : "Error ejecutando la orden en Binance.";
          res.status(400).json({ error: message });
          return;
        }
      }
      if (creds.connection.provider === "Capital.com") {
        if (!creds.identifier) {
          res.status(400).json({
            error: "Falta el correo de inicio de sesi\xF3n (identifier) de Capital.com. Revoca y vuelve a conectar el broker."
          });
          return;
        }
        try {
          const capitalOrder = await placeCapitalOrder(
            {
              apiKey: creds.apiKey,
              identifier: creds.identifier,
              apiPassword: creds.apiSecret,
              mode: creds.connection.mode
            },
            {
              appSymbol: asset.symbol,
              side,
              orderType: orderType || "MARKET",
              quantity: qty,
              limitPrice: orderType !== "MARKET" ? Number(limitPrice) : void 0,
              stopLoss: Number(stopLoss) > 0 ? Number(stopLoss) : void 0,
              takeProfit: Number(takeProfit) > 0 ? Number(takeProfit) : void 0
            }
          );
          const envLabel = creds.connection.mode === "Paper" ? "Capital.com Demo" : "Capital.com Live";
          user.transactions.unshift({
            id: `CAP-${capitalOrder.dealReference.slice(0, 8)}`,
            timestamp: Date.now(),
            symbol: asset.symbol,
            type: side === "BUY" ? "COMPRA" : "VENTA",
            orderType: orderType || "MARKET",
            quantity: capitalOrder.size,
            price: Number(execPrice.toFixed(asset.decimals)),
            total: Number((capitalOrder.size * execPrice).toFixed(2)),
            fee: 0,
            exchange: `${creds.connection.label} (${envLabel})`,
            notes: `Capital.com Ref: ${capitalOrder.dealReference} \xB7 Epic: ${capitalOrder.epic}`
          });
          user.notifications.unshift({
            id: `NOTIF-${crypto4.randomUUID().slice(0, 6)}`,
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
          const workspace2 = store.toPublicWorkspace(user);
          broadcastToUser(user.userId, "workspace:sync", workspace2);
          res.json({ workspace: workspace2, capitalOrder });
          return;
        } catch (err) {
          const message = err instanceof Error ? err.message : "Error ejecutando la operaci\xF3n en Capital.com.";
          res.status(400).json({ error: message });
          return;
        }
      }
    }
    if (side === "BUY") {
      const totalCost = gross + fee;
      if (totalCost > user.cashBalance) {
        res.status(400).json({
          error: `Efectivo insuficiente. Requieres $${totalCost.toFixed(2)} USD y dispones de $${user.cashBalance.toFixed(2)} USD.`
        });
        return;
      }
      user.cashBalance -= totalCost;
      const existing = user.positions.find((p) => p.symbol === asset.symbol);
      if (existing) {
        const newQty = existing.quantity + qty;
        existing.avgEntryPrice = Number(
          ((existing.avgEntryPrice * existing.quantity + gross) / newQty).toFixed(asset.decimals)
        );
        existing.quantity = Number(newQty.toFixed(6));
        if (Number(stopLoss) > 0) existing.stopLoss = Number(stopLoss);
        if (Number(takeProfit) > 0) existing.takeProfit = Number(takeProfit);
        existing.updatedAt = Date.now();
      } else {
        user.positions.unshift({
          symbol: asset.symbol,
          name: asset.name,
          category: asset.category,
          quantity: Number(qty.toFixed(6)),
          avgEntryPrice: execPrice,
          stopLoss: Number(stopLoss) > 0 ? Number(stopLoss) : void 0,
          takeProfit: Number(takeProfit) > 0 ? Number(takeProfit) : void 0,
          exchangeSource: exchangeName,
          updatedAt: Date.now()
        });
      }
      user.transactions.unshift({
        id: `TX-${Math.floor(1e3 + Math.random() * 9e3)}`,
        timestamp: Date.now(),
        symbol: asset.symbol,
        type: "COMPRA",
        orderType: orderType || "MARKET",
        quantity: Number(qty.toFixed(6)),
        price: execPrice,
        total: Number(gross.toFixed(2)),
        fee,
        exchange: exchangeName,
        notes: `Orden ${orderType || "MARKET"} ejecutada`
      });
    } else {
      const existingIdx = user.positions.findIndex((p) => p.symbol === asset.symbol);
      if (existingIdx < 0) {
        res.status(400).json({ error: `No tienes posici\xF3n abierta en ${asset.symbol} para vender.` });
        return;
      }
      const pos = user.positions[existingIdx];
      if (qty > pos.quantity + 1e-8) {
        res.status(400).json({
          error: `Cantidad supera tu tenencia actual (${pos.quantity} ${asset.symbol}).`
        });
        return;
      }
      const netProceeds = gross - fee;
      const realizedPnl = Number(((execPrice - pos.avgEntryPrice) * qty - fee).toFixed(2));
      user.cashBalance += netProceeds;
      const remaining = Number((pos.quantity - qty).toFixed(6));
      if (remaining <= 1e-6) {
        user.positions.splice(existingIdx, 1);
      } else {
        pos.quantity = remaining;
        pos.updatedAt = Date.now();
      }
      user.transactions.unshift({
        id: `TX-${Math.floor(1e3 + Math.random() * 9e3)}`,
        timestamp: Date.now(),
        symbol: asset.symbol,
        type: "VENTA",
        orderType: orderType || "MARKET",
        quantity: Number(qty.toFixed(6)),
        price: execPrice,
        total: Number(gross.toFixed(2)),
        fee,
        pnl: realizedPnl,
        exchange: exchangeName,
        notes: `Venta ${orderType || "MARKET"} ejecutada`
      });
    }
    user.notifications.unshift({
      id: `NOTIF-${crypto4.randomUUID().slice(0, 6)}`,
      title: `Orden ejecutada: ${side === "BUY" ? "Compra" : "Venta"} ${asset.symbol}`,
      message: `${qty} ${asset.symbol} a $${execPrice.toFixed(asset.decimals)} v\xEDa ${exchangeName}.`,
      symbol: asset.symbol,
      severity: "success",
      createdAt: Date.now(),
      read: false
    });
    if (user.notifications.length > 40) user.notifications.pop();
    store.save();
    const workspace = store.toPublicWorkspace(user);
    broadcastToUser(user.userId, "workspace:sync", workspace);
    res.json({ workspace });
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
      id: `ALT-${crypto4.randomUUID().slice(0, 6).toUpperCase()}`,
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
        id: `NOTIF-${crypto4.randomUUID().slice(0, 6)}`,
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
      id: `PUSH-TEST-${crypto4.randomUUID().slice(0, 6)}`,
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
    const validProviders = [
      "Capital.com",
      "Binance",
      "Interactive Brokers",
      "Alpaca",
      "Coinbase Pro",
      "Kraken"
    ];
    if (!provider || !validProviders.includes(provider)) {
      res.status(400).json({ error: "Proveedor de exchange o broker inv\xE1lido." });
      return;
    }
    if (!apiKey || apiKey.trim().length < 6 || !apiSecret || apiSecret.trim().length < 6) {
      res.status(400).json({ error: "API Key y Contrase\xF1a/Secret deben tener al menos 6 caracteres." });
      return;
    }
    const cleanMode = mode === "Live" ? "Live" : "Paper";
    const cleanKey = apiKey.trim();
    const cleanSecret = apiSecret.trim();
    const cleanIdentifier = identifier?.trim() || "";
    if (provider === "Capital.com" && !cleanIdentifier) {
      res.status(400).json({
        error: "Para conectar Capital.com ingresa tambi\xE9n tu correo de acceso (Identifier)."
      });
      return;
    }
    let status = "Conectado";
    let message = `API de ${provider} cifrada con AES-256-GCM y vinculada.`;
    if (provider === "Capital.com") {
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
    } else if (provider === "Binance") {
      try {
        const balances = await fetchBinanceAccountBalances(cleanKey, cleanSecret, cleanMode);
        status = "Verificado";
        const usdt = balances.find((b) => b.asset === "USDT");
        const envName = cleanMode === "Paper" ? "Binance Spot Testnet (Demo)" : "Binance Spot Live (Real)";
        message = `${envName} verificado correctamente. Saldo USDT disponible: ${(usdt?.free ?? 0).toFixed(2)}.`;
      } catch (err) {
        const msg = err instanceof Error ? err.message : "No se pudo autenticar contra Binance. Verifica tu API Key, API Secret y entorno (Paper/Live).";
        res.status(400).json({ error: msg });
        return;
      }
    } else {
      status = "Verificado";
    }
    user.exchanges.unshift({
      id: `EX-${crypto4.randomUUID().slice(0, 6).toUpperCase()}`,
      provider,
      label: label?.trim().slice(0, 40) || `${provider} ${cleanMode === "Paper" ? "Demo" : "Real"}`,
      mode: cleanMode,
      maskedKey: maskApiKey(cleanKey),
      encryptedApiKey: encryptSecret(cleanKey),
      encryptedApiSecret: encryptSecret(cleanSecret),
      ...cleanIdentifier ? { encryptedIdentifier: encryptSecret(cleanIdentifier) } : {},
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
    const ex = user.exchanges.find((e) => e.id === req.params.id);
    if (!ex) {
      res.status(404).json({ error: "Conector no encontrado." });
      return;
    }
    if (ex.provider === "Capital.com") {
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
        const workspace2 = store.toPublicWorkspace(user);
        broadcastToUser(user.userId, "workspace:sync", workspace2);
        const acc = snap.accounts.find((a) => a.preferred) || snap.accounts[0];
        res.json({
          workspace: workspace2,
          message: acc ? `Conexi\xF3n verificada con Capital.com ${ex.mode === "Paper" ? "Demo" : "Live"}. Disponible: ${acc.available.toFixed(2)} ${acc.currency}.` : `Conexi\xF3n verificada con Capital.com ${ex.mode === "Paper" ? "Demo" : "Live"}.`
        });
        return;
      } catch (err) {
        ex.status = "Error";
        store.save();
        const workspace2 = store.toPublicWorkspace(user);
        broadcastToUser(user.userId, "workspace:sync", workspace2);
        res.status(400).json({
          error: err instanceof Error ? err.message : "Fallo al verificar credenciales con Capital.com."
        });
        return;
      }
    }
    if (ex.provider === "Binance") {
      const creds = store.getDecryptedExchangeCredentials(user.userId, ex.id);
      if (!creds) {
        ex.status = "Error";
        store.save();
        res.status(400).json({
          error: "No se pudieron descifrar las claves tras reiniciar el servidor. Revoca este conector y vuelve a ingresar tus claves."
        });
        return;
      }
      try {
        const balances = await fetchBinanceAccountBalances(creds.apiKey, creds.apiSecret, ex.mode);
        ex.status = "Verificado";
        ex.lastSyncAt = Date.now();
        store.save();
        const workspace2 = store.toPublicWorkspace(user);
        broadcastToUser(user.userId, "workspace:sync", workspace2);
        const usdt = balances.find((b) => b.asset === "USDT");
        res.json({
          workspace: workspace2,
          balances,
          message: `Conexi\xF3n real verificada con Binance ${ex.mode === "Paper" ? "Testnet" : "Live"}. USDT libre: ${(usdt?.free ?? 0).toFixed(2)}.`
        });
        return;
      } catch (err) {
        ex.status = "Error";
        store.save();
        const workspace2 = store.toPublicWorkspace(user);
        broadcastToUser(user.userId, "workspace:sync", workspace2);
        res.status(400).json({
          error: err instanceof Error ? err.message : "Fallo al verificar credenciales con Binance."
        });
        return;
      }
    }
    ex.status = "Verificado";
    ex.lastSyncAt = Date.now();
    store.save();
    const workspace = store.toPublicWorkspace(user);
    broadcastToUser(user.userId, "workspace:sync", workspace);
    res.json({ workspace, message: `Conexi\xF3n cifrada verificada con ${ex.provider}.` });
  });
  app.get("/api/binance/account", requireAuth, async (req, res) => {
    const user = req.auth.user;
    const requestedId = typeof req.query.exchangeId === "string" ? req.query.exchangeId : void 0;
    const target = requestedId ? user.exchanges.find((e) => e.id === requestedId && e.provider === "Binance") : user.exchanges.find((e) => e.provider === "Binance");
    if (!target) {
      res.status(404).json({ error: "No tienes una cuenta de Binance conectada." });
      return;
    }
    const creds = store.getDecryptedExchangeCredentials(user.userId, target.id);
    if (!creds) {
      res.status(400).json({
        error: "Las claves de Binance no pudieron descifrarse en esta sesi\xF3n. Vuelve a conectar tu API Key y Secret."
      });
      return;
    }
    try {
      const [balances, openOrders] = await Promise.all([
        fetchBinanceAccountBalances(creds.apiKey, creds.apiSecret, target.mode),
        fetchBinanceOpenOrders(creds.apiKey, creds.apiSecret, target.mode)
      ]);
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
        balances,
        openOrders
      });
    } catch (err) {
      target.status = "Error";
      store.save();
      res.status(400).json({
        error: err instanceof Error ? err.message : "Error consultando cuenta en Binance."
      });
    }
  });
  app.delete(
    "/api/binance/order/:symbol/:orderId",
    requireAuth,
    requireUnlocked,
    async (req, res) => {
      const user = req.auth.user;
      const exchangeId = typeof req.query.exchangeId === "string" ? req.query.exchangeId : void 0;
      const target = exchangeId ? user.exchanges.find((e) => e.id === exchangeId && e.provider === "Binance") : user.exchanges.find((e) => e.provider === "Binance");
      if (!target) {
        res.status(404).json({ error: "Conector de Binance no encontrado." });
        return;
      }
      const creds = store.getDecryptedExchangeCredentials(user.userId, target.id);
      if (!creds) {
        res.status(400).json({ error: "Credenciales de Binance no disponibles." });
        return;
      }
      const binanceSymbol = req.params.symbol.toUpperCase();
      const orderId = Number(req.params.orderId);
      if (!binanceSymbol || !Number.isFinite(orderId)) {
        res.status(400).json({ error: "Par\xE1metros de orden inv\xE1lidos." });
        return;
      }
      try {
        await cancelBinanceSpotOrder(
          creds.apiKey,
          creds.apiSecret,
          target.mode,
          binanceSymbol,
          orderId
        );
        res.json({ ok: true, message: `Orden #${orderId} cancelada en Binance.` });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : "No se pudo cancelar la orden en Binance."
        });
      }
    }
  );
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
      const credsPayload = {
        apiKey: creds.apiKey,
        identifier: creds.identifier,
        apiPassword: creds.apiSecret,
        mode: target.mode
      };
      const snap = await fetchCapitalAccountSnapshot(credsPayload);
      void syncCapitalQuotesSafe(credsPayload);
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
        ...snap
      });
    } catch (err) {
      target.status = "Error";
      store.save();
      res.status(400).json({
        error: err instanceof Error ? err.message : "Error consultando cuenta en Capital.com."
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
      id: `NOTIF-${crypto4.randomUUID().slice(0, 6)}`,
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
    const challenge = crypto4.randomBytes(32).toString("base64url");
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
      publicKeyHint: crypto4.createHash("sha256").update(credentialId).digest("hex").slice(0, 16)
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
  app.post("/api/ai/recommend", requireAuth, async (req, res) => {
    const user = req.auth.user;
    const { symbol, timeframe, marketScope } = req.body;
    const targetSymbol = symbol || "NVDA";
    const tf = timeframe && ["1m", "5m", "15m", "1H", "1D"].includes(timeframe) ? timeframe : "1H";
    const asset = market.getAsset(targetSymbol);
    if (!asset) {
      res.status(404).json({ error: "Activo no encontrado." });
      return;
    }
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: "Clave GEMINI_API_KEY no configurada en el servidor. Config\xFArala en las variables de entorno del proyecto (Vercel o Settings > Secrets) para activar las recomendaciones con IA."
      });
      return;
    }
    const candles = market.getCandles(targetSymbol, tf, 90);
    const snap = computeTechnicalSnapshot(candles);
    const position = user.positions.find((p) => p.symbol === targetSymbol);
    const allSignals = market.getSignals(tf);
    const scopeText = typeof marketScope === "string" && marketScope.trim() ? marketScope.trim().slice(0, 80) : asset.exchange;
    const scopeSignals = allSignals.filter((s) => scopeText === "Todas las bolsas" || s.exchange === asset.exchange || s.category === asset.category).slice(0, 6).map((s) => `${s.symbol} (${s.exchange}): $${s.price.toFixed(s.decimals)} [${s.action} ${s.confidence}%, var ${s.changePct.toFixed(2)}%]`).join(" | ");
    const prompt = `Eres un estratega cuantitativo institucional de bolsa y mercados financieros. Analiza los siguientes datos reales en tiempo real de la bolsa elegida por el usuario y responde EXCLUSIVAMENTE en espa\xF1ol con un plan claro para operar en un broker:

Bolsa / Mercado elegido: ${scopeText}
Resumen de instrumentos en esa bolsa: ${scopeSignals || asset.symbol}
Activo principal analizado: ${asset.symbol} (${asset.name}) | Bolsa: ${asset.exchange} | Categor\xEDa: ${asset.category}
Precio actual: ${asset.price} ${asset.currency} | Variaci\xF3n 24h: ${asset.changePct}%
Temporalidad analizada: ${tf}
Indicadores t\xE9cnicos calculados:
- EMA 20: ${snap.ema20?.toFixed(asset.decimals) ?? "N/D"}
- EMA 50: ${snap.ema50?.toFixed(asset.decimals) ?? "N/D"}
- RSI (14): ${snap.rsi14?.toFixed(2) ?? "N/D"}
- MACD Histograma: ${snap.macdHistogram?.toFixed(4) ?? "N/D"}
- Bandas Bollinger: Superior ${snap.bollingerUpper?.toFixed(asset.decimals) ?? "N/D"}, Inferior ${snap.bollingerLower?.toFixed(asset.decimals) ?? "N/D"}
- Soporte reciente: ${snap.support.toFixed(asset.decimals)} | Resistencia reciente: ${snap.resistance.toFixed(asset.decimals)}
- ATR(14): ${snap.atr14?.toFixed(asset.decimals) ?? "N/D"}

Perfil de riesgo del inversor: ${user.riskProfile}
Efectivo disponible: $${user.cashBalance.toFixed(2)} USD
Posici\xF3n abierta actual en ${asset.symbol}: ${position ? `${position.quantity} unidades a promedio $${position.avgEntryPrice}` : "Ninguna"}

Genera una recomendaci\xF3n accionable analizando el contexto de la bolsa ${scopeText} y de ${asset.symbol}, indicando acci\xF3n (COMPRAR, VENDER o ESPERAR), nivel de confianza (0-100), precio de entrada, stop-loss, take-profit, ratio riesgo/beneficio, porcentaje sugerido de capital y 3 a 4 pasos concretos de c\xF3mo ejecutar la orden en un broker (tipo de orden, colocaci\xF3n de stop-loss y gesti\xF3n de riesgo).`;
    try {
      const response = await ai.models.generateContent({
        model: "gemini-4-hydrogen",
        contents: prompt,
        config: {
          systemInstruction: "Responde \xFAnicamente JSON v\xE1lido en espa\xF1ol profesional financiero. No prometas retornos garantizados.",
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              action: { type: Type.STRING, description: "COMPRAR, VENDER o ESPERAR" },
              confidence: { type: Type.NUMBER, description: "Porcentaje de confianza entre 0 y 100" },
              entryPrice: { type: Type.NUMBER },
              stopLoss: { type: Type.NUMBER },
              takeProfit: { type: Type.NUMBER },
              riskReward: { type: Type.STRING, description: "Ej. 1:2.3" },
              suggestedAllocationPct: { type: Type.NUMBER },
              thesis: { type: Type.STRING },
              brokerSteps: {
                type: Type.ARRAY,
                items: { type: Type.STRING }
              },
              riskWarning: { type: Type.STRING }
            },
            required: [
              "action",
              "confidence",
              "entryPrice",
              "stopLoss",
              "takeProfit",
              "riskReward",
              "suggestedAllocationPct",
              "thesis",
              "brokerSteps",
              "riskWarning"
            ]
          }
        }
      });
      const parsed = JSON.parse((response.text ?? "{}").trim());
      const recommendation = {
        symbol: asset.symbol,
        action: parsed.action === "COMPRAR" || parsed.action === "VENDER" ? parsed.action : "ESPERAR",
        confidence: Math.min(99, Math.max(10, Number(parsed.confidence) || 65)),
        entryPrice: Number(parsed.entryPrice) || snap.suggestedEntry,
        stopLoss: Number(parsed.stopLoss) || snap.suggestedStopLoss,
        takeProfit: Number(parsed.takeProfit) || snap.suggestedTakeProfit,
        riskReward: parsed.riskReward || "1:2.2",
        suggestedAllocationPct: Math.min(35, Math.max(1, Number(parsed.suggestedAllocationPct) || 5)),
        thesis: parsed.thesis || snap.reasons.join(" "),
        brokerSteps: Array.isArray(parsed.brokerSteps) && parsed.brokerSteps.length > 0 ? parsed.brokerSteps : [
          "Selecciona orden L\xEDmite en tu broker para evitar deslizamiento.",
          "Configura el Stop-Loss inmediatamente al enviar la orden."
        ],
        riskWarning: parsed.riskWarning || "El trading burs\xE1til conlleva riesgo de p\xE9rdida. Valida tu tama\xF1o de posici\xF3n antes de operar.",
        generatedAt: Date.now()
      };
      res.json({ recommendation });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Error al consultar el servicio de IA.";
      const status = msg.includes("403") || msg.includes("PERMISSION_DENIED") ? 403 : msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED") ? 429 : 502;
      res.status(status).json({
        error: `Error del asesor IA: ${msg}`
      });
    }
  });
  return {
    app,
    market,
    store,
    syncCapitalQuotesSafe,
    dispatchNativePushToUser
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
