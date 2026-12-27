export type OrderSide = 'BUY' | 'SELL' | 'SHORT' | 'COVER';
export type OrderSource = 'MANUAL' | 'AUTO';
export type TelemetryStatus = 'EXECUTED' | 'REJECTED' | 'BROKER_ERROR';

export interface RiskManagerConfig {
  /** Maximum risk per trade as a percentage of account equity (e.g., 1 = 1%). */
  maxRiskPerTradePct: number;
  /** Maximum allowed bid/offer spread as a percentage of reference price (e.g., 0.35 = 0.35%). */
  maxSpreadPct: number;
  /** Maximum allowed ATR-based volatility as a percentage of price (e.g., 4.0 = 4%). */
  maxVolatilityPct: number;
  /** Daily realized loss threshold that trips the circuit breaker (e.g., 3 = 3%). */
  maxDailyLossPct: number;
  /** When enabled, the server overrides submitted quantity with the dynamically sized quantity. */
  dynamicSizingEnabled: boolean;
  /** Fallback Stop-Loss distance (%) when no explicit SL or ATR is supplied. */
  defaultStopLossPct: number;
}

export const DEFAULT_RISK_MANAGER_CONFIG: RiskManagerConfig = {
  maxRiskPerTradePct: 1.0,
  maxSpreadPct: 0.35,
  maxVolatilityPct: 4.0,
  maxDailyLossPct: 3.0,
  dynamicSizingEnabled: false,
  defaultStopLossPct: 1.0,
};

export interface CircuitBreakerStatus {
  state: 'OPEN' | 'TRIPPED';
  dateKey: string;
  dailyRealizedPnl: number;
  dailyLossPct: number;
  maxDailyLossPct: number;
  maxDailyLossUsd: number;
  remainingBufferUsd: number;
  reason?: string;
}

export interface PreTradeOrderRequest {
  symbol: string;
  side: OrderSide;
  source: OrderSource;
  orderType: 'MARKET' | 'LIMIT' | 'STOP';
  accountEquity: number;
  availableBalance: number;
  requestedQuantity: number;
  referencePrice: number;
  bid?: number;
  offer?: number;
  spread?: number;
  stopLossPrice?: number;
  atr?: number;
  dailyRealizedPnl: number;
  minDealSize?: number;
  stepSize?: number;
}

export interface PreTradeDecision {
  allowed: boolean;
  reasons: string[];
  requestedQuantity: number;
  recommendedQuantity: number;
  finalQuantity: number;
  estimatedRiskUsd: number;
  stopLossDistance: number;
  spread: number;
  spreadPct: number;
  volatilityPct: number | null;
  circuitBreaker: CircuitBreakerStatus;
  sizingMethod: 'STOP_LOSS' | 'ATR' | 'DEFAULT_PCT';
}

export interface OrderTelemetryEntry {
  id: string;
  timestamp: string;
  symbol: string;
  side: OrderSide;
  source: OrderSource;
  orderType: 'MARKET' | 'LIMIT' | 'STOP';
  status: TelemetryStatus;
  requestedPrice: number;
  executedPrice: number | null;
  slippage: number | null;
  slippageBps: number | null;
  spread: number;
  spreadPct: number;
  requestedQuantity: number;
  finalQuantity: number;
  dealReference?: string;
  rejectionReason?: string;
  riskSnapshot: {
    allowed: boolean;
    sizingMethod: PreTradeDecision['sizingMethod'];
    recommendedQuantity: number;
    estimatedRiskUsd: number;
    volatilityPct: number | null;
    circuitBreakerState: CircuitBreakerStatus['state'];
    dailyLossPct: number;
  };
}
