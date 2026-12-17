import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  bandSummary,
  applyDocument,
  applySettings,
  chargedAmount,
  defaultPrintJob,
  fitSettings,
  fromStored,
  getPricing,
  mergeServerSession,
  msUntil,
  needsJobSync,
  toStored,
  type KioskOffers,
  type Offer,
  type PrintJob,
  type ServerSession,
} from '../lib/jobState.ts';

const offer = (
  colorMode: 'bw' | 'color',
  pricePerPage: number,
  extra: Partial<Offer> = {}
): Offer => ({
  paperType: 'A4_PLAIN',
  label: 'A4 plain',
  paperSize: 'a4',
  finish: 'plain',
  colorMode,
  pricePerPage,
  doubleSided: true,
  maxCopies: 10,
  ...extra,
});

const OFFERS: KioskOffers = { minCharge: 0, options: [offer('bw', 2), offer('color', 5)] };

const order = { keyId: 'rzp_test_x', orderId: 'order_1', amount: 20, currency: 'INR' };

/** Options as GET /public/options returns them, for a kiosk that prints one paper in both colour modes. */
const kioskOptions: KioskOffers = {
  minCharge: 0,
  options: [
    { paperType: 'A4_PLAIN', label: 'A4 Plain', paperSize: 'a4', finish: 'plain', colorMode: 'bw', pricePerPage: 2, doubleSided: true, maxCopies: 10 },
    { paperType: 'A4_PLAIN', label: 'A4 Plain', paperSize: 'a4', finish: 'plain', colorMode: 'color', pricePerPage: 5, doubleSided: true, maxCopies: 10 },
  ],
};

function jobWithOrder(): PrintJob {
  return {
    ...defaultPrintJob,
    backendSessionId: 'sess-1',
    sessionToken: 'tok',
    offers: OFFERS,
    document: { ...defaultPrintJob.document, documentId: 'doc-1', name: 'a.pdf', pages: 5 },
    printJobId: 'job-1',
    jobPricing: { pricePerPage: 2, totalPages: 5, totalAmount: 10 },
    payment: { status: 'pending', orderId: 'order_1', order },
  };
}

test('settings change invalidates the job price and payment order (bug 1)', () => {
  const next = applySettings(jobWithOrder(), { colorMode: 'color' });
  assert.equal(next.printJobId, 'job-1', 'job kept: backend allows one per session, it is PATCHed');
  assert.equal(next.jobStale, true);
  assert.equal(next.jobPricing, undefined);
  assert.equal(next.payment.order, undefined);
  assert.equal(next.payment.orderId, undefined);
  assert.equal(needsJobSync(next), true);
  assert.equal(next.pricing.total, 25, 'estimate recomputed at the colour rate');
});

test('a settings "change" to the same value keeps the job', () => {
  const prev = jobWithOrder();
  assert.equal(applySettings(prev, { colorMode: 'bw', copies: 1 }), prev);
});

test('document change drops the print job entirely (bug 1)', () => {
  const next = applyDocument(jobWithOrder(), { documentId: 'doc-2', pages: 3 });
  assert.equal(next.printJobId, undefined);
  assert.equal(next.jobPricing, undefined);
  assert.equal(next.payment.order, undefined);
  assert.equal(needsJobSync(next), true);
});

test('charged amount comes from the backend, never the estimate (bug 2)', () => {
  const job = jobWithOrder();
  assert.equal(chargedAmount(job), 20, 'order amount wins');
  assert.equal(chargedAmount({ ...job, payment: { status: 'pending' } }), 10, 'then job total');
  assert.equal(chargedAmount({ ...defaultPrintJob, pricing: { basePrice: 2, totalPages: 3, total: 6 } }), null);
});

