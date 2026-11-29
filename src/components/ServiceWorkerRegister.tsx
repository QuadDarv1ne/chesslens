'use client';

import { useEffect } from 'react';

// В dev service worker включается, если NEXT_PUBLIC_SW_DEV=true (для проверки PWA).
// Иначе — только в production.
export function ServiceWorkerRegister() {
  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
    const isProd = process.env.NODE_ENV === 'production';
    const swInDev = process.env.NEXT_PUBLIC_SW_DEV === 'true';
    if (!isProd && !swInDev) return;

    navigator.serviceWorker.register('/sw.js').catch((err) => {
      console.error('SW registration failed:', err);
    });
  }, []);

  return null;
}