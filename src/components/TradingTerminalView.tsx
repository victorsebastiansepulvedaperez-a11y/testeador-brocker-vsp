import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  Bell,
  BellOff,
  BookOpen,
  Bot,
  BrainCircuit,
  Briefcase,
  CheckCircle2,
  Clock,
  Cpu,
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
  Volume2,
  VolumeX,
  Wallet,
  X,
} from 'lucide-react';
import type {
  AIProviderPreference,
  AIProvidersStatus,
  Asset,
  AssetSignal,
  AutoTradeDiagnostics,
  AutoTradeSignal,
  Candle,
  CapitalLiveSnapshot,
  CardAIVerdict,
  CurrencyRoomAnalysis,
  ExchangeConnection,
  OrderSide,
  OrderType,
  TechnicalSnapshot,
  Timeframe,
  TradingRulesConfig,
} from '../lib/types';
import { evaluateTradingSchedule } from '../lib/riskEngine';
import { computeQuantitativeAnalysis } from '../lib/quantAgent';
import { CurrencyLiveRoom } from './CurrencyLiveRoom';
import { ZoomableAssetChart } from './ZoomableAssetChart';
import { formatCurrency, formatPct, formatPrice, formatTimeOnly } from '../utils/format';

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
  capitalSnapshot: CapitalLiveSnapshot | null;
  capitalSyncError: string | null;
  capitalSyncing: boolean;
  onRefreshCapital: () => void;
  exchanges: ExchangeConnection[];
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
  autoTradeCandidates?: AutoTradeSignal[];
  autoTradeDiagnostics?: AutoTradeDiagnostics | null;
  autoScanBusy?: boolean;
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
  onScanAutoTrade?: () => Promise<void>;
  pushPermission?: 'default' | 'granted' | 'denied' | 'unsupported';
  swState?: 'checking' | 'ready' | 'unsupported' | 'error';
  pushBusy?: boolean;
  onEnablePush?: () => Promise<boolean>;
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
  aiProvidersStatus?: AIProvidersStatus | null;
  onAnalyzeCurrencyRoom: (payload: {
    symbol: string;
    timeframe: Timeframe;
    question?: string;
    history?: Array<{ role: 'user' | 'assistant'; text: string }>;
    aiProvider?: AIProviderPreference;
  }) => Promise<CurrencyRoomAnalysis>;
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
  capitalSnapshot,
  capitalSyncError,
  capitalSyncing,
  onRefreshCapital,
  exchanges,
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
  autoTradeCandidates = [],
  autoTradeDiagnostics = null,
  autoScanBusy = false,
  onToggleAutoSignals,
  onToggleAiAnalysis,
  onToggleSoundAlerts,
  onToggleFavorite,
  onChangeRefreshInterval,
  onUpdateTradingRules,
  onCloseAllPositions,
  onScanFavoritesWithAI,
  onScanAutoTrade,
  pushPermission,
  swState,
  pushBusy,
  onEnablePush,
  onExecuteOrder,
  aiProvidersStatus,
  onAnalyzeCurrencyRoom,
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
  const [selectedExchangeId, setSelectedExchangeId] = useState('');
  const [orderBusy, setOrderBusy] = useState(false);
  const [orderMessage, setOrderMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [aiToggleBusy, setAiToggleBusy] = useState(false);
  const [aiScanError, setAiScanError] = useState<string | null>(null);
  const [showAllRadar, setShowAllRadar] = useState(false);
  const [autoToggleBusy, setAutoToggleBusy] = useState(false);
  const [quickAmountUsd, setQuickAmountUsd] = useState<number>(250);
  const [quickBusyKey, setQuickBusyKey] = useState<string | null>(null);
  const [quickFeedback, setQuickFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [draftMinConf, setDraftMinConf] = useState<string>(
    String(tradingRules.autoTradeMinConfidence),
  );

  const orderTicketRef = useRef<HTMLFormElement | null>(null);
  const pendingSignalRef = useRef<AssetSignal | null>(null);
  const manualLevelsRef = useRef(false);

  useEffect(() => {
    setDraftMinConf(String(tradingRules.autoTradeMinConfidence));
  }, [tradingRules.autoTradeMinConfidence]);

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

  useEffect(() => {
    if (capitalExchange && !exchanges.some((ex) => ex.id === selectedExchangeId)) {
      setSelectedExchangeId(capitalExchange.id);
    } else if (!capitalExchange && selectedExchangeId !== '') {
      setSelectedExchangeId('');
    }
  }, [capitalExchange, exchanges, selectedExchangeId]);

  const displayedSignals = useMemo(() => {
    if (showAllRadar) return signals;
    return signals.slice(0, 4);
  }, [signals, showAllRadar]);

  const allChartsHidden = useMemo(
    () => assets.length > 0 && assets.every((a) => Boolean(hiddenCharts[a.symbol])),
    [assets, hiddenCharts],
  );

  const zoomModalAsset = useMemo(
    () => (zoomModalSymbol ? assets.find((a) => a.symbol === zoomModalSymbol) ?? null : null),
    [assets, zoomModalSymbol],
  );

  if (!asset) {
    return (
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-8 text-center text-sm text-slate-500">
        Cargando cotizaciones en vivo...
      </div>
    );
  }

  const activeExchange =
    exchanges.find((ex) => ex.id === selectedExchangeId) ?? capitalExchange ?? null;
  const qtyNum = Number(quantity) || 0;
  const execPrice = orderType === 'LIMIT' && Number(limitPrice) > 0 ? Number(limitPrice) : asset.price;
  const estTotal = qtyNum * execPrice;
  const estFee = estTotal * 0.0008;

  const handleOrderSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setOrderMessage(null);
    if (!activeExchange) {
      setOrderMessage({
        type: 'err',
        text: 'Conecta tu cuenta Capital.com en Seguridad y APIs para enviar órdenes reales o demo.',
      });
      return;
    }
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
        exchange: activeExchange.label,
        exchangeId: activeExchange.id,
      });
      setOrderMessage({
        type: 'ok',
        text: `Operación enviada a Capital.com ${activeExchange.mode === 'Paper' ? 'Demo' : 'Live (Real)'}: ${qtyNum} ${asset.symbol}.`,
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

  const handleLoadRoomLevelsIntoTicket = (params: {
    symbol: string;
    side: OrderSide;
    entry: number;
    sl: number;
    tp: number;
  }) => {
    const target = assets.find((a) => a.symbol === params.symbol) || asset;
    manualLevelsRef.current = true;
    if (target.symbol !== asset.symbol) {
      onSelectSymbol(target.symbol);
    }
    const levels = computeSafeLevels(params.entry || target.price, target.decimals, params.side, params.sl, params.tp);
    setSide(params.side);
    setLimitPrice((params.entry || target.price).toFixed(target.decimals));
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
    if (!activeExchange) {
      setQuickFeedback({
        type: 'err',
        text: 'Conecta tu cuenta Capital.com en Seguridad y APIs para enviar órdenes.',
      });
      return;
    }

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
        exchange: activeExchange.label,
        exchangeId: activeExchange.id,
      });

      const brokerName = `Capital.com ${activeExchange.mode === 'Paper' ? 'Demo' : 'Live'}`;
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
    (capitalSnapshot?.positions.length ?? 0) + (capitalSnapshot?.workingOrders.length ?? 0);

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
      const willBeAutoEnabled =
        typeof patch.autoTradeEnabled === 'boolean'
          ? patch.autoTradeEnabled
          : tradingRules.autoTradeEnabled;
      if (willBeAutoEnabled && onScanAutoTrade) {
        void onScanAutoTrade();
      }
    } finally {
      setRulesBusy(false);
    }
  };

  const commitDraftMinConf = () => {
    const parsed = Number(draftMinConf);
    const clamped = Number.isFinite(parsed)
      ? Math.min(99, Math.max(50, Math.round(parsed)))
      : tradingRules.autoTradeMinConfidence;
    setDraftMinConf(String(clamped));
    if (clamped !== tradingRules.autoTradeMinConfidence) {
      void handleRulePatch({ autoTradeMinConfidence: clamped });
    }
  };

  const activeEngineMode: 'TECHNICAL' | 'AI_NEWS' | 'HYBRID' =
    tradingRules.autoTradeSignalSource === 'TECHNICAL'
      ? 'TECHNICAL'
      : tradingRules.autoTradeSignalSource === 'AI_NEWS'
        ? 'AI_NEWS'
        : aiAnalysisEnabled
          ? 'HYBRID'
          : 'TECHNICAL';

  const handleSelectEngineMode = async (mode: 'TECHNICAL' | 'AI_NEWS' | 'HYBRID') => {
    if (aiToggleBusy || rulesBusy) return;
    setAiToggleBusy(true);
    setAiScanError(null);
    try {
      const needAi = mode !== 'TECHNICAL';
      await handleRulePatch({ autoTradeSignalSource: mode });
      if (needAi !== aiAnalysisEnabled) {
        await onToggleAiAnalysis(needAi);
      }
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
      {/* 1. Capital.com Live Balance Summary ONLY (No fake simulator balances) + One-Tap Close All */}
      <section
        aria-label="Resumen de tu cuenta Capital.com"
        data-testid="money-summary-bar"
        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 sm:p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Wallet className="w-4 h-4 text-emerald-500 shrink-0" aria-hidden="true" />
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Cuenta Capital.com (Saldo Real Sincronizado)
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
              Ver Cartera Capital.com
            </button>
            {!capitalConnected && (
              <button
                type="button"
                onClick={onOpenSecurity}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white whitespace-nowrap"
              >
                Conectar Capital.com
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

        {capitalConnected ? (
          <div
            data-testid="capital-live-sync-box"
            className="rounded-lg border border-emerald-500/40 bg-emerald-50/60 dark:bg-emerald-950/25 p-3.5 space-y-2.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-bold text-emerald-800 dark:text-emerald-300">
                Capital.com{' '}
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
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div>
                  <span className="block text-[11px] text-slate-600 dark:text-slate-400">
                    Balance Capital.com
                  </span>
                  <strong
                    data-testid="terminal-total-equity"
                    className="text-sm sm:text-base font-mono tabular-nums text-slate-900 dark:text-white"
                  >
                    {capitalAccount.currency}{' '}
                    {(capitalAccount.balance + capitalAccount.profitLoss).toLocaleString('en-US', {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                  </strong>
                </div>
                <div>
                  <span className="block text-[11px] text-slate-600 dark:text-slate-400">
                    Disponible para operar
                  </span>
                  <strong
                    data-testid="terminal-cash-balance"
                    className="text-sm sm:text-base font-mono tabular-nums text-emerald-700 dark:text-emerald-400"
                  >
                    {capitalAccount.currency}{' '}
                    {capitalAccount.available.toLocaleString('en-US', {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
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
                    Posiciones abiertas
                  </span>
                  <strong className="text-sm sm:text-base font-mono tabular-nums text-slate-900 dark:text-white">
                    {capitalSnapshot?.positions.length ?? 0} operación(es)
                  </strong>
                </div>
              </div>
            ) : capitalSyncError ? (
              <p className="text-xs text-rose-600 dark:text-rose-400">{capitalSyncError}</p>
            ) : (
              <p className="text-xs text-slate-600 dark:text-slate-300">
                Consultando saldo en directo desde Capital.com...
              </p>
            )}
          </div>
        ) : (
          <div className="rounded-lg border border-amber-500/40 bg-amber-50/60 dark:bg-amber-950/20 p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
            <span className="text-amber-800 dark:text-amber-200">
              Conecta tu cuenta oficial de Capital.com (Demo o Real) en Seguridad y APIs para operar y ver tu saldo real aquí.
            </span>
            <button
              type="button"
              onClick={onOpenSecurity}
              className="rounded-lg bg-emerald-600 hover:bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white whitespace-nowrap"
            >
              Conectar Capital.com
            </button>
          </div>
        )}

        {/* Active Risk Guard Monitor for Capital.com Open Positions */}
        {(capitalSnapshot?.positions.length ?? 0) > 0 && (
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-slate-900 dark:text-white">
                Protección en Vivo de Posiciones Capital.com ({capitalSnapshot?.positions.length ?? 0})
              </span>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                {tradingRules.fixedDollarRuleEnabled
                  ? `Corte +$${tradingRules.fixedDollarTakeProfitUsd.toFixed(2)} / -$${tradingRules.fixedDollarStopLossUsd.toFixed(2)}`
                  : `TP hasta 100%${tradingRules.maxLossStopEnabled !== false ? ` · SL Máx -$${(tradingRules.maxLossStopUsd ?? 2).toFixed(2)}` : ''}`}
                {tradingRules.secondStopLossEnabled
                  ? ` · Trailing ${tradingRules.tpActivationPct}% (corta al retroceder al 50%)`
                  : ''}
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
                          ? `Trailing 50% Armado · Corta si vuelve a 50% / +$${gs.secondSlFloorUsd?.toFixed(2)} (Pico +$${gs.peakUsd.toFixed(2)})`
                          : tradingRules.fixedDollarRuleEnabled
                            ? `Corte +$${tradingRules.fixedDollarTakeProfitUsd} / -$${tradingRules.fixedDollarStopLossUsd} · Trailing ${tradingRules.tpActivationPct}%`
                            : `Progreso TP: ${gs?.progressPct ?? 0}% · ${tradingRules.maxLossStopEnabled !== false ? `SL Máx -$${(tradingRules.maxLossStopUsd ?? 2).toFixed(2)}` : 'Sin SL Máx'}`}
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
              data-testid="toggle-max-loss-btn"
              disabled={rulesBusy}
              onClick={() =>
                void handleRulePatch({
                  maxLossStopEnabled: tradingRules.maxLossStopEnabled === false,
                })
              }
              title={`Corta inmediatamente si la pérdida alcanza -$${(tradingRules.maxLossStopUsd ?? 2).toFixed(2)} USD (sin esperar 50% de SL), incluso con Corte $1 desactivado`}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                tradingRules.maxLossStopEnabled !== false
                  ? 'border-rose-500/50 bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
              }`}
            >
              <Shield className="w-3.5 h-3.5" aria-hidden="true" />
              SL Máx -${(tradingRules.maxLossStopUsd ?? 2).toFixed(2)}:{' '}
              {tradingRules.maxLossStopEnabled !== false ? 'Activo' : 'Pausado'}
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
              title="Deja subir el TP hasta 100%; si llega al 50% y empieza a retroceder, corta automáticamente antes de perder la ganancia"
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                tradingRules.secondStopLossEnabled
                  ? 'border-sky-500/50 bg-sky-50 dark:bg-sky-950/30 text-sky-700 dark:text-sky-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
              }`}
            >
              Trailing Stop {tradingRules.tpActivationPct}% (-{tradingRules.tpTrailingDropPct}%):{' '}
              {tradingRules.secondStopLossEnabled ? 'Activo' : 'Pausado'}
            </button>

            <button
              type="button"
              data-testid="toggle-auto-trade-btn"
              disabled={rulesBusy}
              onClick={() =>
                void handleRulePatch({
                  autoTradeEnabled: !tradingRules.autoTradeEnabled,
                })
              }
              title={`Analiza todos los gráficos (1m, 5m, 15m, 1H, 1D), su historial y/o IA + noticias; cuando supera ${tradingRules.autoTradeMinConfidence}% ejecuta Compra, Venta o cierre contrario automático y reingresa al cerrar`}
              className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-bold transition-colors whitespace-nowrap ${
                tradingRules.autoTradeEnabled
                  ? 'border-emerald-500 bg-emerald-600 text-white shadow-sm'
                  : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <Bot className="w-3.5 h-3.5" aria-hidden="true" />
              Automatizar Compra / Venta ({'>='}
              {tradingRules.autoTradeMinConfidence}%):{' '}
              {tradingRules.autoTradeEnabled ? 'ACTIVO' : 'PAUSADO'}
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
              {rulesEditOpen ? 'Ocultar ajustes' : 'Configurar límites'}
            </button>
          </div>
        </div>

        <p className="text-[11px] text-slate-500 dark:text-slate-400">
          {tradingRules.fixedDollarRuleEnabled
            ? `Protección combinada: corte rápido en +$${tradingRules.fixedDollarTakeProfitUsd.toFixed(2)} / -$${tradingRules.fixedDollarStopLossUsd.toFixed(2)} USD; si llega al ${tradingRules.tpActivationPct}% y retrocede se corta al instante${tradingRules.maxLossStopEnabled !== false ? ` (tope pérdida -$${(tradingRules.maxLossStopUsd ?? 2).toFixed(2)})` : ''}.`
            : `Modo 100% TP: deja subir la ganancia hasta el 100% de Take-Profit; al cruzar el ${tradingRules.tpActivationPct}% arma el Trailing Stop y corta en el ${tradingRules.tpActivationPct}% si empieza a retroceder antes de caer a cero${tradingRules.maxLossStopEnabled !== false ? `. Stop-Loss máximo activo en -$${(tradingRules.maxLossStopUsd ?? 2).toFixed(2)} USD (no espera caída mayor)` : ''}.`}
          {tradingRules.autoTradeEnabled &&
            ` · Auto-Trade ACTIVO: analiza 1m, 5m, 15m, 1H, 1D e historial; ejecuta órdenes de $${tradingRules.autoTradeAmountUsd} USD al superar ${tradingRules.autoTradeMinConfidence}% y vuelve a operar al cerrarse.`}
        </p>

        {/* Automated Buy/Sell Authorized Limits, Threshold Presets & Multi-Chart Scanner */}
        {(tradingRules.autoTradeEnabled || rulesEditOpen) && (
          <div
            data-testid="auto-trade-control-panel"
            className="rounded-lg border border-emerald-500/30 bg-slate-50/70 dark:bg-slate-900/50 p-3.5 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
                <Bot className="w-4 h-4 text-emerald-500 shrink-0" aria-hidden="true" />
                <span>
                  Motor Automático Multi-Gráfico, IA y Noticias (Umbral {'>='}
                  {tradingRules.autoTradeMinConfidence}%)
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-testid="toggle-close-opposite-btn"
                  disabled={rulesBusy}
                  onClick={() =>
                    void handleRulePatch({
                      autoTradeCloseOnOppositeSignal:
                        tradingRules.autoTradeCloseOnOppositeSignal === false,
                    })
                  }
                  title="Si tienes una posición abierta y aparece una señal contraria >= tu umbral, cierra la operación y abre la nueva dirección"
                  className={`rounded-md border px-2.5 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                    tradingRules.autoTradeCloseOnOppositeSignal !== false
                      ? 'border-sky-500/50 bg-sky-50 dark:bg-sky-950/35 text-sky-700 dark:text-sky-300'
                      : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Cerrar contrarias al invertir:{' '}
                  {tradingRules.autoTradeCloseOnOppositeSignal !== false ? 'Activo' : 'Desactivado'}
                </button>

                {onScanAutoTrade && (
                  <button
                    type="button"
                    data-testid="scan-autotrade-btn"
                    disabled={autoScanBusy}
                    onClick={() => void onScanAutoTrade()}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <RefreshCw className={`w-3 h-3 ${autoScanBusy ? 'animate-spin' : ''}`} />
                    {autoScanBusy ? 'Analizando 5 gráficos...' : 'Escanear Gráficos e Historial'}
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-2.5 text-xs">
              <div>
                <label htmlFor="auto-amount-usd" className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                  Monto autorizado ($ USD)
                </label>
                <input
                  id="auto-amount-usd"
                  type="number"
                  min="1"
                  max="100000"
                  step="1"
                  value={tradingRules.autoTradeAmountUsd}
                  onChange={(e) =>
                    void handleRulePatch({ autoTradeAmountUsd: Math.max(1, Number(e.target.value) || 1) })
                  }
                  className="w-full rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 font-mono text-slate-900 dark:text-white"
                />
              </div>

              <div className="col-span-2 sm:col-span-2 lg:col-span-2">
                <label htmlFor="auto-min-conf" className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                  Señal mínima para ejecutar (%)
                </label>
                <div className="flex items-center gap-1.5">
                  <div className="flex items-center gap-1 flex-wrap" role="group" aria-label="Atajos de confianza mínima">
                    {[50, 60, 70, 80, 90].map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        data-testid={`min-conf-preset-${pct}`}
                        disabled={rulesBusy}
                        onClick={() => {
                          setDraftMinConf(String(pct));
                          void handleRulePatch({ autoTradeMinConfidence: pct });
                        }}
                        className={`rounded-md border px-2 py-1.5 text-[11px] font-mono font-bold transition-colors ${
                          tradingRules.autoTradeMinConfidence === pct
                            ? 'border-emerald-500 bg-emerald-600 text-white'
                            : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-emerald-500/60'
                        }`}
                      >
                        {pct}%
                      </button>
                    ))}
                  </div>
                  <input
                    id="auto-min-conf"
                    type="number"
                    min="50"
                    max="99"
                    step="1"
                    value={draftMinConf}
                    onChange={(e) => setDraftMinConf(e.target.value)}
                    onBlur={commitDraftMinConf}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.currentTarget.blur();
                      }
                    }}
                    className="w-16 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 font-mono text-center text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="auto-side-mode" className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                  Operaciones
                </label>
                <select
                  id="auto-side-mode"
                  value={tradingRules.autoTradeSideMode}
                  onChange={(e) =>
                    void handleRulePatch({
                      autoTradeSideMode: e.target.value as TradingRulesConfig['autoTradeSideMode'],
                    })
                  }
                  className="w-full rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-slate-900 dark:text-white"
                >
                  <option value="BOTH">Comprar, Vender o Cerrar ambas</option>
                  <option value="BUY_ONLY">Solo Comprar</option>
                  <option value="SELL_ONLY">Solo Vender</option>
                </select>
              </div>

              <div>
                <label htmlFor="auto-signal-source" className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                  Fuente de señal
                </label>
                <select
                  id="auto-signal-source"
                  data-testid="auto-signal-source-select"
                  value={tradingRules.autoTradeSignalSource || 'HYBRID'}
                  onChange={(e) => {
                    const nextMode = e.target.value as 'HYBRID' | 'TECHNICAL' | 'AI_NEWS';
                    void handleSelectEngineMode(nextMode);
                  }}
                  className="w-full rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-slate-900 dark:text-white"
                >
                  <option value="HYBRID">Ambos: MT5 Historial + IA/Noticias</option>
                  <option value="TECHNICAL">Solo MT5 Historial (8 indicadores)</option>
                  <option value="AI_NEWS">Solo IA + Noticias Mundiales</option>
                </select>
              </div>

              <div>
                <label htmlFor="auto-scope" className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                  Activos a vigilar
                </label>
                <select
                  id="auto-scope"
                  value={tradingRules.autoTradeScope}
                  onChange={(e) =>
                    void handleRulePatch({
                      autoTradeScope: e.target.value as TradingRulesConfig['autoTradeScope'],
                    })
                  }
                  className="w-full rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-slate-900 dark:text-white"
                >
                  <option value="FAVORITES">Mis Favoritos</option>
                  <option value="ALL">Todo el mercado</option>
                </select>
              </div>

              <div>
                <label htmlFor="auto-max-pos" className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                  Máx. simultáneas / Cuenta
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    id="auto-max-pos"
                    type="number"
                    min="1"
                    max="10"
                    step="1"
                    value={tradingRules.autoTradeMaxPositions}
                    onChange={(e) =>
                      void handleRulePatch({
                        autoTradeMaxPositions: Math.min(10, Math.max(1, Number(e.target.value) || 3)),
                      })
                    }
                    className="w-14 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 font-mono text-slate-900 dark:text-white"
                  />
                  <select
                    id="auto-broker"
                    aria-label="Cuenta destino"
                    value={tradingRules.autoTradeTargetExchangeId}
                    onChange={(e) =>
                      void handleRulePatch({ autoTradeTargetExchangeId: e.target.value })
                    }
                    className="flex-1 min-w-0 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-slate-900 dark:text-white"
                  >
                    <option value="AUTO">Capital.com Auto</option>
                    {exchanges.map((ex) => (
                      <option key={ex.id} value={ex.id}>
                        {ex.label} ({ex.mode === 'Paper' ? 'Demo' : 'Real'})
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            {autoTradeDiagnostics && (tradingRules.autoTradeEnabled || (autoTradeDiagnostics.lastErrors?.length ?? 0) > 0) && (
              <div
                data-testid="autotrade-diagnostics-banner"
                className={`rounded-md border px-3 py-2 text-[11px] flex flex-wrap items-center justify-between gap-2 ${
                  autoTradeDiagnostics.blockedBy === 'NONE' && (autoTradeDiagnostics.lastErrors?.length ?? 0) === 0
                    ? 'border-emerald-500/35 bg-emerald-50/50 dark:bg-emerald-950/20 text-emerald-800 dark:text-emerald-200'
                    : 'border-amber-500/45 bg-amber-50/70 dark:bg-amber-950/25 text-amber-800 dark:text-amber-200'
                }`}
              >
                <div className="space-y-0.5">
                  <div className="font-semibold">{autoTradeDiagnostics.message}</div>
                  {(autoTradeDiagnostics.lastErrors?.length ?? 0) > 0 && (
                    <div className="text-[10px] text-rose-700 dark:text-rose-300">
                      Último rechazo Capital.com ({autoTradeDiagnostics.lastErrors[0].symbol}):{' '}
                      {autoTradeDiagnostics.lastErrors[0].error}
                    </div>
                  )}
                </div>
                {autoTradeDiagnostics.blockedBy === 'SCHEDULE' && (
                  <button
                    type="button"
                    disabled={rulesBusy}
                    onClick={() => void handleRulePatch({ scheduleEnabled: false })}
                    className="rounded bg-amber-600 hover:bg-amber-700 px-2.5 py-1 text-[10px] font-semibold text-white whitespace-nowrap"
                  >
                    Desactivar horario ahora
                  </button>
                )}
                {autoTradeDiagnostics.blockedBy === 'NO_CAPITAL' && (
                  <button
                    type="button"
                    onClick={onOpenSecurity}
                    className="rounded bg-emerald-600 hover:bg-emerald-700 px-2.5 py-1 text-[10px] font-semibold text-white whitespace-nowrap"
                  >
                    Ir a Seguridad y APIs
                  </button>
                )}
              </div>
            )}

            {autoTradeCandidates.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-2 pt-1">
                {autoTradeCandidates.slice(0, 4).map((cand) => {
                  const isBuy = cand.action === 'COMPRAR';
                  const isSell = cand.action === 'VENDER';
                  return (
                    <div
                      key={cand.symbol}
                      className={`rounded-md border p-2.5 text-[11px] space-y-1.5 ${
                        cand.eligible
                          ? 'border-emerald-500/60 bg-emerald-50/50 dark:bg-emerald-950/25'
                          : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/40'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-slate-900 dark:text-white">
                          {cand.symbol}
                          {cand.signalOrigin && (
                            <span className="ml-1.5 rounded bg-slate-200/80 dark:bg-slate-800 px-1 py-0.5 text-[9px] font-mono font-normal text-slate-600 dark:text-slate-300">
                              {cand.signalOrigin === 'HIBRIDO'
                                ? 'GRÁF+IA'
                                : cand.signalOrigin === 'IA_NOTICIAS'
                                  ? 'IA+WEB'
                                  : 'GRÁF'}
                            </span>
                          )}
                        </span>
                        <span
                          className={`font-mono font-bold ${
                            cand.eligible
                              ? isBuy
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                              : isBuy
                                ? 'text-emerald-600/80 dark:text-emerald-400/80'
                                : isSell
                                  ? 'text-rose-600/80 dark:text-rose-400/80'
                                  : 'text-amber-600 dark:text-amber-400'
                          }`}
                        >
                          {cand.action} {cand.confidence}%
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[10px] font-mono text-slate-500 dark:text-slate-400">
                        <span>
                          MT5:{' '}
                          {cand.mt5TotalIndicators
                            ? `${cand.action === 'VENDER' ? cand.mt5SellVotes ?? 0 : cand.mt5BuyVotes ?? 0}/${cand.mt5TotalIndicators}`
                            : `${cand.alignedTimeframes}/${cand.totalTimeframes}`}
                          {cand.quantGrade ? ` · Q:${cand.quantGrade}` : ''}
                        </span>
                        <span>
                          Hist: {cand.historicalWinRatePct}% ({cand.historicalTrades})
                          {typeof cand.expectancyPct === 'number'
                            ? ` · E:${cand.expectancyPct >= 0 ? '+' : ''}${cand.expectancyPct.toFixed(2)}%`
                            : ''}
                        </span>
                      </div>
                      {(cand.technicalAction || cand.aiAction) && (
                        <div className="flex items-center justify-between text-[9px] font-mono text-slate-500 dark:text-slate-400">
                          <span>
                            MT5: {cand.technicalAction ?? '—'} {cand.technicalConfidence ? `${cand.technicalConfidence}%` : ''}
                          </span>
                          <span>
                            IA: {cand.aiAction ?? '—'} {cand.aiConfidence ? `${cand.aiConfidence}%` : ''}
                          </span>
                        </div>
                      )}
                      <div className="flex items-center gap-1 flex-wrap">
                        {(['1m', '5m', '15m', '1H', '1D'] as Timeframe[]).map((tf) => {
                          const tfAct = cand.timeframeActions?.[tf];
                          return (
                            <span
                              key={tf}
                              className={`px-1 py-0.5 rounded text-[9px] font-mono ${
                                tfAct === 'COMPRAR'
                                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                  : tfAct === 'VENDER'
                                    ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                                    : 'bg-slate-200/70 dark:bg-slate-800 text-slate-500'
                              }`}
                            >
                              {tf}
                            </span>
                          );
                        })}
                        <span className="ml-auto text-[10px] font-semibold text-slate-600 dark:text-slate-300">
                          {cand.eligible
                            ? `LISTO >= ${tradingRules.autoTradeMinConfidence}%`
                            : 'Esperando'}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {rulesEditOpen && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-3 pt-3 border-t border-slate-200 dark:border-slate-800 text-xs">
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
              <label htmlFor="rule-max-loss-usd" className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                SL Máx ($ USD)
              </label>
              <input
                id="rule-max-loss-usd"
                type="number"
                step="0.5"
                min="0.5"
                value={tradingRules.maxLossStopUsd ?? 2}
                onChange={(e) =>
                  void handleRulePatch({ maxLossStopUsd: Math.max(0.5, Number(e.target.value) || 2) })
                }
                className="w-full rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 font-mono text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label htmlFor="rule-act-pct" className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                Armar Trailing (% TP)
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
              Marca con la estrella (<span className="text-amber-500">★</span>) tus divisas o activos preferidos para operar directo en{' '}
              <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                {activeExchange
                  ? `${activeExchange.label} (${activeExchange.mode === 'Paper' ? 'Demo' : 'Real'})`
                  : 'Capital.com'}
              </span>
              .
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {/* 3-Way Segmented Engine Selector: MT5 Historial / IA + Noticias / Ambos (Híbrido) */}
            <div
              role="group"
              aria-label="Modo de análisis de compra y venta"
              data-testid="analysis-mode-toggle"
              className="inline-flex flex-wrap items-center rounded-lg bg-slate-100 dark:bg-slate-800/80 p-1 gap-0.5"
            >
              <button
                type="button"
                data-testid="mode-classic-tech-btn"
                disabled={aiToggleBusy || rulesBusy}
                onClick={() => void handleSelectEngineMode('TECHNICAL')}
                title="Modo MetaTrader 5: calcula probabilidades con historial real del activo y 8 indicadores (Estocástico, ADX, CCI, Williams %R, EMA, RSI, MACD, Bollinger)"
                className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap ${
                  activeEngineMode === 'TECHNICAL'
                    ? 'bg-white dark:bg-slate-900 text-sky-600 dark:text-sky-400 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Cpu className="w-3 h-3" aria-hidden="true" />
                MT5 Historial
              </button>
              <button
                type="button"
                data-testid="mode-ai-web-btn"
                disabled={aiToggleBusy || rulesBusy}
                onClick={() => void handleSelectEngineMode('AI_NEWS')}
                title="Modo IA + Noticias Mundiales: prioriza guerras, bancos centrales, inflación y noticias externas en vivo"
                className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap ${
                  activeEngineMode === 'AI_NEWS'
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Globe className="w-3 h-3" aria-hidden="true" />
                IA + Noticias
              </button>
              <button
                type="button"
                data-testid="mode-hybrid-btn"
                disabled={aiToggleBusy || rulesBusy}
                onClick={() => void handleSelectEngineMode('HYBRID')}
                title="Activa los dos al mismo tiempo: mezcla el historial cuantitativo MT5 con noticias mundiales e IA"
                className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap ${
                  activeEngineMode === 'HYBRID'
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <BrainCircuit className="w-3 h-3" aria-hidden="true" />
                Ambos (MT5 + IA)
              </button>
            </div>

            <button
              type="button"
              data-testid="toggle-quant-filter-btn"
              disabled={rulesBusy}
              onClick={() =>
                void handleRulePatch({
                  quantFilterEnabled: !tradingRules.quantFilterEnabled,
                })
              }
              title="Agente Cuantitativo: filtra entradas automáticas según spread/ATR y esperanza matemática histórica del activo"
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                tradingRules.quantFilterEnabled
                  ? 'border-indigo-500/60 bg-indigo-50 dark:bg-indigo-950/35 text-indigo-700 dark:text-indigo-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <Activity className="w-3.5 h-3.5" aria-hidden="true" />
              Agente Quant: {tradingRules.quantFilterEnabled ? 'Activo' : 'Opcional'}
            </button>

            {activeEngineMode !== 'TECHNICAL' && (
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
            const cardCandles =
              chartsBySymbol[item.symbol] && chartsBySymbol[item.symbol].length > 0
                ? chartsBySymbol[item.symbol]
                : item.symbol === asset.symbol
                  ? candles
                  : [];
            const cardQuant =
              cardCandles.length >= 20
                ? computeQuantitativeAnalysis(item, cardCandles)
                : null;
            const aiVerdict =
              activeEngineMode !== 'TECHNICAL' ? cardAiVerdicts[item.symbol] : undefined;

            let sigAction: 'COMPRAR' | 'VENDER' | 'MANTENER' =
              itemSignal?.action ?? 'MANTENER';
            let sigConfidence: number | undefined = itemSignal?.confidence;
            let sigSourceTag = 'MT5';

            if (activeEngineMode === 'TECHNICAL' && cardQuant) {
              sigAction = cardQuant.action === 'ESPERAR' ? 'MANTENER' : cardQuant.action;
              sigConfidence = cardQuant.quantProbabilityPct;
              sigSourceTag = `MT5 ${cardQuant.grade}`;
            } else if (activeEngineMode === 'AI_NEWS' && aiVerdict) {
              sigAction = aiVerdict.action === 'ESPERAR' ? 'MANTENER' : aiVerdict.action;
              sigConfidence = aiVerdict.confidence;
              sigSourceTag = 'IA';
            } else if (activeEngineMode === 'HYBRID') {
              if (aiVerdict && cardQuant) {
                if (aiVerdict.action === cardQuant.action && aiVerdict.action !== 'ESPERAR') {
                  sigAction = aiVerdict.action;
                  sigConfidence = Math.min(
                    99,
                    Math.round((aiVerdict.confidence + cardQuant.quantProbabilityPct) / 2) + 4,
                  );
                  sigSourceTag = 'MT5+IA';
                } else if (aiVerdict.action !== 'ESPERAR' && cardQuant.action === 'ESPERAR') {
                  sigAction = aiVerdict.action;
                  sigConfidence = Math.round(aiVerdict.confidence * 0.85);
                  sigSourceTag = 'IA';
                } else if (cardQuant.action !== 'ESPERAR' && aiVerdict.action === 'ESPERAR') {
                  sigAction = cardQuant.action;
                  sigConfidence = Math.round(cardQuant.quantProbabilityPct * 0.85);
                  sigSourceTag = 'MT5';
                } else {
                  sigAction = 'MANTENER';
                  sigConfidence = Math.min(55, Math.round((aiVerdict.confidence + cardQuant.quantProbabilityPct) / 2));
                  sigSourceTag = 'DIV';
                }
              } else if (aiVerdict) {
                sigAction = aiVerdict.action === 'ESPERAR' ? 'MANTENER' : aiVerdict.action;
                sigConfidence = aiVerdict.confidence;
                sigSourceTag = 'IA';
              } else if (cardQuant) {
                sigAction = cardQuant.action === 'ESPERAR' ? 'MANTENER' : cardQuant.action;
                sigConfidence = cardQuant.quantProbabilityPct;
                sigSourceTag = `MT5 ${cardQuant.grade}`;
              }
            }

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
                        {sigSourceTag}:
                      </span>
                      <span className={`font-bold tracking-wide whitespace-nowrap ${sigColor}`}>
                        {sigLabel}
                      </span>
                      <span className="ml-1.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {sigConfidence ? `${sigConfidence}%` : '—'}
                      </span>
                    </div>
                  </div>

                  {/* MT5 Quant + IA Reason Comparison */}
                  <div className="space-y-1">
                    {cardQuant && (
                      <div className="flex flex-wrap items-center justify-between gap-1 text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        <span>
                          MT5: {cardQuant.buyVotes}C/{cardQuant.sellVotes}V ·{' '}
                          {cardQuant.regime}
                        </span>
                        <span
                          className={
                            cardQuant.expectancyPct >= 0
                              ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                              : 'text-rose-600 dark:text-rose-400 font-semibold'
                          }
                        >
                          Grado {cardQuant.grade} · E:{cardQuant.expectancyPct >= 0 ? '+' : ''}
                          {cardQuant.expectancyPct.toFixed(2)}%
                        </span>
                      </div>
                    )}
                    <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-snug line-clamp-2">
                      {activeEngineMode === 'HYBRID' && aiVerdict
                        ? `MT5+IA: ${aiVerdict.macroReason}`
                        : activeEngineMode === 'AI_NEWS' && aiVerdict
                          ? `IA + Noticias: ${aiVerdict.macroReason}`
                          : cardQuant
                            ? cardQuant.summary
                            : itemSignal?.reasons[0] ?? 'Cargando cálculo histórico del gráfico...'}
                    </p>
                  </div>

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

      {/* Bottom Workspace Split: Dedicated Live Single-Currency Room + Capital.com Order Ticket */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-8 min-w-0">
          <CurrencyLiveRoom
            assets={assets}
            selectedAsset={asset}
            onSelectSymbol={onSelectSymbol}
            timeframe={timeframe}
            onChangeTimeframe={onChangeTimeframe}
            chartsBySymbol={chartsBySymbol}
            candles={candles}
            snapshot={snapshot}
            signal={signalBySymbol.get(asset.symbol)}
            aiAnalysisEnabled={aiAnalysisEnabled}
            aiProvidersStatus={aiProvidersStatus}
            favoriteSymbols={favoriteSymbols}
            capitalConnected={capitalConnected}
            autoTradeMinConfidence={tradingRules.autoTradeMinConfidence}
            onAnalyzeCurrencyRoom={onAnalyzeCurrencyRoom}
            onQuickTrade={async (targetAsset, targetSide, slOverride, tpOverride) => {
              const baseSig = signalBySymbol.get(targetAsset.symbol);
              const patchedSig: AssetSignal | undefined = baseSig
                ? {
                    ...baseSig,
                    suggestedStopLoss: slOverride ?? baseSig.suggestedStopLoss,
                    suggestedTakeProfit: tpOverride ?? baseSig.suggestedTakeProfit,
                  }
                : undefined;
              await handleQuickCardOrder(targetAsset, targetSide, patchedSig);
            }}
            onLoadIntoTicket={handleLoadRoomLevelsIntoTicket}
          />
        </div>

        {/* Right: Capital.com Order Execution Ticket */}
        <form
          ref={orderTicketRef}
          onSubmit={(e) => void handleOrderSubmit(e)}
          className="lg:col-span-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              Boleta Capital.com · {asset.symbol}
            </h3>
            <span className="text-xs font-mono tabular-nums text-emerald-600 dark:text-emerald-400 font-semibold">
              {capitalAccount
                ? `Libre: ${capitalAccount.currency} ${capitalAccount.available.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                : 'Sin conectar'}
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
              Vender (Corto)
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
                Cuenta Capital.com
              </label>
              <select
                id="order-exchange"
                value={activeExchange?.id || ''}
                onChange={(e) => setSelectedExchangeId(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white"
              >
                {exchanges.length === 0 ? (
                  <option value="">Sin cuenta conectada</option>
                ) : (
                  exchanges.map((ex) => (
                    <option key={ex.id} value={ex.id}>
                      {ex.label} ({ex.mode === 'Paper' ? 'Demo' : 'Real'})
                    </option>
                  ))
                )}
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

          {activeExchange ? (
            <div
              className={`rounded-lg border px-3 py-2 text-xs ${
                activeExchange.mode === 'Live'
                  ? 'border-rose-500/40 bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300'
                  : 'border-emerald-500/40 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
              }`}
            >
              {activeExchange.mode === 'Live'
                ? 'ADVERTENCIA: Esta orden abrirá una posición con dinero real en Capital.com Live.'
                : 'Modo Demo activo: la operación se enviará directo a tu cuenta Capital.com Demo.'}
            </div>
          ) : (
            <button
              type="button"
              onClick={onOpenSecurity}
              className="w-full rounded-lg border border-amber-500/50 bg-amber-50 dark:bg-amber-950/30 px-3 py-2 text-xs font-semibold text-amber-800 dark:text-amber-300 hover:bg-amber-100"
            >
              Conectar Capital.com en Seguridad y APIs
            </button>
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
              <span>Exposición estimada</span>
              <span className="text-slate-900 dark:text-white font-medium">{formatCurrency(estTotal)}</span>
            </div>
            <div className="flex justify-between text-slate-600 dark:text-slate-400">
              <span>Referencia spread/fee</span>
              <span>{formatCurrency(estFee)}</span>
            </div>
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
            disabled={orderBusy || !activeExchange}
            className={`w-full rounded-lg py-2.5 text-sm font-semibold text-white transition-colors disabled:opacity-60 ${
              side === 'BUY'
                ? 'bg-emerald-600 hover:bg-emerald-700'
                : 'bg-rose-600 hover:bg-rose-700'
            }`}
          >
            {orderBusy
              ? 'Enviando a Capital.com...'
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
