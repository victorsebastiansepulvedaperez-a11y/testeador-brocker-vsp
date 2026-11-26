import React, { useState } from 'react';
import { Bell, BellRing, CheckCircle2, Pause, Play, Send, ShieldAlert, Trash2 } from 'lucide-react';
import type {
  AlertIndicator,
  AlertOperator,
  Asset,
  MarketAlert,
} from '../lib/types';
import type { BrowserPushPermission, ServiceWorkerState } from '../hooks/usePushNotifications';
import { formatDateTime } from '../utils/format';

interface AlertsViewProps {
  assets: Asset[];
  alerts: MarketAlert[];
  onCreateAlert: (payload: {
    symbol: string;
    indicator: AlertIndicator;
    operator: AlertOperator;
    threshold: number;
  }) => Promise<void>;
  onToggleAlert: (id: string, active: boolean) => Promise<void>;
  onDeleteAlert: (id: string) => Promise<void>;
  pushStatus?: {
    isSupported: boolean;
    permission: BrowserPushPermission;
    swState: ServiceWorkerState;
    pushSubscribed: boolean;
    busy: boolean;
    statusMessage: string | null;
  };
  onEnablePush?: () => Promise<boolean>;
  onDisablePush?: () => Promise<void>;
  onTestPush?: () => Promise<void>;
}

const INDICATOR_LABELS: Record<AlertIndicator, string> = {
  PRICE: 'Precio del Activo ($)',
  RSI: 'RSI (14)',
  EMA20_CROSS: 'Cruce EMA 20',
  MACD_CROSS: 'Cruce Histograma MACD',
  CHANGE_PCT: 'Variación Diaria (%)',
};

const OPERATOR_LABELS: Record<AlertOperator, string> = {
  ABOVE: 'Mayor o igual a',
  BELOW: 'Menor o igual a',
  CROSS_UP: 'Cruza al alza',
  CROSS_DOWN: 'Cruza a la baja',
};

