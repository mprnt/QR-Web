'use client';

import { useEffect, useRef, useState } from 'react';
import { formatINR, pluralize } from '@/lib/format';

/**
 * The price area on Review & Confirm. While the kiosk confirms the price it walks through
 * the steps in order, so the wait reads as work in progress rather than a frozen screen.
 * The steps are timed for the customer; the price itself is the server's answer.
 */

const STEPS: { label: string; from: number }[] = [
  { label: 'Checking this printer can print your choices', from: 0 },
  { label: 'Counting pages and copies', from: 1400 },
  { label: 'Working out your price', from: 2800 },
  { label: 'Locking the price for your order', from: 4600 },
];

const STYLES = `
@keyframes mprntPriceRise { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
@keyframes mprntPriceSweep { from { transform: translateX(-100%); } to { transform: translateX(350%); } }
@keyframes mprntPricePop { 0% { transform: scale(0.6); opacity: 0; } 60% { transform: scale(1.12); opacity: 1; } 100% { transform: scale(1); } }
@keyframes mprntPriceTick { from { opacity: 0.2; transform: translateY(4px); } to { opacity: 1; transform: none; } }
@media (prefers-reduced-motion: reduce) {
  .mprnt-price, .mprnt-price * { animation: none !important; transition: none !important; }
}
`;

function usePrefersReducedMotion(): boolean {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReduce(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return reduce;
}

/** Counts from the last shown amount up to `target`, easing out. Jumps when motion is reduced. */
export function useCountUp(target: number | null, duration = 900): number | null {
  const reduce = usePrefersReducedMotion();
  const [value, setValue] = useState<number | null>(target);
  const shown = useRef<number>(0);

  useEffect(() => {
    if (target === null) return;
    if (reduce) {
      shown.current = target;
      setValue(target);
      return;
    }
    const from = shown.current;
    const start = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      const current = from + (target - from) * eased;
      setValue(current);
      if (t < 1) {
        frame = requestAnimationFrame(tick);
      } else {
        shown.current = target;
      }
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target, duration, reduce]);

  return value;
}

/** Live elapsed seconds while `active` is true. Resets each time it becomes active. */
function useElapsed(active: boolean): number {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (!active) return;
    const started = performance.now();
    setElapsed(0);
    const timer = setInterval(() => setElapsed((performance.now() - started) / 1000), 250);
    return () => clearInterval(timer);
  }, [active]);
  return elapsed;
}

interface Props {
  /** True while the price is being confirmed. */
  syncing: boolean;
  /** The confirmed total, or null until the kiosk has priced the job. */
  total: number | null;
  pricePerPage: number | null;
  pages: number;
  /** What one unit of pricePerPage counts: a page, or a two-sided sheet. */
  unit?: 'page' | 'sheet';
  copies: number;
}

export function PriceConfirm({ syncing, total, pricePerPage, pages, unit = 'page', copies }: Props) {
  const elapsed = useElapsed(syncing);
  const amount = useCountUp(total);
  const reduce = usePrefersReducedMotion();

  let stepIndex = -1;
  if (syncing) {
    stepIndex = 0;
    STEPS.forEach((s, i) => {
      if (elapsed * 1000 >= s.from) stepIndex = i;
    });
  }
  const confirmed = !syncing && total !== null;

  return (
    <div className="mprnt-price space-y-4">
      <style>{STYLES}</style>

      {syncing && (
        <div className="space-y-4" role="status" aria-live="polite" style={{ animation: 'mprntPriceRise 300ms ease-out both' }}>
          <ol className="space-y-2.5">
            {STEPS.map((step, i) => {
              const done = i < stepIndex;
              const active = i === stepIndex;
              return (
                <li
                  key={step.label}
                  className="flex items-center gap-3"
                  style={{ opacity: i > stepIndex ? 0.45 : 1, transition: 'opacity 300ms ease' }}
                >
                  <span
                    className={`flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full text-xs font-bold transition-colors duration-300 ${
                      done ? 'bg-primary text-white' : active ? 'bg-primary/15 text-primary ring-2 ring-primary/40' : 'bg-border text-text-muted'
                    }`}
                  >
                    {done ? (
                      <span style={reduce ? undefined : { animation: 'mprntPricePop 350ms ease-out both' }}>✓</span>
                    ) : active ? (
                      <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-primary" />
                    ) : (
                      i + 1
                    )}
                  </span>
                  <span className={`text-sm ${active ? 'font-semibold text-text' : done ? 'text-text' : 'text-text-muted'}`}>{step.label}</span>
                </li>
              );
            })}
          </ol>

          <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-border" aria-hidden="true">
            <span
              className="absolute inset-y-0 left-0 w-1/3 rounded-full bg-primary/80"
              style={reduce ? { width: '60%' } : { animation: 'mprntPriceSweep 1.4s ease-in-out infinite' }}
            />
          </div>

          <p className="text-xs text-text-muted tabular-nums">
            {elapsed.toFixed(1)}s · your total appears here as soon as it is locked
          </p>
        </div>
      )}

      {!syncing && total === null && (
        <p className="text-sm text-text-muted">Your total appears here once the printer has confirmed it.</p>
      )}

      {confirmed && (
        <div className="flex items-end justify-between gap-3" style={{ animation: 'mprntPriceRise 300ms ease-out both' }}>
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wider text-primary">Price confirmed</p>
            <p className="text-sm text-text-muted tabular-nums">
              {pricePerPage !== null ? `${formatINR(pricePerPage)} × ${pluralize(pages, unit)}` : pluralize(pages, unit)}
              {copies > 1 ? ` × ${copies} copies` : ''}
            </p>
          </div>
          <p
            className="text-3xl font-extrabold tabular-nums text-primary"
            style={reduce ? undefined : { animation: 'mprntPricePop 450ms ease-out both' }}
            aria-live="polite"
          >
            {amount === null ? '—' : formatINR(amount)}
          </p>
        </div>
      )}
    </div>
  );
}
