import crypto from 'node:crypto';
import type {
  BinanceBalance,
  BinanceOpenOrder,
  Candle,
  OrderSide,
  OrderType,
  Timeframe,
} from '../src/lib/types';

export type BinanceMode = 'Paper' | 'Live';

const SYMBOL_MAP: Record<string, string> = {
  'BTC-USD': 'BTCUSDT',
  'ETH-USD': 'ETHUSDT',
  'SOL-USD': 'SOLUSDT',
  'BNB-USD': 'BNBUSDT',
};

const TIMEFRAME_MAP: Record<Timeframe, string> = {
  '1m': '1m',
  '5m': '5m',
  '15m': '15m',
  '1H': '1h',
  '1D': '1d',
};

export function getBinanceBaseUrl(mode: BinanceMode): string {
  return mode === 'Live' ? 'https://api.binance.com' : 'https://testnet.binance.vision';
}

export function mapSymbolToBinance(symbol: string): string | null {
  return SYMBOL_MAP[symbol] ?? null;
}

export function mapTimeframeToBinance(tf: Timeframe): string {
  return TIMEFRAME_MAP[tf] ?? '1h';
}

export function signBinanceQuery(
  params: Record<string, string | number | undefined>,
  apiSecret: string,
): string {
  const search = new URLSearchParams();
  for (const [key, val] of Object.entries(params)) {
    if (val !== undefined && val !== '') {
      search.append(key, String(val));
    }
  }
  const query = search.toString();
  const signature = crypto.createHmac('sha256', apiSecret).update(query).digest('hex');
  return `${query}&signature=${signature}`;
}

export function parseBinanceKlines(raw: unknown): Candle[] {
  if (!Array.isArray(raw)) return [];
  const candles: Candle[] = [];
  for (const row of raw) {
    if (!Array.isArray(row) || row.length < 6) continue;
    const time = Number(row[0]);
    const open = Number(row[1]);
    const high = Number(row[2]);
    const low = Number(row[3]);
    const close = Number(row[4]);
    const volume = Number(row[5]);
    if (
      Number.isFinite(time) &&
      Number.isFinite(open) &&
      Number.isFinite(high) &&
      Number.isFinite(low) &&
      Number.isFinite(close)
    ) {
      candles.push({ time, open, high, low, close, volume: Number.isFinite(volume) ? volume : 0 });
    }
  }
  return candles;
}

export function parseBinanceBalances(rawAccount: unknown): BinanceBalance[] {
  const balances = (rawAccount as { balances?: Array<{ asset: string; free: string; locked: string }> })
    ?.balances;
  if (!Array.isArray(balances)) return [];
  const major = new Set(['USDT', 'BTC', 'ETH', 'BNB', 'SOL', 'BUSD', 'USDC']);
  return balances
    .map((b) => ({
      asset: String(b.asset),
      free: Number(b.free),
      locked: Number(b.locked),
    }))
    .filter((b) => (b.free > 0 || b.locked > 0 || major.has(b.asset)) && Number.isFinite(b.free))
    .sort((a, b) => {
      const aActive = a.free + a.locked > 0 ? 1 : 0;
      const bActive = b.free + b.locked > 0 ? 1 : 0;
      if (aActive !== bActive) return bActive - aActive;
      return a.asset.localeCompare(b.asset);
    });
}

