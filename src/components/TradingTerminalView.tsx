import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Bell,
  BellOff,
  BookOpen,
  BrainCircuit,
  Briefcase,
  CheckCircle2,
  Clock,
  Cpu,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  LineChart,
  Radar,
  RefreshCw,
  Shield,
  ShieldAlert,
  Star,
  Timer,
  Trash2,
  TrendingUp,
  Volume2,
  VolumeX,
  Wallet,
  X,
} from 'lucide-react';
import type {
  AIRecommendation,
  Asset,
  AssetSignal,
  Candle,
  CapitalLiveSnapshot,
  CardAIVerdict,
  ExchangeConnection,
  OrderSide,
  OrderType,
  PortfolioPosition,
  TechnicalSnapshot,
  Timeframe,
  TradingRulesConfig,
} from '../lib/types';
import { computeTechnicalSnapshot } from '../lib/indicators';
import { evaluateTradingSchedule } from '../lib/riskEngine';
import { ZoomableAssetChart } from './ZoomableAssetChart';
import { formatCurrency, formatPct, formatPrice, formatTimeOnly } from '../utils/format';

interface PortfolioSummary {
  cashBalance: number;
  investedValue: number;
  totalEquity: number;
  unrealizedPnl: number;
}

interface GuardStatusView {
  secondSlArmed: boolean;
  secondSlFloorUsd: number | null;
  secondSlPrice: number | null;
  progressPct: number;
  peakUsd: number;
}

interface TradingTerminalViewProps {
  assets: Asset[];
  signals: AssetSignal[];
  selectedSymbol: string;
  onSelectSymbol: (symbol: string) => void;
  timeframe: Timeframe;
  onChangeTimeframe: (tf: Timeframe) => void;
  candles: Candle[];
  chartsBySymbol: Record<string, Candle[]>;
  snapshot: TechnicalSnapshot;
  cashBalance: number;
  portfolioSummary: PortfolioSummary;
  capitalSnapshot: CapitalLiveSnapshot | null;
  capitalSyncError: string | null;
  capitalSyncing: boolean;
  onRefreshCapital: () => void;
  positions: PortfolioPosition[];
  exchanges: ExchangeConnection[];
  riskProfile: 'Conservador' | 'Moderado' | 'Agresivo';
  autoSignalsEnabled: boolean;
  aiAnalysisEnabled: boolean;
  favoriteSymbols: string[];
  refreshIntervalSec: 2 | 5;
  tradingRules: TradingRulesConfig;
  guardStatuses: Record<string, GuardStatusView>;
  closeAllBusy: boolean;
  soundAlerts: boolean;
  cardAiVerdicts: Record<string, CardAIVerdict>;
  aiScanBusy: boolean;
  onToggleAutoSignals: (enabled: boolean) => Promise<void>;
  onToggleAiAnalysis: (enabled: boolean) => Promise<void>;
  onToggleSoundAlerts: () => void;
  onToggleFavorite: (symbol: string) => Promise<void>;
  onChangeRefreshInterval: (sec: 2 | 5) => Promise<void>;
  onUpdateTradingRules: (partial: Partial<TradingRulesConfig>) => Promise<void>;
  onCloseAllPositions: () => Promise<{ message: string }>;
  onScanFavoritesWithAI: (
    symbols: string[],
    timeframe: Timeframe,
  ) => Promise<Record<string, CardAIVerdict>>;
  pushPermission?: 'default' | 'granted' | 'denied' | 'unsupported';
  swState?: 'checking' | 'ready' | 'unsupported' | 'error';
  pushBusy?: boolean;
  onEnablePush?: () => Promise<boolean>;
  onChangeRiskProfile: (profile: 'Conservador' | 'Moderado' | 'Agresivo') => Promise<void>;
  onExecuteOrder: (payload: {
    symbol: string;
    side: OrderSide;
    orderType: OrderType;
    quantity: number;
    limitPrice?: number;
    stopLoss?: number;
    takeProfit?: number;
    exchange?: string;
    exchangeId?: string;
  }) => Promise<void>;
  onRequestAIRecommendation: (
    symbol: string,
    timeframe: Timeframe,
    marketScope?: string,
  ) => Promise<AIRecommendation>;
  onOpenPortfolio: () => void;
  onOpenSecurity: () => void;
  onOpenManual: () => void;
}

const TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '1H', '1D'];

