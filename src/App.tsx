import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BarChart3,
  Bell,
  BookOpen,
  Briefcase,
  FlaskConical,
  History,
  Lock,
  LogOut,
  Menu,
  Moon,
  Newspaper,
  ShieldCheck,
  Sun,
  X,
} from 'lucide-react';
import type {
  AIProviderPreference,
  AIProvidersStatus,
  AlertIndicator,
  AlertOperator,
  AppNotification,
  Asset,
  AssetSignal,
  AutoTradeDiagnostics,
  AutoTradeSignal,
  BacktestConfig,
  BacktestResult,
  Candle,
  CapitalAccountSummary,
  CapitalLiveSnapshot,
  CapitalPosition,
  CapitalWorkingOrder,
  CardAIVerdict,
  CurrencyRoomAnalysis,
  ExchangeConnection,
  NewsItem,
  OrderSide,
  OrderType,
  TechnicalSnapshot,
  Timeframe,
  TradingRulesConfig,
  WorkspaceState,
} from './lib/types';
import { DEFAULT_FAVORITE_SYMBOLS, DEFAULT_TRADING_RULES, sanitizeTradingRules } from './lib/riskEngine';
import { computeTechnicalSnapshot } from './lib/indicators';
import { detectDeviceMeta } from './utils/format';
import { TradingTerminalView } from './components/TradingTerminalView';
import { PortfolioView } from './components/PortfolioView';
import { AlertsView } from './components/AlertsView';
import { BacktestingView } from './components/BacktestingView';
import { NewsView } from './components/NewsView';
import { HistoryView } from './components/HistoryView';
import { SecurityView } from './components/SecurityView';
import { QuantRiskDashboard } from './components/QuantRiskDashboard';
import { VaultLockGate } from './components/VaultLockGate';
import { LoginGate } from './components/LoginGate';
import { NotificationsDrawer } from './components/NotificationsDrawer';
import { ManualModal } from './components/ManualModal';
import { PWAInstallButton } from './components/PWAInstallButton';
import { OfflineIndicator } from './components/OfflineIndicator';
import { usePushNotifications } from './hooks/usePushNotifications';

type NavTab =
  | 'terminal'
  | 'portfolio'
  | 'quant'
  | 'alerts'
  | 'backtesting'
  | 'news'
  | 'history'
  | 'security';

const NAV_ITEMS: { id: NavTab; label: string; shortLabel: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'terminal', label: 'Terminal en Vivo', shortLabel: 'Terminal', icon: Activity },
  { id: 'portfolio', label: 'Portafolio', shortLabel: 'Cartera', icon: Briefcase },
  { id: 'quant', label: 'Analítica Cuantitativa y Riesgo', shortLabel: 'Quant', icon: BarChart3 },
  { id: 'alerts', label: 'Alertas', shortLabel: 'Alertas', icon: Bell },
  { id: 'backtesting', label: 'Backtesting', shortLabel: 'Backtest', icon: FlaskConical },
  { id: 'news', label: 'Noticias', shortLabel: 'Noticias', icon: Newspaper },
  { id: 'history', label: 'Historial', shortLabel: 'Historial', icon: History },
  { id: 'security', label: 'Seguridad y APIs', shortLabel: 'Seguridad', icon: ShieldCheck },
];

const EMPTY_SNAPSHOT: TechnicalSnapshot = {
  price: 0,
  ema20: null,
  ema50: null,
  rsi14: null,
  macd: null,
  macdSignal: null,
  macdHistogram: null,
  bollingerUpper: null,
  bollingerMiddle: null,
  bollingerLower: null,
  atr14: null,
  support: 0,
  resistance: 0,
  trend: 'Neutral',
  action: 'MANTENER',
  confidence: 50,
  suggestedEntry: 0,
  suggestedStopLoss: 0,
  suggestedTakeProfit: 0,
  riskRewardRatio: 2,
  reasons: [],
};

interface StoredUserPrefs {
  favoriteSymbols?: string[];
  refreshIntervalSec?: 2 | 5;
  tradingRules?: TradingRulesConfig;
  aiAnalysisEnabled?: boolean;
}

const PREFS_KEY_PREFIX = 'vertice_prefs_v1:';

