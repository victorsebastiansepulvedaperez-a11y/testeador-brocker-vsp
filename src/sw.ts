import { clientsClaim } from 'workbox-core';
import { cleanupOutdatedCaches, precacheAndRoute } from 'workbox-precaching';

interface PushNotificationPayload {
  id?: string;
  title?: string;
  message?: string;
  body?: string;
  symbol?: string;
  severity?: 'info' | 'success' | 'warning' | 'alert';
  url?: string;
}

interface SwWindowClient {
  url: string;
  focused?: boolean;
  focus: () => Promise<SwWindowClient>;
  postMessage: (message: unknown) => void;
}

interface SwNotificationEvent {
  waitUntil: (promise: Promise<unknown>) => void;
  notification: {
    data?: { symbol?: string; url?: string; notificationId?: string };
    close: () => void;
  };
}

interface SwPushEvent {
  data?: {
    json: () => PushNotificationPayload;
    text: () => string;
  };
  waitUntil: (promise: Promise<unknown>) => void;
}

interface SwMessageEvent {
  data?: {
    type?: string;
    payload?: PushNotificationPayload;
  };
}

interface SwGlobalScope {
  __WB_MANIFEST: Array<{ url: string; revision: string | null }>;
  skipWaiting: () => Promise<void>;
  registration: {
    showNotification: (
      title: string,
      options?: NotificationOptions & { renotify?: boolean },
    ) => Promise<void>;
  };
  clients: {
    matchAll: (options: { type: 'window'; includeUncontrolled: boolean }) => Promise<SwWindowClient[]>;
    openWindow: (url: string) => Promise<SwWindowClient | null>;
  };
  addEventListener: ((type: 'push', listener: (event: SwPushEvent) => void) => void) &
    ((type: 'notificationclick', listener: (event: SwNotificationEvent) => void) => void) &
    ((type: 'message', listener: (event: SwMessageEvent) => void) => void);
}

declare const self: SwGlobalScope;

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST || []);
void self.skipWaiting();
clientsClaim();

const recentNotificationIds = new Set<string>();

function rememberNotificationId(id?: string): boolean {
  if (!id) return true;
  if (recentNotificationIds.has(id)) return false;
  recentNotificationIds.add(id);
  if (recentNotificationIds.size > 100) {
    const oldest = recentNotificationIds.values().next().value;
    if (oldest) recentNotificationIds.delete(oldest);
  }
  return true;
}

async function displayTradingNotification(payload: PushNotificationPayload): Promise<void> {
  if (!rememberNotificationId(payload.id)) return;

  const title = payload.title || 'Señal de Trading · Vértice Bursátil';
  const body =
    payload.message ||
    payload.body ||
    'Nueva oportunidad cuantitativa o alerta de precio detectada.';
  const tag = payload.id || `vertice-${payload.symbol || 'signal'}`;
  const targetUrl =
    payload.url || (payload.symbol ? `/?symbol=${encodeURIComponent(payload.symbol)}` : '/');

  await self.registration.showNotification(title, {
    body,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag,
    renotify: true,
    data: {
      symbol: payload.symbol,
      url: targetUrl,
      notificationId: payload.id,
    },
  });
}

self.addEventListener('push', (event: SwPushEvent) => {
  let payload: PushNotificationPayload = {};
  if (event.data) {
    try {
      payload = event.data.json();
    } catch {
      payload = { message: event.data.text() };
    }
  }
  event.waitUntil(displayTradingNotification(payload));
});

self.addEventListener('message', (event: SwMessageEvent) => {
  const msg = event.data;
  if (!msg) return;
  if (msg.type === 'SKIP_WAITING') {
    void self.skipWaiting();
    return;
  }
  if (msg.type === 'SHOW_TRADING_NOTIFICATION' && msg.payload) {
    void displayTradingNotification(msg.payload);
  }
});

self.addEventListener('notificationclick', (event: SwNotificationEvent) => {
  event.notification.close();
  const data = event.notification.data || {};
  const symbol = data.symbol;
  const targetUrl = data.url || '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (clientList) => {
      for (const client of clientList) {
        await client.focus();
        if (symbol) {
          client.postMessage({ type: 'OPEN_ALERT_SYMBOL', symbol });
        }
        return;
      }
      await self.clients.openWindow(targetUrl);
    }),
  );
});
