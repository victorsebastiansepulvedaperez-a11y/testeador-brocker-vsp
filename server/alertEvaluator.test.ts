import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateAlertCondition } from './alertEvaluator';
import type { Asset, Candle, MarketAlert } from '../src/lib/types';

const sampleAsset: Asset = {
  symbol: 'NVDA',
  name: 'NVIDIA Corp.',
  category: 'Acciones',
  exchange: 'NASDAQ',
  dataSource: 'Simulador',
  price: 152.5,
  open24h: 145,
  high24h: 153,
  low24h: 144,
  volume24h: 100000,
  changePct: 5.17,
  decimals: 2,
  currency: 'USD',
};

const sampleCandles: Candle[] = Array.from({ length: 40 }, (_, i) => ({
  time: 1700000000000 + i * 3600_000,
  open: 120 + i * 0.8,
  high: 122 + i * 0.8,
  low: 119 + i * 0.8,
  close: 121 + i * 0.8,
  volume: 10000,
}));

test('evaluateAlertCondition triggers PRICE ABOVE alert accurately', () => {
  const alert: MarketAlert = {
    id: 'a1',
    symbol: 'NVDA',
    indicator: 'PRICE',
    operator: 'ABOVE',
    threshold: 150,
    active: true,
    triggeredCount: 0,
    createdAt: Date.now() - 10000,
    channel: 'App + Push',
  };
  const res = evaluateAlertCondition(alert, sampleAsset, sampleCandles);
  assert.equal(res.triggered, true);
  assert.ok(res.reason?.includes('NVDA'));
});

test('evaluateAlertCondition respects inactive alerts and cooldown window', () => {
  const alert: MarketAlert = {
    id: 'a2',
    symbol: 'NVDA',
    indicator: 'PRICE',
    operator: 'ABOVE',
    threshold: 150,
    active: false,
    triggeredCount: 0,
    createdAt: Date.now() - 10000,
    channel: 'App + Push',
  };
  assert.equal(evaluateAlertCondition(alert, sampleAsset, sampleCandles).triggered, false);

  const recentAlert: MarketAlert = {
    ...alert,
    active: true,
    lastTriggeredAt: Date.now() - 5_000,
  };
  assert.equal(evaluateAlertCondition(recentAlert, sampleAsset, sampleCandles).triggered, false);
});
