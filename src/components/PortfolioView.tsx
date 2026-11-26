import React, { useMemo, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Plus, RefreshCw, ShieldCheck, Trash2, Wallet } from 'lucide-react';
import type {
  Asset,
  BinanceBalance,
  BinanceOpenOrder,
  CapitalAccountSummary,
  CapitalLiveSnapshot,
  CapitalPosition,
  CapitalWorkingOrder,
  ExchangeConnection,
  OrderSide,
  OrderType,
  PortfolioPosition,
} from '../lib/types';
import { formatCurrency, formatDateTime, formatPct, formatPrice, formatTimeOnly } from '../utils/format';

interface PortfolioViewProps {
  assets: Asset[];
  cashBalance: number;
  positions: PortfolioPosition[];
  exchanges: ExchangeConnection[];
  capitalSnapshot: CapitalLiveSnapshot | null;
  capitalSyncError: string | null;
  capitalSyncing: boolean;
  onOpenAssetInTerminal: (symbol: string) => void;
  onExecuteOrder: (payload: {
    symbol: string;
    side: OrderSide;
    orderType: OrderType;
    quantity: number;
    exchange?: string;
  }) => Promise<void>;
  onFundsMove: (action: 'DEPOSIT' | 'WITHDRAW', amount: number, notes: string) => Promise<void>;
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
  onFetchBinanceAccount: (exchangeId?: string) => Promise<{
    exchange: {
      id: string;
      label: string;
      mode: 'Paper' | 'Live';
      maskedKey: string;
      lastSyncAt: number;
    };
    balances: BinanceBalance[];
    openOrders: BinanceOpenOrder[];
  }>;
  onCancelBinanceOrder: (symbol: string, orderId: number, exchangeId?: string) => Promise<void>;
  onOpenSecurity: () => void;
}

