import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  decryptSecret,
  encryptSecret,
  generateTotpCode,
  generateTotpSecret,
  hashPassword,
  maskApiKey,
  signSessionToken,
  timingSafeEqualStrings,
  verifyPassword,
  verifySessionToken,
  verifyTotpCode,
} from './security';
import { VaultStore } from './store';

function withIsolatedStoreEnv(fn: () => void) {
  const storePath = path.resolve(process.cwd(), '.data', 'vault-store.json');
  const hadStore = fs.existsSync(storePath);
  const originalStore = hadStore ? fs.readFileSync(storePath, 'utf8') : null;
  const prevEnv = {
    APP_LOGIN_EMAIL: process.env.APP_LOGIN_EMAIL,
    APP_LOGIN_PASSWORD: process.env.APP_LOGIN_PASSWORD,
    CAPITAL_API_KEY: process.env.CAPITAL_API_KEY,
    CAPITAL_IDENTIFIER: process.env.CAPITAL_IDENTIFIER,
    CAPITAL_API_PASSWORD: process.env.CAPITAL_API_PASSWORD,
  };

  try {
    if (fs.existsSync(storePath)) {
      fs.unlinkSync(storePath);
    }
    delete process.env.APP_LOGIN_EMAIL;
    delete process.env.APP_LOGIN_PASSWORD;
    delete process.env.CAPITAL_API_KEY;
    delete process.env.CAPITAL_IDENTIFIER;
    delete process.env.CAPITAL_API_PASSWORD;
    fn();
  } finally {
    if (prevEnv.APP_LOGIN_EMAIL === undefined) delete process.env.APP_LOGIN_EMAIL;
    else process.env.APP_LOGIN_EMAIL = prevEnv.APP_LOGIN_EMAIL;
    if (prevEnv.APP_LOGIN_PASSWORD === undefined) delete process.env.APP_LOGIN_PASSWORD;
    else process.env.APP_LOGIN_PASSWORD = prevEnv.APP_LOGIN_PASSWORD;
    if (prevEnv.CAPITAL_API_KEY === undefined) delete process.env.CAPITAL_API_KEY;
    else process.env.CAPITAL_API_KEY = prevEnv.CAPITAL_API_KEY;
    if (prevEnv.CAPITAL_IDENTIFIER === undefined) delete process.env.CAPITAL_IDENTIFIER;
    else process.env.CAPITAL_IDENTIFIER = prevEnv.CAPITAL_IDENTIFIER;
    if (prevEnv.CAPITAL_API_PASSWORD === undefined) delete process.env.CAPITAL_API_PASSWORD;
    else process.env.CAPITAL_API_PASSWORD = prevEnv.CAPITAL_API_PASSWORD;

    if (hadStore && originalStore !== null) {
      fs.mkdirSync(path.dirname(storePath), { recursive: true });
      fs.writeFileSync(storePath, originalStore, 'utf8');
    } else if (fs.existsSync(storePath)) {
      fs.unlinkSync(storePath);
    }
  }
}

test('hashPassword and verifyPassword validate matching passwords only', () => {
  const hashed = hashPassword('BovedaSegura!2026');
  assert.equal(verifyPassword('BovedaSegura!2026', hashed), true);
  assert.equal(verifyPassword('incorrecta', hashed), false);
});

test('timingSafeEqualStrings matches identical strings and rejects mismatches of any length', () => {
  assert.equal(timingSafeEqualStrings('ClaveTest-123', 'ClaveTest-123'), true);
  assert.equal(timingSafeEqualStrings('ClaveTest-123', 'ClaveTest-124'), false);
  assert.equal(timingSafeEqualStrings('ClaveTest-123', 'corta'), false);
});

test('encryptSecret and decryptSecret round-trip API secrets cleanly', () => {
  const raw = 'cap_live_secret_991188227733';
  const encrypted = encryptSecret(raw);
  assert.notEqual(encrypted, raw);
  assert.equal(decryptSecret(encrypted), raw);
  assert.equal(maskApiKey(raw), 'cap_••••••••7733');
});

test('TOTP RFC 6238 generation and verification succeed within step window', () => {
  const secret = generateTotpSecret();
  const now = 1764000000000;
  const code = generateTotpCode(secret, now);
  assert.equal(code.length, 6);
  assert.equal(verifyTotpCode(secret, code, now), true);
  assert.equal(verifyTotpCode(secret, code, now + 25_000), true);
  assert.equal(verifyTotpCode(secret, '000000', now + 300_000), false);
});

test('signSessionToken and verifySessionToken preserve email and reject tampered tokens', () => {
  const token = signSessionToken({ userId: 'usr-1', deviceId: 'dev-1', email: 'operador@ejemplo.com' });
  const payload = verifySessionToken(token);
  assert.equal(payload?.userId, 'usr-1');
  assert.equal(payload?.email, 'operador@ejemplo.com');
  assert.equal(verifySessionToken(`${token}tamper`), null);
});

