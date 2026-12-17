/**
 * Print job state: types, the phone-side price estimate, and the pure
 * transitions the context applies. Kept free of React and of other app
 * imports so it can be unit tested with `node --test`.
 */

export interface Document {
  file: File | null;
  name: string;
  pages: number;
  size: number;
  // Backend references
  documentId?: string;
  fileType?: string;
  processed?: boolean;
}

export type ColorMode = 'bw' | 'color';
export type PaperSize = 'a4' | 'a3' | 'letter';

export interface Settings {
  /** Catalogue code such as A4_PLAIN or A4_GLOSSY. Only ever one the kiosk offers. */
  paperType: string;
  colorMode: ColorMode;
  pageRange: 'all' | 'custom';
  customRange?: string;
  copies: number;
  orientation: 'portrait' | 'landscape';
  printSides: 'single' | 'double';
}

/**
 * One band of a price: from `minUnits` units onward, each unit costs `pricePerUnit`.
 * A unit is a page, or a sheet for two-sided work, counted across every copy.
 */
export interface PriceTier {
  minUnits: number;
  pricePerUnit: number;
}

/**
 * One thing a kiosk can print: a paper type in one colour mode, priced.
 * GET /public/options lists only these; anything not listed is not offered.
 */
export interface Offer {
  paperType: string;
  label: string;
  paperSize: PaperSize;
  finish: string;
  colorMode: ColorMode;
  pricePerPage: number;
  /**
   * Price of one double-sided sheet (both sides), when the kiosk sets one. Missing or
   * null means a double-sided sheet is charged the single-sided price per page.
   */
  doublePricePerSheet?: number | null;
  /** Bands for one-sided work, cheapest first. Missing means the one price above applies. */
  tiers?: PriceTier[];
  /** Bands for two-sided work, per sheet. Null or missing means the single-sided bands apply. */
  doubleTiers?: PriceTier[] | null;
  /** Whether a printer at the kiosk can print both sides for this offer. */
  doubleSided: boolean;
  /** The most copies one print job may ask for on this offer. */
  maxCopies: number;
}

/** The kiosk's whole offer list and its minimum charge (GET /public/options). */
export interface KioskOffers {
  minCharge: number;
  options: Offer[];
  /** Whether the shop takes cash at the counter, and the most one order may be for. */
  cash?: { enabled: boolean; maxAmount: number };
}

/** Phone-side estimate. Only ever shown labelled as an estimate. */
export interface Pricing {
  basePrice: number;
  totalPages: number;
  total: number;
}

/** The price the backend computed for the print job. This is what gets charged. */
export interface JobPricing {
  pricePerPage: number;
  totalPages: number;
  totalAmount: number;
}

/** A Razorpay (or mock) order the backend created for the current job. */
export interface PaymentOrder {
  keyId: string;
  orderId: string;
  amount: number;
  currency: string;
}

export interface Payment {
  method?: 'upi' | 'card' | 'wallet' | 'cash';
  /** A cash order waiting for the shop to approve it at the counter. */
  cashOrder?: { orderId: string; orderCode: string; expiresAt: string };
  transactionId?: string;
  status: 'pending' | 'processing' | 'success' | 'failed';
  orderId?: string;
  paymentId?: string;
  order?: PaymentOrder;
  /** Money was taken but did not match the job total, so nothing will print (refund case). */
  amountMismatch?: boolean;
}

export interface PrintJob {
  sessionId: string;
  kioskId: string;
  document: Document;
  settings: Settings;
  pricing: Pricing;
  /** What this kiosk can print and at what price. Null until it arrives: the app never assumes one. */
  offers: KioskOffers | null;
  payment: Payment;
  status: 'draft' | 'pending' | 'processing' | 'complete' | 'error';
  createdAt: number;
  // Backend references
  backendSessionId?: string;
  /** Per-session secret from POST /sessions, sent as X-Session-Token. */
  sessionToken?: string;
  printJobId?: string;
  /** Backend price for printJobId. Absent while the job is missing or out of date. */
  jobPricing?: JobPricing;
  /** True when settings changed after the job was created, so the job must be updated. */
  jobStale?: boolean;
  expiresAt?: string;
  /** The printer the customer is at, as the kiosk names it. Shown so they can find it in the shop. */
  printer?: PrinterInfo;
}

export interface PrinterInfo {
  name?: string;
  location?: string;
}

export const defaultPrintJob: PrintJob = {
  sessionId: '',
  // Empty until a kiosk is scanned. Never assume a code: an unknown code is
  // refused by the backend and the customer must see that, not a silent default.
  kioskId: '',
  document: {
    file: null,
    name: '',
    pages: 0,
    size: 0,
  },
  settings: {
    paperType: 'A4_PLAIN',
    colorMode: 'bw',
    pageRange: 'all',
    copies: 1,
    orientation: 'portrait',
    printSides: 'single',
  },
  pricing: {
    basePrice: 0,
    totalPages: 0,
    total: 0,
  },
  offers: null,
  payment: {
    status: 'pending',
  },
  status: 'draft',
  createdAt: 0,
};