test('state survives a round trip through storage, minus the File (bug 3)', () => {
  const job = { ...jobWithOrder(), document: { ...jobWithOrder().document, file: {} as File } };
  const restored = fromStored(JSON.stringify(toStored(job)));
  assert.ok(restored);
  assert.equal(restored.document.file, null);
  assert.equal(restored.backendSessionId, 'sess-1');
  assert.equal(restored.sessionToken, 'tok');
  assert.equal(restored.printJobId, 'job-1');
  assert.deepEqual(restored.payment.order, order);
  assert.equal(fromStored('not json'), null);
  assert.equal(fromStored(JSON.stringify({ printJobId: 'x' })), null, 'no session, nothing to restore');
  assert.equal(fromStored(null), null);
});

function server(overrides: Partial<ServerSession> = {}): ServerSession {
  return {
    session: { sessionId: 'sess-1', status: 'active', expiresAt: '2030-01-01T00:00:00.000Z' },
    kiosk: { kioskId: 'KIOSK007' },
    document: { id: 'doc-1', filename: 'a.pdf', fileType: 'pdf', pageCount: 5, fileSizeBytes: 100, processed: true },
    printJob: { jobId: 'job-1', status: 'queued', pricing: { pricePerPage: 2, totalPages: 5, totalAmount: 10 } },
    payment: { transactionId: 'txn-1', status: 'captured', amount: 10 },
    ...overrides,
  };
}

test('reload after payment rebuilds a paid job from GET /sessions/:id (bug 3)', () => {
  const lost: PrintJob = { ...defaultPrintJob, backendSessionId: 'sess-1' };
  const next = mergeServerSession(lost, server());
  assert.equal(next.printJobId, 'job-1');
  assert.equal(next.payment.status, 'success');
  assert.equal(next.payment.transactionId, 'txn-1');
  assert.equal(next.status, 'processing');
  assert.equal(next.kioskId, 'KIOSK007');
  assert.equal(next.expiresAt, '2030-01-01T00:00:00.000Z');
  assert.equal(next.document.documentId, 'doc-1');
});

test('captured with an amount mismatch is not shown as paid (no endless processing screen)', () => {
  const next = mergeServerSession(
    { ...defaultPrintJob, backendSessionId: 'sess-1' },
    server({ payment: { transactionId: 'txn-1', status: 'captured', amount: 10, amountMismatch: true } })
  );
  assert.equal(next.printJobId, 'job-1');
  assert.equal(next.payment.status, 'failed');
  assert.equal(next.payment.amountMismatch, true);
  assert.notEqual(next.status, 'processing');
});

test('completed job on the server shows as complete', () => {
  const next = mergeServerSession(
    { ...defaultPrintJob, backendSessionId: 'sess-1' },
    server({ printJob: { jobId: 'job-1', status: 'completed' } })
  );
  assert.equal(next.status, 'complete');
});

test('unpaid server job does not overwrite local stale settings', () => {
  const local = applySettings(jobWithOrder(), { copies: 3 });
  const next = mergeServerSession(local, server({ payment: null }));
  assert.equal(next.jobStale, true);
  assert.equal(next.jobPricing, undefined);
  assert.equal(next.payment.status, 'pending');
});

test('server data for another session is ignored', () => {
  const local = jobWithOrder();
  assert.equal(mergeServerSession(local, server({ session: { sessionId: 'other', status: 'x', expiresAt: '' } })), local);
});

test('timer counts down to the backend expiresAt (bug 4)', () => {
  const now = Date.parse('2026-10-05T10:00:00.000Z');
  assert.equal(msUntil('2026-10-05T10:05:00.000Z', now), 5 * 60 * 1000);
  assert.equal(msUntil('2026-10-05T09:00:00.000Z', now), 0);
  assert.equal(msUntil(undefined, now), null);
  assert.equal(msUntil('garbage', now), null);
});

