import type {
  Candle,
  CapitalAccountSummary,
  CapitalPosition,
  CapitalWorkingOrder,
  OrderSide,
  OrderType,
  Timeframe,
} from '../src/lib/types';

export type CapitalMode = 'Paper' | 'Live';

export interface CapitalCredentials {
  apiKey: string;
  identifier: string;
  apiPassword: string;
  mode: CapitalMode;
}

export interface CapitalSessionTokens {
  cst: string;
  securityToken: string;
  createdAt: number;
  expiresAt: number;
}

const sessionCache = new Map<string, CapitalSessionTokens>();
const inFlightSessionCache = new Map<string, Promise<CapitalSessionTokens>>();
const sessionCooldownByKey = new Map<string, number>();

export function isCapitalInRateLimitCooldown(creds: CapitalCredentials): boolean {
  const until = sessionCooldownByKey.get(getCacheKey(creds)) ?? 0;
  return Date.now() < until;
}

export function clearCapitalRateLimitCooldownForTest(creds?: CapitalCredentials): void {
  if (creds) {
    sessionCooldownByKey.delete(getCacheKey(creds));
    sessionCache.delete(getCacheKey(creds));
  } else {
    sessionCooldownByKey.clear();
    sessionCache.clear();
  }
}

const EPIC_MAP: Record<string, string> = {
  NVDA: 'NVDA',
  AAPL: 'AAPL',
  MSFT: 'MSFT',
  SPY: 'SPY',
  'BTC-USD': 'BTCUSD',
  'ETH-USD': 'ETHUSD',
  'SOL-USD': 'SOLUSD',
  'BNB-USD': 'BNBUSD',
  'EUR/USD': 'EURUSD',
  'GBP/USD': 'GBPUSD',
  'USD/JPY': 'USDJPY',
  'XAU/USD': 'GOLD',
};

const RESOLUTION_MAP: Record<Timeframe, string> = {
  '1m': 'MINUTE',
  '5m': 'MINUTE_5',
  '15m': 'MINUTE_15',
  '1H': 'HOUR',
  '1D': 'DAY',
};

export function getCapitalBaseUrl(mode: CapitalMode): string {
  return mode === 'Live'
    ? 'https://api-capital.backend-capital.com'
    : 'https://demo-api-capital.backend-capital.com';
}

export function mapSymbolToCapitalEpic(symbol: string): string | null {
  return EPIC_MAP[symbol] ?? null;
}

export function mapTimeframeToCapitalResolution(tf: Timeframe): string {
  return RESOLUTION_MAP[tf] ?? 'HOUR';
}

const REVERSE_EPIC_MAP: Record<string, string> = Object.fromEntries(
  Object.entries(EPIC_MAP).map(([sym, epic]) => [epic, sym]),
);

export function formatCapitalErrorMessage(rawCode: string, context?: { epic?: string; side?: OrderSide }): string {
  const code = rawCode.trim();
  const minTpMatch = code.match(/error\.invalid\.takeprofit\.minvalue:\s*([0-9.]+)/i);
  if (minTpMatch) {
    return `Capital.com exige que el Take-Profit sea mayor a ${minTpMatch[1]} para comprar ${context?.epic || 'este activo'}.`;
  }
  const maxTpMatch = code.match(/error\.invalid\.takeprofit\.maxvalue:\s*([0-9.]+)/i);
  if (maxTpMatch) {
    return `Capital.com exige que el Take-Profit sea menor a ${maxTpMatch[1]} para vender ${context?.epic || 'este activo'}.`;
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
    return `El mercado ${context?.epic || ''} está cerrado ahora en Capital.com. Usa orden Límite o prueba un activo abierto 24h (BTC-USD, ETH-USD, EUR/USD).`;
  }
  if (/error\.invalid\.size/i.test(code)) {
    return `El tamaño/cantidad de la orden no cumple el mínimo permitido en Capital.com (${code}).`;
  }
  if (/error\.insufficient\.funds|not enough/i.test(code)) {
    return 'Margen o saldo disponible insuficiente en Capital.com para abrir esa cantidad.';
  }
  if (/too-many\.requests|rate.?limit/i.test(code)) {
    return 'Capital.com alcanzó el límite temporal de consultas; esperando unos segundos para reconectar automáticamente.';
  }
  return code;
}

export interface CapitalMarketQuote {
  symbol: string;
  epic: string;
  bid: number;
  offer: number;
  mid: number;
  high?: number;
  low?: number;
  changePct?: number;
  marketStatus?: string;
}

