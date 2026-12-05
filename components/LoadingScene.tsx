'use client';

import { useEffect, useState } from 'react';

const STYLES = `
@keyframes mprntPaperOut {
  0% { transform: translateY(0); opacity: 0; }
  15% { opacity: 1; }
  55% { transform: translateY(-34px); opacity: 1; }
  80% { transform: translateY(-34px); opacity: 0; }
  100% { transform: translateY(0); opacity: 0; }
}
@keyframes mprntDot {
  0%, 80%, 100% { transform: translateY(0); opacity: 0.35; }
  40% { transform: translateY(-6px); opacity: 1; }
}
@keyframes mprntLine {
  0% { background-position: -200% 0; }
  100% { background-position: 200% 0; }
}
@keyframes mprntRise {
  from { opacity: 0; transform: translateY(6px); }
  to { opacity: 1; transform: translateY(0); }
}
@keyframes mprntStackA { 0%, 100% { transform: translate(-14px, 4px) rotate(-8deg); } 50% { transform: translate(-6px, -4px) rotate(-3deg); } }
@keyframes mprntStackB { 0%, 100% { transform: translate(14px, 4px) rotate(8deg); } 50% { transform: translate(6px, -4px) rotate(3deg); } }
@keyframes mprntScan { 0% { top: 8%; opacity: 0; } 10% { opacity: 1; } 90% { opacity: 1; } 100% { top: 84%; opacity: 0; } }
@keyframes mprntRing { 0% { transform: scale(0.6); opacity: 0.9; } 100% { transform: scale(1.5); opacity: 0; } }
@keyframes mprntSpin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) {
  .mprnt-loading, .mprnt-loading * { animation: none !important; }
}
`;

export type LoadingVariant = 'printer' | 'stack' | 'scan' | 'ring';

interface LoadingSceneProps {
  /** Main line, for example "Getting your files". */
  title: string;
  /** Which animation fits the wait: printing, stacking files, scanning a page, or a secure ring. */
  variant?: LoadingVariant;
  /** Short lines that change every couple of seconds, so the wait always seems to move. */
  messages?: string[];
  /** Less space, for use inside a card. */
  compact?: boolean;
}

/**
 * The wait state used on every screen that loads something. A printer feeds out a sheet,
 * the dots move and the message changes, so the screen never looks frozen.
 */
export function LoadingScene({ title, variant = 'printer', messages = [], compact = false }: LoadingSceneProps) {
  const [step, setStep] = useState(0);

  useEffect(() => {
    if (messages.length < 2) return;
    const timer = setInterval(() => setStep((n) => (n + 1) % messages.length), 1800);
    return () => clearInterval(timer);
  }, [messages.length]);

  return (
    <div
      className={`mprnt-loading flex flex-col items-center text-center ${compact ? 'py-4' : 'py-10'}`}
      role="status"
      aria-live="polite"
    >
      <style>{STYLES}</style>

      <div className="relative h-20 w-24" aria-hidden="true">
        {variant === 'printer' && <PrinterVisual />}
        {variant === 'stack' && <StackVisual />}
        {variant === 'scan' && <ScanVisual />}
        {variant === 'ring' && <RingVisual />}
      </div>

      <p className={`${compact ? 'mt-3 text-base' : 'mt-5 text-lg'} font-semibold text-text`}>{title}</p>

      {messages.length > 0 && (
        <p
          key={step}
          className="mt-1 text-sm text-text-muted"
          style={{ animation: 'mprntRise 300ms ease-out both' }}
        >
          {messages[step]}
        </p>
      )}

      <div className="mt-4 flex items-center gap-1.5" aria-hidden="true">
        {[0, 1, 2].map((i) => (
          <span
            key={i}
            className="h-2 w-2 rounded-full bg-primary"
            style={{ animation: `mprntDot 1.2s ease-in-out ${i * 0.15}s infinite` }}
          />
        ))}
      </div>
    </div>
  );
}