test('estimate uses the offer price for the chosen paper and colour, per side and copy', () => {
  const offers: KioskOffers = { minCharge: 0, options: [offer('bw', 3), offer('color', 7)] };
  const document = { ...defaultPrintJob.document, pages: 5 };
  const bw = getPricing({ ...defaultPrintJob.settings, copies: 2 }, document, offers);
  assert.deepEqual(bw, { basePrice: 3, totalPages: 10, total: 30 });
  const colorDouble = getPricing(
    { ...defaultPrintJob.settings, colorMode: 'color', printSides: 'double', copies: 2 },
    document,
    offers
  );
  assert.deepEqual(colorDouble, { basePrice: 7, totalPages: 6, total: 42 });
  const withMin = getPricing(defaultPrintJob.settings, { ...document, pages: 1 }, { ...offers, minCharge: 10 });
  assert.equal(withMin.total, 10);
});

test('a two-sided sheet is priced at its own sheet price when the kiosk sets one', () => {
  const document = { ...defaultPrintJob.document, pages: 10 };
  const offers: KioskOffers = {
    minCharge: 0,
    options: [{ ...offer('bw', 5), doubleSided: true, doublePricePerSheet: 8 }],
  };
  // Ten pages two-sided is five sheets at 8: 40. Not five sheets at the page price (50).
  const quote = getPricing({ ...defaultPrintJob.settings, printSides: 'double' }, document, offers);
  assert.deepEqual(quote, { basePrice: 8, totalPages: 5, total: 40 });
});

test('a two-sided sheet with no sheet price is charged the page price', () => {
  const document = { ...defaultPrintJob.document, pages: 10 };
  const offers: KioskOffers = { minCharge: 0, options: [{ ...offer('bw', 5), doubleSided: true }] };
  assert.deepEqual(getPricing({ ...defaultPrintJob.settings, printSides: 'double' }, document, offers), {
    basePrice: 5,
    totalPages: 5,
    total: 25,
  });
});

test('without offers there is no price, only the page count', () => {
  const document = { ...defaultPrintJob.document, pages: 3 };
  assert.deepEqual(getPricing(defaultPrintJob.settings, document, null), { basePrice: 0, totalPages: 3, total: 0 });
  assert.equal(defaultPrintJob.offers, null, 'no hardcoded offers');
});

test('a choice the kiosk does not offer has no price', () => {
  const document = { ...defaultPrintJob.document, pages: 3 };
  const glossyOnly: KioskOffers = { minCharge: 0, options: [offer('bw', 2, { paperType: 'A4_GLOSSY', label: 'A4 glossy', finish: 'glossy' })] };
  assert.deepEqual(getPricing({ ...defaultPrintJob.settings, paperType: 'A4_PLAIN' }, document, glossyOnly), {
    basePrice: 0,
    totalPages: 3,
    total: 0,
  });
});

test('fitSettings moves a choice the kiosk does not offer onto one it does', () => {
  const kiosk: KioskOffers = {
    minCharge: 0,
    options: [
      offer('bw', 2, { paperType: 'A4_GLOSSY', label: 'A4 glossy', finish: 'glossy', doubleSided: false, maxCopies: 3 }),
    ],
  };
  const fitted = fitSettings(
    { ...defaultPrintJob.settings, paperType: 'LETTER_PLAIN', colorMode: 'color', printSides: 'double', copies: 8 },
    kiosk
  );
  assert.equal(fitted.paperType, 'A4_GLOSSY', 'falls back to the first paper offered');
  assert.equal(fitted.colorMode, 'bw', 'colour not offered on that paper: uses B&W');
  assert.equal(fitted.printSides, 'single', 'no double-sided on that offer');
  assert.equal(fitted.copies, 3, 'capped at the offer maxCopies');
});

test('fitSettings keeps a valid choice and leaves settings alone while offers are unknown', () => {
  const choice = { ...defaultPrintJob.settings, colorMode: 'color' as const, printSides: 'double' as const, copies: 4 };
  assert.deepEqual(fitSettings(choice, OFFERS), choice);
  assert.deepEqual(fitSettings(choice, null), choice);
});

test('applySettings never stores a combination the kiosk cannot make', () => {
  const kiosk: KioskOffers = { minCharge: 0, options: [offer('bw', 2, { doubleSided: false })] };
  const job = { ...defaultPrintJob, offers: kiosk, document: { ...defaultPrintJob.document, pages: 4 } };
  const next = applySettings(job, { colorMode: 'color', printSides: 'double' });
  assert.equal(next.settings.colorMode, 'bw');
  assert.equal(next.settings.printSides, 'single');
});

