export type QuantTradeSide = 'BUY' | 'SELL' | 'LONG' | 'SHORT';

export interface QuantTrade {
  id: string;
  symbol: string;
  side: QuantTradeSide;
  quantity: number;
  entryPrice: number;
  exitPrice?: number;
  grossPnl: number;
  costs: number;
  netPnl: number;
  spreadPct?: number;
  timestamp: string;
}

export interface EquityPoint {
  index: number;
  timestamp: string;
  equity: number;
  drawdownAbs: number;
  drawdownPct: number;
  tradeId?: string;
}

export interface MonteCarloConfig {
  iterations?: number;
  seed?: number;
  confidenceLevel?: number;
}

export interface MonteCarloResult {
  iterations: number;
  confidenceLevel: number;
  medianDrawdownPct: number;
  medianDrawdownAbs: number;
  p95DrawdownPct: number;
  p95DrawdownAbs: number;
  worstDrawdownPct: number;
  worstDrawdownAbs: number;
  medianFinalEquity: number;
  p05FinalEquity: number;
  p95FinalEquity: number;
  sampleCurves: number[][];
}

export interface QuantMetricsConfig {
  initialEquity?: number;
  riskFreeRateAnnual?: number;
  periodsPerYear?: number;
  monteCarloIterations?: number;
  monteCarloSeed?: number;
}

export interface QuantMetricsReport {
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  breakevenTrades: number;
  winRatePct: number;
  grossProfit: number;
  grossLoss: number;
  totalCosts: number;
  netProfit: number;
  profitFactor: number | null;
  expectancy: number;
  expectancyPct: number;
  averageWin: number;
  averageLoss: number;
  payoffRatio: number | null;
  maxDrawdownAbs: number;
  maxDrawdownPct: number;
  sharpeRatio: number;
  sortinoRatio: number;
  initialEquity: number;
  finalEquity: number;
  returnPct: number;
  equityCurve: EquityPoint[];
  monteCarlo: MonteCarloResult;
}

export interface RawTransactionLike {
  id: string;
  symbol: string;
  type: string;
  quantity: number;
  price: number;
  fee: number;
  timestamp: string | number;
  pnl?: number;
  notes?: string;
}

const DEFAULT_INITIAL_EQUITY = 10_000;
const DEFAULT_PERIODS_PER_YEAR = 252;
const DEFAULT_MC_ITERATIONS = 500;
const DEFAULT_CONFIDENCE = 0.95;

function round(value: number, decimals = 4): number {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/**
 * Deterministic PRNG (Mulberry32) so Monte Carlo simulations remain reproducible when seeded.
 */
function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const clamped = Math.min(1, Math.max(0, p));
  const idx = (sorted.length - 1) * clamped;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  const weight = idx - lo;
  return sorted[lo] * (1 - weight) + sorted[hi] * weight;
}

function resolveNetPnl(trade: QuantTrade): number {
  if (Number.isFinite(trade.netPnl)) return trade.netPnl;
  return (Number.isFinite(trade.grossPnl) ? trade.grossPnl : 0) - (Number.isFinite(trade.costs) ? trade.costs : 0);
}

/**
 * Converts a chronological list of trades into a full equity curve with point-in-time drawdowns.
 */
export function buildEquityCurve(
  trades: QuantTrade[],
  initialEquity = DEFAULT_INITIAL_EQUITY,
): EquityPoint[] {
  const safeInitial = initialEquity > 0 ? initialEquity : DEFAULT_INITIAL_EQUITY;
  const ordered = [...trades].sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime(),
  );

  let equity = safeInitial;
  let peak = safeInitial;
  const curve: EquityPoint[] = [
    {
      index: 0,
      timestamp: ordered[0]?.timestamp ?? new Date(0).toISOString(),
      equity: round(equity, 2),
      drawdownAbs: 0,
      drawdownPct: 0,
    },
  ];

  ordered.forEach((trade, idx) => {
    equity += resolveNetPnl(trade);
    if (equity > peak) peak = equity;
    const drawdownAbs = Math.max(0, peak - equity);
    const drawdownPct = peak > 0 ? (drawdownAbs / peak) * 100 : 0;
    curve.push({
      index: idx + 1,
      timestamp: trade.timestamp,
      equity: round(equity, 2),
      drawdownAbs: round(drawdownAbs, 2),
      drawdownPct: round(drawdownPct, 2),
      tradeId: trade.id,
    });
  });

  return curve;
}

