import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Bot,
  BrainCircuit,
  ExternalLink,
  Globe,
  MessageSquare,
  Radio,
  Send,
  ShieldAlert,
  Sparkles,
  TrendingDown,
  TrendingUp,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  AIProviderPreference,
  AIProvidersStatus,
  Asset,
  AssetSignal,
  Candle,
  CurrencyRoomAnalysis,
  CurrencyRoomMessage,
  OrderSide,
  TechnicalSnapshot,
  Timeframe,
} from '../lib/types';
import { ALL_AUTO_TRADE_TIMEFRAMES, analyzeAssetAllChartsForAutoTrade } from '../lib/autoTrader';
import { computeTechnicalSnapshot } from '../lib/indicators';
import { computeQuantitativeAnalysis } from '../lib/quantAgent';
import { ZoomableAssetChart } from './ZoomableAssetChart';
import { formatPrice, formatTimeOnly } from '../utils/format';

interface CurrencyLiveRoomProps {
  assets: Asset[];
  selectedAsset: Asset;
  onSelectSymbol: (symbol: string) => void;
  timeframe: Timeframe;
  onChangeTimeframe: (tf: Timeframe) => void;
  chartsBySymbol: Record<string, Candle[]>;
  candles: Candle[];
  snapshot: TechnicalSnapshot;
  signal?: AssetSignal;
  aiAnalysisEnabled: boolean;
  aiProvidersStatus?: AIProvidersStatus | null;
  favoriteSymbols: string[];
  capitalConnected: boolean;
  autoTradeMinConfidence?: number;
  onAnalyzeCurrencyRoom: (payload: {
    symbol: string;
    timeframe: Timeframe;
    question?: string;
    history?: Array<{ role: 'user' | 'assistant'; text: string }>;
    aiProvider?: AIProviderPreference;
  }) => Promise<CurrencyRoomAnalysis>;
  onQuickTrade: (asset: Asset, side: OrderSide, sl?: number, tp?: number) => Promise<void>;
  onLoadIntoTicket: (params: {
    symbol: string;
    side: OrderSide;
    entry: number;
    sl: number;
    tp: number;
  }) => void;
}

const TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '1H', '1D'];

function pickSpanishVoice(): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices || voices.length === 0) return null;
  return (
    voices.find((v) => v.lang.toLowerCase().startsWith('es-419')) ||
    voices.find((v) => v.lang.toLowerCase().startsWith('es-mx')) ||
    voices.find((v) => v.lang.toLowerCase().startsWith('es-es')) ||
    voices.find((v) => v.lang.toLowerCase().startsWith('es')) ||
    null
  );
}

