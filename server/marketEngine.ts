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
    exchange: 'Capital.com',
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
    exchange: 'Capital.com',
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
    exchange: 'Capital.com',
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
    exchange: 'Capital.com',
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
    symbol: 'GBP/USD',
    name: 'Libra / Dólar EEUU',
    category: 'Divisas',
    exchange: 'FX Interbank',
    basePrice: 1.2684,
    volatility: 0.0021,
    decimals: 4,
    currency: 'USD',
    drift: 0.00004,
  },
  {
    symbol: 'USD/JPY',
    name: 'Dólar EEUU / Yen',
    category: 'Divisas',
    exchange: 'FX Interbank',
    basePrice: 150.42,
    volatility: 0.0022,
    decimals: 3,
    currency: 'JPY',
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
          'Los contratos de BTC-USD y ETH-USD en Capital.com reflejan compresión de volatilidad intradía ante la expectativa de datos macroeconómicos.',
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

  private lastPublicFallbackAt = 0;
  private lastPublicCandlesAt = 0;
  private inFlightPublicFallback: Promise<boolean> | null = null;

  private parseYahooCandlesFromResponse(
    data: {
      chart?: {
        result?: Array<{
          timestamp?: number[];
          indicators?: {
            quote?: Array<{
              open?: (number | null)[];
              high?: (number | null)[];
              low?: (number | null)[];
              close?: (number | null)[];
              volume?: (number | null)[];
            }>;
          };
        }>;
      };
    } | null,
    decimals: number,
  ): Candle[] {
    const res = data?.chart?.result?.[0];
    const ts = res?.timestamp;
    const q = res?.indicators?.quote?.[0];
    if (!Array.isArray(ts) || !q || !Array.isArray(q.close)) return [];
    const out: Candle[] = [];
    for (let i = 0; i < ts.length; i++) {
      const close = q.close[i];
      const open = q.open?.[i] ?? close;
      const high = q.high?.[i] ?? close;
      const low = q.low?.[i] ?? close;
      if (
        typeof ts[i] === 'number' &&
        typeof open === 'number' &&
        typeof high === 'number' &&
        typeof low === 'number' &&
        typeof close === 'number' &&
        Number.isFinite(close) &&
        close > 0
      ) {
        out.push({
          time: ts[i] * 1000,
          open: Number(open.toFixed(decimals)),
          high: Number(Math.max(open, close, high).toFixed(decimals)),
          low: Number(Math.max(0.0001, Math.min(open, close, low)).toFixed(decimals)),
          close: Number(close.toFixed(decimals)),
          volume: typeof q.volume?.[i] === 'number' && Number.isFinite(q.volume[i]!) ? Math.round(q.volume[i]!) : 0,
        });
      }
    }
    return out;
  }

  public async syncLivePublicFallbackQuotes(skipSymbols = new Set<string>()): Promise<boolean> {
    if (this.inFlightPublicFallback) {
      return this.inFlightPublicFallback;
    }
    if (Date.now() - this.lastPublicFallbackAt < 6_000) {
      return false;
    }

    const runner = (async () => {
      const now = Date.now();
      this.lastPublicFallbackAt = now;
      const shouldRefreshCandles = now - this.lastPublicCandlesAt >= 28_000;
      if (shouldRefreshCandles) {
        this.lastPublicCandlesAt = now;
      }

      const quotes: Array<{
        symbol: string;
        price: number;
        high?: number;
        low?: number;
        changePct?: number;
      }> = [];

      const fetchWithTimeout = async (url: string, ms = 3200) => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), ms);
        try {
          const res = await fetch(url, {
            signal: controller.signal,
            headers: { 'User-Agent': 'Mozilla/5.0' },
          });
          if (!res.ok) return null;
          return (await res.json()) as unknown;
        } catch {
          return null;
        } finally {
          clearTimeout(timer);
        }
      };

      // 1. Live Crypto spot + real historical candles via Coinbase (never Binance)
      const cryptoSymbols = ['BTC-USD', 'ETH-USD', 'SOL-USD'].filter((s) => !skipSymbols.has(s));
      const cryptoResults = await Promise.allSettled(
        cryptoSymbols.map(async (sym) => {
          const data = (await fetchWithTimeout(
            `https://api.coinbase.com/v2/prices/${encodeURIComponent(sym)}/spot`,
          )) as { data?: { amount?: string } } | null;
          const price = Number(data?.data?.amount);
          if (shouldRefreshCandles) {
            const assetMeta = this.assets.get(sym);
            const decimals = assetMeta?.decimals ?? 2;
            const candleJobs: Array<[Timeframe, number]> = [
              ['5m', 300],
              ['15m', 900],
              ['1H', 3600],
            ];
            await Promise.allSettled(
              candleJobs.map(async ([tfKey, gran]) => {
                const rawArr = (await fetchWithTimeout(
                  `https://api.exchange.coinbase.com/products/${encodeURIComponent(sym)}/candles?granularity=${gran}`,
                  3500,
                )) as unknown;
                if (!Array.isArray(rawArr) || rawArr.length < 20) return;
                const parsed: Candle[] = rawArr
                  .filter((row): row is number[] => Array.isArray(row) && row.length >= 6)
                  .map((row) => ({
                    time: Number(row[0]) * 1000,
                    low: Number(Number(row[1]).toFixed(decimals)),
                    high: Number(Number(row[2]).toFixed(decimals)),
                    open: Number(Number(row[3]).toFixed(decimals)),
                    close: Number(Number(row[4]).toFixed(decimals)),
                    volume: Math.round(Number(row[5]) || 0),
                  }))
                  .sort((a, b) => a.time - b.time)
                  .slice(-140);
                if (parsed.length >= 20) {
                  this.setExternalCandles(
                    sym,
                    tfKey,
                    parsed,
                    assetMeta?.dataSource.startsWith('Capital.com')
                      ? assetMeta.dataSource
                      : 'Mercado en Vivo',
                  );
                }
              }),
            );
          }
          if (Number.isFinite(price) && price > 0) {
            return { symbol: sym, price };
          }
          return null;
        }),
      );
      for (const r of cryptoResults) {
        if (r.status === 'fulfilled' && r.value) quotes.push(r.value);
      }

      // 2. Live FX / Gold / Stocks / BNB fallback + real OHLCV candles via Yahoo Finance chart API
      const yahooPairs: Array<[string, string]> = [
        ['EUR/USD', 'EURUSD=X'],
        ['GBP/USD', 'GBPUSD=X'],
        ['USD/JPY', 'USDJPY=X'],
        ['XAU/USD', 'GC=F'],
        ['BNB-USD', 'BNB-USD'],
        ['NVDA', 'NVDA'],
        ['AAPL', 'AAPL'],
        ['MSFT', 'MSFT'],
        ['SPY', 'SPY'],
      ];
      const yahooQuotesToFetch = yahooPairs.filter(
        ([sym]) => !skipSymbols.has(sym) || shouldRefreshCandles,
      );
      const yahooResults = await Promise.allSettled(
        yahooQuotesToFetch.map(async ([sym, ticker]) => {
          const assetMeta = this.assets.get(sym);
          const decimals = assetMeta?.decimals ?? 2;
          const data = (await fetchWithTimeout(
            `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?interval=5m&range=1d`,
          )) as {
            chart?: {
              result?: Array<{
                timestamp?: number[];
                meta?: {
                  regularMarketPrice?: number;
                  chartPreviousClose?: number;
                  regularMarketDayHigh?: number;
                  regularMarketDayLow?: number;
                };
                indicators?: {
                  quote?: Array<{
                    open?: (number | null)[];
                    high?: (number | null)[];
                    low?: (number | null)[];
                    close?: (number | null)[];
                    volume?: (number | null)[];
                  }>;
                };
              }>;
            };
          } | null;

          if (shouldRefreshCandles && data) {
            const candles5m = this.parseYahooCandlesFromResponse(data, decimals);
            if (candles5m.length >= 25) {
              const targetSource = assetMeta?.dataSource.startsWith('Capital.com')
                ? assetMeta.dataSource
                : 'Mercado en Vivo';
              this.setExternalCandles(sym, '5m', candles5m.slice(-140), targetSource);
            }
            const [res15m, res1h] = await Promise.allSettled([
              fetchWithTimeout(
                `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?interval=15m&range=5d`,
                3500,
              ),
              fetchWithTimeout(
                `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?interval=1h&range=1mo`,
                3500,
              ),
            ]);
            const sourceLabel = assetMeta?.dataSource.startsWith('Capital.com')
              ? assetMeta.dataSource
              : 'Mercado en Vivo';
            if (res15m.status === 'fulfilled' && res15m.value) {
              const c15 = this.parseYahooCandlesFromResponse(
                res15m.value as Parameters<MarketEngine['parseYahooCandlesFromResponse']>[0],
                decimals,
              );
              if (c15.length >= 25) {
                this.setExternalCandles(sym, '15m', c15.slice(-140), sourceLabel);
              }
            }
            if (res1h.status === 'fulfilled' && res1h.value) {
              const c1h = this.parseYahooCandlesFromResponse(
                res1h.value as Parameters<MarketEngine['parseYahooCandlesFromResponse']>[0],
                decimals,
              );
              if (c1h.length >= 25) {
                this.setExternalCandles(sym, '1H', c1h.slice(-140), sourceLabel);
              }
            }
          }

          if (skipSymbols.has(sym)) return null;
          const meta = data?.chart?.result?.[0]?.meta;
          const price = Number(meta?.regularMarketPrice);
          const prev = Number(meta?.chartPreviousClose);
          if (!Number.isFinite(price) || price <= 0) return null;
          const changePct =
            Number.isFinite(prev) && prev > 0 ? ((price - prev) / prev) * 100 : undefined;
          return {
            symbol: sym,
            price,
            high: Number.isFinite(Number(meta?.regularMarketDayHigh))
              ? Number(meta?.regularMarketDayHigh)
              : undefined,
            low: Number.isFinite(Number(meta?.regularMarketDayLow))
              ? Number(meta?.regularMarketDayLow)
              : undefined,
            changePct,
          };
        }),
      );
      for (const r of yahooResults) {
        if (r.status === 'fulfilled' && r.value) quotes.push(r.value);
      }

      if (quotes.length === 0) return shouldRefreshCandles;
      return this.applyExternalMarketQuotes(quotes, 'Mercado en Vivo') || shouldRefreshCandles;
    })().finally(() => {
      this.inFlightPublicFallback = null;
    });

    this.inFlightPublicFallback = runner;
    return runner;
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
    quotes: Array<{
      symbol: string;
      price: number;
      bid?: number;
      offer?: number;
      high?: number;
      low?: number;
      changePct?: number;
    }>,
    dataSource: Asset['dataSource'],
  ): boolean {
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
      if (typeof q.changePct === 'number' && Number.isFinite(q.changePct)) {
        asset.changePct = Number(q.changePct.toFixed(2));
        asset.open24h = Number((nextPrice / (1 + asset.changePct / 100)).toFixed(asset.decimals));
      }

      const tfMap = this.candles.get(q.symbol);
      tfMap?.forEach((list) => {
        const tail = list[list.length - 1];
        if (!tail) return;
        const diffRatio = tail.close > 0 ? Math.abs(tail.close - nextPrice) / nextPrice : 0;
        if ((prevSource === 'Simulador' || diffRatio > 0.015) && tail.close > 0) {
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

      // Keep real Capital.com feeds untouched by synthetic random shocks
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