export function calculateWinRate(trades: QuantTrade[]): {
  winningTrades: number;
  losingTrades: number;
  breakevenTrades: number;
  winRatePct: number;
} {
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
    winRatePct: total > 0 ? round((winningTrades / total) * 100, 2) : 0,
  };
}

export function calculateProfitFactor(trades: QuantTrade[]): {
  grossProfit: number;
  grossLoss: number;
  profitFactor: number | null;
} {
  let grossProfit = 0;
  let grossLoss = 0;

  for (const trade of trades) {
    const net = resolveNetPnl(trade);
    if (net > 0) grossProfit += net;
    else if (net < 0) grossLoss += Math.abs(net);
  }

  const profitFactor = grossLoss > 0 ? round(grossProfit / grossLoss, 2) : grossProfit > 0 ? null : 0;
  return {
    grossProfit: round(grossProfit, 2),
    grossLoss: round(grossLoss, 2),
    profitFactor,
  };
}

/**
 * Computes mathematical expectancy per trade after costs/spread:
 * E = (WinRate * AvgWin) - (LossRate * AvgLoss)
 */
export function calculateExpectancy(
  trades: QuantTrade[],
  initialEquity = DEFAULT_INITIAL_EQUITY,
): {
  expectancy: number;
  expectancyPct: number;
  averageWin: number;
  averageLoss: number;
  payoffRatio: number | null;
} {
  if (trades.length === 0) {
    return {
      expectancy: 0,
      expectancyPct: 0,
      averageWin: 0,
      averageLoss: 0,
      payoffRatio: 0,
    };
  }

  const wins: number[] = [];
  const losses: number[] = [];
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
    expectancy: round(finalExpectancy, 2),
    expectancyPct: round((finalExpectancy / baseEquity) * 100, 4),
    averageWin: round(averageWin, 2),
    averageLoss: round(averageLoss, 2),
    payoffRatio: averageLoss > 0 ? round(averageWin / averageLoss, 2) : averageWin > 0 ? null : 0,
  };
}

export function calculateMaxDrawdown(equityCurve: EquityPoint[]): {
  maxDrawdownAbs: number;
  maxDrawdownPct: number;
} {
  if (equityCurve.length === 0) {
    return { maxDrawdownAbs: 0, maxDrawdownPct: 0 };
  }

  let peak = equityCurve[0].equity;
  let maxDrawdownAbs = 0;
  let maxDrawdownPct = 0;

  for (const point of equityCurve) {
    if (point.equity > peak) peak = point.equity;
    const ddAbs = Math.max(0, peak - point.equity);
    const ddPct = peak > 0 ? (ddAbs / peak) * 100 : 0;
    if (ddAbs > maxDrawdownAbs) maxDrawdownAbs = ddAbs;
    if (ddPct > maxDrawdownPct) maxDrawdownPct = ddPct;
  }

  return {
    maxDrawdownAbs: round(maxDrawdownAbs, 2),
    maxDrawdownPct: round(maxDrawdownPct, 2),
  };
}

function extractPeriodicReturns(equityCurve: EquityPoint[]): number[] {
  const returns: number[] = [];
  for (let i = 1; i < equityCurve.length; i += 1) {
    const prev = equityCurve[i - 1].equity;
    const curr = equityCurve[i].equity;
    if (prev > 0) {
      returns.push((curr - prev) / prev);
    }
  }
  return returns;
}

export function calculateSharpeRatio(
  returns: number[],
  riskFreeRateAnnual = 0,
  periodsPerYear = DEFAULT_PERIODS_PER_YEAR,
): number {
  if (returns.length < 2) return 0;
  const rfPerPeriod = riskFreeRateAnnual / periodsPerYear;
  const excess = returns.map((r) => r - rfPerPeriod);
  const mean = excess.reduce((sum, r) => sum + r, 0) / excess.length;
  const variance = excess.reduce((sum, r) => sum + (r - mean) ** 2, 0) / (excess.length - 1);
  const stdDev = Math.sqrt(variance);
  if (stdDev === 0) return 0;
  return round((mean / stdDev) * Math.sqrt(periodsPerYear), 2);
}

