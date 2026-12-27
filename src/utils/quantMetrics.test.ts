import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEMO_SAMPLE_TRADES,
  buildEquityCurve,
  calculateExpectancy,
  calculateMaxDrawdown,
  calculateProfitFactor,
  calculateQuantMetrics,
  calculateSharpeRatio,
  calculateSortinoRatio,
  calculateWinRate,
  runMonteCarloSimulation,
  transactionsToQuantTrades,
  type QuantTrade,
} from './quantMetrics';

const SAMPLE_TRADES: QuantTrade[] = [
  { id: '1', symbol: 'EUR/USD', side: 'BUY', quantity: 1000, entryPrice: 1.08, exitPrice: 1.09, grossPnl: 110, costs: 10, netPnl: 100, timestamp: '2026-01-01T10:00:00Z' },
  { id: '2', symbol: 'EUR/USD', side: 'BUY', quantity: 1000, entryPrice: 1.09, exitPrice: 1.085, grossPnl: -40, costs: 10, netPnl: -50, timestamp: '2026-01-02T10:00:00Z' },
  { id: '3', symbol: 'GBP/USD', side: 'SELL', quantity: 1000, entryPrice: 1.27, exitPrice: 1.26, grossPnl: 160, costs: 10, netPnl: 150, timestamp: '2026-01-03T10:00:00Z' },
  { id: '4', symbol: 'USD/JPY', side: 'BUY', quantity: 1000, entryPrice: 152, exitPrice: 151.5, grossPnl: -90, costs: 10, netPnl: -100, timestamp: '2026-01-04T10:00:00Z' },
];

test('handles empty trade history cleanly', () => {
  const report = calculateQuantMetrics([], { initialEquity: 5000 });
  assert.equal(report.totalTrades, 0);
  assert.equal(report.winRatePct, 0);
  assert.equal(report.profitFactor, 0);
  assert.equal(report.expectancy, 0);
  assert.equal(report.maxDrawdownAbs, 0);
  assert.equal(report.maxDrawdownPct, 0);
  assert.equal(report.sharpeRatio, 0);
  assert.equal(report.sortinoRatio, 0);
  assert.equal(report.finalEquity, 5000);
});

test('computes Win Rate, Profit Factor, Expectancy, and MDD accurately', () => {
  const wr = calculateWinRate(SAMPLE_TRADES);
  assert.equal(wr.winningTrades, 2);
  assert.equal(wr.losingTrades, 2);
  assert.equal(wr.winRatePct, 50);

  const pf = calculateProfitFactor(SAMPLE_TRADES);
  assert.equal(pf.grossProfit, 250);
  assert.equal(pf.grossLoss, 150);
  assert.equal(pf.profitFactor, 1.67);

  const exp = calculateExpectancy(SAMPLE_TRADES, 1000);
  // (0.5 * 125) - (0.5 * 75) = 25
  assert.equal(exp.expectancy, 25);
  assert.equal(exp.averageWin, 125);
  assert.equal(exp.averageLoss, 75);

  const curve = buildEquityCurve(SAMPLE_TRADES, 1000);
  // Equity: 1000 -> 1100 -> 1050 -> 1200 -> 1100
  assert.equal(curve[curve.length - 1].equity, 1100);
  const mdd = calculateMaxDrawdown(curve);
  // Peak 1200 -> trough 1100 => abs 100, pct 8.33%
  assert.equal(mdd.maxDrawdownAbs, 100);
  assert.equal(mdd.maxDrawdownPct, 8.33);
});

test('computes annualized Sharpe and Sortino ratios', () => {
  const returns = [0.02, -0.005, 0.015, 0.01, -0.002];
  const sharpe = calculateSharpeRatio(returns, 0, 252);
  const sortino = calculateSortinoRatio(returns, 0, 252);
  assert.ok(sharpe > 0, `expected positive sharpe, got ${sharpe}`);
  assert.ok(sortino > sharpe, `expected sortino (${sortino}) > sharpe (${sharpe}) when downside is mild`);
});

test('runs deterministic Monte Carlo simulation with 500 iterations', () => {
  const a = runMonteCarloSimulation(DEMO_SAMPLE_TRADES, 1000, { iterations: 500, seed: 123 });
  const b = runMonteCarloSimulation(DEMO_SAMPLE_TRADES, 1000, { iterations: 500, seed: 123 });
  assert.deepEqual(a, b);
  assert.equal(a.iterations, 500);
  assert.ok(a.p95DrawdownPct >= a.medianDrawdownPct);
  assert.ok(a.worstDrawdownPct >= a.p95DrawdownPct);
  assert.ok(a.sampleCurves.length > 0);
});

test('converts numeric-timestamp workspace transactions into QuantTrades', () => {
  const txs = [
    { id: '1', symbol: 'EUR/USD', type: 'COMPRA', quantity: 100, price: 1.08, fee: 0, timestamp: Date.now() },
    { id: '2', symbol: 'EUR/USD', type: 'VENTA', quantity: 100, price: 1.09, fee: 0.5, pnl: 4.5, timestamp: Date.now() },
  ];
  const trades = transactionsToQuantTrades(txs);
  assert.equal(trades.length, 1);
  assert.equal(trades[0].netPnl, 4.5);
  assert.equal(trades[0].grossPnl, 5.0);
  assert.equal(trades[0].costs, 0.5);
});
