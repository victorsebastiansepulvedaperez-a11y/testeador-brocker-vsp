import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_TRADING_RULES,
  evaluatePositionRiskGuard,
  evaluateTradingSchedule,
  sanitizeTradingRules,
} from './riskEngine';

test('evaluateTradingSchedule enforces 06:00 to 10:00 AM window strictly in configured timezone', () => {
  const rules = sanitizeTradingRules({
    scheduleEnabled: true,
    startTime: '06:00',
    endTime: '10:00',
    timezone: 'UTC',
  });

  // 05:59 UTC -> blocked
  assert.equal(evaluateTradingSchedule(rules, Date.UTC(2026, 11, 5, 5, 59, 0)).canOpenNewTrades, false);
  // 06:00 UTC -> allowed
  assert.equal(evaluateTradingSchedule(rules, Date.UTC(2026, 11, 5, 6, 0, 0)).canOpenNewTrades, true);
  // 09:59 UTC -> allowed
  assert.equal(evaluateTradingSchedule(rules, Date.UTC(2026, 11, 5, 9, 59, 0)).canOpenNewTrades, true);
  // 10:00 UTC -> cutoff reached, blocked
  assert.equal(evaluateTradingSchedule(rules, Date.UTC(2026, 11, 5, 10, 0, 0)).canOpenNewTrades, false);

  // Disabled for testing -> always allowed
  const disabled = { ...rules, scheduleEnabled: false };
  assert.equal(evaluateTradingSchedule(disabled, Date.UTC(2026, 11, 5, 15, 0, 0)).canOpenNewTrades, true);
});

test('evaluatePositionRiskGuard cuts at +$1 TP and -$1 SL when fixedDollarRuleEnabled is true', () => {
  const rules = { ...DEFAULT_TRADING_RULES, fixedDollarRuleEnabled: true };

  const tpHit = evaluatePositionRiskGuard(
    {
      id: 'deal-1',
      symbol: 'EUR/USD',
      side: 'BUY',
      entryPrice: 1.08,
      currentPrice: 1.082,
      quantity: 500,
      uplUsd: 1.05,
      stopLoss: 1.06,
      takeProfit: 1.12,
      decimals: 4,
    },
    rules,
  );
  assert.equal(tpHit.shouldClose, true);
  assert.equal(tpHit.triggerType, 'FIXED_DOLLAR_TP');

  const slHit = evaluatePositionRiskGuard(
    {
      id: 'deal-2',
      symbol: 'EUR/USD',
      side: 'BUY',
      entryPrice: 1.08,
      currentPrice: 1.078,
      quantity: 500,
      uplUsd: -1.02,
      stopLoss: 1.06,
      takeProfit: 1.12,
      decimals: 4,
    },
    rules,
  );
  assert.equal(slHit.shouldClose, true);
  assert.equal(slHit.triggerType, 'FIXED_DOLLAR_SL');
});

test('evaluatePositionRiskGuard arms 2nd Stop-Loss at 50% of TP and closes on 10% pullback when $1 rule is disabled', () => {
  const rules = {
    ...DEFAULT_TRADING_RULES,
    fixedDollarRuleEnabled: false,
    secondStopLossEnabled: true,
    tpActivationPct: 50,
    tpTrailingDropPct: 10,
  };

  // Entry 100, TP 120 (+20 target). Currently at 105 (25% progress, +$5) -> not armed yet, passes $1 safely
  const step1 = evaluatePositionRiskGuard(
    {
      id: 'deal-tp',
      symbol: 'XAU/USD',
      side: 'BUY',
      entryPrice: 100,
      currentPrice: 105,
      quantity: 1,
      uplUsd: 5,
      stopLoss: 90,
      takeProfit: 120,
    },
    rules,
  );
  assert.equal(step1.shouldClose, false);
  assert.equal(step1.secondSlArmed, false);

  // Price reaches halfway to TP: 110 (50% progress, +$10 USD) -> 2nd Stop-Loss arms with floor at $9.00 (10% below $10)
  const step2 = evaluatePositionRiskGuard(
    {
      id: 'deal-tp',
      symbol: 'XAU/USD',
      side: 'BUY',
      entryPrice: 100,
      currentPrice: 110,
      quantity: 1,
      uplUsd: 10,
      stopLoss: 90,
      takeProfit: 120,
      prevPeakUsd: step1.nextPeakUsd,
      prevPeakProgressPct: step1.nextPeakProgressPct,
    },
    rules,
  );
  assert.equal(step2.shouldClose, false);
  assert.equal(step2.secondSlArmed, true);
  assert.equal(step2.secondSlFloorUsd, 9);
  assert.equal(step2.secondSlPrice, 109);

  // Price pulls back 10% from the $10 halfway peak down to $109 (+$9 USD) -> 2nd Stop-Loss triggers!
  const step3 = evaluatePositionRiskGuard(
    {
      id: 'deal-tp',
      symbol: 'XAU/USD',
      side: 'BUY',
      entryPrice: 100,
      currentPrice: 109,
      quantity: 1,
      uplUsd: 9,
      stopLoss: 90,
      takeProfit: 120,
      prevPeakUsd: step2.nextPeakUsd,
      prevPeakProgressPct: step2.nextPeakProgressPct,
    },
    rules,
  );
  assert.equal(step3.shouldClose, true);
  assert.equal(step3.triggerType, 'SECOND_SL_TP');
});

