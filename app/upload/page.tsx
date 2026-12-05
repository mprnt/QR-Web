'use client';

import { useRouter } from 'next/navigation';
import { homeHref, usePrintJob } from '@/context/PrintJobContext';
import { ProgressBar } from '@/components/ProgressBar';
import { SessionTimer } from '@/components/SessionTimer';
import { useEffect, useRef, useState } from 'react';
import { getSourcePreview, listSources, uploadSources, type SourceUploadResult } from '@/lib/api/client';
import { formatBytes, pluralize } from '@/lib/format';

const MAX_FILES = 10;
const MAX_FILE_BYTES = 25 * 1024 * 1024;
const VALID_TYPES = ['application/pdf', 'image/png', 'image/jpeg', 'image/jpg'];

/** What is being sent right now, shown on the progress panel. */
interface Sending {
  names: string[];
  totalBytes: number;
  fraction: number;
}

interface FileProblem {
  filename: string;
  message: string;
}

/** Checks a file on this device before sending it. The server checks it again. */
function localProblem(file: File): string | null {
  if (!VALID_TYPES.includes(file.type)) {
    return 'Not a PDF, JPG or PNG file. Save it as one of those and choose it again.';
  }
  if (file.size === 0) return 'This file is empty. Check it and choose it again.';
  if (file.size > MAX_FILE_BYTES) {
    return `This file is ${(file.size / 1024 / 1024).toFixed(1)} MB. The limit is 25 MB per file.`;
  }
  return null;
}

/** Shows what is being sent, how far it has got, and what happens next. */
function UploadProgress({ sending }: { sending: Sending }) {
  const sentBytes = Math.round(sending.totalBytes * sending.fraction);
  const percent = Math.round(sending.fraction * 100);
  const checking = sending.fraction >= 1;
  const shown = sending.names.slice(0, 4);
  const hidden = sending.names.length - shown.length;

  return (
    <div className="w-full space-y-4 text-left" role="status" aria-live="polite">
      <div>
        <p className="text-lg font-bold text-text">
          {checking ? 'Checking your files…' : `Sending ${pluralize(sending.names.length, 'file')}…`}
        </p>
        <p className="text-sm text-text-muted">
          {checking
            ? 'Almost there. Large files can take a moment to check.'
            : 'Keep this page open until the upload finishes.'}
        </p>
      </div>

      <div>
        <div
          role="progressbar"
          aria-label="Upload progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          className="h-3 w-full overflow-hidden rounded-full bg-border"
        >
          <div
            className={`h-full rounded-full bg-primary transition-[width] duration-300 ${checking ? 'animate-pulse' : ''}`}
            style={{ width: `${checking ? 100 : percent}%` }}
          />
        </div>
        <div className="mt-2 flex justify-between text-sm text-text-muted">
          <span>
            {formatBytes(sentBytes)} of {formatBytes(sending.totalBytes)}
          </span>
          <span className="font-semibold text-text">{checking ? '100%' : `${percent}%`}</span>
        </div>
      </div>

      <ul className="space-y-1 text-sm text-text-muted">
        {shown.map((name, i) => (
          <li key={`${name}-${i}`} className="truncate">
            {name}
          </li>
        ))}
        {hidden > 0 && <li>and {hidden} more</li>}
      </ul>
    </div>
  );
}

