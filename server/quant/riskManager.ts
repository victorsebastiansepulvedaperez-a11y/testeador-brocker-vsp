import {
  DEFAULT_RISK_MANAGER_CONFIG,
  type CircuitBreakerStatus,
  type PreTradeDecision,
  type PreTradeOrderRequest,
  type RiskManagerConfig,
} from './types.js';

function round(value: number, decimals = 6): number {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function sanitizeRiskManagerConfig(
  input?: Partial<RiskManagerConfig> | null,
): RiskManagerConfig {
  const base = DEFAULT_RISK_MANAGER_CONFIG;
  return {
    maxRiskPerTradePct: clamp(
      Number.isFinite(input?.maxRiskPerTradePct)
        ? Number(input?.maxRiskPerTradePct)
        : base.maxRiskPerTradePct,
      0.1,
      10,
    ),
    maxSpreadPct: clamp(
      Number.isFinite(input?.maxSpreadPct) ? Number(input?.maxSpreadPct) : base.maxSpreadPct,
      0.01,
      5,
    ),
    maxVolatilityPct: clamp(
      Number.isFinite(input?.maxVolatilityPct)
        ? Number(input?.maxVolatilityPct)
        : base.maxVolatilityPct,
      0.1,
      25,
    ),
    maxDailyLossPct: clamp(
      Number.isFinite(input?.maxDailyLossPct)
        ? Number(input?.maxDailyLossPct)
        : base.maxDailyLossPct,
      0.25,
      25,
    ),
    dynamicSizingEnabled:
      typeof input?.dynamicSizingEnabled === 'boolean'
        ? input.dynamicSizingEnabled
        : base.dynamicSizingEnabled,
    defaultStopLossPct: clamp(
      Number.isFinite(input?.defaultStopLossPct)
        ? Number(input?.defaultStopLossPct)
        : base.defaultStopLossPct,
      0.1,
      20,
    ),
  };
}

/**
 * Pure pre-trade risk engine enforcing:
 *  1. Dynamic position sizing by risk % and SL distance (or ATR volatility fallback).
 *  2. Spread & volatility filtering.
 *  3. Daily realized loss circuit breaker.
 */
export class RiskManager {
  private readonly config: RiskManagerConfig;

  constructor(config?: Partial<RiskManagerConfig>) {
    this.config = sanitizeRiskManagerConfig(config);
  }

  getConfig(): RiskManagerConfig {
    return { ...this.config };
  }

  /**
   * Computes exact lot/unit size so potential loss at Stop-Loss equals equity * maxRiskPerTradePct%.
   */
  calculateDynamicPositionSize(params: {
    accountEquity: number;
    referencePrice: number;
    stopLossPrice?: number;
    atr?: number;
    minDealSize?: number;
    stepSize?: number;
  }): {
    recommendedQuantity: number;
    estimatedRiskUsd: number;
    stopLossDistance: number;
    sizingMethod: 'STOP_LOSS' | 'ATR' | 'DEFAULT_PCT';
  } {
    const equity = Math.max(0, params.accountEquity);
    const price = Math.max(0.000001, params.referencePrice);
    const maxRiskUsd = equity * (this.config.maxRiskPerTradePct / 100);

    let stopLossDistance = 0;
    let sizingMethod: 'STOP_LOSS' | 'ATR' | 'DEFAULT_PCT' = 'DEFAULT_PCT';

    if (
      typeof params.stopLossPrice === 'number' &&
      Number.isFinite(params.stopLossPrice) &&
      params.stopLossPrice > 0 &&
      Math.abs(price - params.stopLossPrice) > 0
    ) {
      stopLossDistance = Math.abs(price - params.stopLossPrice);
      sizingMethod = 'STOP_LOSS';
    } else if (typeof params.atr === 'number' && Number.isFinite(params.atr) && params.atr > 0) {
      // Standard 1.5x ATR stop distance when no explicit stop price is given.
      stopLossDistance = params.atr * 1.5;
      sizingMethod = 'ATR';
    } else {
      stopLossDistance = price * (this.config.defaultStopLossPct / 100);
      sizingMethod = 'DEFAULT_PCT';
    }

    const rawQty = stopLossDistance > 0 && maxRiskUsd > 0 ? maxRiskUsd / stopLossDistance : 0;
    const minDealSize =
      typeof params.minDealSize === 'number' && params.minDealSize > 0 ? params.minDealSize : 0.0001;
    const stepSize = typeof params.stepSize === 'number' && params.stepSize > 0 ? params.stepSize : 0;

    let recommendedQuantity = rawQty;
    if (stepSize > 0) {
      recommendedQuantity = Math.floor(rawQty / stepSize) * stepSize;
    }
    recommendedQuantity = round(Math.max(0, recommendedQuantity), 6);
    if (recommendedQuantity > 0 && recommendedQuantity < minDealSize && maxRiskUsd >= minDealSize * stopLossDistance) {
      recommendedQuantity = minDealSize;
    }

    return {
      recommendedQuantity,
      estimatedRiskUsd: round(recommendedQuantity * stopLossDistance, 2),
      stopLossDistance: round(stopLossDistance, 6),
      sizingMethod,
    };
  }

  checkSpreadAndVolatility(params: {
    referencePrice: number;
    bid?: number;
    offer?: number;
    spread?: number;
    atr?: number;
  }): {
    spread: number;
    spreadPct: number;
    volatilityPct: number | null;
    passed: boolean;
    reasons: string[];
  } {
    const reasons: string[] = [];
    const price = Math.max(0.000001, params.referencePrice);

    let spread = 0;
    if (typeof params.spread === 'number' && Number.isFinite(params.spread) && params.spread >= 0) {
      spread = params.spread;
    } else if (
      typeof params.bid === 'number' &&
      typeof params.offer === 'number' &&
      Number.isFinite(params.bid) &&
      Number.isFinite(params.offer) &&
      params.offer >= params.bid
    ) {
      spread = params.offer - params.bid;
    }

    const spreadPct = (spread / price) * 100;
    if (spreadPct > this.config.maxSpreadPct) {
      reasons.push(
        `Spread excesivo: ${spreadPct.toFixed(3)}% supera el máximo permitido (${this.config.maxSpreadPct.toFixed(2)}%).`,
      );
    }

    let volatilityPct: number | null = null;
    if (typeof params.atr === 'number' && Number.isFinite(params.atr) && params.atr >= 0) {
      volatilityPct = (params.atr / price) * 100;
      if (volatilityPct > this.config.maxVolatilityPct) {
        reasons.push(
          `Volatilidad ATR extrema: ${volatilityPct.toFixed(2)}% supera el umbral (${this.config.maxVolatilityPct.toFixed(2)}%).`,
        );
      }
    }

    return {
      spread: round(spread, 6),
      spreadPct: round(spreadPct, 4),
      volatilityPct: volatilityPct === null ? null : round(volatilityPct, 4),
      passed: reasons.length === 0,
      reasons,
    };
  }

  evaluateDailyCircuitBreaker(
    dailyRealizedPnl: number,
    accountEquity: number,
    now: Date = new Date(),
  ): CircuitBreakerStatus {
    const dateKey = now.toISOString().slice(0, 10);
    const equity = Math.max(0, accountEquity);
    const maxDailyLossUsd = equity * (this.config.maxDailyLossPct / 100);
    const realizedLoss = dailyRealizedPnl < 0 ? Math.abs(dailyRealizedPnl) : 0;
    const dailyLossPct = equity > 0 ? (realizedLoss / equity) * 100 : 0;
    const remainingBufferUsd = Math.max(0, maxDailyLossUsd - realizedLoss);
    const tripped = maxDailyLossUsd > 0 && realizedLoss >= maxDailyLossUsd;

    return {
      state: tripped ? 'TRIPPED' : 'OPEN',
      dateKey,
      dailyRealizedPnl: round(dailyRealizedPnl, 2),
      dailyLossPct: round(dailyLossPct, 2),
      maxDailyLossPct: this.config.maxDailyLossPct,
      maxDailyLossUsd: round(maxDailyLossUsd, 2),
      remainingBufferUsd: round(remainingBufferUsd, 2),
      reason: tripped
        ? `Circuit Breaker diario activado: pérdida realizada -$${realizedLoss.toFixed(2)} (${dailyLossPct.toFixed(2)}%) alcanzó el límite de ${this.config.maxDailyLossPct.toFixed(2)}% ($${maxDailyLossUsd.toFixed(2)}).`
        : undefined,
    };
  }

  validatePreTrade(request: PreTradeOrderRequest, now: Date = new Date()): PreTradeDecision {
    const reasons: string[] = [];
    const circuitBreaker = this.evaluateDailyCircuitBreaker(
      request.dailyRealizedPnl,
      request.accountEquity,
      now,
    );

    const isOpeningRisk = request.side === 'BUY' || request.side === 'SHORT';

    // Always allow protective closing orders (SELL/COVER) even when the daily breaker trips.
    if (isOpeningRisk && circuitBreaker.state === 'TRIPPED' && circuitBreaker.reason) {
      reasons.push(circuitBreaker.reason);
    }

    const marketCheck = this.checkSpreadAndVolatility({
      referencePrice: request.referencePrice,
      bid: request.bid,
      offer: request.offer,
      spread: request.spread,
      atr: request.atr,
    });
    if (isOpeningRisk && !marketCheck.passed) {
      reasons.push(...marketCheck.reasons);
    }

    const sizing = this.calculateDynamicPositionSize({
      accountEquity: request.accountEquity,
      referencePrice: request.referencePrice,
      stopLossPrice: request.stopLossPrice,
      atr: request.atr,
      minDealSize: request.minDealSize,
      stepSize: request.stepSize,
    });

    const finalQuantity =
      isOpeningRisk && this.config.dynamicSizingEnabled && sizing.recommendedQuantity > 0
        ? sizing.recommendedQuantity
        : request.requestedQuantity;

    if (!Number.isFinite(finalQuantity) || finalQuantity <= 0) {
      reasons.push('Cantidad de operación inválida tras validación de tamaño de posición.');
    }

    const estimatedRiskUsd = round(finalQuantity * sizing.stopLossDistance, 2);
    if (
      isOpeningRisk &&
      request.accountEquity > 0 &&
      !this.config.dynamicSizingEnabled &&
      request.source === 'AUTO'
    ) {
      const notionalMaxRisk = request.accountEquity * (this.config.maxRiskPerTradePct / 100);
      // Note: allow small fixed-dollar trades when equity is tiny by only flagging extreme excess
      if (estimatedRiskUsd > Math.max(notionalMaxRisk * 3, 5)) {
        reasons.push(
          `Riesgo estimado ($${estimatedRiskUsd.toFixed(2)}) excede el límite de seguridad del Risk Manager para orden automática.`,
        );
      }
    }

    return {
      allowed: reasons.length === 0,
      reasons,
      requestedQuantity: round(request.requestedQuantity, 6),
      recommendedQuantity: sizing.recommendedQuantity,
      finalQuantity: round(finalQuantity, 6),
      estimatedRiskUsd,
      stopLossDistance: sizing.stopLossDistance,
      spread: marketCheck.spread,
      spreadPct: marketCheck.spreadPct,
      volatilityPct: marketCheck.volatilityPct,
      circuitBreaker,
      sizingMethod: sizing.sizingMethod,
    };
  }
}

/**
 * Sums realized PnL for the current UTC day from workspace/Capital.com transactions.
 */
export function computeDailyRealizedPnl(
  transactions: Array<{ timestamp: string | number; pnl?: number }>,
  now: Date = new Date(),
): number {
  const todayKey = now.toISOString().slice(0, 10);
  let sum = 0;
  for (const tx of transactions) {
    if (typeof tx.pnl !== 'number' || !Number.isFinite(tx.pnl)) continue;
    const iso =
      typeof tx.timestamp === 'number'
        ? new Date(tx.timestamp).toISOString()
        : typeof tx.timestamp === 'string'
          ? tx.timestamp
          : '';
    if (iso.slice(0, 10) === todayKey) {
      sum += tx.pnl;
    }
  }
  return round(sum, 2);
}
