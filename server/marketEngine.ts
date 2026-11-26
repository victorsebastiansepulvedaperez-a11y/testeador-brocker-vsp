import type { Asset, AssetSignal, Candle, NewsItem, Timeframe } from '../src/lib/types';
import { computeTechnicalSnapshot } from '../src/lib/indicators';

interface AssetSeed {
  symbol: string;
  name: string;
  category: Asset['category'];
  exchange: string;
  basePrice: number;
  volatility: number;
  decimals: number;
  currency: string;
  drift: number;
}

const ASSET_SEEDS: AssetSeed[] = [
  {
    symbol: 'NVDA',
    name: 'NVIDIA Corp.',
    category: 'Acciones',
    exchange: 'NASDAQ',
    basePrice: 146.8,
    volatility: 0.0085,
    decimals: 2,
    currency: 'USD',
    drift: 0.0005,
  },
  {
    symbol: 'AAPL',
    name: 'Apple Inc.',
    category: 'Acciones',
    exchange: 'NASDAQ',
    basePrice: 234.45,
    volatility: 0.0052,
    decimals: 2,
    currency: 'USD',
    drift: 0.0003,
  },
  {
    symbol: 'MSFT',
    name: 'Microsoft Corp.',
    category: 'Acciones',
    exchange: 'NASDAQ',
    basePrice: 429.2,
    volatility: 0.0048,
    decimals: 2,
    currency: 'USD',
    drift: 0.0003,
  },
  {
    symbol: 'SPY',
    name: 'SPDR S&P 500 ETF',
    category: 'ETF',
    exchange: 'NYSE Arca',
    basePrice: 598.4,
    volatility: 0.0032,
    decimals: 2,
    currency: 'USD',
    drift: 0.00025,
  },
  {
    symbol: 'BTC-USD',
    name: 'Bitcoin / USD',
    category: 'Cripto',
    exchange: 'Binance Spot',
    basePrice: 94620.0,
    volatility: 0.0115,
    decimals: 2,
    currency: 'USD',
    drift: 0.0006,
  },
  {
    symbol: 'ETH-USD',
    name: 'Ethereum / USD',
    category: 'Cripto',
    exchange: 'Binance Spot',
    basePrice: 3425.5,
    volatility: 0.013,
    decimals: 2,
    currency: 'USD',
    drift: 0.00045,
  },
  {
    symbol: 'SOL-USD',
    name: 'Solana / USD',
    category: 'Cripto',
    exchange: 'Binance Spot',
    basePrice: 195.4,
    volatility: 0.016,
    decimals: 2,
    currency: 'USD',
    drift: 0.0005,
  },
  {
    symbol: 'BNB-USD',
    name: 'BNB / USD',
    category: 'Cripto',
    exchange: 'Binance Spot',
    basePrice: 645.2,
    volatility: 0.012,
    decimals: 2,
    currency: 'USD',
    drift: 0.0004,
  },
  {
    symbol: 'EUR/USD',
    name: 'Euro / Dólar EEUU',
    category: 'Divisas',
    exchange: 'FX Interbank',
    basePrice: 1.0842,
    volatility: 0.0018,
    decimals: 4,
    currency: 'USD',
    drift: 0.00005,
  },
  {
    symbol: 'XAU/USD',
    name: 'Oro Spot (Onza)',
    category: 'Materias Primas',
    exchange: 'COMEX / Spot',
    basePrice: 2684.3,
    volatility: 0.0042,
    decimals: 2,
    currency: 'USD',
    drift: 0.0003,
  },
];

const TIMEFRAME_MS: Record<Timeframe, number> = {
  '1m': 60_000,
  '5m': 5 * 60_000,
  '15m': 15 * 60_000,
  '1H': 60 * 60_000,
  '1D': 24 * 60 * 60_000,
};

function seededRandom(seed: number): () => number {
  let state = seed % 2147483647;
  if (state <= 0) state += 2147483646;
  return () => {
    state = (state * 16807) % 2147483647;
    return (state - 1) / 2147483646;
  };
}

