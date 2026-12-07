import React, { useMemo, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, RefreshCw, ShieldCheck, Trash2, Wallet } from 'lucide-react';
import type {
  CapitalAccountSummary,
  CapitalLiveSnapshot,
  CapitalPosition,
  CapitalWorkingOrder,
  ExchangeConnection,
} from '../lib/types';
import { formatTimeOnly } from '../utils/format';

interface PortfolioViewProps {
  exchanges: ExchangeConnection[];
  capitalSnapshot: CapitalLiveSnapshot | null;
  capitalSyncError: string | null;
  capitalSyncing: boolean;
  refreshIntervalSec?: 2 | 5;
  closeAllBusy?: boolean;
  onOpenAssetInTerminal: (symbol: string) => void;
  onFetchCapitalAccount: (exchangeId?: string) => Promise<{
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
  }>;
  onCloseCapitalPosition: (dealId: string, exchangeId?: string) => Promise<void>;
  onCloseAllPositions: () => Promise<{ message: string }>;
  onOpenSecurity: () => void;
}

function epicToAppSymbol(epic: string): string {
  const upper = epic.toUpperCase();
  if (upper === 'EURUSD') return 'EUR/USD';
  if (upper === 'GBPUSD') return 'GBP/USD';
  if (upper === 'USDJPY') return 'USD/JPY';
  if (upper === 'GOLD' || upper === 'XAUUSD') return 'XAU/USD';
  if (upper === 'BTCUSD') return 'BTC-USD';
  if (upper === 'ETHUSD') return 'ETH-USD';
  if (upper === 'SOLUSD') return 'SOL-USD';
  if (upper === 'US100') return 'QQQ';
  if (upper === 'US500') return 'SPY';
  return epic;
}