export function parseCapitalMarketsQuotes(raw: unknown): CapitalMarketQuote[] {
  const markets = (
    raw as {
      markets?: Array<{
        epic?: string;
        bid?: number;
        offer?: number;
        high?: number;
        low?: number;
        percentageChange?: number;
        marketStatus?: string;
      }>;
    }
  )?.markets;

  if (!Array.isArray(markets)) return [];
  const out: CapitalMarketQuote[] = [];
  for (const m of markets) {
    const epic = String(m.epic || '');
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
      high: Number.isFinite(Number(m.high)) ? Number(m.high) : undefined,
      low: Number.isFinite(Number(m.low)) ? Number(m.low) : undefined,
      changePct: Number.isFinite(Number(m.percentageChange)) ? Number(m.percentageChange) : undefined,
      marketStatus: m.marketStatus,
    });
  }
  return out;
}

export function parseCapitalSingleMarketQuote(epic: string, raw: unknown): CapitalMarketQuote | null {
  const data = raw as {
    instrument?: { epic?: string };
    snapshot?: {
      bid?: number;
      offer?: number;
      high?: number;
      low?: number;
      percentageChange?: number;
      marketStatus?: string;
    };
  };
  const resolvedEpic = String(data?.instrument?.epic || epic || '');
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
    high: Number.isFinite(Number(data.snapshot?.high)) ? Number(data.snapshot?.high) : undefined,
    low: Number.isFinite(Number(data.snapshot?.low)) ? Number(data.snapshot?.low) : undefined,
    changePct: Number.isFinite(Number(data.snapshot?.percentageChange))
      ? Number(data.snapshot?.percentageChange)
      : undefined,
    marketStatus: data.snapshot?.marketStatus,
  };
}

export function normalizeCapitalOrderLevels(params: {
  side: OrderSide;
  referencePrice: number;
  minStopDistance: number;
  stopLoss?: number;
  takeProfit?: number;
  decimals?: number;
}): { stopLevel?: number; profitLevel?: number } {
  const { side, referencePrice, minStopDistance, stopLoss, takeProfit, decimals = 2 } = params;
  const safeMinDist = Math.max(minStopDistance, referencePrice * 0.0025);
  const defaultSlDist = Math.max(safeMinDist * 2, referencePrice * 0.02);
  const defaultTpDist = Math.max(safeMinDist * 3, referencePrice * 0.04);
  const round = (v: number) => Number(v.toFixed(decimals));

  let stopLevel = stopLoss && stopLoss > 0 ? stopLoss : undefined;
  let profitLevel = takeProfit && takeProfit > 0 ? takeProfit : undefined;

  if (side === 'BUY') {
    if (stopLevel !== undefined && (stopLevel >= referencePrice - safeMinDist || stopLevel < referencePrice * 0.4)) {
      stopLevel = round(referencePrice - defaultSlDist);
    }
    if (profitLevel !== undefined && (profitLevel <= referencePrice + safeMinDist || profitLevel < referencePrice * 0.4)) {
      profitLevel = round(referencePrice + defaultTpDist);
    }
  } else {
    if (stopLevel !== undefined && (stopLevel <= referencePrice + safeMinDist || stopLevel > referencePrice * 1.8)) {
      stopLevel = round(referencePrice + defaultSlDist);
    }
    if (profitLevel !== undefined && (profitLevel >= referencePrice - safeMinDist || profitLevel > referencePrice * 1.8 || profitLevel <= 0)) {
      profitLevel = round(Math.max(0.0001, referencePrice - defaultTpDist));
    }
  }

  return { stopLevel, profitLevel };
}

