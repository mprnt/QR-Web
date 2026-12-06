'use client';

import { bytesPerSecond, secondsLeft } from '@/lib/uploadQueue';
import { formatBytes, pluralize } from '@/lib/format';

export type UploadStage = 'preparing' | 'sending' | 'checking';

export interface UploadingFile {
  name: string;
  size: number;
  /** Bytes sent so far for this file. Never goes back, even when a retry starts. */
  sent: number;
  status: 'waiting' | 'sending' | 'done' | 'failed';
}

interface Props {
  stage: UploadStage;
  files: UploadingFile[];
  totalBytes: number;
  sentBytes: number;
  /** When the customer picked the files. The clock starts here and does not restart. */
  startedAt: number;
  /** When the bytes started to move. Speed and time left are measured from here. */
  sendingStartedAt: number | null;
  now: number;
  note: string | null;
}

const STAGES: { key: UploadStage; label: string }[] = [
  { key: 'preparing', label: 'Prepare' },
  { key: 'sending', label: 'Send' },
  { key: 'checking', label: 'Check' },
];

function formatDuration(totalSeconds: number): string {
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return m > 0 ? `${m}m ${String(s).padStart(2, '0')}s` : `${s}s`;
}

const HEADINGS: Record<UploadStage, { title: string; sub: string }> = {
  preparing: { title: 'Getting your files ready', sub: 'Large photos are made print-sized first. This is quick.' },
  sending: { title: 'Sending your files', sub: 'Keep this page open until they arrive.' },
  checking: { title: 'Checking your files', sub: 'Almost there. Each file is checked before it is saved.' },
};

/**
 * What the customer sees while files go up: the stage, one smooth bar, the time so far,
 * and each file's own state. Everything moves forward only.
 */