export class MarketEngine {
  private assets = new Map<string, Asset>();
  private candles = new Map<string, Map<Timeframe, Candle[]>>();
  private newsFeed: NewsItem[] = [];
  private lastExternalSync = 0;

  constructor() {
    this.initializeMarket();
  }

  private initializeMarket() {
    const now = Date.now();
    ASSET_SEEDS.forEach((seed, idx) => {
      const rand = seededRandom(1000 + idx * 77);
      const tfMap = new Map<Timeframe, Candle[]>();

      (['1m', '5m', '15m', '1H', '1D'] as Timeframe[]).forEach((tf, tfIdx) => {
        const stepMs = TIMEFRAME_MS[tf];
        const count = 180;
        const list: Candle[] = [];
        const tfVolScale = tf === '1m' ? 0.35 : tf === '5m' ? 0.55 : tf === '15m' ? 0.75 : tf === '1H' ? 1 : 1.8;
        let price = seed.basePrice * (0.94 + rand() * 0.06);

        for (let i = count; i >= 1; i--) {
          const time = Math.floor((now - i * stepMs) / stepMs) * stepMs;
          const wave = Math.sin((count - i + tfIdx * 3) / 7) * seed.volatility * 0.65;
          const noise = (rand() - 0.48) * seed.volatility * tfVolScale * 2;
          const open = price;
          const close = Math.max(
            seed.basePrice * 0.5,
            Number((open * (1 + seed.drift + wave + noise)).toFixed(seed.decimals)),
          );
          const wickUp = Math.abs((rand() * 0.8 + 0.15) * seed.volatility * tfVolScale * open);
          const wickDown = Math.abs((rand() * 0.8 + 0.15) * seed.volatility * tfVolScale * open);
          const high = Number((Math.max(open, close) + wickUp).toFixed(seed.decimals));
          const low = Number(Math.max(0.0001, Math.min(open, close) - wickDown).toFixed(seed.decimals));
          const volume = Math.round((15000 + rand() * 85000) * (seed.category === 'Cripto' ? 0.4 : 12));

          list.push({ time, open, high, low, close, volume });
          price = close;
        }
        tfMap.set(tf, list);
      });

      const hourly = tfMap.get('1H')!;
      const last = hourly[hourly.length - 1];
      const open24h = hourly[Math.max(0, hourly.length - 24)].open;
      const slice24 = hourly.slice(-24);
      const high24h = Math.max(...slice24.map((c) => c.high));
      const low24h = Math.min(...slice24.map((c) => c.low));
      const volume24h = slice24.reduce((acc, c) => acc + c.volume, 0);
      const changePct = Number((((last.close - open24h) / open24h) * 100).toFixed(2));

      this.candles.set(seed.symbol, tfMap);
      this.assets.set(seed.symbol, {
        symbol: seed.symbol,
        name: seed.name,
        category: seed.category,
        exchange: seed.exchange,
        dataSource: 'Simulador',
        price: last.close,
        open24h,
        high24h,
        low24h,
        volume24h,
        changePct,
        decimals: seed.decimals,
        currency: seed.currency,
      });
    });

    this.newsFeed = this.buildBaselineNews(now);
    void this.syncLivePublicFeeds();
  }

