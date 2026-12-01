'use client';

import type { ReactNode } from 'react';

export type Tone = 'primary' | 'success' | 'warning' | 'error';
export type Motion = 'idle' | 'print' | 'stop' | 'done';

export const STEP_LABELS = ['Paid', 'Queued', 'Preparing', 'Printing', 'Ready'];

/** Gradient endpoints for the status card, one per tone. */
const CARD_BACKGROUND: Record<Tone, string> = {
  primary: 'linear-gradient(160deg, rgb(var(--color-primary)), rgb(var(--color-primary-light)))',
  success: 'linear-gradient(160deg, #15803d, #22c55e)',
  warning: 'linear-gradient(160deg, #b45309, #f59e0b)',
  error: 'linear-gradient(160deg, #b91c1c, #dc2626)',
};

interface StatusCardProps {
  tone: Tone;
  motion: Motion;
  title: string;
  subtitle: ReactNode;
  /** Percentage pill. Omit to keep the slot empty so the card does not change height. */
  progress?: number;
  /** Index of the step in progress; 5 means every step is done. */
  step: number;
  failed?: boolean;
  delayed?: boolean;
}

/**
 * The one status card used for the whole post-payment journey: queued,
 * printing, failed and complete all share it, so the screens read as one.
 */
export function StatusCard({ tone, motion, title, subtitle, progress, step, failed, delayed }: StatusCardProps) {
  return (
    <div
      className="relative overflow-hidden rounded-2xl p-5 text-center text-white shadow-lg"
      style={{ background: CARD_BACKGROUND[tone] }}
    >
      <StatusPrinter tone={tone} motion={motion} />

      <h1 className="text-xl font-bold leading-tight">{title}</h1>
      {/* Two lines reserved: a longer subtitle in one state does not move the tracker. */}
      <p className="mx-auto mt-1 min-h-[2.5rem] max-w-[17rem] text-sm leading-5 text-white/85">{subtitle}</p>

      {/* Fixed-height slot so the card is the same size in every state. */}
      <div className="mt-2 flex h-7 items-center justify-center">
        {progress !== undefined && (
          <span className="rounded-full bg-white/20 px-3 py-1 text-xs font-bold tabular-nums">{progress}%</span>
        )}
      </div>

      <StepTracker step={step} failed={!!failed} delayed={!!delayed} />
    </div>
  );
}

/** The printer in the card. Its paper and badge move according to the motion. */
function StatusPrinter({ tone, motion }: { tone: Tone; motion: Motion }) {
  const badge =
    tone === 'success' ? (
      <g className="pp-badge text-success">
        <circle cx="128" cy="30" r="15" fill="#fff" />
        <path className="pp-tick" d="M121 30l5 5 9-10" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />
      </g>
    ) : tone === 'error' ? (
      <g className="pp-badge text-error">
        <circle cx="128" cy="30" r="15" fill="#fff" />
        <path d="M128 23v9M128 36v.5" stroke="currentColor" strokeWidth={3} strokeLinecap="round" />
      </g>
    ) : tone === 'warning' ? (
      <g className="pp-badge text-warning">
        <circle cx="128" cy="30" r="15" fill="#fff" />
        <path d="M128 23v8M128 35v.5" stroke="currentColor" strokeWidth={3} strokeLinecap="round" />
      </g>
    ) : null;

  return (
    <div className={`relative mx-auto mb-3 flex h-20 w-24 items-center justify-center pp-${motion}`}>
      {(tone === 'primary' || tone === 'warning') && <span className="pp-ring" aria-hidden="true" />}
      <svg viewBox="0 0 160 140" className="h-full w-full" aria-hidden="true">
        <ellipse cx="80" cy="130" rx="58" ry="6" fill="rgba(0,0,0,0.18)" />
        <rect className="pp-paper" x="50" y="10" width="60" height="58" rx="4" fill="#fff" />
        <line x1="60" y1="26" x2="100" y2="26" stroke="rgba(0,0,0,0.15)" strokeWidth={3} strokeLinecap="round" />
        <line x1="60" y1="38" x2="92" y2="38" stroke="rgba(0,0,0,0.15)" strokeWidth={3} strokeLinecap="round" />
        <line x1="60" y1="50" x2="96" y2="50" stroke="rgba(0,0,0,0.15)" strokeWidth={3} strokeLinecap="round" />
        <rect x="14" y="62" width="132" height="50" rx="12" fill="rgba(255,255,255,0.92)" />
        <circle cx="126" cy="84" r="5" fill="rgb(var(--color-success))" />
        <rect x="36" y="100" width="88" height="22" rx="5" fill="rgba(255,255,255,0.6)" />
        {badge}
      </svg>
    </div>
  );
}

/** Paid → Queued → Preparing → Printing → Ready. */
function StepTracker({ step, failed, delayed }: { step: number; failed: boolean; delayed: boolean }) {
  // Nodes sit between 10% and 90% of the width, so the fill covers 80% at most.
  const fillFraction = Math.min(step, STEP_LABELS.length - 1) / (STEP_LABELS.length - 1);

  return (
    <ol className="relative mt-3 flex w-full justify-between" aria-label="Print progress">
      <div aria-hidden="true" className="absolute left-[10%] right-[10%] top-[11px] h-0.5 bg-white/30" />
      <div
        aria-hidden="true"
        className="absolute left-[10%] top-[11px] h-0.5 bg-white transition-all duration-700 ease-out"
        style={{ width: `${fillFraction * 80}%` }}
      />
      {STEP_LABELS.map((label, i) => {
        const done = i === 0 || i < step;
        const current = !done && i === step;
        const flagged = current && (failed || delayed);
        return (
          <li key={label} className="relative flex w-12 flex-col items-center gap-1.5" aria-current={current ? 'step' : undefined}>
            <span
              className={`flex h-6 w-6 items-center justify-center rounded-full border-2 text-[11px] font-bold ${
                done
                  ? 'border-white bg-white text-primary'
                  : flagged
                    ? 'border-white bg-white text-error'
                    : current
                      ? 'border-white bg-white/25'
                      : 'border-white/40 bg-white/10 text-white/70'
              }`}
            >
              {done ? (
                '✓'
              ) : flagged ? (
                failed ? '×' : '!'
              ) : current ? (
                // A filled pulsing dot: "this is where your job is now".
                <span className="h-2 w-2 animate-pulse rounded-full bg-white" />
              ) : (
                i + 1
              )}
            </span>
            <span className={`text-[11px] ${current || done ? 'font-semibold text-white' : 'text-white/70'}`}>{label}</span>
          </li>
        );
      })}
    </ol>
  );
}
