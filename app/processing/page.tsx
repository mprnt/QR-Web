'use client';

import { useRouter } from 'next/navigation';
import { homeHref, usePrintJob } from '@/context/PrintJobContext';
import { useEffect, useState } from 'react';
import { getJobStatus } from '@/lib/api/client';
import { jobStatusWS } from '@/lib/websocket';
import { SupportBlock } from '@/components/SupportBlock';
import { shortFileName } from '@/lib/format';
import { printerLabel } from '@/lib/jobState';
import { StatusCard, type Motion, type Tone } from '@/components/StatusCard';
import {
  isTerminalStatus,
  nextPollDelay,
  POLL_ERRORS_BEFORE_NOTICE,
  POLL_SLOW_MS,
  POLL_SLOW_AFTER_MS,
  progressFor,
} from '@/lib/polling';

/** Index of the step in progress. Steps before it are done; 5 means all of them. */
const STEP_FOR_STATUS: Record<string, number> = { queued: 1, assigned: 2, printing: 3, completed: 5 };

export default function ProcessingPage() {
  const router = useRouter();
  const { printJob, hydrated, updateStatus } = usePrintJob();
  const [progress, setProgress] = useState(0);
  // null until the first real status arrives. Defaulting to 'queued' showed
  // "Waiting in queue" for a job that had already failed.
  const [jobStatus, setJobStatus] = useState<string | null>(null);
  const [step, setStep] = useState(0);
  const [delayed, setDelayed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const paid = printJob.payment.status === 'success';
  const { printJobId } = printJob;

  useEffect(() => {
    if (!hydrated) return;
    if (!paid || !printJobId) {
      router.push(homeHref(printJob.kioskId));
    }
  }, [hydrated, paid, printJobId, printJob.kioskId, router]);

  useEffect(() => {
    if (!hydrated || !paid || !printJobId) return;

    let isActive = true;
    let finished = false;
    let pollTimer: ReturnType<typeof setTimeout> | null = null;
    let wsUnsubscribe: (() => void) | null = null;
    let failures = 0;
    let lastStatus = 'queued';
    const startedAt = Date.now();

    const stopAll = () => {
      finished = true;
      if (pollTimer) clearTimeout(pollTimer);
      pollTimer = null;
      if (wsUnsubscribe) wsUnsubscribe();
      wsUnsubscribe = null;
      jobStatusWS.disconnect();
    };

    const updateJobProgress = (status: string, data?: any) => {
      if (!isActive || finished) return;

      lastStatus = status;
      setJobStatus(status);
      setNotice(null);

      if (status === 'failed' || status === 'cancelled') {
        stopAll();
        setError(
          status === 'failed'
            ? data?.errorMessage || 'Printing failed'
            : 'Print job was cancelled'
        );
        return;
      }

      const known = STEP_FOR_STATUS[status];
      if (known !== undefined) setStep(known);

      setError(null);
      setProgress(progressFor(status, data?.printedPages));

      if (status === 'completed') {
        stopAll();
        updateStatus('complete');
        setTimeout(() => {
          router.push('/complete');
        }, 500);
      }
    };

    const schedulePoll = () => {
      if (!isActive || finished) return;
      // Slow, not failed: keep polling at the slowest rate and say so.
      const slow = Date.now() - startedAt > POLL_SLOW_AFTER_MS;
      if (slow) setDelayed(true);
      pollTimer = setTimeout(
        pollJobStatus,
        slow ? Math.max(POLL_SLOW_MS, nextPollDelay(failures)) : nextPollDelay(failures)
      );
    };

    async function pollJobStatus() {
      try {
        const status = await getJobStatus(printJobId!);
        failures = 0;
        updateJobProgress(status.status, status);
      } catch (err: any) {
        if (!isActive) return;
        failures++;
        console.error('Error polling job status:', err);
        if (failures >= POLL_ERRORS_BEFORE_NOTICE) {
          setNotice('Having trouble reaching the printer. Still trying…');
        }
      }
      if (!isTerminalStatus(lastStatus)) schedulePoll();
    }

    const initializeWebSocket = async () => {
      try {
        await jobStatusWS.subscribe(printJobId);
        if (!isActive || finished) {
          jobStatusWS.disconnect();
          return;
        }
        wsUnsubscribe = jobStatusWS.onStatusUpdate((status, data) => updateJobProgress(status, data));
      } catch (err) {
        if (!isActive || finished) return;
        console.warn('WebSocket connection failed; polling continues', err);
      }
    };

    // One poll first: after a reload the job may already be further along (or done).
    getJobStatus(printJobId)
      .then((status) => updateJobProgress(status.status, status))
      .catch((err) => console.warn('Initial status check failed', err))
      .finally(() => {
        // Polling always runs. The live connection only makes updates faster: a
        // failure pushed by the server can be missed, and must not leave the
        // screen stuck on the last status it happened to see.
        if (isActive && !finished) {
          schedulePoll();
          initializeWebSocket();
        }
      });

    return () => {
      isActive = false;
      stopAll();
    };
  }, [hydrated, paid, printJobId, router, updateStatus]);

  // ---- what the card shows ----
  const failed = !!error;
  const completed = jobStatus === 'completed';
  const tone: Tone = failed ? 'error' : completed ? 'success' : delayed ? 'warning' : 'primary';
  const motion: Motion = failed
    ? 'stop'
    : completed
      ? 'done'
      : jobStatus === 'printing'
        ? 'print'
        : 'idle';

  const title = failed
    ? 'Printing did not finish'
    : completed
      ? 'Your prints are ready'
      : delayed
        ? jobStatus === 'queued'
          ? 'Still waiting in queue'
          : 'Still printing'
        : jobStatus === 'queued'
          ? 'Waiting in queue'
          : jobStatus === 'assigned'
            ? 'Preparing your document'
            : jobStatus === 'printing'
              ? 'Printing your document'
              : 'Checking your print…';

  // A long raw printer message is for the shop staff, not the customer: show a
  // plain sentence and keep the original text in the support block below.
  const rawError = error ?? '';
  const friendlyError = rawError.length > 80 ? 'The printer ran into a problem.' : rawError;
  const subtitle = failed
    ? friendlyError
    : completed
      ? `Collect them from ${printerLabel(printJob)}.`
      : delayed
        ? 'This is taking longer than usual. Your job is safe, so keep this page open.'
        : jobStatus === 'queued'
          ? 'Your print starts as soon as the printer is free.'
          : jobStatus === 'assigned'
            ? 'The printer is getting your pages ready.'
            : jobStatus === 'printing'
              ? 'Keep this page open to follow along.'
              : 'One moment please.';

  const note = failed
    ? { tone: 'error' as const, text: "Your payment is recorded. Please show this screen to the shop staff so they can help." }
    : delayed
      ? { tone: 'warning' as const, text: 'Nothing is wrong with your job. Shop staff can see it if you need help.' }
      : completed
        ? null
        : { tone: 'info' as const, text: 'You can keep this page open. If it reloads, your job is still safe.' };

  return (
    <div className="min-h-screen bg-surface px-4 pb-8 pt-[max(1.5rem,env(safe-area-inset-top))]">
      {/* Top-aligned, not centred: the card sits in the same place in every
          state, so it no longer jumps when the status text changes length. */}
      <div className="mx-auto w-full max-w-md">
        <div className="animate-on-scroll-scale">
          <StatusCard
            tone={tone}
            motion={motion}
            title={title}
            subtitle={subtitle}
            progress={failed ? undefined : progress}
            // A failure with no earlier status seen still happened while printing.
            step={failed ? Math.max(step, 3) : step}
            failed={failed}
            delayed={delayed}
          />
        </div>

        {note && (
          <div
            role={note.tone === 'error' ? 'alert' : undefined}
            className={`mt-4 flex items-start gap-3 rounded-xl border p-4 text-sm text-text ${
              note.tone === 'error'
                ? 'border-error/20 bg-error/10'
                : note.tone === 'warning'
                  ? 'border-warning/30 bg-warning/10'
                  : 'border-primary/15 bg-primary/5'
            }`}
          >
            <span className="flex-shrink-0">{note.tone === 'error' ? '⚠️' : note.tone === 'warning' ? '⏳' : '💡'}</span>
            <p>{notice ?? note.text}</p>
          </div>
        )}

        {failed && (
          <SupportBlock
            references={[
              { label: 'Job', value: printJob.printJobId },
              { label: 'Payment', value: printJob.payment.transactionId },
              { label: 'Printer says', value: rawError.length > 80 ? rawError : undefined },
            ]}
          />
        )}

        <div className="mt-4 rounded-xl bg-surface-secondary p-4">
          <DetailRow label="Document" value={shortFileName(printJob.document.name, 22)} />
          <DetailRow label="Pages (all copies)" value={String(printJob.jobPricing?.totalPages ?? printJob.pricing.totalPages)} />
          <DetailRow label="Printer" value={printerLabel(printJob)} />
          <DetailRow label="Transaction ID" value={printJob.payment.transactionId ?? '—'} />
        </div>
      </div>
    </div>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-border py-2.5 text-sm last:border-b-0">
      <span className="text-text-muted">{label}</span>
      <span className="min-w-0 max-w-[65%] break-all text-right font-semibold text-text">{value}</span>
    </div>
  );
}
