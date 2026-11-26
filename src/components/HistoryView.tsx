import React, { useMemo, useState } from 'react';
import { Download, History, RotateCcw } from 'lucide-react';
import type { Transaction } from '../lib/types';
import { formatCurrency, formatDateTime, formatPrice } from '../utils/format';

interface HistoryViewProps {
  transactions: Transaction[];
}

export const HistoryView: React.FC<HistoryViewProps> = ({ transactions }) => {
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'ALL' | Transaction['type']>('ALL');
  const [symbolFilter, setSymbolFilter] = useState('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const availableSymbols = useMemo(
    () => Array.from(new Set(transactions.map((t) => t.symbol))).sort(),
    [transactions],
  );

  const filtered = useMemo(() => {
    const fromMs = dateFrom ? new Date(`${dateFrom}T00:00:00`).getTime() : null;
    const toMs = dateTo ? new Date(`${dateTo}T23:59:59`).getTime() : null;

    return transactions.filter((tx) => {
      if (typeFilter !== 'ALL' && tx.type !== typeFilter) return false;
      if (symbolFilter !== 'ALL' && tx.symbol !== symbolFilter) return false;
      if (fromMs !== null && tx.timestamp < fromMs) return false;
      if (toMs !== null && tx.timestamp > toMs) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        return (
          tx.id.toLowerCase().includes(q) ||
          tx.symbol.toLowerCase().includes(q) ||
          tx.exchange.toLowerCase().includes(q) ||
          tx.notes.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [transactions, typeFilter, symbolFilter, dateFrom, dateTo, search]);

  const resetFilters = () => {
    setSearch('');
    setTypeFilter('ALL');
    setSymbolFilter('ALL');
    setDateFrom('');
    setDateTo('');
  };

  const handleExportCsv = () => {
    const headers = ['ID', 'Fecha', 'Tipo', 'Orden', 'Activo', 'Cantidad', 'Precio', 'Total', 'Comisión', 'Exchange', 'Notas'];
    const rows = filtered.map((t) => [
      t.id,
      new Date(t.timestamp).toISOString(),
      t.type,
      t.orderType,
      t.symbol,
      t.quantity,
      t.price,
      t.total,
      t.fee,
      `"${t.exchange.replace(/"/g, '""')}"`,
      `"${t.notes.replace(/"/g, '""')}"`,
    ]);
    const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `historial_vertice_${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      {/* Advanced Multi-Filter Toolbar */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end">
          <div className="lg:col-span-2">
            <label
              htmlFor="tx-search"
              className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
            >
              Búsqueda rápida
            </label>
            <input
              id="tx-search"
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ID, activo, exchange o nota..."
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white"
            />
          </div>

          <div>
            <label
              htmlFor="tx-type"
              className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
            >
              Tipo de operación
            </label>
            <select
              id="tx-type"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as 'ALL' | Transaction['type'])}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white"
            >
              <option value="ALL">Todos</option>
              <option value="COMPRA">Compra</option>
              <option value="VENTA">Venta</option>
              <option value="DEPÓSITO">Depósito</option>
              <option value="RETIRO">Retiro</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="tx-symbol"
              className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
            >
              Activo
            </label>
            <select
              id="tx-symbol"
              value={symbolFilter}
              onChange={(e) => setSymbolFilter(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white"
            >
              <option value="ALL">Todos</option>
              {availableSymbols.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="tx-from"
              className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
            >
              Desde
            </label>
            <input
              id="tx-from"
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 text-xs text-slate-900 dark:text-white"
            />
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              Limpiar
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 px-3 py-2 text-xs font-semibold text-white whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              CSV
            </button>
          </div>
        </div>
      </div>

      {/* Ledger Table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h3 className="text-base font-semibold text-slate-900 dark:text-white">
            Historial de Transacciones ({filtered.length})
          </h3>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Registro auditado e inmutable
          </span>
        </div>

        {filtered.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <History className="w-8 h-8 mx-auto text-slate-400" aria-hidden="true" />
            <p className="text-sm text-slate-500">
              No se encontraron transacciones con los filtros seleccionados.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-4">ID / Fecha</th>
                  <th className="py-3 px-4">Tipo</th>
                  <th className="py-3 px-4">Activo</th>
                  <th className="py-3 px-4 text-right">Cantidad</th>
                  <th className="py-3 px-4 text-right">Precio</th>
                  <th className="py-3 px-4 text-right">Total</th>
                  <th className="py-3 px-4">Broker / Notas</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {filtered.map((tx) => (
                  <tr key={tx.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
                    <td className="py-3 px-4">
                      <div className="font-mono font-semibold text-slate-900 dark:text-white">
                        {tx.id}
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {formatDateTime(tx.timestamp)}
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className={`font-semibold ${
                          tx.type === 'COMPRA' || tx.type === 'DEPÓSITO'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {tx.type}
                      </span>
                      <div className="text-[11px] text-slate-500">{tx.orderType}</div>
                    </td>
                    <td className="py-3 px-4 font-semibold text-slate-900 dark:text-white">
                      {tx.symbol}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {tx.quantity}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      ${formatPrice(tx.price, 2)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                      {formatCurrency(tx.total)}
                      {typeof tx.pnl === 'number' && (
                        <div
                          className={`text-[11px] font-normal ${
                            tx.pnl >= 0 ? 'text-emerald-500' : 'text-rose-500'
                          }`}
                        >
                          P&amp;L: {formatCurrency(tx.pnl)}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-800 dark:text-slate-200">
                        {tx.exchange}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {tx.notes}
                      </div>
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
