import test from 'node:test';
import assert from 'node:assert/strict';
import { getVapidPublicKey, isValidPushSubscription } from './push';

test('getVapidPublicKey generates and returns a valid URL-safe VAPID public key', () => {
  const key = getVapidPublicKey();
  assert.ok(typeof key === 'string' && key.length >= 64);
  assert.ok(!key.includes('='));
});

test('isValidPushSubscription validates HTTPS push endpoints and keys strictly', () => {
  assert.equal(
    isValidPushSubscription({
      endpoint: 'https://fcm.googleapis.com/fcm/send/abc123',
      keys: {
        p256dh: 'BOr7qN9V2xK9y1Q4zR8xP3mN6vL2kJ8hF5dS1aW9eR4tY7uI0oP3lK6jH9gF2dS5a',
        auth: 'a1b2c3d4e5f6g7h8',
      },
    }),
    true,
  );

  assert.equal(
    isValidPushSubscription({
      endpoint: 'http://insecure.example.com/push',
      keys: {
        p256dh: 'BOr7qN9V2xK9y1Q4zR8xP3mN6vL2kJ8hF5dS1aW9eR4tY7uI0oP3lK6jH9gF2dS5a',
        auth: 'a1b2c3d4e5f6g7h8',
      },
    }),
    false,
  );

  assert.equal(
    isValidPushSubscription({
      endpoint: 'https://fcm.googleapis.com/fcm/send/abc123',
      keys: { p256dh: 'short', auth: '123' },
    }),
    false,
  );
});