/**
 * Annualized Sortino Ratio using downside deviation of negative excess returns only.
 */
export function calculateSortinoRatio(
  returns: number[],
  riskFreeRateAnnual = 0,
  periodsPerYear = DEFAULT_PERIODS_PER_YEAR,
): number {
  if (returns.length < 2) return 0;
  const rfPerPeriod = riskFreeRateAnnual / periodsPerYear;
  const excess = returns.map((r) => r - rfPerPeriod);
  const mean = excess.reduce((sum, r) => sum + r, 0) / excess.length;
  const downsideSquares = excess.map((r) => (r < 0 ? r * r : 0));
  const downsideVariance = downsideSquares.reduce((sum, v) => sum + v, 0) / excess.length;
  const downsideDeviation = Math.sqrt(downsideVariance);
  if (downsideDeviation === 0) {
    return mean > 0 ? round(mean * Math.sqrt(periodsPerYear) * 10, 2) : 0;
  }
  return round((mean / downsideDeviation) * Math.sqrt(periodsPerYear), 2);
}

/**
 * Monte Carlo reshuffling simulation to estimate worst expected drawdown at 95% confidence.
 */
export function runMonteCarloSimulation(
  trades: QuantTrade[],
  initialEquity = DEFAULT_INITIAL_EQUITY,
  config: MonteCarloConfig = {},
): MonteCarloResult {
  const iterations = Math.max(50, Math.min(5000, Math.floor(config.iterations ?? DEFAULT_MC_ITERATIONS)));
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
      medianFinalEquity: round(safeInitial, 2),
      p05FinalEquity: round(safeInitial, 2),
      p95FinalEquity: round(safeInitial, 2),
      sampleCurves: [[round(safeInitial, 2)]],
    };
  }

  const pnlList = trades.map(resolveNetPnl);
  const rng =
    typeof config.seed === 'number' ? createSeededRandom(config.seed) : Math.random;

  const ddPcts: number[] = [];
  const ddAbsList: number[] = [];
  const finalEquities: number[] = [];
  const sampleCurves: number[][] = [];
  const maxSampleCurves = 12;

  for (let i = 0; i < iterations; i += 1) {
    const shuffled = pnlList.slice();
    // Fisher-Yates shuffle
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
    const curve: number[] = captureCurve ? [round(equity, 2)] : [];

    for (let t = 0; t < shuffled.length; t += 1) {
      equity += shuffled[t];
      if (equity > peak) peak = equity;
      const ddAbs = Math.max(0, peak - equity);
      const ddPct = peak > 0 ? (ddAbs / peak) * 100 : 0;
      if (ddAbs > maxDdAbs) maxDdAbs = ddAbs;
      if (ddPct > maxDdPct) maxDdPct = ddPct;
      if (captureCurve) curve.push(round(equity, 2));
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
    medianDrawdownPct: round(percentile(ddPcts, 0.5), 2),
    medianDrawdownAbs: round(percentile(ddAbsList, 0.5), 2),
    p95DrawdownPct: round(percentile(ddPcts, confidenceLevel), 2),
    p95DrawdownAbs: round(percentile(ddAbsList, confidenceLevel), 2),
    worstDrawdownPct: round(ddPcts[ddPcts.length - 1] ?? 0, 2),
    worstDrawdownAbs: round(ddAbsList[ddAbsList.length - 1] ?? 0, 2),
    medianFinalEquity: round(percentile(finalEquities, 0.5), 2),
    p05FinalEquity: round(percentile(finalEquities, 1 - confidenceLevel), 2),
    p95FinalEquity: round(percentile(finalEquities, confidenceLevel), 2),
    sampleCurves,
  };
}

