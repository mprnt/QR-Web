'use client';

import React, { createContext, useCallback, useContext, useEffect, useRef, useState, ReactNode } from 'react';
import {
  applyDocument,
  applySettings,
  defaultPrintJob,
  fitSettings,
  fromStored,
  getPricing,
  mergeServerSession,
  STORAGE_KEY,
  toStored,
  type Document,
  type JobPricing,
  type Payment,
  type Pricing,
  type PrintJob,
  type Settings,
} from '@/lib/jobState';
import { getKioskOffers, getSession, setSessionToken } from '@/lib/api/client';
import { APIError } from '@/lib/api/http';

export type { Document, JobPricing, Payment, Pricing, PrintJob, Settings } from '@/lib/jobState';

interface PrintJobContextType {
  printJob: PrintJob;
  /** False until saved state has been read back after a page load. Guards wait for it. */
  hydrated: boolean;
  updateDocument: (doc: Partial<Document>) => void;
  updateSettings: (settings: Partial<Settings>) => void;
  /** Re-reads what the kiosk offers now and fits the settings to it. */
  refreshOffers: () => Promise<void>;
  updatePricing: (pricing: Partial<Pricing>) => void;
  updatePayment: (payment: Partial<Payment>) => void;
  updateStatus: (status: PrintJob['status']) => void;
  calculatePrice: () => void;
  resetJob: () => void;
  setBackendSession: (sessionId: string, expiresAt: string, sessionToken?: string) => void;
  setPrintJobId: (printJobId: string, pricing?: JobPricing) => void;
  setKiosk: (kioskId: string) => void;
  /** 'loading' or 'error' while the kiosk's print options are being fetched (not saved). */
  optionsStatus: 'idle' | 'loading' | 'ready' | 'error';
  /** Fetch the kiosk's print options again, e.g. after a failed attempt. */
  reloadPrintOptions: () => void;
}

const PrintJobContext = createContext<PrintJobContextType | undefined>(undefined);

// localStorage, not sessionStorage: Android discards a backgrounded tab, which
// clears sessionStorage. Saved state must outlive that, or a customer who
// switches apps mid-upload or mid-payment loses their place.
// Saved state is kept for an hour past the session window: enough to come back
// from an app switch or a payment app, not for a finished job to linger on the phone.
const STALE_AFTER_EXPIRY_MS = 60 * 60_000;

function isStale(job: PrintJob): boolean {
  if (job.status === 'complete') return true;
  const expiresAt = job.expiresAt ? Date.parse(job.expiresAt) : NaN;
  return Number.isNaN(expiresAt) || Date.now() > expiresAt + STALE_AFTER_EXPIRY_MS;
}

function readStored(): PrintJob | null {
  try {
    const job = fromStored(window.localStorage.getItem(STORAGE_KEY));
    if (job && isStale(job)) {
      window.localStorage.removeItem(STORAGE_KEY);
      return null;
    }
    return job;
  } catch {
    return null;
  }
}

function writeStored(job: PrintJob) {
  try {
    if (job.backendSessionId) {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(toStored(job)));
    } else {
      window.localStorage.removeItem(STORAGE_KEY);
    }
  } catch {
    // Private mode or storage full: the app still works, it just cannot survive a reload.
  }
}

/** The backend no longer has this session for us: 404/410 expired, 401/403 bad token. */
function isSessionGone(err: unknown): boolean {
  if (!(err instanceof APIError)) return false;
  return (
    err.statusCode === 404 ||
    err.statusCode === 410 ||
    err.code === 'SESSION_TOKEN_INVALID' ||
    err.code === 'SESSION_TOKEN_REQUIRED'
  );
}

