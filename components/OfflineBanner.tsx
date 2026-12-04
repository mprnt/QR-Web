'use client';

import { useEffect, useState } from 'react';

/** True while the browser believes it has a connection. Server render assumes online. */
export function useOnline(): boolean {
  const [online, setOnline] = useState(true);
  useEffect(() => {
    setOnline(navigator.onLine);
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

/**
 * One app-wide strip: tells the customer the problem is their signal, not the
 * kiosk, and that nothing is lost. Briefly confirms when the connection returns.
 */
export function OfflineBanner() {
  const online = useOnline();
  const [justBack, setJustBack] = useState(false);
  const [wasOffline, setWasOffline] = useState(false);

  useEffect(() => {
    if (!online) {
      setWasOffline(true);
      setJustBack(false);
      return;
    }
    if (!wasOffline) return;
    setJustBack(true);
    const t = setTimeout(() => {
      setJustBack(false);
      setWasOffline(false);
    }, 2500);
    return () => clearTimeout(t);
  }, [online, wasOffline]);

  if (online && !justBack) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className={`fixed inset-x-0 top-0 z-50 px-4 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))] text-center text-xs font-semibold text-white shadow-md ${
        online ? 'bg-success' : 'bg-text'
      }`}
    >
      {online ? 'Back online' : 'No connection. Your progress is saved, and we will carry on when you are back online.'}
    </div>
  );
}