  private buildBaselineNews(now: number): NewsItem[] {
    return [
      {
        id: 'news-1',
        title: 'Demanda institucional de infraestructura de cómputo impulsa volumen récord en semiconductores',
        summary:
          'Los flujos de órdenes en NVDA y MSFT muestran acumulación neta por encima de la media móvil exponencial de 20 sesiones tras nuevos contratos de centros de datos.',
        source: 'Reuters Mercados',
        publishedAt: now - 18 * 60_000,
        category: 'Acciones',
        symbols: ['NVDA', 'MSFT', 'SPY'],
        sentiment: 'Positivo',
        impact: 'Alto',
      },
      {
        id: 'news-2',
        title: 'Bitcoin consolida liquidez sobre soporte clave mientras crecen entradas netas en ETF spot',
        summary:
          'El libro de órdenes en Binance Spot refleja compresión de volatilidad intradía en BTC-USD y ETH-USD ante la expectativa de datos macroeconómicos.',
        source: 'Bloomberg Línea',
        publishedAt: now - 47 * 60_000,
        category: 'Cripto',
        symbols: ['BTC-USD', 'ETH-USD'],
        sentiment: 'Positivo',
        impact: 'Alto',
      },
      {
        id: 'news-3',
        title: 'Minutas monetarias moderan rendimientos de bonos del Tesoro y fortalecen al Oro Spot',
        summary:
          'La estabilidad en las tasas reales impulsa cobertura en XAU/USD y reduce la presión bajista de corto plazo en el cruce EUR/USD.',
        source: 'Financial Times',
        publishedAt: now - 2 * 3600_000,
        category: 'Macro',
        symbols: ['XAU/USD', 'EUR/USD', 'SPY'],
        sentiment: 'Neutral',
        impact: 'Alto',
      },
      {
        id: 'news-4',
        title: 'Apple acelera adopción de servicios recurrentes y amplía margen operativo trimestral',
        summary:
          'Analistas destacan la resiliencia de ingresos por servicios de AAPL frente a ciclos de hardware, manteniendo flujo de caja libre sólido.',
        source: 'WSJ Markets',
        publishedAt: now - 4 * 3600_000,
        category: 'Acciones',
        symbols: ['AAPL', 'SPY'],
        sentiment: 'Positivo',
        impact: 'Medio',
      },
      {
        id: 'news-5',
        title: 'Actualización de escalabilidad en red Ethereum reduce comisiones promedio de liquidación',
        summary:
          'Mayor actividad en contratos inteligentes eleva el volumen transaccional de ETH-USD con menor congestión en capa base.',
        source: 'CoinDesk',
        publishedAt: now - 6 * 3600_000,
        category: 'Cripto',
        symbols: ['ETH-USD'],
        sentiment: 'Positivo',
        impact: 'Medio',
      },
      {
        id: 'news-6',
        title: 'Volatilidad cambiaria en Europa ante publicación de PMI manufacturero mixto',
        summary:
          'El par EUR/USD opera dentro de un rango estrecho mientras operadores ajustan coberturas previas al cierre semanal.',
        source: 'EFE Economía',
        publishedAt: now - 9 * 3600_000,
        category: 'Macro',
        symbols: ['EUR/USD'],
        sentiment: 'Negativo',
        impact: 'Medio',
      },
    ];
  }

  public async syncLivePublicFeeds(preferMode: 'Paper' | 'Live' = 'Paper'): Promise<void> {
    if (Date.now() - this.lastExternalSync < 12_000) return;
    this.lastExternalSync = Date.now();

    const endpoints: Array<{ url: string; source: Asset['dataSource'] }> =
      preferMode === 'Live'
        ? [
            {
              url: 'https://api.binance.com/api/v3/ticker/24hr?symbols=["BTCUSDT","ETHUSDT","SOLUSDT","BNBUSDT"]',
              source: 'Binance Live',
            },
            {
              url: 'https://testnet.binance.vision/api/v3/ticker/24hr?symbols=["BTCUSDT","ETHUSDT","SOLUSDT","BNBUSDT"]',
              source: 'Binance Testnet',
            },
          ]
        : [
            {
              url: 'https://testnet.binance.vision/api/v3/ticker/24hr?symbols=["BTCUSDT","ETHUSDT","SOLUSDT","BNBUSDT"]',
              source: 'Binance Testnet',
            },
            {
              url: 'https://api.binance.com/api/v3/ticker/24hr?symbols=["BTCUSDT","ETHUSDT","SOLUSDT","BNBUSDT"]',
              source: 'Binance Live',
            },
          ];

    const reverseMap: Record<string, string> = {
      BTCUSDT: 'BTC-USD',
      ETHUSDT: 'ETH-USD',
      SOLUSDT: 'SOL-USD',
      BNBUSDT: 'BNB-USD',
    };

    for (const ep of endpoints) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 3500);
        const res = await fetch(ep.url, { signal: controller.signal });
        clearTimeout(timer);
        if (!res.ok) continue;