test('VaultStore first-run owner claim locks setup after first claim and verifies login', () => {
  withIsolatedStoreEnv(() => {
    const store = new VaultStore();
    assert.equal(store.isSetupRequired(), true);

    const owner = store.claimOwnerAccount('operador@ejemplo.com', 'ClavePrivada!2026', 'Victor');
    assert.equal(owner.isOwner, true);
    assert.equal(owner.isDemo, false);
    assert.equal(store.isSetupRequired(), false);

    assert.throws(() => {
      store.claimOwnerAccount('atacante@ejemplo.com', 'OtraClave!999');
    });

    assert.equal(store.verifyLoginCredentials('operador@ejemplo.com', 'ClavePrivada!2026')?.userId, owner.userId);
    assert.equal(store.verifyLoginCredentials('operador@ejemplo.com', 'clave-incorrecta'), null);
    assert.equal(store.verifyLoginCredentials('otro@ejemplo.com', 'ClavePrivada!2026'), null);
  });
});

test('VaultStore env login override bypasses setup and restricts env Capital connector to owner', () => {
  withIsolatedStoreEnv(() => {
    process.env.APP_LOGIN_EMAIL = 'Admin@Ejemplo.com';
    process.env.APP_LOGIN_PASSWORD = 'EnvSecretPassword!99';
    process.env.CAPITAL_API_KEY = 'cap_test_key_123456';
    process.env.CAPITAL_IDENTIFIER = 'cap-user@ejemplo.com';
    process.env.CAPITAL_API_PASSWORD = 'cap_secret_password';

    const store = new VaultStore();
    assert.equal(store.isEnvLoginActive(), true);
    assert.equal(store.isSetupRequired(), false);

    assert.equal(store.verifyLoginCredentials('otro@ejemplo.com', 'EnvSecretPassword!99'), null);
    assert.equal(store.verifyLoginCredentials('admin@ejemplo.com', 'wrong'), null);

    const owner = store.verifyLoginCredentials('admin@ejemplo.com', 'EnvSecretPassword!99');
    assert.ok(owner);
    assert.equal(owner.isOwner, true);
    assert.equal(owner.exchanges.some((ex) => ex.id === 'EX-ENV-CAPITAL'), true);

    const nonOwner = store.createUser('tercero@ejemplo.com', 'Tercero', 'ClaveTercero!1');
    const fetchedNonOwner = store.getUserById(nonOwner.userId);
    assert.equal(fetchedNonOwner?.exchanges.some((ex) => ex.id === 'EX-ENV-CAPITAL'), false);
  });
});

test('VaultStore.ensureEnvOwnerUser hydrates owner-vault on cold serverless instance only when APP_LOGIN_PASSWORD is set', () => {
  withIsolatedStoreEnv(() => {
    const unconfiguredStore = new VaultStore();
    assert.equal(unconfiguredStore.ensureEnvOwnerUser('operador@ejemplo.com'), undefined);

    process.env.APP_LOGIN_EMAIL = 'Operador@Ejemplo.com';
    process.env.APP_LOGIN_PASSWORD = 'EnvSecretPassword!99';
    process.env.CAPITAL_API_KEY = 'cap_test_key_123456';
    process.env.CAPITAL_IDENTIFIER = 'cap-user@ejemplo.com';
    process.env.CAPITAL_API_PASSWORD = 'cap_secret_password';

    const coldStore = new VaultStore();
    assert.equal(coldStore.getUserById('owner-vault'), undefined);

    const hydrated = coldStore.ensureEnvOwnerUser('operador@ejemplo.com');
    assert.ok(hydrated);
    assert.equal(hydrated.userId, 'owner-vault');
    assert.equal(hydrated.email, 'operador@ejemplo.com');
    assert.equal(hydrated.isOwner, true);
    assert.equal(hydrated.exchanges.some((ex) => ex.id === 'EX-ENV-CAPITAL'), true);
    assert.equal(coldStore.getUserById('owner-vault')?.userId, 'owner-vault');
  });
});

test('VaultStore initializes 06:00-10:00 rules, favorites, 2s refresh and strips non-Capital connectors', () => {
  withIsolatedStoreEnv(() => {
    const store = new VaultStore();
    const demo = store.ensureDemoUser();
    const pub = store.toPublicWorkspace(demo);

    assert.equal(pub.user.refreshIntervalSec, 2);
    assert.equal(pub.user.tradingRules?.scheduleEnabled, true);
    assert.equal(pub.user.tradingRules?.startTime, '06:00');
    assert.equal(pub.user.tradingRules?.endTime, '10:00');
    assert.equal(pub.user.tradingRules?.fixedDollarRuleEnabled, true);
    assert.equal(pub.user.tradingRules?.fixedDollarTakeProfitUsd, 1);
    assert.equal(pub.user.tradingRules?.fixedDollarStopLossUsd, 1);
    assert.equal(pub.user.tradingRules?.secondStopLossEnabled, true);
    assert.equal(pub.user.tradingRules?.tpActivationPct, 50);
    assert.equal(pub.user.tradingRules?.tpTrailingDropPct, 10);
    assert.ok(pub.user.favoriteSymbols?.includes('EUR/USD'));
    assert.equal(pub.exchanges.every((ex) => ex.provider === 'Capital.com'), true);
  });
});



