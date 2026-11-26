import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as webpush from 'web-push';

export interface StoredPushSubscription {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
  userAgent?: string;
  createdAt: number;
}

export interface PushSignalPayload {
  id: string;
  title: string;
  message: string;
  symbol?: string;
  severity?: 'info' | 'success' | 'warning' | 'alert';
  url?: string;
}

interface VapidKeyPair {
  publicKey: string;
  privateKey: string;
}

const DATA_DIR = process.env.VERCEL
  ? path.join(os.tmpdir(), 'vertice-bursatil-data')
  : path.resolve(process.cwd(), '.data');
const VAPID_FILE = path.join(DATA_DIR, '.vapid-keys.json');

let cachedKeys: VapidKeyPair | null = null;
let configured = false;

function loadOrCreateVapidKeys(): VapidKeyPair {
  if (cachedKeys) return cachedKeys;

  const envPub = process.env.VAPID_PUBLIC_KEY?.trim();
  const envPriv = process.env.VAPID_PRIVATE_KEY?.trim();
  if (envPub && envPriv) {
    cachedKeys = { publicKey: envPub, privateKey: envPriv };
    return cachedKeys;
  }

  try {
    if (fs.existsSync(VAPID_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(VAPID_FILE, 'utf8')) as Partial<VapidKeyPair>;
      if (parsed.publicKey && parsed.privateKey) {
        cachedKeys = { publicKey: parsed.publicKey, privateKey: parsed.privateKey };
        return cachedKeys;
      }
    }
  } catch {
    // Regenerate cleanly if file is unreadable
  }

  const generated = webpush.generateVAPIDKeys();
  cachedKeys = {
    publicKey: generated.publicKey,
    privateKey: generated.privateKey,
  };

  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(VAPID_FILE, JSON.stringify(cachedKeys, null, 2), { mode: 0o600 });
  } catch {
    // Continue cleanly with in-memory VAPID keys if filesystem is read-only
  }

  return cachedKeys;
}

function ensureConfigured(): VapidKeyPair {
  const keys = loadOrCreateVapidKeys();
  if (!configured) {
    webpush.setVapidDetails(
      'mailto:notificaciones@verticebursatil.io',
      keys.publicKey,
      keys.privateKey,
    );
    configured = true;
  }
  return keys;
}

export function getVapidPublicKey(): string {
  return ensureConfigured().publicKey;
}

export function isValidPushSubscription(input: unknown): input is {
  endpoint: string;
  keys: { p256dh: string; auth: string };
} {
  if (!input || typeof input !== 'object') return false;
  const sub = input as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  if (typeof sub.endpoint !== 'string' || !sub.endpoint.trim()) return false;
  try {
    const parsedUrl = new URL(sub.endpoint);
    if (parsedUrl.protocol !== 'https:' && parsedUrl.hostname !== 'localhost') {
      return false;
    }
  } catch {
    return false;
  }
  if (!sub.keys || typeof sub.keys !== 'object') return false;
  if (typeof sub.keys.p256dh !== 'string' || sub.keys.p256dh.trim().length < 16) return false;
  if (typeof sub.keys.auth !== 'string' || sub.keys.auth.trim().length < 8) return false;
  return true;
}

export async function sendPushNotificationToSubscriptions(
  subscriptions: StoredPushSubscription[],
  payload: PushSignalPayload,
): Promise<{ sent: number; expiredEndpoints: string[] }> {
  if (!subscriptions || subscriptions.length === 0) {
    return { sent: 0, expiredEndpoints: [] };
  }

  ensureConfigured();
  const body = JSON.stringify({
    id: payload.id,
    title: payload.title,
    message: payload.message,
    symbol: payload.symbol,
    severity: payload.severity ?? 'info',
    url: payload.url || (payload.symbol ? `/?symbol=${encodeURIComponent(payload.symbol)}` : '/'),
  });

  let sent = 0;
  const expiredEndpoints: string[] = [];

  await Promise.all(
    subscriptions.map(async (sub) => {
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: {
              p256dh: sub.keys.p256dh,
              auth: sub.keys.auth,
            },
          },
          body,
          { TTL: 60 },
        );
        sent += 1;
      } catch (err: unknown) {
        const statusCode = (err as { statusCode?: number })?.statusCode;
        if (statusCode === 404 || statusCode === 410) {
          expiredEndpoints.push(sub.endpoint);
        }
      }
    }),
  );

  return { sent, expiredEndpoints };
}
