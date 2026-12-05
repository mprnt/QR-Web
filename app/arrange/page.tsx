'use client';

import { useRouter } from 'next/navigation';
import { homeHref, usePrintJob } from '@/context/PrintJobContext';
import { ProgressBar } from '@/components/ProgressBar';
import { SessionTimer } from '@/components/SessionTimer';
import { useEffect, useState } from 'react';
import { listSources, removeSource, reorderSources, type SourceFile } from '@/lib/api/client';
import { formatBytes, pluralize } from '@/lib/format';
import { LoadingScene } from '@/components/LoadingScene';

export default function ArrangePage() {
  const router = useRouter();
  const { updateDocument, printJob, hydrated } = usePrintJob();
  const sessionId = printJob.backendSessionId;
  const [files, setFiles] = useState<SourceFile[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (hydrated && !printJob.backendSessionId) {
      router.replace(homeHref(printJob.kioskId));
    }
  }, [hydrated, printJob.backendSessionId, printJob.kioskId, router]);

  useEffect(() => {
    router.prefetch('/preview');
  }, [router]);

  useEffect(() => {
    if (!hydrated || !sessionId) return;
    listSources(sessionId)
      .then((list) => {
        setFiles(list);
        if (list.length === 0) router.replace('/upload');
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Could not load your files.');
        setFiles([]);
      });
  }, [hydrated, sessionId, router]);

  /** Keeps the saved document in step with the files, for the settings and review pages. */
  const syncDocument = (list: SourceFile[]) => {
    updateDocument({
      file: null,
      name: list.length === 1 ? list[0].filename : `${list.length} files`,
      pages: Math.max(1, list.reduce((sum, f) => sum + f.pageCount, 0)),
      size: list.reduce((sum, f) => sum + f.sizeBytes, 0),
      documentId: `sources:${sessionId}`,
      processed: true,
    });
  };

  const apply = async (action: () => Promise<SourceFile[]>) => {
    if (!sessionId || busy) return;
    setBusy(true);
    setError(null);
    try {
      const list = await action();
      setFiles(list);
      syncDocument(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That did not work. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const move = (index: number, direction: -1 | 1) => {
    if (!files) return;
    const target = index + direction;
    if (target < 0 || target >= files.length) return;
    const ids = files.map((f) => f.id);
    [ids[index], ids[target]] = [ids[target], ids[index]];
    apply(() => reorderSources(sessionId!, ids));
  };

  const remove = (file: SourceFile) => {
    apply(() => removeSource(sessionId!, file.id));
  };

  const totalPages = files?.reduce((sum, f) => sum + f.pageCount, 0) ?? 0;

  return (
    <div className="min-h-screen bg-surface flex flex-col">
      {/* Header */}
      <div className="p-4 border-b border-border bg-surface/80 backdrop-blur-lg sticky top-0 z-10">
        <div className="max-w-2xl mx-auto">
          <div className="flex items-center justify-between mb-3">
            <button
              onClick={() => router.push('/upload')}
              className="flex items-center gap-2 text-text-muted hover:text-text transition-colors"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
              </svg>
              Back
            </button>
            <SessionTimer />
          </div>
          <ProgressBar currentStep={2} totalSteps={5} />
          <div className="text-center mt-3">
            <h1 className="text-2xl font-bold text-text">Arrange Your Files</h1>
            <p className="text-text-muted mt-0.5 text-sm">Put them in the order you want them printed</p>
          </div>
        </div>
      </div>

      <div className="flex-1 p-4 pb-32">
        <div className="max-w-2xl mx-auto space-y-4">
          {error && (
            <div role="alert" className="rounded-xl border border-danger/40 bg-danger/5 p-4 text-sm text-text">
              {error}
            </div>
          )}

          {files === null ? (
            <LoadingScene variant="stack" title="Getting your files" messages={['Fetching your documents…', 'Lining them up in order…']} />
          ) : (
            <>
              <ol className="space-y-3">
                {files.map((file, index) => (
                  <li
                    key={file.id}
                    className="bg-surface-secondary rounded-xl p-4 flex items-center gap-3 border border-border"
                  >
                    <span className="w-8 h-8 rounded-full bg-primary/10 text-primary font-bold flex items-center justify-center flex-shrink-0">
                      {index + 1}
                    </span>
                    <div className="flex-1 min-w-0">
                      <p className="font-semibold text-text break-all">{file.filename}</p>
                      <p className="text-sm text-text-muted">
                        {pluralize(file.pageCount, 'page')} · {formatBytes(file.sizeBytes)}
                      </p>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        aria-label={`Move ${file.filename} up`}
                        onClick={() => move(index, -1)}
                        disabled={busy || index === 0}
                        className="w-10 h-10 rounded-lg border border-border disabled:opacity-40 hover:bg-surface"
                      >
                        ↑
                      </button>
                      <button
                        aria-label={`Move ${file.filename} down`}
                        onClick={() => move(index, 1)}
                        disabled={busy || index === files.length - 1}
                        className="w-10 h-10 rounded-lg border border-border disabled:opacity-40 hover:bg-surface"
                      >
                        ↓
                      </button>
                      <button
                        aria-label={`Remove ${file.filename}`}
                        onClick={() => remove(file)}
                        disabled={busy}
                        className="w-10 h-10 rounded-lg border border-border text-danger disabled:opacity-40 hover:bg-surface"
                      >
                        ✕
                      </button>
                    </div>
                  </li>
                ))}
              </ol>

              <p className="text-sm text-text-muted text-center">
                {pluralize(files.length, 'file')} · {pluralize(totalPages, 'page')} in total
              </p>

              <button
                onClick={() => router.push('/upload')}
                disabled={busy}
                className="w-full py-3 border border-border rounded-xl font-semibold text-text hover:bg-surface-secondary disabled:opacity-40"
              >
                Add more files
              </button>
            </>
          )}
        </div>
      </div>

      {/* Continue */}
      <div className="fixed bottom-0 inset-x-0 p-4 bg-surface/90 backdrop-blur border-t border-border">
        <div className="max-w-2xl mx-auto">
          <button
            onClick={() => router.push('/preview')}
            disabled={busy || !files || files.length === 0}
            className="w-full py-3.5 bg-primary hover:bg-primary-dark text-white rounded-xl font-semibold text-lg transition-all shadow-lg shadow-primary/20 disabled:opacity-40"
          >
            Preview merged PDF
          </button>
        </div>
      </div>
    </div>
  );
}
