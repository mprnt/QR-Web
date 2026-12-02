'use client';

import { formatINR, shortFileName } from '@/lib/format';
import { useRouter } from 'next/navigation';
import { homeHref, usePrintJob } from '@/context/PrintJobContext';
import { chargedAmount } from '@/lib/jobState';
import { StatusCard } from '@/components/StatusCard';
import { useEffect } from 'react';

export default function CompletePage() {
  const router = useRouter();
  const { printJob, hydrated, resetJob } = usePrintJob();

  useEffect(() => {
    if (hydrated && printJob.status !== 'complete') {
      router.push(homeHref(printJob.kioskId));
    }
  }, [hydrated, printJob.status, printJob.kioskId, router]);

  // Back to the same kiosk, so the customer does not have to rescan.
  const handleNewPrint = () => {
    const href = homeHref(printJob.kioskId);
    resetJob();
    router.push(href);
  };

  const pages = printJob.jobPricing?.totalPages ?? printJob.pricing.totalPages;
  const rows: Array<[string, string]> = [
    ['Document', shortFileName(printJob.document.name, 22)],
    ['Pages printed (all copies)', String(pages)],
    ['Copies', String(printJob.settings.copies)],
    ['Amount paid', formatINR(chargedAmount(printJob) ?? printJob.pricing.total)],
    ['Transaction ID', printJob.payment.transactionId ?? '—'],
  ];

  return (
    <div className="min-h-screen bg-surface px-4 pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(2rem,env(safe-area-inset-bottom))]">
      <div className="mx-auto w-full max-w-md">
        {/* Same card as the processing screen, in its finished state. */}
        <div className="animate-on-scroll-scale">
          <StatusCard
            tone="success"
            motion="done"
            title="Your prints are ready"
            subtitle="Collect them from the output tray at the kiosk."
            step={5}
          />
        </div>

        <div className="mt-4 flex items-start gap-3 rounded-xl border border-primary/15 bg-primary/5 p-4 text-sm text-text animate-on-scroll" style={{ animationDelay: '0.1s' }}>
          <svg className="mt-0.5 h-5 w-5 flex-shrink-0 text-primary" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z" />
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" />
          </svg>
          <p>
            <span className="break-all font-semibold">Kiosk {printJob.kioskId}</span>
            {/* A long code is not repeated: it is already on the line above. */}
            {printJob.kioskId.length <= 14 ? (
              <span className="text-text-muted"> · look for the tray marked &quot;{printJob.kioskId}&quot; on the right side.</span>
            ) : (
              <span className="text-text-muted"> · collect from the output tray on the right side.</span>
            )}
          </p>
        </div>

        <div className="mt-4 rounded-xl bg-surface-secondary p-4 animate-on-scroll" style={{ animationDelay: '0.15s' }}>
          {rows.map(([label, value]) => (
            <div key={label} className="flex items-center justify-between gap-4 border-b border-border py-2.5 text-sm last:border-b-0">
              <span className="text-text-muted">{label}</span>
              <span className={`max-w-[60%] truncate text-right font-semibold ${label === 'Amount paid' ? 'text-primary' : 'text-text'}`}>
                {value}
              </span>
            </div>
          ))}
        </div>

        <div className="mt-4 space-y-3 animate-on-scroll" style={{ animationDelay: '0.2s' }}>
          <button
            onClick={handleNewPrint}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary py-4 text-lg font-bold text-white shadow-lg shadow-primary/20 transition-all hover:bg-primary-dark"
          >
            <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
            </svg>
            Print another document
          </button>
          <button
            onClick={() => (window.location.href = '/')}
            className="w-full rounded-xl border border-border bg-surface-secondary py-4 font-semibold text-text transition-all hover:border-primary"
          >
            Finish
          </button>
        </div>

        <p className="mt-6 text-center text-sm text-text-muted">Thank you for using MPRNT!</p>
      </div>
    </div>
  );
}