test('a saved job from before paper types is migrated, and its offers are dropped', () => {
  const legacy = {
    ...jobWithOrder(),
    settings: { colorMode: 'bw', paperSize: 'letter', pageRange: 'all', copies: 1, orientation: 'portrait', printSides: 'single' },
  };
  const restored = fromStored(JSON.stringify(toStored(legacy as unknown as PrintJob)));
  assert.ok(restored);
  assert.equal(restored.settings.paperType, 'LETTER_PLAIN');
  assert.equal(restored.offers, null, 'offers are fetched again, never trusted from storage');
  assert.equal('paperSize' in restored.settings, false);
});

// Cliff bands, the same examples the backend prices in its tests: the band a job reaches
// prices every unit of it, and units count sheets for two-sided work, across copies.
test('cliff bands: a job under the threshold pays the first band on every page', () => {
  const offers: KioskOffers = {
    minCharge: 0,
    options: [{ ...offer('bw', 2), tiers: [{ minUnits: 1, pricePerUnit: 2 }, { minUnits: 10, pricePerUnit: 1 }] }],
  };
  const quote = getPricing(defaultPrintJob.settings, { ...defaultPrintJob.document, pages: 5 }, offers);
  assert.deepEqual(quote, { basePrice: 2, totalPages: 5, total: 10 });
});

test('cliff bands: reaching the threshold pays the lower band on every page', () => {
  const offers: KioskOffers = {
    minCharge: 0,
    options: [{ ...offer('bw', 2), tiers: [{ minUnits: 1, pricePerUnit: 2 }, { minUnits: 10, pricePerUnit: 1 }] }],
  };
  const quote = getPricing(defaultPrintJob.settings, { ...defaultPrintJob.document, pages: 10 }, offers);
  assert.deepEqual(quote, { basePrice: 1, totalPages: 10, total: 10 });
});

test('cliff bands: copies count, so 5 pages for 2 copies reaches the 10-unit band', () => {
  const offers: KioskOffers = {
    minCharge: 0,
    options: [{ ...offer('bw', 2), tiers: [{ minUnits: 1, pricePerUnit: 2 }, { minUnits: 10, pricePerUnit: 1 }] }],
  };
  const quote = getPricing(
    { ...defaultPrintJob.settings, copies: 2 },
    { ...defaultPrintJob.document, pages: 5 },
    offers
  );
  assert.deepEqual(quote, { basePrice: 1, totalPages: 10, total: 10 });
});

test('cliff bands: two-sided counts sheets, and 16 pages is 8 sheets in the 8-sheet band', () => {
  const offers: KioskOffers = {
    minCharge: 0,
    options: [
      {
        ...offer('bw', 2),
        doubleSided: true,
        tiers: [{ minUnits: 1, pricePerUnit: 2 }],
        doubleTiers: [{ minUnits: 1, pricePerUnit: 3 }, { minUnits: 8, pricePerUnit: 2 }],
      },
    ],
  };
  const ten = getPricing({ ...defaultPrintJob.settings, printSides: 'double' }, { ...defaultPrintJob.document, pages: 10 }, offers);
  assert.deepEqual(ten, { basePrice: 3, totalPages: 5, total: 15 });
  const sixteen = getPricing({ ...defaultPrintJob.settings, printSides: 'double' }, { ...defaultPrintJob.document, pages: 16 }, offers);
  assert.deepEqual(sixteen, { basePrice: 2, totalPages: 8, total: 16 });
});

test('bandSummary reads a settings row: first price per unit, then each band', () => {
  const format = (n: number) => `₹${n}`;
  assert.equal(
    bandSummary([{ minUnits: 1, pricePerUnit: 2 }, { minUnits: 10, pricePerUnit: 1 }], 'page', format),
    '₹2 / page · ₹1 / page from 10'
  );
});
