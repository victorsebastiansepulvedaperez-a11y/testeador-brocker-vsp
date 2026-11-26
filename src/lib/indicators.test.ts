import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateBollingerBands,
  calculateEMA,
  calculateMACD,
  calculateRSI,
  calculateSMA,
  computeTechnicalSnapshot,
} from './indicators';
import type { Candle } from './types';

test('calculateSMA computes exact moving average', () => {
  const sma = calculateSMA([10, 20, 30, 40, 50], 3);
  assert.deepEqual(sma, [null, null, 20, 30, 40]);
});

test('calculateEMA produces monotonic values on uptrend', () => {
  const prices = [10, 11, 12, 13, 14, 15, 16, 17];
  const ema = calculateEMA(prices, 3);
  assert.equal(ema[0], null);
  assert.equal(ema[1], null);
  assert.ok(ema[2] !== null && ema[7] !== null && ema[7]! > ema[2]!);
});

test('calculateRSI stays within 0..100 bounds and detects overbought/oversold', () => {
  const uptrend = Array.from({ length: 30 }, (_, i) => 100 + i * 2);
  const rsiUp = calculateRSI(uptrend, 14);
  assert.ok(rsiUp[29] !== null && rsiUp[29]! >= 90);

  const downtrend = Array.from({ length: 30 }, (_, i) => 200 - i * 2);
  const rsiDown = calculateRSI(downtrend, 14);
  assert.ok(rsiDown[29] !== null && rsiDown[29]! <= 10);
});

test('calculateMACD returns aligned macd, signal, and histogram arrays', () => {
  const closes = Array.from({ length: 60 }, (_, i) => 100 + Math.sin(i / 4) * 5 + i * 0.4);
  const macd = calculateMACD(closes);
  assert.equal(macd.macd.length, 60);
  assert.equal(macd.signal.length, 60);
  assert.equal(macd.histogram.length, 60);
  assert.ok(macd.histogram[59] !== null);
});

test('calculateBollingerBands orders upper >= middle >= lower', () => {
  const closes = Array.from({ length: 30 }, (_, i) => 50 + Math.cos(i) * 3);
  const bb = calculateBollingerBands(closes, 20, 2);
  const last = bb[29];
  assert.ok(last.upper !== null && last.middle !== null && last.lower !== null);
  assert.ok(last.upper! >= last.middle! && last.middle! >= last.lower!);
});

test('computeTechnicalSnapshot generates actionable levels with positive risk-reward', () => {
  const candles: Candle[] = Array.from({ length: 70 }, (_, i) => {
    const wave = i % 2 === 0 ? 1.2 : -0.7;
    const base = 100 + i * 0.25 + wave;
    return {
      time: 1700000000000 + i * 3600_000,
      open: base - 0.4,
      high: base + 1.1,
      low: base - 1.0,
      close: base,
      volume: 10000 + i * 100,
    };
  });
  const snap = computeTechnicalSnapshot(candles);
  assert.equal(snap.trend, 'Alcista');
  assert.equal(snap.action, 'COMPRAR');
  assert.ok(snap.suggestedTakeProfit > snap.suggestedEntry);
  assert.ok(snap.suggestedStopLoss < snap.suggestedEntry);
  assert.ok(snap.reasons.length > 0);
});
