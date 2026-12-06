'use client';

import { useRouter } from 'next/navigation';
import { homeHref, usePrintJob } from '@/context/PrintJobContext';
import { ProgressBar } from '@/components/ProgressBar';
import { SessionTimer } from '@/components/SessionTimer';
import { UploadProgress, type UploadingFile, type UploadStage } from '@/components/upload/UploadProgress';
import { useEffect, useRef, useState } from 'react';
import { getSourcePreview, listSources, uploadSources, type SourceUploadResult } from '@/lib/api/client';
import { pagesToPrint } from '@/lib/sourceLayout';
import { MAX_ATTEMPTS, PARALLEL_UPLOADS, runPool, shrinkForPrint, withRetries } from '@/lib/uploadQueue';

const MAX_FILES = 10;
const MAX_FILE_BYTES = 25 * 1024 * 1024;
const VALID_TYPES = ['application/pdf', 'image/png', 'image/jpeg', 'image/jpg'];

interface FileProblem {
  filename: string;
  message: string;
}

/** The whole upload, as the progress panel shows it. */
interface Progress {
  stage: UploadStage;
  files: UploadingFile[];
  totalBytes: number;
  /** Set when the bytes start to move. */
  sendingStartedAt: number | null;
  startedAt: number;
  note: string | null;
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

export default function UploadPage() {
  const router = useRouter();
  const { updateDocument, printJob, hydrated } = usePrintJob();
  const sessionId = printJob.backendSessionId;
  const [isDragging, setIsDragging] = useState(false);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const uploading = progress !== null;
  const [addedCount, setAddedCount] = useState(0);
  const [addedPages, setAddedPages] = useState(0);
  const [problems, setProblems] = useState<FileProblem[]>([]);
  const [offline, setOffline] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Keeps the timer on screen moving while files are going up. It never resets.
  useEffect(() => {
    if (!uploading) return;
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [uploading]);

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
        setAddedPages(pagesToPrint(files));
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

    // The clock starts now, and is not restarted when the bytes start to move.
    const startedAt = Date.now();
    setNow(startedAt);
    setProgress({
      stage: 'preparing',
      files: ready.map((f) => ({ name: f.name, size: f.size, sent: 0, status: 'waiting' })),
      totalBytes: ready.reduce((sum, f) => sum + f.size, 0),
      sendingStartedAt: null,
      startedAt,
      note: null,
    });

    const patchFile = (index: number, patch: Partial<UploadingFile>) =>
      setProgress((prev) => {
        if (!prev) return prev;
        const files = prev.files.map((f, i) => (i === index ? { ...f, ...patch } : f));
        return { ...prev, files };
      });

    try {
      // Large photos are made print-sized first, so less is sent over the connection.
      const prepared = await Promise.all(ready.map((file) => shrinkForPrint(file)));
      const totalBytes = prepared.reduce((sum, f) => sum + f.size, 0);
      setProgress((prev) =>
        prev
          ? {
              ...prev,
              stage: 'sending',
              totalBytes,
              sendingStartedAt: Date.now(),
              files: prev.files.map((f, i) => ({ ...f, size: prepared[i].size })),
            }
          : prev
      );

      // Each file goes as its own request, a few at a time. A dropped file retries alone.
      // A file's sent bytes only ever grow, so the bar never moves backwards.
      const sentPerFile = new Array<number>(prepared.length).fill(0);
      const publish = (index: number, sent: number) => {
        sentPerFile[index] = Math.max(sentPerFile[index], sent);
        const sentTotal = sentPerFile.reduce((sum, n) => sum + n, 0);
        setProgress((prev) => {
          if (!prev) return prev;
          const files = prev.files.map((f, i) => (i === index ? { ...f, sent: sentPerFile[index] } : f));
          // Every byte has left the phone: the server is checking what arrived.
          const allSent = sentTotal >= prev.totalBytes && prev.totalBytes > 0;
          return { ...prev, files, stage: allSent ? 'checking' : prev.stage };
        });
      };

      const outcomes = await runPool(prepared, PARALLEL_UPLOADS, (file, index) =>
        withRetries(
          async () => {
            patchFile(index, { status: 'sending' });
            return uploadSources(sessionId, [file], (fraction) => publish(index, fraction * file.size));
          },
          (nextAttempt) => {
            patchFile(index, { status: 'sending' });
            setProgress((prev) =>
              prev ? { ...prev, note: `The connection dropped. Sending ${file.name} again (try ${nextAttempt} of ${MAX_ATTEMPTS}).` } : prev
            );
          }
        ).then(
          (response) => {
            publish(index, file.size);
            patchFile(index, { status: 'done', sent: file.size });
            setProgress((prev) => (prev ? { ...prev, note: null } : prev));
            return { ok: true as const, results: response.results };
          },
          (error: unknown) => {
            patchFile(index, { status: 'failed' });
            return { ok: false as const, file, error };
          }
        )
      );

      setProgress((prev) => (prev ? { ...prev, stage: 'checking', note: null } : prev));

      const failures: FileProblem[] = outcomes
        .filter((o): o is { ok: false; file: File; error: unknown } => !o.ok)
        .map((o) => ({
          filename: o.file.name,
          message: o.error instanceof Error ? o.error.message : 'This file could not be sent. Please try again.',
        }));
      const results = outcomes.flatMap((o) => (o.ok ? o.results : []));
      const serverProblems = results
        .filter((r: SourceUploadResult) => !r.ok && r.error)
        .map((r) => ({ filename: r.filename, message: r.error!.message }));
      const accepted = results.filter((r) => r.ok).length;

      setProblems([...found, ...serverProblems, ...failures]);

      if (accepted > 0) {
        // Build the preview now, while the customer reads the list, so the next screen is ready.
        getSourcePreview(sessionId).catch(() => {});
        const files = await listSources(sessionId);
        const pages = pagesToPrint(files);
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
      setProgress(null);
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
        <div className="max-w-2xl w-full space-y-4">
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
            className={`rounded-2xl border-2 border-dashed p-6 min-h-[18rem] flex flex-col items-center justify-center text-center transition-[border-color,background-color,box-shadow] duration-200 ${
              isDragging
                ? 'border-primary bg-primary/5 shadow-lg shadow-primary/10'
                : 'border-border bg-surface-secondary'
            }`}
          >
            {progress ? (
              <div className="w-full">
                <UploadProgress
                  stage={progress.stage}
                  files={progress.files}
                  totalBytes={progress.totalBytes}
                  sentBytes={progress.files.reduce((sum, f) => sum + f.sent, 0)}
                  startedAt={progress.startedAt}
                  sendingStartedAt={progress.sendingStartedAt}
                  now={now}
                  note={progress.note}
                />
              </div>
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
