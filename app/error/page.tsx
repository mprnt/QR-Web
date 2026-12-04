'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { SUPPORT } from '@/lib/support';
import { homeHref, usePrintJob } from '@/context/PrintJobContext';
import { Suspense, useEffect, useState } from 'react';

function ErrorContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { printJob, resetJob } = usePrintJob();

  const reason = searchParams.get('reason') || 'unknown';
  // Set after mount: the server and the phone format the time differently.
  const [when, setWhen] = useState('');
  useEffect(() => setWhen(new Date().toLocaleString()), []);

  const getErrorDetails = () => {
    switch (reason) {
      case 'timeout':
        return {
          icon: (
            <svg className="w-16 h-16 text-error" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
          ),
          title: 'Session Timeout',
          message: 'Your session has expired due to inactivity.',
          suggestion: 'Please start a new print session.',
        };
      default:
        return {
          icon: (
            <svg className="w-16 h-16 text-error" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
          ),
          title: 'Something Went Wrong',
          message: 'An unexpected error occurred.',
          suggestion: 'Please try again or contact support if the issue persists.',
        };
    }
  };

  const errorDetails = getErrorDetails();

  const handleStartOver = () => {
    const href = homeHref(printJob.kioskId);
    resetJob();
    router.push(href);
  };

  return (
    <div className="min-h-screen bg-surface px-4 pb-8 pt-[max(1.5rem,env(safe-area-inset-top))]">
      {/* Same shape as the processing and complete screens: top-aligned, one
          coloured card, then plain cards below. */}
      <div className="mx-auto w-full max-w-md">
        <div
          className="animate-on-scroll-scale rounded-2xl p-5 text-center text-white shadow-lg"
          style={{ background: 'linear-gradient(160deg, #b91c1c, #dc2626)' }}
        >
          <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-white/20 [&_svg]:h-7 [&_svg]:w-7 [&_svg]:text-white">
            {errorDetails.icon}
          </div>
          <h1 className="text-xl font-bold leading-tight">{errorDetails.title}</h1>
          <p className="mt-1 text-sm text-white/90">{errorDetails.message}</p>
          <p className="mt-0.5 text-sm text-white/80">{errorDetails.suggestion}</p>
        </div>

        <div className="mt-4 rounded-xl bg-surface-secondary p-4 text-sm animate-on-scroll" style={{ animationDelay: '0.1s' }}>
          <h2 className="font-semibold text-text">Need help?</h2>
          <p className="mt-0.5 text-text-muted">{SUPPORT.product}, operated by {SUPPORT.operator}.</p>
          <div className="mt-3 space-y-2">
            <a href={`tel:${SUPPORT.phone.tel}`} className="flex items-center justify-between rounded-lg border border-border bg-surface px-3 py-2.5 hover:border-primary">
              <span className="text-text-muted">Call</span>
              <span className="font-semibold text-primary">{SUPPORT.phone.display}</span>
            </a>
            <a href={`mailto:${SUPPORT.email}`} className="flex items-center justify-between gap-3 rounded-lg border border-border bg-surface px-3 py-2.5 hover:border-primary">
              <span className="text-text-muted">Email</span>
              <span className="truncate font-semibold text-primary">{SUPPORT.email}</span>
            </a>
          </div>
        </div>

        <div className="mt-4 space-y-3 animate-on-scroll" style={{ animationDelay: '0.2s' }}>
          <button
            onClick={handleStartOver}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary py-4 text-lg font-bold text-white shadow-lg shadow-primary/20 transition-all hover:bg-primary-dark"
          >
            Start over
          </button>
          <button
            onClick={() => router.back()}
            className="w-full rounded-xl border border-border bg-surface-secondary py-4 font-semibold text-text transition-all hover:border-primary"
          >
            Go back
          </button>
        </div>

        {reason !== 'unknown' && (
          <p className="mt-6 text-center text-xs text-text-muted">
            Code {reason.toUpperCase()} · {when}
          </p>
        )}
      </div>
    </div>
  );
}

export default function ErrorPage() {
  return (
    <Suspense fallback={
      <div className="min-h-screen bg-surface flex items-center justify-center">
        <div className="text-center">
          <div className="inline-block animate-spin rounded-full h-12 w-12 border-4 border-primary border-t-transparent"></div>
        </div>
      </div>
    }>
      <ErrorContent />
    </Suspense>
  );
}