export const AlertsView: React.FC<AlertsViewProps> = ({
  assets,
  alerts,
  onCreateAlert,
  onToggleAlert,
  onDeleteAlert,
  pushStatus,
  onEnablePush,
  onDisablePush,
  onTestPush,
}) => {
  const [symbol, setSymbol] = useState(assets[0]?.symbol || 'NVDA');
  const [indicator, setIndicator] = useState<AlertIndicator>('RSI');
  const [operator, setOperator] = useState<AlertOperator>('BELOW');
  const [threshold, setThreshold] = useState('35');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleIndicatorChange = (next: AlertIndicator) => {
    setIndicator(next);
    if (next === 'EMA20_CROSS' || next === 'MACD_CROSS') {
      setOperator('CROSS_UP');
      setThreshold('0');
    } else if (next === 'RSI') {
      setOperator('BELOW');
      setThreshold('35');
    } else if (next === 'PRICE') {
      const current = assets.find((a) => a.symbol === symbol);
      setOperator('ABOVE');
      setThreshold(current ? String(Math.round(current.price * 1.03)) : '150');
    } else {
      setOperator('ABOVE');
      setThreshold('2.5');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const val = Number(threshold);
    if (!Number.isFinite(val)) {
      setError('Ingresa un valor numérico válido.');
      return;
    }
    setBusy(true);
    try {
      await onCreateAlert({ symbol, indicator, operator, threshold: val });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Error al crear alerta.');
    } finally {
      setBusy(false);
    }
  };

  const needsThreshold = indicator !== 'EMA20_CROSS' && indicator !== 'MACD_CROSS';
  const pushGranted = pushStatus?.permission === 'granted';
  const pushDenied = pushStatus?.permission === 'denied';

  return (
    <div className="space-y-6">
      {pushStatus && (
        <section
          aria-label="Notificaciones push del navegador"
          data-testid="push-notifications-card"
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3"
        >
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                {pushGranted ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" aria-hidden="true" />
                ) : pushDenied ? (
                  <ShieldAlert className="w-4 h-4 text-rose-500 shrink-0" aria-hidden="true" />
                ) : (
                  <BellRing className="w-4 h-4 text-emerald-500 shrink-0" aria-hidden="true" />
                )}
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  Notificaciones Push Nativas (Segundo Plano)
                </h3>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                Service Worker:{' '}
                <strong className="text-slate-900 dark:text-white">
                  {pushStatus.swState === 'ready'
                    ? 'Registrado y activo'
                    : pushStatus.swState === 'checking'
                      ? 'Inicializando...'
                      : 'No disponible'}
                </strong>{' '}
                · Permiso navegador:{' '}
                <strong
                  className={
                    pushGranted
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : pushDenied
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-amber-600 dark:text-amber-400'
                  }
                >
                  {pushGranted
                    ? 'Activadas'
                    : pushDenied
                      ? 'Bloqueadas'
                      : pushStatus.isSupported
                        ? 'Sin autorizar'
                        : 'No soportado'}
                </strong>{' '}
                · Web Push servidor:{' '}
                <strong className="text-slate-900 dark:text-white">
                  {pushStatus.pushSubscribed ? 'Suscrito (VAPID activo)' : 'Pendiente / Solo pestaña'}
                </strong>
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {(!pushGranted || !pushStatus.pushSubscribed) && onEnablePush && (
                <button
                  type="button"
                  disabled={pushStatus.busy || !pushStatus.isSupported}
                  onClick={() => void onEnablePush()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 px-3.5 py-2 text-xs font-semibold text-white transition-colors whitespace-nowrap"
                >
                  <BellRing className="w-3.5 h-3.5" aria-hidden="true" />
                  {pushStatus.busy
                    ? 'Activando...'
                    : pushGranted
                      ? 'Registrar Suscripción Push'
                      : 'Activar Notificaciones Push'}
                </button>
              )}

              {pushGranted && onTestPush && (
                <button
                  type="button"
                  disabled={pushStatus.busy}
                  onClick={() => void onTestPush()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors whitespace-nowrap"
                >
                  <Send className="w-3.5 h-3.5 text-emerald-500" aria-hidden="true" />
                  Probar Alerta Push
                </button>
              )}

              {pushStatus.pushSubscribed && onDisablePush && (
                <button
                  type="button"
                  disabled={pushStatus.busy}
                  onClick={() => void onDisablePush()}
                  className="rounded-lg border border-rose-200 dark:border-rose-900/60 hover:bg-rose-50 dark:hover:bg-rose-950/30 px-3 py-2 text-xs font-medium text-rose-600 dark:text-rose-400 transition-colors whitespace-nowrap"
                >
                  Desactivar Push
                </button>
              )}
            </div>
          </div>

          {pushStatus.statusMessage && (
            <p className="text-xs text-slate-600 dark:text-slate-300 border-t border-slate-200 dark:border-slate-800 pt-2.5">
              {pushStatus.statusMessage}
            </p>
          )}
        </section>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Alert Builder Form */}
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="lg:col-span-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4"
        >
        <div className="flex items-center gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
          <BellRing className="w-4 h-4 text-emerald-500" aria-hidden="true" />
          <h3 className="text-base font-semibold text-slate-900 dark:text-white">
            Nueva Alerta Automática
          </h3>
        </div>

        <div>
          <label
            htmlFor="alert-symbol"
            className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
          >
            Activo monitoreado
          </label>
          <select
            id="alert-symbol"
            value={symbol}
            onChange={(e) => setSymbol(e.target.value)}
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-white"
          >
            {assets.map((a) => (
              <option key={a.symbol} value={a.symbol}>
                {a.symbol} — {a.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label
            htmlFor="alert-indicator"
            className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
          >
            Indicador técnico
          </label>
          <select
            id="alert-indicator"
            value={indicator}
            onChange={(e) => handleIndicatorChange(e.target.value as AlertIndicator)}
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-white"
          >
            <option value="PRICE">Precio del Activo ($)</option>
            <option value="RSI">RSI (14)</option>
            <option value="EMA20_CROSS">Cruce EMA 20</option>
            <option value="MACD_CROSS">Cruce Histograma MACD</option>
            <option value="CHANGE_PCT">Variación Diaria (%)</option>
          </select>
        </div>

        <div>
          <label
            htmlFor="alert-operator"
            className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
          >
            Condición de disparo
          </label>
          <select
            id="alert-operator"
            value={operator}
            onChange={(e) => setOperator(e.target.value as AlertOperator)}
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-white"
          >
            {needsThreshold ? (
              <>
                <option value="ABOVE">Mayor o igual a</option>
                <option value="BELOW">Menor o igual a</option>
              </>
            ) : (
              <>
                <option value="CROSS_UP">Cruza al alza</option>
                <option value="CROSS_DOWN">Cruza a la baja</option>
              </>
            )}
          </select>
        </div>

        {needsThreshold && (
          <div>
            <label
              htmlFor="alert-threshold"
              className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
            >
              Valor umbral
            </label>
            <input
              id="alert-threshold"
              type="number"
              step="any"
              value={threshold}
              onChange={(e) => setThreshold(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-mono tabular-nums text-slate-900 dark:text-white"
            />
          </div>
        )}

        {error && <p className="text-xs text-rose-500">{error}</p>}

        <button
          type="submit"
          disabled={busy}
          className="w-full rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 py-2.5 text-sm font-semibold text-white transition-colors"
        >
          {busy ? 'Guardando...' : 'Crear Alerta'}
        </button>
      </form>

      {/* Active Alerts List */}
      <div className="lg:col-span-8 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              Reglas de Monitoreo ({alerts.length})
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Evaluadas automáticamente en el servidor cada segundo y sincronizadas en todos tus dispositivos.
            </p>
          </div>
        </div>

        {alerts.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <Bell className="w-8 h-8 mx-auto text-slate-400" aria-hidden="true" />
            <p className="text-sm text-slate-600 dark:text-slate-400">
              No tienes alertas configuradas. Crea una regla de indicador a la izquierda.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {alerts.map((alert) => (
              <div
                key={alert.id}
                className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                    <span>{alert.symbol}</span>
                    <span className="text-slate-400 font-normal">·</span>
                    <span>{INDICATOR_LABELS[alert.indicator]}</span>
                    <span className="text-xs font-normal text-slate-500 dark:text-slate-400">
                      ({alert.active ? 'Activa' : 'Pausada'})
                    </span>
                  </div>
                  <div className="text-xs text-slate-600 dark:text-slate-300 font-mono tabular-nums">
                    {OPERATOR_LABELS[alert.operator]}{' '}
                    {alert.indicator !== 'EMA20_CROSS' && alert.indicator !== 'MACD_CROSS'
                      ? alert.threshold
                      : ''}{' '}
                    · Disparos: {alert.triggeredCount}
                    {alert.lastTriggeredAt
                      ? ` · Último: ${formatDateTime(alert.lastTriggeredAt)}`
                      : ''}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    aria-label={`${alert.active ? 'Pausar' : 'Reanudar'} alerta ${alert.symbol}`}
                    onClick={() => void onToggleAlert(alert.id, !alert.active)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    {alert.active ? (
                      <>
                        <Pause className="w-3.5 h-3.5" aria-hidden="true" />
                        Pausar
                      </>
                    ) : (
                      <>
                        <Play className="w-3.5 h-3.5" aria-hidden="true" />
                        Activar
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    aria-label={`Eliminar alerta ${alert.symbol}`}
                    onClick={() => void onDeleteAlert(alert.id)}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-200 dark:border-rose-900/60 px-2.5 py-1.5 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    Eliminar
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      </div>
    </div>
  );
};
