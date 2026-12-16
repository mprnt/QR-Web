'use client';

import { formatINR, shortFileName } from '@/lib/format';
import { useRouter } from 'next/navigation';
import { homeHref, usePrintJob } from '@/context/PrintJobContext';
import { chargedAmount, printerLabel } from '@/lib/jobState';
import { ProgressBar } from '@/components/ProgressBar';
import { useEffect } from 'react';

export default function CompletePage() {
  const router = useRouter();
  const { printJob, hydrated, resetJob } = usePrintJob();

  useEffect(() => {
    if (hydrated && printJob.status !== 'complete') {
      router.push(homeHref(printJob.kioskId));
    }
  }, [hydrated, printJob.status, printJob.kioskId, router]);

  // Back to the same printer, so the customer does not have to rescan.
  const handleNewPrint = () => {
    const href = homeHref(printJob.kioskId);
    resetJob();
    router.push(href);
  };

  // The name the customer chose the printer by. The ID is the code on its tag.
  const printerName = printerLabel(printJob);

  const pages = printJob.jobPricing?.totalPages ?? printJob.pricing.totalPages;
  const rows: Array<[string, string]> = [
    ['Document', shortFileName(printJob.document.name, 22)],
    ['Pages printed (all copies)', String(pages)],
    ['Copies', String(printJob.settings.copies)],
    ['Amount paid', formatINR(chargedAmount(printJob) ?? printJob.pricing.total)],
    ['Transaction ID', printJob.payment.transactionId ?? '—'],
  ];

  return (
    <div className="min-h-screen bg-surface flex flex-col">
      {/* Header: the same bar and step count as the screens before it */}
      <div className="p-4 border-b border-border bg-surface/80 backdrop-blur-lg sticky top-0 z-10">
        <div className="max-w-2xl mx-auto">
          <ProgressBar currentStep={5} totalSteps={5} />
          <div className="text-center mt-3">
            <h1 className="text-2xl font-bold text-text">Your prints are ready</h1>
            <p className="text-text-muted mt-0.5 text-sm">Step 5 of 5</p>
          </div>
        </div>
      </div>

      <div className="flex-1 p-4 overflow-y-auto pb-36">
        <div className="max-w-2xl mx-auto space-y-6">
          {/* Printer: the name, its location and the ID on its tag */}
          <div className="bg-surface-secondary rounded-2xl p-5 animate-on-scroll">
            <div className="flex items-center gap-4">
              <div className="w-14 h-14 rounded-xl bg-primary/10 flex items-center justify-center flex-shrink-0">
                <svg className="w-7 h-7 text-primary" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" />
                </svg>
              </div>
              <div className="min-w-0 flex-1">
                <h2 className="line-clamp-2 break-words text-lg font-bold leading-snug text-text">{printerName}</h2>
                {printJob.printer?.location && (
                  <p className="line-clamp-2 text-sm text-text-muted">{printJob.printer.location}</p>
                )}
                <p className="mt-1 text-xs font-semibold text-text-muted">
                  Printer ID <span className="font-mono text-text">{printJob.kioskId}</span>
                </p>
              </div>
            </div>
            <p className="mt-4 text-sm text-text">
              Collect your prints from <span className="font-semibold">{printerName}</span>.
            </p>
          </div>

          <div className="bg-surface-secondary rounded-2xl p-5 animate-on-scroll" style={{ animationDelay: '0.1s' }}>
            {rows.map(([label, value]) => (
              <div key={label} className="flex items-center justify-between gap-4 border-b border-border py-2.5 text-sm last:border-b-0">
                <span className="text-text-muted">{label}</span>
                <span className={`max-w-[60%] truncate text-right font-semibold ${label === 'Amount paid' ? 'text-primary' : 'text-text'}`}>
                  {value}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Footer: the same action bar as the screens before it */}
      <div className="fixed bottom-0 left-0 right-0 p-4 bg-surface/80 backdrop-blur-lg border-t border-border">
        <div className="max-w-2xl mx-auto space-y-3">
          <button
            onClick={handleNewPrint}
            className="w-full py-4 bg-primary hover:bg-primary-dark text-white rounded-xl font-bold text-lg transition-all flex items-center justify-center gap-2 shadow-lg shadow-primary/20 active:scale-[0.98]"
          >
            Print another document
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7l5 5m0 0l-5 5m5-5H6" />
            </svg>
          </button>
          <button
            onClick={() => (window.location.href = '/')}
            className="w-full py-4 rounded-xl border border-border bg-surface-secondary font-semibold text-text transition-all hover:border-primary"
          >
            Finish
          </button>
        </div>
      </div>
    </div>
  );
}