function readLocalPrefs(email?: string): StoredUserPrefs | null {
  if (typeof window === 'undefined' || !email) return null;
  try {
    const raw = window.localStorage.getItem(`${PREFS_KEY_PREFIX}${email.toLowerCase()}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredUserPrefs;
    if (parsed.tradingRules) {
      parsed.tradingRules = sanitizeTradingRules(parsed.tradingRules);
    }
    return parsed;
  } catch {
    return null;
  }
}

function writeLocalPrefs(email: string | undefined, prefs: StoredUserPrefs): void {
  if (typeof window === 'undefined' || !email) return;
  try {
    window.localStorage.setItem(`${PREFS_KEY_PREFIX}${email.toLowerCase()}`, JSON.stringify(prefs));
  } catch {
    // ignore storage quota errors
  }
}

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('terminal');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);

  const [token, setToken] = useState<string | null>(null);
  const tokenRef = useRef<string | null>(null);
  const deviceIdRef = useRef<string>(`dev-${Math.random().toString(36).slice(2, 10)}`);

  const [workspace, setWorkspace] = useState<WorkspaceState | null>(null);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [signals, setSignals] = useState<AssetSignal[]>([]);
  const [capitalSnapshot, setCapitalSnapshot] = useState<CapitalLiveSnapshot | null>(null);
  const [capitalSyncError, setCapitalSyncError] = useState<string | null>(null);
  const [capitalSyncing, setCapitalSyncing] = useState(false);
  const [selectedSymbol, setSelectedSymbol] = useState<string>('NVDA');
  const [timeframe, setTimeframe] = useState<Timeframe>('1H');
  const [candles, setCandles] = useState<Candle[]>([]);
  const [chartsBySymbol, setChartsBySymbol] = useState<Record<string, Candle[]>>({});
  const [snapshot, setSnapshot] = useState<TechnicalSnapshot>(EMPTY_SNAPSHOT);
  const [news, setNews] = useState<NewsItem[]>([]);
  const [wsConnected, setWsConnected] = useState(false);
  const [isServerless, setIsServerless] = useState(false);
  const [authChecking, setAuthChecking] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [envControlled, setEnvControlled] = useState(false);
  const [liveToast, setLiveToast] = useState<AppNotification | null>(null);
  const [soundAlerts, setSoundAlerts] = useState(true);
  const soundAlertsRef = useRef(true);
  const [bootError, setBootError] = useState<string | null>(null);
  const [guardStatuses, setGuardStatuses] = useState<
    Record<
      string,
      {
        secondSlArmed: boolean;
        secondSlFloorUsd: number | null;
        secondSlPrice: number | null;
        progressPct: number;
        peakUsd: number;
      }
    >
  >({});
  const [closeAllBusy, setCloseAllBusy] = useState(false);
  const [cardAiVerdicts, setCardAiVerdicts] = useState<Record<string, CardAIVerdict>>({});
  const [aiScanBusy, setAiScanBusy] = useState(false);
  const [aiProvidersStatus, setAiProvidersStatus] = useState<AIProvidersStatus | null>(null);
  const [autoTradeCandidates, setAutoTradeCandidates] = useState<AutoTradeSignal[]>([]);
  const [autoTradeDiagnostics, setAutoTradeDiagnostics] = useState<AutoTradeDiagnostics | null>(null);
  const [autoScanBusy, setAutoScanBusy] = useState(false);

  const latestPrefsRef = useRef<{ email: string; prefs: StoredUserPrefs } | null>(null);
  const preserveClientPrefs = useCallback((ws: WorkspaceState): WorkspaceState => {
    const active = latestPrefsRef.current;
    if (!active || active.email.toLowerCase() !== ws.user.email.toLowerCase()) {
      return ws;
    }
    return {
      ...ws,
      user: {
        ...ws.user,
        favoriteSymbols: active.prefs.favoriteSymbols ?? ws.user.favoriteSymbols,
        refreshIntervalSec: active.prefs.refreshIntervalSec ?? ws.user.refreshIntervalSec,
        tradingRules: sanitizeTradingRules(active.prefs.tradingRules ?? ws.user.tradingRules),
        aiAnalysisEnabled:
          typeof active.prefs.aiAnalysisEnabled === 'boolean'
            ? active.prefs.aiAnalysisEnabled
            : ws.user.aiAnalysisEnabled,
      },
    };
  }, []);

  const refreshIntervalSec: 2 | 5 = workspace?.user.refreshIntervalSec === 5 ? 5 : 2;
  const refreshIntervalRef = useRef<2 | 5>(2);
  refreshIntervalRef.current = refreshIntervalSec;

  useEffect(() => {
    soundAlertsRef.current = soundAlerts;
  }, [soundAlerts]);

  const playSignalChime = useCallback(() => {
    if (!soundAlertsRef.current || typeof window === 'undefined') return;
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;
      [660, 880].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + i * 0.11);
        gain.gain.setValueAtTime(0.06, now + i * 0.11);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.11 + 0.18);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + i * 0.11);
        osc.stop(now + i * 0.11 + 0.2);
      });
    } catch {
      // Ignore if autoplay blocked prior to user gesture
    }
  }, []);

  // Sync theme on <html>
  const theme = workspace?.user.theme ?? 'dark';
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [theme]);

  const apiFetch = useCallback(async <T,>(url: string, options: RequestInit = {}): Promise<T> => {
    const buildHeaders = (authToken: string | null) => {
      const headers = new Headers(options.headers || {});
      if (options.body && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      if (authToken) {
        headers.set('Authorization', `Bearer ${authToken}`);
      }
      return headers;
    };

    const res = await fetch(url, { ...options, headers: buildHeaders(tokenRef.current) });

    if (res.status === 401 && !url.startsWith('/api/auth/')) {
      tokenRef.current = null;
      setToken(null);
      setWorkspace(null);
      setCapitalSnapshot(null);
    }

    const json = (await res.json().catch(() => ({}))) as T & { error?: string };
    if (!res.ok) {
      throw new Error(json.error || `Error de servidor (${res.status})`);
    }
    return json;
  }, []);

  const openAssetInTerminal = useCallback((sym: string) => {
    setSelectedSymbol(sym);
    setActiveTab('terminal');
    setMobileMenuOpen(false);
  }, []);

  const pushNotifications = usePushNotifications({
    apiFetch,
    token,
    onOpenSymbol: openAssetInTerminal,
  });

  // Load candles for active symbol + timeframe
  const loadCandles = useCallback(async (sym: string, tf: Timeframe) => {
    try {
      const data = await apiFetch<{
        asset?: Asset;
        candles: Candle[];
        snapshot: TechnicalSnapshot;
      }>(`/api/market/candles/${encodeURIComponent(sym)}?timeframe=${tf}`);
      setCandles(data.candles);
      setSnapshot(data.snapshot);
      if (data.asset) {
        setAssets((prev) => prev.map((a) => (a.symbol === data.asset!.symbol ? data.asset! : a)));
      }
    } catch {
      // ignore transient candle load errors
    }
  }, [apiFetch]);

  const loadAuthenticatedMarketData = useCallback(async () => {
    const [assetsRes, signalsRes, chartsRes, newsRes, aiStatusRes] = await Promise.all([
      apiFetch<{ assets: Asset[] }>('/api/market/assets'),
      apiFetch<{ signals: AssetSignal[] }>(`/api/market/signals?timeframe=${timeframeRef.current}`),
      apiFetch<{ charts: Record<string, Candle[]> }>(
        `/api/market/charts?timeframe=${timeframeRef.current}&limit=120`,
      ),
      apiFetch<{ news: NewsItem[] }>('/api/news'),
      apiFetch<AIProvidersStatus>('/api/ai/status').catch(() => null),
    ]);
    setAssets(assetsRes.assets);
    setSignals(signalsRes.signals);
    setChartsBySymbol(chartsRes.charts || {});
    setNews(newsRes.news);
    if (aiStatusRes) {
      setAiProvidersStatus(aiStatusRes);
    }
    const paramSymbol =
      typeof window !== 'undefined'
        ? new URLSearchParams(window.location.search).get('symbol')
        : null;
    const matchedParam = paramSymbol
      ? assetsRes.assets.find((a) => a.symbol === paramSymbol)
      : undefined;
    const initialSymbol = matchedParam?.symbol || assetsRes.assets[0]?.symbol;
    if (initialSymbol) {
      setSelectedSymbol(initialSymbol);
      void loadCandles(initialSymbol, timeframeRef.current);
    }
  }, [apiFetch, loadCandles]);

  // Check authentication status on startup (requires login before loading terminal)
  useEffect(() => {
    let active = true;
    const checkAuthStatus = async () => {
      try {
        const status = await apiFetch<{
          requiresLogin: boolean;
          needsSetup: boolean;
          envControlled?: boolean;
          serverless?: boolean;
        }>('/api/auth/status');
        if (!active) return;
        setNeedsSetup(Boolean(status.needsSetup));
        setEnvControlled(Boolean(status.envControlled));
        setIsServerless(Boolean(status.serverless));
        setAuthChecking(false);
      } catch (err: unknown) {
        if (!active) return;
        setAuthChecking(false);
        setBootError(err instanceof Error ? err.message : 'No se pudo conectar con la terminal.');
      }
    };
    void checkAuthStatus();
    return () => {
      active = false;
    };
  }, [apiFetch]);

  // Reload candles & signals when symbol or timeframe changes (only while authenticated)
  useEffect(() => {
    if (token && selectedSymbol) {
      void loadCandles(selectedSymbol, timeframe);
    }
  }, [token, selectedSymbol, timeframe, loadCandles]);

  useEffect(() => {
    if (!token) return;
    void Promise.all([
      apiFetch<{ signals: AssetSignal[] }>(`/api/market/signals?timeframe=${timeframe}`),
      apiFetch<{ charts: Record<string, Candle[]> }>(
        `/api/market/charts?timeframe=${timeframe}&limit=120`,
      ),
    ])
      .then(([signalsRes, chartsRes]) => {
        setSignals(signalsRes.signals);
        if (chartsRes.charts) {
          setChartsBySymbol(chartsRes.charts);
        }
      })
      .catch(() => {});
  }, [token, timeframe, apiFetch]);

  const selectedSymbolRef = useRef(selectedSymbol);
  selectedSymbolRef.current = selectedSymbol;
  const timeframeRef = useRef(timeframe);
  timeframeRef.current = timeframe;

  // Real-time WebSocket Connection with serverless HTTP polling fallback (e.g. Vercel)
  useEffect(() => {
    if (!token) return;
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let closedByEffect = false;
    let wsFailures = 0;

    const applyUpdatedAssets = (updatedAssets: Asset[]) => {
      setAssets(updatedAssets);
      setChartsBySymbol((prev) => {
        const next: Record<string, Candle[]> = { ...prev };
        let changed = false;
        for (const ua of updatedAssets) {
          const series = prev[ua.symbol];
          if (!series || series.length === 0) continue;
          const updatedSeries = [...series];
          const last = { ...updatedSeries[updatedSeries.length - 1] };
          last.close = ua.price;
          last.high = Math.max(last.high, ua.price);
          last.low = Math.min(last.low, ua.price);
          updatedSeries[updatedSeries.length - 1] = last;
          next[ua.symbol] = updatedSeries;
          changed = true;
        }
        return changed ? next : prev;
      });
      const activeAsset = updatedAssets.find((a) => a.symbol === selectedSymbolRef.current);
      if (activeAsset) {
        setCandles((prev) => {
          if (prev.length === 0) return prev;
          const next = [...prev];
          const last = { ...next[next.length - 1] };
          last.close = activeAsset.price;
          last.high = Math.max(last.high, activeAsset.price);
          last.low = Math.min(last.low, activeAsset.price);
          next[next.length - 1] = last;
          setSnapshot(computeTechnicalSnapshot(next));
          return next;
        });
      }
    };

    const startHttpPolling = () => {
      if (pollTimer) return;
      setWsConnected(true);
      pollTimer = setInterval(() => {
        if (closedByEffect) return;
        void Promise.all([
          apiFetch<{ assets: Asset[] }>('/api/market/assets'),
          apiFetch<{ signals: AssetSignal[] }>(
            `/api/market/signals?timeframe=${timeframeRef.current}`,
          ),
        ])
          .then(([assetsRes, signalsRes]) => {
            if (closedByEffect) return;
            setWsConnected(true);
            applyUpdatedAssets(assetsRes.assets);
            setSignals(signalsRes.signals);
          })
          .catch(() => {});
      }, refreshIntervalSec * 1000);
    };

    const connect = () => {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const meta = detectDeviceMeta();
      const url = `${proto}//${window.location.host}/ws?token=${encodeURIComponent(token)}&deviceName=${encodeURIComponent(meta.deviceName)}&platform=${encodeURIComponent(meta.platform)}`;
      ws = new WebSocket(url);

      ws.onopen = () => {
        wsFailures = 0;
        setWsConnected(true);
        if (pollTimer) {
          clearInterval(pollTimer);
          pollTimer = null;
        }
      };

      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data as string) as { event: string; data: unknown };
          if (msg.event === 'market:tick') {
            applyUpdatedAssets(msg.data as Asset[]);
          } else if (msg.event === 'market:signals') {
            setSignals(msg.data as AssetSignal[]);
          } else if (msg.event === 'workspace:sync') {
            setWorkspace(preserveClientPrefs(msg.data as WorkspaceState));
          } else if (msg.event === 'notification:new') {
            const notif = msg.data as AppNotification;
            setLiveToast(notif);
            playSignalChime();
            pushNotifications.notifyIfBackground(notif);
            setTimeout(() => {
              setLiveToast((curr) => (curr?.id === notif.id ? null : curr));
            }, 7000);
          }
        } catch {
          // ignore malformed frames
        }
      };

      ws.onclose = () => {
        setWsConnected(false);
        wsFailures += 1;
        if (!closedByEffect) {
          if (wsFailures >= 2) {
            startHttpPolling();
          } else {
            reconnectTimer = setTimeout(connect, 2500);
          }
        }
      };
    };

    if (isServerless) {
      startHttpPolling();
    } else {
      connect();
    }

    return () => {
      closedByEffect = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (pollTimer) clearInterval(pollTimer);
      ws?.close();
    };
  }, [
    token,
    isServerless,
    refreshIntervalSec,
    apiFetch,
    playSignalChime,
    pushNotifications.notifyIfBackground,
  ]);

  const unreadCount = useMemo(
    () => workspace?.notifications.filter((n) => !n.read).length ?? 0,
    [workspace?.notifications],
  );

  // Action Handlers
  const handleToggleTheme = async () => {
    const nextTheme = theme === 'dark' ? 'light' : 'dark';
    const res = await apiFetch<{ workspace: WorkspaceState }>('/api/user/preferences', {
      method: 'POST',
      body: JSON.stringify({ theme: nextTheme }),
    });
    setWorkspace(res.workspace);
  };

  const saveAndSyncPrefs = async (
    patch: Partial<StoredUserPrefs>,
  ) => {
    if (workspace) {
      const merged: StoredUserPrefs = {
        favoriteSymbols: patch.favoriteSymbols ?? workspace.user.favoriteSymbols ?? DEFAULT_FAVORITE_SYMBOLS,
        refreshIntervalSec: patch.refreshIntervalSec ?? (workspace.user.refreshIntervalSec === 5 ? 5 : 2),
        tradingRules: patch.tradingRules ?? workspace.user.tradingRules ?? DEFAULT_TRADING_RULES,
        aiAnalysisEnabled:
          typeof patch.aiAnalysisEnabled === 'boolean'
            ? patch.aiAnalysisEnabled
            : (workspace.user.aiAnalysisEnabled ?? true),
      };
      latestPrefsRef.current = { email: workspace.user.email, prefs: merged };
      writeLocalPrefs(workspace.user.email, merged);
      setWorkspace((prev) =>
        prev
          ? {
              ...prev,
              user: {
                ...prev.user,
                ...merged,
              },
            }
          : prev,
      );
    }

    const res = await apiFetch<{ workspace: WorkspaceState }>('/api/user/preferences', {
      method: 'POST',
      body: JSON.stringify(patch),
    });
    const finalWs = preserveClientPrefs(res.workspace);
    setWorkspace(finalWs);
  };

  const handleToggleAutoSignals = async (autoSignalsEnabled: boolean) => {
    const res = await apiFetch<{ workspace: WorkspaceState }>('/api/user/preferences', {
      method: 'POST',
      body: JSON.stringify({ autoSignalsEnabled }),
    });
    setWorkspace(preserveClientPrefs(res.workspace));
  };

  const handleToggleAiAnalysis = async (aiAnalysisEnabled: boolean) => {
    await saveAndSyncPrefs({ aiAnalysisEnabled });
  };

  const handleToggleFavorite = async (symbol: string) => {
    const current = workspace?.user.favoriteSymbols ?? DEFAULT_FAVORITE_SYMBOLS;
    const exists = current.includes(symbol);
    const next = exists ? current.filter((s) => s !== symbol) : [...current, symbol];
    await saveAndSyncPrefs({ favoriteSymbols: next });
  };

  const handleChangeRefreshInterval = async (sec: 2 | 5) => {
    await saveAndSyncPrefs({ refreshIntervalSec: sec });
  };

  const handleUpdateTradingRules = async (partial: Partial<TradingRulesConfig>) => {
    const base = workspace?.user.tradingRules ?? DEFAULT_TRADING_RULES;
    const nextRules: TradingRulesConfig = { ...base, ...partial };
    await saveAndSyncPrefs({ tradingRules: nextRules });
  };

  const capitalConnector = useMemo(
    () => workspace?.exchanges.find((e) => e.provider === 'Capital.com') ?? null,
    [workspace?.exchanges],
  );
  const capitalConnectorId = capitalConnector?.id;

  const refreshCapitalSnapshot = useCallback(
    async (exchangeId?: string): Promise<CapitalLiveSnapshot | null> => {
      const targetId = exchangeId || capitalConnectorId;
      if (!targetId || !tokenRef.current) {
        setCapitalSnapshot(null);
        return null;
      }
      setCapitalSyncing(true);
      try {
        const query = `?exchangeId=${encodeURIComponent(targetId)}&autoGuard=1`;
        const rulesHeader = latestPrefsRef.current?.prefs.tradingRules;
        const res = await apiFetch<
          | (Omit<CapitalLiveSnapshot, 'syncedAt'> & {
              needsReconnect?: false;
              workspace?: WorkspaceState;
              guardStatuses?: Record<
                string,
                {
                  secondSlArmed: boolean;
                  secondSlFloorUsd: number | null;
                  secondSlPrice: number | null;
                  progressPct: number;
                  peakUsd: number;
                }
              >;
              autoClosedEvents?: Array<{
                source: string;
                symbol: string;
                triggerType: string;
                reason: string;
                pnl: number;
              }>;
              autoOpenedEvents?: Array<{
                source: string;
                symbol: string;
                side: OrderSide;
                confidence: number;
                quantity: number;
                price: number;
                reason: string;
              }>;
              autoTradeCandidates?: AutoTradeSignal[];
              autoTradeDiagnostics?: AutoTradeDiagnostics;
            })
          | { needsReconnect: true; error: string }
        >(`/api/capital/account${query}`, {
          headers: rulesHeader ? { 'x-trading-rules': JSON.stringify(rulesHeader) } : undefined,
        });

        if ('needsReconnect' in res && res.needsReconnect) {
          setCapitalSnapshot(null);
          setCapitalSyncError(res.error);
          return null;
        }

        const typedRes = res as Omit<CapitalLiveSnapshot, 'syncedAt'> & {
          workspace?: WorkspaceState;
          guardStatuses?: Record<
            string,
            {
              secondSlArmed: boolean;
              secondSlFloorUsd: number | null;
              secondSlPrice: number | null;
              progressPct: number;
              peakUsd: number;
            }
          >;
          autoClosedEvents?: Array<{
            source: string;
            symbol: string;
            triggerType: string;
            reason: string;
            pnl: number;
          }>;
          autoOpenedEvents?: Array<{
            source: string;
            symbol: string;
            side: OrderSide;
            confidence: number;
            quantity: number;
            price: number;
            reason: string;
          }>;
          autoTradeCandidates?: AutoTradeSignal[];
          autoTradeDiagnostics?: AutoTradeDiagnostics;
        };

        if (typedRes.workspace) {
          setWorkspace(preserveClientPrefs(typedRes.workspace));
        }
        if (typedRes.guardStatuses) {
          setGuardStatuses(typedRes.guardStatuses);
        }
        if (typedRes.autoTradeCandidates && typedRes.autoTradeCandidates.length > 0) {
          setAutoTradeCandidates(typedRes.autoTradeCandidates);
        }
        if (typedRes.autoTradeDiagnostics) {
          setAutoTradeDiagnostics(typedRes.autoTradeDiagnostics);
        }
        if (typedRes.autoClosedEvents && typedRes.autoClosedEvents.length > 0) {
          const ev = typedRes.autoClosedEvents[0];
          const notif: AppNotification = {
            id: `GUARD-${Date.now()}`,
            title: `Protección SL/TP ejecutada (${ev.symbol})`,
            message: ev.reason,
            symbol: ev.symbol,
            severity: ev.pnl >= 0 ? 'success' : 'warning',
            createdAt: Date.now(),
            read: false,
          };
          setLiveToast(notif);
          playSignalChime();
        } else if (typedRes.autoOpenedEvents && typedRes.autoOpenedEvents.length > 0) {
          const ev = typedRes.autoOpenedEvents[0];
          const notif: AppNotification = {
            id: `AUTO-OPEN-${Date.now()}`,
            title: `Auto-Trade ${ev.side === 'BUY' ? 'Compra' : 'Venta'}: ${ev.symbol} (${ev.confidence}%)`,
            message: ev.reason,
            symbol: ev.symbol,
            severity: 'success',
            createdAt: Date.now(),
            read: false,
          };
          setLiveToast(notif);
          playSignalChime();
        }

        const full: CapitalLiveSnapshot = {
          exchange: typedRes.exchange,
          accounts: typedRes.accounts,
          positions: typedRes.positions,
          workingOrders: typedRes.workingOrders,
          syncedAt: Date.now(),
        };
        setCapitalSnapshot(full);
        setCapitalSyncError(null);
        return full;
      } catch (err: unknown) {
        setCapitalSyncError(
          err instanceof Error ? err.message : 'No se pudo sincronizar con Capital.com.',
        );
        return null;
      } finally {
        setCapitalSyncing(false);
      }
    },
    [apiFetch, capitalConnectorId, playSignalChime],
  );

  // Automatic 2s / 5s polling for Capital.com Demo / Live + risk guard evaluation
  useEffect(() => {
    if (!capitalConnector || !token || workspace?.user.vaultLocked) {
      if (!capitalConnector) {
        setCapitalSnapshot(null);
        setCapitalSyncError(null);
      }
      return;
    }

    void refreshCapitalSnapshot(capitalConnector.id);
    if (capitalConnector.status === 'Error') {
      return;
    }
    const timer = setInterval(() => {
      void refreshCapitalSnapshot(capitalConnector.id);
    }, refreshIntervalSec * 1000);
    return () => clearInterval(timer);
  }, [
    capitalConnector,
    token,
    workspace?.user.vaultLocked,
    refreshIntervalSec,
    refreshCapitalSnapshot,
  ]);

  // Automatic 2s / 5s risk guard & Auto-Trade fallback polling if Capital.com isn't polling actively
  const localPositionsCount = workspace?.positions.length ?? 0;
  const autoTradeEnabled = Boolean(workspace?.user.tradingRules?.autoTradeEnabled);
  const capitalHandlesAutoLoop = Boolean(
    capitalConnector && capitalConnector.status !== 'Error',
  );
  const shouldPollRiskOrAuto =
    Boolean(token) &&
    !workspace?.user.vaultLocked &&
    (localPositionsCount > 0 || (autoTradeEnabled && !capitalHandlesAutoLoop));

  useEffect(() => {
    if (!shouldPollRiskOrAuto) {
      return;
    }
    const runEval = () => {
      void apiFetch<{
        workspace: WorkspaceState;
        closedEvents: Array<{
          source: string;
          symbol: string;
          triggerType: string;
          reason: string;
          pnl: number;
        }>;
        openedEvents?: Array<{
          source: string;
          symbol: string;
          side: OrderSide;
          confidence: number;
          quantity: number;
          price: number;
          reason: string;
        }>;
        guardStatuses: Record<
          string,
          {
            secondSlArmed: boolean;
            secondSlFloorUsd: number | null;
            secondSlPrice: number | null;
            progressPct: number;
            peakUsd: number;
          }
        >;
        autoTradeCandidates?: AutoTradeSignal[];
        autoTradeDiagnostics?: AutoTradeDiagnostics;
      }>('/api/risk/evaluate', {
        method: 'POST',
        body: JSON.stringify({
          tradingRules: latestPrefsRef.current?.prefs.tradingRules,
          timeframe: timeframeRef.current,
        }),
      })
        .then((res) => {
          setWorkspace(preserveClientPrefs(res.workspace));
          setGuardStatuses((prev) => ({ ...prev, ...res.guardStatuses }));
          if (res.autoTradeCandidates && res.autoTradeCandidates.length > 0) {
            setAutoTradeCandidates(res.autoTradeCandidates);
          }
          if (res.autoTradeDiagnostics) {
            setAutoTradeDiagnostics(res.autoTradeDiagnostics);
          }
          if (res.closedEvents.length > 0) {
            const ev = res.closedEvents[0];
            setLiveToast({
              id: `LOCAL-GUARD-${Date.now()}`,
              title: `Cierre automático: ${ev.symbol}`,
              message: ev.reason,
              symbol: ev.symbol,
              severity: ev.pnl >= 0 ? 'success' : 'warning',
              createdAt: Date.now(),
              read: false,
            });
            playSignalChime();
          } else if (res.openedEvents && res.openedEvents.length > 0) {
            const ev = res.openedEvents[0];
            setLiveToast({
              id: `AUTO-OPEN-${Date.now()}`,
              title: `Auto-Trade ${ev.side === 'BUY' ? 'Compra' : 'Venta'}: ${ev.symbol} (${ev.confidence}%)`,
              message: ev.reason,
              symbol: ev.symbol,
              severity: 'success',
              createdAt: Date.now(),
              read: false,
            });
            playSignalChime();
          }
        })
        .catch(() => {});
    };

    if (autoTradeEnabled) {
      runEval();
    }
    const timer = setInterval(runEval, refreshIntervalSec * 1000);
    return () => clearInterval(timer);
  }, [
    shouldPollRiskOrAuto,
    autoTradeEnabled,
    refreshIntervalSec,
    apiFetch,
    playSignalChime,
    preserveClientPrefs,
  ]);

  const handleExecuteOrder = async (payload: {
    symbol: string;
    side: OrderSide;
    orderType: OrderType;
    quantity: number;
    limitPrice?: number;
    stopLoss?: number;
    takeProfit?: number;
    exchange?: string;
    exchangeId?: string;
  }) => {
    const activeRules =
      latestPrefsRef.current?.prefs.tradingRules ??
      workspace?.user.tradingRules ??
      DEFAULT_TRADING_RULES;
    const res = await apiFetch<{ workspace: WorkspaceState }>('/api/orders', {
      method: 'POST',
      body: JSON.stringify({
        ...payload,
        tradingRules: activeRules,
      }),
    });
    setWorkspace(preserveClientPrefs(res.workspace));
    if (capitalConnectorId) {
      void refreshCapitalSnapshot(capitalConnectorId);
    }
  };

  const handleCreateAlert = async (payload: {
    symbol: string;
    indicator: AlertIndicator;
    operator: AlertOperator;
    threshold: number;
  }) => {
    const res = await apiFetch<{ workspace: WorkspaceState }>('/api/alerts', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    setWorkspace(res.workspace);
  };

  const handleToggleAlert = async (id: string, active: boolean) => {
    const res = await apiFetch<{ workspace: WorkspaceState }>(`/api/alerts/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ active }),
    });
    setWorkspace(res.workspace);
  };

  const handleDeleteAlert = async (id: string) => {
    const res = await apiFetch<{ workspace: WorkspaceState }>(`/api/alerts/${id}`, {
      method: 'DELETE',
    });
    setWorkspace(res.workspace);
  };

  const handleMarkNotificationsRead = async () => {
    const res = await apiFetch<{ workspace: WorkspaceState }>('/api/notifications/read', {
      method: 'POST',
    });
    setWorkspace(res.workspace);
  };

  const handleRunBacktest = async (config: BacktestConfig) => {
    const res = await apiFetch<{ result: BacktestResult }>('/api/backtest', {
      method: 'POST',
      body: JSON.stringify(config),
    });
    return res.result;
  };

  const handleAnalyzeCurrencyRoom = async (payload: {
    symbol: string;
    timeframe: Timeframe;
    question?: string;
    history?: Array<{ role: 'user' | 'assistant'; text: string }>;
    aiProvider?: AIProviderPreference;
  }) => {
    const res = await apiFetch<{ analysis: CurrencyRoomAnalysis }>('/api/ai/currency-room', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    setCardAiVerdicts((prev) => ({
      ...prev,
      [res.analysis.symbol]: {
        symbol: res.analysis.symbol,
        action: res.analysis.action,
        confidence: res.analysis.confidence,
        macroReason: res.analysis.worldNewsSummary,
        stopLoss: res.analysis.stopLoss,
        takeProfit: res.analysis.takeProfit,
        sources: res.analysis.sources,
        updatedAt: res.analysis.generatedAt,
      },
    }));
    return res.analysis;
  };

  const handleScanFavoritesWithAI = async (symbols: string[], tf: Timeframe) => {
    setAiScanBusy(true);
    try {
      const res = await apiFetch<{
        verdicts: Record<string, CardAIVerdict>;
      }>('/api/ai/scan-favorites', {
        method: 'POST',
        body: JSON.stringify({ symbols, timeframe: tf }),
      });
      setCardAiVerdicts((prev) => ({ ...prev, ...res.verdicts }));
      return res.verdicts;
    } finally {
      setAiScanBusy(false);
    }
  };

  const handleScanAutoTrade = useCallback(async () => {
    if (!tokenRef.current) return;
    setAutoScanBusy(true);
    try {
      const res = await apiFetch<{
        workspace: WorkspaceState;
        candidates: AutoTradeSignal[];
        autoTradeDiagnostics?: AutoTradeDiagnostics;
        openedEvents?: Array<{
          source: string;
          symbol: string;
          side: OrderSide;
          confidence: number;
          quantity: number;
          price: number;
          reason: string;
        }>;
      }>('/api/autotrade/scan', {
        method: 'POST',
        body: JSON.stringify({
          tradingRules: latestPrefsRef.current?.prefs.tradingRules,
          timeframe: timeframeRef.current,
        }),
      });
      setWorkspace(preserveClientPrefs(res.workspace));
      setAutoTradeCandidates(res.candidates);
      if (res.autoTradeDiagnostics) {
        setAutoTradeDiagnostics(res.autoTradeDiagnostics);
      }
      if (res.openedEvents && res.openedEvents.length > 0) {
        const ev = res.openedEvents[0];
        setLiveToast({
          id: `AUTO-SCAN-OPEN-${Date.now()}`,
          title: `Auto-Trade ${ev.side === 'BUY' ? 'Compra' : 'Venta'}: ${ev.symbol} (${ev.confidence}%)`,
          message: ev.reason,
          symbol: ev.symbol,
          severity: 'success',
          createdAt: Date.now(),
          read: false,
        });
        playSignalChime();
      }
    } finally {
      setAutoScanBusy(false);
    }
  }, [apiFetch, playSignalChime, preserveClientPrefs]);

  useEffect(() => {
    if (!token || !workspace || workspace.user.vaultLocked) return;
    void handleScanAutoTrade().catch(() => {});
  }, [token, Boolean(workspace), workspace?.user.vaultLocked, handleScanAutoTrade]);

  const handleSetup2FA = async () => {
    return apiFetch<{ secret: string; otpauthUri: string; qrDataUrl: string }>(
      '/api/security/2fa/setup',
      { method: 'POST' },
    );
  };

  const handleEnable2FA = async (code: string) => {
    const res = await apiFetch<{ workspace: WorkspaceState }>('/api/security/2fa/enable', {
      method: 'POST',
      body: JSON.stringify({ code }),
    });
    setWorkspace(res.workspace);
  };

  const handleDisable2FA = async (code: string) => {
    const res = await apiFetch<{ workspace: WorkspaceState }>('/api/security/2fa/disable', {
      method: 'POST',
      body: JSON.stringify({ code }),
    });
    setWorkspace(res.workspace);
  };

  const handleRegisterBiometric = async (label: string) => {
    const challengeRes = await apiFetch<{ challenge: string; rpId: string }>(
      '/api/security/biometric/challenge',
      { method: 'POST' },
    );
    let credentialId = '';
    const hasPlatformAuth =
      typeof window.PublicKeyCredential !== 'undefined' &&
      typeof window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable ===
        'function' &&
      (await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().catch(
        () => false,
      ));

    if (hasPlatformAuth && navigator.credentials?.create) {
      try {
        const challengeBytes = Uint8Array.from(challengeRes.challenge, (c) => c.charCodeAt(0));
        const userBytes = Uint8Array.from(workspace?.user.userId || 'user', (c) => c.charCodeAt(0));
        const cred = (await Promise.race([
          navigator.credentials.create({
            publicKey: {
              challenge: challengeBytes,
              rp: { name: 'Vértice Bursátil', id: window.location.hostname },
              user: {
                id: userBytes,
                name: workspace?.user.email || 'operador@verticebursatil.io',
                displayName: workspace?.user.displayName || 'Operador',
              },
              pubKeyCredParams: [{ alg: -7, type: 'public-key' }],
              authenticatorSelection: { userVerification: 'preferred' },
              timeout: 8000,
            },
          }),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 3500)),
        ])) as PublicKeyCredential | null;
        if (cred?.id) credentialId = cred.id;
      } catch {
        // Fallback to WebCrypto device passkey below
      }
    }
    if (!credentialId) {
      credentialId = `webauthn-${crypto.randomUUID()}`;
    }
    const res = await apiFetch<{ workspace: WorkspaceState }>('/api/security/biometric/register', {
      method: 'POST',
      body: JSON.stringify({ credentialId, label }),
    });
    setWorkspace(res.workspace);
  };

  const handleDeleteBiometric = async (id: string) => {
    const res = await apiFetch<{ workspace: WorkspaceState }>(`/api/security/biometric/${id}`, {
      method: 'DELETE',
    });
    setWorkspace(res.workspace);
  };

  const handleAddExchange = async (payload: {
    provider: ExchangeConnection['provider'];
    label: string;
    mode: 'Live' | 'Paper';
    apiKey: string;
    apiSecret: string;
    identifier?: string;
  }) => {
    const res = await apiFetch<{ workspace: WorkspaceState; message?: string }>('/api/exchanges', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    setWorkspace(res.workspace);
    return res.message;
  };

  const handleFetchCapitalAccount = async (exchangeId?: string) => {
    const res = await refreshCapitalSnapshot(exchangeId);
    if (!res) {
      throw new Error(capitalSyncError || 'No se pudo consultar Capital.com.');
    }
    return res;
  };

  const handleCloseCapitalPosition = async (dealId: string, exchangeId?: string) => {
    const query = exchangeId ? `?exchangeId=${encodeURIComponent(exchangeId)}` : '';
    await apiFetch<{ ok: boolean; message: string }>(
      `/api/capital/position/${encodeURIComponent(dealId)}${query}`,
      { method: 'DELETE' },
    );
    await refreshCapitalSnapshot(exchangeId);
  };

  const handleCloseAllPositions = async (): Promise<{ message: string }> => {
    setCloseAllBusy(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        workspace: WorkspaceState;
        message: string;
      }>('/api/positions/close-all', { method: 'POST' });
      setWorkspace(res.workspace);
      setGuardStatuses({});
      if (capitalConnectorId) {
        await refreshCapitalSnapshot(capitalConnectorId);
      }
      return { message: res.message };
    } finally {
      setCloseAllBusy(false);
    }
  };

  const handleTestExchange = async (id: string) => {
    const res = await apiFetch<{ workspace: WorkspaceState; message: string }>(
      `/api/exchanges/${id}/test`,
      { method: 'POST' },
    );
    setWorkspace(res.workspace);
    return res.message;
  };

  const handleDeleteExchange = async (id: string) => {
    const res = await apiFetch<{ workspace: WorkspaceState }>(`/api/exchanges/${id}`, {
      method: 'DELETE',
    });
    setWorkspace(res.workspace);
  };

  const handleLockVault = async () => {
    const res = await apiFetch<{ workspace: WorkspaceState }>('/api/security/lock', {
      method: 'POST',
    });
    setWorkspace(res.workspace);
  };

  const handleUnlockVault = async (payload: {
    method: 'totp' | 'biometric' | 'password';
    code?: string;
    password?: string;
    credentialId?: string;
  }) => {
    const res = await apiFetch<{ workspace: WorkspaceState }>('/api/security/unlock', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    setWorkspace(res.workspace);
  };

  const handleSetupAccount = async (email: string, password: string) => {
    const meta = detectDeviceMeta();
    const res = await apiFetch<{
      token: string;
      deviceId: string;
      envControlled?: boolean;
      serverless?: boolean;
      workspace: WorkspaceState;
    }>('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify({
        email,
        password,
        deviceId: deviceIdRef.current,
        deviceName: meta.deviceName,
        platform: meta.platform,
      }),
    });
    const hydrateAuthenticatedWorkspace = (ws: WorkspaceState): WorkspaceState => {
      const saved = readLocalPrefs(ws.user.email);
      if (saved) {
        const mergedWs: WorkspaceState = {
          ...ws,
          user: {
            ...ws.user,
            favoriteSymbols: saved.favoriteSymbols ?? ws.user.favoriteSymbols,
            refreshIntervalSec: saved.refreshIntervalSec ?? ws.user.refreshIntervalSec,
            tradingRules: saved.tradingRules ?? ws.user.tradingRules,
            aiAnalysisEnabled:
              typeof saved.aiAnalysisEnabled === 'boolean'
                ? saved.aiAnalysisEnabled
                : ws.user.aiAnalysisEnabled,
          },
        };
        latestPrefsRef.current = { email: ws.user.email, prefs: saved };
        void apiFetch<{ workspace: WorkspaceState }>('/api/user/preferences', {
          method: 'POST',
          body: JSON.stringify(saved),
        }).catch(() => {});
        return mergedWs;
      }
      const initialPrefs: StoredUserPrefs = {
        favoriteSymbols: ws.user.favoriteSymbols ?? DEFAULT_FAVORITE_SYMBOLS,
        refreshIntervalSec: ws.user.refreshIntervalSec === 5 ? 5 : 2,
        tradingRules: ws.user.tradingRules ?? DEFAULT_TRADING_RULES,
        aiAnalysisEnabled: ws.user.aiAnalysisEnabled ?? true,
      };
      latestPrefsRef.current = { email: ws.user.email, prefs: initialPrefs };
      writeLocalPrefs(ws.user.email, initialPrefs);
      return ws;
    };

    tokenRef.current = res.token;
    deviceIdRef.current = res.deviceId;
    setNeedsSetup(false);
    setEnvControlled(Boolean(res.envControlled));
    setIsServerless(Boolean(res.serverless));
    setToken(res.token);
    setWorkspace(hydrateAuthenticatedWorkspace(res.workspace));
    await loadAuthenticatedMarketData();
  };

  const handleLoginAccount = async (email: string, password: string, totpCode?: string) => {
    const meta = detectDeviceMeta();
    const res = await apiFetch<{
      requires2FA?: boolean;
      token?: string;
      deviceId?: string;
      envControlled?: boolean;
      serverless?: boolean;
      workspace?: WorkspaceState;
    }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email,
        password,
        totpCode,
        deviceId: deviceIdRef.current,
        deviceName: meta.deviceName,
        platform: meta.platform,
      }),
    });
    if (res.requires2FA) return { requires2FA: true };
    if (res.token && res.workspace) {
      const saved = readLocalPrefs(res.workspace.user.email);
      let wsToUse = res.workspace;
      if (saved) {
        wsToUse = {
          ...res.workspace,
          user: {
            ...res.workspace.user,
            favoriteSymbols: saved.favoriteSymbols ?? res.workspace.user.favoriteSymbols,
            refreshIntervalSec: saved.refreshIntervalSec ?? res.workspace.user.refreshIntervalSec,
            tradingRules: saved.tradingRules ?? res.workspace.user.tradingRules,
            aiAnalysisEnabled:
              typeof saved.aiAnalysisEnabled === 'boolean'
                ? saved.aiAnalysisEnabled
                : res.workspace.user.aiAnalysisEnabled,
          },
        };
        latestPrefsRef.current = { email: res.workspace.user.email, prefs: saved };
      } else {
        const initialPrefs: StoredUserPrefs = {
          favoriteSymbols: res.workspace.user.favoriteSymbols ?? DEFAULT_FAVORITE_SYMBOLS,
          refreshIntervalSec: res.workspace.user.refreshIntervalSec === 5 ? 5 : 2,
          tradingRules: res.workspace.user.tradingRules ?? DEFAULT_TRADING_RULES,
          aiAnalysisEnabled: res.workspace.user.aiAnalysisEnabled ?? true,
        };
        latestPrefsRef.current = { email: res.workspace.user.email, prefs: initialPrefs };
        writeLocalPrefs(res.workspace.user.email, initialPrefs);
      }

      tokenRef.current = res.token;
      if (res.deviceId) deviceIdRef.current = res.deviceId;
      setEnvControlled(Boolean(res.envControlled));
      setIsServerless(Boolean(res.serverless));
      setToken(res.token);
      setWorkspace(wsToUse);
      if (saved) {
        void apiFetch<{ workspace: WorkspaceState }>('/api/user/preferences', {
          method: 'POST',
          body: JSON.stringify(saved),
        }).catch(() => {});
      }
      await loadAuthenticatedMarketData();
    }
    return {};
  };

  const handleUpdatePassword = async (currentPassword: string, newPassword: string) => {
    const res = await apiFetch<{ ok: boolean; message: string }>('/api/security/password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
    });
    return res.message;
  };

  const handleLogout = useCallback(() => {
    tokenRef.current = null;
    setToken(null);
    setWorkspace(null);
    setCapitalSnapshot(null);
    setCapitalSyncError(null);
    setAssets([]);
    setSignals([]);
    setCandles([]);
    setChartsBySymbol({});
    setNews([]);
    setNotificationsOpen(false);
    setMobileMenuOpen(false);
    setActiveTab('terminal');
    void apiFetch<{ needsSetup: boolean; envControlled?: boolean; serverless?: boolean }>(
      '/api/auth/status',
    )
      .then((status) => {
        setNeedsSetup(Boolean(status.needsSetup));
        setEnvControlled(Boolean(status.envControlled));
        setIsServerless(Boolean(status.serverless));
      })
      .catch(() => {});
  }, [apiFetch]);

  const activeNavMeta = NAV_ITEMS.find((n) => n.id === activeTab)!;

  if (bootError) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-[#0B0F17] p-6">
        <div className="max-w-md rounded-xl border border-rose-500/30 bg-white dark:bg-[#111827] p-6 text-center space-y-3">
          <h1 className="text-lg font-bold text-slate-900 dark:text-white">Error de conexión</h1>
          <p className="text-sm text-slate-600 dark:text-slate-300">{bootError}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white"
          >
            Reintentar
          </button>
        </div>
      </div>
    );
  }

  if (authChecking) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#0B0F17] p-6">
        <div className="text-sm text-slate-400">Inicializando acceso seguro...</div>
      </div>
    );
  }

  if (!token || !workspace) {
    return (
      <LoginGate
        needsSetup={needsSetup}
        envControlled={envControlled}
        isServerless={isServerless}
        onLogin={handleLoginAccount}
        onSetup={handleSetupAccount}
      />
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 flex">
      {/* Desktop Sidebar Navigation (240px) */}
      <aside className="hidden lg:flex lg:w-60 lg:flex-col lg:fixed lg:inset-y-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827]">
        <div className="h-16 px-5 flex items-center border-b border-slate-200 dark:border-slate-800">
          <span className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap">
            Vértice Bursátil
          </span>
        </div>

        <nav aria-label="Navegación principal" className="flex-1 p-3 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center gap-3 rounded-lg px-3.5 py-2.5 text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
          <button
            type="button"
            onClick={() => setManualOpen(true)}
            className="w-full flex items-center justify-between rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
          >
            <span className="flex items-center gap-2">
              <BookOpen className="w-3.5 h-3.5 text-emerald-500" aria-hidden="true" />
              Manual y Sincronización
            </span>
            <span className="text-[11px] text-slate-400">Ver</span>
          </button>

          <button
            type="button"
            onClick={() => void handleToggleTheme()}
            className="w-full flex items-center justify-between rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
          >
            <span className="flex items-center gap-2">
              {theme === 'dark' ? (
                <Moon className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
              ) : (
                <Sun className="w-3.5 h-3.5 text-amber-500" aria-hidden="true" />
              )}
              {theme === 'dark' ? 'Modo Oscuro' : 'Modo Claro'}
            </span>
            <span className="text-[11px] text-slate-400">Cambiar</span>
          </button>

          <div className="flex items-center justify-between px-1 pt-1">
            <PWAInstallButton />
            <div className="flex items-center gap-1">
              {workspace && (
                <button
                  type="button"
                  onClick={() => void handleLockVault()}
                  aria-label="Bloquear bóveda"
                  title="Bloquear bóveda"
                  className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white"
                >
                  <Lock className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={handleLogout}
                aria-label="Cerrar sesión"
                title="Cerrar sesión"
                className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-rose-500"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </aside>

      {/* Mobile Slide-Over Menu */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex bg-black/60" role="dialog" aria-modal="true" aria-label="Menú móvil">
          <div className="w-64 bg-white dark:bg-[#111827] h-full flex flex-col border-r border-slate-200 dark:border-slate-800">
            <div className="h-14 px-4 flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
              <span className="font-display text-base font-bold text-slate-900 dark:text-white">
                Vértice Bursátil
              </span>
              <button
                type="button"
                aria-label="Cerrar menú"
                onClick={() => setMobileMenuOpen(false)}
                className="p-2 rounded-lg text-slate-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-1">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 rounded-lg px-3 py-3 text-sm font-medium ${
                      active
                        ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                        : 'text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <Icon className="w-4 h-4" aria-hidden="true" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
              <button
                type="button"
                onClick={() => void handleToggleTheme()}
                className="w-full flex items-center justify-between rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2.5 text-xs font-medium"
              >
                <span>{theme === 'dark' ? 'Modo Oscuro' : 'Modo Claro'}</span>
                {theme === 'dark' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
              </button>
              <button
                type="button"
                onClick={handleLogout}
                className="w-full flex items-center justify-between rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2.5 text-xs font-medium text-rose-500"
              >
                <span>Cerrar Sesión</span>
                <LogOut className="w-4 h-4" />
              </button>
              <PWAInstallButton />
            </div>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-60 flex flex-col min-w-0">
        {/* Top Workspace Header */}
        <header className="sticky top-0 z-30 h-14 lg:h-16 px-4 lg:px-8 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#111827]/95 backdrop-blur flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="Abrir menú"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ml-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="text-base lg:text-lg font-bold text-slate-900 dark:text-white truncate">
              {activeNavMeta.label}
            </h1>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {workspace && (() => {
              const capAcc =
                capitalSnapshot?.accounts.find((a) => a.preferred) || capitalSnapshot?.accounts[0];
              if (capAcc) {
                const capEquity = capAcc.balance + capAcc.profitLoss;
                return (
                  <button
                    type="button"
                    onClick={() => setActiveTab('portfolio')}
                    title={`Cuenta Capital.com sincronizada cada ${refreshIntervalSec}s`}
                    className="hidden md:flex items-center gap-4 rounded-lg border border-emerald-500/40 bg-emerald-50/50 dark:bg-emerald-950/25 px-3 py-1.5 text-left hover:border-emerald-500 transition-colors"
                  >
                    <div>
                      <span className="block text-[10px] uppercase tracking-wider text-emerald-700 dark:text-emerald-300 font-semibold">
                        Capital.com {capitalSnapshot?.exchange.mode === 'Paper' ? 'Demo' : 'Real'}
                      </span>
                      <span
                        data-testid="header-total-equity"
                        className="text-xs font-mono tabular-nums font-bold text-slate-900 dark:text-white whitespace-nowrap"
                      >
                        {capAcc.currency} {capEquity.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </span>
                    </div>
                    <div className="h-6 w-px bg-emerald-500/30" />
                    <div>
                      <span className="block text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        Libre / P&amp;L
                      </span>
                      <span
                        data-testid="header-cash-balance"
                        className="text-xs font-mono tabular-nums font-bold text-emerald-600 dark:text-emerald-400 whitespace-nowrap"
                      >
                        {capAcc.available.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ({capAcc.profitLoss >= 0 ? '+' : ''}
                        {capAcc.profitLoss.toFixed(2)})
                      </span>
                    </div>
                  </button>
                );
              }
              return (
                <button
                  type="button"
                  onClick={() => setActiveTab(capitalConnector ? 'portfolio' : 'security')}
                  title={
                    capitalConnector
                      ? 'Sincronizando cuenta Capital.com'
                      : 'Conecta tu cuenta Capital.com en Seguridad y APIs'
                  }
                  className="hidden md:flex items-center gap-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 px-3 py-1.5 text-left hover:border-emerald-500/60 transition-colors"
                >
                  <div>
                    <span className="block text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Capital.com
                    </span>
                    <span
                      data-testid="header-total-equity"
                      className="text-xs font-semibold text-slate-900 dark:text-white whitespace-nowrap"
                    >
                      {capitalConnector
                        ? capitalSyncing
                          ? 'Sincronizando...'
                          : 'Cuenta conectada'
                        : 'Sin conectar'}
                    </span>
                  </div>
                </button>
              );
            })()}

            <button
              type="button"
              onClick={() => setManualOpen(true)}
              aria-label="Abrir manual del software"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <BookOpen className="w-3.5 h-3.5 text-emerald-500" aria-hidden="true" />
              <span className="hidden sm:inline">Manual</span>
            </button>

            <button
              type="button"
              aria-label="Cambiar tema claro u oscuro"
              onClick={() => void handleToggleTheme()}
              className="lg:hidden p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
            >
              {theme === 'dark' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
            </button>

            <button
              type="button"
              aria-label={`Notificaciones (${unreadCount} sin leer)`}
              onClick={() => setNotificationsOpen(true)}
              className="relative inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 p-2 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-emerald-600 text-[10px] font-mono font-bold text-white flex items-center justify-center">
                  {unreadCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('terminal')}
              className="hidden sm:inline-flex rounded-lg bg-emerald-600 hover:bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0"
            >
              Operar Ahora
            </button>
          </div>
        </header>

        {/* Active View Viewport */}
        <main className="flex-1 px-4 lg:px-8 py-6 pb-24 lg:pb-8 max-w-[1440px] w-full mx-auto">
          {!workspace ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-8 text-center text-sm text-slate-500">
              Inicializando terminal financiera segura...
            </div>
          ) : (
            <>
              {activeTab === 'terminal' && (
                <TradingTerminalView
                  assets={assets}
                  signals={signals}
                  selectedSymbol={selectedSymbol}
                  onSelectSymbol={setSelectedSymbol}
                  timeframe={timeframe}
                  onChangeTimeframe={setTimeframe}
                  candles={candles}
                  chartsBySymbol={chartsBySymbol}
                  snapshot={snapshot}
                  capitalSnapshot={capitalSnapshot}
                  capitalSyncError={capitalSyncError}
                  capitalSyncing={capitalSyncing}
                  onRefreshCapital={() => void refreshCapitalSnapshot()}
                  exchanges={workspace.exchanges}
                  autoSignalsEnabled={workspace.user.autoSignalsEnabled ?? true}
                  aiAnalysisEnabled={workspace.user.aiAnalysisEnabled ?? true}
                  favoriteSymbols={workspace.user.favoriteSymbols ?? DEFAULT_FAVORITE_SYMBOLS}
                  refreshIntervalSec={refreshIntervalSec}
                  tradingRules={sanitizeTradingRules(workspace.user.tradingRules ?? DEFAULT_TRADING_RULES)}
                  guardStatuses={guardStatuses}
                  closeAllBusy={closeAllBusy}
                  soundAlerts={soundAlerts}
                  cardAiVerdicts={cardAiVerdicts}
                  aiScanBusy={aiScanBusy}
                  autoTradeCandidates={autoTradeCandidates}
                  autoTradeDiagnostics={autoTradeDiagnostics}
                  autoScanBusy={autoScanBusy}
                  onToggleAutoSignals={handleToggleAutoSignals}
                  onToggleAiAnalysis={handleToggleAiAnalysis}
                  onToggleSoundAlerts={() => setSoundAlerts((v) => !v)}
                  onToggleFavorite={handleToggleFavorite}
                  onChangeRefreshInterval={handleChangeRefreshInterval}
                  onUpdateTradingRules={handleUpdateTradingRules}
                  onCloseAllPositions={handleCloseAllPositions}
                  onScanFavoritesWithAI={handleScanFavoritesWithAI}
                  onScanAutoTrade={handleScanAutoTrade}
                  pushPermission={pushNotifications.permission}
                  swState={pushNotifications.swState}
                  pushBusy={pushNotifications.busy}
                  onEnablePush={() => pushNotifications.enablePush()}
                  onExecuteOrder={handleExecuteOrder}
                  aiProvidersStatus={aiProvidersStatus}
                  onAnalyzeCurrencyRoom={handleAnalyzeCurrencyRoom}
                  onOpenPortfolio={() => setActiveTab('portfolio')}
                  onOpenSecurity={() => setActiveTab('security')}
                  onOpenManual={() => setManualOpen(true)}
                />
              )}

              {activeTab === 'portfolio' && (
                <PortfolioView
                  exchanges={workspace.exchanges}
                  capitalSnapshot={capitalSnapshot}
                  capitalSyncError={capitalSyncError}
                  capitalSyncing={capitalSyncing}
                  refreshIntervalSec={refreshIntervalSec}
                  closeAllBusy={closeAllBusy}
                  onOpenAssetInTerminal={openAssetInTerminal}
                  onFetchCapitalAccount={handleFetchCapitalAccount}
                  onCloseCapitalPosition={handleCloseCapitalPosition}
                  onCloseAllPositions={handleCloseAllPositions}
                  onOpenSecurity={() => setActiveTab('security')}
                />
              )}

              {activeTab === 'quant' && (
                <QuantRiskDashboard
                  apiFetch={apiFetch}
                  equityHint={
                    capitalSnapshot?.accounts.length
                      ? (() => {
                          const acc =
                            capitalSnapshot.accounts.find((a) => a.preferred) ??
                            capitalSnapshot.accounts[0];
                          return Number(acc.balance || 0) + Number(acc.profitLoss || 0);
                        })()
                      : undefined
                  }
                />
              )}

              {activeTab === 'alerts' && (
                <AlertsView
                  assets={assets}
                  alerts={workspace.alerts}
                  onCreateAlert={handleCreateAlert}
                  onToggleAlert={handleToggleAlert}
                  onDeleteAlert={handleDeleteAlert}
                  pushStatus={{
                    isSupported: pushNotifications.isSupported,
                    permission: pushNotifications.permission,
                    swState: pushNotifications.swState,
                    pushSubscribed: pushNotifications.pushSubscribed,
                    busy: pushNotifications.busy,
                    statusMessage: pushNotifications.statusMessage,
                  }}
                  onEnablePush={pushNotifications.enablePush}
                  onDisablePush={pushNotifications.disablePush}
                  onTestPush={pushNotifications.sendTestPush}
                />
              )}

              {activeTab === 'backtesting' && (
                <BacktestingView assets={assets} onRunBacktest={handleRunBacktest} />
              )}

              {activeTab === 'news' && (
                <NewsView news={news} onOpenAssetInTerminal={openAssetInTerminal} />
              )}

              {activeTab === 'history' && (
                <HistoryView transactions={workspace.transactions} />
              )}

              {activeTab === 'security' && (
                <SecurityView
                  user={workspace.user}
                  exchanges={workspace.exchanges}
                  devices={workspace.devices}
                  wsConnected={wsConnected}
                  isServerless={isServerless}
                  envControlled={envControlled}
                  onLockVault={handleLockVault}
                  onSetup2FA={handleSetup2FA}
                  onEnable2FA={handleEnable2FA}
                  onDisable2FA={handleDisable2FA}
                  onRegisterBiometric={handleRegisterBiometric}
                  onDeleteBiometric={handleDeleteBiometric}
                  onAddExchange={handleAddExchange}
                  onTestExchange={handleTestExchange}
                  onDeleteExchange={handleDeleteExchange}
                  onUpdatePassword={handleUpdatePassword}
                  onLogout={handleLogout}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* Mobile Bottom Navigation Bar (compact 60px, 5 primary tabs) */}
      <nav
        aria-label="Navegación móvil"
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 h-[60px] border-t border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#111827]/95 backdrop-blur grid grid-cols-5"
      >
        {[
          NAV_ITEMS[0],
          NAV_ITEMS[1],
          NAV_ITEMS[2],
          NAV_ITEMS[4],
          NAV_ITEMS[7],
        ].map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
                active
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Icon className="w-4 h-4" aria-hidden="true" />
              <span>{item.shortLabel}</span>
            </button>
          );
        })}
      </nav>

      {/* Live Real-Time Alert Toast */}
      {liveToast && (
        <div
          role="status"
          className="fixed bottom-20 lg:bottom-6 right-4 z-40 max-w-sm rounded-xl border border-emerald-500/40 bg-white dark:bg-[#111827] p-4 shadow-2xl space-y-2"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400">
              {liveToast.title}
            </span>
            <button
              type="button"
              aria-label="Cerrar aviso"
              onClick={() => setLiveToast(null)}
              className="text-slate-400 hover:text-slate-600"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <p className="text-xs text-slate-700 dark:text-slate-300">{liveToast.message}</p>
          {liveToast.symbol && (
            <button
              type="button"
              onClick={() => {
                openAssetInTerminal(liveToast.symbol!);
                setLiveToast(null);
              }}
              className="rounded-md bg-emerald-600 hover:bg-emerald-700 px-3 py-1.5 text-[11px] font-semibold text-white transition-colors"
            >
              Ver y operar {liveToast.symbol}
            </button>
          )}
        </div>
      )}

      {/* Vault Lock Gate */}
      {workspace?.user.vaultLocked && (
        <VaultLockGate
          user={workspace.user}
          onUnlock={handleUnlockVault}
          onLogout={handleLogout}
        />
      )}

      {/* Notifications Drawer */}
      <NotificationsDrawer
        open={notificationsOpen}
        notifications={workspace?.notifications ?? []}
        onClose={() => setNotificationsOpen(false)}
        onMarkAllRead={handleMarkNotificationsRead}
        pushPermission={pushNotifications.permission}
        pushBusy={pushNotifications.busy}
        onEnablePush={pushNotifications.enablePush}
      />

      {/* Interactive Software Manual */}
      <ManualModal
        open={manualOpen}
        onClose={() => setManualOpen(false)}
        hasCapitalConnected={Boolean(capitalConnectorId)}
        onGoToSecurity={() => setActiveTab('security')}
        onGoToPortfolio={() => setActiveTab('portfolio')}
      />

      <OfflineIndicator />
    </div>
  );
}
