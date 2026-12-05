import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import type {
  AppNotification,
  BiometricPasskey,
  DeviceSession,
  ExchangeConnection,
  MarketAlert,
  PortfolioPosition,
  PositionPeakState,
  TradingRulesConfig,
  Transaction,
  UserSecurityProfile,
  WorkspaceState,
} from '../src/lib/types';
import {
  DEFAULT_FAVORITE_SYMBOLS,
  DEFAULT_TRADING_RULES,
  sanitizeTradingRules,
} from '../src/lib/riskEngine';
import {
  decryptSecret,
  encryptSecret,
  hashPassword,
  maskApiKey,
  timingSafeEqualStrings,
  verifyPassword,
} from './security';
import type { StoredPushSubscription } from './push';

interface StoredExchange extends ExchangeConnection {
  encryptedApiKey: string;
  encryptedApiSecret: string;
  encryptedIdentifier?: string;
}

export interface StoredUser {
  userId: string;
  email: string;
  displayName: string;
  passwordHash: string | null;
  isDemo: boolean;
  isOwner?: boolean;
  twoFactorEnabled: boolean;
  totpSecret: string | null;
  pendingTotpSecret: string | null;
  biometricEnabled: boolean;
  passkeys: (BiometricPasskey & { publicKeyHint: string })[];
  vaultLocked: boolean;
  riskProfile: UserSecurityProfile['riskProfile'];
  theme: 'dark' | 'light';
  autoSignalsEnabled?: boolean;
  aiAnalysisEnabled?: boolean;
  favoriteSymbols?: string[];
  refreshIntervalSec?: 2 | 5;
  tradingRules?: TradingRulesConfig;
  positionPeaks?: Record<string, PositionPeakState>;
  cashBalance: number;
  positions: PortfolioPosition[];
  transactions: Transaction[];
  alerts: MarketAlert[];
  notifications: AppNotification[];
  exchanges: StoredExchange[];
  devices: DeviceSession[];
  pushSubscriptions?: StoredPushSubscription[];
  envCapitalDismissed?: boolean;
}

interface StoreFile {
  users: Record<string, StoredUser>;
}

const DATA_DIR = process.env.VERCEL
  ? path.join(os.tmpdir(), 'vertice-bursatil-data')
  : path.resolve(process.cwd(), '.data');
const STORE_PATH = path.join(DATA_DIR, 'vault-store.json');

export class VaultStore {
  private data: StoreFile = { users: {} };
  private lastDiskMtimeMs = 0;

  constructor() {
    this.load();
  }

  private normalizeUserIntegrity(user: StoredUser): boolean {
    let dirty = false;
    const filteredExchanges = (user.exchanges || []).filter(
      (ex) => ex.provider === 'Capital.com',
    );
    if (filteredExchanges.length !== (user.exchanges || []).length) {
      user.exchanges = filteredExchanges;
      dirty = true;
    }
    if (typeof user.aiAnalysisEnabled !== 'boolean') {
      user.aiAnalysisEnabled = true;
      dirty = true;
    }
    if (!Array.isArray(user.favoriteSymbols)) {
      user.favoriteSymbols = [...DEFAULT_FAVORITE_SYMBOLS];
      dirty = true;
    }
    if (user.refreshIntervalSec !== 2 && user.refreshIntervalSec !== 5) {
      user.refreshIntervalSec = 2;
      dirty = true;
    }
    const sanitizedRules = sanitizeTradingRules(user.tradingRules);
    if (
      !user.tradingRules ||
      JSON.stringify(user.tradingRules) !== JSON.stringify(sanitizedRules)
    ) {
      user.tradingRules = sanitizedRules;
      dirty = true;
    }
    if (!user.positionPeaks || typeof user.positionPeaks !== 'object') {
      user.positionPeaks = {};
      dirty = true;
    }
    return dirty;
  }

  private syncFromDiskIfNewer() {
    try {
      if (!fs.existsSync(STORE_PATH)) return;
      const stat = fs.statSync(STORE_PATH);
      if (stat.mtimeMs > this.lastDiskMtimeMs) {
        this.load();
      }
    } catch {
      // Ignore stat errors
    }
  }

