import React, { useState } from 'react';
import { Eye, EyeOff, KeyRound, Lock, ShieldCheck } from 'lucide-react';

interface LoginGateProps {
  needsSetup: boolean;
  envControlled?: boolean;
  isServerless?: boolean;
  onLogin: (email: string, password: string, totpCode?: string) => Promise<{ requires2FA?: boolean }>;
  onSetup: (email: string, password: string) => Promise<void>;
}

export const LoginGate: React.FC<LoginGateProps> = ({
  needsSetup,
  envControlled = false,
  isServerless = false,
  onLogin,
  onSetup,
}) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [requires2FA, setRequires2FA] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const cleanEmail = email.trim();
    if (!cleanEmail) {
      setError('Ingresa tu correo de usuario.');
      return;
    }

    if (needsSetup) {
      if (password.length < 8) {
        setError('La contraseña debe tener al menos 8 caracteres.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Las contraseñas no coinciden.');
        return;
      }
    } else if (!password) {
      setError('Ingresa tu contraseña.');
      return;
    }

    setBusy(true);
    try {
      if (needsSetup) {
        await onSetup(cleanEmail, password);
      } else {
        const res = await onLogin(cleanEmail, password, requires2FA ? totpCode : undefined);
        if (res.requires2FA) {
          setRequires2FA(true);
        }
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'No se pudo iniciar sesión.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0B0F17] text-slate-100 flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-[#111827] p-6 sm:p-8 shadow-2xl space-y-6">
        <div className="flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shrink-0">
            {needsSetup ? (
              <ShieldCheck className="w-5 h-5" aria-hidden="true" />
            ) : (
              <Lock className="w-5 h-5" aria-hidden="true" />
            )}
          </div>
          <div>
            <h1 className="font-display text-xl font-bold tracking-tight text-white">
              Vértice Bursátil
            </h1>
            <p className="text-xs text-slate-400">
              {needsSetup
                ? 'Configuración inicial de acceso privado'
                : 'Acceso protegido a terminal y bóveda'}
            </p>
          </div>
        </div>

        <p className="text-xs text-slate-300 leading-relaxed">
          {needsSetup
            ? 'Define el usuario (correo) y contraseña que exigirá la plataforma al abrirse. También puedes fijarlos en las variables APP_LOGIN_EMAIL y APP_LOGIN_PASSWORD del servidor.'
            : 'Ingresa tu usuario y contraseña para desbloquear el terminal en vivo, tu portafolio y tus brokers conectados.'}
        </p>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div>
            <label
              htmlFor="login-email"
              className="block text-xs font-medium text-slate-300 mb-1.5"
            >
              Usuario (correo electrónico)
            </label>
            <div className="relative">
              <input
                id="login-email"
                type="email"
                autoComplete="email"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                required
                autoFocus
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="usuario@correo.com"
                className="w-full rounded-lg border border-slate-700 bg-slate-900 pl-3 pr-9 py-2.5 text-xs sm:text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-500 [&:-webkit-autofill]:shadow-[inset_0_0_0_1000px_#0f172a] [&:-webkit-autofill]:[-webkit-text-fill-color:#ffffff]"
              />
              {email && (
                <button
                  type="button"
                  aria-label="Limpiar correo"
                  onClick={() => setEmail('')}
                  className="absolute inset-y-0 right-0 px-2.5 flex items-center text-slate-400 hover:text-slate-200 text-xs"
                >
                  ✕
                </button>
              )}
            </div>
          </div>

          <div>
            <label
              htmlFor="login-password"
              className="block text-xs font-medium text-slate-300 mb-1.5"
            >
              Contraseña
            </label>
            <div className="relative">
              <input
                id="login-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete={needsSetup ? 'new-password' : 'current-password'}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full rounded-lg border border-slate-700 bg-slate-900 pl-3 pr-10 py-2.5 text-[13px] text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-500 [&:-webkit-autofill]:shadow-[inset_0_0_0_1000px_#0f172a] [&:-webkit-autofill]:[-webkit-text-fill-color:#ffffff]"
              />
              <button
                type="button"
                aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                onClick={() => setShowPassword((v) => !v)}
                className="absolute inset-y-0 right-0 px-3 flex items-center text-slate-400 hover:text-slate-200"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {needsSetup && (
            <div>
              <label
                htmlFor="login-confirm-password"
                className="block text-xs font-medium text-slate-300 mb-1.5"
              >
                Confirmar contraseña
              </label>
              <input
                id="login-confirm-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                required
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2.5 text-[13px] text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-500 [&:-webkit-autofill]:shadow-[inset_0_0_0_1000px_#0f172a] [&:-webkit-autofill]:[-webkit-text-fill-color:#ffffff]"
              />
            </div>
          )}

          {!needsSetup && requires2FA && (
            <div>
              <label
                htmlFor="login-totp"
                className="block text-xs font-medium text-slate-300 mb-1.5"
              >
                Código 2FA (6 dígitos)
              </label>
              <div className="relative">
                <input
                  id="login-totp"
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value)}
                  placeholder="000000"
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 pl-9 pr-3.5 py-2.5 text-sm font-mono tabular-nums text-white focus:outline-none focus:border-emerald-500"
                />
                <KeyRound
                  className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
                  aria-hidden="true"
                />
              </div>
            </div>
          )}

          {error && (
            <div role="alert" className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-lg px-3 py-2 space-y-1">
              <p className="font-medium text-rose-400">{error}</p>
              {isServerless && !envControlled && !needsSetup && (
                <p className="text-[11px] text-slate-300 leading-relaxed">
                  Las variables <span className="font-mono text-white">APP_LOGIN_EMAIL</span> y{' '}
                  <span className="font-mono text-white">APP_LOGIN_PASSWORD</span> aún no están activas en Vercel (se está usando una clave temporal en memoria). Agrégalas en Vercel → Settings → Environment Variables (Production) y vuelve a desplegar (Redeploy).
                </p>
              )}
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 py-2.5 text-sm font-semibold text-white transition-colors"
          >
            {busy
              ? 'Verificando...'
              : needsSetup
                ? 'Guardar Acceso y Entrar'
                : requires2FA
                  ? 'Verificar Código y Entrar'
                  : 'Iniciar Sesión'}
          </button>
        </form>
      </div>
    </div>
  );
};
