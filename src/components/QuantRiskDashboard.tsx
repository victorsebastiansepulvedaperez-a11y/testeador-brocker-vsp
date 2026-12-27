import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  RefreshCw,
  Save,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type { QuantMetricsReport } from '../utils/quantMetrics';

export interface RiskConfigView {
  maxRiskPerTradePct: number;
  maxSpreadPct: number;
  maxVolatilityPct: number;
  maxDailyLossPct: number;
  dynamicSizingEnabled: boolean;
  defaultStopLossPct: number;
}

export interface CircuitBreakerView {
  state: 'OPEN' | 'TRIPPED';
  dateKey: string;
  dailyRealizedPnl: number;
  dailyLossPct: number;
  maxDailyLossPct: number;
  maxDailyLossUsd: number;
  remainingBufferUsd: number;
  reason?: string;
}

export interface TelemetryEntryView {
  id: string;
  timestamp: string;
  symbol: string;
  side: string;
  source: string;
  orderType: string;
  status: 'EXECUTED' | 'REJECTED' | 'BROKER_ERROR';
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
    sizingMethod: string;
    recommendedQuantity: number;
    estimatedRiskUsd: number;
    volatilityPct: number | null;
    circuitBreakerState: 'OPEN' | 'TRIPPED';
    dailyLossPct: number;
  };
}

interface QuantAnalyticsResponse {
  metrics: QuantMetricsReport;
  realTradesCount: number;
  usingSampleData: boolean;
  equityReference: number;
  riskConfig: RiskConfigView;
  circuitBreaker: CircuitBreakerView;
  telemetry: TelemetryEntryView[];
  generatedAt: number;
}

interface QuantRiskDashboardProps {
  apiFetch: <T>(url: string, options?: RequestInit) => Promise<T>;
  equityHint?: number;
}