// Counts distinct pages in input like "1-3, 5", ignoring anything outside 1..maxPage.
export function countPagesInRange(range: string, maxPage: number): number {
  const pages = new Set<number>();
  for (const part of range.split(',')) {
    const match = part.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/);
    if (!match) continue;
    const start = Number(match[1]);
    const end = Number(match[2] ?? match[1]);
    for (let p = Math.min(start, end); p <= Math.max(start, end); p++) {
      if (p >= 1 && p <= maxPage) pages.add(p);
    }
  }
  return pages.size;
}

/** The offer for one paper type in one colour mode, or undefined if the kiosk does not offer it. */
export function findOffer(offers: KioskOffers | null, paperType: string, colorMode: ColorMode): Offer | undefined {
  return offers?.options.find((o) => o.paperType === paperType && o.colorMode === colorMode);
}

/** One entry per paper type the kiosk offers, in the backend's order. */
export function paperChoices(offers: KioskOffers | null): Offer[] {
  const seen = new Set<string>();
  return (offers?.options ?? []).filter((o) => {
    if (seen.has(o.paperType)) return false;
    seen.add(o.paperType);
    return true;
  });
}

/** Colour modes offered for a paper type. */
export function colorModesFor(offers: KioskOffers | null, paperType: string): ColorMode[] {
  return (offers?.options ?? []).filter((o) => o.paperType === paperType).map((o) => o.colorMode);
}

/**
 * Bring a choice back inside what the kiosk offers. The paper falls back to the
 * first one offered, colour to a mode that paper has, and double-sided and the
 * copy count are limited by that offer. With no offers yet, settings are kept.
 */
export function fitSettings(settings: Settings, offers: KioskOffers | null): Settings {
  const papers = paperChoices(offers);
  if (papers.length === 0) return settings;

  const paperType = papers.some((p) => p.paperType === settings.paperType) ? settings.paperType : papers[0].paperType;
  const modes = colorModesFor(offers, paperType);
  const colorMode = modes.includes(settings.colorMode) ? settings.colorMode : modes[0];
  const offer = findOffer(offers, paperType, colorMode)!;

  return {
    ...settings,
    paperType,
    colorMode,
    printSides: settings.printSides === 'double' && !offer.doubleSided ? 'single' : settings.printSides,
    copies: Math.min(settings.copies, Math.max(1, offer.maxCopies)),
  };
}

/**
 * The bands that price an offer for one side count. Two-sided uses its own bands when the
 * kiosk has them; otherwise the single-sided bands apply, as the backend does.
 */
export function bandsFor(offer: Offer | undefined, printSides: 'single' | 'double'): PriceTier[] {
  if (!offer) return [];
  if (printSides === 'double' && offer.doubleTiers && offer.doubleTiers.length > 0) return offer.doubleTiers;
  if (printSides === 'double' && offer.doublePricePerSheet != null) {
    return [{ minUnits: 1, pricePerUnit: offer.doublePricePerSheet }];
  }
  if (offer.tiers && offer.tiers.length > 0) return offer.tiers;
  return [{ minUnits: 1, pricePerUnit: offer.pricePerPage }];
}

/**
 * The price per unit for a job of `units`: the band the job reaches sets the price of
 * every unit of it (cliff pricing). Mirrors the backend's tierPriceFor.
 */
export function tierPriceFor(tiers: readonly PriceTier[], units: number): number {
  const sorted = [...tiers].sort((a, b) => a.minUnits - b.minUnits);
  let price = sorted[0].pricePerUnit;
  for (const tier of sorted) {
    if (tier.minUnits <= units) price = tier.pricePerUnit;
  }
  return price;
}

/** The bands as one line for a settings row, such as "₹2 / page · ₹1 / page from 10". */
export function bandSummary(tiers: readonly PriceTier[], unit: 'page' | 'sheet', format: (n: number) => string): string {
  const sorted = [...tiers].sort((a, b) => a.minUnits - b.minUnits);
  return sorted
    .map((t, i) => (i === 0 ? `${format(t.pricePerUnit)} / ${unit}` : `${format(t.pricePerUnit)} / ${unit} from ${t.minUnits}`))
    .join(' · ');
}

/**
 * Mirrors the backend's pricingService.calculatePrice for the chosen offer. A double-sided
 * job counts sheets; copies multiply the count, and the band that count reaches prices every
 * unit. Without an offer the page count is still known, but the amounts are 0 and must not
 * be shown.
 */