export default function UploadPage() {
  const router = useRouter();
  const { updateDocument, printJob, hydrated } = usePrintJob();
  const sessionId = printJob.backendSessionId;
  const [isDragging, setIsDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState<Sending | null>(null);
  const [addedCount, setAddedCount] = useState(0);
  const [addedPages, setAddedPages] = useState(0);
  const [problems, setProblems] = useState<FileProblem[]>([]);
  const [offline, setOffline] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Uploading needs a real backend session; without one, go back and get one.
  useEffect(() => {
    if (hydrated && !printJob.backendSessionId) {
      router.replace(homeHref(printJob.kioskId));
    }
  }, [hydrated, printJob.backendSessionId, printJob.kioskId, router]);

  useEffect(() => {
    router.prefetch('/arrange');
  }, [router]);

  // Files already added in this session (e.g. after a page reload).
  useEffect(() => {
    if (!hydrated || !sessionId) return;
    listSources(sessionId)
      .then((files) => {
        setAddedCount(files.length);
        setAddedPages(files.reduce((sum, f) => sum + f.pageCount, 0));
      })
      .catch(() => {
        // Nothing added yet, or the session is unreachable. The next upload will say so.
      });
  }, [hydrated, sessionId]);

  const handleFiles = async (chosen: File[]) => {
    setProblems([]);
    setOffline(false);
    if (chosen.length === 0) return;

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setOffline(true);
      return;
    }
    if (!sessionId) return;

    const found: FileProblem[] = [];
    const ready: File[] = [];
    const room = Math.max(0, MAX_FILES - addedCount);

    for (const file of chosen) {
      const problem = localProblem(file);
      if (problem) {
        found.push({ filename: file.name, message: problem });
      } else if (ready.length >= room) {
        found.push({
          filename: file.name,
          message: `You can print up to ${MAX_FILES} files at a time. Remove a file to add this one.`,
        });
      } else {
        ready.push(file);
      }
    }

    if (ready.length === 0) {
      setProblems(found);
      return;
    }

    setUploading(true);
    setSending({
      names: ready.map((f) => f.name),
      totalBytes: ready.reduce((sum, f) => sum + f.size, 0),
      fraction: 0,
    });
    try {
      const { results } = await uploadSources(sessionId, ready, (fraction) =>
        setSending((prev) => (prev ? { ...prev, fraction } : prev))
      );
      const serverProblems = results
        .filter((r: SourceUploadResult) => !r.ok && r.error)
        .map((r) => ({ filename: r.filename, message: r.error!.message }));
      const accepted = results.filter((r) => r.ok).length;

      setProblems([...found, ...serverProblems]);

      if (accepted > 0) {
        // Build the preview now, while the customer reads the list, so the next screen is ready.
        getSourcePreview(sessionId).catch(() => {});
        const files = await listSources(sessionId);
        const pages = files.reduce((sum, f) => sum + f.pageCount, 0);
        const bytes = files.reduce((sum, f) => sum + f.sizeBytes, 0);
        setAddedCount(files.length);
        setAddedPages(pages);
        updateDocument({
          file: null,
          name: files.length === 1 ? files[0].filename : `${files.length} files`,
          pages: Math.max(1, pages),
          size: bytes,
          documentId: `sources:${sessionId}`,
          processed: true,
        });
      }
    } catch (error) {
      console.error('Upload failed:', error);
      setProblems([
        ...found,
        {
          filename: ready.length === 1 ? ready[0].name : `${ready.length} files`,
          message: error instanceof Error ? error.message : 'Something went wrong while sending your files.',
        },
      ]);
    } finally {
      setUploading(false);
      setSending(null);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    handleFiles(Array.from(e.dataTransfer.files));
  };

  const handleFileInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    const chosen = Array.from(e.target.files ?? []);
    // Cleared so choosing the same file again still fires a change event.
    e.target.value = '';
    handleFiles(chosen);
  };

  const canContinue = addedCount > 0 && !uploading;

  return (
    <div className="min-h-screen bg-surface flex flex-col">
      {/* Header */}
      <div className="p-4 border-b border-border bg-surface/80 backdrop-blur-lg sticky top-0 z-10">
        <div className="max-w-2xl mx-auto">
          <div className="flex items-center justify-between mb-3">
            <button
              onClick={() => router.push('/')}
              className="flex items-center gap-2 text-text-muted hover:text-text transition-colors"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
              </svg>
              Back
            </button>
            <SessionTimer />
          </div>
          <ProgressBar currentStep={1} totalSteps={5} />
          <div className="text-center mt-3">
            <h1 className="text-2xl font-bold text-text">Upload Documents</h1>
            <p className="text-text-muted mt-0.5 text-sm">Step 1 of 5</p>
          </div>
        </div>
      </div>

      {/* Upload Zone */}
      <div className="flex-1 p-4 flex items-center justify-center">
        <div className="max-w-2xl w-full animate-on-scroll-scale space-y-4">
          {offline && (
            <div className="rounded-xl border border-border bg-surface-secondary p-4 text-sm text-text">
              <p className="font-semibold">You&apos;re offline</p>
              <p className="text-text-muted">Your files can&apos;t be sent without a connection. Reconnect, then choose them again. Nothing has been charged.</p>
            </div>
          )}

          {problems.length > 0 && (
            <div className="rounded-xl border border-danger/40 bg-danger/5 p-4 space-y-3">
              <p className="font-semibold text-text">
                {problems.length === 1 ? 'One file could not be added' : `${problems.length} files could not be added`}
              </p>
              <ul className="space-y-2 text-sm">
                {problems.map((p, i) => (
                  <li key={`${p.filename}-${i}`}>
                    <span className="font-semibold text-text break-all">{p.filename}</span>
                    <span className="block text-text-muted">{p.message}</span>
                  </li>
                ))}
              </ul>
              <p className="text-xs text-text-muted">The other files are kept. You haven&apos;t been charged.</p>
            </div>
          )}

          {addedCount > 0 && !uploading && (
            <div className="rounded-xl bg-surface-secondary p-4 text-sm text-text">
              {addedCount} {addedCount === 1 ? 'file' : 'files'} added · {addedPages} {addedPages === 1 ? 'page' : 'pages'} in total
            </div>
          )}

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            className={`border-3 border-dashed rounded-2xl p-6 text-center transition-all duration-200 min-h-[18rem] flex flex-col items-center justify-center ${
              isDragging
                ? 'border-primary bg-primary/5 shadow-lg shadow-primary/10'
                : 'border-border bg-surface-secondary'
            }`}
          >
            {uploading && sending ? (
              <UploadProgress sending={sending} />
            ) : (
              <>
                <div className="inline-flex items-center justify-center w-16 h-16 bg-primary/10 rounded-2xl mb-4">
                  <svg className="w-10 h-10 text-primary" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
                  </svg>
                </div>

                <h2 className="text-xl font-bold text-text mb-1">Drop your files here</h2>
                <p className="text-text-muted mb-6">or tap below to browse. You can choose up to {MAX_FILES} files.</p>

                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept=".pdf,.png,.jpg,.jpeg"
                  onChange={handleFileInput}
                  className="hidden"
                />

                <button
                  onClick={() => fileInputRef.current?.click()}
                  className="px-8 py-3.5 bg-primary hover:bg-primary-dark text-white rounded-xl font-semibold text-lg transition-all shadow-lg shadow-primary/20 active:scale-[0.97]"
                >
                  {addedCount > 0 ? 'Add more files' : 'Browse Files'}
                </button>

                <div className="mt-6 flex items-center justify-center gap-4 text-sm text-text-muted">
                  <span>PDF, PNG, JPEG</span>
                  <span className="text-border">•</span>
                  <span>Max 25 MB each</span>
                </div>
              </>
            )}
          </div>

          {canContinue && (
            <button
              onClick={() => router.push('/arrange')}
              className="w-full py-3.5 bg-primary hover:bg-primary-dark text-white rounded-xl font-semibold text-lg transition-all shadow-lg shadow-primary/20 active:scale-[0.97]"
            >
              Continue
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
