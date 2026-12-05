'use client';

import { useRouter } from 'next/navigation';
import { homeHref, usePrintJob } from '@/context/PrintJobContext';
import { ProgressBar } from '@/components/ProgressBar';
import { SessionTimer } from '@/components/SessionTimer';
import { useEffect, useState } from 'react';
import { getSourcePreview, type SourcePreviewPage } from '@/lib/api/client';
import { pluralize } from '@/lib/format';

/**
 * The merged PDF as the printer will get it: every page as a thumbnail, labelled
 * with its file and its page within that file. Settings come after this step.
 */
export default function PreviewPage() {
  const router = useRouter();
  const { updateDocument, printJob, hydrated } = usePrintJob();
  const sessionId = printJob.backendSessionId;
  const [pages, setPages] = useState<SourcePreviewPage[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (hydrated && !printJob.backendSessionId) {
      router.replace(homeHref(printJob.kioskId));
    }
  }, [hydrated, printJob.backendSessionId, printJob.kioskId, router]);

  useEffect(() => {
    if (!hydrated || !sessionId) return;
    getSourcePreview(sessionId)
      .then(({ pageCount, pages: loaded }) => {
        setPages(loaded);
        updateDocument({ pages: Math.max(1, pageCount) });
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Preview is not available right now.');
        setPages([]);
      });
  }, [hydrated, sessionId, updateDocument]);

  return (
    <div className="min-h-screen bg-surface flex flex-col">
      {/* Header */}
      <div className="p-4 border-b border-border bg-surface/80 backdrop-blur-lg sticky top-0 z-10">
        <div className="max-w-2xl mx-auto">
          <div className="flex items-center justify-between mb-3">
            <button
              onClick={() => router.push('/arrange')}
              className="flex items-center gap-2 text-text-muted hover:text-text transition-colors"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
              </svg>
              Change order
            </button>
            <SessionTimer />
          </div>
          <ProgressBar currentStep={2} totalSteps={5} />
          <div className="text-center mt-3">
            <h1 className="text-2xl font-bold text-text">Check Your Print</h1>
            <p className="text-text-muted mt-0.5 text-sm">
              {pages ? `${pluralize(pages.length, 'page')} in this print` : 'Loading…'}
            </p>
          </div>
        </div>
      </div>

      {/* Pages */}
      <div className="flex-1 p-4 pb-28">
        <div className="max-w-2xl mx-auto">
          {error && (
            <div role="alert" className="rounded-xl border border-danger/40 bg-danger/5 p-4 text-sm text-text mb-4">
              {error}
            </div>
          )}

          {pages === null && <p className="text-text-muted text-center py-12">Building your preview…</p>}

          {pages && pages.length > 0 && (
            <ol className="grid grid-cols-2 gap-4">
              {pages.map((page) => (
                <li key={page.pageNumber} className="bg-white rounded-xl border border-border shadow-sm overflow-hidden">
                  <img
                    src={page.thumbnail}
                    alt={`Page ${page.pageNumber}: ${page.filename}, page ${page.pageInFile}`}
                    className="w-full h-auto bg-white"
                  />
                  <div className="p-2 text-xs text-text-muted">
                    <p className="font-semibold text-text">Page {page.pageNumber}</p>
                    <p className="break-all">
                      {page.filename} · page {page.pageInFile}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>

      {/* Bottom Action Bar */}
      <div className="fixed bottom-0 left-0 right-0 bg-surface border-t border-border px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-lg">
        <div className="max-w-2xl mx-auto flex gap-3">
          <button
            onClick={() => router.push('/arrange')}
            className="flex-1 py-4 border border-border rounded-xl font-semibold text-text hover:bg-surface-secondary"
          >
            Change order
          </button>
          <button
            onClick={() => router.push('/settings')}
            disabled={!pages || pages.length === 0}
            className="flex-1 py-4 bg-primary hover:bg-primary-dark text-white rounded-xl font-semibold transition-all shadow-lg shadow-primary/20 disabled:opacity-40"
          >
            Continue
          </button>
        </div>
      </div>
    </div>
  );
}
