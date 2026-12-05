'use client';

import { useRouter } from 'next/navigation';
import { homeHref, usePrintJob } from '@/context/PrintJobContext';
import { ProgressBar } from '@/components/ProgressBar';
import { SessionTimer } from '@/components/SessionTimer';
import { useEffect, useState } from 'react';
import { getSourcePreview, type SourcePreviewPage } from '@/lib/api/client';
import { pluralize } from '@/lib/format';

const LOADING_MESSAGES = [
  'Lining up your pages…',
  'Fitting each page to the preview…',
  'Stacking them in your order…',
  'Almost ready…',
];

const PREVIEW_STYLES = `
@keyframes mprntShimmer { 0% { background-position: -200% 0; } 100% { background-position: 200% 0; } }
@keyframes mprntSheetIn {
  0% { opacity: 0; transform: translateY(24px) rotate(-4deg) scale(0.96); }
  60% { opacity: 1; }
  100% { opacity: 1; transform: translateY(0) rotate(var(--tilt, 0deg)) scale(1); }
}
@keyframes mprntFloat { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-6px); } }
@keyframes mprntFadeIn { from { opacity: 0; transform: scale(0.98); } to { opacity: 1; transform: scale(1); } }
@media (prefers-reduced-motion: reduce) {
  .mprnt-anim, .mprnt-anim * { animation: none !important; }
}
`;

/**
 * Shown while the server builds the preview. A stack of pages settles into place
 * and the message changes, so the wait never looks frozen.
 */
function PreviewLoading() {
  const [step, setStep] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => setStep((n) => (n + 1) % LOADING_MESSAGES.length), 1400);
    return () => clearInterval(timer);
  }, []);

  const sheets = [
    { tilt: '-6deg', delay: '0ms' },
    { tilt: '3deg', delay: '150ms' },
    { tilt: '-2deg', delay: '300ms' },
  ];

  return (
    <div className="mprnt-anim flex flex-col items-center py-6" role="status" aria-live="polite">
      <style>{PREVIEW_STYLES}</style>

      <div className="relative h-44 w-40" aria-hidden="true">
        {sheets.map((sheet, i) => (
          <div
            key={i}
            className="absolute inset-x-2 top-2 bottom-2"
            style={{
              ['--tilt' as string]: sheet.tilt,
              animation: `mprntSheetIn 700ms ease-out ${sheet.delay} both`,
            }}
          >
            <div
              className="h-full rounded-lg border border-border bg-white shadow-md"
              style={{ animation: `mprntFloat 2.4s ease-in-out ${Number(sheet.delay.replace('ms', '')) + 700}ms infinite` }}
            >
              <div className="m-3 space-y-2">
                <div className="h-2 w-3/4 rounded bg-primary/30" />
                <div className="h-2 w-full rounded bg-border" />
                <div className="h-2 w-5/6 rounded bg-border" />
                <div className="h-2 w-2/3 rounded bg-border" />
              </div>
            </div>
          </div>
        ))}
      </div>

      <p key={step} className="mt-4 text-base font-semibold text-text" style={{ animation: 'mprntFadeIn 300ms ease-out both' }}>
        {LOADING_MESSAGES[step]}
      </p>
      <p className="text-sm text-text-muted">This only takes a moment.</p>

      <div className="mt-6 grid w-full grid-cols-2 gap-4">
        {[0, 1].map((i) => (
          <div key={i} className="overflow-hidden rounded-xl border border-border bg-white">
            <div
              className="aspect-[1/1.41] w-full"
              style={{
                background: 'linear-gradient(90deg, #f1f1ee 25%, #e6e6e1 37%, #f1f1ee 63%)',
                backgroundSize: '400% 100%',
                animation: `mprntShimmer 1.4s ease-in-out ${i * 200}ms infinite`,
              }}
            />
            <div className="p-2">
              <div className="h-3 w-1/2 rounded bg-border" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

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
    let cancelled = false;
    // The page list comes first, so every page slot shows at once. Pictures follow.
    getSourcePreview(sessionId, { thumbnails: false })
      .then(({ pageCount, pages: listed }) => {
        if (cancelled) return;
        setPages(listed);
        updateDocument({ pages: Math.max(1, pageCount) });
        return getSourcePreview(sessionId).then(({ pages: withImages }) => {
          if (!cancelled) setPages(withImages);
        });
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Preview is not available right now.');
        setPages([]);
      });
    return () => {
      cancelled = true;
    };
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

          {pages === null && <PreviewLoading />}

          {pages && pages.length > 0 && (
            <ol className="grid grid-cols-2 gap-4">
              {pages.map((page) => (
                <li key={page.pageNumber} className="bg-white rounded-xl border border-border shadow-sm overflow-hidden">
                  {page.thumbnail ? (
                    <img
                      src={page.thumbnail}
                      style={{ animation: 'mprntFadeIn 400ms ease-out both' }}
                      alt={`Page ${page.pageNumber}: ${page.filename}, page ${page.pageInFile}`}
                      className="w-full h-auto bg-white"
                    />
                  ) : (
                    <div
                      role="img"
                      aria-label={`Page ${page.pageNumber}: ${page.filename}, page ${page.pageInFile}, loading`}
                      className="aspect-[1/1.41] w-full"
                      style={{
                        background: 'linear-gradient(90deg, #f1f1ee 25%, #e6e6e1 37%, #f1f1ee 63%)',
                        backgroundSize: '400% 100%',
                        animation: 'mprntShimmer 1.4s ease-in-out infinite',
                      }}
                    />
                  )}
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