export const PortfolioView: React.FC<PortfolioViewProps> = ({
  exchanges,
  capitalSnapshot,
  capitalSyncError,
  capitalSyncing,
  refreshIntervalSec = 2,
  closeAllBusy = false,
  onOpenAssetInTerminal,
  onFetchCapitalAccount,
  onCloseCapitalPosition,
  onCloseAllPositions,
  onOpenSecurity,
}) => {
  const [closeAllFeedback, setCloseAllFeedback] = useState<string | null>(null);
  const capitalExchanges = useMemo(
    () => exchanges.filter((e) => e.provider === 'Capital.com'),
    [exchanges],
  );
  const [selectedCapitalId, setSelectedCapitalId] = useState<string | undefined>(undefined);
  const activeCapital = capitalExchanges.find((c) => c.id === selectedCapitalId) || capitalExchanges[0];

  const [capitalBusy, setCapitalBusy] = useState(false);
  const [capitalError, setCapitalError] = useState<string | null>(null);
  const [localCapitalData, setLocalCapitalData] = useState<{
    exchange: { id: string; label: string; mode: 'Paper' | 'Live'; maskedKey: string; lastSyncAt: number };
    accounts: CapitalAccountSummary[];
    positions: CapitalPosition[];
    workingOrders: CapitalWorkingOrder[];
  } | null>(null);

  const capitalData =
    localCapitalData && (!activeCapital || localCapitalData.exchange.id === activeCapital.id)
      ? localCapitalData
      : capitalSnapshot && (!activeCapital || capitalSnapshot.exchange.id === activeCapital.id)
        ? capitalSnapshot
        : null;
  const effectiveCapitalError = capitalError || capitalSyncError;
  const effectiveCapitalBusy = capitalBusy || capitalSyncing;

  const preferredAccount = useMemo(
    () =>
      capitalData?.accounts.find((a) => a.preferred) || capitalData?.accounts[0] || null,
    [capitalData],
  );

  const capitalEquity = preferredAccount
    ? preferredAccount.balance + preferredAccount.profitLoss
    : 0;
  const totalOpenCount =
    (capitalData?.positions.length ?? 0) + (capitalData?.workingOrders.length ?? 0);

  const handleSyncCapital = async () => {
    if (!activeCapital) return;
    setCapitalBusy(true);
    setCapitalError(null);
    try {
      const res = await onFetchCapitalAccount(activeCapital.id);
      setLocalCapitalData(res);
    } catch (err: unknown) {
      setCapitalError(err instanceof Error ? err.message : 'No se pudo consultar Capital.com.');
    } finally {
      setCapitalBusy(false);
    }
  };

  const handleCloseCapitalTrade = async (dealId: string) => {
    if (!activeCapital) return;
    setCapitalBusy(true);
    setCapitalError(null);
    try {
      await onCloseCapitalPosition(dealId, activeCapital.id);
      const res = await onFetchCapitalAccount(activeCapital.id);
      setLocalCapitalData(res);
    } catch (err: unknown) {
      setCapitalError(err instanceof Error ? err.message : 'No se pudo cerrar la posición en Capital.com.');
    } finally {
      setCapitalBusy(false);
    }
  };

  const handleCloseAllNow = async () => {
    setCloseAllFeedback(null);
    try {
      const res = await onCloseAllPositions();
      setCloseAllFeedback(res.message);
      if (activeCapital) {
        const refreshed = await onFetchCapitalAccount(activeCapital.id);
        setLocalCapitalData(refreshed);
      }
    } catch (err: unknown) {
      setCloseAllFeedback(
        err instanceof Error ? err.message : 'No se pudieron cerrar todas las posiciones.',
      );
    }
  };

  return (
    <div className="space-y-6">
      {/* Capital.com Live Account KPIs ONLY (Zero fake simulator balances) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Balance Total Capital.com
          </div>
          <div
            data-testid="portfolio-total-equity"
            className="mt-1.5 text-2xl font-mono tabular-nums font-bold text-slate-900 dark:text-white"
          >
            {preferredAccount
              ? `${preferredAccount.currency} ${capitalEquity.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
              : 'Sin conectar'}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {capitalData
              ? `Cuenta ${capitalData.exchange.mode === 'Paper' ? 'Demo' : 'Live (Real)'} oficial`
              : 'Conecta Capital.com para ver tu saldo'}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Disponible para Operar
          </div>
          <div
            data-testid="portfolio-cash-balance"
            className="mt-1.5 text-2xl font-mono tabular-nums font-bold text-emerald-600 dark:text-emerald-400"
          >
            {preferredAccount
              ? `${preferredAccount.currency} ${preferredAccount.available.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
              : '—'}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Margen libre real en Capital.com
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            P&amp;L en Vivo Capital.com
          </div>
          <div
            className={`mt-1.5 text-2xl font-mono tabular-nums font-bold flex items-center gap-1 ${
              (preferredAccount?.profitLoss ?? 0) >= 0
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-rose-600 dark:text-rose-400'
            }`}
          >
            {(preferredAccount?.profitLoss ?? 0) >= 0 ? (
              <ArrowUpRight className="w-5 h-5" />
            ) : (
              <ArrowDownLeft className="w-5 h-5" />
            )}
            {preferredAccount
              ? `${preferredAccount.profitLoss >= 0 ? '+' : ''}${preferredAccount.profitLoss.toFixed(2)} ${preferredAccount.currency}`
              : '—'}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Sincronización cada {refreshIntervalSec}s
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Posiciones y Órdenes Abiertas
          </div>
          <div className="mt-1.5 text-2xl font-mono tabular-nums font-bold text-slate-900 dark:text-white">
            {totalOpenCount}
          </div>
          <div className="mt-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {capitalData?.positions.length ?? 0} posiciones · {capitalData?.workingOrders.length ?? 0} órdenes
          </div>
        </div>
      </div>

      {/* Capital.com Connected Account (Demo / Real Live) */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              Cuenta Capital.com (Demo / Real Live)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {activeCapital
                ? `${activeCapital.label} · ${activeCapital.mode === 'Paper' ? 'Capital.com Demo' : 'Capital.com Live (Real)'} · ${activeCapital.maskedKey}`
                : 'Vincula tu cuenta Capital.com para ver aquí tu balance real, posiciones y ejecutar operaciones en vivo.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {capitalExchanges.length > 1 && (
              <select
                aria-label="Seleccionar cuenta Capital.com"
                value={activeCapital?.id || ''}
                onChange={(e) => setSelectedCapitalId(e.target.value)}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-white"
              >
                {capitalExchanges.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label} ({c.mode === 'Paper' ? 'Demo' : 'Live'})
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              disabled={closeAllBusy || totalOpenCount === 0}
              onClick={() => void handleCloseAllNow()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-45 px-3.5 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              {closeAllBusy
                ? 'Cerrando todo...'
                : `Cerrar / Cancelar Todas (${totalOpenCount})`}
            </button>
            {activeCapital ? (
              <button
                type="button"
                disabled={effectiveCapitalBusy}
                onClick={() => void handleSyncCapital()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 px-3.5 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${effectiveCapitalBusy ? 'animate-spin' : ''}`} aria-hidden="true" />
                {effectiveCapitalBusy ? 'Sincronizando...' : 'Refrescar Ahora'}
              </button>
            ) : (
              <button
                type="button"
                onClick={onOpenSecurity}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0"
              >
                <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                Conectar Capital.com
              </button>
            )}
          </div>
        </div>

        {closeAllFeedback && (
          <div className="px-5 py-2.5 text-xs font-medium text-emerald-600 dark:text-emerald-400 border-b border-slate-200 dark:border-slate-800 bg-emerald-50/50 dark:bg-emerald-950/20">
            {closeAllFeedback}
          </div>
        )}

        {effectiveCapitalError && (
          <div className="px-5 py-3 text-xs text-rose-500 border-b border-slate-200 dark:border-slate-800">
            {effectiveCapitalError}
          </div>
        )}

        {!activeCapital && (
          <div className="p-10 text-center space-y-3">
            <Wallet className="w-8 h-8 mx-auto text-slate-400" aria-hidden="true" />
            <p className="text-sm text-slate-600 dark:text-slate-400">
              No hay cuentas simuladas locales activas. Conecta tu cuenta Capital.com para operar y visualizar tu saldo real.
            </p>
            <button
              type="button"
              onClick={onOpenSecurity}
              className="rounded-lg bg-emerald-600 hover:bg-emerald-700 px-4 py-2 text-xs font-semibold text-white transition-colors"
            >
              Ir a Seguridad y APIs
            </button>
          </div>
        )}

        {activeCapital && !capitalData && !effectiveCapitalError && (
          <div className="p-6 text-xs text-slate-500 dark:text-slate-400">
            Consultando automáticamente tu saldo y posiciones abiertas en{' '}
            {activeCapital.mode === 'Paper' ? 'Capital.com Demo' : 'Capital.com Live'}...
          </div>
        )}

        {capitalData && (
          <div className="p-5 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-700 dark:text-emerald-300">
              <span className="font-semibold">
                Sincronización automática activa (cada {refreshIntervalSec}s) — valores 100% directos de tu cuenta Capital.com
              </span>
              {capitalSnapshot && (
                <span className="font-mono text-slate-500 dark:text-slate-400">
                  Última actualización: {formatTimeOnly(capitalSnapshot.syncedAt)}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {capitalData.accounts.map((acc) => (
                <div
                  key={acc.accountId}
                  className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 p-3.5 space-y-1"
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-900 dark:text-white">{acc.accountName}</span>
                    <span className="font-mono text-slate-400">{acc.currency}</span>
                  </div>
                  <div className="text-base font-mono tabular-nums font-bold text-slate-900 dark:text-white">
                    Disponible: {acc.available.toLocaleString('en-US', { maximumFractionDigits: 2 })} {acc.currency}
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-slate-500">
                    Balance: {acc.balance.toFixed(2)} · P&amp;L: {acc.profitLoss.toFixed(2)}
                  </div>
                </div>
              ))}
            </div>

            <div>
              <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-2">
                Posiciones Abiertas en Capital.com ({capitalData.positions.length})
              </h4>
              {capitalData.positions.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  No tienes posiciones abiertas actualmente en Capital.com.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                        <th className="py-2 pr-3">Instrumento</th>
                        <th className="py-2 px-3">Dirección</th>
                        <th className="py-2 px-3 text-right">Tamaño</th>
                        <th className="py-2 px-3 text-right">Entrada</th>
                        <th className="py-2 px-3 text-right">P&amp;L</th>
                        <th className="py-2 pl-3 text-right">Acciones</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800 font-mono tabular-nums">
                      {capitalData.positions.map((pos) => (
                        <tr key={pos.dealId}>
                          <td className="py-2 pr-3 font-semibold text-slate-900 dark:text-white">
                            {pos.epic}
                          </td>
                          <td
                            className={`py-2 px-3 font-semibold ${
                              pos.direction === 'BUY' ? 'text-emerald-500' : 'text-rose-500'
                            }`}
                          >
                            {pos.direction}
                          </td>
                          <td className="py-2 px-3 text-right">{pos.size}</td>
                          <td className="py-2 px-3 text-right">{pos.level.toFixed(4)}</td>
                          <td
                            className={`py-2 px-3 text-right font-semibold ${
                              pos.upl >= 0 ? 'text-emerald-500' : 'text-rose-500'
                            }`}
                          >
                            {pos.upl.toFixed(2)} {pos.currency}
                          </td>
                          <td className="py-2 pl-3 text-right">
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => onOpenAssetInTerminal(epicToAppSymbol(pos.epic))}
                                className="rounded border border-slate-200 dark:border-slate-700 px-2 py-1 text-[11px] font-sans text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                              >
                                Sala en Vivo
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleCloseCapitalTrade(pos.dealId)}
                                className="inline-flex items-center gap-1 rounded border border-rose-300 dark:border-rose-800 px-2 py-1 text-[11px] font-sans text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                              >
                                <Trash2 className="w-3 h-3" aria-hidden="true" />
                                Cerrar
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {capitalData.workingOrders.length > 0 && (
              <div>
                <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-2">
                  Órdenes Pendientes en Capital.com ({capitalData.workingOrders.length})
                </h4>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                        <th className="py-2 pr-3">Instrumento</th>
                        <th className="py-2 px-3">Dirección</th>
                        <th className="py-2 px-3 text-right">Tamaño</th>
                        <th className="py-2 pl-3 text-right">Nivel</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800 font-mono tabular-nums">
                      {capitalData.workingOrders.map((ord) => (
                        <tr key={ord.dealId}>
                          <td className="py-2 pr-3 font-semibold text-slate-900 dark:text-white">{ord.epic}</td>
                          <td className={`py-2 px-3 font-semibold ${ord.direction === 'BUY' ? 'text-emerald-500' : 'text-rose-500'}`}>
                            {ord.direction} · {ord.type}
                          </td>
                          <td className="py-2 px-3 text-right">{ord.orderSize}</td>
                          <td className="py-2 pl-3 text-right">{ord.orderLevel.toFixed(4)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