  private load() {
    try {
      if (fs.existsSync(STORE_PATH)) {
        const stat = fs.statSync(STORE_PATH);
        const raw = fs.readFileSync(STORE_PATH, 'utf8');
        const parsed = JSON.parse(raw) as StoreFile;
        if (parsed && typeof parsed.users === 'object') {
          this.data = parsed;
          this.lastDiskMtimeMs = stat.mtimeMs;
          let dirty = false;
          for (const user of Object.values(this.data.users)) {
            if (this.normalizeUserIntegrity(user)) {
              dirty = true;
            }
          }
          if (dirty) {
            this.save();
          }
        }
      }
    } catch {
      this.data = { users: {} };
    }
  }

  public save() {
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      const tmp = `${STORE_PATH}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf8');
      fs.renameSync(tmp, STORE_PATH);
      try {
        this.lastDiskMtimeMs = fs.statSync(STORE_PATH).mtimeMs;
      } catch {
        this.lastDiskMtimeMs = Date.now();
      }
    } catch {
      // Ignore write failures in read-only edge scenarios
    }
  }

  private syncEnvCapitalConnector(user: StoredUser): void {
    if (!user.isOwner && user.userId !== 'demo-vault') {
      return;
    }
    const apiKey = process.env.CAPITAL_API_KEY?.trim();
    const identifier = process.env.CAPITAL_IDENTIFIER?.trim();
    const apiPassword = process.env.CAPITAL_API_PASSWORD?.trim();
    if (!apiKey || !identifier || !apiPassword) {
      const before = user.exchanges.length;
      user.exchanges = user.exchanges.filter((ex) => ex.id !== 'EX-ENV-CAPITAL');
      if (user.exchanges.length !== before) {
        this.save();
      }
      return;
    }
    if (user.envCapitalDismissed) {
      return;
    }

    const rawMode = process.env.CAPITAL_MODE?.trim().toLowerCase() || '';
    const mode: 'Live' | 'Paper' =
      rawMode === 'live' || rawMode === 'real' ? 'Live' : 'Paper';
    const label = mode === 'Live' ? 'Capital.com Real (Env)' : 'Capital.com Demo (Env)';
    const maskedKey = maskApiKey(apiKey);
    const existingIdx = user.exchanges.findIndex((ex) => ex.id === 'EX-ENV-CAPITAL');

    const connector: StoredExchange = {
      id: 'EX-ENV-CAPITAL',
      provider: 'Capital.com',
      label,
      mode,
      maskedKey,
      encryptedApiKey: encryptSecret(apiKey),
      encryptedApiSecret: encryptSecret(apiPassword),
      encryptedIdentifier: encryptSecret(identifier),
      status: 'Verificado',
      lastSyncAt: Date.now(),
      autoSync: true,
    };

    if (existingIdx >= 0) {
      const prev = user.exchanges[existingIdx];
      const prevSecret = decryptSecret(prev.encryptedApiSecret);
      const prevId = prev.encryptedIdentifier ? decryptSecret(prev.encryptedIdentifier) : null;
      if (
        prev.maskedKey !== maskedKey ||
        prev.mode !== mode ||
        prevSecret !== apiPassword ||
        prevId !== identifier
      ) {
        user.exchanges[existingIdx] = connector;
        this.save();
      }
      return;
    }

    user.exchanges.unshift(connector);
    this.save();
  }

  public ensureDemoUser(): StoredUser {
    const existing = this.data.users['demo-vault'];
    if (existing) {
      const changed = this.normalizeUserIntegrity(existing);
      if (changed) this.save();
      this.syncEnvCapitalConnector(existing);
      return existing;
    }

    const now = Date.now();
    const demo: StoredUser = {
      userId: 'demo-vault',
      email: 'operador@verticebursatil.io',
      displayName: 'Portafolio Principal',
      passwordHash: null,
      isDemo: true,
      twoFactorEnabled: false,
      totpSecret: null,
      pendingTotpSecret: null,
      biometricEnabled: false,
      passkeys: [],
      vaultLocked: false,
      riskProfile: 'Moderado',
      theme: 'dark',
      autoSignalsEnabled: true,
      aiAnalysisEnabled: true,
      favoriteSymbols: [...DEFAULT_FAVORITE_SYMBOLS],
      refreshIntervalSec: 2,
      tradingRules: { ...DEFAULT_TRADING_RULES },
      positionPeaks: {},
      cashBalance: 28450.0,
      positions: [
        {
          symbol: 'EUR/USD',
          name: 'Euro / Dólar estadounidense',
          category: 'Divisas',
          quantity: 1000,
          avgEntryPrice: 1.084,
          stopLoss: 1.078,
          takeProfit: 1.096,
          exchangeSource: 'Capital.com Demo',
          updatedAt: now - 86_400_000 * 2,
        },
        {
          symbol: 'XAU/USD',
          name: 'Oro Spot / USD',
          category: 'Materias Primas',
          quantity: 1,
          avgEntryPrice: 2710.0,
          stopLoss: 2680.0,
          takeProfit: 2765.0,
          exchangeSource: 'Capital.com Demo',
          updatedAt: now - 86_400_000 * 3,
        },
      ],
      transactions: [
        {
          id: 'TX-9041',
          timestamp: now - 86_400_000 * 5,
          symbol: 'USD',
          type: 'DEPÓSITO',
          orderType: 'TRANSFER',
          quantity: 1,
          price: 55000,
          total: 55000,
          fee: 0,
          exchange: 'Bóveda Capital.com',
          notes: 'Fondeo inicial verificado en bóveda',
        },
        {
          id: 'TX-9042',
          timestamp: now - 86_400_000 * 3,
          symbol: 'XAU/USD',
          type: 'COMPRA',
          orderType: 'LIMIT',
          quantity: 1,
          price: 2710,
          total: 2710,
          fee: 2.1,
          exchange: 'Capital.com Demo',
          notes: 'Entrada estratégica en Oro Spot',
        },
      ],
      alerts: [
        {
          id: 'ALT-101',
          symbol: 'EUR/USD',
          indicator: 'RSI',
          operator: 'BELOW',
          threshold: 35,
          active: true,
          triggeredCount: 0,
          createdAt: now - 86_400_000,
          channel: 'App + Push',
        },
        {
          id: 'ALT-102',
          symbol: 'XAU/USD',
          indicator: 'PRICE',
          operator: 'ABOVE',
          threshold: 2760,
          active: true,
          triggeredCount: 0,
          createdAt: now - 43_200_000,
          channel: 'App + Push',
        },
      ],
      notifications: [
        {
          id: 'NOTIF-1',
          title: 'Sincronización Capital.com activa',
          message: 'Tu bóveda opera sincronizada con Capital.com y protección de doble Stop-Loss.',
          severity: 'info',
          createdAt: now - 1200_000,
          read: false,
        },
      ],
      exchanges: [],
      devices: [],
    };

    this.data.users[demo.userId] = demo;
    this.syncEnvCapitalConnector(demo);
    this.save();
    return demo;
  }

  public getEnvLoginConfig(): { email: string | null; password: string | null } {
    const stripWrappingQuotes = (val?: string): string | null => {
      const trimmed = val?.trim();
      if (!trimmed) return null;
      if (
        trimmed.length >= 2 &&
        ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
          (trimmed.startsWith("'") && trimmed.endsWith("'")))
      ) {
        const inner = trimmed.slice(1, -1).trim();
        return inner || null;
      }
      return trimmed;
    };
    const email = stripWrappingQuotes(process.env.APP_LOGIN_EMAIL)?.toLowerCase() || null;
    const password = stripWrappingQuotes(process.env.APP_LOGIN_PASSWORD);
    return { email, password };
  }

  public isEnvLoginActive(): boolean {
    return Boolean(this.getEnvLoginConfig().password);
  }

  public getOwnerUser(): StoredUser | undefined {
    this.syncFromDiskIfNewer();
    const owner =
      this.data.users['owner-vault'] ||
      Object.values(this.data.users).find((u) => u.isOwner === true);
    if (owner) {
      if (this.normalizeUserIntegrity(owner)) {
        this.save();
      }
      this.syncEnvCapitalConnector(owner);
    }
    return owner;
  }

  public ensureEnvOwnerUser(emailHint?: string): StoredUser | undefined {
    const envCfg = this.getEnvLoginConfig();
    if (!envCfg.password) {
      return undefined;
    }

    const existing = this.getOwnerUser();
    if (existing) {
      return existing;
    }

    const email = (envCfg.email || emailHint || '').trim().toLowerCase();
    if (!email) {
      return undefined;
    }

    const owner = this.buildStarterOwnerUser(email, 'Portafolio Principal', null);
    this.data.users[owner.userId] = owner;
    this.syncEnvCapitalConnector(owner);
    this.save();
    return owner;
  }

  public isSetupRequired(): boolean {
    if (this.isEnvLoginActive()) {
      return false;
    }
    const owner = this.getOwnerUser();
    return !Boolean(owner?.passwordHash);
  }

  private buildStarterOwnerUser(
    email: string,
    displayName: string,
    passwordHash: string | null,
  ): StoredUser {
    const now = Date.now();
    return {
      userId: 'owner-vault',
      email: email.trim().toLowerCase(),
      displayName: displayName.trim() || 'Portafolio Principal',
      passwordHash,
      isDemo: false,
      isOwner: true,
      twoFactorEnabled: false,
      totpSecret: null,
      pendingTotpSecret: null,
      biometricEnabled: false,
      passkeys: [],
      vaultLocked: false,
      riskProfile: 'Moderado',
      theme: 'dark',
      autoSignalsEnabled: true,
      aiAnalysisEnabled: true,
      favoriteSymbols: [...DEFAULT_FAVORITE_SYMBOLS],
      refreshIntervalSec: 2,
      tradingRules: { ...DEFAULT_TRADING_RULES },
      positionPeaks: {},
      cashBalance: 28450.0,
      positions: [
        {
          symbol: 'EUR/USD',
          name: 'Euro / Dólar estadounidense',
          category: 'Divisas',
          quantity: 1000,
          avgEntryPrice: 1.084,
          stopLoss: 1.078,
          takeProfit: 1.096,
          exchangeSource: 'Simulador Local',
          updatedAt: now - 86_400_000 * 3,
        },
        {
          symbol: 'XAU/USD',
          name: 'Oro Spot / USD',
          category: 'Materias Primas',
          quantity: 1,
          avgEntryPrice: 2710.0,
          stopLoss: 2680.0,
          takeProfit: 2765.0,
          exchangeSource: 'Simulador Local',
          updatedAt: now - 86_400_000 * 2,
        },
      ],
      transactions: [
        {
          id: 'TX-9041',
          timestamp: now - 86_400_000 * 5,
          symbol: 'USD',
          type: 'DEPÓSITO',
          orderType: 'TRANSFER',
          quantity: 1,
          price: 55000,
          total: 55000,
          fee: 0,
          exchange: 'Bóveda Principal',
          notes: 'Fondeo inicial de cuenta privada',
        },
      ],
      alerts: [
        {
          id: 'ALT-101',
          symbol: 'EUR/USD',
          indicator: 'RSI',
          operator: 'BELOW',
          threshold: 35,
          active: true,
          triggeredCount: 0,
          createdAt: now - 86_400_000,
          channel: 'App + Push',
        },
      ],
      notifications: [
        {
          id: 'NOTIF-1',
          title: 'Acceso privado Capital.com protegido',
          message: 'Tu terminal opera con horario programado (06:00–10:00) y doble Stop-Loss activo.',
          severity: 'success',
          createdAt: now - 600_000,
          read: false,
        },
      ],
      exchanges: [],
      devices: [],
    };
  }

  public claimOwnerAccount(email: string, password: string, displayName?: string): StoredUser {
    if (!this.isSetupRequired()) {
      throw new Error('La cuenta principal ya fue configurada.');
    }
    const existing = this.getOwnerUser();
    const normalizedEmail = email.trim().toLowerCase();
    const hashed = hashPassword(password);
    if (existing) {
      existing.email = normalizedEmail;
      existing.passwordHash = hashed;
      existing.isDemo = false;
      existing.isOwner = true;
      if (displayName?.trim()) existing.displayName = displayName.trim();
      this.syncEnvCapitalConnector(existing);
      this.save();
      return existing;
    }

    const owner = this.buildStarterOwnerUser(
      normalizedEmail,
      displayName || 'Portafolio Principal',
      hashed,
    );
    this.data.users[owner.userId] = owner;
    this.syncEnvCapitalConnector(owner);
    this.save();
    return owner;
  }

  public verifyLoginCredentials(email: string, password: string): StoredUser | null {
    const normalizedEmail = email.trim().toLowerCase();
    const envCfg = this.getEnvLoginConfig();

    if (envCfg.password) {
      if (envCfg.email && !timingSafeEqualStrings(normalizedEmail, envCfg.email)) {
        return null;
      }
      if (!timingSafeEqualStrings(password, envCfg.password)) {
        return null;
      }

      let owner = this.getOwnerUser();
      if (owner) {
        let dirty = false;
        if (!envCfg.email && owner.email.toLowerCase() !== normalizedEmail) {
          // If APP_LOGIN_EMAIL was omitted, require matching owner email when owner exists
          return null;
        }
        if (owner.email !== normalizedEmail) {
          owner.email = normalizedEmail;
          dirty = true;
        }
        if (owner.isDemo || !owner.isOwner) {
          owner.isDemo = false;
          owner.isOwner = true;
          dirty = true;
        }
        this.syncEnvCapitalConnector(owner);
        if (dirty) this.save();
        return owner;
      }

      owner = this.buildStarterOwnerUser(normalizedEmail, 'Portafolio Principal', null);
      this.data.users[owner.userId] = owner;
      this.syncEnvCapitalConnector(owner);
      this.save();
      return owner;
    }

    const user = this.getUserByEmail(normalizedEmail);
    if (!user || !user.passwordHash || !verifyPassword(password, user.passwordHash)) {
      return null;
    }
    return user;
  }

  public verifyUserPasswordSecret(user: StoredUser, password: string): boolean {
    const envCfg = this.getEnvLoginConfig();
    if (envCfg.password && user.isOwner) {
      return timingSafeEqualStrings(password, envCfg.password);
    }
    return Boolean(user.passwordHash && verifyPassword(password, user.passwordHash));
  }

  public updateOwnerPassword(
    user: StoredUser,
    currentPassword: string,
    newPassword: string,
  ): { ok: boolean; error?: string } {
    if (this.isEnvLoginActive()) {
      return {
        ok: false,
        error:
          'La contraseña está controlada por la variable de entorno APP_LOGIN_PASSWORD del servidor. Actualízala en Vercel o Settings > Secrets.',
      };
    }
    if (!user.passwordHash || !verifyPassword(currentPassword, user.passwordHash)) {
      return { ok: false, error: 'La contraseña actual no coincide.' };
    }
    user.passwordHash = hashPassword(newPassword);
    this.save();
    return { ok: true };
  }

  public getUserById(userId: string): StoredUser | undefined {
    this.syncFromDiskIfNewer();
    const user = this.data.users[userId];
    if (user) {
      if (this.normalizeUserIntegrity(user)) {
        this.save();
      }
      this.syncEnvCapitalConnector(user);
    }
    return user;
  }

  public getUserByEmail(email: string): StoredUser | undefined {
    this.syncFromDiskIfNewer();
    const normalized = email.trim().toLowerCase();
    const user = Object.values(this.data.users).find((u) => u.email.toLowerCase() === normalized);
    if (user) {
      if (this.normalizeUserIntegrity(user)) {
        this.save();
      }
      this.syncEnvCapitalConnector(user);
    }
    return user;
  }

  public createUser(email: string, displayName: string, password: string): StoredUser {
    const userId = `usr-${crypto.randomUUID().slice(0, 8)}`;
    const now = Date.now();
    const user: StoredUser = {
      userId,
      email: email.trim().toLowerCase(),
      displayName: displayName.trim() || email.split('@')[0],
      passwordHash: hashPassword(password),
      isDemo: false,
      twoFactorEnabled: false,
      totpSecret: null,
      pendingTotpSecret: null,
      biometricEnabled: false,
      passkeys: [],
      vaultLocked: false,
      riskProfile: 'Moderado',
      theme: 'dark',
      autoSignalsEnabled: true,
      aiAnalysisEnabled: true,
      favoriteSymbols: [...DEFAULT_FAVORITE_SYMBOLS],
      refreshIntervalSec: 2,
      tradingRules: { ...DEFAULT_TRADING_RULES },
      positionPeaks: {},
      cashBalance: 10000.0,
      positions: [],
      transactions: [
        {
          id: `TX-${Math.floor(1000 + Math.random() * 9000)}`,
          timestamp: now,
          symbol: 'USD',
          type: 'DEPÓSITO',
          orderType: 'TRANSFER',
          quantity: 1,
          price: 10000,
          total: 10000,
          fee: 0,
          exchange: 'Bóveda Inicial',
          notes: 'Capital inicial de cuenta personal',
        },
      ],
      alerts: [],
      notifications: [
        {
          id: `NOTIF-${crypto.randomUUID().slice(0, 6)}`,
          title: 'Cuenta personal creada',
          message: 'Activa la autenticación 2FA o biometría para blindar tus operaciones.',
          severity: 'success',
          createdAt: now,
          read: false,
        },
      ],
      exchanges: [],
      devices: [],
    };
    this.data.users[userId] = user;
    this.save();
    return user;
  }

  public getAllUsers(): StoredUser[] {
    return Object.values(this.data.users);
  }

  public upsertDevice(userId: string, device: DeviceSession) {
    const user = this.data.users[userId];
    if (!user) return;
    const idx = user.devices.findIndex((d) => d.id === device.id);
    if (idx >= 0) {
      user.devices[idx] = device;
    } else {
      user.devices.unshift(device);
      if (user.devices.length > 8) user.devices.pop();
    }
    this.save();
  }

  public markDeviceOffline(userId: string, deviceId: string) {
    const user = this.data.users[userId];
    if (!user) return;
    const dev = user.devices.find((d) => d.id === deviceId);
    if (dev) {
      dev.online = false;
      dev.lastActiveAt = Date.now();
      this.save();
    }
  }

  public upsertPushSubscription(userId: string, sub: StoredPushSubscription) {
    const user = this.data.users[userId];
    if (!user) return;
    if (!Array.isArray(user.pushSubscriptions)) {
      user.pushSubscriptions = [];
    }
    const idx = user.pushSubscriptions.findIndex((s) => s.endpoint === sub.endpoint);
    if (idx >= 0) {
      user.pushSubscriptions[idx] = sub;
    } else {
      user.pushSubscriptions.unshift(sub);
      if (user.pushSubscriptions.length > 10) {
        user.pushSubscriptions.pop();
      }
    }
    this.save();
  }

  public removePushSubscription(userId: string, endpoint: string) {
    const user = this.data.users[userId];
    if (!user || !Array.isArray(user.pushSubscriptions)) return;
    const next = user.pushSubscriptions.filter((s) => s.endpoint !== endpoint);
    if (next.length !== user.pushSubscriptions.length) {
      user.pushSubscriptions = next;
      this.save();
    }
  }

  public pruneExpiredPushSubscriptions(userId: string, expiredEndpoints: string[]) {
    if (expiredEndpoints.length === 0) return;
    const user = this.data.users[userId];
    if (!user || !Array.isArray(user.pushSubscriptions)) return;
    const expiredSet = new Set(expiredEndpoints);
    const next = user.pushSubscriptions.filter((s) => !expiredSet.has(s.endpoint));
    if (next.length !== user.pushSubscriptions.length) {
      user.pushSubscriptions = next;
      this.save();
    }
  }

  public getDecryptedExchangeCredentials(
    userId: string,
    exchangeId: string,
  ): { connection: StoredExchange; apiKey: string; apiSecret: string; identifier?: string } | null {
    const user = this.data.users[userId];
    if (!user) return null;
    const ex = user.exchanges.find((e) => e.id === exchangeId);
    if (!ex) return null;
    const apiKey = decryptSecret(ex.encryptedApiKey);
    const apiSecret = decryptSecret(ex.encryptedApiSecret);
    if (!apiKey || !apiSecret) return null;
    const identifier = ex.encryptedIdentifier ? decryptSecret(ex.encryptedIdentifier) ?? undefined : undefined;
    return { connection: ex, apiKey, apiSecret, identifier };
  }

  public toPublicWorkspace(user: StoredUser): WorkspaceState {
    const cleanRules = sanitizeTradingRules(user.tradingRules);
    return {
      user: {
        userId: user.userId,
        email: user.email,
        displayName: user.displayName,
        isDemo: user.isDemo,
        twoFactorEnabled: user.twoFactorEnabled,
        biometricEnabled: user.biometricEnabled,
        passkeys: user.passkeys.map(({ id, label, createdAt, lastUsedAt }) => ({
          id,
          label,
          createdAt,
          lastUsedAt,
        })),
        vaultLocked: user.vaultLocked,
        riskProfile: user.riskProfile,
        theme: user.theme,
        autoSignalsEnabled: user.autoSignalsEnabled ?? true,
        aiAnalysisEnabled: user.aiAnalysisEnabled ?? true,
        favoriteSymbols: Array.isArray(user.favoriteSymbols)
          ? user.favoriteSymbols
          : [...DEFAULT_FAVORITE_SYMBOLS],
        refreshIntervalSec: user.refreshIntervalSec === 5 ? 5 : 2,
        tradingRules: cleanRules,
      },
      cashBalance: Number(user.cashBalance.toFixed(2)),
      positions: user.positions,
      transactions: user.transactions,
      alerts: user.alerts,
      notifications: user.notifications,
      exchanges: user.exchanges
        .filter((ex) => ex.provider === 'Capital.com')
        .map(({ id, provider, label, mode, maskedKey, status, lastSyncAt, autoSync }) => ({
          id,
          provider,
          label,
          mode,
          maskedKey,
          status,
          lastSyncAt,
          autoSync,
        })),
      devices: user.devices,
    };
  }
}
