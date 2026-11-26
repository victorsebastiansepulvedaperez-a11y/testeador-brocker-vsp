import type { Asset, Candle, MarketAlert } from '../src/lib/types';
import { computeTechnicalSnapshot } from '../src/lib/indicators';

export interface AlertEvaluationResult {
  triggered: boolean;
  reason?: string;
}

export function evaluateAlertCondition(
  alert: MarketAlert,
  asset: Asset,
  candles: Candle[],
): AlertEvaluationResult {
  if (!alert.active || alert.symbol !== asset.symbol) {
    return { triggered: false };
  }

  // Cooldown 45s between repeated triggers for the same alert
  if (alert.lastTriggeredAt && Date.now() - alert.lastTriggeredAt < 45_000) {
    return { triggered: false };
  }

  const snap = computeTechnicalSnapshot(candles);

  if (alert.indicator === 'PRICE') {
    if (alert.operator === 'ABOVE' && asset.price >= alert.threshold) {
      return {
        triggered: true,
        reason: `${asset.symbol} superó ${alert.threshold} (actual: ${asset.price})`,
      };
    }
    if (alert.operator === 'BELOW' && asset.price <= alert.threshold) {
      return {
        triggered: true,
        reason: `${asset.symbol} cayó por debajo de ${alert.threshold} (actual: ${asset.price})`,
      };
    }
  }

  if (alert.indicator === 'RSI' && snap.rsi14 !== null) {
    if (alert.operator === 'BELOW' && snap.rsi14 <= alert.threshold) {
      return {
        triggered: true,
        reason: `${asset.symbol} RSI(14) en ${snap.rsi14.toFixed(1)} (umbral ≤ ${alert.threshold})`,
      };
    }
    if (alert.operator === 'ABOVE' && snap.rsi14 >= alert.threshold) {
      return {
        triggered: true,
        reason: `${asset.symbol} RSI(14) en ${snap.rsi14.toFixed(1)} (umbral ≥ ${alert.threshold})`,
      };
    }
  }

  if (alert.indicator === 'EMA20_CROSS' && snap.ema20 !== null) {
    if (alert.operator === 'CROSS_UP' && asset.price > snap.ema20) {
      return {
        triggered: true,
        reason: `${asset.symbol} cruzó al alza su EMA 20 (${snap.ema20.toFixed(asset.decimals)})`,
      };
    }
    if (alert.operator === 'CROSS_DOWN' && asset.price < snap.ema20) {
      return {
        triggered: true,
        reason: `${asset.symbol} cruzó a la baja su EMA 20 (${snap.ema20.toFixed(asset.decimals)})`,
      };
    }
  }

  if (alert.indicator === 'MACD_CROSS' && snap.macdHistogram !== null) {
    if (alert.operator === 'CROSS_UP' && snap.macdHistogram > 0) {
      return {
        triggered: true,
        reason: `${asset.symbol} generó cruce alcista en histograma MACD`,
      };
    }
    if (alert.operator === 'CROSS_DOWN' && snap.macdHistogram < 0) {
      return {
        triggered: true,
        reason: `${asset.symbol} generó cruce bajista en histograma MACD`,
      };
    }
  }

  if (alert.indicator === 'CHANGE_PCT') {
    if (alert.operator === 'ABOVE' && asset.changePct >= alert.threshold) {
      return {
        triggered: true,
        reason: `${asset.symbol} registra variación diaria de +${asset.changePct}%`,
      };
    }
    if (alert.operator === 'BELOW' && asset.changePct <= alert.threshold) {
      return {
        triggered: true,
        reason: `${asset.symbol} registra variación diaria de ${asset.changePct}%`,
      };
    }
  }

  return { triggered: false };
}