export function PrintJobProvider({ children }: { children: ReactNode }) {
  const [printJob, setPrintJob] = useState<PrintJob>(defaultPrintJob);
  const [hydrated, setHydrated] = useState(false);
  const [optionsStatus, setOptionsStatus] = useState<PrintJobContextType['optionsStatus']>('idle');
  const [optionsAttempt, setOptionsAttempt] = useState(0);
  const hydrating = useRef(false);

  // Restore after a reload, then let the backend correct what it knows better
  // (expiry, and above all whether the job was paid while the page was away).
  useEffect(() => {
    if (hydrating.current) return;
    hydrating.current = true;

    const stored = readStored();
    if (stored) {
      setSessionToken(stored.sessionToken);
      setPrintJob(stored);
    }
    setHydrated(true);

    if (stored?.backendSessionId) {
      getSession(stored.backendSessionId)
        .then((server) => setPrintJob((prev) => mergeServerSession(prev, server)))
        .catch((err) => {
          console.warn('Could not refresh session from backend', err);
          // Keeping a dead session only leads to a loop of failing requests.
          if (isSessionGone(err)) resetJobRef.current();
        });
    }
  }, []);

  useEffect(() => {
    if (printJob.createdAt !== 0) return;

    const createdAt = Date.now();
    setPrintJob(prev => ({
      ...prev,
      sessionId: `S${createdAt}`,
      createdAt,
    }));
  }, [printJob.createdAt]);

  useEffect(() => {
    if (hydrated) writeStored(printJob);
  }, [hydrated, printJob]);

  // Only a real token is pushed. An undefined token (the default job, before
  // restore) must leave the saved-token fallback in place: `null` means
  // "explicitly no token", and would silently stop every status request.
  useEffect(() => {
    if (printJob.sessionToken !== undefined) setSessionToken(printJob.sessionToken);
  }, [printJob.sessionToken]);

  // What the kiosk can print, and at what price, is set by the backend per
  // kiosk, so it is fetched rather than assumed. Settings are fitted to it as
  // soon as it arrives, so the screen never shows a choice the kiosk cannot
  // make. Called on load and again on the settings and review screens, so a
  // change the backend makes mid-flow is picked up before the customer pays.
  const kioskIdRef = useRef(printJob.kioskId);
  kioskIdRef.current = printJob.kioskId;

  const refreshOffers = useCallback(() => {
    const kioskId = kioskIdRef.current;
    if (!kioskId) return Promise.resolve();
    return getKioskOffers(kioskId)
      .then((offers) => {
        setPrintJob(prev => {
          if (prev.kioskId !== kioskId) return prev;
          const settings = fitSettings(prev.settings, offers);
          return { ...prev, offers, settings, pricing: getPricing(settings, prev.document, offers) };
        });
      })
      .catch((err) => console.warn('Could not load kiosk offers', err));
  }, []);

  useEffect(() => {
    if (hydrated && printJob.kioskId) void refreshOffers();
  }, [hydrated, printJob.kioskId, refreshOffers]);

  const setBackendSession = useCallback((sessionId: string, expiresAt: string, sessionToken?: string) => {
    // Set synchronously too, so a call made right after this one is authorised.
    setSessionToken(sessionToken);
    setPrintJob(prev => ({
      ...prev,
      backendSessionId: sessionId,
      sessionToken,
      expiresAt,
    }));
  }, []);

  const setPrintJobId = useCallback((printJobId: string, pricing?: JobPricing) => {
    setPrintJob(prev => ({
      ...prev,
      printJobId,
      jobPricing: pricing,
      jobStale: undefined,
    }));
  }, []);

  const updateDocument = useCallback((doc: Partial<Document>) => {
    setPrintJob(prev => applyDocument(prev, doc));
  }, []);

  const updateSettings = useCallback((settings: Partial<Settings>) => {
    setPrintJob(prev => applySettings(prev, settings));
  }, []);

  const updatePricing = useCallback((pricing: Partial<Pricing>) => {
    setPrintJob(prev => ({
      ...prev,
      pricing: { ...prev.pricing, ...pricing },
    }));
  }, []);

  const updatePayment = useCallback((payment: Partial<Payment>) => {
    setPrintJob(prev => ({
      ...prev,
      payment: { ...prev.payment, ...payment },
    }));
  }, []);

  const updateStatus = useCallback((status: PrintJob['status']) => {
    setPrintJob(prev => ({ ...prev, status }));
  }, []);

  const calculatePrice = useCallback(() => {
    setPrintJob(prev => ({
      ...prev,
      pricing: getPricing(prev.settings, prev.document, prev.offers),
    }));
  }, []);

  // Keeps the kiosk and its offers so "print another" / "start over" can go straight back.
  const resetJob = useCallback(() => {
    setSessionToken(null);
    setPrintJob(prev => {
      const settings = fitSettings(defaultPrintJob.settings, prev.offers);
      return {
        ...defaultPrintJob,
        kioskId: prev.kioskId,
        offers: prev.offers,
        settings,
        pricing: getPricing(settings, defaultPrintJob.document, prev.offers),
      };
    });
  }, []);

  // The restore effect runs before resetJob is defined; it calls through this ref.
  const resetJobRef = useRef(resetJob);
  resetJobRef.current = resetJob;

  // Another kiosk has other paper, prices and limits: its options must not be reused.
  const setKiosk = useCallback((kioskId: string) => {
    setPrintJob(prev => ({
      ...prev,
      kioskId,
      printOptions: prev.kioskId === kioskId ? prev.printOptions : null,
    }));
  }, []);

  return (
    <PrintJobContext.Provider
      value={{
        printJob,
        hydrated,
        updateDocument,
        updateSettings,
        refreshOffers,
        updatePricing,
        updatePayment,
        updateStatus,
        calculatePrice,
        resetJob,
        setBackendSession,
        setPrintJobId,
        setKiosk,
        optionsStatus,
        reloadPrintOptions,
      }}
    >
      {children}
    </PrintJobContext.Provider>
  );
}

export function usePrintJob() {
  const context = useContext(PrintJobContext);
  if (!context) {
    throw new Error('usePrintJob must be used within PrintJobProvider');
  }
  return context;
}

/** Where to send someone who has no usable session: back to their kiosk if known. */
export function homeHref(kioskId: string | undefined): string {
  return kioskId ? `/?kioskId=${encodeURIComponent(kioskId)}` : '/';
}