export const PortfolioView: React.FC<PortfolioViewProps> = ({
  assets,
  cashBalance,
  positions,
  exchanges,
  capitalSnapshot,
  capitalSyncError,
  capitalSyncing,
  onOpenAssetInTerminal,
  onExecuteOrder,
  onFundsMove,
  onFetchCapitalAccount,
  onCloseCapitalPosition,
  onFetchBinanceAccount,
  onCancelBinanceOrder,
  onOpenSecurity,
}) => {
  const [fundsMode, setFundsMode] = useState<'DEPOSIT' | 'WITHDRAW' | null>(null);
  const [amount, setAmount] = useState('2500');
  const [notes, setNotes] = useState('');
  const [fundsError, setFundsError] = useState<string | null>(null);
  const [busySymbol, setBusySymbol] = useState<string | null>(null);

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

  const binanceExchanges = useMemo(
    () => exchanges.filter((e) => e.provider === 'Binance'),
    [exchanges],
  );
  const [selectedBinanceId, setSelectedBinanceId] = useState<string | undefined>(undefined);
  const activeBinance = binanceExchanges.find((b) => b.id === selectedBinanceId) || binanceExchanges[0];

  const [binanceBusy, setBinanceBusy] = useState(false);
  const [binanceError, setBinanceError] = useState<string | null>(null);
  const [binanceData, setBinanceData] = useState<{
    exchange: { id: string; label: string; mode: 'Paper' | 'Live'; maskedKey: string; lastSyncAt: number };
    balances: BinanceBalance[];
    openOrders: BinanceOpenOrder[];
  } | null>(null);

  const handleSyncBinance = async () => {
    if (!activeBinance) return;
    setBinanceBusy(true);
    setBinanceError(null);
    try {
      const res = await onFetchBinanceAccount(activeBinance.id);
      setBinanceData(res);
    } catch (err: unknown) {
      setBinanceError(err instanceof Error ? err.message : 'No se pudo consultar Binance.');
    } finally {
      setBinanceBusy(false);
    }
  };

  const handleCancelOrder = async (symbol: string, orderId: number) => {
    if (!activeBinance) return;
    setBinanceBusy(true);
    setBinanceError(null);
    try {
      await onCancelBinanceOrder(symbol, orderId, activeBinance.id);
      const res = await onFetchBinanceAccount(activeBinance.id);
      setBinanceData(res);
    } catch (err: unknown) {
      setBinanceError(err instanceof Error ? err.message : 'No se pudo cancelar la orden.');
    } finally {
      setBinanceBusy(false);
    }
  };

  const enriched = useMemo(() => {
    return positions.map((pos) => {
      const live = assets.find((a) => a.symbol === pos.symbol);
      const currentPrice = live?.price ?? pos.avgEntryPrice;
      const decimals = live?.decimals ?? 2;
      const marketValue = pos.quantity * currentPrice;
      const costBasis = pos.quantity * pos.avgEntryPrice;
      const unrealizedPnl = marketValue - costBasis;
      const unrealizedPct = costBasis > 0 ? (unrealizedPnl / costBasis) * 100 : 0;
      return {
        ...pos,
        currentPrice,
        decimals,
        marketValue,
        unrealizedPnl,
        unrealizedPct,
      };
    });
  }, [positions, assets]);

  const totalMarketValue = enriched.reduce((acc, p) => acc + p.marketValue, 0);
  const totalEquity = cashBalance + totalMarketValue;
  const totalUnrealized = enriched.reduce((acc, p) => acc + p.unrealizedPnl, 0);

  const handleClosePosition = async (symbol: string, quantity: number, exchangeSource: string) => {
    setBusySymbol(symbol);
    try {
      await onExecuteOrder({
        symbol,
        side: 'SELL',
        orderType: 'MARKET',
        quantity,
        exchange: exchangeSource,
      });
    } finally {
      setBusySymbol(null);
    }
  };

  const handleSubmitFunds = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fundsMode) return;
    setFundsError(null);
    const val = Number(amount);
    if (!Number.isFinite(val) || val <= 0) {
      setFundsError('Ingresa un monto válido.');
      return;
    }
    try {
      await onFundsMove(fundsMode, val, notes);
      setFundsMode(null);
      setNotes('');
    } catch (err: unknown) {
      setFundsError(err instanceof Error ? err.message : 'Error al mover fondos.');
    }
  };

  const allocationColors = ['bg-emerald-500', 'bg-sky-500', 'bg-amber-500', 'bg-indigo-500', 'bg-rose-500'];

  return (
    <div className="space-y-6">
      {/* Portfolio KPI Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Patrimonio Total</div>
          <div
            data-testid="portfolio-total-equity"
            className="mt-1.5 text-2xl font-mono tabular-nums font-bold text-slate-900 dark:text-white"
          >
            {formatCurrency(totalEquity)}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Valor invertido + efectivo
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Efectivo Disponible</div>
          <div
            data-testid="portfolio-cash-balance"
            className="mt-1.5 text-2xl font-mono tabular-nums font-bold text-slate-900 dark:text-white"
          >
            {formatCurrency(cashBalance)}
          </div>
          <div className="mt-2 flex items-center gap-2">
            <button
              type="button"
              onClick={() => setFundsMode('DEPOSIT')}
              className="inline-flex items-center gap-1 rounded-md bg-emerald-600 hover:bg-emerald-700 px-2.5 py-1 text-xs font-medium text-white transition-colors"
            >
              <Plus className="w-3 h-3" aria-hidden="true" />
              Depositar
            </button>
            <button
              type="button"
              onClick={() => setFundsMode('WITHDRAW')}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            >
              Retirar
            </button>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">P&amp;L No Realizado</div>
          <div
            className={`mt-1.5 text-2xl font-mono tabular-nums font-bold flex items-center gap-1 ${
              totalUnrealized >= 0
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-rose-600 dark:text-rose-400'
            }`}
          >
            {totalUnrealized >= 0 ? <ArrowUpRight className="w-5 h-5" /> : <ArrowDownLeft className="w-5 h-5" />}
            {formatCurrency(totalUnrealized)}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            En tiempo real vs precio promedio
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Posiciones Abiertas</div>
          <div className="mt-1.5 text-2xl font-mono tabular-nums font-bold text-slate-900 dark:text-white">
            {enriched.length}
          </div>
          <div className="mt-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            Exposición: {totalEquity > 0 ? ((totalMarketValue / totalEquity) * 100).toFixed(1) : '0.0'}%
          </div>
        </div>
      </div>

      {/* Allocation Breakdown Bar */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5">
        <div className="flex items-center justify-between gap-4 mb-3">
          <h3 className="text-base font-semibold text-slate-900 dark:text-white">
            Distribución del Capital
          </h3>
          <span className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            100% asignado
          </span>
        </div>
        <div className="h-3 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800 flex">
          {enriched.map((p, idx) => {
            const pct = totalEquity > 0 ? (p.marketValue / totalEquity) * 100 : 0;
            return (
              <div
                key={p.symbol}
                style={{ width: `${pct}%` }}
                className={allocationColors[idx % allocationColors.length]}
                title={`${p.symbol}: ${pct.toFixed(1)}%`}
              />
            );
          })}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-600 dark:text-slate-300 font-mono tabular-nums">
          {enriched.map((p, idx) => {
            const pct = totalEquity > 0 ? (p.marketValue / totalEquity) * 100 : 0;
            return (
              <span key={p.symbol} className="inline-flex items-center gap-1.5">
                <span className={`w-2.5 h-2.5 rounded-sm ${allocationColors[idx % allocationColors.length]}`} />
                <span>
                  {p.symbol} {pct.toFixed(1)}%
                </span>
              </span>
            );
          })}
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-slate-400 dark:bg-slate-600" />
            <span>
              Efectivo USD {totalEquity > 0 ? ((cashBalance / totalEquity) * 100).toFixed(1) : '100.0'}%
            </span>
          </span>
        </div>
      </div>

      {/* Open Positions Table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h3 className="text-base font-semibold text-slate-900 dark:text-white">
            Cartera en Tiempo Real
          </h3>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Actualización continua por WebSocket
          </span>
        </div>

        {enriched.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <Wallet className="w-8 h-8 mx-auto text-slate-400" aria-hidden="true" />
            <p className="text-sm text-slate-600 dark:text-slate-400">
              No tienes posiciones abiertas actualmente.
            </p>
            <button
              type="button"
              onClick={() => onOpenAssetInTerminal('NVDA')}
              className="rounded-lg bg-emerald-600 hover:bg-emerald-700 px-4 py-2 text-xs font-semibold text-white transition-colors"
            >
              Explorar Terminal de Trading
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-4">Activo</th>
                  <th className="py-3 px-4 text-right">Cantidad</th>
                  <th className="py-3 px-4 text-right">Entrada Prom.</th>
                  <th className="py-3 px-4 text-right">Precio Vivo</th>
                  <th className="py-3 px-4 text-right">Valor Actual</th>
                  <th className="py-3 px-4 text-right">P&amp;L Neto</th>
                  <th className="py-3 px-4 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                {enriched.map((pos) => (
                  <tr
                    key={pos.symbol}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="py-3 px-4">
                      <button
                        type="button"
                        onClick={() => onOpenAssetInTerminal(pos.symbol)}
                        className="text-left group"
                      >
                        <div className="font-semibold text-slate-900 dark:text-white group-hover:text-emerald-500">
                          {pos.symbol}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {pos.exchangeSource} · {pos.category}
                        </div>
                      </button>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                      {pos.quantity}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                      ${formatPrice(pos.avgEntryPrice, pos.decimals)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-white">
                      ${formatPrice(pos.currentPrice, pos.decimals)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                      {formatCurrency(pos.marketValue)}
                    </td>
                    <td
                      className={`py-3 px-4 text-right font-mono tabular-nums font-semibold ${
                        pos.unrealizedPnl >= 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      <div>{formatCurrency(pos.unrealizedPnl)}</div>
                      <div className="text-xs font-normal">{formatPct(pos.unrealizedPct)}</div>
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onOpenAssetInTerminal(pos.symbol)}
                          className="rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                        >
                          Analizar
                        </button>
                        <button
                          type="button"
                          disabled={busySymbol === pos.symbol}
                          onClick={() =>
                            void handleClosePosition(pos.symbol, pos.quantity, pos.exchangeSource)
                          }
                          className="rounded-md bg-rose-600 hover:bg-rose-700 disabled:opacity-50 px-2.5 py-1 text-xs font-medium text-white whitespace-nowrap"
                        >
                          {busySymbol === pos.symbol ? 'Cerrando...' : 'Cerrar'}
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
                : 'Vincula tu cuenta Demo de Capital.com para operar acciones, índices, divisas, oro y cripto con capital virtual y luego pasar a Real.'}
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
                Conectar Capital.com Demo
              </button>
            )}
          </div>
        </div>

        {effectiveCapitalError && (
          <div className="px-5 py-3 text-xs text-rose-500 border-b border-slate-200 dark:border-slate-800">
            {effectiveCapitalError}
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
                Sincronización automática activa (cada 5s) — compara este balance directo con tu app oficial de Capital.com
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
                        <th className="py-2 pl-3 text-right">Acción</th>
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
                            <button
                              type="button"
                              onClick={() => void handleCloseCapitalTrade(pos.dealId)}
                              className="inline-flex items-center gap-1 rounded border border-rose-300 dark:border-rose-800 px-2 py-1 text-[11px] font-sans text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                            >
                              <Trash2 className="w-3 h-3" aria-hidden="true" />
                              Cerrar
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Binance Connected Account (Shown when Binance connector exists) */}
      {activeBinance && (
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              Cuenta Binance Spot (Demo Testnet / Real Live)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {activeBinance.label} · {activeBinance.mode === 'Paper' ? 'Binance Spot Testnet (Demo)' : 'Binance Live (Real)'} · {activeBinance.maskedKey}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {binanceExchanges.length > 1 && (
              <select
                aria-label="Seleccionar cuenta Binance"
                value={activeBinance?.id || ''}
                onChange={(e) => setSelectedBinanceId(e.target.value)}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-white"
              >
                {binanceExchanges.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.label} ({b.mode === 'Paper' ? 'Testnet' : 'Live'})
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              disabled={binanceBusy}
              onClick={() => void handleSyncBinance()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 px-3.5 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${binanceBusy ? 'animate-spin' : ''}`} aria-hidden="true" />
              {binanceBusy ? 'Sincronizando...' : 'Sincronizar Saldos y Órdenes Binance'}
            </button>
          </div>
        </div>

        {binanceError && (
          <div className="px-5 py-3 text-xs text-rose-500 border-b border-slate-200 dark:border-slate-800">
            {binanceError}
          </div>
        )}

        {activeBinance && !binanceData && !binanceError && (
          <div className="p-6 text-xs text-slate-500 dark:text-slate-400">
            Pulsa &ldquo;Sincronizar Saldos y Órdenes Binance&rdquo; para consultar en directo tus balances Spot y órdenes abiertas en{' '}
            {activeBinance.mode === 'Paper' ? 'Binance Testnet' : 'Binance Live'}.
          </div>
        )}

        {binanceData && (
          <div className="p-5 space-y-5">
            <div>
              <div className="flex items-center justify-between mb-2">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Balances Spot ({binanceData.exchange.mode === 'Paper' ? 'Testnet Demo' : 'Real Live'})
                </h4>
                <span className="text-[11px] font-mono text-slate-400">
                  Actualizado: {formatDateTime(binanceData.exchange.lastSyncAt)}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
                {binanceData.balances.slice(0, 12).map((b) => (
                  <div
                    key={b.asset}
                    className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 p-3"
                  >
                    <div className="text-xs font-semibold text-slate-900 dark:text-white">{b.asset}</div>
                    <div className="mt-1 text-sm font-mono tabular-nums font-bold text-slate-900 dark:text-white">
                      {b.free.toLocaleString('en-US', { maximumFractionDigits: 6 })}
                    </div>
                    {b.locked > 0 && (
                      <div className="text-[11px] font-mono text-amber-500">
                        En orden: {b.locked.toLocaleString('en-US', { maximumFractionDigits: 6 })}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div>
              <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-2">
                Órdenes Abiertas en Binance ({binanceData.openOrders.length})
              </h4>
              {binanceData.openOrders.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  No hay órdenes Límite pendientes en el libro de Binance.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                        <th className="py-2 pr-3">ID Orden</th>
                        <th className="py-2 px-3">Par</th>
                        <th className="py-2 px-3">Lado</th>
                        <th className="py-2 px-3 text-right">Precio</th>
                        <th className="py-2 px-3 text-right">Cantidad</th>
                        <th className="py-2 pl-3 text-right">Acción</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800 font-mono tabular-nums">
                      {binanceData.openOrders.map((ord) => (
                        <tr key={ord.orderId}>
                          <td className="py-2 pr-3 text-slate-700 dark:text-slate-300">#{ord.orderId}</td>
                          <td className="py-2 px-3 font-semibold text-slate-900 dark:text-white">{ord.symbol}</td>
                          <td className={`py-2 px-3 font-semibold ${ord.side === 'BUY' ? 'text-emerald-500' : 'text-rose-500'}`}>
                            {ord.side} · {ord.type}
                          </td>
                          <td className="py-2 px-3 text-right">${ord.price.toFixed(2)}</td>
                          <td className="py-2 px-3 text-right">{ord.origQty}</td>
                          <td className="py-2 pl-3 text-right">
                            <button
                              type="button"
                              onClick={() => void handleCancelOrder(ord.symbol, ord.orderId)}
                              className="inline-flex items-center gap-1 rounded border border-rose-300 dark:border-rose-800 px-2 py-1 text-[11px] font-sans text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                            >
                              <Trash2 className="w-3 h-3" aria-hidden="true" />
                              Cancelar
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}
        </div>
      )}

      {/* Deposit / Withdraw Modal */}
      {fundsMode && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-label={fundsMode === 'DEPOSIT' ? 'Depositar capital' : 'Retirar capital'}
        >
          <form
            onSubmit={(e) => void handleSubmitFunds(e)}
            className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4 shadow-xl"
          >
            <h3 className="text-lg font-semibold text-slate-900 dark:text-white">
              {fundsMode === 'DEPOSIT' ? 'Depositar fondos en bóveda' : 'Retirar fondos de bóveda'}
            </h3>
            <div>
              <label
                htmlFor="funds-amount"
                className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
              >
                Monto en USD
              </label>
              <input
                id="funds-amount"
                type="number"
                step="any"
                min="1"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-mono tabular-nums text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label
                htmlFor="funds-notes"
                className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
              >
                Referencia / Nota (opcional)
              </label>
              <input
                id="funds-notes"
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Transferencia SPEI / ACH"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-white"
              />
            </div>
            {fundsError && <p className="text-xs text-rose-500">{fundsError}</p>}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setFundsMode(null)}
                className="rounded-lg border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="rounded-lg bg-emerald-600 hover:bg-emerald-700 px-4 py-2 text-xs font-semibold text-white"
              >
                Confirmar
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
