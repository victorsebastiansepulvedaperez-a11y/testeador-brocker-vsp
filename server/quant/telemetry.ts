import type {
  OrderSide,
  OrderSource,
  OrderTelemetryEntry,
  PreTradeDecision,
  TelemetryStatus,
} from './types.js';

function round(value: number, decimals = 6): number {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export interface RecordTelemetryInput {
  symbol: string;
  side: OrderSide;
  source: OrderSource;
  orderType: 'MARKET' | 'LIMIT' | 'STOP';
  status: TelemetryStatus;
  requestedPrice: number;
  executedPrice?: number | null;
  decision: PreTradeDecision;
  dealReference?: string;
  rejectionReason?: string;
  timestamp?: string;
}

export function calculateSlippage(
  side: OrderSide,
  requestedPrice: number,
  executedPrice?: number | null,
): { slippage: number | null; slippageBps: number | null } {
  if (
    typeof executedPrice !== 'number' ||
    !Number.isFinite(executedPrice) ||
    !Number.isFinite(requestedPrice) ||
    requestedPrice <= 0
  ) {
    return { slippage: null, slippageBps: null };
  }
  // Positive slippage = worse fill than requested; negative = price improvement.
  const isBuyDirection = side === 'BUY' || side === 'COVER';
  const rawSlippage = isBuyDirection
    ? executedPrice - requestedPrice
    : requestedPrice - executedPrice;
  const slippageBps = (rawSlippage / requestedPrice) * 10_000;
  return {
    slippage: round(rawSlippage, 6),
    slippageBps: round(slippageBps, 2),
  };
}

export function buildOrderTelemetryEntry(input: RecordTelemetryInput): OrderTelemetryEntry {
  const { slippage, slippageBps } = calculateSlippage(
    input.side,
    input.requestedPrice,
    input.executedPrice,
  );
  const ts = input.timestamp ?? new Date().toISOString();
  const id = `tel-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  return {
    id,
    timestamp: ts,
    symbol: input.symbol,
    side: input.side,
    source: input.source,
    orderType: input.orderType,
    status: input.status,
    requestedPrice: round(input.requestedPrice, 6),
    executedPrice:
      typeof input.executedPrice === 'number' && Number.isFinite(input.executedPrice)
        ? round(input.executedPrice, 6)
        : null,
    slippage,
    slippageBps,
    spread: input.decision.spread,
    spreadPct: input.decision.spreadPct,
    requestedQuantity: input.decision.requestedQuantity,
    finalQuantity: input.decision.finalQuantity,
    dealReference: input.dealReference,
    rejectionReason: input.rejectionReason,
    riskSnapshot: {
      allowed: input.decision.allowed,
      sizingMethod: input.decision.sizingMethod,
      recommendedQuantity: input.decision.recommendedQuantity,
      estimatedRiskUsd: input.decision.estimatedRiskUsd,
      volatilityPct: input.decision.volatilityPct,
      circuitBreakerState: input.decision.circuitBreaker.state,
      dailyLossPct: input.decision.circuitBreaker.dailyLossPct,
    },
  };
}

export class OrderTelemetryLogger {
  private readonly maxEntries: number;
  private readonly emitConsoleLogs: boolean;

  constructor(options?: { maxEntries?: number; emitConsoleLogs?: boolean }) {
    this.maxEntries = options?.maxEntries ?? 200;
    this.emitConsoleLogs = options?.emitConsoleLogs ?? true;
  }

  record(
    targetList: OrderTelemetryEntry[] | undefined,
    input: RecordTelemetryInput,
  ): { entry: OrderTelemetryEntry; nextList: OrderTelemetryEntry[] } {
    const entry = buildOrderTelemetryEntry(input);
    const existing = Array.isArray(targetList) ? targetList : [];
    const nextList = [entry, ...existing].slice(0, this.maxEntries);

    if (this.emitConsoleLogs) {
      const payload = {
        event: 'ORDER_TELEMETRY',
        timestamp: entry.timestamp,
        symbol: entry.symbol,
        side: entry.side,
        source: entry.source,
        status: entry.status,
        requestedPrice: entry.requestedPrice,
        executedPrice: entry.executedPrice,
        slippage: entry.slippage,
        slippageBps: entry.slippageBps,
        spread: entry.spread,
        spreadPct: entry.spreadPct,
        qty: entry.finalQuantity,
        dealReference: entry.dealReference ?? null,
        rejectionReason: entry.rejectionReason ?? null,
        circuitBreaker: entry.riskSnapshot.circuitBreakerState,
      };
      if (entry.status === 'EXECUTED') {
        console.info(JSON.stringify(payload));
      } else {
        console.warn(JSON.stringify(payload));
      }
    }

    return { entry, nextList };
  }
}
