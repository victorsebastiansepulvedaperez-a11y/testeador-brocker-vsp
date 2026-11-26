import React from 'react';
import { Bell, CheckCheck, X } from 'lucide-react';
import type { AppNotification } from '../lib/types';
import { formatDateTime } from '../utils/format';

interface NotificationsDrawerProps {
  open: boolean;
  notifications: AppNotification[];
  onClose: () => void;
  onMarkAllRead: () => Promise<void>;
  pushPermission?: 'default' | 'granted' | 'denied' | 'unsupported';
  pushBusy?: boolean;
  onEnablePush?: () => Promise<boolean>;
}

export const NotificationsDrawer: React.FC<NotificationsDrawerProps> = ({
  open,
  notifications,
  onClose,
  onMarkAllRead,
  pushPermission,
  pushBusy,
  onEnablePush,
}) => {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/50"
      role="dialog"
      aria-modal="true"
      aria-label="Centro de notificaciones"
    >
      <div className="w-full max-w-md h-full bg-white dark:bg-[#111827] border-l border-slate-200 dark:border-slate-800 flex flex-col shadow-2xl">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-emerald-500" aria-hidden="true" />
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              Notificaciones en Vivo
            </h3>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void onMarkAllRead()}
              className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400 hover:underline"
            >
              <CheckCheck className="w-3.5 h-3.5" aria-hidden="true" />
              Marcar leídas
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar notificaciones"
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {onEnablePush && pushPermission && pushPermission !== 'granted' && pushPermission !== 'unsupported' && (
          <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 flex items-center justify-between gap-3">
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Recibe señales de compra/venta aunque cambies de pestaña.
            </p>
            <button
              type="button"
              disabled={pushBusy}
              onClick={() => void onEnablePush()}
              className="rounded-md bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 px-3 py-1.5 text-[11px] font-semibold text-white whitespace-nowrap shrink-0"
            >
              {pushBusy ? 'Activando...' : 'Activar Push'}
            </button>
          </div>
        )}

        <div className="flex-1 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800">
          {notifications.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              No hay notificaciones pendientes.
            </div>
          ) : (
            notifications.map((n) => (
              <div
                key={n.id}
                className={`px-5 py-4 space-y-1 ${
                  !n.read ? 'bg-emerald-50/50 dark:bg-emerald-950/20' : ''
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-900 dark:text-white">
                    {n.title}
                  </span>
                  <span className="text-[11px] font-mono tabular-nums text-slate-500">
                    {formatDateTime(n.createdAt)}
                  </span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {n.message}
                </p>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
