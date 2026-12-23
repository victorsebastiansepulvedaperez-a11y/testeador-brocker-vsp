export type Timeframe = '1m' | '5m' | '15m' | '1H' | '1D';

export type AssetCategory = 'Acciones' | 'ETF' | 'Cripto' | 'Divisas' | 'Materias Primas';

export interface Asset {
  symbol: string;
  name: string;
  category: AssetCategory;
  exchange: string;
  dataSource:
    | 'Capital.com Demo'
    | 'Capital.com Live'
    | 'Mercado en Vivo'
    | 'Simulador';
  price: number;
  bid?: number;
  offer?: number;
  open24h: number;
  high24h: number;
  low24h: number;
  volume24h: number;
  changePct: number;
  decimals: number;
  currency: string;
}

export interface Candle {
  time: number; // Unix ms
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface BollingerPoint {
  upper: number | null;
  middle: number | null;
  lower: number | null;
}

export interface MACDResult {
  macd: (number | null)[];
  signal: (number | null)[];
  histogram: (number | null)[];
}

export interface MT5IndicatorSignal {
  name: string;
  value: string;
  verdict: 'COMPRAR' | 'VENDER' | 'NEUTRAL';
  note: string;
}

export interface QuantitativeAnalysis {
  symbol: string;
  sampleSize: number;
  regime: 'Tendencia Fuerte' | 'Tendencia Moderada' | 'Rango Lateral';
  action: 'COMPRAR' | 'VENDER' | 'ESPERAR';
  quantProbabilityPct: number;
  grade: 'A' | 'B' | 'C' | 'D';
  buyVotes: number;
  sellVotes: number;
  neutralVotes: number;
  totalIndicators: number;
  indicators: MT5IndicatorSignal[];
  bestStrategy: string;
  winRatePct: number;
  profitFactor: number;
  maxDrawdownPct: number;
  sharpeRatio: number;
  expectancyPct: number;
  expectancyUsdPer100: number;
  totalTrades: number;
  volatilityPct: number;
  avgBarMovePct: number;
  upBarProbabilityPct: number;
  spreadPct: number | null;
  spreadToAtrPct: number | null;
  spreadOk: boolean;
  riskRewardRatio: number;
  suggestedRiskPct: number;
  summary: string;
  reasons: string[];
}

export interface TechnicalSnapshot {
  price: number;
  ema20: number | null;
  ema50: number | null;
  rsi14: number | null;
  macd: number | null;
  macdSignal: number | null;
  macdHistogram: number | null;
  bollingerUpper: number | null;
  bollingerMiddle: number | null;
  bollingerLower: number | null;
  atr14: number | null;
  stochK?: number | null;
  stochD?: number | null;
  adx14?: number | null;
  plusDI?: number | null;
  minusDI?: number | null;
  cci20?: number | null;
  williamsR?: number | null;
  mt5Indicators?: MT5IndicatorSignal[];
  mt5BuyVotes?: number;
  mt5SellVotes?: number;
  mt5NeutralVotes?: number;
  support: number;
  resistance: number;
  trend: 'Alcista' | 'Bajista' | 'Neutral';
  action: 'COMPRAR' | 'VENDER' | 'MANTENER';
  confidence: number;
  suggestedEntry: number;
  suggestedStopLoss: number;
  suggestedTakeProfit: number;
  riskRewardRatio: number;
  reasons: string[];
}

export interface AssetSignal {
  symbol: string;
  name: string;
  category: AssetCategory;
  exchange: string;
  dataSource: Asset['dataSource'];
  price: number;
  changePct: number;
  decimals: number;
  action: 'COMPRAR' | 'VENDER' | 'MANTENER';
  confidence: number;
  trend: 'Alcista' | 'Bajista' | 'Neutral';
  rsi14: number | null;
  suggestedEntry: number;
  suggestedStopLoss: number;
  suggestedTakeProfit: number;
  riskRewardRatio: number;
  reasons: string[];
  updatedAt: number;
}

export type OrderSide = 'BUY' | 'SELL';
export type OrderType = 'MARKET' | 'LIMIT' | 'STOP';

export interface PortfolioPosition {
  symbol: string;
  name: string;
  category: AssetCategory;
  side?: OrderSide;
  quantity: number;
  avgEntryPrice: number;
  stopLoss?: number;
  takeProfit?: number;
  exchangeSource: string;
  updatedAt: number;
}

export interface Transaction {
  id: string;
  timestamp: number;
  symbol: string;
  type: 'COMPRA' | 'VENTA' | 'DEPÓSITO' | 'RETIRO';
  orderType: OrderType | 'TRANSFER';
  quantity: number;
  price: number;
  total: number;
  fee: number;
  pnl?: number;
  exchange: string;
  notes: string;
}

export type AlertIndicator = 'PRICE' | 'RSI' | 'EMA20_CROSS' | 'MACD_CROSS' | 'CHANGE_PCT';
export type AlertOperator = 'ABOVE' | 'BELOW' | 'CROSS_UP' | 'CROSS_DOWN';

export interface MarketAlert {
  id: string;
  symbol: string;
  indicator: AlertIndicator;
  operator: AlertOperator;
  threshold: number;
  active: boolean;
  triggeredCount: number;
  lastTriggeredAt?: number;
  createdAt: number;
  channel: 'App + Push';
}

export interface AppNotification {
  id: string;
  title: string;
  message: string;
  symbol?: string;
  severity: 'info' | 'success' | 'warning' | 'alert';
  createdAt: number;
  read: boolean;
}

export type BacktestStrategy = 'ema_crossover' | 'rsi_reversion' | 'macd_trend' | 'bollinger_breakout';

export interface BacktestConfig {
  symbol: string;
  timeframe: Timeframe;
  strategy: BacktestStrategy;
  initialCapital: number;
  positionSizePct: number;
  stopLossPct: number;
  takeProfitPct: number;
  commissionPct: number;
  candleCount: number;
}

export interface BacktestTrade {
  id: number;
  entryTime: number;
  exitTime: number;
  side: 'LONG';
  entryPrice: number;
  exitPrice: number;
  quantity: number;
  pnl: number;
  returnPct: number;
  reason: string;
}

export interface BacktestEquityPoint {
  time: number;
  equity: number;
  drawdownPct: number;
}

export interface BacktestResult {
  config: BacktestConfig;
  finalEquity: number;
  totalReturnPct: number;
  maxDrawdownPct: number;
  sharpeRatio: number;
  winRatePct: number;
  profitFactor: number;
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  equityCurve: BacktestEquityPoint[];
  trades: BacktestTrade[];
}

export interface NewsItem {
  id: string;
  title: string;
  summary: string;
  source: string;
  publishedAt: number;
  category: 'Acciones' | 'Cripto' | 'Macro' | 'Materias Primas';
  symbols: string[];
  sentiment: 'Positivo' | 'Negativo' | 'Neutral';
  impact: 'Alto' | 'Medio' | 'Bajo';
}

export interface ExchangeConnection {
  id: string;
  provider: 'Capital.com';
  label: string;
  mode: 'Live' | 'Paper';
  maskedKey: string;
  status: 'Conectado' | 'Verificado' | 'Error';
  lastSyncAt: number;
  autoSync: boolean;
}

export interface CapitalAccountSummary {
  accountId: string;
  accountName: string;
  accountType: string;
  preferred: boolean;
  currency: string;
  balance: number;
  deposit: number;
  profitLoss: number;
  available: number;
}

export interface CapitalPosition {
  dealId: string;
  epic: string;
  instrumentName: string;
  direction: 'BUY' | 'SELL';
  size: number;
  level: number;
  bid: number;
  offer: number;
  upl: number;
  currency: string;
  stopLevel?: number;
  profitLevel?: number;
}

export interface CapitalWorkingOrder {
  dealId: string;
  epic: string;
  direction: 'BUY' | 'SELL';
  orderSize: number;
  orderLevel: number;
  type: string;
  currencyCode: string;
}

export interface CapitalLiveSnapshot {
  exchange: {
    id: string;
    label: string;
    mode: 'Paper' | 'Live';
    maskedKey: string;
    lastSyncAt: number;
  };
  accounts: CapitalAccountSummary[];
  positions: CapitalPosition[];
  workingOrders: CapitalWorkingOrder[];
  syncedAt: number;
}

export interface DeviceSession {
  id: string;
  name: string;
  platform: string;
  lastActiveAt: number;
  online: boolean;
}

export interface BiometricPasskey {
  id: string;
  label: string;
  createdAt: number;
  lastUsedAt?: number;
}

export interface TradingRulesConfig {
  scheduleEnabled: boolean;
  startTime: string;
  endTime: string;
  timezone: string;
  fixedDollarRuleEnabled: boolean;
  fixedDollarTakeProfitUsd: number;
  fixedDollarStopLossUsd: number;
  maxLossStopEnabled?: boolean;
  maxLossStopUsd?: number;
  secondStopLossEnabled: boolean;
  tpActivationPct: number;
  tpTrailingDropPct: number;
  autoTradeEnabled: boolean;
  autoTradeMinConfidence: number;
  autoTradeAmountUsd: number;
  autoTradeMaxPositions: number;
  autoTradeSideMode: 'BOTH' | 'BUY_ONLY' | 'SELL_ONLY';
  autoTradeScope: 'FAVORITES' | 'ALL';
  autoTradeTargetExchangeId: string;
  autoTradeCloseOnOppositeSignal?: boolean;
  autoTradeSignalSource?: 'HYBRID' | 'TECHNICAL' | 'AI_NEWS';
  quantFilterEnabled?: boolean;
}

export interface AutoTradeSignal {
  symbol: string;
  name: string;
  category: AssetCategory;
  price: number;
  decimals: number;
  action: 'COMPRAR' | 'VENDER' | 'ESPERAR';
  confidence: number;
  eligible: boolean;
  alignedTimeframes: number;
  totalTimeframes: number;
  timeframeActions: Record<Timeframe, 'COMPRAR' | 'VENDER' | 'MANTENER'>;
  historicalWinRatePct: number;
  historicalTrades: number;
  profitFactor: number;
  stopLoss: number;
  takeProfit: number;
  reasons: string[];
  signalOrigin?: 'GRAFICOS' | 'IA_NOTICIAS' | 'HIBRIDO';
  aiAction?: 'COMPRAR' | 'VENDER' | 'ESPERAR';
  aiConfidence?: number;
  technicalAction?: 'COMPRAR' | 'VENDER' | 'ESPERAR';
  technicalConfidence?: number;
  mt5BuyVotes?: number;
  mt5SellVotes?: number;
  mt5TotalIndicators?: number;
  stochK?: number | null;
  stochD?: number | null;
  adx14?: number | null;
  cci20?: number | null;
  williamsR?: number | null;
  expectancyPct?: number;
  maxDrawdownPct?: number;
  spreadToAtrPct?: number | null;
  quantGrade?: 'A' | 'B' | 'C' | 'D';
  quantRegime?: 'Tendencia Fuerte' | 'Tendencia Moderada' | 'Rango Lateral';
  evaluatedAt: number;
}

export interface AutoTradeDiagnostics {
  blockedBy: 'NONE' | 'DISABLED' | 'LOCKED' | 'NO_CAPITAL' | 'SCHEDULE' | 'MAX_POSITIONS';
  message: string;
  scheduleWindowLabel?: string;
  currentTimeLabel?: string;
  openPositionsCount?: number;
  maxPositions?: number;
  lastErrors: Array<{ symbol: string; error: string; at: number }>;
  evaluatedAt: number;
}

export interface PositionPeakState {
  peakUsd: number;
  peakProgressPct: number;
  updatedAt: number;
}

export interface UserSecurityProfile {
  userId: string;
  email: string;
  displayName: string;
  isDemo: boolean;
  twoFactorEnabled: boolean;
  biometricEnabled: boolean;
  passkeys: BiometricPasskey[];
  vaultLocked: boolean;
  riskProfile: 'Conservador' | 'Moderado' | 'Agresivo';
  theme: 'dark' | 'light';
  autoSignalsEnabled?: boolean;
  aiAnalysisEnabled?: boolean;
  favoriteSymbols?: string[];
  refreshIntervalSec?: 2 | 5;
  tradingRules?: TradingRulesConfig;
}

export interface GroundingSourceLink {
  title: string;
  uri: string;
}

export interface AIRecommendation {
  symbol: string;
  action: 'COMPRAR' | 'VENDER' | 'ESPERAR';
  confidence: number;
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  riskReward: string;
  suggestedAllocationPct: number;
  macroContext?: string;
  thesis: string;
  brokerSteps: string[];
  riskWarning: string;
  sources?: GroundingSourceLink[];
  modeUsed?: 'AI_WEB' | 'CLASSIC';
  generatedAt: number;
}

export interface CardAIVerdict {
  symbol: string;
  action: 'COMPRAR' | 'VENDER' | 'ESPERAR';
  confidence: number;
  macroReason: string;
  stopLoss?: number;
  takeProfit?: number;
  sources?: GroundingSourceLink[];
  updatedAt: number;
}

export type AIProviderPreference = 'AUTO' | 'META' | 'GEMINI';

export interface AIProvidersStatus {
  metaConfigured: boolean;
  geminiConfigured: boolean;
  metaModel: string;
  defaultProvider: 'META' | 'GEMINI' | null;
}

export interface CurrencyRoomAnalysis {
  symbol: string;
  timeframe: Timeframe;
  action: 'COMPRAR' | 'VENDER' | 'ESPERAR';
  confidence: number;
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  riskReward: string;
  worldNewsSummary: string;
  conversationalReply: string;
  spokenSummary: string;
  providerUsed?: 'META' | 'GEMINI';
  modelUsed?: string;
  latencyMs?: number;
  multiTimeframe: {
    alignedTimeframes: number;
    totalTimeframes: number;
    timeframeActions: Record<Timeframe, 'COMPRAR' | 'VENDER' | 'MANTENER'>;
    historicalWinRatePct: number;
    historicalTrades: number;
    profitFactor: number;
    eligible: boolean;
  };
  sources?: GroundingSourceLink[];
  generatedAt: number;
}

export interface CurrencyRoomMessage {
  id: string;
  role: 'assistant' | 'user' | 'signal';
  symbol: string;
  text: string;
  action?: 'COMPRAR' | 'VENDER' | 'ESPERAR';
  confidence?: number;
  worldNewsSummary?: string;
  sources?: GroundingSourceLink[];
  providerUsed?: 'META' | 'GEMINI';
  latencyMs?: number;
  timestamp: number;
}

export interface WorkspaceState {
  user: UserSecurityProfile;
  cashBalance: number;
  positions: PortfolioPosition[];
  transactions: Transaction[];
  alerts: MarketAlert[];
  notifications: AppNotification[];
  exchanges: ExchangeConnection[];
  devices: DeviceSession[];
}
