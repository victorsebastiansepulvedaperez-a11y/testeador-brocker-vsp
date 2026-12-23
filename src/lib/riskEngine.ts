import type { OrderSide, TradingRulesConfig } from './types';

export const DEFAULT_TRADING_RULES: TradingRulesConfig = {
  scheduleEnabled: true,
  startTime: '06:00',
  endTime: '10:00',
  timezone: 'America/Santiago',
  fixedDollarRuleEnabled: true,
  fixedDollarTakeProfitUsd: 1,
  fixedDollarStopLossUsd: 1,
  maxLossStopEnabled: true,
  maxLossStopUsd: 2,
  secondStopLossEnabled: true,
  tpActivationPct: 50,
  tpTrailingDropPct: 10,
  autoTradeEnabled: false,
  autoTradeMinConfidence: 80,
  autoTradeAmountUsd: 100,
  autoTradeMaxPositions: 3,
  autoTradeSideMode: 'BOTH',
  autoTradeScope: 'FAVORITES',
  autoTradeTargetExchangeId: 'AUTO',
  autoTradeCloseOnOppositeSignal: true,
  autoTradeSignalSource: 'HYBRID',
  quantFilterEnabled: false,
};

export const DEFAULT_FAVORITE_SYMBOLS = ['EUR/USD', 'GBP/USD', 'USD/JPY', 'XAU/USD'];

export function sanitizeTradingRules(
  partial?: Partial<TradingRulesConfig> | null,
): TradingRulesConfig {
  const base = DEFAULT_TRADING_RULES;
  if (!partial) return { ...base };

  const validTime = (val: unknown, fallback: string): string => {
    if (typeof val !== 'string') return fallback;
    const match = val.trim().match(/^(\d{1,2}):(\d{2})$/);
    if (!match) return fallback;
    const h = Number(match[1]);
    const m = Number(match[2]);
    if (h < 0 || h > 23 || m < 0 || m > 59) return fallback;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  };

  let timezone = base.timezone;
  if (typeof partial.timezone === 'string' && partial.timezone.trim()) {
    try {
      new Intl.DateTimeFormat('en-GB', { timeZone: partial.timezone.trim() }).format(new Date());
      timezone = partial.timezone.trim();
    } catch {
      timezone = base.timezone;
    }
  }

  const fixedTp = Number(partial.fixedDollarTakeProfitUsd);
  const fixedSl = Number(partial.fixedDollarStopLossUsd);
  const maxLossAmt = Number(partial.maxLossStopUsd);
  const tpAct = Number(partial.tpActivationPct);
  const tpDrop = Number(partial.tpTrailingDropPct);
  const autoMinConf = Number(partial.autoTradeMinConfidence);
  const autoAmt = Number(partial.autoTradeAmountUsd);
  const autoMaxPos = Number(partial.autoTradeMaxPositions);

  const sideMode =
    partial.autoTradeSideMode === 'BUY_ONLY' ||
    partial.autoTradeSideMode === 'SELL_ONLY' ||
    partial.autoTradeSideMode === 'BOTH'
      ? partial.autoTradeSideMode
      : base.autoTradeSideMode;

  const scope =
    partial.autoTradeScope === 'ALL' || partial.autoTradeScope === 'FAVORITES'
      ? partial.autoTradeScope
      : base.autoTradeScope;

  const signalSource =
    partial.autoTradeSignalSource === 'HYBRID' ||
    partial.autoTradeSignalSource === 'TECHNICAL' ||
    partial.autoTradeSignalSource === 'AI_NEWS'
      ? partial.autoTradeSignalSource
      : base.autoTradeSignalSource;

  const rawTarget =
    typeof partial.autoTradeTargetExchangeId === 'string' && partial.autoTradeTargetExchangeId.trim()
      ? partial.autoTradeTargetExchangeId.trim().slice(0, 64)
      : base.autoTradeTargetExchangeId;
  const targetExchangeId = rawTarget === 'SIMULATOR' ? 'AUTO' : rawTarget;

  return {
    scheduleEnabled:
      typeof partial.scheduleEnabled === 'boolean' ? partial.scheduleEnabled : base.scheduleEnabled,
    startTime: validTime(partial.startTime, base.startTime),
    endTime: validTime(partial.endTime, base.endTime),
    timezone,
    fixedDollarRuleEnabled:
      typeof partial.fixedDollarRuleEnabled === 'boolean'
        ? partial.fixedDollarRuleEnabled
        : base.fixedDollarRuleEnabled,
    fixedDollarTakeProfitUsd:
      Number.isFinite(fixedTp) && fixedTp >= 0.1 && fixedTp <= 100_000
        ? Number(fixedTp.toFixed(2))
        : base.fixedDollarTakeProfitUsd,
    fixedDollarStopLossUsd:
      Number.isFinite(fixedSl) && fixedSl >= 0.1 && fixedSl <= 100_000
        ? Number(fixedSl.toFixed(2))
        : base.fixedDollarStopLossUsd,
    maxLossStopEnabled:
      typeof partial.maxLossStopEnabled === 'boolean'
        ? partial.maxLossStopEnabled
        : base.maxLossStopEnabled,
    maxLossStopUsd:
      Number.isFinite(maxLossAmt) && maxLossAmt >= 0.1 && maxLossAmt <= 100_000
        ? Number(maxLossAmt.toFixed(2))
        : base.maxLossStopUsd,
    secondStopLossEnabled:
      typeof partial.secondStopLossEnabled === 'boolean'
        ? partial.secondStopLossEnabled
        : base.secondStopLossEnabled,
    tpActivationPct:
      Number.isFinite(tpAct) && tpAct >= 10 && tpAct <= 95
        ? Number(tpAct.toFixed(1))
        : base.tpActivationPct,
    tpTrailingDropPct:
      Number.isFinite(tpDrop) && tpDrop >= 1 && tpDrop <= 80
        ? Number(tpDrop.toFixed(1))
        : base.tpTrailingDropPct,
    autoTradeEnabled:
      typeof partial.autoTradeEnabled === 'boolean'
        ? partial.autoTradeEnabled
        : base.autoTradeEnabled,
    autoTradeMinConfidence:
      Number.isFinite(autoMinConf) && autoMinConf >= 50 && autoMinConf <= 99
        ? Math.round(autoMinConf)
        : base.autoTradeMinConfidence,
    autoTradeAmountUsd:
      Number.isFinite(autoAmt) && autoAmt >= 1 && autoAmt <= 100_000
        ? Number(autoAmt.toFixed(2))
        : base.autoTradeAmountUsd,
    autoTradeMaxPositions:
      Number.isFinite(autoMaxPos) && autoMaxPos >= 1 && autoMaxPos <= 10
        ? Math.round(autoMaxPos)
        : base.autoTradeMaxPositions,
    autoTradeSideMode: sideMode,
    autoTradeScope: scope,
    autoTradeTargetExchangeId: targetExchangeId,
    autoTradeCloseOnOppositeSignal:
      typeof partial.autoTradeCloseOnOppositeSignal === 'boolean'
        ? partial.autoTradeCloseOnOppositeSignal
        : base.autoTradeCloseOnOppositeSignal,
    autoTradeSignalSource: signalSource,
    quantFilterEnabled:
      typeof partial.quantFilterEnabled === 'boolean'
        ? partial.quantFilterEnabled
        : base.quantFilterEnabled,
  };
}

