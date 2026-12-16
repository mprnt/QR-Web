'use client';

import { formatINR, pluralize } from '@/lib/format';
import { useRouter } from 'next/navigation';
import { usePrintJob } from '@/context/PrintJobContext';
import { ProgressBar } from '@/components/ProgressBar';
import { SessionTimer } from '@/components/SessionTimer';
import { ErrorCard } from '@/components/ErrorCard';
import { SupportBlock } from '@/components/SupportBlock';
import { useCallback, useEffect, useState } from 'react';
import {
  APIError,
  createCashOrder,
  createPaymentOrder,
  getPaymentOrderStatus,
  simulatePaymentSuccess,
  verifyPayment,
} from '@/lib/api/client';
import { chargedAmount, needsJobSync, printerLabel, type PaymentOrder } from '@/lib/jobState';
import { LoadingDots, LoadingScene } from '@/components/LoadingScene';
import { CashWaiting } from '@/components/CashWaiting';

export default function PaymentPage() {
  const router = useRouter();
  const { printJob, hydrated, updatePayment, updateStatus } = usePrintJob();
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Razorpay has closed with a payment and we are verifying it. Without this the
  // pay screen (still saying "Opening payment…") showed again until the redirect.
  const [confirming, setConfirming] = useState(false);
  // Which way the customer will pay. Cash is only offered when the shop takes it.
  const [choice, setChoice] = useState<'online' | 'cash'>('online');

  const hasDocument = !!printJob.document.documentId;
  const paid = printJob.payment.status === 'success';
  const jobReady = !!printJob.printJobId && !needsJobSync(printJob);
  const amount = chargedAmount(printJob);
  const orderId = printJob.payment.order?.orderId;

  const mismatch = !!printJob.payment.amountMismatch;
  const cashOffer = printJob.offers?.cash;
  const cashAllowed =
    !!cashOffer?.enabled && amount !== null && amount > 0 && amount <= cashOffer.maxAmount;
  const cashOrder = printJob.payment.cashOrder;
  const cashWaiting = printJob.payment.method === 'cash' && !!cashOrder && !paid;
  // The chooser may be hidden again if the total changes; then pay online.
  const payCash = cashAllowed && choice === 'cash';

  /** Customer leaves the cash wait; the next pay attempt starts a normal online order. */
  const onPayOnline = useCallback(() => {
    setError(null);
    setChoice('online');
    updatePayment({ method: undefined, cashOrder: undefined, status: 'pending' });
  }, [updatePayment]);

  /** Money taken, job not queued (409 AMOUNT_MISMATCH): never show "paid", never invite a second payment. */
  const markMismatch = useCallback(() => {
    setProcessing(false);
    setConfirming(false);
    updatePayment({ status: 'failed', amountMismatch: true });
  }, [updatePayment]);

  const markPaid = useCallback(
    (transactionId: string | undefined) => {
      setConfirming(true);
      updatePayment({ transactionId, status: 'success' });
      updateStatus('processing');
      router.replace('/processing');
    },
    [router, updatePayment, updateStatus]
  );

  // The shop approved the cash. Stable, so the waiting screen does not re-poll on every render.
  const onCashPaid = useCallback(() => {
    markPaid(printJob.payment.paymentId || printJob.payment.cashOrder?.orderId);
  }, [markPaid, printJob.payment.paymentId, printJob.payment.cashOrder?.orderId]);

  useEffect(() => {
    router.prefetch('/processing');
  }, [router]);

  useEffect(() => {
    if (!hydrated) return;
    if (paid) {
      router.replace('/processing');
      return;
    }
    if (!hasDocument) {
      router.push('/upload');
      return;
    }
    if (!jobReady) {
      router.push('/review');
    }
  }, [hydrated, paid, hasDocument, jobReady, router]);

  // After a reload or a closed checkout, the payment may have gone through
  // anyway (the backend webhook captures it). Ask before offering to pay again.
  useEffect(() => {
    if (!hydrated || paid || !orderId) return;
    let cancelled = false;
    getPaymentOrderStatus(orderId)
      .then((status) => {
        if (cancelled) return;
        if (status.isPaid && status.amountMismatch) markMismatch();
        else if (status.isPaid) markPaid(printJob.payment.transactionId || printJob.payment.paymentId);
        // A checkout interrupted by a reload left nothing open; allow paying again.
        else if (printJob.payment.status === 'processing') updatePayment({ status: 'pending' });
      })
      .catch((err) => console.warn('Could not check payment status', err));
    return () => {
      cancelled = true;
    };
    // Only on load / when the order changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated, orderId]);

  if (confirming || paid) {
    return (
      <div className="min-h-screen bg-surface flex flex-col items-center justify-center p-6 text-center">
        {paid ? (
          <>
            <style>{'@keyframes mprntRise { from { opacity: 0; transform: scale(0.8); } to { opacity: 1; transform: scale(1); } }'}</style>
            <div className="mb-6 flex h-16 w-16 items-center justify-center rounded-full bg-primary/10 text-primary" style={{ animation: 'mprntRise 500ms ease-out both' }}>
              <svg className="h-9 w-9" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
              </svg>
            </div>
            <h1 className="text-2xl font-bold text-text mb-2">Payment confirmed</h1>
          </>
        ) : (
          <div className="mb-2">
            <LoadingScene
              variant="ring"
              title="Confirming your payment"
              messages={['Checking with the bank…', 'Sending your document to the printer next…']}
            />
          </div>
        )}
        <p className="text-text-muted text-sm max-w-xs">
          Please don&apos;t close this page or pay again. We&apos;re sending your document to the printer.
        </p>
      </div>
    );
  }

  if (cashWaiting && cashOrder && amount !== null) {
    return (
      <CashWaiting
        orderId={cashOrder.orderId}
        orderCode={cashOrder.orderCode}
        amount={amount}
        expiresAt={cashOrder.expiresAt}
        onPaid={onCashPaid}
        onPayOnline={onPayOnline}
      />
    );
  }

  if (!hasDocument || !jobReady || amount === null) {
    return null;
  }

  const loadRazorpayScript = (): Promise<void> => {
    return new Promise((resolve, reject) => {
      if (typeof window !== 'undefined' && (window as any).Razorpay) {
        resolve();
        return;
      }
      const script = document.createElement('script');
      script.src = 'https://checkout.razorpay.com/v1/checkout.js';
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () =>
        reject(new Error('Could not load the payment window. Check your connection and try again.'));
      document.body.appendChild(script);
    });
  };

  /** Return the screen to a state where the customer can try again. */
  const stopProcessing = (message: string | null) => {
    setProcessing(false);
    setError(message);
    updatePayment({ status: 'pending' });
  };

  /** Ask the shop to take cash. Shows the order code on the next render. */
  const handleCash = async () => {
    if (!printJob.printJobId) {
      setError('This print job is no longer available. Please go back and set it up again.');
      return;
    }
    setProcessing(true);
    setError(null);
    try {
      const created = await createCashOrder(printJob.printJobId);
      updatePayment({
        method: 'cash',
        cashOrder: {
          orderId: created.orderId,
          orderCode: created.orderCode,
          expiresAt: created.expiresAt,
        },
      });
    } catch (err) {
      setError(
        err instanceof APIError
          ? err.message
          : 'Could not get a cash code just now. Please try again, or pay online.'
      );
    } finally {
      setProcessing(false);
    }
  };

  const handlePayment = async () => {
    if (!printJob.printJobId) {
      setError('This print job is no longer available. Please go back and set it up again.');
      return;
    }

    setProcessing(true);
    setError(null);
    updatePayment({ status: 'processing' });

    try {
      // The backend allows one live order per job, so a retry reuses it.
      let order: PaymentOrder | undefined = printJob.payment.order;
      if (order) {
        const status = await getPaymentOrderStatus(order.orderId);
        if (status.isPaid && status.amountMismatch) {
          markMismatch();
          return;
        }
        if (status.isPaid) {
          markPaid(printJob.payment.transactionId || printJob.payment.paymentId);
          return;
        }
      } else {
        const created = await createPaymentOrder(printJob.printJobId);
        order = {
          keyId: created.keyId,
          orderId: created.orderId,
          amount: created.amount,
          currency: created.currency,
        };
      }
      updatePayment({ orderId: order.orderId, order });

      const isRealKey = order.keyId.startsWith('rzp_');

      // Local development runs against a mock gateway, which has no checkout
      // window to open.
      if (!isRealKey) {
        const payment = await simulatePaymentSuccess(order.orderId);
        setConfirming(true);
        updatePayment({ paymentId: payment.paymentId });

        let verification;
        try {
          verification = await verifyPayment({
            orderId: payment.orderId,
            paymentId: payment.paymentId,
            signature: payment.signature,
          });
        } catch (verifyError) {
          if (verifyError instanceof APIError && verifyError.code === 'AMOUNT_MISMATCH') {
            markMismatch();
            return;
          }
          throw verifyError;
        }

        if (!verification.verified) {
          throw new Error('Payment could not be verified.');
        }

        markPaid(verification.paymentId);
        return;
      }

      await loadRazorpayScript();

      const options = {
        key: order.keyId,
        // Razorpay expects paise. Rounding avoids float artifacts such as
        // 35.5 * 100 = 3550.0000000000005, which the gateway rejects as an
        // amount mismatch against the order it already holds.
        amount: Math.round(order.amount * 100),
        currency: order.currency,
        order_id: order.orderId,
        name: 'MPRNT',
        description: `${printJob.jobPricing?.totalPages ?? printJob.pricing.totalPages} page${
          (printJob.jobPricing?.totalPages ?? printJob.pricing.totalPages) === 1 ? '' : 's'
        } · ${printJob.settings.colorMode === 'color' ? 'Colour' : 'Black & white'}`,
        theme: {
          // Brand green, so checkout does not look like a different website.
          color: '#226d45',
        },
        handler: async (response: any) => {
          setConfirming(true);
          updatePayment({ paymentId: response.razorpay_payment_id });

          try {
            const verification = await verifyPayment({
              orderId: response.razorpay_order_id,
              paymentId: response.razorpay_payment_id,
              signature: response.razorpay_signature,
            });

            if (!verification.verified) {
              throw new Error('Payment could not be verified.');
            }

            markPaid(verification.paymentId);
          } catch (verifyError: any) {
            if (verifyError instanceof APIError && verifyError.code === 'AMOUNT_MISMATCH') {
              markMismatch();
              return;
            }
            // The webhook may already have captured it; trust the backend over the error.
            try {
              const status = await getPaymentOrderStatus(response.razorpay_order_id);
              if (status.isPaid && status.amountMismatch) {
                markMismatch();
                return;
              }
              if (status.isPaid) {
                markPaid(response.razorpay_payment_id);
                return;
              }
            } catch {
              // Fall through to the "do not pay again" message.
            }
            // The money has very likely been taken at this point, so the wording
            // must not tell someone their payment failed, and must not invite
            // them to pay a second time.
            setProcessing(false);
            setConfirming(false);
            updatePayment({ status: 'failed' });
            setError(
              'We could not confirm your payment with our server just now.'
            );
            console.error('Payment verification failed', verifyError);
          }
        },
        modal: {
          // Razorpay's callback is `ondismiss`, not `onClose`. With the wrong
          // name nothing fired when the window was closed, so the button stayed
          // on "Processing Payment..." forever and a reload was the only escape.
          ondismiss: () => {
            stopProcessing(null);
          },
          // Ask before closing, so a mis-tap mid-payment does not drop the
          // customer out of checkout.
          confirm_close: true,
          escape: true,
        },
      };

      const razorpay = new (window as any).Razorpay(options);

      // A declined card or a failed UPI request emits this instead of calling
      // the handler. Without it the window just closes and nothing explains why.
      razorpay.on('payment.failed', (response: any) => {
        setProcessing(false);
        updatePayment({ status: 'failed' });
        setError(
          response?.error?.description ||
            'That payment did not go through. You can try again, or use a different method.'
        );
      });

      razorpay.open();
    } catch (err: any) {
      setConfirming(false);
      stopProcessing(err?.message || 'Something went wrong starting the payment. Please try again.');
      updatePayment({ status: 'failed' });
      console.error('Payment failed to start', err);
    }
  };

  return (
    <div className="min-h-screen bg-surface flex flex-col">
      {/* Header */}
      <div className="p-4 border-b border-border bg-surface/80 backdrop-blur-lg sticky top-0 z-10">
        <div className="max-w-2xl mx-auto">
          <div className="flex items-center justify-between mb-3">
            <button
              onClick={() => router.push('/review')}
              className="flex items-center gap-2 text-text-muted hover:text-text transition-colors disabled:opacity-50"
              disabled={processing}
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
              </svg>
              Back
            </button>
            <SessionTimer holdRedirect />
          </div>
          <ProgressBar currentStep={5} totalSteps={5} />
          <div className="text-center mt-3">
            <h1 className="text-2xl font-bold text-text">Payment</h1>
            <p className="text-text-muted mt-0.5 text-sm">Step 5 of 5</p>
          </div>
        </div>
      </div>

      {/* Payment Area */}
      <div className="flex-1 p-4 overflow-y-auto pb-40">
        <div className="max-w-2xl mx-auto space-y-6">
          {/* Amount */}
          <div className="bg-primary/5 border-2 border-primary/20 rounded-xl p-5 text-center animate-on-scroll">
            <div className="text-sm text-text-muted mb-2">Total Amount</div>
            <div className="text-4xl font-black text-primary mb-1">{formatINR(amount)}</div>
            <div className="text-sm text-text-muted">
              {pluralize(printJob.settings.copies, 'copy', 'copies')} • {pluralize(printJob.jobPricing?.totalPages ?? printJob.pricing.totalPages, 'page')} in total
            </div>
          </div>

          {mismatch && (
            <ErrorCard
              tone="warning"
              title="Your payment needs a quick check"
              message="The amount paid didn't match this print job, so it wasn't sent to the printer."
              reassurance="Your payment is recorded for a refund. Please don't pay again. Show this screen at the shop."
              footer={<SupportBlock references={[
                { label: 'Order', value: printJob.payment.orderId },
                { label: 'Payment', value: printJob.payment.paymentId || printJob.payment.transactionId },
              ]} />}
            />
          )}

          {error && !mismatch && (
            <ErrorCard
              // Once a payment id exists the money may have been taken, so never say it "failed".
              tone={printJob.payment.paymentId ? 'warning' : 'error'}
              title={
                printJob.payment.paymentId
                  ? "We couldn't confirm your payment yet"
                  : printJob.payment.status === 'failed'
                    ? "That payment didn't go through"
                    : 'Something went wrong'
              }
              message={error}
              reassurance={printJob.payment.paymentId ? "Please don't pay again. If you were charged, the shop can sort it out." : undefined}
              footer={printJob.payment.paymentId ? <SupportBlock references={[
                { label: 'Order', value: printJob.payment.orderId },
                { label: 'Payment', value: printJob.payment.paymentId || printJob.payment.transactionId },
              ]} /> : undefined}
              action={printJob.payment.status === 'failed' && !printJob.payment.paymentId ? { label: 'Try again', onClick: () => setError(null) } : undefined}
            />
          )}

          {/* Cash is offered only when this shop takes it and the total is under its limit. */}
          {cashAllowed && (
            <div className="grid gap-3 animate-on-scroll" role="radiogroup" aria-label="How do you want to pay?">
              {[
                { value: 'online' as const, title: 'Pay online', hint: 'UPI, card, net banking or wallet' },
                { value: 'cash' as const, title: 'Pay cash at the counter', hint: 'Get a code and pay the shop staff' },
              ].map((opt) => {
                const selected = (payCash ? 'cash' : 'online') === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    disabled={processing}
                    onClick={() => {
                      setChoice(opt.value);
                      setError(null);
                    }}
                    className={`text-left rounded-xl border-2 p-4 transition-colors disabled:opacity-50 ${
                      selected ? 'border-primary bg-primary/5' : 'border-border bg-surface-secondary'
                    }`}
                  >
                    <div className="font-semibold text-text">{opt.title}</div>
                    <div className="text-sm text-text-muted">{opt.hint}</div>
                  </button>
                );
              })}
            </div>
          )}
          {/* What happens next.
              A UPI / Card / Wallet chooser used to sit here. It was removed:
              Razorpay's own window already offers all of those and more, the
              selection was never passed to the gateway, and it forced an extra
              tap that changed nothing about the payment. */}
          {payCash ? (
            <div className="animate-on-scroll" style={{ animationDelay: '0.05s' }}>
              <div className="bg-surface-secondary border border-border rounded-xl p-6">
                <h2 className="text-lg font-bold text-text mb-3">How cash payment works</h2>
                <ol className="space-y-3 text-sm text-text-muted">
                  <li className="flex gap-3">
                    <span className="w-6 h-6 rounded-full bg-primary/10 text-primary font-bold flex items-center justify-center flex-shrink-0 text-xs">1</span>
                    <span>Tap <span className="font-semibold text-text">Get cash code</span> and show the code to the shop staff.</span>
                  </li>
                  <li className="flex gap-3">
                    <span className="w-6 h-6 rounded-full bg-primary/10 text-primary font-bold flex items-center justify-center flex-shrink-0 text-xs">2</span>
                    <span>Pay <span className="font-semibold text-text">{formatINR(amount)}</span> in cash to the staff.</span>
                  </li>
                  <li className="flex gap-3">
                    <span className="w-6 h-6 rounded-full bg-primary/10 text-primary font-bold flex items-center justify-center flex-shrink-0 text-xs">3</span>
                    <span>They confirm on their screen, and your document prints.</span>
                  </li>
                </ol>
              </div>
            </div>
          ) : (
          <div className="animate-on-scroll" style={{ animationDelay: '0.05s' }}>
            <div className="bg-surface-secondary border border-border rounded-xl p-6">
              <h2 className="text-lg font-bold text-text mb-3">How payment works</h2>
              <ol className="space-y-3 text-sm text-text-muted">
                <li className="flex gap-3">
                  <span className="w-6 h-6 rounded-full bg-primary/10 text-primary font-bold flex items-center justify-center flex-shrink-0 text-xs">
                    1
                  </span>
                  <span>
                    Tap{' '}
                    <span className="font-semibold text-text">Pay {formatINR(amount)}</span> to
                    open the secure payment window.
                  </span>
                </li>
                <li className="flex gap-3">
                  <span className="w-6 h-6 rounded-full bg-primary/10 text-primary font-bold flex items-center justify-center flex-shrink-0 text-xs">
                    2
                  </span>
                  <span>Choose UPI, card, net banking or a wallet — whichever you prefer.</span>
                </li>
                <li className="flex gap-3">
                  <span className="w-6 h-6 rounded-full bg-primary/10 text-primary font-bold flex items-center justify-center flex-shrink-0 text-xs">
                    3
                  </span>
                  <span>Your document prints as soon as the payment is confirmed.</span>
                </li>
              </ol>
            </div>
          </div>
          )}

          {/* Security */}
          <div
            className="bg-success/5 border border-success/20 rounded-xl p-6 animate-on-scroll"
            style={{ animationDelay: '0.1s' }}
          >
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-lg bg-success/10 flex items-center justify-center flex-shrink-0">
                <svg className="w-5 h-5 text-success" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z"
                  />
                </svg>
              </div>
              <div className="flex-1">
                <h3 className="font-semibold text-text mb-1">Secure Payment</h3>
                <p className="text-sm text-text-muted">
                  Payments are handled by Razorpay. We never see or store your card or UPI details.
                </p>
              </div>
            </div>
          </div>

          {/* Session Info */}
          <div
            className="text-center text-sm text-text-muted animate-on-scroll"
            style={{ animationDelay: '0.15s' }}
          >
            <p>Printer: {printerLabel(printJob)}</p>
          </div>
        </div>
      </div>

      {/* Bottom Action Bar */}
      <div className="fixed bottom-0 left-0 right-0 bg-surface border-t border-border px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-lg">
        <div className="max-w-2xl mx-auto">
          <button
            onClick={payCash ? handleCash : handlePayment}
            disabled={processing || mismatch}
            className="w-full py-4 bg-primary hover:bg-primary-dark text-white rounded-xl font-bold text-lg transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 shadow-lg shadow-primary/20 active:scale-[0.98]"
          >
            {processing ? (
              <>
                <svg className="animate-spin h-5 w-5" fill="none" viewBox="0 0 24 24">
                  <circle
                    className="opacity-25"
                    cx="12"
                    cy="12"
                    r="10"
                    stroke="currentColor"
                    strokeWidth="4"
                  ></circle>
                  <path
                    className="opacity-75"
                    fill="currentColor"
                    d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                  ></path>
                </svg>
                Opening payment <LoadingDots />
              </>
            ) : (
              <>
                {/* After an unconfirmed payment, "Pay" would invite a second payment. */}
                {payCash
                  ? 'Get cash code'
                  : error && printJob.payment.paymentId
                    ? 'Check payment status'
                    : `Pay ${formatINR(amount)}`}
                <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"
                  />
                </svg>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
