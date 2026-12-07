import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error instanceof Error ? error.message : 'Error inesperado en la interfaz.',
    };
  }

  componentDidCatch(error: unknown) {
    console.error('UI ErrorBoundary:', error);
  }

  private handleRecover = async () => {
    try {
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister()));
      }
      if (typeof caches !== 'undefined') {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
    } catch {
      // ignore cleanup errors
    }
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#0B0F17] text-slate-100 p-6">
          <div className="max-w-md w-full rounded-xl border border-rose-500/40 bg-[#111827] p-6 text-center space-y-4 shadow-2xl">
            <h1 className="text-lg font-bold text-white">Se detectó un fallo de visualización</h1>
            <p className="text-xs text-slate-300 leading-relaxed">
              {this.state.errorMessage || 'Ocurrió un error al renderizar la terminal.'}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => void this.handleRecover()}
                className="rounded-lg bg-emerald-600 hover:bg-emerald-700 px-4 py-2 text-xs font-semibold text-white"
              >
                Recargar Terminal
              </button>
              <button
                type="button"
                onClick={() => {
                  try {
                    for (let i = window.localStorage.length - 1; i >= 0; i -= 1) {
                      const k = window.localStorage.key(i);
                      if (k && k.startsWith('vertice_prefs_v1:')) {
                        window.localStorage.removeItem(k);
                      }
                    }
                  } catch {
                    // ignore
                  }
                  void this.handleRecover();
                }}
                className="rounded-lg border border-slate-700 hover:bg-slate-800 px-4 py-2 text-xs font-medium text-slate-200"
              >
                Restablecer preferencias y recargar
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
