import React, { useEffect, useState } from 'react';
import { FlaskConical, Play } from 'lucide-react';
import type {
  Asset,
  BacktestConfig,
  BacktestResult,
  BacktestStrategy,
  Timeframe,
} from '../lib/types';
import { formatCurrency, formatDateTime, formatPct, formatPrice } from '../utils/format';

interface BacktestingViewProps {
  assets: Asset[];
  onRunBacktest: (config: BacktestConfig) => Promise<BacktestResult>;
}

const STRATEGY_LABELS: Record<BacktestStrategy, string> = {
  ema_crossover: 'Cruce EMA 20 / EMA 50',
  rsi_reversion: 'Reversión RSI (35 / 68)',
  macd_trend: 'Seguimiento Tendencia MACD',
  bollinger_breakout: 'Ruptura Bandas de Bollinger',
};

export const BacktestingView: React.FC<BacktestingViewProps> = ({ assets, onRunBacktest }) => {
  const [symbol, setSymbol] = useState(assets[0]?.symbol || 'NVDA');
  const [timeframe, setTimeframe] = useState<Timeframe>('1H');
  const [strategy, setStrategy] = useState<BacktestStrategy>('rsi_reversion');
  const [initialCapital, setInitialCapital] = useState('10000');
  const [positionSizePct, setPositionSizePct] = useState('50');
  const [stopLossPct, setStopLossPct] = useState('4');
  const [takeProfitPct, setTakeProfitPct] = useState('9');
  const [commissionPct, setCommissionPct] = useState('0.1');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BacktestResult | null>(null);

  const execute = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await onRunBacktest({
        symbol,
        timeframe,
        strategy,
        initialCapital: Number(initialCapital) || 10000,
        positionSizePct: Number(positionSizePct) || 50,
        stopLossPct: Number(stopLossPct) || 4,
        takeProfitPct: Number(takeProfitPct) || 9,
        commissionPct: Number(commissionPct) || 0.1,
        candleCount: 160,
      });
      setResult(res);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Error ejecutando backtest.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void execute();
  }, []);

  const equitySvg = (() => {
    if (!result || result.equityCurve.length < 2) return null;
    const pts = result.equityCurve;
    const w = 780;
    const h = 210;
    const pad = 20;
    const vals = pts.map((p) => p.equity);
    const min = Math.min(...vals, result.config.initialCapital);
    const max = Math.max(...vals, result.config.initialCapital);
    const span = Math.max(max - min, 1);

    const path = pts
      .map((p, i) => {
        const x = pad + (i / (pts.length - 1)) * (w - pad * 2);
        const y = pad + ((max - p.equity) / span) * (h - pad * 2);
        return `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
      })
      .join(' ');

    const baselineY = pad + ((max - result.config.initialCapital) / span) * (h - pad * 2);
    const areaPath = `${path} L ${(w - pad).toFixed(1)} ${(h - pad).toFixed(1)} L ${pad} ${(h - pad).toFixed(1)} Z`;

    return (
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-52 block">
        <defs>
          <linearGradient id="eqGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#10B981" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#10B981" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        <line
          x1={pad}
          x2={w - pad}
          y1={baselineY}
          y2={baselineY}
          stroke="#64748B"
          strokeDasharray="4 4"
          strokeWidth="1"
        />
        <path d={areaPath} fill="url(#eqGrad)" />
        <path d={path} fill="none" stroke="#10B981" strokeWidth="2.2" />
      </svg>
    );
  })();

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      {/* Parameters Panel */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void execute();
        }}
        className="xl:col-span-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4"
      >
        <div className="flex items-center gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
          <FlaskConical className="w-4 h-4 text-emerald-500" aria-hidden="true" />
          <h3 className="text-base font-semibold text-slate-900 dark:text-white">
            Laboratorio de Backtesting
          </h3>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label
              htmlFor="bt-symbol"
              className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
            >
              Activo
            </label>
            <select
              id="bt-symbol"
              value={symbol}
              onChange={(e) => setSymbol(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white"
            >
              {assets.map((a) => (
                <option key={a.symbol} value={a.symbol}>
                  {a.symbol}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="bt-timeframe"
              className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
            >
              Temporalidad
            </label>
            <select
              id="bt-timeframe"
              value={timeframe}
              onChange={(e) => setTimeframe(e.target.value as Timeframe)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white"
            >
              <option value="15m">15 Minutos</option>
              <option value="1H">1 Hora</option>
              <option value="1D">1 Día</option>
            </select>
          </div>
        </div>

        <div>
          <label
            htmlFor="bt-strategy"
            className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
          >
            Estrategia Algorítmica
          </label>
          <select
            id="bt-strategy"
            value={strategy}
            onChange={(e) => setStrategy(e.target.value as BacktestStrategy)}
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white"
          >
            {Object.entries(STRATEGY_LABELS).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label
              htmlFor="bt-capital"
              className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
            >
              Capital Inicial ($)
            </label>
            <input
              id="bt-capital"
              type="number"
              min="100"
              value={initialCapital}
              onChange={(e) => setInitialCapital(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono tabular-nums text-slate-900 dark:text-white"
            />
          </div>
          <div>
            <label
              htmlFor="bt-size"
              className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
            >
              Tamaño Posición (%)
            </label>
            <input
              id="bt-size"
              type="number"
              min="5"
              max="100"
              value={positionSizePct}
              onChange={(e) => setPositionSizePct(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono tabular-nums text-slate-900 dark:text-white"
            />
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2">
          <div>
            <label
              htmlFor="bt-sl"
              className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
            >
              Stop-Loss %
            </label>
            <input
              id="bt-sl"
              type="number"
              step="0.5"
              min="0.5"
              value={stopLossPct}
              onChange={(e) => setStopLossPct(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 text-xs font-mono tabular-nums text-slate-900 dark:text-white"
            />
          </div>
          <div>
            <label
              htmlFor="bt-tp"
              className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
            >
              Take-Profit %
            </label>
            <input
              id="bt-tp"
              type="number"
              step="0.5"
              min="1"
              value={takeProfitPct}
              onChange={(e) => setTakeProfitPct(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 text-xs font-mono tabular-nums text-slate-900 dark:text-white"
            />
          </div>
          <div>
            <label
              htmlFor="bt-fee"
              className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
            >
              Comisión %
            </label>
            <input
              id="bt-fee"
              type="number"
              step="0.05"
              min="0"
              value={commissionPct}
              onChange={(e) => setCommissionPct(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 text-xs font-mono tabular-nums text-slate-900 dark:text-white"
            />
          </div>
        </div>

        {error && <p className="text-xs text-rose-500">{error}</p>}

        <button
          type="submit"
          disabled={loading}
          className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 py-2.5 text-sm font-semibold text-white transition-colors"
        >
          <Play className="w-4 h-4" aria-hidden="true" />
          {loading ? 'Simulando estrategia...' : 'Ejecutar Backtest'}
        </button>
      </form>

      {/* Results Area */}
      <div className="xl:col-span-8 space-y-5">
        {result && (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Capital Final</div>
                <div className="mt-1 text-base font-mono tabular-nums font-bold text-slate-900 dark:text-white">
                  {formatCurrency(result.finalEquity)}
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Retorno Total</div>
                <div
                  className={`mt-1 text-base font-mono tabular-nums font-bold ${
                    result.totalReturnPct >= 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {formatPct(result.totalReturnPct)}
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Ratio Sharpe</div>
                <div className="mt-1 text-base font-mono tabular-nums font-bold text-slate-900 dark:text-white">
                  {result.sharpeRatio.toFixed(2)}
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Max Drawdown</div>
                <div className="mt-1 text-base font-mono tabular-nums font-bold text-rose-600 dark:text-rose-400">
                  -{result.maxDrawdownPct.toFixed(2)}%
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Tasa Acierto</div>
                <div className="mt-1 text-base font-mono tabular-nums font-bold text-slate-900 dark:text-white">
                  {result.winRatePct}%
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Factor Beneficio</div>
                <div className="mt-1 text-base font-mono tabular-nums font-bold text-slate-900 dark:text-white">
                  {result.profitFactor.toFixed(2)}
                </div>
              </div>
            </div>

            {/* Equity Curve */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5">
              <div className="flex items-center justify-between gap-4 mb-3">
                <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Curva de Capital · {STRATEGY_LABELS[result.config.strategy]} ({result.config.symbol})
                </h4>
                <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {result.totalTrades} operaciones ({result.winningTrades} ganadoras / {result.losingTrades} perdedoras)
                </span>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#090D14] p-2">
                {equitySvg}
              </div>
            </div>

            {/* Trade-by-Trade Log */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
                <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Registro Histórico de Operaciones Simuladas
                </h4>
              </div>
              {result.trades.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  La estrategia no generó entradas en esta ventana de velas. Prueba otra temporalidad o estrategia.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                        <th className="py-2.5 px-4">#</th>
                        <th className="py-2.5 px-4">Entrada</th>
                        <th className="py-2.5 px-4">Salida</th>
                        <th className="py-2.5 px-4 text-right">Precio Ent.</th>
                        <th className="py-2.5 px-4 text-right">Precio Sal.</th>
                        <th className="py-2.5 px-4">Motivo</th>
                        <th className="py-2.5 px-4 text-right">Resultado</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {result.trades.map((tr) => (
                        <tr key={tr.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
                          <td className="py-2.5 px-4 font-mono tabular-nums text-slate-500">{tr.id}</td>
                          <td className="py-2.5 px-4 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                            {formatDateTime(tr.entryTime)}
                          </td>
                          <td className="py-2.5 px-4 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                            {formatDateTime(tr.exitTime)}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                            ${formatPrice(tr.entryPrice, 2)}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                            ${formatPrice(tr.exitPrice, 2)}
                          </td>
                          <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300">{tr.reason}</td>
                          <td
                            className={`py-2.5 px-4 text-right font-mono tabular-nums font-semibold ${
                              tr.pnl >= 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            {formatCurrency(tr.pnl)} ({formatPct(tr.returnPct)})
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
};