function PrinterVisual() {
  return (
    <>
      <div
        className="absolute left-1/2 top-3 h-12 w-9 -translate-x-1/2 rounded-sm border border-border bg-white shadow-sm"
        style={{ animation: 'mprntPaperOut 2.2s ease-in-out infinite' }}
      >
        <div className="m-1.5 space-y-1">
          <div className="h-1 w-5/6 rounded bg-border" />
          <div className="h-1 w-full rounded bg-border" />
          <div className="h-1 w-2/3 rounded bg-border" />
        </div>
      </div>
      <div className="absolute bottom-0 left-0 right-0 h-10 rounded-xl bg-primary shadow-lg shadow-primary/20">
        <div className="mx-auto mt-2 h-1.5 w-10 rounded-full bg-white/40" />
        <div className="absolute bottom-2 left-3 h-1.5 w-1.5 rounded-full bg-amber-300" />
      </div>
    </>
  );
}

/** Two cards shuffle in and out, as a list being put in order. */
function StackVisual() {
  const card = 'absolute left-1/2 top-2 h-14 w-11 -translate-x-1/2 rounded-md border border-border bg-white shadow-md';
  return (
    <>
      <div className={card} style={{ animation: 'mprntStackA 2.4s ease-in-out infinite' }} />
      <div className={card} style={{ animation: 'mprntStackB 2.4s ease-in-out infinite' }} />
      <div className="absolute left-1/2 top-3 h-14 w-11 -translate-x-1/2 rounded-md border border-primary/40 bg-white shadow-lg">
        <div className="m-2 space-y-1.5">
          <div className="h-1 w-3/4 rounded bg-primary/40" />
          <div className="h-1 w-full rounded bg-border" />
          <div className="h-1 w-2/3 rounded bg-border" />
        </div>
      </div>
    </>
  );
}

/** A line sweeps down a page, as a page being read. */
function ScanVisual() {
  return (
    <div className="absolute left-1/2 top-0 h-full w-14 -translate-x-1/2 overflow-hidden rounded-md border border-border bg-white shadow-md">
      <div className="m-2 space-y-1.5">
        <div className="h-1 w-5/6 rounded bg-border" />
        <div className="h-1 w-full rounded bg-border" />
        <div className="h-1 w-3/4 rounded bg-border" />
        <div className="h-1 w-full rounded bg-border" />
        <div className="h-1 w-2/3 rounded bg-border" />
      </div>
      <div
        className="absolute left-0 right-0 h-0.5 bg-primary shadow-[0_0_8px_2px_rgba(22,101,52,0.35)]"
        style={{ animation: 'mprntScan 1.8s linear infinite' }}
      />
    </div>
  );
}

/** Rings pulse out from a centre, as a secure connection being checked. */
function RingVisual() {
  return (
    <div className="absolute inset-0 flex items-center justify-center">
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className="absolute h-14 w-14 rounded-full border-2 border-primary"
          style={{ animation: `mprntRing 1.8s ease-out ${i * 0.6}s infinite` }}
        />
      ))}
      <span className="relative flex h-12 w-12 items-center justify-center rounded-full bg-primary text-white shadow-lg shadow-primary/30">
        <svg className="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
        </svg>
      </span>
    </div>
  );
}

/** A grey bar that shimmers, standing in for a value that has not arrived yet. */
export function Shimmer({ className = '' }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-block rounded bg-border align-middle ${className}`}
      style={{
        background: 'linear-gradient(90deg, #e7e7e2 25%, #d6d6cf 37%, #e7e7e2 63%)',
        backgroundSize: '400% 100%',
        animation: 'mprntLine 1.4s ease-in-out infinite',
      }}
    >
      <style>{`@keyframes mprntLine { 0% { background-position: -200% 0; } 100% { background-position: 200% 0; } }`}</style>
    </span>
  );
}

/** Three dots that move in turn, for a short wait inside a button or line of text. */
export function LoadingDots() {
  return (
    <span className="inline-flex items-center gap-1 align-middle" aria-hidden="true">
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className="h-1.5 w-1.5 rounded-full bg-current"
          style={{ animation: `mprntDot 1.2s ease-in-out ${i * 0.15}s infinite` }}
        />
      ))}
    </span>
  );
}
