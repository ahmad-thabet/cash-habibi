import { useEffect, useState } from 'react';

/**
 * #402: service-worker updates need an explicit yes. A new worker waits instead of taking
 * over mid-session; the shell offers a reload, which posts SKIP_WAITING, and the
 * controllerchange after activation reloads the page once.
 */
export function useSwUpdate(): { updateReady: boolean; applyUpdate: () => void } {
  const [waiting, setWaiting] = useState<ServiceWorkerRegistration | null>(null);
  useEffect(() => {
    if (!('serviceWorker' in navigator) || !import.meta.env.PROD) return;
    let cancelled = false;
    const onController = () => window.location.reload();
    navigator.serviceWorker.addEventListener('controllerchange', onController);
    navigator.serviceWorker
      .register('/sw.js')
      .then((r) => {
        if (cancelled) return;
        if (r.waiting && navigator.serviceWorker.controller) setWaiting(r);
        r.addEventListener('updatefound', () => {
          const w = r.installing;
          if (!w) return;
          w.addEventListener('statechange', () => {
            if (w.state === 'installed' && navigator.serviceWorker.controller) setWaiting(r);
          });
        });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      navigator.serviceWorker.removeEventListener('controllerchange', onController);
    };
  }, []);
  return {
    updateReady: waiting !== null,
    applyUpdate: () => waiting?.waiting?.postMessage({ type: 'SKIP_WAITING' }),
  };
}