export const CurrencyLiveRoom: React.FC<CurrencyLiveRoomProps> = ({
  assets,
  selectedAsset,
  onSelectSymbol,
  timeframe,
  onChangeTimeframe,
  chartsBySymbol,
  candles,
  snapshot,
  signal,
  aiAnalysisEnabled,
  aiProvidersStatus,
  favoriteSymbols,
  capitalConnected,
  autoTradeMinConfidence = 80,
  onAnalyzeCurrencyRoom,
  onQuickTrade,
  onLoadIntoTicket,
}) => {
  const [voiceEnabled, setVoiceEnabled] = useState<boolean>(true);
  const [autoLiveAi, setAutoLiveAi] = useState<boolean>(false);
  const [liveAiIntervalSec, setLiveAiIntervalSec] = useState<5 | 10 | 30>(10);
  const [aiProvider, setAiProvider] = useState<AIProviderPreference>('AUTO');
  const [speakingNow, setSpeakingNow] = useState<boolean>(false);

  const [analysis, setAnalysis] = useState<CurrencyRoomAnalysis | null>(null);
  const [aiBusy, setAiBusy] = useState<boolean>(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [questionInput, setQuestionInput] = useState<string>('');
  const [messages, setMessages] = useState<CurrencyRoomMessage[]>([]);
  const [tradeBusy, setTradeBusy] = useState<OrderSide | null>(null);

  const feedContainerRef = useRef<HTMLDivElement | null>(null);
  const aiBusyRef = useRef<boolean>(false);
  const lastSignalVerdictRef = useRef<string>('');
  const lastSpokenTextRef = useRef<string>('');

  const activeCandles = useMemo(() => {
    const fromMap = chartsBySymbol[selectedAsset.symbol];
    return fromMap && fromMap.length > 0 ? fromMap : candles;
  }, [chartsBySymbol, selectedAsset.symbol, candles]);

  const liveSnap = useMemo(
    () => (activeCandles.length > 0 ? computeTechnicalSnapshot(activeCandles) : snapshot),
    [activeCandles, snapshot],
  );

  const liveQuant = useMemo(
    () => computeQuantitativeAnalysis(selectedAsset, activeCandles),
    [selectedAsset, activeCandles],
  );

  // Compute live 5-timeframe + historical backtest evaluation synchronously from current candles
  const liveMultiTf = useMemo(() => {
    const byTf: Partial<Record<Timeframe, Candle[]>> = {};
    for (const tf of ALL_AUTO_TRADE_TIMEFRAMES) {
      byTf[tf] = activeCandles;
    }
    return analyzeAssetAllChartsForAutoTrade({
      asset: selectedAsset,
      candlesByTimeframe: byTf,
      minConfidence: autoTradeMinConfidence,
    });
  }, [selectedAsset, activeCandles, autoTradeMinConfidence]);

  const speakText = useCallback(
    (text: string, force = false) => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
      if (!voiceEnabled && !force) return;
      const clean = text.trim();
      if (!clean) return;
      if (!force && lastSpokenTextRef.current === clean) return;

      try {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(clean);
        const esVoice = pickSpanishVoice();
        if (esVoice) utter.voice = esVoice;
        utter.lang = esVoice?.lang || 'es-ES';
        utter.rate = 1.02;
        utter.pitch = 1.0;
        utter.onstart = () => setSpeakingNow(true);
        utter.onend = () => setSpeakingNow(false);
        utter.onerror = () => setSpeakingNow(false);
        lastSpokenTextRef.current = clean;
        window.speechSynthesis.speak(utter);
      } catch {
        setSpeakingNow(false);
      }
    },
    [voiceEnabled],
  );

  useEffect(() => {
    return () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  // Reset room feed nicely when user switches currency
  useEffect(() => {
    setAnalysis(null);
    setAiError(null);
    lastSignalVerdictRef.current = '';
    lastSpokenTextRef.current = '';
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      setSpeakingNow(false);
    }

    const actionText =
      liveSnap.action === 'COMPRAR'
        ? 'ES MOMENTO DE COMPRAR'
        : liveSnap.action === 'VENDER'
          ? 'ES MOMENTO DE VENDER'
          : 'ESPERAR CONFIRMACIÓN';

    const welcomeMsg: CurrencyRoomMessage = {
      id: `INIT-${selectedAsset.symbol}-${Date.now()}`,
      role: 'signal',
      symbol: selectedAsset.symbol,
      action: liveSnap.action === 'MANTENER' ? 'ESPERAR' : liveSnap.action,
      confidence: liveSnap.confidence,
      text: `Sala en vivo abierta para ${selectedAsset.symbol} (${selectedAsset.name}). Lectura técnica inicial en ${timeframe}: ${actionText} (${liveSnap.confidence}% conf.). RSI en ${liveSnap.rsi14?.toFixed(1) ?? 'N/D'}, tendencia ${liveSnap.trend}. Pulsa "Consultar IA + Noticias" o activa "Auto-IA en Vivo" para escuchar el análisis completo con noticias mundiales.`,
      timestamp: Date.now(),
    };
    setMessages([welcomeMsg]);
  }, [selectedAsset.symbol]);

  // Append live conversational observation whenever the technical action shifts cleanly
  useEffect(() => {
    const normalizedAction: 'COMPRAR' | 'VENDER' | 'ESPERAR' =
      liveSnap.action === 'COMPRAR' || liveSnap.action === 'VENDER'
        ? liveSnap.action
        : 'ESPERAR';
    const sigKey = `${selectedAsset.symbol}:${normalizedAction}:${Math.floor(liveSnap.confidence / 5)}`;
    if (!lastSignalVerdictRef.current) {
      lastSignalVerdictRef.current = sigKey;
      return;
    }
    if (lastSignalVerdictRef.current === sigKey) return;
    lastSignalVerdictRef.current = sigKey;

    const spokenPhrase =
      normalizedAction === 'COMPRAR'
        ? `Atención en ${selectedAsset.name}: las señales técnicas acaban de pasar a momento de comprar con ${liveSnap.confidence} por ciento de confianza.`
        : normalizedAction === 'VENDER'
          ? `Atención en ${selectedAsset.name}: las señales técnicas indican momento de vender con ${liveSnap.confidence} por ciento de confianza.`
          : `En ${selectedAsset.name}, el gráfico entra en pausa neutral; conviene esperar antes de operar.`;

    const reasonLine = liveSnap.reasons.join(' ');
    setMessages((prev) => [
      ...prev.slice(-24),
      {
        id: `SIG-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        role: 'signal',
        symbol: selectedAsset.symbol,
        action: normalizedAction,
        confidence: liveSnap.confidence,
        text: `${spokenPhrase} RSI ${liveSnap.rsi14?.toFixed(1) ?? 'N/D'} · ${reasonLine}`,
        timestamp: Date.now(),
      },
    ]);

    if (voiceEnabled && !analysis) {
      speakText(spokenPhrase);
    }
  }, [
    selectedAsset.symbol,
    selectedAsset.name,
    liveSnap.action,
    liveSnap.confidence,
    liveSnap.rsi14,
    liveSnap.reasons,
    voiceEnabled,
    analysis,
    speakText,
  ]);

  useEffect(() => {
    if (feedContainerRef.current) {
      feedContainerRef.current.scrollTop = feedContainerRef.current.scrollHeight;
    }
  }, [messages.length]);

  const runLiveRoomAI = useCallback(
    async (customQuestion?: string) => {
      if (!aiAnalysisEnabled) {
        setAiError(
          'Tienes desactivado el modo IA arriba. Cámbialo a "IA + Noticias Mundiales" para consultar la IA en vivo.',
        );
        return;
      }
      if (aiBusyRef.current) return;
      const trimmedQ = customQuestion?.trim();
      if (trimmedQ) {
        setMessages((prev) => [
          ...prev.slice(-24),
          {
            id: `USR-${Date.now()}`,
            role: 'user',
            symbol: selectedAsset.symbol,
            text: trimmedQ,
            timestamp: Date.now(),
          },
        ]);
      }

      aiBusyRef.current = true;
      setAiBusy(true);
      setAiError(null);
      try {
        const recentHistory = messages
          .filter((m) => m.role === 'user' || m.role === 'assistant')
          .slice(-6)
          .map((m) => ({
            role: m.role === 'user' ? ('user' as const) : ('assistant' as const),
            text: m.text,
          }));

        const res = await onAnalyzeCurrencyRoom({
          symbol: selectedAsset.symbol,
          timeframe,
          question: trimmedQ || undefined,
          history: recentHistory,
          aiProvider,
        });

        setAnalysis(res);
        setMessages((prev) => [
          ...prev.slice(-24),
          {
            id: `AI-${Date.now()}`,
            role: 'assistant',
            symbol: res.symbol,
            action: res.action,
            confidence: res.confidence,
            text: res.conversationalReply,
            worldNewsSummary: res.worldNewsSummary,
            sources: res.sources,
            providerUsed: res.providerUsed,
            latencyMs: res.latencyMs,
            timestamp: res.generatedAt,
          },
        ]);

        if (voiceEnabled && res.spokenSummary) {
          speakText(res.spokenSummary, Boolean(trimmedQ));
        }
      } catch (err: unknown) {
        setAiError(
          err instanceof Error
            ? err.message
            : `No se pudo obtener el análisis en vivo de ${selectedAsset.symbol}.`,
        );
      } finally {
        aiBusyRef.current = false;
        setAiBusy(false);
      }
    },
    [
      aiAnalysisEnabled,
      selectedAsset.symbol,
      timeframe,
      messages,
      onAnalyzeCurrencyRoom,
      aiProvider,
      voiceEnabled,
      speakText,
    ],
  );

  // Live auto-refresh loop when user turns on "Auto-IA en Vivo" (5s / 10s / 30s)
  useEffect(() => {
    if (!autoLiveAi || !aiAnalysisEnabled) return;
    void runLiveRoomAI();
    const timer = setInterval(() => {
      void runLiveRoomAI();
    }, liveAiIntervalSec * 1000);
    return () => clearInterval(timer);
  }, [autoLiveAi, aiAnalysisEnabled, liveAiIntervalSec, selectedAsset.symbol, timeframe, aiProvider]);

  const effectiveAnalysis = aiAnalysisEnabled ? analysis : null;
  const displayAction: 'COMPRAR' | 'VENDER' | 'ESPERAR' =
    effectiveAnalysis?.action ??
    (liveSnap.action === 'COMPRAR' || liveSnap.action === 'VENDER'
      ? liveSnap.action
      : signal?.action === 'COMPRAR' || signal?.action === 'VENDER'
        ? signal.action
        : 'ESPERAR');
  const displayConfidence =
    effectiveAnalysis?.confidence ?? signal?.confidence ?? liveSnap.confidence;
  const displayEntry =
    effectiveAnalysis?.entryPrice ?? signal?.suggestedEntry ?? selectedAsset.price;
  const displaySl =
    effectiveAnalysis?.stopLoss ?? signal?.suggestedStopLoss ?? liveSnap.suggestedStopLoss;
  const displayTp =
    effectiveAnalysis?.takeProfit ?? signal?.suggestedTakeProfit ?? liveSnap.suggestedTakeProfit;
  const displayMultiTf = effectiveAnalysis?.multiTimeframe ?? {
    alignedTimeframes: liveMultiTf.alignedTimeframes,
    totalTimeframes: liveMultiTf.totalTimeframes,
    timeframeActions: liveMultiTf.timeframeActions,
    historicalWinRatePct: liveMultiTf.historicalWinRatePct,
    historicalTrades: liveMultiTf.historicalTrades,
    profitFactor: liveMultiTf.profitFactor,
    eligible: liveMultiTf.eligible,
  };

  const spreadVal =
    typeof selectedAsset.bid === 'number' && typeof selectedAsset.offer === 'number'
      ? Math.max(0, selectedAsset.offer - selectedAsset.bid)
      : null;

  const prioritizedAssets = useMemo(() => {
    const favSet = new Set(favoriteSymbols);
    return [...assets].sort((a, b) => {
      const aFav = favSet.has(a.symbol) ? 0 : 1;
      const bFav = favSet.has(b.symbol) ? 0 : 1;
      if (aFav !== bFav) return aFav - bFav;
      const aDiv = a.category === 'Divisas' ? 0 : 1;
      const bDiv = b.category === 'Divisas' ? 0 : 1;
      return aDiv - bDiv;
    });
  }, [assets, favoriteSymbols]);

  const handleSubmitQuestion = (e: React.FormEvent) => {
    e.preventDefault();
    const q = questionInput.trim();
    if (!q || aiBusy) return;
    setQuestionInput('');
    void runLiveRoomAI(q);
  };

  const handleTriggerTrade = async (side: OrderSide) => {
    setTradeBusy(side);
    try {
      await onQuickTrade(selectedAsset, side, displaySl, displayTp);
    } finally {
      setTradeBusy(null);
    }
  };

  const handleSpeakCurrent = () => {
    const textToSpeak =
      effectiveAnalysis?.spokenSummary ||
      (displayAction === 'COMPRAR'
        ? `En ${selectedAsset.name}, las señales indican momento de comprar con ${displayConfidence} por ciento de confianza.`
        : displayAction === 'VENDER'
          ? `En ${selectedAsset.name}, las señales indican momento de vender con ${displayConfidence} por ciento de confianza.`
          : `En ${selectedAsset.name}, conviene esperar; la confianza actual es de ${displayConfidence} por ciento.`);
    speakText(textToSpeak, true);
  };

  return (
    <section
      aria-label={`Sala en Vivo IA para ${selectedAsset.symbol}`}
      data-testid="live-currency-room"
      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 sm:p-5 space-y-5"
    >
      {/* Top Room Bar: Currency Picker + Live Quote + Voice & Auto-AI Controls */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div className="space-y-1.5 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-md bg-emerald-500/15 px-2 py-0.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
              <Radio className="w-3 h-3 animate-pulse" aria-hidden="true" />
              SALA EN VIVO · UNA DIVISA
            </span>
            <h3 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white truncate">
              {selectedAsset.symbol} · {selectedAsset.name}
            </h3>
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
              ({selectedAsset.dataSource})
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs font-mono tabular-nums">
            <span className="text-sm font-bold text-slate-900 dark:text-white">
              ${formatPrice(selectedAsset.price, selectedAsset.decimals)}
            </span>
            {typeof selectedAsset.bid === 'number' && typeof selectedAsset.offer === 'number' && (
              <span className="text-slate-600 dark:text-slate-300">
                Compra {formatPrice(selectedAsset.offer, selectedAsset.decimals)} · Venta{' '}
                {formatPrice(selectedAsset.bid, selectedAsset.decimals)}
                {spreadVal !== null ? ` · Spread ${spreadVal.toFixed(selectedAsset.decimals)}` : ''}
              </span>
            )}
            <span
              className={`font-semibold ${
                selectedAsset.changePct >= 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              {selectedAsset.changePct >= 0 ? '+' : ''}
              {selectedAsset.changePct.toFixed(2)}%
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <select
            aria-label="Elegir divisa o activo para Sala en Vivo"
            data-testid="room-currency-select"
            value={selectedAsset.symbol}
            onChange={(e) => onSelectSymbol(e.target.value)}
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-900 dark:text-white"
          >
            {prioritizedAssets.map((a) => (
              <option key={a.symbol} value={a.symbol}>
                {a.symbol} — {a.name} (${formatPrice(a.price, a.decimals)})
              </option>
            ))}
          </select>

          <button
            type="button"
            data-testid="room-voice-toggle"
            onClick={() => {
              const next = !voiceEnabled;
              setVoiceEnabled(next);
              if (!next && typeof window !== 'undefined' && 'speechSynthesis' in window) {
                window.speechSynthesis.cancel();
                setSpeakingNow(false);
              }
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
              voiceEnabled
                ? 'border-emerald-500/50 bg-emerald-50 dark:bg-emerald-950/35 text-emerald-700 dark:text-emerald-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
            }`}
          >
            {voiceEnabled ? (
              <Volume2 className={`w-3.5 h-3.5 ${speakingNow ? 'animate-pulse' : ''}`} />
            ) : (
              <VolumeX className="w-3.5 h-3.5" />
            )}
            {voiceEnabled ? 'Voz IA: Activa' : 'Voz IA: Silencio'}
          </button>

          <button
            type="button"
            data-testid="room-speak-now-btn"
            onClick={handleSpeakCurrent}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <Sparkles className="w-3.5 h-3.5 text-emerald-500" />
            Hablar ahora
          </button>

          <button
            type="button"
            data-testid="room-auto-live-btn"
            disabled={!aiAnalysisEnabled}
            onClick={() => setAutoLiveAi((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap disabled:opacity-50 ${
              autoLiveAi && aiAnalysisEnabled
                ? 'border-sky-500 bg-sky-600 text-white'
                : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <Activity className="w-3.5 h-3.5" />
            {autoLiveAi && aiAnalysisEnabled ? `Auto-IA (${liveAiIntervalSec}s): ON` : 'Auto-IA en Vivo: OFF'}
          </button>

          <select
            aria-label="Frecuencia de Auto-IA en tiempo real"
            data-testid="room-ai-interval-select"
            value={liveAiIntervalSec}
            onChange={(e) => setLiveAiIntervalSec(Number(e.target.value) as 5 | 10 | 30)}
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 py-1.5 text-xs font-mono text-slate-700 dark:text-slate-200"
          >
            <option value={5}>Cada 5s</option>
            <option value={10}>Cada 10s</option>
            <option value={30}>Cada 30s</option>
          </select>

          <div
            role="group"
            aria-label="Motor IA en tiempo real"
            className="inline-flex items-center rounded-lg bg-slate-100 dark:bg-slate-800/80 p-0.5 text-[11px]"
          >
            {([
              { id: 'AUTO', label: 'Auto' },
              {
                id: 'META',
                label: aiProvidersStatus?.metaConfigured ? 'Meta Llama ●' : 'Meta Llama',
              },
              {
                id: 'GEMINI',
                label: aiProvidersStatus?.geminiConfigured ? 'Gemini ●' : 'Gemini',
              },
            ] as const).map((opt) => (
              <button
                key={opt.id}
                type="button"
                data-testid={`room-provider-${opt.id.toLowerCase()}`}
                onClick={() => setAiProvider(opt.id)}
                className={`px-2 py-1 font-semibold rounded-md transition-colors whitespace-nowrap ${
                  aiProvider === opt.id
                    ? 'bg-white dark:bg-slate-900 text-emerald-600 dark:text-emerald-400 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Verdict Banner + World News Strictly for Selected Currency */}
      <div
        className={`rounded-xl border p-4 space-y-3 ${
          displayAction === 'COMPRAR'
            ? 'border-emerald-500/50 bg-emerald-50/50 dark:bg-emerald-950/20'
            : displayAction === 'VENDER'
              ? 'border-rose-500/50 bg-rose-50/50 dark:bg-rose-950/20'
              : 'border-amber-500/40 bg-amber-50/40 dark:bg-amber-950/15'
        }`}
      >
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              {displayAction === 'COMPRAR' ? (
                <TrendingUp className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
              ) : displayAction === 'VENDER' ? (
                <TrendingDown className="w-5 h-5 text-rose-600 dark:text-rose-400" />
              ) : (
                <Activity className="w-5 h-5 text-amber-600 dark:text-amber-400" />
              )}
              <span
                data-testid="room-verdict-badge"
                className={`text-base sm:text-lg font-extrabold tracking-tight ${
                  displayAction === 'COMPRAR'
                    ? 'text-emerald-700 dark:text-emerald-300'
                    : displayAction === 'VENDER'
                      ? 'text-rose-700 dark:text-rose-300'
                      : 'text-amber-700 dark:text-amber-300'
                }`}
              >
                {displayAction === 'COMPRAR'
                  ? 'ES MOMENTO DE COMPRAR'
                  : displayAction === 'VENDER'
                    ? 'ES MOMENTO DE VENDER'
                    : 'ESPERAR CONFIRMACIÓN'}
              </span>
              <span className="font-mono text-sm font-bold text-slate-800 dark:text-slate-100">
                · {displayConfidence}% confianza
              </span>
              {effectiveAnalysis?.providerUsed && (
                <span className="rounded bg-slate-900/10 dark:bg-white/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-700 dark:text-slate-200">
                  {effectiveAnalysis.providerUsed === 'META' ? 'Meta Llama' : 'Gemini'}
                  {typeof effectiveAnalysis.latencyMs === 'number'
                    ? ` · ${effectiveAnalysis.latencyMs}ms`
                    : ''}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              {effectiveAnalysis
                ? `Dictamen en tiempo real (${effectiveAnalysis.providerUsed === 'META' ? 'Meta Llama + Noticias' : 'Gemini + Google Search'}) para ${selectedAsset.symbol} (${formatTimeOnly(effectiveAnalysis.generatedAt)})`
                : `Lectura cuantitativa en vivo de ${selectedAsset.symbol} — pulsa "Analizar con IA + Noticias" o activa Auto-IA (${aiProvidersStatus?.metaConfigured ? 'Meta Llama listo' : aiProvidersStatus?.geminiConfigured ? 'Gemini listo' : 'configura META_API_KEY o GEMINI_API_KEY'}).`}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="room-analyze-ai-btn"
              disabled={aiBusy || !aiAnalysisEnabled}
              onClick={() => void runLiveRoomAI()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-55 px-3.5 py-2 text-xs font-semibold text-white transition-colors whitespace-nowrap"
            >
              <BrainCircuit className={`w-4 h-4 ${aiBusy ? 'animate-spin' : ''}`} />
              {aiBusy ? `Analizando ${selectedAsset.symbol}...` : 'Analizar con IA + Noticias'}
            </button>

            <button
              type="button"
              disabled={!capitalConnected || tradeBusy !== null}
              onClick={() => void handleTriggerTrade('BUY')}
              className="rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-45 px-3 py-2 text-xs font-semibold text-white whitespace-nowrap"
            >
              {tradeBusy === 'BUY' ? 'Enviando...' : 'Comprar en Capital.com'}
            </button>
            <button
              type="button"
              disabled={!capitalConnected || tradeBusy !== null}
              onClick={() => void handleTriggerTrade('SELL')}
              className="rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-45 px-3 py-2 text-xs font-semibold text-white whitespace-nowrap"
            >
              {tradeBusy === 'SELL' ? 'Enviando...' : 'Vender en Capital.com'}
            </button>
            <button
              type="button"
              onClick={() =>
                onLoadIntoTicket({
                  symbol: selectedAsset.symbol,
                  side: displayAction === 'VENDER' ? 'SELL' : 'BUY',
                  entry: displayEntry,
                  sl: displaySl,
                  tp: displayTp,
                })
              }
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              Pasar a Boleta
            </button>
          </div>
        </div>

        {/* Key Entry / SL / TP Levels */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-200/70 dark:border-slate-800 text-xs font-mono tabular-nums">
          <div>
            <span className="block font-sans text-[11px] text-slate-500 dark:text-slate-400">
              Entrada sugerida
            </span>
            <strong className="text-slate-900 dark:text-white">
              ${formatPrice(displayEntry, selectedAsset.decimals)}
            </strong>
          </div>
          <div>
            <span className="block font-sans text-[11px] text-slate-500 dark:text-slate-400">
              Stop-Loss (protección)
            </span>
            <strong className="text-rose-600 dark:text-rose-400">
              ${formatPrice(displaySl, selectedAsset.decimals)}
            </strong>
          </div>
          <div>
            <span className="block font-sans text-[11px] text-slate-500 dark:text-slate-400">
              Take-Profit (objetivo)
            </span>
            <strong className="text-emerald-600 dark:text-emerald-400">
              ${formatPrice(displayTp, selectedAsset.decimals)}
            </strong>
          </div>
          <div>
            <span className="block font-sans text-[11px] text-slate-500 dark:text-slate-400">
              Ratio Riesgo / Beneficio
            </span>
            <strong className="text-slate-900 dark:text-white">
              {effectiveAnalysis?.riskReward ?? `1:${liveSnap.riskRewardRatio}`}
            </strong>
          </div>
        </div>

        {/* World News strictly for THIS currency */}
        {effectiveAnalysis?.worldNewsSummary && (
          <div className="rounded-lg border border-emerald-500/30 bg-white/80 dark:bg-slate-900/70 p-3 space-y-2">
            <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
              <Globe className="w-3.5 h-3.5" aria-hidden="true" />
              Noticias Mundiales en Vivo de {selectedAsset.symbol}
            </div>
            <p className="text-xs text-slate-800 dark:text-slate-200 leading-relaxed">
              {effectiveAnalysis.worldNewsSummary}
            </p>
            {effectiveAnalysis.sources && effectiveAnalysis.sources.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {effectiveAnalysis.sources.map((src, i) => (
                  <a
                    key={i}
                    href={src.uri}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-0.5 text-[11px] text-emerald-700 dark:text-emerald-300 hover:underline"
                  >
                    <ExternalLink className="w-3 h-3 shrink-0" />
                    <span className="max-w-[180px] truncate">{src.title}</span>
                  </a>
                ))}
              </div>
            )}
          </div>
        )}

        {aiError && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-50 dark:bg-amber-950/30 p-2.5 text-xs text-amber-800 dark:text-amber-300"
          >
            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{aiError}</span>
          </div>
        )}
      </div>

      {/* Live Chart + Complete Technical Telemetry Dashboard */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* Zoomable Live Chart */}
        <div className="xl:col-span-7 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
              Gráfico en Vivo · {selectedAsset.symbol} ({timeframe})
            </span>
            <div
              role="group"
              aria-label="Temporalidad de la sala"
              className="inline-flex items-center rounded-lg bg-slate-100 dark:bg-slate-800/80 p-0.5"
            >
              {TIMEFRAMES.map((tf) => (
                <button
                  key={tf}
                  type="button"
                  onClick={() => onChangeTimeframe(tf)}
                  className={`px-2.5 py-1 text-[11px] font-mono font-semibold rounded-md transition-colors ${
                    timeframe === tf
                      ? 'bg-white dark:bg-slate-900 text-emerald-600 dark:text-emerald-400 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {tf}
                </button>
              ))}
            </div>
          </div>

          <ZoomableAssetChart
            symbol={selectedAsset.symbol}
            candles={activeCandles}
            decimals={selectedAsset.decimals}
            currentPrice={selectedAsset.price}
            stopLoss={displaySl}
            takeProfit={displayTp}
            expanded
          />
        </div>

        {/* All Technical Signals, MT5 8-Indicator Matrix & Quantitative Agent */}
        <div className="xl:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-900 dark:text-white">
              Matriz MetaTrader 5 + Agente Cuantitativo
            </span>
            <span
              className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                liveQuant.grade === 'A'
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : liveQuant.grade === 'B'
                    ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                    : liveQuant.grade === 'C'
                      ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                      : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
              }`}
            >
              Grado {liveQuant.grade} · {liveQuant.quantProbabilityPct}%
            </span>
          </div>

          {/* Side-by-side Comparison: MT5 Historial vs IA + Noticias vs Combinado */}
          <div className="grid grid-cols-3 gap-1.5 text-center text-[10px] font-mono">
            <div className="rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/70 p-2">
              <div className="font-sans text-[9px] uppercase tracking-wider text-slate-500">
                MT5 Historial
              </div>
              <div
                className={`font-bold ${
                  liveQuant.action === 'COMPRAR'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : liveQuant.action === 'VENDER'
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-amber-600 dark:text-amber-400'
                }`}
              >
                {liveQuant.action} {liveQuant.quantProbabilityPct}%
              </div>
              <div className="text-[9px] text-slate-500">
                {liveQuant.buyVotes}C / {liveQuant.sellVotes}V / {liveQuant.neutralVotes}N
              </div>
            </div>

            <div className="rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/70 p-2">
              <div className="font-sans text-[9px] uppercase tracking-wider text-slate-500">
                IA + Noticias
              </div>
              <div
                className={`font-bold ${
                  effectiveAnalysis?.action === 'COMPRAR'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : effectiveAnalysis?.action === 'VENDER'
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {effectiveAnalysis ? `${effectiveAnalysis.action} ${effectiveAnalysis.confidence}%` : 'Pendiente'}
              </div>
              <div className="text-[9px] text-slate-500">
                {effectiveAnalysis ? 'Macro + Web' : 'Pulsa analizar'}
              </div>
            </div>

            <div className="rounded-md border border-indigo-500/35 bg-indigo-50/60 dark:bg-indigo-950/25 p-2">
              <div className="font-sans text-[9px] uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
                Consenso
              </div>
              <div
                className={`font-bold ${
                  effectiveAnalysis &&
                  effectiveAnalysis.action === liveQuant.action &&
                  liveQuant.action !== 'ESPERAR'
                    ? liveQuant.action === 'COMPRAR'
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                    : effectiveAnalysis &&
                        effectiveAnalysis.action !== liveQuant.action &&
                        effectiveAnalysis.action !== 'ESPERAR' &&
                        liveQuant.action !== 'ESPERAR'
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-indigo-700 dark:text-indigo-300'
                }`}
              >
                {effectiveAnalysis
                  ? effectiveAnalysis.action === liveQuant.action
                    ? `${liveQuant.action} OK`
                    : liveQuant.action === 'ESPERAR'
                      ? effectiveAnalysis.action
                      : effectiveAnalysis.action === 'ESPERAR'
                        ? liveQuant.action
                        : 'DIVERGEN'
                  : liveQuant.action}
              </div>
              <div className="text-[9px] text-slate-500">{liveQuant.regime}</div>
            </div>
          </div>

          {/* Quantitative Agent Statistical Summary */}
          <div
            data-testid="room-quant-panel"
            className="rounded-lg border border-indigo-500/25 bg-white dark:bg-slate-950/60 p-2.5 grid grid-cols-2 sm:grid-cols-4 gap-2 text-[10px] font-mono tabular-nums"
          >
            <div>
              <span className="block font-sans text-[9px] text-slate-500">Esperanza Mat.</span>
              <strong
                className={
                  liveQuant.expectancyPct >= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }
              >
                {liveQuant.expectancyPct >= 0 ? '+' : ''}
                {liveQuant.expectancyPct.toFixed(2)}%
              </strong>
            </div>
            <div>
              <span className="block font-sans text-[9px] text-slate-500">Win / PF</span>
              <strong className="text-slate-900 dark:text-white">
                {liveQuant.winRatePct}% / {liveQuant.profitFactor}
              </strong>
            </div>
            <div>
              <span className="block font-sans text-[9px] text-slate-500">Drawdown Máx</span>
              <strong className="text-rose-600 dark:text-rose-400">
                -{liveQuant.maxDrawdownPct}%
              </strong>
            </div>
            <div>
              <span className="block font-sans text-[9px] text-slate-500">Spread / ATR</span>
              <strong
                className={
                  liveQuant.spreadOk
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-amber-600 dark:text-amber-400'
                }
              >
                {liveQuant.spreadToAtrPct !== null ? `${liveQuant.spreadToAtrPct}%` : 'N/D'}
              </strong>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 text-[11px] font-mono tabular-nums">
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/60 p-2.5">
              <span className="block font-sans text-[10px] text-slate-500">EMA 20 / EMA 50</span>
              <strong className="text-slate-900 dark:text-white">
                {liveSnap.ema20?.toFixed(selectedAsset.decimals) ?? '—'} /{' '}
                {liveSnap.ema50?.toFixed(selectedAsset.decimals) ?? '—'}
              </strong>
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/60 p-2.5">
              <span className="block font-sans text-[10px] text-slate-500">RSI (14)</span>
              <strong
                className={
                  (liveSnap.rsi14 ?? 50) <= 32
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : (liveSnap.rsi14 ?? 50) >= 68
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-slate-900 dark:text-white'
                }
              >
                {liveSnap.rsi14?.toFixed(2) ?? '—'}{' '}
                {(liveSnap.rsi14 ?? 50) <= 32
                  ? '(Sobreventa)'
                  : (liveSnap.rsi14 ?? 50) >= 68
                    ? '(Sobrecompra)'
                    : '(Equilibrio)'}
              </strong>
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/60 p-2.5">
              <span className="block font-sans text-[10px] text-slate-500">MACD / Hist</span>
              <strong className="text-slate-900 dark:text-white">
                {liveSnap.macd?.toFixed(4) ?? '—'} / {liveSnap.macdHistogram?.toFixed(4) ?? '—'}
              </strong>
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/60 p-2.5">
              <span className="block font-sans text-[10px] text-slate-500">ATR (14) Volatilidad</span>
              <strong className="text-slate-900 dark:text-white">
                {liveSnap.atr14?.toFixed(selectedAsset.decimals) ?? '—'}
              </strong>
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/60 p-2.5">
              <span className="block font-sans text-[10px] text-slate-500">Bollinger Sup / Inf</span>
              <strong className="text-slate-900 dark:text-white">
                {liveSnap.bollingerUpper?.toFixed(selectedAsset.decimals) ?? '—'} /{' '}
                {liveSnap.bollingerLower?.toFixed(selectedAsset.decimals) ?? '—'}
              </strong>
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/60 p-2.5">
              <span className="block font-sans text-[10px] text-slate-500">Soporte / Resistencia</span>
              <strong className="text-slate-900 dark:text-white">
                {liveSnap.support.toFixed(selectedAsset.decimals)} /{' '}
                {liveSnap.resistance.toFixed(selectedAsset.decimals)}
              </strong>
            </div>
          </div>

          {/* MT5 8-Indicator Consensus Matrix (Stochastic, ADX, CCI, Williams %R, etc.) */}
          {liveQuant.indicators.length > 0 && (
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/60 p-2.5 space-y-1.5">
              <div className="flex items-center justify-between text-[10px]">
                <span className="font-bold text-slate-800 dark:text-slate-200">
                  Indicadores MT5 ({liveQuant.buyVotes}C · {liveQuant.sellVotes}V · {liveQuant.neutralVotes}N)
                </span>
                <span className="font-mono text-slate-500">
                  Mejor: {liveQuant.bestStrategy}
                </span>
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800/80 text-[10px]">
                {liveQuant.indicators.map((ind) => (
                  <div key={ind.name} className="flex items-center justify-between gap-2 py-1">
                    <div className="min-w-0">
                      <span className="font-semibold text-slate-800 dark:text-slate-200">
                        {ind.name}
                      </span>
                      <span className="ml-1.5 font-mono text-slate-500 dark:text-slate-400">
                        {ind.value}
                      </span>
                    </div>
                    <span
                      className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[9px] font-bold ${
                        ind.verdict === 'COMPRAR'
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : ind.verdict === 'VENDER'
                            ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                            : 'bg-slate-200/70 dark:bg-slate-800 text-slate-500'
                      }`}
                    >
                      {ind.verdict}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 5-Timeframe Alignment + Historical Backtest */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/60 p-3 space-y-2">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-slate-800 dark:text-slate-200">
                Confluencia 5 Gráficos ({displayMultiTf.alignedTimeframes}/
                {displayMultiTf.totalTimeframes})
              </span>
              <span className="font-mono text-slate-500 dark:text-slate-400">
                Hist: {displayMultiTf.historicalWinRatePct}% acierto · PF{' '}
                {displayMultiTf.profitFactor}
              </span>
            </div>
            <div className="grid grid-cols-5 gap-1.5 text-center font-mono text-[10px]">
              {TIMEFRAMES.map((tf) => {
                const act = displayMultiTf.timeframeActions[tf];
                return (
                  <div
                    key={tf}
                    className={`rounded border px-1 py-1.5 ${
                      act === 'COMPRAR'
                        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                        : act === 'VENDER'
                          ? 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                          : 'border-slate-200 dark:border-slate-800 text-slate-500'
                    }`}
                  >
                    <div className="font-bold">{tf}</div>
                    <div>{act === 'MANTENER' ? 'ESP' : act === 'COMPRAR' ? 'COMP' : 'VENT'}</div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Technical Reasons Summary */}
          {liveSnap.reasons.length > 0 && (
            <ul className="space-y-1 text-[11px] text-slate-600 dark:text-slate-300">
              {liveSnap.reasons.slice(0, 3).map((r, i) => (
                <li key={i} className="flex items-start gap-1.5">
                  <Bot className="w-3.5 h-3.5 mt-0.5 text-emerald-500 shrink-0" />
                  <span>{r}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* Live Conversational Commentary Stream & Q&A Below */}
      <div
        data-testid="currency-live-conversation"
        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40 p-4 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <MessageSquare className="w-4 h-4 text-emerald-500 shrink-0" aria-hidden="true" />
            <h4 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
              Conversación en Vivo sobre {selectedAsset.symbol} (Por qué comprar, vender o esperar)
            </h4>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              `¿Es momento de comprar o vender ${selectedAsset.symbol}?`,
              `Dame tu análisis cuantitativo completo de ${selectedAsset.symbol}`,
              `¿Qué noticias mundiales afectan hoy a ${selectedAsset.symbol}?`,
              `Explícame qué dicen Estocástico, ADX y los gráficos`,
            ].map((promptText) => (
              <button
                key={promptText}
                type="button"
                disabled={aiBusy || !aiAnalysisEnabled}
                onClick={() => void runLiveRoomAI(promptText)}
                className="rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-emerald-500/60 disabled:opacity-50 px-2.5 py-1 text-[11px] text-slate-700 dark:text-slate-200 transition-colors"
              >
                {promptText}
              </button>
            ))}
          </div>
        </div>

        <div
          ref={feedContainerRef}
          className="max-h-64 overflow-y-auto space-y-2.5 pr-1"
        >
          {messages.map((msg) => {
            const isUser = msg.role === 'user';
            const badgeColor =
              msg.action === 'COMPRAR'
                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                : msg.action === 'VENDER'
                  ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                  : 'bg-amber-500/15 text-amber-700 dark:text-amber-300';
            return (
              <div
                key={msg.id}
                className={`rounded-lg border p-3 text-xs space-y-1.5 ${
                  isUser
                    ? 'ml-6 border-sky-500/40 bg-sky-50/70 dark:bg-sky-950/25 text-slate-900 dark:text-slate-100'
                    : 'mr-2 border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f172a] text-slate-800 dark:text-slate-200'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-[10px]">
                  <span className="font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    {isUser
                      ? 'Tú'
                      : msg.role === 'assistant'
                        ? `${msg.providerUsed === 'META' ? 'Meta Llama' : 'Analista IA'} · ${msg.symbol}${typeof msg.latencyMs === 'number' ? ` (${msg.latencyMs}ms)` : ''}`
                        : `Radar en Vivo · ${msg.symbol}`}
                  </span>
                  <div className="flex items-center gap-2">
                    {msg.action && (
                      <span className={`px-1.5 py-0.5 rounded font-mono font-bold ${badgeColor}`}>
                        {msg.action}
                        {typeof msg.confidence === 'number' ? ` ${msg.confidence}%` : ''}
                      </span>
                    )}
                    <span className="font-mono text-slate-400">{formatTimeOnly(msg.timestamp)}</span>
                  </div>
                </div>
                <p className="leading-relaxed">{msg.text}</p>
                {msg.worldNewsSummary && (
                  <p className="text-[11px] text-emerald-700 dark:text-emerald-300 border-t border-slate-200/70 dark:border-slate-800 pt-1.5">
                    <strong>Noticias mundiales:</strong> {msg.worldNewsSummary}
                  </p>
                )}
              </div>
            );
          })}
        </div>

        <form onSubmit={handleSubmitQuestion} className="flex items-center gap-2 pt-1">
          <input
            type="text"
            value={questionInput}
            onChange={(e) => setQuestionInput(e.target.value)}
            placeholder={`Pregúntale en vivo sobre ${selectedAsset.symbol} (ej. ¿por qué recomiendas entrar ahora?)`}
            className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-white placeholder:text-slate-400"
          />
          <button
            type="submit"
            disabled={aiBusy || !questionInput.trim() || !aiAnalysisEnabled}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 px-3.5 py-2 text-xs font-semibold text-white transition-colors whitespace-nowrap"
          >
            <Send className="w-3.5 h-3.5" />
            {aiBusy ? 'Consultando...' : 'Preguntar'}
          </button>
        </form>
      </div>
    </section>
  );
};