function fmtUsd(value: number): string {
  const sign = value < 0 ? '-' : '';
  return `${sign}$${Math.abs(value).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtRatio(value: number | null): string {
  if (value === null) return '∞';
  if (!Number.isFinite(value)) return '0.00';
  return value.toFixed(2);
}

function EquityCurveSparkline({
  curve,
  monteCarloCurves,
}: {
  curve: QuantMetricsReport['equityCurve'];
  monteCarloCurves: number[][];
}) {
  if (curve.length < 2) {
    return (
      <div className="flex h-40 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-400">
        Se necesitan al menos 2 operaciones cerradas para graficar la curva de capital.
      </div>
    );
  }

  const allValues = [
    ...curve.map((p) => p.equity),
    ...monteCarloCurves.flat(),
  ];
  const minVal = Math.min(...allValues);
  const maxVal = Math.max(...allValues);
  const span = Math.max(1, maxVal - minVal);
  const width = 640;
  const height = 160;
  const padX = 12;
  const padY = 14;

  const toPoints = (values: number[]) =>
    values
      .map((val, idx) => {
        const x = padX + (idx / Math.max(1, values.length - 1)) * (width - padX * 2);
        const y = height - padY - ((val - minVal) / span) * (height - padY * 2);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');

  const mainPoints = toPoints(curve.map((p) => p.equity));

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="h-44 w-full rounded-xl border border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-950/60"
      role="img"
      aria-label="Curva de capital y simulaciones de Monte Carlo"
    >
      {monteCarloCurves.slice(0, 10).map((mc, idx) => (
        <polyline
          key={idx}
          fill="none"
          stroke="currentColor"
          strokeWidth={1}
          className="text-sky-400/25 dark:text-sky-400/20"
          points={toPoints(mc)}
        />
      ))}
      <polyline
        fill="none"
        stroke="currentColor"
        strokeWidth={2.5}
        strokeLinejoin="round"
        strokeLinecap="round"
        className="text-emerald-500"
        points={mainPoints}
      />
    </svg>
  );
}

export const QuantRiskDashboard: React.FC<QuantRiskDashboardProps> = ({
  apiFetch,
  equityHint,
}) => {
  const [data, setData] = useState<QuantAnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [forceSample, setForceSample] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);
  const [draftConfig, setDraftConfig] = useState<RiskConfigView>({
    maxRiskPerTradePct: 1.0,
    maxSpreadPct: 0.35,
    maxVolatilityPct: 4.0,
    maxDailyLossPct: 3.0,
    dynamicSizingEnabled: false,
    defaultStopLossPct: 1.0,
  });

  const loadAnalytics = useCallback(
    async (sampleOverride?: boolean) => {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams();
        if (sampleOverride ?? forceSample) params.set('sample', 'true');
        if (typeof equityHint === 'number' && equityHint > 0) {
          params.set('initialEquity', String(equityHint));
        }
        const query = params.toString() ? `?${params.toString()}` : '';
        const res = await apiFetch<QuantAnalyticsResponse>(`/api/quant/analytics${query}`);
        setData(res);
        setDraftConfig(res.riskConfig);
      } catch (err: unknown) {
        setError(
          err instanceof Error
            ? err.message
            : 'No se pudo cargar la analítica cuantitativa.',
        );
      } finally {
        setLoading(false);
      }
    },
    [apiFetch, equityHint, forceSample],
  );

  useEffect(() => {
    void loadAnalytics();
  }, [loadAnalytics]);

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSaveFeedback(null);
    setError(null);
    try {
      const res = await apiFetch<{
        riskConfig: RiskConfigView;
        circuitBreaker: CircuitBreakerView;
      }>('/api/quant/config', {
        method: 'PATCH',
        body: JSON.stringify(draftConfig),
      });
      setDraftConfig(res.riskConfig);
      setData((prev) =>
        prev
          ? {
              ...prev,
              riskConfig: res.riskConfig,
              circuitBreaker: res.circuitBreaker,
            }
          : prev,
      );
      setSaveFeedback('Parámetros del Risk Manager guardados.');
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : 'Error guardando la configuración de riesgo.',
      );
    } finally {
      setSaving(false);
    }
  };

  const metrics = data?.metrics;
  const breaker = data?.circuitBreaker;
  const breakerTripped = breaker?.state === 'TRIPPED';

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <BarChart3 className="h-5 w-5 text-emerald-500" />
            <h2 className="text-lg font-semibold tracking-tight text-slate-900 dark:text-white">
              Analítica Cuantitativa y Riesgo
            </h2>
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Métricas institucionales, simulación Monte Carlo (500 iteraciones), motor pre-trade y telemetría de ejecución en Capital.com.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              const next = !forceSample;
              setForceSample(next);
              void loadAnalytics(next);
            }}
            className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
              forceSample
                ? 'border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400'
                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            {forceSample ? 'Mostrando muestra' : 'Usar datos de prueba'}
          </button>
          <button
            type="button"
            onClick={() => void loadAnalytics()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-slate-800 disabled:opacity-60 dark:bg-emerald-600 dark:hover:bg-emerald-500"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Recalcular
          </button>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-700 dark:text-rose-300">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {data?.usingSampleData && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-800 dark:text-amber-200">
          <span>
            {data.realTradesCount < 3
              ? `Mostrando muestra cuantitativa de referencia (${data.realTradesCount} operaciones cerradas reales registradas en Capital.com). Se activará automáticamente el historial real al alcanzar 3 cierres.`
              : 'Vista previa con conjunto de datos de prueba (18 trades).'}
          </span>
        </div>
      )}

      {/* Circuit Breaker Banner */}
      {breaker && (
        <div
          className={`flex flex-col gap-3 rounded-2xl border p-4 sm:flex-row sm:items-center sm:justify-between ${
            breakerTripped
              ? 'border-rose-500/40 bg-rose-500/10'
              : 'border-emerald-500/30 bg-emerald-500/5'
          }`}
        >
          <div className="flex items-start gap-3">
            {breakerTripped ? (
              <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-rose-500" />
            ) : (
              <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-500" />
            )}
            <div>
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-slate-900 dark:text-white">
                  Circuit Breaker Diario
                </span>
                <span
                  className={`rounded-md px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${
                    breakerTripped
                      ? 'bg-rose-500/20 text-rose-600 dark:text-rose-300'
                      : 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300'
                  }`}
                >
                  {breakerTripped ? 'BLOQUEADO' : 'OPERATIVO'}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
                {breaker.reason ??
                  `Pérdida diaria realizada: ${fmtUsd(breaker.dailyRealizedPnl)} (${breaker.dailyLossPct.toFixed(2)}% / límite ${breaker.maxDailyLossPct.toFixed(2)}% = ${fmtUsd(breaker.maxDailyLossUsd)}).`}
              </p>
            </div>
          </div>
          <div className="text-left font-mono text-xs tabular-nums sm:text-right">
            <div className="text-slate-500 dark:text-slate-400">Colchón disponible hoy</div>
            <div
              className={`text-base font-semibold ${
                breakerTripped ? 'text-rose-500' : 'text-emerald-600 dark:text-emerald-400'
              }`}
            >
              {fmtUsd(breaker.remainingBufferUsd)}
            </div>
          </div>
        </div>
      )}

      {/* KPI Grid */}
      {metrics && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
          <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Sharpe Ratio
            </div>
            <div
              className={`mt-1.5 font-mono text-2xl font-semibold tabular-nums ${
                metrics.sharpeRatio >= 1
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : metrics.sharpeRatio < 0
                    ? 'text-rose-500'
                    : 'text-slate-900 dark:text-white'
              }`}
            >
              {fmtRatio(metrics.sharpeRatio)}
            </div>
            <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">Anualizado</div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Sortino Ratio
            </div>
            <div
              className={`mt-1.5 font-mono text-2xl font-semibold tabular-nums ${
                metrics.sortinoRatio >= 1.5
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : metrics.sortinoRatio < 0
                    ? 'text-rose-500'
                    : 'text-slate-900 dark:text-white'
              }`}
            >
              {fmtRatio(metrics.sortinoRatio)}
            </div>
            <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">Riesgo bajista</div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Max Drawdown
            </div>
            <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-rose-500">
              -{metrics.maxDrawdownPct.toFixed(2)}%
            </div>
            <div className="mt-1 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
              -{fmtUsd(metrics.maxDrawdownAbs)}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Expectancy
            </div>
            <div
              className={`mt-1.5 font-mono text-2xl font-semibold tabular-nums ${
                metrics.expectancy >= 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-rose-500'
              }`}
            >
              {fmtUsd(metrics.expectancy)}
            </div>
            <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
              Por trade (neto de costos)
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Win Rate
            </div>
            <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-white">
              {metrics.winRatePct.toFixed(1)}%
            </div>
            <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
              {metrics.winningTrades}G / {metrics.losingTrades}P ({metrics.totalTrades} ops)
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Profit Factor
            </div>
            <div
              className={`mt-1.5 font-mono text-2xl font-semibold tabular-nums ${
                metrics.profitFactor === null || metrics.profitFactor >= 1.5
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : metrics.profitFactor < 1
                    ? 'text-rose-500'
                    : 'text-amber-500'
              }`}
            >
              {fmtRatio(metrics.profitFactor)}
            </div>
            <div className="mt-1 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
              Neto: {fmtUsd(metrics.netProfit)}
            </div>
          </div>
        </div>
      )}

      {/* Equity Curve + Monte Carlo & Risk Config */}
      {metrics && (
        <div className="grid gap-5 xl:grid-cols-3">
          <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 xl:col-span-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Curva de Capital y Monte Carlo ({metrics.monteCarlo.iterations} iteraciones)
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Línea verde: evolución acumulada neta. Bandas azules: escenarios aleatorios de secuencia.
                </p>
              </div>
              <div className="flex items-center gap-2 font-mono text-xs tabular-nums">
                {metrics.returnPct >= 0 ? (
                  <TrendingUp className="h-4 w-4 text-emerald-500" />
                ) : (
                  <TrendingDown className="h-4 w-4 text-rose-500" />
                )}
                <span
                  className={
                    metrics.returnPct >= 0
                      ? 'font-semibold text-emerald-600 dark:text-emerald-400'
                      : 'font-semibold text-rose-500'
                  }
                >
                  {metrics.returnPct >= 0 ? '+' : ''}
                  {metrics.returnPct.toFixed(2)}%
                </span>
              </div>
            </div>

            <EquityCurveSparkline
              curve={metrics.equityCurve}
              monteCarloCurves={metrics.monteCarlo.sampleCurves}
            />

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950/60">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  DD Peor (95% conf.)
                </div>
                <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-rose-500">
                  -{metrics.monteCarlo.p95DrawdownPct.toFixed(2)}%
                </div>
                <div className="font-mono text-[11px] tabular-nums text-slate-500">
                  -{fmtUsd(metrics.monteCarlo.p95DrawdownAbs)}
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950/60">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">DD Mediano</div>
                <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-amber-600 dark:text-amber-400">
                  -{metrics.monteCarlo.medianDrawdownPct.toFixed(2)}%
                </div>
                <div className="font-mono text-[11px] tabular-nums text-slate-500">
                  -{fmtUsd(metrics.monteCarlo.medianDrawdownAbs)}
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950/60">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Peor Escenario
                </div>
                <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                  -{metrics.monteCarlo.worstDrawdownPct.toFixed(2)}%
                </div>
                <div className="font-mono text-[11px] tabular-nums text-slate-500">
                  -{fmtUsd(metrics.monteCarlo.worstDrawdownAbs)}
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950/60">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Capital Final Mediano
                </div>
                <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-white">
                  {fmtUsd(metrics.monteCarlo.medianFinalEquity)}
                </div>
                <div className="font-mono text-[11px] tabular-nums text-slate-500">
                  Costos: {fmtUsd(metrics.totalCosts)}
                </div>
              </div>
            </div>
          </div>

          {/* Risk Manager Config Form */}
          <form
            onSubmit={handleSaveConfig}
            className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="h-4 w-4 text-emerald-500" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Reglas Pre-Trade (Risk Manager)
              </h3>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <label className="space-y-1">
                <span className="text-slate-500 dark:text-slate-400">Riesgo / trade (%)</span>
                <input
                  type="number"
                  step="0.1"
                  min="0.1"
                  max="10"
                  value={draftConfig.maxRiskPerTradePct}
                  onChange={(e) =>
                    setDraftConfig((c) => ({ ...c, maxRiskPerTradePct: Number(e.target.value) }))
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono tabular-nums text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </label>

              <label className="space-y-1">
                <span className="text-slate-500 dark:text-slate-400">Límite diario (%)</span>
                <input
                  type="number"
                  step="0.25"
                  min="0.25"
                  max="25"
                  value={draftConfig.maxDailyLossPct}
                  onChange={(e) =>
                    setDraftConfig((c) => ({ ...c, maxDailyLossPct: Number(e.target.value) }))
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono tabular-nums text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </label>

              <label className="space-y-1">
                <span className="text-slate-500 dark:text-slate-400">Spread máx. (%)</span>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  max="5"
                  value={draftConfig.maxSpreadPct}
                  onChange={(e) =>
                    setDraftConfig((c) => ({ ...c, maxSpreadPct: Number(e.target.value) }))
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono tabular-nums text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </label>

              <label className="space-y-1">
                <span className="text-slate-500 dark:text-slate-400">Volatilidad ATR (%)</span>
                <input
                  type="number"
                  step="0.1"
                  min="0.1"
                  max="25"
                  value={draftConfig.maxVolatilityPct}
                  onChange={(e) =>
                    setDraftConfig((c) => ({ ...c, maxVolatilityPct: Number(e.target.value) }))
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono tabular-nums text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </label>
            </div>

            <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-slate-950/50">
              <input
                type="checkbox"
                checked={draftConfig.dynamicSizingEnabled}
                onChange={(e) =>
                  setDraftConfig((c) => ({ ...c, dynamicSizingEnabled: e.target.checked }))
                }
                className="mt-0.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
              />
              <div>
                <div className="font-medium text-slate-900 dark:text-white">
                  Dimensionamiento dinámico automático
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Ajusta el tamaño del lote según el riesgo máximo (%) y la distancia al Stop Loss o ATR.
                </div>
              </div>
            </label>

            {saveFeedback && (
              <div className="flex items-center gap-1.5 text-xs text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>{saveFeedback}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={saving}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-60"
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? 'Guardando...' : 'Guardar parámetros de riesgo'}
            </button>
          </form>
        </div>
      )}

      {/* Order Telemetry Table */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-emerald-500" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Telemetría de Órdenes (Slippage, Spread y Rechazos)
            </h3>
          </div>
          <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
            {data?.telemetry.length ?? 0} registros
          </span>
        </div>

        {!data || data.telemetry.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 px-4 py-8 text-center text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">
            Aún no hay intentos de orden auditados. Cada orden manual o automática quedará registrada aquí con slippage, spread y estado del Risk Manager.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[700px] text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] uppercase tracking-wide text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  <th className="py-2 pr-3">Hora</th>
                  <th className="py-2 pr-3">Activo</th>
                  <th className="py-2 pr-3">Lado / Origen</th>
                  <th className="py-2 pr-3">Estado</th>
                  <th className="py-2 pr-3 text-right">Solicitado</th>
                  <th className="py-2 pr-3 text-right">Ejecutado</th>
                  <th className="py-2 pr-3 text-right">Slippage</th>
                  <th className="py-2 pr-3 text-right">Spread</th>
                  <th className="py-2">Detalle</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {data.telemetry.map((entry) => (
                  <tr key={entry.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-2 pr-3 font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {new Date(entry.timestamp).toLocaleTimeString('es-ES', {
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      })}
                    </td>
                    <td className="py-2 pr-3 font-semibold text-slate-900 dark:text-white">
                      {entry.symbol}
                    </td>
                    <td className="py-2 pr-3">
                      <span
                        className={
                          entry.side === 'BUY'
                            ? 'font-medium text-emerald-600 dark:text-emerald-400'
                            : 'font-medium text-rose-500'
                        }
                      >
                        {entry.side}
                      </span>{' '}
                      <span className="text-[11px] text-slate-400">{entry.source}</span>
                    </td>
                    <td className="py-2 pr-3">
                      <span
                        className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                          entry.status === 'EXECUTED'
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : entry.status === 'REJECTED'
                              ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                              : 'bg-rose-500/15 text-rose-600 dark:text-rose-300'
                        }`}
                      >
                        {entry.status === 'EXECUTED'
                          ? 'Ejecutada'
                          : entry.status === 'REJECTED'
                            ? 'Rechazada'
                            : 'Error Broker'}
                      </span>
                    </td>
                    <td className="py-2 pr-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {entry.requestedPrice}
                    </td>
                    <td className="py-2 pr-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {entry.executedPrice ?? '—'}
                    </td>
                    <td className="py-2 pr-3 text-right font-mono tabular-nums">
                      {entry.slippageBps === null ? (
                        <span className="text-slate-400">—</span>
                      ) : (
                        <span
                          className={
                            entry.slippageBps > 0 ? 'text-rose-500' : 'text-emerald-600 dark:text-emerald-400'
                          }
                        >
                          {entry.slippageBps > 0 ? '+' : ''}
                          {entry.slippageBps.toFixed(1)} bps
                        </span>
                      )}
                    </td>
                    <td className="py-2 pr-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                      {entry.spreadPct.toFixed(3)}%
                    </td>
                    <td className="max-w-[260px] truncate py-2 text-[11px] text-slate-500 dark:text-slate-400">
                      {entry.rejectionReason ??
                        (entry.dealReference ? `Ref: ${entry.dealReference}` : `${entry.finalQuantity} uds`)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