export const TradingTerminalView: React.FC<TradingTerminalViewProps> = ({
  assets,
  signals,
  selectedSymbol,
  onSelectSymbol,
  timeframe,
  onChangeTimeframe,
  candles,
  chartsBySymbol,
  snapshot,
  cashBalance,
  portfolioSummary,
  capitalSnapshot,
  capitalSyncError,
  capitalSyncing,
  onRefreshCapital,
  positions,
  exchanges,
  riskProfile,
  autoSignalsEnabled,
  aiAnalysisEnabled,
  favoriteSymbols,
  refreshIntervalSec,
  tradingRules,
  guardStatuses,
  closeAllBusy,
  soundAlerts,
  cardAiVerdicts,
  aiScanBusy,
  onToggleAutoSignals,
  onToggleAiAnalysis,
  onToggleSoundAlerts,
  onToggleFavorite,
  onChangeRefreshInterval,
  onUpdateTradingRules,
  onCloseAllPositions,
  onScanFavoritesWithAI,
  pushPermission,
  swState,
  pushBusy,
  onEnablePush,
  onChangeRiskProfile,
  onExecuteOrder,
  onRequestAIRecommendation,
  onOpenPortfolio,
  onOpenSecurity,
  onOpenManual,
}) => {
  const asset = useMemo(
    () => assets.find((a) => a.symbol === selectedSymbol) || assets[0],
    [assets, selectedSymbol],
  );

  const [hiddenCharts, setHiddenCharts] = useState<Record<string, boolean>>({});
  const [zoomModalSymbol, setZoomModalSymbol] = useState<string | null>(null);
  const [aiExchangeScope, setAiExchangeScope] = useState<string>('ALL');
  const [aiTargetSymbol, setAiTargetSymbol] = useState<string>(selectedSymbol || 'EUR/USD');
  const [watchlistFilter, setWatchlistFilter] = useState<'FAVORITES' | 'DIVISAS' | 'ALL'>(
    favoriteSymbols.length > 0 ? 'FAVORITES' : 'ALL',
  );
  const [nowClockMs, setNowClockMs] = useState<number>(() => Date.now());
  const [rulesEditOpen, setRulesEditOpen] = useState(false);
  const [rulesBusy, setRulesBusy] = useState(false);
  const [closeAllFeedback, setCloseAllFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [side, setSide] = useState<OrderSide>('BUY');
  const [orderType, setOrderType] = useState<OrderType>('MARKET');
  const [quantity, setQuantity] = useState('2');
  const [limitPrice, setLimitPrice] = useState('');
  const [stopLoss, setStopLoss] = useState('');
  const [takeProfit, setTakeProfit] = useState('');
  const [selectedExchangeId, setSelectedExchangeId] = useState('SIMULATOR');
  const [orderBusy, setOrderBusy] = useState(false);
  const [orderMessage, setOrderMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiRec, setAiRec] = useState<AIRecommendation | null>(null);
  const [aiToggleBusy, setAiToggleBusy] = useState(false);
  const [aiScanError, setAiScanError] = useState<string | null>(null);
  const [showAllRadar, setShowAllRadar] = useState(false);
  const [autoToggleBusy, setAutoToggleBusy] = useState(false);
  const [quickAmountUsd, setQuickAmountUsd] = useState<number>(250);
  const [quickBusyKey, setQuickBusyKey] = useState<string | null>(null);
  const [quickFeedback, setQuickFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const orderTicketRef = useRef<HTMLFormElement | null>(null);
  const pendingSignalRef = useRef<AssetSignal | null>(null);
  const manualLevelsRef = useRef(false);

  useEffect(() => {
    const t = setInterval(() => setNowClockMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const scheduleEval = useMemo(
    () => evaluateTradingSchedule(tradingRules, nowClockMs),
    [tradingRules, nowClockMs],
  );

  const favoriteSet = useMemo(() => new Set(favoriteSymbols), [favoriteSymbols]);
  const filteredWatchlistAssets = useMemo(() => {
    if (watchlistFilter === 'FAVORITES') {
      return assets.filter((a) => favoriteSet.has(a.symbol));
    }
    if (watchlistFilter === 'DIVISAS') {
      return assets.filter((a) => a.category === 'Divisas');
    }
    return assets;
  }, [assets, watchlistFilter, favoriteSet]);

  const divisasCount = useMemo(
    () => assets.filter((a) => a.category === 'Divisas').length,
    [assets],
  );

  const signalBySymbol = useMemo(() => {
    const map = new Map<string, AssetSignal>();
    for (const s of signals) map.set(s.symbol, s);
    return map;
  }, [signals]);

  const computeSafeLevels = (
    refPrice: number,
    decimals: number,
    targetSide: OrderSide,
    candSl?: number,
    candTp?: number,
  ) => {
    const validSl =
      candSl &&
      candSl > 0 &&
      (targetSide === 'BUY' ? candSl < refPrice * 0.996 && candSl > refPrice * 0.45 : candSl > refPrice * 1.004 && candSl < refPrice * 1.8)
        ? candSl
        : targetSide === 'BUY'
          ? refPrice * 0.975
          : refPrice * 1.025;
    const validTp =
      candTp &&
      candTp > 0 &&
      (targetSide === 'BUY' ? candTp > refPrice * 1.004 && candTp < refPrice * 1.8 : candTp < refPrice * 0.996 && candTp > refPrice * 0.45)
        ? candTp
        : targetSide === 'BUY'
          ? refPrice * 1.05
          : refPrice * 0.95;
    return {
      sl: validSl.toFixed(decimals),
      tp: validTp.toFixed(decimals),
    };
  };

  useEffect(() => {
    if (!asset) return;
    manualLevelsRef.current = false;
    setOrderMessage(null);

    if (pendingSignalRef.current && pendingSignalRef.current.symbol === asset.symbol) {
      const sig = pendingSignalRef.current;
      pendingSignalRef.current = null;
      const targetSide: OrderSide = sig.action === 'VENDER' ? 'SELL' : 'BUY';
      const levels = computeSafeLevels(
        sig.suggestedEntry || asset.price,
        asset.decimals,
        targetSide,
        sig.suggestedStopLoss,
        sig.suggestedTakeProfit,
      );
      setSide(targetSide);
      setOrderType('LIMIT');
      setLimitPrice(sig.suggestedEntry.toFixed(asset.decimals));
      setStopLoss(levels.sl);
      setTakeProfit(levels.tp);
      setOrderMessage({
        type: 'ok',
        text: `Plan cargado para ${sig.symbol} (${sig.action}): revisa la cantidad y confirma.`,
      });
    } else {
      const symSignal = signalBySymbol.get(asset.symbol);
      const snapshotMatchesAsset =
        snapshot.suggestedEntry > 0 &&
        Math.abs(snapshot.suggestedEntry - asset.price) / Math.max(asset.price, 0.0001) < 0.15;
      const candSl = snapshotMatchesAsset ? snapshot.suggestedStopLoss : symSignal?.suggestedStopLoss;
      const candTp = snapshotMatchesAsset ? snapshot.suggestedTakeProfit : symSignal?.suggestedTakeProfit;
      const levels = computeSafeLevels(asset.price, asset.decimals, side, candSl, candTp);
      setLimitPrice(asset.price.toFixed(asset.decimals));
      setStopLoss(levels.sl);
      setTakeProfit(levels.tp);
    }
    setAiRec(null);
    setAiError(null);
  }, [asset?.symbol]);

  useEffect(() => {
    if (!asset || manualLevelsRef.current) return;
    const snapshotMatchesAsset =
      snapshot.suggestedEntry > 0 &&
      Math.abs(snapshot.suggestedEntry - asset.price) / Math.max(asset.price, 0.0001) < 0.15;
    if (!snapshotMatchesAsset) return;
    const levels = computeSafeLevels(
      asset.price,
      asset.decimals,
      side,
      snapshot.suggestedStopLoss,
      snapshot.suggestedTakeProfit,
    );
    setStopLoss(levels.sl);
    setTakeProfit(levels.tp);
  }, [asset?.symbol, snapshot.suggestedEntry, snapshot.suggestedStopLoss, snapshot.suggestedTakeProfit]);

  const capitalExchange = exchanges.find((ex) => ex.provider === 'Capital.com') ?? null;
  const didAutoSelectCapitalRef = useRef(false);

  useEffect(() => {
    if (capitalExchange && !didAutoSelectCapitalRef.current) {
      didAutoSelectCapitalRef.current = true;
      setSelectedExchangeId(capitalExchange.id);
    } else if (!capitalExchange && selectedExchangeId !== 'SIMULATOR' && !exchanges.some((ex) => ex.id === selectedExchangeId)) {
      setSelectedExchangeId('SIMULATOR');
    }
  }, [capitalExchange, exchanges, selectedExchangeId]);

  const displayedSignals = useMemo(() => {
    if (showAllRadar) return signals;
    return signals.slice(0, 4);
  }, [signals, showAllRadar]);

  const exchangeOptions = useMemo(() => {
    const unique = Array.from(new Set(assets.map((a) => a.exchange)));
    return unique;
  }, [assets]);

  const aiFilteredAssets = useMemo(() => {
    if (aiExchangeScope === 'ALL') return assets;
    return assets.filter((a) => a.exchange === aiExchangeScope);
  }, [assets, aiExchangeScope]);

  const aiAsset = useMemo(
    () =>
      aiFilteredAssets.find((a) => a.symbol === aiTargetSymbol) ||
      aiFilteredAssets[0] ||
      asset,
    [aiFilteredAssets, aiTargetSymbol, asset],
  );

  const allChartsHidden = useMemo(
    () => assets.length > 0 && assets.every((a) => Boolean(hiddenCharts[a.symbol])),
    [assets, hiddenCharts],
  );

  const zoomModalAsset = useMemo(
    () => (zoomModalSymbol ? assets.find((a) => a.symbol === zoomModalSymbol) ?? null : null),
    [assets, zoomModalSymbol],
  );

  const aiAssetTechnicalSnapshot = useMemo(() => {
    const sym = aiAsset?.symbol || selectedSymbol;
    const series =
      chartsBySymbol[sym] && chartsBySymbol[sym].length > 0 ? chartsBySymbol[sym] : candles;
    return computeTechnicalSnapshot(series);
  }, [aiAsset?.symbol, selectedSymbol, chartsBySymbol, candles]);

  useEffect(() => {
    if (aiFilteredAssets.length > 0 && !aiFilteredAssets.some((a) => a.symbol === aiTargetSymbol)) {
      setAiTargetSymbol(aiFilteredAssets[0].symbol);
      setAiRec(null);
      setAiError(null);
    }
  }, [aiFilteredAssets, aiTargetSymbol]);

  if (!asset) {
    return (
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-8 text-center text-sm text-slate-500">
        Cargando cotizaciones en vivo...
      </div>
    );
  }

  const activeExchange = exchanges.find((ex) => ex.id === selectedExchangeId) ?? null;
  const isCapitalSelected = activeExchange?.provider === 'Capital.com';
  const currentHolding = positions.find((p) => p.symbol === asset.symbol);
  const qtyNum = Number(quantity) || 0;
  const execPrice = orderType === 'LIMIT' && Number(limitPrice) > 0 ? Number(limitPrice) : asset.price;
  const estTotal = qtyNum * execPrice;
  const estFee = estTotal * 0.0008;

  const handleOrderSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setOrderMessage(null);
    if (qtyNum <= 0) {
      setOrderMessage({ type: 'err', text: 'Ingresa una cantidad mayor a cero.' });
      return;
    }

    const slNum = Number(stopLoss);
    const tpNum = Number(takeProfit);
    if (side === 'BUY') {
      if (slNum > 0 && slNum >= execPrice) {
        setOrderMessage({
          type: 'err',
          text: `En una compra (Largo), el Stop-Loss debe ser menor al precio actual ($${execPrice.toFixed(asset.decimals)}).`,
        });
        return;
      }
      if (tpNum > 0 && tpNum <= execPrice) {
        setOrderMessage({
          type: 'err',
          text: `En una compra (Largo), el Take-Profit debe ser mayor al precio actual ($${execPrice.toFixed(asset.decimals)}).`,
        });
        return;
      }
    } else {
      if (slNum > 0 && slNum <= execPrice) {
        setOrderMessage({
          type: 'err',
          text: `En una venta (Corto), el Stop-Loss debe ser mayor al precio actual ($${execPrice.toFixed(asset.decimals)}).`,
        });
        return;
      }
      if (tpNum > 0 && tpNum >= execPrice) {
        setOrderMessage({
          type: 'err',
          text: `En una venta (Corto), el Take-Profit debe ser menor al precio actual ($${execPrice.toFixed(asset.decimals)}).`,
        });
        return;
      }
    }

    setOrderBusy(true);
    try {
      await onExecuteOrder({
        symbol: asset.symbol,
        side,
        orderType,
        quantity: qtyNum,
        limitPrice: orderType === 'LIMIT' ? Number(limitPrice) : undefined,
        stopLoss: slNum > 0 ? slNum : undefined,
        takeProfit: tpNum > 0 ? tpNum : undefined,
        exchange: activeExchange ? activeExchange.label : 'Simulador Local',
        exchangeId: selectedExchangeId,
      });
      setOrderMessage({
        type: 'ok',
        text: isCapitalSelected
          ? `Operación enviada a Capital.com ${activeExchange?.mode === 'Paper' ? 'Demo' : 'Live (Real)'}: ${qtyNum} ${asset.symbol}.`
          : `Orden de ${side === 'BUY' ? 'compra' : 'venta'} ejecutada (${qtyNum} ${asset.symbol}).`,
      });
    } catch (err: unknown) {
      setOrderMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'No se pudo procesar la orden.',
      });
    } finally {
      setOrderBusy(false);
    }
  };

  const handleAnalyzeAI = async () => {
    const target = aiAsset || asset;
    setAiLoading(true);
    setAiError(null);
    try {
      const scopeLabel = aiExchangeScope === 'ALL' ? 'Todas las bolsas' : aiExchangeScope;
      const rec = await onRequestAIRecommendation(target.symbol, timeframe, scopeLabel);
      setAiRec(rec);
    } catch (err: unknown) {
      setAiError(err instanceof Error ? err.message : 'No se pudo generar la recomendación IA.');
    } finally {
      setAiLoading(false);
    }
  };

  const applySuggestedLevels = () => {
    const target = aiAsset || asset;
    const targetSig = signalBySymbol.get(target.symbol);
    manualLevelsRef.current = false;
    const entry = aiRec ? aiRec.entryPrice : targetSig?.suggestedEntry ?? snapshot.suggestedEntry;
    const sl = aiRec ? aiRec.stopLoss : targetSig?.suggestedStopLoss ?? snapshot.suggestedStopLoss;
    const tp = aiRec ? aiRec.takeProfit : targetSig?.suggestedTakeProfit ?? snapshot.suggestedTakeProfit;
    const nextSide: OrderSide =
      aiRec?.action === 'VENDER' || (!aiRec && (targetSig?.action ?? snapshot.action) === 'VENDER')
        ? 'SELL'
        : 'BUY';
    if (target.symbol !== asset.symbol) {
      onSelectSymbol(target.symbol);
    }
    const levels = computeSafeLevels(entry || target.price, target.decimals, nextSide, sl, tp);
    setSide(nextSide);
    setLimitPrice(entry.toFixed(target.decimals));
    setStopLoss(levels.sl);
    setTakeProfit(levels.tp);
    orderTicketRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const toggleAllCharts = () => {
    if (allChartsHidden) {
      setHiddenCharts({});
    } else {
      const next: Record<string, boolean> = {};
      for (const a of assets) next[a.symbol] = true;
      setHiddenCharts(next);
    }
  };

  const toggleSingleChart = (symbol: string) => {
    setHiddenCharts((prev) => ({
      ...prev,
      [symbol]: !prev[symbol],
    }));
  };

  const capitalConnected = exchanges.some((e) => e.provider === 'Capital.com');
  const capitalAccount =
    capitalSnapshot?.accounts.find((a) => a.preferred) || capitalSnapshot?.accounts[0] || null;
  const currentHoldingValue = currentHolding ? currentHolding.quantity * asset.price : 0;
  const currentHoldingPnl = currentHolding
    ? (asset.price - currentHolding.avgEntryPrice) * currentHolding.quantity
    : 0;

  const handleLoadSignalIntoTicket = (sig: AssetSignal) => {
    manualLevelsRef.current = false;
    if (sig.symbol === asset.symbol) {
      const targetSide: OrderSide = sig.action === 'VENDER' ? 'SELL' : 'BUY';
      const levels = computeSafeLevels(
        sig.suggestedEntry || asset.price,
        sig.decimals,
        targetSide,
        sig.suggestedStopLoss,
        sig.suggestedTakeProfit,
      );
      setSide(targetSide);
      setOrderType('LIMIT');
      setLimitPrice(sig.suggestedEntry.toFixed(sig.decimals));
      setStopLoss(levels.sl);
      setTakeProfit(levels.tp);
      setOrderMessage({
        type: 'ok',
        text: `Plan cargado para ${sig.symbol} (${sig.action}): revisa la cantidad y confirma.`,
      });
    } else {
      pendingSignalRef.current = sig;
      onSelectSymbol(sig.symbol);
    }
    orderTicketRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const handleToggleAuto = async () => {
    setAutoToggleBusy(true);
    try {
      await onToggleAutoSignals(!autoSignalsEnabled);
    } finally {
      setAutoToggleBusy(false);
    }
  };

  const computeQuickQuantity = (symbol: string, price: number): number => {
    if (!Number.isFinite(price) || price <= 0) return 1;
    const raw = quickAmountUsd / price;
    if (symbol === 'EUR/USD' || symbol === 'GBP/USD' || symbol === 'USD/JPY') {
      return Math.max(100, Math.round(raw));
    }
    if (price >= 10_000) {
      return Math.max(0.001, Number(raw.toFixed(4)));
    }
    if (price >= 200) {
      return Math.max(0.01, Number(raw.toFixed(2)));
    }
    if (price >= 20) {
      return Math.max(0.1, Number(raw.toFixed(2)));
    }
    return Math.max(1, Number(raw.toFixed(2)));
  };

  const handleQuickCardOrder = async (
    targetAsset: Asset,
    targetSide: OrderSide,
    sig?: AssetSignal,
  ) => {
    const busyId = `${targetAsset.symbol}:${targetSide}`;
    setQuickBusyKey(busyId);
    setQuickFeedback(null);

    const levels = computeSafeLevels(
      targetAsset.price,
      targetAsset.decimals,
      targetSide,
      sig?.suggestedStopLoss,
      sig?.suggestedTakeProfit,
    );
    const slNum = Number(levels.sl);
    const tpNum = Number(levels.tp);
    const quickQty = computeQuickQuantity(targetAsset.symbol, targetAsset.price);

    manualLevelsRef.current = true;
    onSelectSymbol(targetAsset.symbol);
    setSide(targetSide);
    setOrderType('MARKET');
    setQuantity(String(quickQty));
    setLimitPrice(targetAsset.price.toFixed(targetAsset.decimals));
    setStopLoss(levels.sl);
    setTakeProfit(levels.tp);

    try {
      await onExecuteOrder({
        symbol: targetAsset.symbol,
        side: targetSide,
        orderType: 'MARKET',
        quantity: quickQty,
        stopLoss: slNum > 0 ? slNum : undefined,
        takeProfit: tpNum > 0 ? tpNum : undefined,
        exchange: activeExchange ? activeExchange.label : 'Simulador Local',
        exchangeId: selectedExchangeId,
      });

      const brokerName = isCapitalSelected
        ? `Capital.com ${activeExchange?.mode === 'Paper' ? 'Demo' : 'Live'}`
        : 'Simulador Local';

      const okMsg = `${targetSide === 'BUY' ? 'Compra' : 'Venta'} ejecutada en ${brokerName}: ${quickQty} ${targetAsset.symbol} · SL $${levels.sl} · TP $${levels.tp}.`;
      setQuickFeedback({ type: 'ok', text: okMsg });
      setOrderMessage({ type: 'ok', text: okMsg });
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : 'No se pudo enviar la orden rápida.';
      setQuickFeedback({ type: 'err', text: `${targetAsset.symbol}: ${errMsg}` });
      setOrderMessage({ type: 'err', text: errMsg });
    } finally {
      setQuickBusyKey(null);
    }
  };

  const totalOpenCount =
    positions.length +
    (capitalSnapshot?.positions.length ?? 0) +
    (capitalSnapshot?.workingOrders.length ?? 0);

  const handleCloseAllNow = async () => {
    setCloseAllFeedback(null);
    try {
      const res = await onCloseAllPositions();
      setCloseAllFeedback({ type: 'ok', text: res.message });
    } catch (err: unknown) {
      setCloseAllFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'No se pudieron cerrar todas las posiciones.',
      });
    }
  };

  const handleRulePatch = async (patch: Partial<TradingRulesConfig>) => {
    setRulesBusy(true);
    try {
      await onUpdateTradingRules(patch);
      if (patch.scheduleEnabled === false) {
        setQuickFeedback((prev) => (prev?.type === 'err' ? null : prev));
        setOrderMessage((prev) => (prev?.type === 'err' ? null : prev));
      }
    } finally {
      setRulesBusy(false);
    }
  };

  const handleSetAnalysisMode = async (enabled: boolean) => {
    if (enabled === aiAnalysisEnabled || aiToggleBusy) return;
    setAiToggleBusy(true);
    setAiScanError(null);
    try {
      await onToggleAiAnalysis(enabled);
    } finally {
      setAiToggleBusy(false);
    }
  };

  const handleScanWatchlistWithAI = async () => {
    setAiScanError(null);
    const list = filteredWatchlistAssets.slice(0, 6).map((a) => a.symbol);
    if (list.length === 0) return;
    try {
      await onScanFavoritesWithAI(list, timeframe);
    } catch (err: unknown) {
      setAiScanError(
        err instanceof Error ? err.message : 'No se pudo consultar IA y noticias mundiales.',
      );
    }
  };

  return (
    <div className="space-y-6">
      {/* 1. Clear "Cuánto Tengo" Money Summary Bar + One-Tap Close All */}
      <section
        aria-label="Resumen claro de tu saldo y posición"
        data-testid="money-summary-bar"
        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 sm:p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Wallet className="w-4 h-4 text-emerald-500 shrink-0" aria-hidden="true" />
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Tu Dinero Hoy (Resumen Claro)
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="close-all-positions-btn"
              disabled={closeAllBusy || totalOpenCount === 0}
              onClick={() => void handleCloseAllNow()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-45 px-3 py-1.5 text-xs font-semibold text-white transition-colors whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              {closeAllBusy
                ? 'Cerrando todas...'
                : `Cerrar / Cancelar Todas (${totalOpenCount})`}
            </button>
            <button
              type="button"
              onClick={onOpenManual}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <BookOpen className="w-3.5 h-3.5 text-emerald-500" aria-hidden="true" />
              Manual y Sincronización
            </button>
            <button
              type="button"
              onClick={onOpenPortfolio}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Briefcase className="w-3.5 h-3.5" aria-hidden="true" />
              Depositar / Ver Cartera
            </button>
            {!capitalConnected && (
              <button
                type="button"
                onClick={onOpenSecurity}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 px-3 py-1.5 text-xs font-medium text-white whitespace-nowrap"
              >
                Conectar Capital.com Demo
              </button>
            )}
          </div>
        </div>

        {closeAllFeedback && (
          <div
            role="status"
            className={`flex items-center justify-between gap-2 rounded-lg border px-3.5 py-2 text-xs ${
              closeAllFeedback.type === 'ok'
                ? 'border-emerald-500/40 bg-emerald-50 dark:bg-emerald-950/35 text-emerald-800 dark:text-emerald-300'
                : 'border-rose-500/40 bg-rose-50 dark:bg-rose-950/35 text-rose-800 dark:text-rose-300'
            }`}
          >
            <span>{closeAllFeedback.text}</span>
            <button
              type="button"
              onClick={() => setCloseAllFeedback(null)}
              className="opacity-70 hover:opacity-100"
              aria-label="Cerrar aviso de cierre masivo"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Connected Capital.com Real-Time Account Comparison Strip */}
        {capitalConnected && (
          <div
            data-testid="capital-live-sync-box"
            className="rounded-lg border border-emerald-500/40 bg-emerald-50/60 dark:bg-emerald-950/25 p-3.5 space-y-2.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-bold text-emerald-800 dark:text-emerald-300">
                Cuenta Conectada: Capital.com{' '}
                {capitalSnapshot?.exchange.mode === 'Live' ? 'Live (Real)' : 'Demo'} · Sincronizada cada {refreshIntervalSec}s
              </div>
              <div className="flex items-center gap-2 text-[11px] font-mono text-slate-600 dark:text-slate-300">
                {capitalSnapshot && <span>Última lectura: {formatTimeOnly(capitalSnapshot.syncedAt)}</span>}
                <button
                  type="button"
                  onClick={onRefreshCapital}
                  disabled={capitalSyncing}
                  className="inline-flex items-center gap-1 rounded border border-emerald-500/40 bg-white dark:bg-slate-900 px-2 py-0.5 text-[11px] font-sans font-medium text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-slate-800"
                >
                  <RefreshCw className={`w-3 h-3 ${capitalSyncing ? 'animate-spin' : ''}`} aria-hidden="true" />
                  Refrescar
                </button>
              </div>
            </div>

            {capitalAccount ? (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div>
                    <span className="block text-[11px] text-slate-600 dark:text-slate-400">
                      Balance Capital.com
                    </span>
                    <strong className="text-sm sm:text-base font-mono tabular-nums text-slate-900 dark:text-white">
                      {capitalAccount.currency} {(capitalAccount.balance + capitalAccount.profitLoss).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </strong>
                  </div>
                  <div>
                    <span className="block text-[11px] text-slate-600 dark:text-slate-400">
                      Disponible para operar
                    </span>
                    <strong className="text-sm sm:text-base font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                      {capitalAccount.currency} {capitalAccount.available.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </strong>
                  </div>
                  <div>
                    <span className="block text-[11px] text-slate-600 dark:text-slate-400">
                      Ganancia / Pérdida en vivo
                    </span>
                    <strong
                      className={`text-sm sm:text-base font-mono tabular-nums ${
                        capitalAccount.profitLoss >= 0
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {capitalAccount.profitLoss >= 0 ? '+' : ''}
                      {capitalAccount.profitLoss.toFixed(2)} {capitalAccount.currency}
                    </strong>
                  </div>
                  <div>
                    <span className="block text-[11px] text-slate-600 dark:text-slate-400">
                      Posiciones abiertas allá
                    </span>
                    <strong className="text-sm sm:text-base font-mono tabular-nums text-slate-900 dark:text-white">
                      {capitalSnapshot?.positions.length ?? 0} operación(es)
                    </strong>
                  </div>
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-300">
                  Compara estos montos con tu cuenta original en Capital.com: ambos muestran exactamente el mismo saldo y P&amp;L en vivo.
                </p>
              </>
            ) : capitalSyncError ? (
              <p className="text-xs text-rose-600 dark:text-rose-400">{capitalSyncError}</p>
            ) : (
              <p className="text-xs text-slate-600 dark:text-slate-300">
                Consultando saldo en directo desde Capital.com...
              </p>
            )}
          </div>
        )}

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <span className="block text-xs text-slate-500 dark:text-slate-400">
              Patrimonio Total
            </span>
            <span
              data-testid="terminal-total-equity"
              className="mt-0.5 block text-lg sm:text-xl font-mono tabular-nums font-bold text-slate-900 dark:text-white"
            >
              {formatCurrency(portfolioSummary.totalEquity)}
            </span>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Efectivo + acciones/cripto
            </span>
          </div>

          <div>
            <span className="block text-xs text-slate-500 dark:text-slate-400">
              Efectivo Libre (para comprar)
            </span>
            <span
              data-testid="terminal-cash-balance"
              className="mt-0.5 block text-lg sm:text-xl font-mono tabular-nums font-bold text-emerald-600 dark:text-emerald-400"
            >
              {formatCurrency(portfolioSummary.cashBalance)}
            </span>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Disponible inmediato
            </span>
          </div>

          <div>
            <span className="block text-xs text-slate-500 dark:text-slate-400">
              Invertido y Ganancia / Pérdida
            </span>
            <span className="mt-0.5 block text-lg sm:text-xl font-mono tabular-nums font-bold text-slate-900 dark:text-white">
              {formatCurrency(portfolioSummary.investedValue)}
            </span>
            <span
              className={`text-[11px] font-mono tabular-nums font-semibold ${
                portfolioSummary.unrealizedPnl >= 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              P&L abierto: {portfolioSummary.unrealizedPnl >= 0 ? '+' : ''}
              {formatCurrency(portfolioSummary.unrealizedPnl)}
            </span>
          </div>

          <div>
            <span className="block text-xs text-slate-500 dark:text-slate-400">
              Tienes en {asset.symbol}
            </span>
            <span className="mt-0.5 block text-lg sm:text-xl font-mono tabular-nums font-bold text-slate-900 dark:text-white">
              {currentHolding ? `${currentHolding.quantity} uds` : '0 uds'}
            </span>
            <span
              className={`text-[11px] font-mono tabular-nums ${
                currentHolding
                  ? currentHoldingPnl >= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {currentHolding
                ? `Valor ${formatCurrency(currentHoldingValue)} (${currentHoldingPnl >= 0 ? '+' : ''}${formatCurrency(currentHoldingPnl)})`
                : 'Sin posición abierta'}
            </span>
          </div>
        </div>

        {/* Active Risk Guard Monitor for Open Trades */}
        {((capitalSnapshot?.positions.length ?? 0) > 0 || positions.length > 0) && (
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-slate-900 dark:text-white">
                Protección en Vivo de Posiciones Abiertas ({positions.length + (capitalSnapshot?.positions.length ?? 0)})
              </span>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                {tradingRules.fixedDollarRuleEnabled
                  ? `Corte programado activo: +$${tradingRules.fixedDollarTakeProfitUsd.toFixed(2)} / -$${tradingRules.fixedDollarStopLossUsd.toFixed(2)} USD`
                  : tradingRules.secondStopLossEnabled
                    ? `2º Stop-Loss en TP activo: se arma al ${tradingRules.tpActivationPct}% y cierra si cae ${tradingRules.tpTrailingDropPct}%`
                    : 'Protección automática pausada'}
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2">
              {capitalSnapshot?.positions.map((cp) => {
                const gs = guardStatuses[`CAP:${cp.dealId}`];
                return (
                  <div
                    key={cp.dealId}
                    className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 px-3 py-2 text-[11px] flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 dark:text-white truncate">
                        Capital.com · {cp.epic} ({cp.direction})
                      </div>
                      <div className="text-slate-500 dark:text-slate-400 font-mono">
                        {gs?.secondSlArmed
                          ? `2º SL Armado · Piso +$${gs.secondSlFloorUsd?.toFixed(2)} (Pico +$${gs.peakUsd.toFixed(2)})`
                          : tradingRules.fixedDollarRuleEnabled
                            ? `Corte en +$${tradingRules.fixedDollarTakeProfitUsd} / -$${tradingRules.fixedDollarStopLossUsd}`
                            : `Progreso TP: ${gs?.progressPct ?? 0}% (arma al ${tradingRules.tpActivationPct}%)`}
                      </div>
                    </div>
                    <span
                      className={`font-mono tabular-nums font-bold shrink-0 ${
                        cp.upl >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {cp.upl >= 0 ? '+' : ''}
                      {cp.upl.toFixed(2)} {cp.currency}
                    </span>
                  </div>
                );
              })}

              {positions.map((lp) => {
                const liveAsset = assets.find((a) => a.symbol === lp.symbol);
                const curPrice = liveAsset?.price ?? lp.avgEntryPrice;
                const upl = (curPrice - lp.avgEntryPrice) * lp.quantity;
                const gs = guardStatuses[`LOCAL:${lp.symbol}`];
                return (
                  <div
                    key={lp.symbol}
                    className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 px-3 py-2 text-[11px] flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 dark:text-white truncate">
                        Local · {lp.symbol} ({lp.quantity} uds)
                      </div>
                      <div className="text-slate-500 dark:text-slate-400 font-mono">
                        {gs?.secondSlArmed
                          ? `2º SL Armado · Piso +$${gs.secondSlFloorUsd?.toFixed(2)} (Pico +$${gs.peakUsd.toFixed(2)})`
                          : tradingRules.fixedDollarRuleEnabled
                            ? `Corte en +$${tradingRules.fixedDollarTakeProfitUsd} / -$${tradingRules.fixedDollarStopLossUsd}`
                            : `Progreso TP: ${gs?.progressPct ?? 0}% (arma al ${tradingRules.tpActivationPct}%)`}
                      </div>
                    </div>
                    <span
                      className={`font-mono tabular-nums font-bold shrink-0 ${
                        upl >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {upl >= 0 ? '+' : ''}
                      {formatCurrency(upl)}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* 1B. Control de Horario (06:00–10:00 AM), Regla $1 USD, Doble Stop-Loss y Velocidad (2s / 5s) */}
      <section
        aria-label="Reglas de horario, doble stop-loss y actualización"
        data-testid="risk-schedule-control-bar"
        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 sm:p-5 space-y-3"
      >
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          {/* Horario 06:00 - 10:00 AM */}
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-emerald-500 shrink-0" aria-hidden="true" />
              <span className="text-xs font-bold text-slate-900 dark:text-white">
                Horario ({tradingRules.startTime} – {tradingRules.endTime})
              </span>
            </div>
            <span
              className={`font-mono tabular-nums text-xs font-semibold ${
                scheduleEval.canOpenNewTrades
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              {scheduleEval.currentTimeLabel} ·{' '}
              {!tradingRules.scheduleEnabled
                ? 'Modo Libre (Pruebas)'
                : scheduleEval.isWithinWindow
                  ? 'Dentro de horario'
                  : 'Fuera de horario (bloqueado)'}
            </span>
            <button
              type="button"
              data-testid="toggle-schedule-btn"
              disabled={rulesBusy}
              onClick={() => void handleRulePatch({ scheduleEnabled: !tradingRules.scheduleEnabled })}
              className={`rounded-md border px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
                tradingRules.scheduleEnabled
                  ? 'border-emerald-500/50 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                  : 'border-amber-500/50 bg-amber-50 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300'
              }`}
            >
              {tradingRules.scheduleEnabled ? 'Horario Activo' : 'Horario Desactivado'}
            </button>
          </div>

          {/* Toggles: Corte $1 + 2º Stop-Loss + Frecuencia 2s/5s + Editar */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="toggle-fixed-dollar-btn"
              disabled={rulesBusy}
              onClick={() =>
                void handleRulePatch({
                  fixedDollarRuleEnabled: !tradingRules.fixedDollarRuleEnabled,
                })
              }
              title="Cierra automáticamente al alcanzar +$1 USD de ganancia o -$1 USD de pérdida"
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                tradingRules.fixedDollarRuleEnabled
                  ? 'border-emerald-500/50 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
              }`}
            >
              <Shield className="w-3.5 h-3.5" aria-hidden="true" />
              Corte ${tradingRules.fixedDollarTakeProfitUsd} / -${tradingRules.fixedDollarStopLossUsd}:{' '}
              {tradingRules.fixedDollarRuleEnabled ? 'Activo' : 'Desactivado'}
            </button>

            <button
              type="button"
              data-testid="toggle-second-sl-btn"
              disabled={rulesBusy}
              onClick={() =>
                void handleRulePatch({
                  secondStopLossEnabled: !tradingRules.secondStopLossEnabled,
                })
              }
              title="Al llegar a la mitad (50%) del Take-Profit, arma un 2º Stop-Loss que cierra si retrocede 10%"
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                tradingRules.secondStopLossEnabled
                  ? 'border-sky-500/50 bg-sky-50 dark:bg-sky-950/30 text-sky-700 dark:text-sky-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
              }`}
            >
              2º SL en TP ({tradingRules.tpActivationPct}% / -{tradingRules.tpTrailingDropPct}%):{' '}
              {tradingRules.secondStopLossEnabled ? 'Activo' : 'Pausado'}
            </button>

            <div
              role="group"
              aria-label="Frecuencia de actualización"
              className="inline-flex items-center gap-1 rounded-md bg-slate-100 dark:bg-slate-800/80 p-0.5"
            >
              <Timer className="w-3.5 h-3.5 ml-1.5 text-slate-500" aria-hidden="true" />
              {([2, 5] as const).map((sec) => (
                <button
                  key={sec}
                  type="button"
                  data-testid={`refresh-rate-${sec}s`}
                  onClick={() => void onChangeRefreshInterval(sec)}
                  className={`px-2 py-1 text-[11px] font-mono font-semibold rounded transition-colors ${
                    refreshIntervalSec === sec
                      ? 'bg-white dark:bg-slate-900 text-emerald-600 dark:text-emerald-400 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {sec}s
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setRulesEditOpen((v) => !v)}
              className="rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              {rulesEditOpen ? 'Ocultar ajustes' : 'Ajustar reglas'}
            </button>
          </div>
        </div>

        <p className="text-[11px] text-slate-500 dark:text-slate-400">
          {tradingRules.fixedDollarRuleEnabled
            ? `Regla $1 activa: las operaciones se cerrarán automáticamente al ganar +$${tradingRules.fixedDollarTakeProfitUsd.toFixed(2)} USD o perder -$${tradingRules.fixedDollarStopLossUsd.toFixed(2)} USD. Desactívala para dejar correr ganancias mayores.`
            : `Modo ganancias extendidas activo: el 2º Stop-Loss en Take-Profit se armará al alcanzar el ${tradingRules.tpActivationPct}% de tu Take-Profit y cerrará para proteger ganancias si retrocede ${tradingRules.tpTrailingDropPct}%.`}
        </p>

        {rulesEditOpen && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 pt-3 border-t border-slate-200 dark:border-slate-800 text-xs">
            <div>
              <label htmlFor="rule-start" className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                Hora inicio
              </label>
              <input
                id="rule-start"
                type="time"
                value={tradingRules.startTime}
                onChange={(e) => void handleRulePatch({ startTime: e.target.value })}
                className="w-full rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 font-mono text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label htmlFor="rule-end" className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                Hora límite
              </label>
              <input
                id="rule-end"
                type="time"
                value={tradingRules.endTime}
                onChange={(e) => void handleRulePatch({ endTime: e.target.value })}
                className="w-full rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 font-mono text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label htmlFor="rule-tp-usd" className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                Corte Ganancia ($)
              </label>
              <input
                id="rule-tp-usd"
                type="number"
                step="0.5"
                min="0.5"
                value={tradingRules.fixedDollarTakeProfitUsd}
                onChange={(e) =>
                  void handleRulePatch({ fixedDollarTakeProfitUsd: Number(e.target.value) || 1 })
                }
                className="w-full rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 font-mono text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label htmlFor="rule-sl-usd" className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                Corte Pérdida ($)
              </label>
              <input
                id="rule-sl-usd"
                type="number"
                step="0.5"
                min="0.5"
                value={tradingRules.fixedDollarStopLossUsd}
                onChange={(e) =>
                  void handleRulePatch({ fixedDollarStopLossUsd: Number(e.target.value) || 1 })
                }
                className="w-full rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 font-mono text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label htmlFor="rule-act-pct" className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                Armar 2º SL (% TP)
              </label>
              <input
                id="rule-act-pct"
                type="number"
                step="5"
                min="10"
                max="95"
                value={tradingRules.tpActivationPct}
                onChange={(e) =>
                  void handleRulePatch({ tpActivationPct: Number(e.target.value) || 50 })
                }
                className="w-full rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 font-mono text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label htmlFor="rule-drop-pct" className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                Retroceso máx (%)
              </label>
              <input
                id="rule-drop-pct"
                type="number"
                step="1"
                min="1"
                max="80"
                value={tradingRules.tpTrailingDropPct}
                onChange={(e) =>
                  void handleRulePatch({ tpTrailingDropPct: Number(e.target.value) || 10 })
                }
                className="w-full rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 font-mono text-slate-900 dark:text-white"
              />
            </div>
          </div>
        )}
      </section>

      {/* 2. Automatic Buy / Sell Radar ("Qué Comprar, Cómo Comprar y Cuándo Vender") */}
      <section
        aria-label="Radar automático de oportunidades"
        data-testid="auto-signal-radar"
        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 sm:p-5 space-y-4"
      >
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Radar className="w-4 h-4 text-emerald-500 shrink-0" aria-hidden="true" />
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Radar Automático: Qué Comprar, Cómo Comprar y Cuándo Vender
              </h2>
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Cómo operar: 1) Revisa tu efectivo arriba · 2) Elige una señal COMPRAR o VENDER y pulsa{' '}
              <strong className="text-slate-700 dark:text-slate-200">Cargar en Boleta</strong> · 3) Verifica el Stop-Loss y confirma tu orden.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleToggleAuto()}
              disabled={autoToggleBusy}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                autoSignalsEnabled
                  ? 'border-emerald-500/50 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
              }`}
            >
              {autoSignalsEnabled ? (
                <Bell className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <BellOff className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              {autoSignalsEnabled ? 'Avisos Automáticos: Activos' : 'Avisos Automáticos: Pausados'}
            </button>

            <button
              type="button"
              onClick={onToggleSoundAlerts}
              aria-label="Activar o silenciar sonido de avisos"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              {soundAlerts ? (
                <Volume2 className="w-3.5 h-3.5 text-emerald-500" aria-hidden="true" />
              ) : (
                <VolumeX className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
              )}
              {soundAlerts ? 'Sonido' : 'Silencio'}
            </button>

            {onEnablePush && pushPermission && pushPermission !== 'unsupported' && (
              <button
                type="button"
                disabled={pushBusy}
                onClick={() => void onEnablePush()}
                title={
                  pushPermission === 'granted'
                    ? 'Service Worker activo para alertas en segundo plano'
                    : 'Activar alertas nativas del navegador cuando la pestaña esté inactiva'
                }
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  pushPermission === 'granted'
                    ? 'border-emerald-500/40 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                    : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <Bell className="w-3.5 h-3.5" aria-hidden="true" />
                {pushBusy
                  ? 'Activando...'
                  : pushPermission === 'granted'
                    ? swState === 'ready'
                      ? 'Push 2º Plano: Activo'
                      : 'Push: Activo'
                    : 'Activar Push'}
              </button>
            )}

            {signals.length > 4 && (
              <button
                type="button"
                onClick={() => setShowAllRadar((v) => !v)}
                className="rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                {showAllRadar ? 'Ver Top 4' : `Ver todos (${signals.length})`}
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
          {displayedSignals.map((sig) => {
            const isBuy = sig.action === 'COMPRAR';
            const isSell = sig.action === 'VENDER';
            const actionLabel = sig.action === 'MANTENER' ? 'ESPERAR' : sig.action;
            const actionColor = isBuy
              ? 'text-emerald-600 dark:text-emerald-400'
              : isSell
                ? 'text-rose-600 dark:text-rose-400'
                : 'text-amber-600 dark:text-amber-400';

            return (
              <div
                key={sig.symbol}
                className={`rounded-lg border p-3.5 flex flex-col justify-between gap-3 transition-colors ${
                  sig.symbol === asset.symbol
                    ? 'border-emerald-500/70 bg-emerald-50/40 dark:bg-emerald-950/20'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50'
                }`}
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-xs font-bold text-slate-900 dark:text-white">
                        {sig.symbol}{' '}
                        <span className="font-normal text-slate-500 dark:text-slate-400">
                          · ${formatPrice(sig.price, sig.decimals)}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[165px]">
                        {sig.name}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className={`text-xs font-bold tracking-wide ${actionColor}`}>
                        {actionLabel}
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {sig.confidence}% conf.
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-1.5 pt-2 border-t border-slate-200/80 dark:border-slate-800 text-[11px] font-mono tabular-nums">
                    <div>
                      <span className="block text-[10px] font-sans text-slate-500 dark:text-slate-400">
                        Cómo entrar
                      </span>
                      <strong className="text-slate-900 dark:text-white">
                        ${formatPrice(sig.suggestedEntry, sig.decimals)}
                      </strong>
                    </div>
                    <div>
                      <span className="block text-[10px] font-sans text-slate-500 dark:text-slate-400">
                        Vender si baja
                      </span>
                      <strong className="text-rose-600 dark:text-rose-400">
                        ${formatPrice(sig.suggestedStopLoss, sig.decimals)}
                      </strong>
                    </div>
                    <div>
                      <span className="block text-[10px] font-sans text-slate-500 dark:text-slate-400">
                        Vender ganancia
                      </span>
                      <strong className="text-emerald-600 dark:text-emerald-400">
                        ${formatPrice(sig.suggestedTakeProfit, sig.decimals)}
                      </strong>
                    </div>
                  </div>

                  <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-snug line-clamp-2">
                    {sig.reasons[0]}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => handleLoadSignalIntoTicket(sig)}
                  className={`w-full rounded-md py-1.5 px-3 text-xs font-semibold transition-colors whitespace-nowrap ${
                    isBuy
                      ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                      : isSell
                        ? 'bg-rose-600 hover:bg-rose-700 text-white'
                        : 'border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  Cargar en Boleta
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {/* Live Watchlist + Individual Zoomable Charts + Quantitative Quick-Trade Grid */}
      <section
        aria-label="Activos y divisas en vivo con gráfico individual y compra directa"
        data-testid="watchlist-quick-trade-grid"
        className="space-y-3"
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-4 py-3.5">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                {watchlistFilter === 'FAVORITES'
                  ? 'Mis Favoritos (Vista Rápida)'
                  : watchlistFilter === 'DIVISAS'
                    ? 'Divisas en Vivo (Forex)'
                    : 'Todos los Instrumentos y Divisas'}
              </h3>
              <span className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400">
                Actualización cada {refreshIntervalSec}s
              </span>
            </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
              Marca con la estrella (<span className="text-amber-500">★</span>) tus divisas o activos preferidos para ver solo los que necesitas en{' '}
              <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                {activeExchange
                  ? `${activeExchange.label} (${activeExchange.mode === 'Paper' ? 'Demo' : 'Real'})`
                  : 'Simulador Local'}
              </span>
              .
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {/* Segmented Mode Selector: IA + Internet Mundial vs Sistemas Típicos */}
            <div
              role="group"
              aria-label="Modo de análisis de compra y venta"
              data-testid="analysis-mode-toggle"
              className="inline-flex items-center rounded-lg bg-slate-100 dark:bg-slate-800/80 p-1"
            >
              <button
                type="button"
                data-testid="mode-ai-web-btn"
                disabled={aiToggleBusy}
                onClick={() => void handleSetAnalysisMode(true)}
                className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap ${
                  aiAnalysisEnabled
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Globe className="w-3 h-3" aria-hidden="true" />
                IA + Noticias Mundiales
              </button>
              <button
                type="button"
                data-testid="mode-classic-tech-btn"
                disabled={aiToggleBusy}
                onClick={() => void handleSetAnalysisMode(false)}
                className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap ${
                  !aiAnalysisEnabled
                    ? 'bg-white dark:bg-slate-900 text-sky-600 dark:text-sky-400 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Cpu className="w-3 h-3" aria-hidden="true" />
                Sistemas Típicos (Técnico)
              </button>
            </div>

            {aiAnalysisEnabled && (
              <button
                type="button"
                data-testid="scan-favorites-ai-btn"
                disabled={aiScanBusy || filteredWatchlistAssets.length === 0}
                onClick={() => void handleScanWatchlistWithAI()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/50 bg-emerald-50 dark:bg-emerald-950/30 hover:bg-emerald-100 dark:hover:bg-emerald-900/40 disabled:opacity-50 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 transition-colors whitespace-nowrap"
              >
                <BrainCircuit className={`w-3.5 h-3.5 ${aiScanBusy ? 'animate-pulse' : ''}`} aria-hidden="true" />
                {aiScanBusy ? 'Consultando Internet...' : 'Evaluar con IA + Internet'}
              </button>
            )}

            {/* Favorites / Divisas / Todas segmented filter */}
            <div
              role="group"
              aria-label="Filtrar lista de divisas y activos"
              className="inline-flex items-center rounded-lg bg-slate-100 dark:bg-slate-800/80 p-1"
            >
              <button
                type="button"
                data-testid="filter-favorites-btn"
                onClick={() => setWatchlistFilter('FAVORITES')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap ${
                  watchlistFilter === 'FAVORITES'
                    ? 'bg-white dark:bg-slate-900 text-amber-600 dark:text-amber-400 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Star className="w-3 h-3 fill-current" aria-hidden="true" />
                Favoritos ({favoriteSymbols.length})
              </button>
              <button
                type="button"
                data-testid="filter-divisas-btn"
                onClick={() => setWatchlistFilter('DIVISAS')}
                className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap ${
                  watchlistFilter === 'DIVISAS'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Divisas ({divisasCount})
              </button>
              <button
                type="button"
                data-testid="filter-all-btn"
                onClick={() => setWatchlistFilter('ALL')}
                className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap ${
                  watchlistFilter === 'ALL'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Todas ({assets.length})
              </button>
            </div>

            {/* Global Timeframe for Card Charts */}
            <div
              role="group"
              aria-label="Temporalidad de gráficos"
              className="inline-flex items-center rounded-lg bg-slate-100 dark:bg-slate-800/80 p-1"
            >
              {TIMEFRAMES.map((tf) => (
                <button
                  key={tf}
                  type="button"
                  onClick={() => onChangeTimeframe(tf)}
                  className={`px-2 py-1 text-[11px] font-mono font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    timeframe === tf
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {tf}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={toggleAllCharts}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              {allChartsHidden ? (
                <>
                  <Eye className="w-3.5 h-3.5 text-emerald-500" aria-hidden="true" />
                  Mostrar gráficos
                </>
              ) : (
                <>
                  <EyeOff className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                  Ocultar todos
                </>
              )}
            </button>

            <div className="flex items-center gap-1.5">
              <span className="text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                Monto:
              </span>
              <div
                role="group"
                aria-label="Monto rápido de operación"
                className="inline-flex items-center rounded-lg bg-slate-100 dark:bg-slate-800/80 p-1"
              >
                {[100, 250, 500, 1000].map((amt) => (
                  <button
                    key={amt}
                    type="button"
                    onClick={() => setQuickAmountUsd(amt)}
                    className={`px-2 py-1 text-[11px] font-mono tabular-nums font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      quickAmountUsd === amt
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    ${amt}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        {aiScanError && (
          <div
            role="alert"
            className="flex items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-50 dark:bg-amber-950/35 px-3.5 py-2 text-xs text-amber-800 dark:text-amber-300"
          >
            <div className="flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{aiScanError}</span>
            </div>
            <button
              type="button"
              onClick={() => setAiScanError(null)}
              aria-label="Cerrar error de IA"
              className="opacity-70 hover:opacity-100"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {quickFeedback && (
          <div
            role="status"
            data-testid="quick-trade-feedback"
            className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3.5 py-2.5 text-xs ${
              quickFeedback.type === 'ok'
                ? 'border-emerald-500/40 bg-emerald-50 dark:bg-emerald-950/35 text-emerald-800 dark:text-emerald-300'
                : 'border-rose-500/40 bg-rose-50 dark:bg-rose-950/35 text-rose-800 dark:text-rose-300'
            }`}
          >
            <div className="flex items-center gap-2">
              {quickFeedback.type === 'ok' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
              ) : (
                <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
              )}
              <span>{quickFeedback.text}</span>
            </div>
            {quickFeedback.type === 'err' && !scheduleEval.canOpenNewTrades && (
              <button
                type="button"
                disabled={rulesBusy}
                onClick={() => void handleRulePatch({ scheduleEnabled: false })}
                className="rounded-md bg-amber-600 hover:bg-amber-700 px-2.5 py-1 text-[11px] font-semibold text-white whitespace-nowrap"
              >
                Desactivar horario ahora
              </button>
            )}
          </div>
        )}

        {filteredWatchlistAssets.length === 0 ? (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-8 text-center space-y-3">
            <Star className="w-8 h-8 mx-auto text-amber-500/70" aria-hidden="true" />
            <p className="text-sm text-slate-600 dark:text-slate-300">
              No tienes divisas ni activos marcados en <strong>Mis Favoritos</strong> aún.
            </p>
            <button
              type="button"
              onClick={() => setWatchlistFilter('ALL')}
              className="rounded-lg bg-emerald-600 hover:bg-emerald-700 px-4 py-2 text-xs font-semibold text-white"
            >
              Ver todas y elegir favoritas
            </button>
          </div>
        ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filteredWatchlistAssets.map((item) => {
            const active = item.symbol === asset.symbol;
            const up = item.changePct >= 0;
            const isFav = favoriteSet.has(item.symbol);
            const itemSignal = signalBySymbol.get(item.symbol);
            const aiVerdict = aiAnalysisEnabled ? cardAiVerdicts[item.symbol] : undefined;
            const sigAction = aiVerdict?.action ?? (itemSignal?.action ?? 'MANTENER');
            const sigConfidence = aiVerdict?.confidence ?? itemSignal?.confidence;
            const sigLabel =
              sigAction === 'COMPRAR'
                ? 'COMPRAR'
                : sigAction === 'VENDER'
                  ? 'VENDER'
                  : 'ESPERAR';
            const sigColor =
              sigAction === 'COMPRAR'
                ? 'text-emerald-600 dark:text-emerald-400'
                : sigAction === 'VENDER'
                  ? 'text-rose-600 dark:text-rose-400'
                  : 'text-amber-600 dark:text-amber-400';

            const previewSide: OrderSide = sigAction === 'VENDER' ? 'SELL' : 'BUY';
            const previewLevels = computeSafeLevels(
              item.price,
              item.decimals,
              previewSide,
              aiVerdict?.stopLoss ?? itemSignal?.suggestedStopLoss,
              aiVerdict?.takeProfit ?? itemSignal?.suggestedTakeProfit,
            );
            const effectiveSignalForOrder: AssetSignal | undefined = itemSignal
              ? {
                  ...itemSignal,
                  action: aiVerdict ? (aiVerdict.action === 'ESPERAR' ? 'MANTENER' : aiVerdict.action) : itemSignal.action,
                  suggestedStopLoss: Number(previewLevels.sl),
                  suggestedTakeProfit: Number(previewLevels.tp),
                }
              : undefined;

            const buyingThis = quickBusyKey === `${item.symbol}:BUY`;
            const sellingThis = quickBusyKey === `${item.symbol}:SELL`;
            const anyBusyThis = buyingThis || sellingThis;
            const isChartHidden = Boolean(hiddenCharts[item.symbol]);
            const cardCandles =
              chartsBySymbol[item.symbol] && chartsBySymbol[item.symbol].length > 0
                ? chartsBySymbol[item.symbol]
                : item.symbol === asset.symbol
                  ? candles
                  : [];

            return (
              <div
                key={item.symbol}
                data-testid={`asset-quick-card-${item.symbol}`}
                className={`flex flex-col justify-between gap-3 rounded-xl border p-4 transition-colors ${
                  active
                    ? 'border-emerald-500/80 bg-emerald-50/40 dark:bg-emerald-950/20'
                    : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                {/* Top Card Header + Favorite + Chart Toggle */}
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onSelectSymbol(item.symbol)}
                      className="text-left min-w-0 focus-visible:outline-none"
                    >
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold text-slate-900 dark:text-white whitespace-nowrap">
                          {item.symbol}
                        </span>
                        <span
                          className={`inline-flex items-center gap-0.5 text-xs font-mono tabular-nums font-medium shrink-0 ${
                            up ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {up ? <ArrowUpRight className="w-3.5 h-3.5" /> : <ArrowDownRight className="w-3.5 h-3.5" />}
                          {formatPct(item.changePct)}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {item.name} ·{' '}
                        <span
                          className={
                            item.dataSource.startsWith('Capital.com')
                              ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                              : item.dataSource === 'Mercado en Vivo'
                                ? 'text-sky-600 dark:text-sky-400 font-semibold'
                                : 'text-amber-600 dark:text-amber-400'
                          }
                        >
                          {item.dataSource}
                        </span>
                      </div>
                    </button>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        data-testid={`fav-toggle-${item.symbol}`}
                        onClick={() => void onToggleFavorite(item.symbol)}
                        aria-label={isFav ? `Quitar ${item.symbol} de favoritos` : `Agregar ${item.symbol} a favoritos`}
                        title={isFav ? 'Quitar de Favoritos' : 'Agregar a Favoritos'}
                        className={`rounded-md border p-1 transition-colors ${
                          isFav
                            ? 'border-amber-400/60 bg-amber-50 dark:bg-amber-950/30 text-amber-500'
                            : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-400 hover:text-amber-500'
                        }`}
                      >
                        <Star className={`w-3.5 h-3.5 ${isFav ? 'fill-current' : ''}`} />
                      </button>

                      <button
                        type="button"
                        onClick={() => toggleSingleChart(item.symbol)}
                        aria-expanded={!isChartHidden}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 px-2 py-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                      >
                        {isChartHidden ? (
                          <>
                            <LineChart className="w-3 h-3 text-emerald-500" aria-hidden="true" />
                            Ver gráfico
                          </>
                        ) : (
                          <>
                            <EyeOff className="w-3 h-3" aria-hidden="true" />
                            Ocultar
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Price & Quantitative / AI Signal Summary */}
                  <div className="flex items-baseline justify-between gap-2">
                    <div>
                      <span className="text-lg font-mono tabular-nums font-bold text-slate-900 dark:text-white whitespace-nowrap">
                        ${formatPrice(item.price, item.decimals)}
                      </span>
                      {item.bid && item.offer && (
                        <div className="text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          Bid ${formatPrice(item.bid, item.decimals)} · Ask ${formatPrice(item.offer, item.decimals)}
                        </div>
                      )}
                    </div>
                    <div className="text-right text-xs">
                      <span className="text-slate-500 dark:text-slate-400 mr-1.5">
                        {aiVerdict ? 'IA:' : !aiAnalysisEnabled ? 'Técnico:' : 'Señal:'}
                      </span>
                      <span className={`font-bold tracking-wide whitespace-nowrap ${sigColor}`}>
                        {sigLabel}
                      </span>
                      <span className="ml-1.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {sigConfidence ? `${sigConfidence}%` : '—'}
                      </span>
                    </div>
                  </div>

                  {/* Grounding Reason (AI+World News or Classic System) */}
                  <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-snug line-clamp-2">
                    {aiVerdict
                      ? `IA + Noticias: ${aiVerdict.macroReason}`
                      : !aiAnalysisEnabled
                        ? `Sistema clásico: ${itemSignal?.reasons[0] ?? `Tendencia ${itemSignal?.trend ?? 'Neutral'} · RSI ${itemSignal?.rsi14?.toFixed(0) ?? '—'}`}`
                        : itemSignal?.reasons[0] ?? 'Pulsa "Evaluar con IA + Internet" arriba para analizar noticias mundiales.'}
                  </p>

                  {/* Collapsible & Zoomable Individual Asset/Currency Chart */}
                  {!isChartHidden && (
                    <ZoomableAssetChart
                      symbol={item.symbol}
                      candles={cardCandles}
                      decimals={item.decimals}
                      currentPrice={item.price}
                      stopLoss={Number(previewLevels.sl)}
                      takeProfit={Number(previewLevels.tp)}
                      onExpand={() => setZoomModalSymbol(item.symbol)}
                    />
                  )}

                  {/* Stop-Loss / Take-Profit Row */}
                  <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200/80 dark:border-slate-800 text-[11px] font-mono tabular-nums">
                    <div>
                      <span className="block font-sans text-[10px] text-slate-500 dark:text-slate-400">
                        Stop-Loss
                      </span>
                      <span className="font-semibold text-rose-600 dark:text-rose-400">
                        ${previewLevels.sl}
                      </span>
                    </div>
                    <div className="text-right">
                      <span className="block font-sans text-[10px] text-slate-500 dark:text-slate-400">
                        Take-Profit
                      </span>
                      <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                        ${previewLevels.tp}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Direct Buy / Sell Action Buttons */}
                <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800 flex items-center gap-1.5">
                  {sigAction === 'COMPRAR' ? (
                    <>
                      <button
                        type="button"
                        disabled={anyBusyThis}
                        onClick={() => void handleQuickCardOrder(item, 'BUY', effectiveSignalForOrder)}
                        className="flex-1 rounded-md bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 px-2.5 py-2 text-xs font-semibold text-white transition-colors whitespace-nowrap"
                      >
                        {buyingThis ? 'Comprando...' : 'Comprar SL/TP'}
                      </button>
                      <button
                        type="button"
                        disabled={anyBusyThis}
                        onClick={() => void handleQuickCardOrder(item, 'SELL', effectiveSignalForOrder)}
                        className="rounded-md border border-slate-200 dark:border-slate-700 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-60 px-3 py-2 text-xs font-medium text-rose-600 dark:text-rose-400 transition-colors whitespace-nowrap shrink-0"
                      >
                        {sellingThis ? '...' : 'Vender'}
                      </button>
                    </>
                  ) : sigAction === 'VENDER' ? (
                    <>
                      <button
                        type="button"
                        disabled={anyBusyThis}
                        onClick={() => void handleQuickCardOrder(item, 'SELL', effectiveSignalForOrder)}
                        className="flex-1 rounded-md bg-rose-600 hover:bg-rose-700 disabled:opacity-60 px-2.5 py-2 text-xs font-semibold text-white transition-colors whitespace-nowrap"
                      >
                        {sellingThis ? 'Vendiendo...' : 'Vender SL/TP'}
                      </button>
                      <button
                        type="button"
                        disabled={anyBusyThis}
                        onClick={() => void handleQuickCardOrder(item, 'BUY', effectiveSignalForOrder)}
                        className="rounded-md border border-slate-200 dark:border-slate-700 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 disabled:opacity-60 px-3 py-2 text-xs font-medium text-emerald-600 dark:text-emerald-400 transition-colors whitespace-nowrap shrink-0"
                      >
                        {buyingThis ? '...' : 'Comprar'}
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={anyBusyThis}
                        onClick={() => void handleQuickCardOrder(item, 'BUY', effectiveSignalForOrder)}
                        className="flex-1 rounded-md border border-emerald-500/40 bg-emerald-50/70 dark:bg-emerald-950/30 hover:bg-emerald-600 hover:text-white disabled:opacity-60 px-2.5 py-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300 transition-colors whitespace-nowrap"
                      >
                        {buyingThis ? '...' : 'Comprar'}
                      </button>
                      <button
                        type="button"
                        disabled={anyBusyThis}
                        onClick={() => void handleQuickCardOrder(item, 'SELL', effectiveSignalForOrder)}
                        className="flex-1 rounded-md border border-rose-500/40 bg-rose-50/70 dark:bg-rose-950/30 hover:bg-rose-600 hover:text-white disabled:opacity-60 px-2.5 py-2 text-xs font-semibold text-rose-700 dark:text-rose-300 transition-colors whitespace-nowrap"
                      >
                        {sellingThis ? '...' : 'Vender'}
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        )}
      </section>

      {/* Bottom Workspace Split: Bolsa-Selectable AI Analyzer (left) + Order Ticket (right) — Large Chart Removed */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Bolsa Analyzer (AI + Internet World News OR Classic Technical Systems) */}
        <div className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                {aiAnalysisEnabled ? (
                  <Globe className="w-4 h-4 text-emerald-500 shrink-0" aria-hidden="true" />
                ) : (
                  <Cpu className="w-4 h-4 text-sky-500 shrink-0" aria-hidden="true" />
                )}
                {aiAnalysisEnabled
                  ? 'Analizador IA + Noticias Mundiales (Internet)'
                  : 'Analizador por Sistemas Típicos (Técnico Clásico)'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {aiAnalysisEnabled
                  ? 'Combina noticias mundiales reales en Internet (Fed, geopolítica, macro) con precios en vivo para validar Compra o Venta.'
                  : 'IA desactivada: usa exclusivamente indicadores matemáticos típicos (EMA 20/50, RSI 14, MACD, Bollinger y ATR).'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div
                role="group"
                aria-label="Selector IA o Sistemas Típicos"
                className="inline-flex items-center rounded-md bg-slate-100 dark:bg-slate-800/80 p-0.5"
              >
                <button
                  type="button"
                  disabled={aiToggleBusy}
                  onClick={() => void handleSetAnalysisMode(true)}
                  className={`px-2 py-1 text-[11px] font-semibold rounded transition-colors ${
                    aiAnalysisEnabled
                      ? 'bg-emerald-600 text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  IA + Web
                </button>
                <button
                  type="button"
                  disabled={aiToggleBusy}
                  onClick={() => void handleSetAnalysisMode(false)}
                  className={`px-2 py-1 text-[11px] font-semibold rounded transition-colors ${
                    !aiAnalysisEnabled
                      ? 'bg-white dark:bg-slate-900 text-sky-600 dark:text-sky-400 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Técnico Clásico
                </button>
              </div>
              <select
                aria-label="Perfil de riesgo"
                value={riskProfile}
                onChange={(e) =>
                  void onChangeRiskProfile(
                    e.target.value as 'Conservador' | 'Moderado' | 'Agresivo',
                  )
                }
                className="rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200"
              >
                <option value="Conservador">Perfil: Conservador</option>
                <option value="Moderado">Perfil: Moderado</option>
                <option value="Agresivo">Perfil: Agresivo</option>
              </select>
            </div>
          </div>

          {/* Exchange / Bolsa + Asset + Timeframe Selectors */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label
                htmlFor="ai-bolsa-select"
                className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
              >
                Bolsa / Mercado a analizar
              </label>
              <select
                id="ai-bolsa-select"
                value={aiExchangeScope}
                onChange={(e) => {
                  setAiExchangeScope(e.target.value);
                  setAiRec(null);
                  setAiError(null);
                }}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white"
              >
                <option value="ALL">Todas las bolsas</option>
                {exchangeOptions.map((exName) => (
                  <option key={exName} value={exName}>
                    {exName}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="ai-asset-select"
                className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
              >
                Activo / Divisa de la bolsa
              </label>
              <select
                id="ai-asset-select"
                value={aiAsset.symbol}
                onChange={(e) => {
                  setAiTargetSymbol(e.target.value);
                  setAiRec(null);
                  setAiError(null);
                }}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white"
              >
                {aiFilteredAssets.map((a) => (
                  <option key={a.symbol} value={a.symbol}>
                    {a.symbol} · {a.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="ai-tf-select"
                className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
              >
                Temporalidad de lectura
              </label>
              <select
                id="ai-tf-select"
                value={timeframe}
                onChange={(e) => onChangeTimeframe(e.target.value as Timeframe)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-white"
              >
                {TIMEFRAMES.map((tf) => (
                  <option key={tf} value={tf}>
                    {tf}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Chosen Bolsa Instruments Quick Overview */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Instrumentos disponibles en {aiExchangeScope === 'ALL' ? 'todas las bolsas' : aiExchangeScope}:
            </div>
            <div className="flex flex-wrap gap-1.5">
              {aiFilteredAssets.map((item) => {
                const sig = signalBySymbol.get(item.symbol);
                const selectedForAi = item.symbol === aiAsset.symbol;
                return (
                  <button
                    key={item.symbol}
                    type="button"
                    onClick={() => {
                      setAiTargetSymbol(item.symbol);
                      setAiRec(null);
                      setAiError(null);
                    }}
                    className={`rounded-md border px-2.5 py-1 text-xs font-mono tabular-nums transition-colors ${
                      selectedForAi
                        ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 font-semibold'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    {item.symbol} · ${formatPrice(item.price, item.decimals)}
                    {sig ? ` (${sig.action === 'MANTENER' ? 'ESPERAR' : sig.action})` : ''}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Quantitative Snapshot + AI Output OR Classic Technical Breakdown */}
          {(() => {
            const targetSig = signalBySymbol.get(aiAsset.symbol);
            const activeAiRec = aiAnalysisEnabled ? aiRec : null;
            const displayAction =
              activeAiRec?.action ??
              (targetSig?.action === 'MANTENER'
                ? 'ESPERAR'
                : targetSig?.action ??
                  (aiAssetTechnicalSnapshot.action === 'MANTENER'
                    ? 'ESPERAR'
                    : aiAssetTechnicalSnapshot.action));
            const displayConfidence =
              activeAiRec?.confidence ?? targetSig?.confidence ?? aiAssetTechnicalSnapshot.confidence;
            const displayEntry =
              activeAiRec?.entryPrice ??
              targetSig?.suggestedEntry ??
              aiAsset.price;
            const displaySl =
              activeAiRec?.stopLoss ??
              targetSig?.suggestedStopLoss ??
              aiAssetTechnicalSnapshot.suggestedStopLoss;
            const displayTp =
              activeAiRec?.takeProfit ??
              targetSig?.suggestedTakeProfit ??
              aiAssetTechnicalSnapshot.suggestedTakeProfit;
            const displayRR =
              activeAiRec?.riskReward ??
              `1:${targetSig?.riskRewardRatio ?? aiAssetTechnicalSnapshot.riskRewardRatio}`;

            return (
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs text-slate-600 dark:text-slate-300">
                    <span className="font-semibold text-slate-900 dark:text-white">
                      {aiAsset.symbol} ({aiAsset.dataSource})
                    </span>{' '}
                    ·{' '}
                    {activeAiRec
                      ? 'Dictamen IA + Noticias Mundiales'
                      : aiAnalysisEnabled
                        ? 'Base Técnica (pulsa Analizar con IA para noticias reales)'
                        : 'Sistemas Típicos (EMA · RSI · MACD · Bollinger)'}
                  </div>
                  <span
                    className={`text-sm font-bold tracking-wide ${
                      displayAction === 'COMPRAR'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : displayAction === 'VENDER'
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-amber-600 dark:text-amber-400'
                    }`}
                  >
                    {displayAction} · {displayConfidence}% conf.
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1 text-xs font-mono tabular-nums">
                  <div>
                    <span className="block text-[11px] text-slate-500 dark:text-slate-400 font-sans">Entrada</span>
                    <strong className="text-slate-900 dark:text-white">
                      ${formatPrice(displayEntry, aiAsset.decimals)}
                    </strong>
                  </div>
                  <div>
                    <span className="block text-[11px] text-slate-500 dark:text-slate-400 font-sans">Stop-Loss</span>
                    <strong className="text-rose-600 dark:text-rose-400">
                      ${formatPrice(displaySl, aiAsset.decimals)}
                    </strong>
                  </div>
                  <div>
                    <span className="block text-[11px] text-slate-500 dark:text-slate-400 font-sans">Take-Profit</span>
                    <strong className="text-emerald-600 dark:text-emerald-400">
                      ${formatPrice(displayTp, aiAsset.decimals)}
                    </strong>
                  </div>
                  <div>
                    <span className="block text-[11px] text-slate-500 dark:text-slate-400 font-sans">Ratio R:B</span>
                    <strong className="text-slate-900 dark:text-white">{displayRR}</strong>
                  </div>
                </div>

                {activeAiRec ? (
                  <div className="pt-2.5 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                    {activeAiRec.macroContext && (
                      <div className="rounded-md border border-emerald-500/30 bg-emerald-50/70 dark:bg-emerald-950/30 p-2.5 text-xs text-slate-800 dark:text-slate-200">
                        <span className="block text-[10px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300 mb-1">
                          Contexto Mundial y Económico en Internet
                        </span>
                        {activeAiRec.macroContext}
                      </div>
                    )}
                    <p className="text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
                      {activeAiRec.thesis}
                    </p>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      Asignación sugerida: {activeAiRec.suggestedAllocationPct}% del capital · Generado a las{' '}
                      {formatTimeOnly(activeAiRec.generatedAt)}
                    </div>
                    <ol className="space-y-1 text-xs text-slate-700 dark:text-slate-300 list-decimal list-inside">
                      {activeAiRec.brokerSteps.map((step, idx) => (
                        <li key={idx}>{step}</li>
                      ))}
                    </ol>
                    {activeAiRec.sources && activeAiRec.sources.length > 0 && (
                      <div className="pt-1.5 border-t border-slate-200/80 dark:border-slate-800 space-y-1">
                        <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          Fuentes consultadas en vivo:
                        </span>
                        <div className="flex flex-wrap gap-2">
                          {activeAiRec.sources.map((src, i) => (
                            <a
                              key={i}
                              href={src.uri}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-0.5 text-[11px] text-emerald-700 dark:text-emerald-300 hover:underline"
                            >
                              <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
                              <span className="max-w-[180px] truncate">{src.title}</span>
                            </a>
                          ))}
                        </div>
                      </div>
                    )}
                    <p className="text-[11px] text-amber-700 dark:text-amber-300 pt-1">
                      {activeAiRec.riskWarning}
                    </p>
                  </div>
                ) : (
                  <div className="pt-2.5 border-t border-slate-200 dark:border-slate-800 space-y-2.5 text-xs text-slate-600 dark:text-slate-300">
                    {/* Classic Technical Indicators Grid */}
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 font-mono tabular-nums text-[11px]">
                      <div className="rounded border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 px-2.5 py-1.5">
                        <span className="block font-sans text-[10px] text-slate-500">EMA 20 / EMA 50</span>
                        <strong className="text-slate-900 dark:text-white">
                          {aiAssetTechnicalSnapshot.ema20?.toFixed(aiAsset.decimals) ?? '—'} /{' '}
                          {aiAssetTechnicalSnapshot.ema50?.toFixed(aiAsset.decimals) ?? '—'}
                        </strong>
                      </div>
                      <div className="rounded border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 px-2.5 py-1.5">
                        <span className="block font-sans text-[10px] text-slate-500">RSI (14)</span>
                        <strong className="text-slate-900 dark:text-white">
                          {aiAssetTechnicalSnapshot.rsi14?.toFixed(1) ?? '—'} ({aiAssetTechnicalSnapshot.trend})
                        </strong>
                      </div>
                      <div className="rounded border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 px-2.5 py-1.5">
                        <span className="block font-sans text-[10px] text-slate-500">MACD Histograma</span>
                        <strong className="text-slate-900 dark:text-white">
                          {aiAssetTechnicalSnapshot.macdHistogram?.toFixed(4) ?? '—'}
                        </strong>
                      </div>
                    </div>

                    {aiAssetTechnicalSnapshot.reasons.length > 0 && (
                      <ul className="space-y-1">
                        {aiAssetTechnicalSnapshot.reasons.map((r, i) => (
                          <li key={i} className="flex items-start gap-2">
                            <TrendingUp className="w-3.5 h-3.5 mt-0.5 text-emerald-500 shrink-0" aria-hidden="true" />
                            <span>{r}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            );
          })()}

          {aiError && aiAnalysisEnabled && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-50 dark:bg-amber-950/30 p-3 text-xs text-amber-800 dark:text-amber-300"
            >
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{aiError}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {aiAnalysisEnabled ? (
              <button
                type="button"
                onClick={() => void handleAnalyzeAI()}
                disabled={aiLoading}
                className="flex-1 inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 px-4 py-2.5 text-xs font-semibold text-white transition-colors whitespace-nowrap"
              >
                <BrainCircuit className="w-4 h-4" aria-hidden="true" />
                {aiLoading
                  ? `Buscando noticias mundiales y analizando ${aiAsset.symbol}...`
                  : `Analizar ${aiAsset.symbol} con IA + Noticias Mundiales`}
              </button>
            ) : (
              <div className="flex-1 rounded-lg border border-sky-500/30 bg-sky-50/70 dark:bg-sky-950/25 px-3 py-2 text-xs text-sky-800 dark:text-sky-300">
                Modo Sistemas Típicos activo: niveles calculados sin IA mediante EMA, RSI, MACD y Bollinger.
              </div>
            )}
            <button
              type="button"
              onClick={applySuggestedLevels}
              className="rounded-lg border border-slate-200 dark:border-slate-700 px-3.5 py-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              Cargar en Boleta
            </button>
          </div>
        </div>

        {/* Right: Order Execution Ticket (Clean, No Large Chart) */}
        <form
          ref={orderTicketRef}
          onSubmit={(e) => void handleOrderSubmit(e)}
          className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              Boleta de Orden · {asset.symbol}
            </h3>
            <span className="text-xs font-mono tabular-nums text-emerald-600 dark:text-emerald-400 font-semibold">
              Libre: {formatCurrency(cashBalance)}
            </span>
          </div>

          <div>
            <label
              htmlFor="ticket-symbol-select"
              className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
            >
              Instrumento a operar
            </label>
            <select
              id="ticket-symbol-select"
              value={asset.symbol}
              onChange={(e) => onSelectSymbol(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white"
            >
              {assets.map((a) => (
                <option key={a.symbol} value={a.symbol}>
                  {a.symbol} · {a.name} (${formatPrice(a.price, a.decimals)})
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-1.5 rounded-lg bg-slate-100 dark:bg-slate-800/80 p-1">
            <button
              type="button"
              onClick={() => {
                setSide('BUY');
                manualLevelsRef.current = false;
                const levels = computeSafeLevels(execPrice, asset.decimals, 'BUY');
                setStopLoss(levels.sl);
                setTakeProfit(levels.tp);
              }}
              className={`rounded-md py-2 text-xs font-semibold transition-colors ${
                side === 'BUY'
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Comprar (Largo)
            </button>
            <button
              type="button"
              onClick={() => {
                setSide('SELL');
                manualLevelsRef.current = false;
                const levels = computeSafeLevels(execPrice, asset.decimals, 'SELL');
                setStopLoss(levels.sl);
                setTakeProfit(levels.tp);
              }}
              className={`rounded-md py-2 text-xs font-semibold transition-colors ${
                side === 'SELL'
                  ? 'bg-rose-600 text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Vender (Cerrar)
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="order-type"
                className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
              >
                Tipo de orden
              </label>
              <select
                id="order-type"
                value={orderType}
                onChange={(e) => setOrderType(e.target.value as OrderType)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white"
              >
                <option value="MARKET">Mercado</option>
                <option value="LIMIT">Límite</option>
                <option value="STOP">Stop</option>
              </select>
            </div>
            <div>
              <label
                htmlFor="order-exchange"
                className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
              >
                Broker / Exchange
              </label>
              <select
                id="order-exchange"
                value={selectedExchangeId}
                onChange={(e) => setSelectedExchangeId(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white"
              >
                <option value="SIMULATOR">Simulador Local (USD)</option>
                {exchanges.map((ex) => (
                  <option key={ex.id} value={ex.id}>
                    {ex.label} ({ex.mode === 'Paper' ? 'Demo' : 'Real'})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {!scheduleEval.canOpenNewTrades && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-50 dark:bg-amber-950/30 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
              <span>
                Fuera de horario ({tradingRules.startTime}–{tradingRules.endTime}). Desactiva el horario si deseas operar en modo prueba.
              </span>
              <button
                type="button"
                data-testid="quick-disable-schedule-btn"
                disabled={rulesBusy}
                onClick={() => void handleRulePatch({ scheduleEnabled: false })}
                className="rounded-md bg-amber-600 hover:bg-amber-700 px-2.5 py-1 text-[11px] font-semibold text-white whitespace-nowrap shrink-0"
              >
                Desactivar horario ahora
              </button>
            </div>
          )}

          {isCapitalSelected && (
            <div
              className={`rounded-lg border px-3 py-2 text-xs ${
                activeExchange.mode === 'Live'
                  ? 'border-rose-500/40 bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300'
                  : 'border-emerald-500/40 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
              }`}
            >
              {activeExchange.mode === 'Live'
                ? 'ADVERTENCIA: Esta orden abrirá una posición con dinero real en Capital.com Live.'
                : 'Modo Demo activo: la operación se enviará a Capital.com Demo con capital virtual.'}
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="order-qty"
                className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
              >
                Cantidad ({asset.symbol})
              </label>
              <input
                id="order-qty"
                type="number"
                step="any"
                min="0.0001"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-mono tabular-nums text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label
                htmlFor="order-limit-price"
                className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
              >
                {orderType === 'MARKET' ? 'Precio mercado' : 'Precio límite'}
              </label>
              <input
                id="order-limit-price"
                type="number"
                step="any"
                disabled={orderType === 'MARKET'}
                value={orderType === 'MARKET' ? asset.price.toFixed(asset.decimals) : limitPrice}
                onChange={(e) => setLimitPrice(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 disabled:opacity-60 px-3 py-2 text-sm font-mono tabular-nums text-slate-900 dark:text-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="order-sl"
                className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
              >
                Stop-Loss (cortar si baja)
              </label>
              <input
                id="order-sl"
                type="number"
                step="any"
                value={stopLoss}
                onChange={(e) => {
                  manualLevelsRef.current = true;
                  setStopLoss(e.target.value);
                }}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono tabular-nums text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label
                htmlFor="order-tp"
                className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
              >
                Take-Profit (vender ganancia)
              </label>
              <input
                id="order-tp"
                type="number"
                step="any"
                value={takeProfit}
                onChange={(e) => {
                  manualLevelsRef.current = true;
                  setTakeProfit(e.target.value);
                }}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono tabular-nums text-slate-900 dark:text-white"
              />
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 px-3 py-2.5 space-y-1 text-xs font-mono tabular-nums">
            <div className="flex justify-between text-slate-600 dark:text-slate-400">
              <span>Subtotal estimado</span>
              <span className="text-slate-900 dark:text-white font-medium">{formatCurrency(estTotal)}</span>
            </div>
            <div className="flex justify-between text-slate-600 dark:text-slate-400">
              <span>Comisión broker (0.08%)</span>
              <span>{formatCurrency(estFee)}</span>
            </div>
            {currentHolding && (
              <div className="flex justify-between text-slate-600 dark:text-slate-400">
                <span>Tenencia actual</span>
                <span className="text-emerald-600 dark:text-emerald-400">
                  {currentHolding.quantity} {asset.symbol}
                </span>
              </div>
            )}
          </div>

          {orderMessage && (
            <div
              role="status"
              className={`flex items-center gap-2 rounded-lg px-3 py-2 text-xs ${
                orderMessage.type === 'ok'
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30'
                  : 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border border-rose-500/30'
              }`}
            >
              {orderMessage.type === 'ok' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
              ) : (
                <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
              )}
              <span>{orderMessage.text}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={orderBusy}
            className={`w-full rounded-lg py-2.5 text-sm font-semibold text-white transition-colors disabled:opacity-60 ${
              side === 'BUY'
                ? 'bg-emerald-600 hover:bg-emerald-700'
                : 'bg-rose-600 hover:bg-rose-700'
            }`}
          >
            {orderBusy
              ? 'Enviando orden...'
              : side === 'BUY'
                ? `Comprar ${asset.symbol}`
                : `Vender ${asset.symbol}`}
          </button>
        </form>
      </div>

      {/* Expanded Chart Zoom Modal */}
      {zoomModalAsset && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Gráfico ampliado de ${zoomModalAsset.symbol}`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4"
          onClick={() => setZoomModalSymbol(null)}
        >
          <div
            className="w-full max-w-4xl rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3">
              <div>
                <h4 className="text-base font-bold text-slate-900 dark:text-white">
                  {zoomModalAsset.symbol} · {zoomModalAsset.name}
                </h4>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {zoomModalAsset.exchange} · ${formatPrice(zoomModalAsset.price, zoomModalAsset.decimals)} · Temporalidad {timeframe}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setZoomModalSymbol(null)}
                aria-label="Cerrar gráfico ampliado"
                className="rounded-lg border border-slate-200 dark:border-slate-700 p-2 text-slate-500 hover:text-slate-900 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <ZoomableAssetChart
              symbol={zoomModalAsset.symbol}
              candles={chartsBySymbol[zoomModalAsset.symbol] || []}
              decimals={zoomModalAsset.decimals}
              currentPrice={zoomModalAsset.price}
              stopLoss={signalBySymbol.get(zoomModalAsset.symbol)?.suggestedStopLoss}
              takeProfit={signalBySymbol.get(zoomModalAsset.symbol)?.suggestedTakeProfit}
              expanded
            />
          </div>
        </div>
      )}
    </div>
  );
};