        const items = (await res.json()) as Array<{
          symbol: string;
          lastPrice: string;
          openPrice?: string;
          priceChangePercent: string;
          highPrice: string;
          lowPrice: string;
          volume?: string;
        }>;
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
        // Try next endpoint or seamlessly fall back to internal feed
      }
    }
  }

  public setExternalCandles(
    symbol: string,
    timeframe: Timeframe,
    candles: Candle[],
    dataSource: Asset['dataSource'],
  ): void {
    if (candles.length === 0) return;
    let tfMap = this.candles.get(symbol);
    if (!tfMap) {
      tfMap = new Map();
      this.candles.set(symbol, tfMap);
    }
    const asset = this.assets.get(symbol);
    const decimals = asset?.decimals ?? 2;
    const last = candles[candles.length - 1];

    // If another timeframe still holds synthetic/far-off levels (>8% apart), rescale it to match live anchor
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
        asset.changePct = Number((((last.close - openRef) / openRef) * 100).toFixed(2));
      }
    }
  }

  public applyExternalMarketQuotes(
    quotes: Array<{ symbol: string; price: number; high?: number; low?: number; changePct?: number }>,
    dataSource: Asset['dataSource'],
  ): boolean {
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
      if (typeof q.changePct === 'number' && Number.isFinite(q.changePct)) {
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

  public tick(): Asset[] {
    const now = Date.now();
    const updated: Asset[] = [];

    for (const seed of ASSET_SEEDS) {
      const asset = this.assets.get(seed.symbol);
      const tfMap = this.candles.get(seed.symbol);
      if (!asset || !tfMap) continue;

      // Keep real Binance feeds untouched by synthetic random shocks
      if (asset.dataSource !== 'Simulador') {
        updated.push({ ...asset });
        continue;
      }

      const randomShock = (Math.random() - 0.495) * seed.volatility * 0.35;
      const nextPrice = Number(
        Math.max(0.0001, asset.price * (1 + randomShock)).toFixed(seed.decimals),
      );
      asset.price = nextPrice;
      asset.high24h = Math.max(asset.high24h, nextPrice);
      asset.low24h = Math.min(asset.low24h, nextPrice);
      asset.changePct = Number((((nextPrice - asset.open24h) / asset.open24h) * 100).toFixed(2));
      asset.volume24h += Math.round(Math.random() * 250);

      (['1m', '5m', '15m', '1H', '1D'] as Timeframe[]).forEach((tf) => {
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
            volume: Math.round(1200 + Math.random() * 4000),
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

  public getAssets(): Asset[] {
    return Array.from(this.assets.values()).map((a) => ({ ...a }));
  }

  public getAsset(symbol: string): Asset | undefined {
    const found = this.assets.get(symbol);
    return found ? { ...found } : undefined;
  }

  public getCandles(symbol: string, timeframe: Timeframe = '1H', limit = 160): Candle[] {
    const tfMap = this.candles.get(symbol);
    const list = tfMap?.get(timeframe) ?? [];
    return list.slice(-limit).map((c) => ({ ...c }));
  }

  public getNews(symbolFilter?: string): NewsItem[] {
    if (!symbolFilter || symbolFilter === 'ALL') {
      return this.newsFeed;
    }
    return this.newsFeed.filter(
      (n) => n.symbols.includes(symbolFilter) || n.category === symbolFilter,
    );
  }

  public getSignals(timeframe: Timeframe = '1H'): AssetSignal[] {
    const now = Date.now();
    const signals: AssetSignal[] = [];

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
        updatedAt: now,
      });
    }

    const actionRank: Record<AssetSignal['action'], number> = {
      COMPRAR: 2,
      VENDER: 1,
      MANTENER: 0,
    };

    return signals.sort((a, b) => {
      const rankDiff = actionRank[b.action] - actionRank[a.action];
      if (rankDiff !== 0) return rankDiff;
      return b.confidence - a.confidence;
    });
  }
}
