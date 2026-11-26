import test from 'node:test';
import assert from 'node:assert/strict';
import { MarketEngine } from './marketEngine';

test('MarketEngine.getSignals returns live snapshots for all assets sorted with actionable signals first', () => {
  const engine = new MarketEngine();
  const signals = engine.getSignals('1H');

  assert.ok(signals.length >= 10, 'Expected signals for all tracked assets');

  const rank: Record<string, number> = { COMPRAR: 2, VENDER: 1, MANTENER: 0 };
  for (let i = 1; i < signals.length; i++) {
    const prev = signals[i - 1];
    const curr = signals[i];
    if (rank[prev.action] === rank[curr.action]) {
      assert.ok(prev.confidence >= curr.confidence);
    } else {
      assert.ok(rank[prev.action] > rank[curr.action]);
    }
  }

  for (const sig of signals) {
    assert.ok(sig.suggestedEntry > 0);
    assert.ok(sig.suggestedStopLoss > 0);
    assert.ok(sig.suggestedTakeProfit > 0);
    assert.ok(sig.reasons.length > 0);
  }
});