export function getPricing(settings: Settings, document: Document, offers: KioskOffers | null): Pricing {
  const offer = findOffer(offers, settings.paperType, settings.colorMode);
  let totalPages = document.pages;

  if (settings.pageRange === 'custom' && settings.customRange) {
    const selected = countPagesInRange(settings.customRange, document.pages);
    if (selected > 0) totalPages = selected;
  }

  if (settings.printSides === 'double') {
    totalPages = Math.ceil(totalPages / 2);
  }

  const units = totalPages * settings.copies;
  const bands = bandsFor(offer, settings.printSides);
  const pricePerUnit = offer && bands.length > 0 ? tierPriceFor(bands, units) : 0;
  return {
    basePrice: pricePerUnit,
    totalPages: units,
    total: offer ? Number(Math.max(units * pricePerUnit, offers?.minCharge ?? 0).toFixed(2)) : 0,
  };
}

function shallowChanged<T extends object>(prev: T, patch: Partial<T>): boolean {
  return (Object.keys(patch) as (keyof T)[]).some((key) => prev[key] !== patch[key]);
}

/** Payment fields that belong to one specific job and order. */
function clearOrder(payment: Payment): Payment {
  return { status: 'pending', method: payment.method };
}

/**
 * Apply a settings change. If a print job already exists, its backend price
 * and any payment order no longer match what the customer chose, so both are
 * dropped and the job is marked stale. Review re-syncs it before payment.
 */
export function applySettings(prev: PrintJob, patch: Partial<Settings>): PrintJob {
  if (!shallowChanged(prev.settings, patch)) return prev;
  const settings = fitSettings({ ...prev.settings, ...patch }, prev.offers);
  if (!shallowChanged(prev.settings, settings)) return prev;
  return {
    ...prev,
    settings,
    pricing: getPricing(settings, prev.document, prev.offers),
    jobPricing: undefined,
    jobStale: prev.printJobId ? true : undefined,
    payment: clearOrder(prev.payment),
  };
}

/**
 * Apply a document change. A different document means the old print job (and
 * any order for it) is for the wrong file, so the job is forgotten entirely.
 */
export function applyDocument(prev: PrintJob, patch: Partial<Document>): PrintJob {
  if (!shallowChanged(prev.document, patch)) return prev;
  const document = { ...prev.document, ...patch };
  return {
    ...prev,
    document,
    pricing: getPricing(prev.settings, document, prev.offers),
    printJobId: undefined,
    jobPricing: undefined,
    jobStale: undefined,
    payment: clearOrder(prev.payment),
  };
}

/** What a page needs to know that the backend print job is current. */
export function needsJobSync(job: PrintJob): boolean {
  return !job.printJobId || !!job.jobStale || !job.jobPricing;
}

/** The amount that will actually be charged, or null if the backend has not priced it yet. */
export function chargedAmount(job: PrintJob): number | null {
  if (job.payment.order) return job.payment.order.amount;
  if (job.jobPricing) return job.jobPricing.totalAmount;
  return null;
}

// ==================== PERSISTENCE ====================

export const STORAGE_KEY = 'mprnt-qr:job';

/** Everything except the File object, which cannot be serialised. */
export type StoredPrintJob = Omit<PrintJob, 'document'> & {
  document: Omit<Document, 'file'>;
};

export function toStored(job: PrintJob): StoredPrintJob {
  const { file: _file, ...document } = job.document;
  return { ...job, document };
}

export function fromStored(raw: string | null): PrintJob | null {
  if (!raw) return null;
  try {
    const stored = JSON.parse(raw) as Partial<StoredPrintJob>;
    if (!stored || typeof stored !== 'object' || !stored.backendSessionId) return null;
    // Jobs saved before paper types existed carried paperSize instead.
    const legacy = stored.settings as (Partial<Settings> & { paperSize?: string }) | undefined;
    const paperType =
      legacy?.paperType ?? (legacy?.paperSize === 'letter' ? 'LETTER_PLAIN' : defaultPrintJob.settings.paperType);
    const { paperSize: _legacySize, ...settingsRest } = (legacy ?? {}) as Partial<Settings> & { paperSize?: string };
    return {
      ...defaultPrintJob,
      ...stored,
      document: { ...defaultPrintJob.document, ...stored.document, file: null },
      settings: { ...defaultPrintJob.settings, ...settingsRest, paperType },
      pricing: { ...defaultPrintJob.pricing, ...stored.pricing },
      // Offers are fetched again on load, so a saved copy is never trusted.
      offers: null,
      payment: { ...defaultPrintJob.payment, ...stored.payment },
    } as PrintJob;
  } catch {
    return null;
  }
}

// ==================== SERVER MERGE ====================