function parseMinutes(hhmm: string): number {
  const [hStr, mStr] = hhmm.split(':');
  return Number(hStr) * 60 + Number(mStr);
}

export interface ScheduleEvaluation {
  scheduleEnabled: boolean;
  isWithinWindow: boolean;
  canOpenNewTrades: boolean;
  currentTimeLabel: string;
  windowLabel: string;
  timezone: string;
}

export function evaluateTradingSchedule(
  rules: TradingRulesConfig,
  nowMs = Date.now(),
): ScheduleEvaluation {
  const date = new Date(nowMs);
  let hour = date.getHours();
  let minute = date.getMinutes();
  let second = date.getSeconds();
  let tzUsed = rules.timezone;

  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: rules.timezone,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).formatToParts(date);
    const getPart = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
    hour = getPart('hour') % 24;
    minute = getPart('minute');
    second = getPart('second');
  } catch {
    tzUsed = 'Local';
  }

  const nowMinutes = hour * 60 + minute;
  const startMin = parseMinutes(rules.startTime);
  const endMin = parseMinutes(rules.endTime);

  let isWithinWindow = false;
  if (startMin === endMin) {
    isWithinWindow = true;
  } else if (startMin < endMin) {
    isWithinWindow = nowMinutes >= startMin && nowMinutes < endMin;
  } else {
    isWithinWindow = nowMinutes >= startMin || nowMinutes < endMin;
  }

  const currentTimeLabel = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:${String(second).padStart(2, '0')}`;
  return {
    scheduleEnabled: rules.scheduleEnabled,
    isWithinWindow,
    canOpenNewTrades: !rules.scheduleEnabled || isWithinWindow,
    currentTimeLabel,
    windowLabel: `${rules.startTime} - ${rules.endTime}`,
    timezone: tzUsed,
  };
}

export interface PositionRiskInput {
  id: string;
  symbol: string;
  side: OrderSide;
  entryPrice: number;
  currentPrice: number;
  quantity: number;
  uplUsd: number;
  stopLoss?: number;
  takeProfit?: number;
  decimals?: number;
  prevPeakUsd?: number;
  prevPeakProgressPct?: number;
  fallbackTpTargetUsd?: number;
}

export interface PositionRiskDecision {
  shouldClose: boolean;
  triggerType:
    | 'FIXED_DOLLAR_TP'
    | 'FIXED_DOLLAR_SL'
    | 'MAX_DOLLAR_SL'
    | 'PRIMARY_SL'
    | 'PRIMARY_TP'
    | 'SECOND_SL_TP'
    | null;
  reason: string | null;
  nextPeakUsd: number;
  nextPeakProgressPct: number;
  progressPct: number;
  secondSlArmed: boolean;
  secondSlFloorUsd: number | null;
  secondSlPrice: number | null;
}

export function evaluatePositionRiskGuard(
  pos: PositionRiskInput,
  rules: TradingRulesConfig,
): PositionRiskDecision {
  const decimals = pos.decimals ?? 2;
  const tpTargetUsdFallback = pos.fallbackTpTargetUsd ?? 20;

  let hasPriceTp = false;
  let tpDistance = 0;
  let currentMove = 0;
  let priceProgressPct = 0;

  if (pos.takeProfit && pos.takeProfit > 0 && pos.entryPrice > 0) {
    if (pos.side === 'BUY' && pos.takeProfit > pos.entryPrice) {
      hasPriceTp = true;
      tpDistance = pos.takeProfit - pos.entryPrice;
      currentMove = pos.currentPrice - pos.entryPrice;
    } else if (pos.side === 'SELL' && pos.takeProfit < pos.entryPrice) {
      hasPriceTp = true;
      tpDistance = pos.entryPrice - pos.takeProfit;
      currentMove = pos.entryPrice - pos.currentPrice;
    }
  }

  if (hasPriceTp && tpDistance > 0) {
    priceProgressPct = (currentMove / tpDistance) * 100;
  }

  const dollarProgressPct =
    rules.fixedDollarRuleEnabled && rules.fixedDollarTakeProfitUsd > 0
      ? (pos.uplUsd / rules.fixedDollarTakeProfitUsd) * 100
      : 0;

  // When $1 TP rule is active, reaching 50% of the $1 target (+$0.50) also arms the 50% Trailing Stop!
  const progressPct = rules.fixedDollarRuleEnabled
    ? Math.max(priceProgressPct, dollarProgressPct)
    : hasPriceTp && tpDistance > 0
      ? priceProgressPct
      : tpTargetUsdFallback > 0
        ? (pos.uplUsd / tpTargetUsdFallback) * 100
        : 0;

  const nextPeakUsd = Math.max(pos.prevPeakUsd ?? 0, pos.uplUsd, 0);
  const nextPeakProgressPct = Math.max(pos.prevPeakProgressPct ?? 0, progressPct, 0);

  const dropFactor = 1 - rules.tpTrailingDropPct / 100;
  const secondSlArmed = rules.secondStopLossEnabled && nextPeakProgressPct >= rules.tpActivationPct;
  const secondSlFloorUsd =
    secondSlArmed && nextPeakUsd > 0 ? Number((nextPeakUsd * dropFactor).toFixed(2)) : null;

  let secondSlPrice: number | null = null;
  if (secondSlArmed && hasPriceTp && tpDistance > 0) {
    const lockedPct = nextPeakProgressPct * dropFactor;
    const rawPrice =
      pos.side === 'BUY'
        ? pos.entryPrice + tpDistance * (lockedPct / 100)
        : pos.entryPrice - tpDistance * (lockedPct / 100);
    secondSlPrice = Number(rawPrice.toFixed(decimals));
  }

  // 1. Fixed $1 USD Rule (cuts at +$1 profit or -$1 loss when active)
  if (rules.fixedDollarRuleEnabled) {
    if (pos.uplUsd >= rules.fixedDollarTakeProfitUsd) {
      return {
        shouldClose: true,
        triggerType: 'FIXED_DOLLAR_TP',
        reason: `Take-Profit programado ($${rules.fixedDollarTakeProfitUsd.toFixed(2)} USD) alcanzado en ${pos.symbol}: +$${pos.uplUsd.toFixed(2)} USD.`,
        nextPeakUsd,
        nextPeakProgressPct,
        progressPct,
        secondSlArmed,
        secondSlFloorUsd,
        secondSlPrice,
      };
    }
    if (pos.uplUsd <= -Math.abs(rules.fixedDollarStopLossUsd)) {
      return {
        shouldClose: true,
        triggerType: 'FIXED_DOLLAR_SL',
        reason: `Stop-Loss programado (-$${Math.abs(rules.fixedDollarStopLossUsd).toFixed(2)} USD) ejecutado en ${pos.symbol}: $${pos.uplUsd.toFixed(2)} USD.`,
        nextPeakUsd,
        nextPeakProgressPct,
        progressPct,
        secondSlArmed,
        secondSlFloorUsd,
        secondSlPrice,
      };
    }
  }

  // 1B. Hard Max Dollar Stop-Loss (cuts immediately at e.g. -$2.00 USD even in 100% TP mode, without waiting for 50% SL)
  const maxLossUsd = Math.abs(rules.maxLossStopUsd ?? 2);
  if (rules.maxLossStopEnabled !== false && maxLossUsd > 0 && pos.uplUsd <= -maxLossUsd) {
    return {
      shouldClose: true,
      triggerType: 'MAX_DOLLAR_SL',
      reason: `Stop-Loss máximo (-$${maxLossUsd.toFixed(2)} USD) ejecutado en ${pos.symbol}: $${pos.uplUsd.toFixed(2)} USD (protegido sin esperar caída mayor).`,
      nextPeakUsd,
      nextPeakProgressPct,
      progressPct,
      secondSlArmed,
      secondSlFloorUsd,
      secondSlPrice,
    };
  }

  // 2. Primary Stop-Loss 1 (hard downside guard)
  if (pos.stopLoss && pos.stopLoss > 0) {
    const hitSl =
      pos.side === 'BUY' ? pos.currentPrice <= pos.stopLoss : pos.currentPrice >= pos.stopLoss;
    if (hitSl) {
      return {
        shouldClose: true,
        triggerType: 'PRIMARY_SL',
        reason: `Stop-Loss 1 ejecutado en ${pos.symbol} a $${pos.currentPrice.toFixed(decimals)}.`,
        nextPeakUsd,
        nextPeakProgressPct,
        progressPct,
        secondSlArmed,
        secondSlFloorUsd,
        secondSlPrice,
      };
    }
  }

  // 3. Full Take-Profit reached (100% of chart TP)
  if (hasPriceTp && priceProgressPct >= 100) {
    return {
      shouldClose: true,
      triggerType: 'PRIMARY_TP',
      reason: `Take-Profit completo alcanzado en ${pos.symbol}: +$${pos.uplUsd.toFixed(2)} USD.`,
      nextPeakUsd,
      nextPeakProgressPct,
      progressPct,
      secondSlArmed,
      secondSlFloorUsd,
      secondSlPrice,
    };
  }

  // 4. Trailing Stop at 50% of position/TP:
  //    - Once profit hits >= 50% (tpActivationPct), if it turns down below 50% OR pulls back tpTrailingDropPct from peak
  //      OR risks dropping near $0, close immediately locking positive profit!
  if (secondSlArmed) {
    const lockedProgressPct = nextPeakProgressPct * dropFactor;
    const hitByUsd = secondSlFloorUsd !== null && nextPeakUsd > 0 && pos.uplUsd <= secondSlFloorUsd;
    const hitByPrice =
      hasPriceTp && !rules.fixedDollarRuleEnabled && priceProgressPct <= lockedProgressPct;
    const hitBackBelowHalfway =
      nextPeakProgressPct >= rules.tpActivationPct &&
      progressPct < rules.tpActivationPct &&
      pos.uplUsd < nextPeakUsd;
    const hitZeroGuard =
      nextPeakUsd > 0 && pos.uplUsd <= Math.max(0.05, nextPeakUsd * 0.25);

    if (hitByUsd || hitByPrice || hitBackBelowHalfway || hitZeroGuard) {
      return {
        shouldClose: true,
        triggerType: 'SECOND_SL_TP',
        reason: hitBackBelowHalfway
          ? `Trailing Stop ${rules.tpActivationPct}% ejecutado en ${pos.symbol}: alcanzó ${nextPeakProgressPct.toFixed(0)}% (+$${nextPeakUsd.toFixed(2)}) y comenzó a retroceder bajo ${rules.tpActivationPct}% — cerró en +$${pos.uplUsd.toFixed(2)} USD.`
          : `Trailing Stop ${rules.tpActivationPct}% ejecutado en ${pos.symbol}: aseguró +$${pos.uplUsd.toFixed(2)} USD tras alcanzar ${nextPeakProgressPct.toFixed(0)}% (+$${nextPeakUsd.toFixed(2)}) y retroceder ${rules.tpTrailingDropPct}%.`,
        nextPeakUsd,
        nextPeakProgressPct,
        progressPct,
        secondSlArmed,
        secondSlFloorUsd,
        secondSlPrice,
      };
    }
  }

  return {
    shouldClose: false,
    triggerType: null,
    reason: null,
    nextPeakUsd,
    nextPeakProgressPct,
    progressPct,
    secondSlArmed,
    secondSlFloorUsd,
    secondSlPrice,
  };
}