test('evaluatePositionRiskGuard arms 50% Trailing Stop at +$0.50 AND cuts at +$1.00 when fixedDollarRuleEnabled is true', () => {
  const rules = sanitizeTradingRules({
    fixedDollarRuleEnabled: true,
    fixedDollarTakeProfitUsd: 1,
    fixedDollarStopLossUsd: 1,
    secondStopLossEnabled: true,
    tpActivationPct: 50,
    tpTrailingDropPct: 10,
  });

  // Position has a distant chart TP (+$20), current UPL is +$0.52 (52% of $1 target) -> 50% Trailing Stop arms!
  const step1 = evaluatePositionRiskGuard(
    {
      id: 'deal-1usd-trail',
      symbol: 'BTC-USD',
      side: 'BUY',
      entryPrice: 90000,
      currentPrice: 90052,
      quantity: 0.01,
      uplUsd: 0.52,
      stopLoss: 88000,
      takeProfit: 92000,
      prevPeakUsd: 0,
      prevPeakProgressPct: 0,
    },
    rules,
  );
  assert.equal(step1.shouldClose, false);
  assert.equal(step1.secondSlArmed, true);
  assert.equal(step1.secondSlFloorUsd, 0.47);

  // Pulls back 10%+ to +$0.45 -> Trailing stop cuts immediately locking profit!
  const stepPullback = evaluatePositionRiskGuard(
    {
      id: 'deal-1usd-trail',
      symbol: 'BTC-USD',
      side: 'BUY',
      entryPrice: 90000,
      currentPrice: 90045,
      quantity: 0.01,
      uplUsd: 0.45,
      stopLoss: 88000,
      takeProfit: 92000,
      prevPeakUsd: step1.nextPeakUsd,
      prevPeakProgressPct: step1.nextPeakProgressPct,
    },
    rules,
  );
  assert.equal(stepPullback.shouldClose, true);
  assert.equal(stepPullback.triggerType, 'SECOND_SL_TP');

  // Or keeps rising above $1.00 -> Fixed $1 TP cuts immediately!
  const stepDollarCap = evaluatePositionRiskGuard(
    {
      id: 'deal-1usd-trail',
      symbol: 'BTC-USD',
      side: 'BUY',
      entryPrice: 90000,
      currentPrice: 90105,
      quantity: 0.01,
      uplUsd: 1.05,
      stopLoss: 88000,
      takeProfit: 92000,
      prevPeakUsd: step1.nextPeakUsd,
      prevPeakProgressPct: step1.nextPeakProgressPct,
    },
    rules,
  );
  assert.equal(stepDollarCap.shouldClose, true);
  assert.equal(stepDollarCap.triggerType, 'FIXED_DOLLAR_TP');
});

test('sanitizeTradingRules clamps autoTrade parameters safely', () => {
  const sanitized = sanitizeTradingRules({
    autoTradeEnabled: true,
    autoTradeMinConfidence: 85,
    autoTradeAmountUsd: 150,
    autoTradeMaxPositions: 4,
    autoTradeSideMode: 'BUY_ONLY',
    autoTradeScope: 'ALL',
  });
  assert.equal(sanitized.autoTradeEnabled, true);
  assert.equal(sanitized.autoTradeMinConfidence, 85);
  assert.equal(sanitized.autoTradeAmountUsd, 150);
  assert.equal(sanitized.autoTradeMaxPositions, 4);
  assert.equal(sanitized.autoTradeSideMode, 'BUY_ONLY');
  assert.equal(sanitized.autoTradeScope, 'ALL');
  assert.equal(sanitized.maxLossStopEnabled, true);
  assert.equal(sanitized.maxLossStopUsd, 2);
});