/** Shape of GET /sessions/:id `data` that the merge reads. */
export interface ServerSession {
  session: { sessionId: string; status: string; expiresAt: string };
  kiosk: { kioskId: string } | null;
  document: {
    id: string;
    filename: string;
    fileType: string;
    pageCount: number;
    fileSizeBytes: number;
    processed: boolean;
  } | null;
  printJob: {
    jobId: string;
    status: string;
    pricing?: { pricePerPage: number; totalPages: number; totalAmount: number };
  } | null;
  payment: {
    transactionId: string;
    status: string;
    amount: number;
    /** Captured, but the backend did not queue the job (409 AMOUNT_MISMATCH). */
    amountMismatch?: boolean;
  } | null;
}

const CAPTURED = new Set(['captured', 'success', 'completed', 'paid']);
const JOB_DONE = new Set(['completed']);

export function isPaymentCaptured(status: string | undefined): boolean {
  return !!status && CAPTURED.has(status.toLowerCase());
}

/**
 * Rebuild local state from the backend's view of the session after a reload.
 * The backend wins on everything it knows: expiry, kiosk, document, and above
 * all whether the job has been paid for.
 */
export function mergeServerSession(job: PrintJob, server: ServerSession): PrintJob {
  if (server.session.sessionId !== job.backendSessionId) return job;

  const next: PrintJob = { ...job, expiresAt: server.session.expiresAt };
  if (server.kiosk?.kioskId) next.kioskId = server.kiosk.kioskId;

  if (server.document) {
    next.document = {
      ...job.document,
      documentId: server.document.id,
      name: job.document.name || server.document.filename,
      pages: server.document.pageCount || job.document.pages,
      size: job.document.size || server.document.fileSizeBytes,
      fileType: server.document.fileType,
      processed: server.document.processed,
    };
  }

  const serverJob = server.printJob;
  const captured = isPaymentCaptured(server.payment?.status);
  const paid = captured && !server.payment?.amountMismatch;

  if (serverJob && captured && !paid) {
    // Paid the wrong amount: recorded for a refund and never queued. Do not
    // send the customer to a processing screen that would wait forever.
    next.printJobId = serverJob.jobId;
    next.jobStale = undefined;
    if (serverJob.pricing) next.jobPricing = { ...serverJob.pricing };
    next.payment = {
      ...job.payment,
      status: 'failed',
      amountMismatch: true,
      transactionId: server.payment!.transactionId || job.payment.transactionId,
    };
    next.status = 'pending';
  } else if (serverJob && paid) {
    // Money has been taken for this job; nothing local may override that.
    next.printJobId = serverJob.jobId;
    next.jobStale = undefined;
    if (serverJob.pricing) next.jobPricing = { ...serverJob.pricing };
    next.payment = {
      ...job.payment,
      status: 'success',
      transactionId: server.payment!.transactionId || job.payment.transactionId,
    };
    next.status = JOB_DONE.has(serverJob.status) ? 'complete' : job.status === 'complete' ? 'complete' : 'processing';
  } else if (serverJob && serverJob.jobId === job.printJobId && !job.jobStale && serverJob.pricing) {
    next.jobPricing = { ...serverJob.pricing };
  } else if (serverJob && !job.printJobId) {
    // The job exists on the backend (one per session) but local state lost it.
    next.printJobId = serverJob.jobId;
    next.jobStale = true;
  }

  return next;
}

// ==================== TIMER ====================

/** Milliseconds until `expiresAt`, never negative; null when unknown or invalid. */
export function msUntil(expiresAt: string | undefined, now: number): number | null {
  if (!expiresAt) return null;
  const at = Date.parse(expiresAt);
  if (Number.isNaN(at)) return null;
  return Math.max(0, at - now);
}

/**
 * The printer's name, as the customer sees it everywhere on screen. The shop
 * labels the printer with it. Falls back to its ID for an older backend.
 */
export function printerLabel(job: Pick<PrintJob, 'kioskId' | 'printer'>): string {
  return job.printer?.name || `Printer ${job.kioskId}`;
}

/**
 * Whether the home screen may keep the saved session for this kiosk. Only a
 * session for the same kiosk that is still running qualifies. An expired one
 * is replaced, so a dead timer never reaches the upload screen.
 */
export function canReuseSession(job: PrintJob, kioskId: string | null, now: number): boolean {
  if (!job.backendSessionId || !kioskId || job.kioskId !== kioskId) return false;
  const left = msUntil(job.expiresAt, now);
  return left !== null && left > 0;
}

/**
 * Whether running out of time sends the customer to the timeout screen. Only
 * the payment page holds it: a payment state saved from an earlier job must not
 * keep an expired session on screen.
 */
export function mayRedirectOnExpiry(holdRedirect: boolean): boolean {
  return !holdRedirect;
}