export function parseCapitalPrices(raw: unknown): Candle[] {
  const prices = (
    raw as {
      prices?: Array<{
        snapshotTimeUTC?: string;
        snapshotTime?: string;
        openPrice?: { bid?: number; ask?: number };
        highPrice?: { bid?: number; ask?: number };
        lowPrice?: { bid?: number; ask?: number };
        closePrice?: { bid?: number; ask?: number };
        lastTradedVolume?: number;
      }>;
    }
  )?.prices;

  if (!Array.isArray(prices)) return [];

  const mid = (pair?: { bid?: number; ask?: number }): number | null => {
    if (!pair) return null;
    const b = Number(pair.bid);
    const a = Number(pair.ask);
    if (Number.isFinite(b) && Number.isFinite(a)) return (b + a) / 2;
    if (Number.isFinite(b)) return b;
    if (Number.isFinite(a)) return a;
    return null;
  };

  const candles: Candle[] = [];
  for (const row of prices) {
    const rawTime = row.snapshotTimeUTC || row.snapshotTime || '';
    const iso = rawTime.endsWith('Z') ? rawTime : `${rawTime}Z`;
    const time = Date.parse(iso);
    const open = mid(row.openPrice);
    const high = mid(row.highPrice);
    const low = mid(row.lowPrice);
    const close = mid(row.closePrice);
    if (
      Number.isFinite(time) &&
      open !== null &&
      high !== null &&
      low !== null &&
      close !== null
    ) {
      candles.push({
        time,
        open,
        high,
        low,
        close,
        volume: Number.isFinite(Number(row.lastTradedVolume)) ? Number(row.lastTradedVolume) : 0,
      });
    }
  }
  return candles;
}

export function parseCapitalAccounts(raw: unknown): CapitalAccountSummary[] {
  const accounts = (
    raw as {
      accounts?: Array<{
        accountId: string;
        accountName: string;
        accountType: string;
        preferred: boolean;
        currency: string;
        balance?: {
          balance?: number;
          deposit?: number;
          profitLoss?: number;
          available?: number;
        };
      }>;
    }
  )?.accounts;

  if (!Array.isArray(accounts)) return [];
  return accounts.map((a) => ({
    accountId: String(a.accountId),
    accountName: String(a.accountName || a.accountType || 'Cuenta Capital.com'),
    accountType: String(a.accountType || 'CFD'),
    preferred: Boolean(a.preferred),
    currency: String(a.currency || 'USD'),
    balance: Number(a.balance?.balance ?? 0),
    deposit: Number(a.balance?.deposit ?? 0),
    profitLoss: Number(a.balance?.profitLoss ?? 0),
    available: Number(a.balance?.available ?? 0),
  }));
}

export function parseCapitalPositions(raw: unknown): CapitalPosition[] {
  const list = (
    raw as {
      positions?: Array<{
        position?: {
          dealId: string;
          size: number;
          direction: 'BUY' | 'SELL';
          level: number;
          upl: number;
          stopLevel?: number;
          profitLevel?: number;
          currency: string;
        };
        market?: {
          epic: string;
          instrumentName: string;
          bid: number;
          offer: number;
        };
      }>;
    }
  )?.positions;

  if (!Array.isArray(list)) return [];
  return list
    .filter((item) => item.position && item.market)
    .map((item) => ({
      dealId: String(item.position!.dealId),
      epic: String(item.market!.epic),
      instrumentName: String(item.market!.instrumentName || item.market!.epic),
      direction: item.position!.direction,
      size: Number(item.position!.size),
      level: Number(item.position!.level),
      bid: Number(item.market!.bid),
      offer: Number(item.market!.offer),
      upl: Number(item.position!.upl ?? 0),
      currency: String(item.position!.currency || 'USD'),
      stopLevel: item.position!.stopLevel ? Number(item.position!.stopLevel) : undefined,
      profitLevel: item.position!.profitLevel ? Number(item.position!.profitLevel) : undefined,
    }));
}

export function parseCapitalWorkingOrders(raw: unknown): CapitalWorkingOrder[] {
  const list = (
    raw as {
      workingOrders?: Array<{
        workingOrderData?: {
          dealId: string;
          epic: string;
          direction: 'BUY' | 'SELL';
          orderSize: number;
          orderLevel: number;
          type: string;
          currencyCode: string;
        };
      }>;
    }
  )?.workingOrders;

  if (!Array.isArray(list)) return [];
  return list
    .filter((item) => item.workingOrderData)
    .map((item) => ({
      dealId: String(item.workingOrderData!.dealId),
      epic: String(item.workingOrderData!.epic),
      direction: item.workingOrderData!.direction,
      orderSize: Number(item.workingOrderData!.orderSize),
      orderLevel: Number(item.workingOrderData!.orderLevel),
      type: String(item.workingOrderData!.type),
      currencyCode: String(item.workingOrderData!.currencyCode || 'USD'),
    }));
}

function getCacheKey(creds: CapitalCredentials): string {
  return `${creds.mode}:${creds.identifier}:${creds.apiKey.slice(0, 8)}`;
}

