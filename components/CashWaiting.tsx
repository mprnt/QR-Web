'use client';

import { useEffect, useState } from 'react';
import { formatINR } from '@/lib/format';
import { cancelCashOrder, getPaymentOrderStatus } from '@/lib/api/client';

export type CashState = 'waiting' | 'paid' | 'rejected' | 'expired' | 'cancelled';

const POLL_MS = 3000;

function formatLeft(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

interface CashWaitingProps {
  orderId: string;
  orderCode: string;
  amount: number;
  expiresAt: string;
  /** The shop approved the cash. */
  onPaid: () => void;
  /** The customer leaves the cash wait and pays online instead. */
  onPayOnline: () => void;
}

/**
 * Shown after the customer picks cash. The shop staff read the order code,
 * take the cash and approve it on their screen; this page waits for that.
 */
export function CashWaiting({ orderId, orderCode, amount, expiresAt, onPaid, onPayOnline }: CashWaitingProps) {
  const [state, setState] = useState<CashState>('waiting');
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const deadline = new Date(expiresAt).getTime();
  const left = deadline - now;

  // Tick the countdown.
  useEffect(() => {
    if (state !== 'waiting') return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [state]);

  // Ask the backend whether the shop has decided.
  useEffect(() => {
    if (state !== 'waiting') return;
    let cancelled = false;
    const poll = async () => {
      try {
        const status = await getPaymentOrderStatus(orderId);
        if (cancelled) return;
        if (status.isPaid && !status.amountMismatch) {
          setState('paid');
          onPaid();
          return;
        }
        if (status.status === 'rejected') setState('rejected');
        else if (status.status === 'expired') setState('expired');
        else if (status.status === 'cancelled') setState('cancelled');
      } catch {
        // Keep waiting; the next poll will try again.
      }
    };
    poll();
    const timer = setInterval(poll, POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [orderId, state, onPaid]);

  // The window has run out; the backend closes it on its next sweep, but the
  // customer should not wait for that.
  useEffect(() => {
    if (state === 'waiting' && left <= 0) setState('expired');
  }, [left, state]);

  const payOnline = async () => {
    setBusy(true);
    setNote(null);
    try {
      await cancelCashOrder(orderId);
      onPayOnline();
    } catch {
      setNote('Could not switch to online payment just now. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  if (state === 'waiting') {
    return (
      <div className="min-h-screen bg-surface flex flex-col items-center justify-center p-6 text-center">
        <p className="text-sm font-semibold uppercase tracking-wide text-text-muted mb-2">Pay cash at the counter</p>
        <p className="text-text-muted text-sm mb-6">Show this code to the shop staff</p>

        <div className="bg-primary/5 border-2 border-primary/20 rounded-2xl px-8 py-6 mb-6">
          <div
            className="font-mono text-4xl font-black tracking-[0.12em] text-primary whitespace-nowrap"
            aria-label={`Order code ${orderCode.split('').join(' ')}`}
          >
            {orderCode}
          </div>
        </div>

        <div className="text-3xl font-black text-text mb-1">{formatINR(amount)}</div>
        <p className="text-text-muted text-sm mb-6">Give this amount in cash to the staff</p>

        <div className="flex items-center gap-2 text-text-muted text-sm mb-2" role="status">
          <span className="inline-block h-2 w-2 rounded-full bg-primary animate-pulse" />
          Waiting for the shop to confirm
        </div>
        <p className="text-sm text-text-muted mb-8">
          Code valid for <span className="font-semibold tabular-nums text-text">{formatLeft(left)}</span>
        </p>

        <p className="text-xs text-text-muted max-w-xs mb-6">
          Keep this screen open. Your document prints as soon as the staff confirm.
        </p>

        {note && <p className="text-sm text-error mb-3">{note}</p>}
        <button
          onClick={payOnline}
          disabled={busy}
          className="text-sm font-semibold text-primary underline underline-offset-4 disabled:opacity-50"
        >
          {busy ? 'Switching…' : 'Pay online instead'}
        </button>
      </div>
    );
  }

  // Reached only when the shop has not approved (state is rejected, expired or cancelled).
  const messages: Record<'rejected' | 'expired' | 'cancelled', { title: string; body: string }> = {
    rejected: {
      title: "The shop didn't accept this cash payment",
      body: 'You can pay online instead, or ask the staff at the counter.',
    },
    expired: {
      title: 'The code has expired',
      body: 'Nothing was taken. You can get a new code or pay online.',
    },
    cancelled: {
      title: 'Cash payment cancelled',
      body: 'You can pay online instead.',
    },
  };
  if (state === 'paid') return null; // The parent has already moved on to processing.
  const message = messages[state];

  return (
    <div className="min-h-screen bg-surface flex flex-col items-center justify-center p-6 text-center">
      <h1 className="text-2xl font-bold text-text mb-2">{message.title}</h1>
      <p className="text-text-muted text-sm max-w-xs mb-8">{message.body}</p>
      {note && <p className="text-sm text-error mb-3">{note}</p>}
      <button
        onClick={payOnline}
        disabled={busy}
        className="w-full max-w-xs py-4 bg-primary hover:bg-primary-dark text-white rounded-xl font-bold text-lg disabled:opacity-50"
      >
        {busy ? 'Switching…' : 'Pay online'}
      </button>
    </div>
  );
}