export function calculateQuantMetrics(
  trades: QuantTrade[],
  config: QuantMetricsConfig = {},
): QuantMetricsReport {
  const initialEquity =
    typeof config.initialEquity === 'number' && config.initialEquity > 0
      ? config.initialEquity
      : DEFAULT_INITIAL_EQUITY;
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
    initialEquity,
  );
  const { maxDrawdownAbs, maxDrawdownPct } = calculateMaxDrawdown(equityCurve);
  const returns = extractPeriodicReturns(equityCurve);
  const sharpeRatio = calculateSharpeRatio(returns, riskFreeRateAnnual, periodsPerYear);
  const sortinoRatio = calculateSortinoRatio(returns, riskFreeRateAnnual, periodsPerYear);
  const monteCarlo = runMonteCarloSimulation(trades, initialEquity, {
    iterations: config.monteCarloIterations ?? DEFAULT_MC_ITERATIONS,
    seed: config.monteCarloSeed ?? 42,
    confidenceLevel: DEFAULT_CONFIDENCE,
  });

  return {
    totalTrades: trades.length,
    winningTrades,
    losingTrades,
    breakevenTrades,
    winRatePct,
    grossProfit,
    grossLoss,
    totalCosts: round(totalCosts, 2),
    netProfit: round(netProfit, 2),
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
    initialEquity: round(initialEquity, 2),
    finalEquity: round(finalEquity, 2),
    returnPct: round(((finalEquity - initialEquity) / initialEquity) * 100, 2),
    equityCurve,
    monteCarlo,
  };
}

/**
 * Extracts closed trades with realized PnL from workspace/Capital.com transaction history.
 */
export function transactionsToQuantTrades(transactions: RawTransactionLike[]): QuantTrade[] {
  const closed: QuantTrade[] = [];
  for (const tx of transactions) {
    if (typeof tx.pnl !== 'number' || !Number.isFinite(tx.pnl)) continue;
    const isBuySide =
      tx.type.toUpperCase().includes('BUY') ||
      tx.type.toUpperCase().includes('COMPRA') ||
      tx.type.toUpperCase().includes('COVER');
    const costs = Number.isFinite(tx.fee) && tx.fee >= 0 ? tx.fee : 0;
    const grossPnl = tx.pnl + costs;
    const tsIso =
      typeof tx.timestamp === 'number'
        ? new Date(tx.timestamp).toISOString()
        : String(tx.timestamp);
    closed.push({
      id: tx.id,
      symbol: tx.symbol,
      side: isBuySide ? 'BUY' : 'SELL',
      quantity: Math.abs(tx.quantity),
      entryPrice: tx.price,
      exitPrice: tx.price,
      grossPnl: round(grossPnl, 4),
      costs: round(costs, 4),
      netPnl: round(tx.pnl, 4),
      timestamp: tsIso,
    });
  }
  return closed.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
}

/**
 * Sample trades clearly flagged as demo preview data when real closed trades are insufficient.
 */