export async function createCapitalSession(creds: CapitalCredentials): Promise<CapitalSessionTokens> {
  const key = getCacheKey(creds);
  const cooldownUntil = sessionCooldownByKey.get(key) ?? 0;
  if (Date.now() < cooldownUntil) {
    const secs = Math.max(1, Math.ceil((cooldownUntil - Date.now()) / 1000));
    throw new Error(
      `Capital.com alcanzó límite temporal de consultas; esperando ${secs}s para reconectar automáticamente.`,
    );
  }

  const baseUrl = getCapitalBaseUrl(creds.mode);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);

  try {
    const res = await fetch(`${baseUrl}/api/v1/session`, {
      method: 'POST',
      headers: {
        'X-CAP-API-KEY': creds.apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        identifier: creds.identifier,
        password: creds.apiPassword,
        encryptedPassword: false,
      }),
      signal: controller.signal,
    });

    const text = await res.text();
    let parsed: { errorCode?: string } = {};
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = {};
    }

    if (!res.ok) {
      const code = parsed.errorCode || `HTTP ${res.status}`;
      if (res.status === 429 || /too-many\.requests/i.test(code)) {
        sessionCooldownByKey.set(key, Date.now() + 35_000);
        throw new Error(
          `Capital.com ${creds.mode === 'Paper' ? 'Demo' : 'Live'} alcanzó límite temporal de consultas (${code}). Esperando 35s para reconectar automáticamente.`,
        );
      }
      throw new Error(
        `Capital.com ${creds.mode === 'Paper' ? 'Demo' : 'Live'} rechazó el inicio de sesión (${code}). Verifica tu correo, API Key y contraseña de API.`,
      );
    }

    const cst = res.headers.get('CST') || res.headers.get('cst') || '';
    const securityToken =
      res.headers.get('X-SECURITY-TOKEN') || res.headers.get('x-security-token') || '';

    if (!cst || !securityToken) {
      throw new Error('Capital.com no devolvió los tokens de sesión (CST / X-SECURITY-TOKEN).');
    }

    const now = Date.now();
    const session: CapitalSessionTokens = {
      cst,
      securityToken,
      createdAt: now,
      expiresAt: now + 8 * 60_000,
    };
    sessionCooldownByKey.delete(key);
    sessionCache.set(key, session);
    return session;
  } catch (err: unknown) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error(
        `Tiempo de espera agotado conectando con Capital.com ${creds.mode === 'Paper' ? 'Demo' : 'Live'}.`,
      );
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function getActiveSession(creds: CapitalCredentials, forceRefresh = false): Promise<CapitalSessionTokens> {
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

async function capitalRequest<T>(
  creds: CapitalCredentials,
  path: string,
  options: { method?: 'GET' | 'POST' | 'DELETE'; body?: Record<string, unknown> } = {},
  retryOn401 = true,
): Promise<T> {
  const session = await getActiveSession(creds, false);
  const baseUrl = getCapitalBaseUrl(creds.mode);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);

  try {
    const res = await fetch(`${baseUrl}${path}`, {
      method: options.method ?? 'GET',
      headers: {
        'X-CAP-API-KEY': creds.apiKey,
        CST: session.cst,
        'X-SECURITY-TOKEN': session.securityToken,
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });

    if (res.status === 401 && retryOn401) {
      const key = getCacheKey(creds);
      const currentCached = sessionCache.get(key);
      if (!currentCached) {
        await getActiveSession(creds, true);
        return capitalRequest<T>(creds, path, options, false);
      }
      if (currentCached.cst !== session.cst) {
        return capitalRequest<T>(creds, path, options, false);
      }
      if (Date.now() - session.createdAt > 5_000) {
        sessionCache.delete(key);
        await getActiveSession(creds, true);
        return capitalRequest<T>(creds, path, options, false);
      }
    }

    const text = await res.text();
    let parsed: unknown = {};
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { errorCode: text };
    }

    if (!res.ok) {
      const errObj = parsed as { errorCode?: string };
      const rawCode = String(errObj.errorCode || res.status);
      if (res.status === 429 || /too-many\.requests/i.test(rawCode)) {
        const key = getCacheKey(creds);
        sessionCooldownByKey.set(key, Math.max(sessionCooldownByKey.get(key) ?? 0, Date.now() + 15_000));
      }
      const translated = formatCapitalErrorMessage(rawCode);
      throw new Error(
        translated === rawCode
          ? `Capital.com ${creds.mode === 'Paper' ? 'Demo' : 'Live'} error (${rawCode}).`
          : translated,
      );
    }
    return parsed as T;
  } catch (err: unknown) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error(`Tiempo de espera agotado en Capital.com ${creds.mode === 'Paper' ? 'Demo' : 'Live'}.`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchCapitalAccountSnapshot(creds: CapitalCredentials): Promise<{
  accounts: CapitalAccountSummary[];
  positions: CapitalPosition[];
  workingOrders: CapitalWorkingOrder[];
}> {
  const [accRaw, posRaw, ordRaw] = await Promise.all([
    capitalRequest<unknown>(creds, '/api/v1/accounts'),
    capitalRequest<unknown>(creds, '/api/v1/positions'),
    capitalRequest<unknown>(creds, '/api/v1/workingorders'),
  ]);
  return {
    accounts: parseCapitalAccounts(accRaw),
    positions: parseCapitalPositions(posRaw),
    workingOrders: parseCapitalWorkingOrders(ordRaw),
  };
}

export async function fetchCapitalPrices(
  creds: CapitalCredentials,
  appSymbol: string,
  timeframe: Timeframe,
  max = 160,
): Promise<Candle[]> {
  const epic = mapSymbolToCapitalEpic(appSymbol);
  if (!epic) return [];
  const resolution = mapTimeframeToCapitalResolution(timeframe);
  const raw = await capitalRequest<unknown>(
    creds,
    `/api/v1/prices/${encodeURIComponent(epic)}?resolution=${resolution}&max=${max}`,
  );
  return parseCapitalPrices(raw);
}

export interface CapitalOrderResult {
  dealReference: string;
  epic: string;
  direction: 'BUY' | 'SELL';
  size: number;
  orderType: OrderType;
  referencePrice?: number;
  executedPrice?: number;
  bid?: number;
  offer?: number;
  spread?: number;
}

export async function fetchCapitalMarketsQuotes(creds: CapitalCredentials): Promise<CapitalMarketQuote[]> {
  const allEpics = Object.values(EPIC_MAP);
  const byEpic = new Map<string, CapitalMarketQuote>();

  try {
    const raw = await capitalRequest<unknown>(
      creds,
      `/api/v1/markets?epics=${encodeURIComponent(allEpics.join(','))}`,
    );
    for (const q of parseCapitalMarketsQuotes(raw)) {
      byEpic.set(q.epic, q);
    }
  } catch {
    // Fallback to individual epic queries below if batch rejects any epic
  }

  const missingEpics = allEpics.filter((epic) => !byEpic.has(epic));
  if (missingEpics.length > 0) {
    const settled = await Promise.allSettled(
      missingEpics.map(async (epic) => {
        const raw = await capitalRequest<unknown>(creds, `/api/v1/markets/${encodeURIComponent(epic)}`);
        return parseCapitalSingleMarketQuote(epic, raw);
      }),
    );
    for (const res of settled) {
      if (res.status === 'fulfilled' && res.value) {
        byEpic.set(res.value.epic, res.value);
      }
    }
  }

  return Array.from(byEpic.values());
}

interface CapitalSingleMarketInfo {
  snapshot?: {
    bid?: number;
    offer?: number;
    marketStatus?: string;
    decimalPlacesFactor?: number;
  };
  dealingRules?: {
    minStopOrProfitDistance?: { unit?: string; value?: number };
    minDealSize?: { value?: number };
  };
}

export function computeCapitalOrderQuantity(
  symbol: string,
  price: number,
  amountUsd: number,
): number {
  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(amountUsd) || amountUsd <= 0) {
    return 0;
  }
  const upper = symbol.toUpperCase();
  // Capital.com FX CFDs use contract/currency units (typically >= 100 units for EURUSD/GBPUSD/USDJPY)
  if (upper === 'USD/JPY') {
    return Math.max(100, Math.round(amountUsd));
  }
  if (upper === 'EUR/USD' || upper === 'GBP/USD') {
    return Math.max(100, Math.round(amountUsd / price));
  }
  const raw = amountUsd / price;
  if (price >= 10_000) return Math.max(0.001, Number(raw.toFixed(4)));
  if (price >= 2000) return Math.max(0.005, Number(raw.toFixed(4)));
  if (price >= 20) return Math.max(0.01, Number(raw.toFixed(3)));
  return Math.max(0.5, Number(raw.toFixed(2)));
}

export async function placeCapitalOrder(
  creds: CapitalCredentials,
  input: {
    appSymbol: string;
    side: OrderSide;
    orderType: OrderType;
    quantity: number;
    limitPrice?: number;
    stopLoss?: number;
    takeProfit?: number;
  },
): Promise<CapitalOrderResult> {
  const epic = mapSymbolToCapitalEpic(input.appSymbol);
  if (!epic) {
    throw new Error(`No se encontró símbolo (epic) en Capital.com para ${input.appSymbol}.`);
  }

  let liveBid = 0;
  let liveOffer = 0;
  let minDist = 0;
  let minDealSize = 0;
  let decimals =
    input.appSymbol === 'EUR/USD' || input.appSymbol === 'GBP/USD'
      ? 4
      : input.appSymbol === 'USD/JPY'
        ? 3
        : 2;
  let marketStatus = 'TRADEABLE';

  try {
    const info = await capitalRequest<CapitalSingleMarketInfo>(
      creds,
      `/api/v1/markets/${encodeURIComponent(epic)}`,
    );
    liveBid = Number(info.snapshot?.bid || 0);
    liveOffer = Number(info.snapshot?.offer || 0);
    marketStatus = String(info.snapshot?.marketStatus || 'TRADEABLE');
    if (info.snapshot?.decimalPlacesFactor && info.snapshot.decimalPlacesFactor >= 1000) {
      decimals = 4;
    }
    const ruleVal = Number(info.dealingRules?.minStopOrProfitDistance?.value || 0);
    const ruleUnit = info.dealingRules?.minStopOrProfitDistance?.unit;
    const mid = liveBid > 0 && liveOffer > 0 ? (liveBid + liveOffer) / 2 : 0;
    if (ruleVal > 0) {
      minDist = ruleUnit === 'PERCENTAGE' && mid > 0 ? (mid * ruleVal) / 100 : ruleVal;
    }
    const dealMin = Number(info.dealingRules?.minDealSize?.value || 0);
    if (Number.isFinite(dealMin) && dealMin > 0) {
      minDealSize = dealMin;
    }
  } catch {
    // Proceed cleanly if single-market metadata endpoint is unavailable
  }

  if (input.orderType === 'MARKET' && marketStatus === 'CLOSED') {
    throw new Error(formatCapitalErrorMessage('error.market.closed', { epic, side: input.side }));
  }

  const refPrice =
    input.orderType === 'MARKET'
      ? input.side === 'BUY'
        ? liveOffer || liveBid
        : liveBid || liveOffer
      : Number(input.limitPrice) || liveOffer || liveBid;

  let orderSize = Number(input.quantity.toFixed(4));
  if (minDealSize > 0 && orderSize < minDealSize) {
    const estUsdNotional = input.appSymbol.endsWith('/JPY')
      ? minDealSize
      : minDealSize * refPrice;
    if (refPrice > 0 && estUsdNotional <= 2500) {
      orderSize = minDealSize;
    } else {
      throw new Error(`El tamaño mínimo en Capital.com para ${epic} es ${minDealSize}.`);
    }
  }

  const { stopLevel, profitLevel } =
    refPrice > 0
      ? normalizeCapitalOrderLevels({
          side: input.side,
          referencePrice: refPrice,
          minStopDistance: minDist,
          stopLoss: input.stopLoss,
          takeProfit: input.takeProfit,
          decimals,
        })
      : { stopLevel: input.stopLoss, profitLevel: input.takeProfit };

  if (input.orderType === 'MARKET') {
    const body: Record<string, unknown> = {
      epic,
      direction: input.side,
      size: orderSize,
    };
    if (stopLevel && stopLevel > 0) body.stopLevel = stopLevel;
    if (profitLevel && profitLevel > 0) body.profitLevel = profitLevel;

    const res = await capitalRequest<{ dealReference?: string }>(creds, '/api/v1/positions', {
      method: 'POST',
      body,
    });
    return {
      dealReference: res.dealReference || 'OK',
      epic,
      direction: input.side,
      size: orderSize,
      orderType: 'MARKET',
      referencePrice: refPrice > 0 ? refPrice : undefined,
      executedPrice: refPrice > 0 ? refPrice : undefined,
      bid: liveBid > 0 ? liveBid : undefined,
      offer: liveOffer > 0 ? liveOffer : undefined,
      spread: liveBid > 0 && liveOffer >= liveBid ? Number((liveOffer - liveBid).toFixed(6)) : undefined,
    };
  }

  if (!input.limitPrice || input.limitPrice <= 0) {
    throw new Error('Ingresa un precio objetivo válido para orden Límite/Stop en Capital.com.');
  }
  const body: Record<string, unknown> = {
    epic,
    direction: input.side,
    size: Number(input.quantity.toFixed(4)),
    level: input.limitPrice,
    type: input.orderType === 'STOP' ? 'STOP' : 'LIMIT',
  };
  if (stopLevel && stopLevel > 0) body.stopLevel = stopLevel;
  if (profitLevel && profitLevel > 0) body.profitLevel = profitLevel;

  const res = await capitalRequest<{ dealReference?: string }>(creds, '/api/v1/workingorders', {
    method: 'POST',
    body,
  });
  return {
    dealReference: res.dealReference || 'OK',
    epic,
    direction: input.side,
    size: Number(input.quantity.toFixed(4)),
    orderType: input.orderType,
    referencePrice: refPrice > 0 ? refPrice : undefined,
    executedPrice: input.limitPrice,
    bid: liveBid > 0 ? liveBid : undefined,
    offer: liveOffer > 0 ? liveOffer : undefined,
    spread: liveBid > 0 && liveOffer >= liveBid ? Number((liveOffer - liveBid).toFixed(6)) : undefined,
  };
}

export async function closeCapitalPosition(creds: CapitalCredentials, dealId: string): Promise<void> {
  await capitalRequest(creds, `/api/v1/positions/${encodeURIComponent(dealId)}`, {
    method: 'DELETE',
  });
}

export async function cancelCapitalWorkingOrder(creds: CapitalCredentials, dealId: string): Promise<void> {
  await capitalRequest(creds, `/api/v1/workingorders/${encodeURIComponent(dealId)}`, {
    method: 'DELETE',
  });
}

export interface CapitalLiveQuoteMetadata {
  epic: string;
  bid: number;
  offer: number;
  spread: number;
  minDealSize: number;
  marketStatus: string;
}

/**
 * Decoupled quote snapshot lookup for pre-trade RiskManager spread & size validation.
 */
export async function fetchCapitalLiveQuoteMetadata(
  creds: CapitalCredentials,
  appSymbol: string,
): Promise<CapitalLiveQuoteMetadata | null> {
  const epic = mapSymbolToCapitalEpic(appSymbol);
  if (!epic) return null;
  try {
    const info = await capitalRequest<CapitalSingleMarketInfo>(
      creds,
      `/api/v1/markets/${encodeURIComponent(epic)}`,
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
      marketStatus: String(info.snapshot?.marketStatus || 'TRADEABLE'),
    };
  } catch {
    return null;
  }
}

/**
 * Decoupled Broker Client encapsulating Capital.com authentication, CST/X-SECURITY-TOKEN
 * session management, rate-limit cooldowns, retries, quotes, and order transport.
 * Signal generation and RiskManager decisions live strictly outside this class.
 */
export class CapitalBrokerClient {
  constructor(private readonly creds: CapitalCredentials) {}

  authenticate(forceRefresh = false): Promise<CapitalSessionTokens> {
    return getActiveSession(this.creds, forceRefresh);
  }

  isRateLimited(): boolean {
    return isCapitalInRateLimitCooldown(this.creds);
  }

  getAccountSnapshot() {
    return fetchCapitalAccountSnapshot(this.creds);
  }

  getMarketQuotes() {
    return fetchCapitalMarketsQuotes(this.creds);
  }

  getLiveQuoteMetadata(appSymbol: string) {
    return fetchCapitalLiveQuoteMetadata(this.creds, appSymbol);
  }

  getHistoricalPrices(appSymbol: string, timeframe: Timeframe, max = 160) {
    return fetchCapitalPrices(this.creds, appSymbol, timeframe, max);
  }

  placeOrder(input: {
    appSymbol: string;
    side: OrderSide;
    orderType: OrderType;
    quantity: number;
    limitPrice?: number;
    stopLoss?: number;
    takeProfit?: number;
  }): Promise<CapitalOrderResult> {
    return placeCapitalOrder(this.creds, input);
  }

  closePosition(dealId: string): Promise<void> {
    return closeCapitalPosition(this.creds, dealId);
  }

  cancelWorkingOrder(dealId: string): Promise<void> {
    return cancelCapitalWorkingOrder(this.creds, dealId);
  }
}
