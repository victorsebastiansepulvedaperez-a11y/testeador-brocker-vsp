import React, { useState } from 'react';
import { Fingerprint, KeyRound, Lock, ShieldCheck } from 'lucide-react';
import type { UserSecurityProfile } from '../lib/types';

interface VaultLockGateProps {
  user: UserSecurityProfile;
  onUnlock: (payload: {
    method: 'totp' | 'biometric' | 'password' | 'quick';
    code?: string;
    password?: string;
    credentialId?: string;
  }) => Promise<void>;
  onSwitchToDemo?: () => Promise<void>;
}

export const VaultLockGate: React.FC<VaultLockGateProps> = ({
  user,
  onUnlock,
  onSwitchToDemo,
}) => {
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const hasStrictAuth = user.twoFactorEnabled || user.biometricEnabled || !user.isDemo;

  const triggerUnlock = async (
    method: 'totp' | 'biometric' | 'password' | 'quick',
    extra?: { code?: string; password?: string; credentialId?: string },
  ) => {
    setError(null);
    setBusy(true);
    try {
      await onUnlock({ method, ...extra });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Verificación fallida.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/90 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Bóveda Bloqueada"
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-[#111827] p-6 space-y-5 text-slate-100 shadow-2xl">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
            <Lock className="w-5 h-5" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-white">Bóveda Protegida</h2>
            <p className="text-xs text-slate-400">{user.email}</p>
          </div>
        </div>

        <p className="text-xs text-slate-300 leading-relaxed">
          Tus activos y claves API de exchanges permanecen bloqueados. Verifica tu identidad para reanudar operaciones.
        </p>

        {user.biometricEnabled && user.passkeys.length > 0 && (
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void triggerUnlock('biometric', { credentialId: user.passkeys[0].id })
            }
            className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 py-2.5 text-sm font-semibold text-white"
          >
            <Fingerprint className="w-4 h-4" aria-hidden="true" />
            Desbloquear con Biometría ({user.passkeys[0].label})
          </button>
        )}

        {user.twoFactorEnabled && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void triggerUnlock('totp', { code });
            }}
            className="space-y-2.5"
          >
            <label htmlFor="unlock-totp" className="block text-xs font-medium text-slate-300">
              Código 2FA de 6 dígitos
            </label>
            <div className="flex gap-2">
              <input
                id="unlock-totp"
                type="text"
                inputMode="numeric"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="000000"
                className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm font-mono tabular-nums text-white"
              />
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-700 hover:bg-slate-600 px-4 py-2 text-xs font-semibold text-white"
              >
                <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
                Verificar
              </button>
            </div>
          </form>
        )}

        {!user.isDemo && !user.twoFactorEnabled && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void triggerUnlock('password', { password });
            }}
            className="space-y-2.5"
          >
            <label htmlFor="unlock-pass" className="block text-xs font-medium text-slate-300">
              Contraseña de tu cuenta
            </label>
            <div className="flex gap-2">
              <input
                id="unlock-pass"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white"
              />
              <button
                type="submit"
                disabled={busy}
                className="rounded-lg bg-emerald-600 hover:bg-emerald-700 px-4 py-2 text-xs font-semibold text-white"
              >
                Desbloquear
              </button>
            </div>
          </form>
        )}

        {!hasStrictAuth && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void triggerUnlock('quick')}
            className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 py-2.5 text-sm font-semibold text-white"
          >
            <ShieldCheck className="w-4 h-4" aria-hidden="true" />
            Desbloquear Sesión Demo
          </button>
        )}

        {error && <p className="text-xs text-rose-400">{error}</p>}

        {!user.isDemo && onSwitchToDemo && (
          <div className="pt-3 border-t border-slate-800 flex items-center justify-between gap-2 text-xs">
            <span className="text-slate-400">¿Olvidaste tu contraseña?</span>
            <button
              type="button"
              disabled={busy}
              onClick={() => void onSwitchToDemo()}
              className="font-semibold text-emerald-400 hover:text-emerald-300 underline underline-offset-2"
            >
              Volver a Sesión Demo
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
