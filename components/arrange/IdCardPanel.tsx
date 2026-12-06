'use client';

import type { SourceFile } from '@/lib/api/client';

interface Props {
  front: SourceFile;
  back: SourceFile;
  thumbnails: Record<string, string>;
  /** The A4 page as it will print, from the server. Null while it is being made. */
  sheet: string | null;
  sheetLoading: boolean;
  busy: boolean;
  onSwap: () => void;
  onTurnOff: () => void;
}

/** One side of the card: a card-shaped frame with the photo, a label and its name. */
function Side({ label, file, thumbnail }: { label: string; file: SourceFile; thumbnail?: string }) {
  return (
    <div className="min-w-0">
      <p className="mb-2 text-xs font-bold uppercase tracking-wider text-primary">{label}</p>
      <div className="relative aspect-[1.585/1] w-full overflow-hidden rounded-xl border border-border bg-white shadow-sm">
        {thumbnail ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={thumbnail} alt={`${label} side: ${file.filename}`} className="h-full w-full object-contain" />
        ) : (
          <div className="absolute inset-0 animate-pulse bg-surface-secondary" />
        )}
      </div>
      <p className="mt-2 truncate text-sm font-medium text-text" title={file.filename}>
        {file.filename}
      </p>
    </div>
  );
}

/**
 * Both sides of one ID card, on one side of one sheet. Front goes on the left and back on
 * the right, each at its true size. The sheet below is the page exactly as the server builds it.
 */
export function IdCardPanel({ front, back, thumbnails, sheet, sheetLoading, busy, onSwap, onTurnOff }: Props) {
  return (
    <section aria-labelledby="id-card-title" className="space-y-5 rounded-2xl border border-primary/25 bg-surface p-4 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id="id-card-title" className="text-lg font-bold text-text">
            ID card, both sides on one page
          </h2>
          <p className="text-sm text-text-muted">Front on the left, back on the right, one side of one sheet, at true card size.</p>
        </div>
        <button
          onClick={onTurnOff}
          disabled={busy}
          className="flex-shrink-0 rounded-lg px-2 py-1 text-sm font-semibold text-text-muted underline-offset-2 hover:text-text hover:underline disabled:opacity-40"
        >
          Turn off
        </button>
      </div>

      <div className="grid grid-cols-[1fr_auto_1fr] items-start gap-3">
        <Side label="Front" file={front} thumbnail={thumbnails[front.id]} />
        <div className="flex h-full flex-col items-center justify-center pt-7">
          <button
            onClick={onSwap}
            disabled={busy}
            aria-label="Swap front and back"
            className="flex h-11 w-11 items-center justify-center rounded-full border border-border bg-surface text-primary shadow-sm transition-transform hover:bg-primary/5 active:scale-90 disabled:opacity-40"
          >
            <svg className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" d="M7 16V4m0 0L3 8m4-4l4 4m6 0v12m0 0l4-4m-4 4l-4-4" />
            </svg>
          </button>
        </div>
        <Side label="Back" file={back} thumbnail={thumbnails[back.id]} />
      </div>

      <div>
        <p className="mb-2 text-sm font-semibold text-text">How the page prints</p>
        <div className="mx-auto flex justify-center rounded-xl bg-surface-secondary p-4">
          {sheet ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={sheet}
              alt="Preview of the printed page with both sides"
              className="max-h-72 w-auto rounded-md border border-border bg-white shadow-md transition-opacity duration-300"
            />
          ) : (
            <div
              className={`h-56 w-40 rounded-md border border-border bg-white ${sheetLoading ? 'animate-pulse' : ''}`}
              aria-label="Preparing the page preview"
            />
          )}
        </div>
      </div>
    </section>
  );
}
