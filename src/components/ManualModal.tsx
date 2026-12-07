import React from 'react';
import { BookOpen, CheckCircle2, Radar, RefreshCw, ShieldCheck, Wallet, X } from 'lucide-react';

interface ManualModalProps {
  open: boolean;
  onClose: () => void;
  hasCapitalConnected: boolean;
  onGoToSecurity: () => void;
  onGoToPortfolio: () => void;
}

export const ManualModal: React.FC<ManualModalProps> = ({
  open,
  onClose,
  hasCapitalConnected,
  onGoToSecurity,
  onGoToPortfolio,
}) => {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Manual del Software y Sincronización en Vivo"
    >
      <div className="w-full max-w-3xl max-h-[88vh] overflow-y-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-100 shadow-2xl">
        <div className="sticky top-0 z-10 flex items-center justify-between gap-4 px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#111827]/95 backdrop-blur">
          <div className="flex items-center gap-2.5">
            <BookOpen className="w-5 h-5 text-emerald-500 shrink-0" aria-hidden="true" />
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Manual de Operación y Sincronización en Tiempo Real
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Guía práctica para verificar tu cuenta conectada, comparar saldos en vivo y operar señales
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar manual"
            className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-6 text-xs sm:text-sm leading-relaxed">
          {/* Section 1: Where to see connected account & verify sync */}
          <section className="rounded-xl border border-emerald-500/30 bg-emerald-50/50 dark:bg-emerald-950/20 p-4 space-y-3">
            <div className="flex items-center gap-2 font-bold text-emerald-700 dark:text-emerald-300">
              <RefreshCw className="w-4 h-4 shrink-0" aria-hidden="true" />
              1. Cómo comprobar que tu cuenta está conectada y sincronizada en tiempo real
            </div>
            <p className="text-slate-700 dark:text-slate-300">
              Una vez que vinculas <strong>Capital.com (Demo o Real)</strong> en <strong>Seguridad y APIs</strong>, este software consulta tu cuenta oficial cada <strong>2 o 5 segundos</strong> (configurable en Terminal en Vivo) automáticamente.
            </p>
            <ul className="space-y-1.5 text-slate-700 dark:text-slate-300 list-disc list-inside">
              <li>
                <strong>En la barra superior (todas las pantallas):</strong> Verás el indicador{' '}
                <strong>Capital.com Demo/Real</strong> con tu <strong>Patrimonio</strong> y <strong>P&amp;L en vivo</strong>.
              </li>
              <li>
                <strong>En Terminal en Vivo → &ldquo;Cuenta Capital.com (Saldo Real Sincronizado)&rdquo;:</strong> Muestra exactamente tu <em>Balance Capital.com</em>,{' '}
                <em>Disponible para operar</em>, <em>Ganancia/Pérdida en vivo</em>, protecciones activas y el botón{' '}
                <strong>Cerrar / Cancelar Todas al Toque</strong> (sin balances ficticios ni simuladores paralelos).
              </li>
              <li>
                <strong>En Sala en Vivo · Una Divisa:</strong> Elige cualquier divisa para ver en directo su gráfico con zoom, todas sus mediciones técnicas (EMA, RSI, MACD, Bollinger, ATR, 5 temporalidades), noticias mundiales exclusivas de esa divisa, voz hablada en español y conversación en vivo sobre por qué comprar, vender o esperar.
              </li>
              <li>
                <strong>En Portafolio:</strong> Ves tus posiciones abiertas y órdenes pendientes reales de Capital.com (epic, tamaño, precio de entrada y P&amp;L) con botón individual y global para cerrarlas al instante.
              </li>
            </ul>
            <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/70 p-3 text-xs text-slate-600 dark:text-slate-300">
              <strong>Prueba rápida de sincronización:</strong> Abre la app o web oficial de <strong>Capital.com Demo</strong> en otra pestaña y compárala lado a lado con Vértice Bursátil. Si abres una operación aquí o allá, verás cómo el mismo <em>Balance</em>, <em>Disponible</em> y <em>P&amp;L</em> se actualizan en ambos sitios en 2 a 5 segundos.
            </div>
          </section>

          {/* Section 2: How to connect Capital.com */}
          <section className="space-y-2.5">
            <h3 className="font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0" aria-hidden="true" />
              2. Dónde conectar tu cuenta Capital.com (Demo primero, Real después)
            </h3>
            <ol className="space-y-1.5 text-slate-600 dark:text-slate-300 list-decimal list-inside">
              <li>
                Ve a la pestaña <strong>Seguridad y APIs</strong> → sección <strong>Integración API con Capital.com</strong>.
              </li>
              <li>
                Elige <strong>Capital.com</strong> y entorno <strong>Paper (Capital.com Demo)</strong>.
              </li>
              <li>
                Ingresa tu correo de Capital.com, la <strong>API Key</strong> y tu <strong>Contraseña de API</strong> (generada en Capital.com → <em>Ajustes &gt; Integraciones API</em>).
              </li>
              <li>
                Verifica que aparezca con estado <strong>Verificado</strong>. Desde ese momento la boleta seleccionará automáticamente tu cuenta Demo de Capital.com.
              </li>
            </ol>
          </section>

          {/* Section 3: How to read Radar, Favorites, Schedule & Dual SL */}
          <section className="space-y-2.5">
            <h3 className="font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Radar className="w-4 h-4 text-emerald-500 shrink-0" aria-hidden="true" />
              3. Favoritos, Horario 06:00–10:00 y Doble Stop-Loss en Take-Profit
            </h3>
            <ol className="space-y-1.5 text-slate-600 dark:text-slate-300 list-decimal list-inside">
              <li>
                <strong>Favoritos (★) y Refresco 2s / 5s:</strong> Pulsa la estrella en tus divisas preferidas (EUR/USD, GBP/USD, USD/JPY, Oro, etc.) para filtrar la vista solo con tus elegidas y alternar actualización cada <strong>2s o 5s</strong>.
              </li>
              <li>
                <strong>Horario de Operación (06:00 a 10:00 AM):</strong> El sistema bloquea nuevas aperturas fuera de tu franja horaria de mayor movimiento (puedes desactivarlo temporalmente cuando quieras hacer pruebas).
              </li>
              <li>
                <strong>Regla $1 USD + 2º Stop-Loss:</strong> Por defecto corta al ganar o perder <strong>$1 USD</strong>. Si desactivas la regla de $1 para buscar un Take-Profit mayor (ej. $20), al llegar al <strong>50% del objetivo</strong> (ej. +$10) se arma el <strong>2º Stop-Loss</strong> que cierra la posición si retrocede un <strong>10%</strong> desde ese máximo para asegurar ganancia.
              </li>
              <li>
                El <strong>Radar Automático</strong> analiza los 12 activos en vivo (EMA 20/50, RSI, MACD, Bollinger y ATR) y te permite ejecutar con un toque o pulsar <strong>Cerrar / Cancelar Todas</strong> en cualquier momento.
              </li>
            </ol>
          </section>

          {/* Section 4: Balance growth */}
          <section className="space-y-2.5">
            <h3 className="font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Wallet className="w-4 h-4 text-emerald-500 shrink-0" aria-hidden="true" />
              4. Cómo ves crecer tu dinero en Capital.com
            </h3>
            <p className="text-slate-600 dark:text-slate-300">
              Cada movimiento del precio cambia tu <strong>P&amp;L abierto</strong> en tiempo real tanto en el panel <strong>Cuenta Capital.com</strong> como en <strong>Portafolio</strong>. Al cerrar una posición con ganancia (manualmente, por corte de $1, por Trailing Stop 50% o por Take-Profit en Capital.com), ese resultado pasa directo a tu <strong>Balance</strong> y <strong>Disponible</strong> en Capital.com, quedando registrado en <strong>Historial</strong>.
            </p>
          </section>
        </div>

        <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 bg-slate-50 dark:bg-slate-900/50">
          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <CheckCircle2
              className={`w-4 h-4 ${hasCapitalConnected ? 'text-emerald-500' : 'text-slate-400'}`}
              aria-hidden="true"
            />
            {hasCapitalConnected
              ? 'Cuenta Capital.com conectada y sincronizándose en vivo.'
              : 'Aún no conectas Capital.com Demo en esta sesión.'}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {!hasCapitalConnected ? (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onGoToSecurity();
                }}
                className="rounded-lg bg-emerald-600 hover:bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white"
              >
                Ir a Conectar Capital.com
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onGoToPortfolio();
                }}
                className="rounded-lg bg-emerald-600 hover:bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white"
              >
                Ver Saldo en Portafolio
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200"
            >
              Entendido
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
