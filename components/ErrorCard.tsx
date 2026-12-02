'use client';

import type { ReactNode } from 'react';

interface ErrorCardProps {
  /** error: something failed. warning: not the customer's fault / take care. */
  tone?: 'error' | 'warning';
  title: string;
  /** Plain words: what happened. */
  message: ReactNode;
  /** Is my money / file safe? Say so whenever it is true. */
  reassurance?: string;
  /** The one thing to do next. */
  action?: { label: string; onClick: () => void };
  /** A quiet second option. */
  secondary?: { label: string; onClick: () => void };
  /** Extra content under the message, e.g. a SupportBlock. */
  footer?: ReactNode;
}

/**
 * The single way the QR flow shows a problem: what happened, whether anything
 * is at risk, and one clear next step. Shown where the problem happened, so the
 * customer keeps their place instead of being sent to a separate error page.
 */
export function ErrorCard({ tone = 'error', title, message, reassurance, action, secondary, footer }: ErrorCardProps) {
  const isError = tone === 'error';
  return (
    <div
      role="alert"
      className={`rounded-xl border p-4 animate-on-scroll ${
        isError ? 'border-error/25 bg-error/5' : 'border-warning/30 bg-warning/10'
      }`}
    >
      <div className="flex items-start gap-3">
        <span
          className={`flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full ${
            isError ? 'bg-error/10 text-error' : 'bg-warning/15 text-warning'
          }`}
          aria-hidden="true"
        >
          <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01M5.07 19h13.86a2 2 0 001.71-3L13.71 4a2 2 0 00-3.42 0L3.36 16a2 2 0 001.71 3z" />
          </svg>
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="font-bold leading-tight text-text">{title}</h2>
          <p className="mt-1 text-sm text-text">{message}</p>
          {reassurance && <p className="mt-1.5 text-sm font-medium text-text-muted">{reassurance}</p>}
          {footer}
          {(action || secondary) && (
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
              {action && (
                <button
                  onClick={action.onClick}
                  className="rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-white transition-all hover:bg-primary-dark"
                >
                  {action.label}
                </button>
              )}
              {secondary && (
                <button onClick={secondary.onClick} className="text-sm font-medium text-primary hover:underline">
                  {secondary.label}
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