export function UploadProgress({ stage, files, totalBytes, sentBytes, startedAt, sendingStartedAt, now, note }: Props) {
  const elapsedMs = Math.max(0, now - startedAt);
  const percent = totalBytes > 0 ? Math.min(100, Math.floor((sentBytes / totalBytes) * 100)) : 0;
  const sendingMs = sendingStartedAt === null ? 0 : Math.max(0, now - sendingStartedAt);
  const speed = stage === 'sending' ? bytesPerSecond(sentBytes, sendingMs) : null;
  const left = stage === 'sending' ? secondsLeft(sentBytes, totalBytes, sendingMs) : null;
  const stageIndex = STAGES.findIndex((s) => s.key === stage);
  const heading = HEADINGS[stage];
  const indeterminate = stage !== 'sending';

  return (
    <div className="w-full space-y-5 text-left" role="status" aria-live="polite">
      <style>{`
        @keyframes mprnt-shimmer { from { transform: translateX(-100%); } to { transform: translateX(300%); } }
        @keyframes mprnt-rise { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
      `}</style>

      <div>
        <p className="text-xl font-bold text-text">{heading.title}</p>
        <p className="text-sm text-text-muted">{heading.sub}</p>
      </div>

      {/* Stages */}
      <ol className="flex items-center gap-2" aria-label="Upload stages">
        {STAGES.map((s, i) => {
          const done = i < stageIndex;
          const active = i === stageIndex;
          return (
            <li key={s.key} className="flex flex-1 items-center gap-2">
              <span
                className={`flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full text-xs font-bold transition-colors duration-300 ${
                  done ? 'bg-primary text-white' : active ? 'bg-primary/15 text-primary ring-2 ring-primary/40' : 'bg-border text-text-muted'
                }`}
              >
                {done ? '✓' : i + 1}
              </span>
              <span className={`text-sm font-semibold ${active || done ? 'text-text' : 'text-text-muted'}`}>{s.label}</span>
              {i < STAGES.length - 1 && (
                <span className="mx-1 h-0.5 flex-1 overflow-hidden rounded bg-border">
                  <span
                    className="block h-full bg-primary transition-[width] duration-500 ease-out"
                    style={{ width: done ? '100%' : '0%' }}
                  />
                </span>
              )}
            </li>
          );
        })}
      </ol>

      {/* One bar: determinate while bytes move, a sweep while the phone or the server works. */}
      <div>
        <div
          role="progressbar"
          aria-label="Upload progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={indeterminate ? undefined : percent}
          className="relative h-3 w-full overflow-hidden rounded-full bg-border"
        >
          {indeterminate ? (
            <span
              className="absolute inset-y-0 left-0 w-1/3 rounded-full bg-primary/80"
              style={{ animation: 'mprnt-shimmer 1.4s ease-in-out infinite' }}
            />
          ) : (
            <span
              className="absolute inset-y-0 left-0 rounded-full bg-primary transition-[width] duration-500 ease-out"
              style={{ width: `${percent}%` }}
            />
          )}
        </div>
        <div className="mt-2 flex justify-between text-sm text-text-muted">
          <span>{totalBytes > 0 ? `${formatBytes(sentBytes)} of ${formatBytes(totalBytes)}` : 'Working…'}</span>
          {!indeterminate && <span className="font-semibold text-text tabular-nums">{percent}%</span>}
        </div>
      </div>

      {note && <p className="rounded-lg bg-warning/10 px-3 py-2 text-sm text-text">{note}</p>}

      <dl className="grid grid-cols-3 gap-2 text-center text-sm">
        <div className="rounded-xl bg-surface-secondary p-3">
          <dt className="text-xs text-text-muted">Elapsed</dt>
          <dd className="font-semibold text-text tabular-nums">{formatDuration(Math.floor(elapsedMs / 1000))}</dd>
        </div>
        <div className="rounded-xl bg-surface-secondary p-3">
          <dt className="text-xs text-text-muted">Speed</dt>
          <dd className="font-semibold text-text tabular-nums">{speed ? `${formatBytes(speed)}/s` : '—'}</dd>
        </div>
        <div className="rounded-xl bg-surface-secondary p-3">
          <dt className="text-xs text-text-muted">Left</dt>
          <dd className="font-semibold text-text tabular-nums">
            {stage !== 'sending' ? '—' : left === null ? 'Working it out…' : `About ${formatDuration(left)}`}
          </dd>
        </div>
      </dl>

      <ul className="space-y-2">
        {files.map((file, index) => {
          const filePercent = file.size > 0 ? Math.min(100, Math.floor((file.sent / file.size) * 100)) : 0;
          return (
            <li
              key={`${file.name}-${index}`}
              className="rounded-xl border border-border bg-surface p-3"
              style={{ animation: 'mprnt-rise 300ms ease-out both', animationDelay: `${index * 60}ms` }}
            >
              <div className="flex items-center gap-3">
                <span className="flex h-6 w-6 flex-shrink-0 items-center justify-center">
                  {file.status === 'done' ? (
                    <span className="text-primary font-bold">✓</span>
                  ) : file.status === 'failed' ? (
                    <span className="text-danger font-bold">!</span>
                  ) : file.status === 'sending' ? (
                    <span className="h-4 w-4 animate-spin rounded-full border-2 border-primary border-t-transparent" />
                  ) : (
                    <span className="h-2 w-2 rounded-full bg-border" />
                  )}
                </span>
                <span className="min-w-0 flex-1 truncate text-sm font-medium text-text">{file.name}</span>
                <span className="text-xs text-text-muted tabular-nums">
                  {file.status === 'done' ? 'Sent' : file.status === 'sending' ? `${filePercent}%` : formatBytes(file.size)}
                </span>
              </div>
              {file.status === 'sending' && (
                <div className="mt-2 h-1 overflow-hidden rounded-full bg-border">
                  <div className="h-full bg-primary transition-[width] duration-500 ease-out" style={{ width: `${filePercent}%` }} />
                </div>
              )}
            </li>
          );
        })}
      </ul>

      <p className="text-center text-xs text-text-muted">{pluralize(files.length, 'file')} in this upload</p>
    </div>
  );
}