async function binanceRequest<T>(
  mode: BinanceMode,
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'DELETE';
    apiKey?: string;
    apiSecret?: string;
    params?: Record<string, string | number | undefined>;
    signed?: boolean;
  } = {},
): Promise<T> {
  const baseUrl = getBinanceBaseUrl(mode);
  const method = options.method ?? 'GET';
  const params = { ...(options.params || {}) };

  let queryString = '';
  if (options.signed) {
    if (!options.apiKey || !options.apiSecret) {
      throw new Error('Faltan API Key o API Secret de Binance.');
    }
    params.timestamp = Date.now();
    params.recvWindow = 10000;
    queryString = signBinanceQuery(params, options.apiSecret);
  } else {
    const search = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '') search.append(k, String(v));
    }
    queryString = search.toString();
  }

  const url = `${baseUrl}${path}${queryString ? `?${queryString}` : ''}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);

  try {
    const headers: Record<string, string> = {};
    if (options.apiKey) {
      headers['X-MBX-APIKEY'] = options.apiKey;
    }
    const res = await fetch(url, {
      method,
      headers,
      signal: controller.signal,
    });
    const text = await res.text();
    let parsed: unknown = {};
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { msg: text };
    }
    if (!res.ok) {
      const errObj = parsed as { code?: number; msg?: string };
      const detail = errObj.msg || `HTTP ${res.status}`;
      throw new Error(
        `Binance ${mode === 'Paper' ? 'Testnet' : 'Live'} rechazó la solicitud (${errObj.code ?? res.status}): ${detail}`,
      );
    }
    return parsed as T;
  } catch (err: unknown) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error(`Tiempo de espera agotado conectando con Binance ${mode === 'Paper' ? 'Testnet' : 'Live'}.`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchBinanceKlines(
  appSymbol: string,
  timeframe: Timeframe,
  mode: BinanceMode = 'Paper',
  limit = 160,
): Promise<Candle[]> {
  const binanceSymbol = mapSymbolToBinance(appSymbol);
  if (!binanceSymbol) return [];
  const raw = await binanceRequest<unknown>(mode, '/api/v3/klines', {
    params: {
      symbol: binanceSymbol,
      interval: mapTimeframeToBinance(timeframe),
      limit,
    },
  });
  return parseBinanceKlines(raw);
}

export async function fetchBinanceAccountBalances(
  apiKey: string,
  apiSecret: string,
  mode: BinanceMode,
): Promise<BinanceBalance[]> {
  const raw = await binanceRequest<unknown>(mode, '/api/v3/account', {
    method: 'GET',
    apiKey,
    apiSecret,
    signed: true,
  });
  return parseBinanceBalances(raw);
}

export interface BinanceOrderResult {
  orderId: number;
  symbol: string;
  status: string;
  side: string;
  type: string;
  executedQty: number;
  cummulativeQuoteQty: number;
  avgPrice: number;
}

export async function placeBinanceSpotOrder(input: {
  apiKey: string;
  apiSecret: string;
  mode: BinanceMode;
  appSymbol: string;
  side: OrderSide;
  orderType: OrderType;
  quantity: number;
  limitPrice?: number;
}): Promise<BinanceOrderResult> {
  const binanceSymbol = mapSymbolToBinance(input.appSymbol);
  if (!binanceSymbol) {
    throw new Error(`El activo ${input.appSymbol} no es un par Spot de Binance.`);
  }

  const binanceType = input.orderType === 'LIMIT' ? 'LIMIT' : 'MARKET';
  const params: Record<string, string | number | undefined> = {
    symbol: binanceSymbol,
    side: input.side,
    type: binanceType,
    quantity: Number(input.quantity.toFixed(6)),
  };

  if (binanceType === 'LIMIT') {
    if (!input.limitPrice || input.limitPrice <= 0) {
      throw new Error('Ingresa un precio límite válido para la orden en Binance.');
    }
    params.timeInForce = 'GTC';
    params.price = Number(input.limitPrice.toFixed(2));
  }

  const res = await binanceRequest<{
    orderId: number;
    symbol: string;
    status: string;
    side: string;
    type: string;
    executedQty: string;
    cummulativeQuoteQty: string;
    price: string;
    fills?: Array<{ price: string; qty: string }>;
  }>(input.mode, '/api/v3/order', {
    method: 'POST',
    apiKey: input.apiKey,
    apiSecret: input.apiSecret,
    params,
    signed: true,
  });

  const executedQty = Number(res.executedQty) || 0;
  const quoteQty = Number(res.cummulativeQuoteQty) || 0;
  const avgPrice =
    executedQty > 0 && quoteQty > 0
      ? quoteQty / executedQty
      : Number(res.price) || input.limitPrice || 0;

  return {
    orderId: res.orderId,
    symbol: res.symbol,
    status: res.status,
    side: res.side,
    type: res.type,
    executedQty,
    cummulativeQuoteQty: quoteQty,
    avgPrice,
  };
}

export async function fetchBinanceOpenOrders(
  apiKey: string,
  apiSecret: string,
  mode: BinanceMode,
  appSymbol?: string,
): Promise<BinanceOpenOrder[]> {
  const binanceSymbol = appSymbol ? mapSymbolToBinance(appSymbol) ?? undefined : undefined;
  const raw = await binanceRequest<
    Array<{
      orderId: number;
      symbol: string;
      side: 'BUY' | 'SELL';
      type: string;
      price: string;
      origQty: string;
      executedQty: string;
      status: string;
      time: number;
    }>
  >(mode, '/api/v3/openOrders', {
    method: 'GET',
    apiKey,
    apiSecret,
    params: binanceSymbol ? { symbol: binanceSymbol } : {},
    signed: true,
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
    time: o.time,
  }));
}

export async function cancelBinanceSpotOrder(
  apiKey: string,
  apiSecret: string,
  mode: BinanceMode,
  binanceSymbol: string,
  orderId: number,
): Promise<void> {
  await binanceRequest(mode, '/api/v3/order', {
    method: 'DELETE',
    apiKey,
    apiSecret,
    params: {
      symbol: binanceSymbol,
      orderId,
    },
    signed: true,
  });
}