export const DEMO_SAMPLE_TRADES: QuantTrade[] = [
  { id: 'sim-1', symbol: 'EUR/USD', side: 'BUY', quantity: 1000, entryPrice: 1.082, exitPrice: 1.0855, grossPnl: 3.5, costs: 0.3, netPnl: 3.2, spreadPct: 0.02, timestamp: '2026-11-01T10:15:00Z' },
  { id: 'sim-2', symbol: 'GBP/USD', side: 'SELL', quantity: 1000, entryPrice: 1.269, exitPrice: 1.271, grossPnl: -2.0, costs: 0.35, netPnl: -2.35, spreadPct: 0.03, timestamp: '2026-11-02T14:20:00Z' },
  { id: 'sim-3', symbol: 'USD/JPY', side: 'BUY', quantity: 1000, entryPrice: 152.1, exitPrice: 152.9, grossPnl: 5.2, costs: 0.4, netPnl: 4.8, spreadPct: 0.02, timestamp: '2026-11-03T09:40:00Z' },
  { id: 'sim-4', symbol: 'XAU/USD', side: 'BUY', quantity: 1, entryPrice: 2678.0, exitPrice: 2684.5, grossPnl: 6.5, costs: 0.65, netPnl: 5.85, spreadPct: 0.04, timestamp: '2026-11-04T16:10:00Z' },
  { id: 'sim-5', symbol: 'EUR/USD', side: 'SELL', quantity: 1000, entryPrice: 1.089, exitPrice: 1.0908, grossPnl: -1.8, costs: 0.3, netPnl: -2.1, spreadPct: 0.02, timestamp: '2026-11-05T11:05:00Z' },
  { id: 'sim-6', symbol: 'GBP/USD', side: 'BUY', quantity: 1000, entryPrice: 1.264, exitPrice: 1.2682, grossPnl: 4.2, costs: 0.35, netPnl: 3.85, spreadPct: 0.03, timestamp: '2026-11-06T13:30:00Z' },
  { id: 'sim-7', symbol: 'USD/JPY', side: 'SELL', quantity: 1000, entryPrice: 153.4, exitPrice: 153.68, grossPnl: -1.9, costs: 0.35, netPnl: -2.25, spreadPct: 0.02, timestamp: '2026-11-07T08:50:00Z' },
  { id: 'sim-8', symbol: 'XAU/USD', side: 'SELL', quantity: 1, entryPrice: 2691.0, exitPrice: 2686.0, grossPnl: 5.0, costs: 0.65, netPnl: 4.35, spreadPct: 0.04, timestamp: '2026-11-08T15:00:00Z' },
  { id: 'sim-9', symbol: 'EUR/USD', side: 'BUY', quantity: 1000, entryPrice: 1.081, exitPrice: 1.0838, grossPnl: 2.8, costs: 0.3, netPnl: 2.5, spreadPct: 0.02, timestamp: '2026-11-09T10:00:00Z' },
  { id: 'sim-10', symbol: 'GBP/USD', side: 'SELL', quantity: 1000, entryPrice: 1.272, exitPrice: 1.2742, grossPnl: -2.2, costs: 0.35, netPnl: -2.55, spreadPct: 0.03, timestamp: '2026-11-10T17:15:00Z' },
  { id: 'sim-11', symbol: 'USD/JPY', side: 'BUY', quantity: 1000, entryPrice: 151.8, exitPrice: 152.55, grossPnl: 4.9, costs: 0.4, netPnl: 4.5, spreadPct: 0.02, timestamp: '2026-11-11T12:20:00Z' },
  { id: 'sim-12', symbol: 'XAU/USD', side: 'BUY', quantity: 1, entryPrice: 2672.0, exitPrice: 2670.3, grossPnl: -1.7, costs: 0.65, netPnl: -2.35, spreadPct: 0.04, timestamp: '2026-11-12T14:45:00Z' },
  { id: 'sim-13', symbol: 'EUR/USD', side: 'BUY', quantity: 1000, entryPrice: 1.079, exitPrice: 1.0842, grossPnl: 5.2, costs: 0.3, netPnl: 4.9, spreadPct: 0.02, timestamp: '2026-11-13T09:10:00Z' },
  { id: 'sim-14', symbol: 'GBP/USD', side: 'BUY', quantity: 1000, entryPrice: 1.261, exitPrice: 1.2649, grossPnl: 3.9, costs: 0.35, netPnl: 3.55, spreadPct: 0.03, timestamp: '2026-11-14T11:55:00Z' },
  { id: 'sim-15', symbol: 'USD/JPY', side: 'SELL', quantity: 1000, entryPrice: 154.0, exitPrice: 153.45, grossPnl: 3.6, costs: 0.35, netPnl: 3.25, spreadPct: 0.02, timestamp: '2026-11-15T16:30:00Z' },
  { id: 'sim-16', symbol: 'XAU/USD', side: 'BUY', quantity: 1, entryPrice: 2681.0, exitPrice: 2688.2, grossPnl: 7.2, costs: 0.65, netPnl: 6.55, spreadPct: 0.04, timestamp: '2026-11-16T13:15:00Z' },
  { id: 'sim-17', symbol: 'EUR/USD', side: 'SELL', quantity: 1000, entryPrice: 1.088, exitPrice: 1.0894, grossPnl: -1.4, costs: 0.3, netPnl: -1.7, spreadPct: 0.02, timestamp: '2026-11-17T10:35:00Z' },
  { id: 'sim-18', symbol: 'GBP/USD', side: 'SELL', quantity: 1000, entryPrice: 1.275, exitPrice: 1.2705, grossPnl: 4.5, costs: 0.35, netPnl: 4.15, spreadPct: 0.03, timestamp: '2026-11-18T15:25:00Z' },
];
