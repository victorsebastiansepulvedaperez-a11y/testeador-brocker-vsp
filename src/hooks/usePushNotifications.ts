import { useCallback, useEffect, useState } from 'react';
import type { AppNotification } from '../lib/types';

export type BrowserPushPermission = 'default' | 'granted' | 'denied' | 'unsupported';
export type ServiceWorkerState = 'checking' | 'ready' | 'unsupported' | 'error';

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

interface UsePushNotificationsOptions {
  apiFetch: <T>(url: string, options?: RequestInit) => Promise<T>;
  token: string | null;
  onOpenSymbol?: (symbol: string) => void;
}

export function usePushNotifications({
  apiFetch,
  token,
  onOpenSymbol,
}: UsePushNotificationsOptions) {
  const isNotificationSupported =
    typeof window !== 'undefined' && 'Notification' in window && 'serviceWorker' in navigator;

  const [permission, setPermission] = useState<BrowserPushPermission>(() =>
    isNotificationSupported ? (Notification.permission as BrowserPushPermission) : 'unsupported',
  );
  const [swState, setSwState] = useState<ServiceWorkerState>(() =>
    typeof navigator !== 'undefined' && 'serviceWorker' in navigator ? 'checking' : 'unsupported',
  );
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // Check Service Worker registration and existing PushSubscription on mount
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
      setSwState('unsupported');
      return;
    }

    let cancelled = false;

    const inspectRegistration = async () => {
      try {
        const reg = await navigator.serviceWorker.ready;
        if (cancelled) return;
        setSwState('ready');
        if ('pushManager' in reg) {
          const existing = await reg.pushManager.getSubscription();
          if (cancelled) return;
          setPushSubscribed(Boolean(existing));
          if (existing && token) {
            void apiFetch('/api/push/subscribe', {
              method: 'POST',
              body: JSON.stringify({ subscription: existing.toJSON() }),
            }).catch(() => {});
          }
        }
      } catch {
        if (!cancelled) setSwState('error');
      }
    };

    void inspectRegistration();
    return () => {
      cancelled = true;
    };
  }, [apiFetch, token]);

  // Listen for notificationclick messages from the Service Worker
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;

    const handleSwMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; symbol?: string } | undefined;
      if (data?.type === 'OPEN_ALERT_SYMBOL' && data.symbol && onOpenSymbol) {
        onOpenSymbol(data.symbol);
      }
    };

    navigator.serviceWorker.addEventListener('message', handleSwMessage);
    return () => {
      navigator.serviceWorker.removeEventListener('message', handleSwMessage);
    };
  }, [onOpenSymbol]);

  const showViaServiceWorker = useCallback(
    async (notif: Pick<AppNotification, 'id' | 'title' | 'message' | 'symbol' | 'severity'>) => {
      if (!isNotificationSupported || Notification.permission !== 'granted') return false;
      try {
        const reg = await navigator.serviceWorker.ready;
        const payload = {
          id: notif.id,
          title: notif.title,
          message: notif.message,
          symbol: notif.symbol,
          severity: notif.severity,
        };
        if (navigator.serviceWorker.controller) {
          navigator.serviceWorker.controller.postMessage({
            type: 'SHOW_TRADING_NOTIFICATION',
            payload,
          });
          return true;
        }
        await reg.showNotification(notif.title, {
          body: notif.message,
          icon: '/pwa-192x192.png',
          badge: '/pwa-192x192.png',
          tag: notif.id,
          data: {
            symbol: notif.symbol,
            url: notif.symbol ? `/?symbol=${encodeURIComponent(notif.symbol)}` : '/',
          },
        });
        return true;
      } catch {
        return false;
      }
    },
    [isNotificationSupported],
  );

  // Trigger native Service Worker notification when tab is backgrounded / inactive
  const notifyIfBackground = useCallback(
    (notif: AppNotification) => {
      if (!isNotificationSupported || Notification.permission !== 'granted') return;
      const isInactive =
        typeof document !== 'undefined' &&
        (document.visibilityState !== 'visible' || !document.hasFocus());
      if (isInactive) {
        void showViaServiceWorker(notif);
      }
    },
    [isNotificationSupported, showViaServiceWorker],
  );

  const enablePush = useCallback(async () => {
    if (!isNotificationSupported) {
      setStatusMessage('Tu navegador no soporta Service Workers ni Notificaciones Push.');
      return false;
    }

    setBusy(true);
    setStatusMessage(null);
    try {
      const nextPermission =
        Notification.permission === 'granted'
          ? 'granted'
          : ((await Notification.requestPermission()) as BrowserPushPermission);
      setPermission(nextPermission);

      if (nextPermission !== 'granted') {
        setStatusMessage(
          nextPermission === 'denied'
            ? 'Permiso bloqueado en el navegador. Habilita "Notificaciones" en el candado de la barra de direcciones (o abre la app fuera del marco previo).'
            : 'Permiso cancelado. Acepta las notificaciones del navegador para recibir alertas con la pestaña inactiva.',
        );
        return false;
      }

      const reg = await navigator.serviceWorker.ready;
      setSwState('ready');

      let subscribedRemote = false;
      if ('PushManager' in window && 'pushManager' in reg) {
        try {
          const { publicKey } = await apiFetch<{ publicKey: string }>('/api/push/vapid-public-key');
          let subscription = await reg.pushManager.getSubscription();
          if (!subscription) {
            subscription = await reg.pushManager.subscribe({
              userVisibleOnly: true,
              applicationServerKey: urlBase64ToUint8Array(publicKey),
            });
          }
          await apiFetch('/api/push/subscribe', {
            method: 'POST',
            body: JSON.stringify({ subscription: subscription.toJSON() }),
          });
          setPushSubscribed(true);
          subscribedRemote = true;
        } catch {
          // Some browsers/iframes allow SW Notification.showNotification while blocking remote FCM endpoints
          setPushSubscribed(false);
        }
      }

      await showViaServiceWorker({
        id: `PUSH-WELCOME-${Date.now()}`,
        title: 'Alertas Push Activadas · Vértice Bursátil',
        message: subscribedRemote
          ? 'Recibirás señales de compra/venta y alertas de precios incluso con la pestaña inactiva o cerrada.'
          : 'Service Worker listo: recibirás alertas nativas del navegador cuando la pestaña esté en segundo plano.',
        severity: 'success',
      });

      setStatusMessage(
        subscribedRemote
          ? 'Notificaciones Push activadas (Web Push + Service Worker en segundo plano).'
          : 'Notificaciones nativas del Service Worker activadas para pestaña en segundo plano.',
      );
      return true;
    } catch (err: unknown) {
      setStatusMessage(
        err instanceof Error ? err.message : 'No se pudo activar el canal push en este navegador.',
      );
      return false;
    } finally {
      setBusy(false);
    }
  }, [apiFetch, isNotificationSupported, showViaServiceWorker]);

  const disablePush = useCallback(async () => {
    setBusy(true);
    setStatusMessage(null);
    try {
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.ready;
        const existing = await reg.pushManager?.getSubscription();
        if (existing) {
          const endpoint = existing.endpoint;
          await existing.unsubscribe();
          await apiFetch('/api/push/unsubscribe', {
            method: 'POST',
            body: JSON.stringify({ endpoint }),
          }).catch(() => {});
        }
      }
      setPushSubscribed(false);
      setStatusMessage('Suscripción push desactivada en este dispositivo.');
    } finally {
      setBusy(false);
    }
  }, [apiFetch]);

  const sendTestPush = useCallback(async () => {
    if (!isNotificationSupported) return;
    setBusy(true);
    setStatusMessage(null);
    try {
      if (Notification.permission !== 'granted') {
        const granted = await enablePush();
        if (!granted) return;
      }
      const res = await apiFetch<{ ok: boolean; sent: number; notification: AppNotification }>(
        '/api/push/test',
        { method: 'POST' },
      );
      if (res.sent === 0) {
        await showViaServiceWorker(res.notification);
      }
      setStatusMessage('Alerta de prueba enviada mediante Service Worker.');
    } catch (err: unknown) {
      setStatusMessage(
        err instanceof Error ? err.message : 'No se pudo enviar la notificación de prueba.',
      );
    } finally {
      setBusy(false);
    }
  }, [apiFetch, enablePush, isNotificationSupported, showViaServiceWorker]);

  return {
    isSupported: isNotificationSupported,
    permission,
    swState,
    pushSubscribed,
    busy,
    statusMessage,
    enablePush,
    disablePush,
    sendTestPush,
    notifyIfBackground,
  };
}
