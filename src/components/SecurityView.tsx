import React, { useState } from 'react';
import {
  CheckCircle2,
  Fingerprint,
  KeyRound,
  Laptop,
  Lock,
  Plus,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Trash2,
  UserCheck,
} from 'lucide-react';
import type {
  DeviceSession,
  ExchangeConnection,
  UserSecurityProfile,
} from '../lib/types';
import { formatDateTime } from '../utils/format';

interface SecurityViewProps {
  user: UserSecurityProfile;
  exchanges: ExchangeConnection[];
  devices: DeviceSession[];
  wsConnected: boolean;
  isServerless?: boolean;
  onLockVault: () => Promise<void>;
  onSetup2FA: () => Promise<{ secret: string; otpauthUri: string; qrDataUrl: string }>;
  onEnable2FA: (code: string) => Promise<void>;
  onDisable2FA: (code: string) => Promise<void>;
  onRegisterBiometric: (label: string) => Promise<void>;
  onDeleteBiometric: (id: string) => Promise<void>;
  onAddExchange: (payload: {
    provider: ExchangeConnection['provider'];
    label: string;
    mode: 'Live' | 'Paper';
    apiKey: string;
    apiSecret: string;
    identifier?: string;
  }) => Promise<string | undefined>;
  onTestExchange: (id: string) => Promise<string>;
  onDeleteExchange: (id: string) => Promise<void>;
  onRegisterAccount: (email: string, displayName: string, password: string) => Promise<void>;
  onLoginAccount: (email: string, password: string, totpCode?: string) => Promise<{ requires2FA?: boolean }>;
  onSwitchToDemo: () => Promise<void>;
}

const AVATAR_SRC = '/src/assets/images/avatar_trader_profile_1795646377144.jpg';

