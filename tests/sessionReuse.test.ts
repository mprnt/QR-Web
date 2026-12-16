import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  canReuseSession,
  defaultPrintJob,
  fromStored,
  mayRedirectOnExpiry,
  printerLabel,
  mergeServerSession,
  toStored,
  type PrintJob,
  type ServerSession,
} from '../lib/jobState.ts';

const NOW = Date.parse('2026-12-15T15:00:00.000Z');
const IN_FIVE_MIN = new Date(NOW + 5 * 60_000).toISOString();
const FIVE_MIN_AGO = new Date(NOW - 5 * 60_000).toISOString();

function savedJob(overrides: Partial<PrintJob> = {}): PrintJob {
  return {
    ...defaultPrintJob,
    kioskId: 'M001',
    backendSessionId: 'sess_1',
    sessionToken: 'tok',
    expiresAt: IN_FIVE_MIN,
    ...overrides,
  };
}

// ==================== canReuseSession ====================

test('reuses a running session for the same kiosk', () => {
  assert.equal(canReuseSession(savedJob(), 'M001', NOW), true);
});

test('does not reuse an expired session, even for the same kiosk', () => {
  assert.equal(canReuseSession(savedJob({ expiresAt: FIVE_MIN_AGO }), 'M001', NOW), false);
});

test('a session that expires this exact millisecond is not reused', () => {
  assert.equal(canReuseSession(savedJob({ expiresAt: new Date(NOW).toISOString() }), 'M001', NOW), false);
});

test('does not reuse a session for a different kiosk', () => {
  assert.equal(canReuseSession(savedJob(), 'M002', NOW), false);
});

test('does not reuse when no kiosk is named in the link', () => {
  assert.equal(canReuseSession(savedJob(), null, NOW), false);
});

test('does not reuse when there is no backend session', () => {
  assert.equal(canReuseSession(savedJob({ backendSessionId: undefined }), 'M001', NOW), false);
});

test('does not reuse when the expiry is missing or unreadable', () => {
  assert.equal(canReuseSession(savedJob({ expiresAt: undefined }), 'M001', NOW), false);
  assert.equal(canReuseSession(savedJob({ expiresAt: 'not a date' }), 'M001', NOW), false);
});

test('a paid-looking stale payment state does not change the reuse decision', () => {
  // Expiry alone decides reuse. Payment state is handled by the timer, not here.
  const job = savedJob({ expiresAt: FIVE_MIN_AGO, payment: { status: 'success' } });
  assert.equal(canReuseSession(job, 'M001', NOW), false);
});

// ==================== mayRedirectOnExpiry ====================

test('an ordinary screen redirects to the timeout page on expiry', () => {
  assert.equal(mayRedirectOnExpiry(false), true);
});

test('the payment page holds the redirect so expiry shows without leaving mid-payment', () => {
  assert.equal(mayRedirectOnExpiry(true), false);
});

// ==================== printer label ====================

test('the printer label survives a server session merge', () => {
  const job = savedJob({ printer: { name: 'Front desk printer', location: 'Ground floor' } });
  const server: ServerSession = {
    session: { sessionId: 'sess_1', status: 'active', expiresAt: IN_FIVE_MIN },
    kiosk: { kioskId: 'M001' },
    document: null,
    printJob: null,
    payment: null,
  };
  const merged = mergeServerSession(job, server);
  assert.deepEqual(merged.printer, { name: 'Front desk printer', location: 'Ground floor' });
});

test('the printer label survives saving and reloading the job', () => {
  const job = savedJob({ printer: { name: 'Back office printer', location: 'Lobby' } });
  const restored = fromStored(JSON.stringify(toStored(job)));
  assert.ok(restored);
  assert.deepEqual(restored.printer, { name: 'Back office printer', location: 'Lobby' });
});

// ==================== printerLabel ====================

test('the customer sees the printer name, never the word kiosk', () => {
  const label = printerLabel(savedJob({ printer: { name: 'Front desk printer' } }));
  assert.equal(label, 'Front desk printer');
  assert.doesNotMatch(label, /kiosk/i);
});

test('without a name (older backend) the label falls back to the printer ID', () => {
  assert.equal(printerLabel(savedJob()), 'Printer M001');
});