test('evaluatePositionRiskGuard cuts immediately at -$2.00 MAX_DOLLAR_SL even when fixedDollarRuleEnabled is false', () => {
  const rules = sanitizeTradingRules({
    fixedDollarRuleEnabled: false,
    maxLossStopEnabled: true,
    maxLossStopUsd: 2,
    secondStopLossEnabled: true,
  });

  // Down -$1.50 (above -$2 limit) and far above chart SL -> hold
  const hold = evaluatePositionRiskGuard(
    {
      id: 'deal-max-sl',
      symbol: 'EURUSD',
      side: 'BUY',
      entryPrice: 1.08,
      currentPrice: 1.0785,
      quantity: 1000,
      uplUsd: -1.5,
      stopLoss: 1.06,
      takeProfit: 1.12,
      decimals: 4,
    },
    rules,
  );
  assert.equal(hold.shouldClose, false);

  // Hits -$2.05 (even before 50% of wide SL) -> cuts immediately via MAX_DOLLAR_SL
  const cut = evaluatePositionRiskGuard(
    {
      id: 'deal-max-sl',
      symbol: 'EURUSD',
      side: 'BUY',
      entryPrice: 1.08,
      currentPrice: 1.0779,
      quantity: 1000,
      uplUsd: -2.05,
      stopLoss: 1.06,
      takeProfit: 1.12,
      decimals: 4,
    },
    rules,
  );
  assert.equal(cut.shouldClose, true);
  assert.equal(cut.triggerType, 'MAX_DOLLAR_SL');
});

test('evaluatePositionRiskGuard lets TP climb to 100% and cuts immediately if it hits 50% and pulls back below 50%', () => {
  const rules = sanitizeTradingRules({
    fixedDollarRuleEnabled: false,
    secondStopLossEnabled: true,
    tpActivationPct: 50,
    tpTrailingDropPct: 10,
  });

  // Entry 100, TP 120 (+$20). Reaches 50% (+$10 at 110) -> armed, let run toward 100%
  const at50 = evaluatePositionRiskGuard(
    {
      id: 'deal-halfway-cut',
      symbol: 'XAU/USD',
      side: 'BUY',
      entryPrice: 100,
      currentPrice: 110,
      quantity: 1,
      uplUsd: 10,
      stopLoss: 90,
      takeProfit: 120,
      prevPeakUsd: 0,
      prevPeakProgressPct: 0,
    },
    rules,
  );
  assert.equal(at50.shouldClose, false);
  assert.equal(at50.secondSlArmed, true);

  // Immediately starts pulling back below 50% (+$9.85, 49.25% progress) -> cuts right away!
  const pullBackBelow50 = evaluatePositionRiskGuard(
    {
      id: 'deal-halfway-cut',
      symbol: 'XAU/USD',
      side: 'BUY',
      entryPrice: 100,
      currentPrice: 109.85,
      quantity: 1,
      uplUsd: 9.85,
      stopLoss: 90,
      takeProfit: 120,
      prevPeakUsd: at50.nextPeakUsd,
      prevPeakProgressPct: at50.nextPeakProgressPct,
    },
    rules,
  );
  assert.equal(pullBackBelow50.shouldClose, true);
  assert.equal(pullBackBelow50.triggerType, 'SECOND_SL_TP');

  // If instead it keeps climbing to 100% (+$20 at 120) -> hits full PRIMARY_TP
  const at100 = evaluatePositionRiskGuard(
    {
      id: 'deal-halfway-cut',
      symbol: 'XAU/USD',
      side: 'BUY',
      entryPrice: 100,
      currentPrice: 120,
      quantity: 1,
      uplUsd: 20,
      stopLoss: 90,
      takeProfit: 120,
      prevPeakUsd: at50.nextPeakUsd,
      prevPeakProgressPct: at50.nextPeakProgressPct,
    },
    rules,
  );
  assert.equal(at100.shouldClose, true);
  assert.equal(at100.triggerType, 'PRIMARY_TP');
});
