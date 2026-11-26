import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decryptSecret,
  encryptSecret,
  generateTotpCode,
  generateTotpSecret,
  hashPassword,
  maskApiKey,
  signSessionToken,
  verifyPassword,
  verifySessionToken,
  verifyTotpCode,
} from './security';

test('hashPassword and verifyPassword validate matching passwords only', () => {
  const hashed = hashPassword('BovedaSegura!2026');
  assert.equal(verifyPassword('BovedaSegura!2026', hashed), true);
  assert.equal(verifyPassword('incorrecta', hashed), false);
});

test('encryptSecret and decryptSecret round-trip API secrets cleanly', () => {
  const raw = 'sk_live_binance_991188227733';
  const encrypted = encryptSecret(raw);
  assert.notEqual(encrypted, raw);
  assert.equal(decryptSecret(encrypted), raw);
  assert.equal(maskApiKey(raw), 'sk_l••••••••7733');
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

test('signSessionToken and verifySessionToken reject tampered tokens', () => {
  const token = signSessionToken({ userId: 'usr-1', deviceId: 'dev-1' });
  const payload = verifySessionToken(token);
  assert.equal(payload?.userId, 'usr-1');
  assert.equal(verifySessionToken(`${token}tamper`), null);
});