export const SecurityView: React.FC<SecurityViewProps> = ({
  user,
  exchanges,
  devices,
  wsConnected,
  isServerless = false,
  onLockVault,
  onSetup2FA,
  onEnable2FA,
  onDisable2FA,
  onRegisterBiometric,
  onDeleteBiometric,
  onAddExchange,
  onTestExchange,
  onDeleteExchange,
  onRegisterAccount,
  onLoginAccount,
  onSwitchToDemo,
}) => {
  const [avatarError, setAvatarError] = useState(false);

  // 2FA state
  const [totpSetup, setTotpSetup] = useState<{
    secret: string;
    otpauthUri: string;
    qrDataUrl: string;
  } | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [disableCode, setDisableCode] = useState('');
  const [twoFaMsg, setTwoFaMsg] = useState<string | null>(null);
  const [twoFaErr, setTwoFaErr] = useState<string | null>(null);

  // Biometric state
  const [bioLabel, setBioLabel] = useState('Huella / FaceID Dispositivo');
  const [bioMsg, setBioMsg] = useState<string | null>(null);
  const [bioErr, setBioErr] = useState<string | null>(null);

  // Exchange Connector state
  const [provider, setProvider] = useState<ExchangeConnection['provider']>('Capital.com');
  const [exLabel, setExLabel] = useState('');
  const [exMode, setExMode] = useState<'Paper' | 'Live'>('Paper');
  const [exIdentifier, setExIdentifier] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [apiSecret, setApiSecret] = useState('');
  const [exMsg, setExMsg] = useState<string | null>(null);
  const [exErr, setExErr] = useState<string | null>(null);

  // Personal Account Auth state
  const [authTab, setAuthTab] = useState<'register' | 'login'>('register');
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [loginTotp, setLoginTotp] = useState('');
  const [needsLogin2FA, setNeedsLogin2FA] = useState(false);
  const [authMsg, setAuthMsg] = useState<string | null>(null);
  const [authErr, setAuthErr] = useState<string | null>(null);

  const handleStart2FASetup = async () => {
    setTwoFaErr(null);
    setTwoFaMsg(null);
    try {
      const data = await onSetup2FA();
      setTotpSetup(data);
    } catch (err: unknown) {
      setTwoFaErr(err instanceof Error ? err.message : 'Error al iniciar 2FA.');
    }
  };

  const handleVerifyEnable2FA = async (e: React.FormEvent) => {
    e.preventDefault();
    setTwoFaErr(null);
    try {
      await onEnable2FA(totpCode);
      setTotpSetup(null);
      setTotpCode('');
      setTwoFaMsg('Autenticación de dos factores (2FA) activada correctamente.');
    } catch (err: unknown) {
      setTwoFaErr(err instanceof Error ? err.message : 'Código 2FA inválido.');
    }
  };

  const handleDisable2FA = async (e: React.FormEvent) => {
    e.preventDefault();
    setTwoFaErr(null);
    try {
      await onDisable2FA(disableCode);
      setDisableCode('');
      setTwoFaMsg('Autenticación 2FA desactivada.');
    } catch (err: unknown) {
      setTwoFaErr(err instanceof Error ? err.message : 'No se pudo desactivar 2FA.');
    }
  };

  const handleRegisterBiometric = async (e: React.FormEvent) => {
    e.preventDefault();
    setBioErr(null);
    setBioMsg(null);
    try {
      await onRegisterBiometric(bioLabel);
      setBioMsg('Llave biométrica registrada y vinculada a tu bóveda.');
    } catch (err: unknown) {
      setBioErr(err instanceof Error ? err.message : 'No se pudo registrar biometría.');
    }
  };

  const handleAddExchange = async (e: React.FormEvent) => {
    e.preventDefault();
    setExErr(null);
    setExMsg(null);
    try {
      const msg = await onAddExchange({
        provider,
        label: exLabel || `${provider} ${exMode === 'Paper' ? 'Demo' : 'Real'}`,
        mode: exMode,
        apiKey,
        apiSecret,
        identifier: provider === 'Capital.com' ? exIdentifier : undefined,
      });
      setApiKey('');
      setApiSecret('');
      setExIdentifier('');
      setExLabel('');
      setExMsg(msg || `API de ${provider} cifrada con AES-256-GCM y vinculada.`);
    } catch (err: unknown) {
      setExErr(err instanceof Error ? err.message : 'Error al conectar exchange.');
    }
  };

  const handleAccountSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthErr(null);
    setAuthMsg(null);
    try {
      if (authTab === 'register') {
        await onRegisterAccount(email, displayName, password);
        setAuthMsg('Cuenta personal segura creada y sincronizada.');
        setPassword('');
      } else {
        const res = await onLoginAccount(email, password, needsLogin2FA ? loginTotp : undefined);
        if (res.requires2FA) {
          setNeedsLogin2FA(true);
          return;
        }
        setAuthMsg('Sesión personal iniciada.');
        setPassword('');
        setLoginTotp('');
        setNeedsLogin2FA(false);
      }
    } catch (err: unknown) {
      setAuthErr(err instanceof Error ? err.message : 'Error de autenticación.');
    }
  };

  return (
    <div className="space-y-6">
      {/* Account Profile & Vault Status Banner */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          {!avatarError ? (
            <img
              src={AVATAR_SRC}
              alt={user.displayName}
              referrerPolicy="no-referrer"
              onError={() => setAvatarError(true)}
              className="w-14 h-14 rounded-full object-cover border border-slate-200 dark:border-slate-700 shrink-0"
            />
          ) : (
            <div className="w-14 h-14 rounded-full bg-emerald-600/15 border border-emerald-500/30 flex items-center justify-center text-emerald-500 font-bold text-lg shrink-0">
              {user.displayName.slice(0, 2).toUpperCase()}
            </div>
          )}

          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">{user.displayName}</h2>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                {user.isDemo ? 'Entorno Sandbox Demo' : 'Cuenta Personal Verificada'}
              </span>
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {user.email} · Cifrado AES-256-GCM · 2FA {user.twoFactorEnabled ? 'Activo' : 'Inactivo'} · Biometría{' '}
              {user.biometricEnabled ? 'Activa' : 'Inactiva'}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!user.isDemo && (
            <button
              type="button"
              onClick={() => void onSwitchToDemo()}
              className="rounded-lg border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              Volver a Demo
            </button>
          )}
          <button
            type="button"
            onClick={() => void onLockVault()}
            className="inline-flex items-center gap-2 rounded-lg bg-slate-900 dark:bg-emerald-600 hover:opacity-90 px-4 py-2 text-xs font-semibold text-white transition-opacity"
          >
            <Lock className="w-3.5 h-3.5" aria-hidden="true" />
            Bloquear Bóveda
          </button>
        </div>
      </div>

      {/* 2FA + Biometric Auth Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* TOTP 2FA Panel */}
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-emerald-500" aria-hidden="true" />
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                Autenticación de Dos Factores (2FA)
              </h3>
            </div>
            <span
              className={`text-xs font-semibold ${
                user.twoFactorEnabled
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-amber-600 dark:text-amber-400'
              }`}
            >
              {user.twoFactorEnabled ? 'Protegido (TOTP)' : 'No configurado'}
            </span>
          </div>

          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            Protege retiros, conexiones de exchanges y desbloqueo de bóveda con códigos dinámicos de 6 dígitos compatibles con Google Authenticator o Authy.
          </p>

          {!user.twoFactorEnabled && !totpSetup && (
            <button
              type="button"
              onClick={() => void handleStart2FASetup()}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 px-4 py-2 text-xs font-semibold text-white transition-colors"
            >
              <ShieldCheck className="w-4 h-4" aria-hidden="true" />
              Configurar 2FA TOTP
            </button>
          )}

          {totpSetup && !user.twoFactorEnabled && (
            <form onSubmit={(e) => void handleVerifyEnable2FA(e)} className="space-y-4 pt-2">
              <div className="flex flex-col sm:flex-row items-center gap-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-4">
                <img
                  src={totpSetup.qrDataUrl}
                  alt="Código QR 2FA"
                  className="w-32 h-32 rounded-lg bg-white p-1 shrink-0"
                />
                <div className="space-y-2 text-xs">
                  <p className="font-medium text-slate-900 dark:text-white">
                    Escanea este código QR o ingresa la clave manual en tu app autenticadora:
                  </p>
                  <code className="block rounded bg-slate-200 dark:bg-slate-800 px-2.5 py-1.5 font-mono text-[11px] break-all text-slate-900 dark:text-emerald-300">
                    {totpSetup.secret}
                  </code>
                </div>
              </div>

              <div className="flex items-end gap-2">
                <div className="flex-1">
                  <label
                    htmlFor="totp-verify"
                    className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
                  >
                    Código de verificación (6 dígitos)
                  </label>
                  <input
                    id="totp-verify"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value)}
                    placeholder="123456"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-mono tabular-nums text-slate-900 dark:text-white"
                  />
                </div>
                <button
                  type="submit"
                  className="rounded-lg bg-emerald-600 hover:bg-emerald-700 px-4 py-2 text-xs font-semibold text-white"
                >
                  Activar 2FA
                </button>
              </div>
            </form>
          )}

          {user.twoFactorEnabled && (
            <form onSubmit={(e) => void handleDisable2FA(e)} className="flex items-end gap-2 pt-2">
              <div className="flex-1">
                <label
                  htmlFor="totp-disable"
                  className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
                >
                  Ingresa código TOTP actual para desactivar
                </label>
                <input
                  id="totp-disable"
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={disableCode}
                  onChange={(e) => setDisableCode(e.target.value)}
                  placeholder="000000"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono tabular-nums text-slate-900 dark:text-white"
                />
              </div>
              <button
                type="submit"
                className="rounded-lg border border-rose-300 dark:border-rose-800 px-3.5 py-2 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30"
              >
                Desactivar
              </button>
            </form>
          )}

          {twoFaMsg && (
            <p className="text-xs text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
              {twoFaMsg}
            </p>
          )}
          {twoFaErr && <p className="text-xs text-rose-500">{twoFaErr}</p>}
        </section>

        {/* Biometric WebAuthn Panel */}
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Fingerprint className="w-4 h-4 text-emerald-500" aria-hidden="true" />
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                Autenticación Biométrica (Passkey)
              </h3>
            </div>
            <span
              className={`text-xs font-semibold ${
                user.biometricEnabled
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {user.passkeys.length} registrada(s)
            </span>
          </div>

          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            Registra FaceID, TouchID o huella dactilar mediante WebAuthn para desbloquear tu bóveda y aprobar órdenes críticas sin exponer contraseñas.
          </p>

          <form onSubmit={(e) => void handleRegisterBiometric(e)} className="flex items-end gap-2">
            <div className="flex-1">
              <label
                htmlFor="bio-label"
                className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
              >
                Nombre del dispositivo biométrico
              </label>
              <input
                id="bio-label"
                type="text"
                value={bioLabel}
                onChange={(e) => setBioLabel(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white"
              />
            </div>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 px-4 py-2 text-xs font-semibold text-white whitespace-nowrap"
            >
              <Fingerprint className="w-3.5 h-3.5" aria-hidden="true" />
              Registrar Biometría
            </button>
          </form>

          {user.passkeys.length > 0 && (
            <div className="divide-y divide-slate-200 dark:divide-slate-800 border-t border-slate-200 dark:border-slate-800 pt-2">
              {user.passkeys.map((pk) => (
                <div key={pk.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                  <div>
                    <div className="font-medium text-slate-900 dark:text-white">{pk.label}</div>
                    <div className="text-[11px] font-mono text-slate-500">
                      Creada: {formatDateTime(pk.createdAt)}
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-label={`Eliminar llave ${pk.label}`}
                    onClick={() => void onDeleteBiometric(pk.id)}
                    className="rounded-md p-1.5 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {bioMsg && <p className="text-xs text-emerald-600 dark:text-emerald-400">{bioMsg}</p>}
          {bioErr && <p className="text-xs text-rose-500">{bioErr}</p>}
        </section>
      </div>

      {/* External Exchange API Connectors */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              Integración API con Exchanges y Brokers Externos
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Las claves API se cifran en el servidor con AES-256-GCM y nunca se devuelven al navegador en texto plano.
            </p>
          </div>
        </div>

        {/* Step-by-step Capital.com Demo -> Live Guide */}
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-4 space-y-2 text-xs">
          <div className="font-semibold text-slate-900 dark:text-white">
            Cómo conectar Capital.com Demo primero y luego pasar a Real:
          </div>
          <ol className="list-decimal list-inside space-y-1 text-slate-600 dark:text-slate-300">
            <li>
              En tu cuenta de <strong>Capital.com</strong>, activa la verificación 2FA y ve a{' '}
              <span className="font-mono text-emerald-600 dark:text-emerald-400">Ajustes &gt; Integraciones API</span> para generar una{' '}
              <strong>API Key</strong> y definir tu <strong>Contraseña personalizada de API</strong>.
            </li>
            <li>
              Ingresa tu correo de Capital.com, la API Key y esa contraseña de API en el formulario inferior seleccionando{' '}
              <strong>Paper (Capital.com Demo)</strong>. El servidor iniciará sesión segura en{' '}
              <span className="font-mono">demo-api-capital.backend-capital.com</span> con tu saldo virtual Demo.
            </li>
            <li>
              Cuando estés listo para operar con capital real, cambia el entorno a{' '}
              <strong>Live (Dinero Real)</strong> y opera acciones, índices, divisas, oro y cripto directo en{' '}
              <span className="font-mono">api-capital.backend-capital.com</span>.
            </li>
          </ol>
        </div>

        <form onSubmit={(e) => void handleAddExchange(e)} className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-6 gap-3 items-end">
          <div>
            <label
              htmlFor="ex-provider"
              className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
            >
              Plataforma
            </label>
            <select
              id="ex-provider"
              value={provider}
              onChange={(e) => setProvider(e.target.value as ExchangeConnection['provider'])}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white"
            >
              <option value="Capital.com">Capital.com</option>
              <option value="Binance">Binance</option>
              <option value="Interactive Brokers">Interactive Brokers</option>
              <option value="Alpaca">Alpaca</option>
              <option value="Coinbase Pro">Coinbase Pro</option>
              <option value="Kraken">Kraken</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="ex-mode"
              className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
            >
              Entorno
            </label>
            <select
              id="ex-mode"
              value={exMode}
              onChange={(e) => setExMode(e.target.value as 'Paper' | 'Live')}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white"
            >
              <option value="Paper">
                {provider === 'Capital.com'
                  ? 'Paper (Capital.com Demo)'
                  : provider === 'Binance'
                    ? 'Paper (Binance Testnet Demo)'
                    : 'Paper (Demo)'}
              </option>
              <option value="Live">Live (Dinero Real)</option>
            </select>
          </div>

          {provider === 'Capital.com' ? (
            <div>
              <label
                htmlFor="ex-identifier"
                className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
              >
                Correo Capital.com
              </label>
              <input
                id="ex-identifier"
                type="email"
                value={exIdentifier}
                onChange={(e) => setExIdentifier(e.target.value)}
                placeholder="tu@correo.com"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white"
              />
            </div>
          ) : (
            <div>
              <label
                htmlFor="ex-label"
                className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
              >
                Etiqueta
              </label>
              <input
                id="ex-label"
                type="text"
                value={exLabel}
                onChange={(e) => setExLabel(e.target.value)}
                placeholder="Ej. Cuenta Principal"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white"
              />
            </div>
          )}

          <div>
            <label
              htmlFor="ex-key"
              className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
            >
              API Key
            </label>
            <input
              id="ex-key"
              type="text"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="Ingresa API Key"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-white"
            />
          </div>

          <div>
            <label
              htmlFor="ex-secret"
              className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
            >
              {provider === 'Capital.com' ? 'Contraseña de API' : 'API Secret'}
            </label>
            <input
              id="ex-secret"
              type="password"
              value={apiSecret}
              onChange={(e) => setApiSecret(e.target.value)}
              placeholder={provider === 'Capital.com' ? 'Contraseña API' : 'Ingresa Secret'}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-white"
            />
          </div>

          <button
            type="submit"
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 px-4 py-2 text-xs font-semibold text-white whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            Conectar API
          </button>
        </form>

        {exMsg && <p className="text-xs text-emerald-600 dark:text-emerald-400">{exMsg}</p>}
        {exErr && <p className="text-xs text-rose-500">{exErr}</p>}

        <div className="divide-y divide-slate-200 dark:divide-slate-800">
          {exchanges.map((ex) => (
            <div
              key={ex.id}
              className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
            >
              <div>
                <div className="font-semibold text-slate-900 dark:text-white">
                  {ex.label} · {ex.provider} ({ex.mode})
                </div>
                <div className="font-mono text-slate-500 dark:text-slate-400">
                  Clave: {ex.maskedKey} · Estado: {ex.status} · Sincronizado: {formatDateTime(ex.lastSyncAt)}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    void onTestExchange(ex.id).then((m) => setExMsg(m)).catch((err) => setExErr(err.message))
                  }
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <RefreshCw className="w-3 h-3" aria-hidden="true" />
                  Verificar
                </button>
                <button
                  type="button"
                  aria-label={`Desconectar ${ex.label}`}
                  onClick={() => void onDeleteExchange(ex.id)}
                  className="inline-flex items-center gap-1 rounded-md border border-rose-200 dark:border-rose-900/60 px-2.5 py-1.5 font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                >
                  <Trash2 className="w-3 h-3" aria-hidden="true" />
                  Revocar
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Multi-Device Sync + Personal Account Access */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Multi-Device Sync */}
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <Laptop className="w-4 h-4 text-emerald-500" aria-hidden="true" />
              Dispositivos Sincronizados en Tiempo Real
            </h3>
            <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
              {wsConnected
                ? isServerless
                  ? 'Sincronización HTTPS En Línea'
                  : 'WebSocket En Línea'
                : 'Reconectando...'}
            </span>
          </div>

          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {devices.length === 0 ? (
              <p className="text-xs text-slate-500 py-4">Sin sesiones registradas aún.</p>
            ) : (
              devices.map((d) => (
                <div key={d.id} className="py-3 flex items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-3">
                    {d.platform === 'iOS' || d.platform === 'Android' ? (
                      <Smartphone className="w-4 h-4 text-slate-400" aria-hidden="true" />
                    ) : (
                      <Laptop className="w-4 h-4 text-slate-400" aria-hidden="true" />
                    )}
                    <div>
                      <div className="font-medium text-slate-900 dark:text-white">{d.name}</div>
                      <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                        {d.platform} · Última actividad {formatDateTime(d.lastActiveAt)}
                      </div>
                    </div>
                  </div>
                  <span
                    className={`text-xs font-medium ${
                      d.online ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'
                    }`}
                  >
                    {d.online ? 'Conectado' : 'Inactivo'}
                  </span>
                </div>
              ))
            )}
          </div>
        </section>

        {/* Personal Account Creation / Login */}
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <UserCheck className="w-4 h-4 text-emerald-500" aria-hidden="true" />
              Cuenta Personal Privada
            </h3>
            <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-800 p-1">
              <button
                type="button"
                onClick={() => setAuthTab('register')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md ${
                  authTab === 'register'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-500'
                }`}
              >
                Crear Cuenta
              </button>
              <button
                type="button"
                onClick={() => setAuthTab('login')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md ${
                  authTab === 'login'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-500'
                }`}
              >
                Iniciar Sesión
              </button>
            </div>
          </div>

          <form onSubmit={(e) => void handleAccountSubmit(e)} className="space-y-3">
            {authTab === 'register' && (
              <div>
                <label
                  htmlFor="acc-name"
                  className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
                >
                  Nombre de portafolio / usuario
                </label>
                <input
                  id="acc-name"
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Ej. Cartera Estratégica"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white"
                />
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="acc-email"
                  className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
                >
                  Correo electrónico
                </label>
                <input
                  id="acc-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="inversionista@dominio.com"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label
                  htmlFor="acc-pass"
                  className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
                >
                  Contraseña (mín. 8 caracteres)
                </label>
                <input
                  id="acc-pass"
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white"
                />
              </div>
            </div>

            {needsLogin2FA && authTab === 'login' && (
              <div>
                <label
                  htmlFor="acc-2fa"
                  className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
                >
                  Código 2FA (6 dígitos)
                </label>
                <input
                  id="acc-2fa"
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={loginTotp}
                  onChange={(e) => setLoginTotp(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono tabular-nums text-slate-900 dark:text-white"
                />
              </div>
            )}

            {authMsg && <p className="text-xs text-emerald-600 dark:text-emerald-400">{authMsg}</p>}
            {authErr && <p className="text-xs text-rose-500">{authErr}</p>}

            <button
              type="submit"
              className="w-full rounded-lg bg-slate-900 dark:bg-slate-700 hover:opacity-90 py-2.5 text-xs font-semibold text-white"
            >
              {authTab === 'register' ? 'Crear Bóveda Personal' : 'Acceder a Bóveda'}
            </button>
          </form>
        </section>
      </div>
    </div>
  );
};
