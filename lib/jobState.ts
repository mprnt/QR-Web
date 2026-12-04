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

export interface Settings {
  colorMode: ColorMode;
  pageRange: 'all' | 'custom';
  customRange?: string;
  copies: number;
  orientation: 'portrait' | 'landscape';
  /** Catalogue code such as A4_GLOSSY, chosen from the kiosk's options. Empty until chosen. */
  paperType: string;
  printSides: 'single' | 'double';
}

/** Phone-side estimate. Only ever shown labelled as an estimate. */
export interface Pricing {
  basePrice: number;
  totalPages: number;
  total: number;
}

/**
 * One combination the kiosk can actually print, with its price, from
 * GET /public/options. The backend is the only source: nothing here is assumed.
 */
export interface KioskOption {
  paperType: string;
  label: string;
  paperSize: string;
  finish: string;
  colorMode: ColorMode;
  pricePerPage: number;
  doubleSided: boolean;
  maxCopies: number;
}

/** What GET /public/options returns for a kiosk. An empty list means nothing can be printed there. */
export interface KioskOptions {
  kioskId: string;
  currency: string;
  minCharge: number;
  options: KioskOption[];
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
  method?: 'upi' | 'card' | 'wallet';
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
  /** The kiosk's print options as last fetched. Null until they arrive: the app never assumes a price. */
  printOptions: KioskOptions | null;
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
    colorMode: 'bw',
    pageRange: 'all',
    copies: 1,
    orientation: 'portrait',
    paperType: '',
    printSides: 'single',
  },
  pricing: {
    basePrice: 0,
    totalPages: 0,
    total: 0,
  },
  printOptions: null,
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

/**
 * The kiosk option the settings name, or undefined when the kiosk does not offer
 * that paper in that colour mode (or the options have not arrived).
 */
export function findOption(
  printOptions: KioskOptions | null,
  paperType: string,
  colorMode: ColorMode
): KioskOption | undefined {
  return printOptions?.options.find((o) => o.paperType === paperType && o.colorMode === colorMode);
}

/**
 * Mirrors the backend's pricingService.calculatePrice, using the kiosk option's
 * price. Without a matching option there is no price, only the page count, and
 * the amounts are 0 and must not be shown.
 */
export function getPricing(settings: Settings, document: Document, printOptions: KioskOptions | null): Pricing {
  const option = findOption(printOptions, settings.paperType, settings.colorMode);
  const pricePerPage = option?.pricePerPage ?? 0;
  let totalPages = document.pages;

  if (settings.pageRange === 'custom' && settings.customRange) {
    const selected = countPagesInRange(settings.customRange, document.pages);
    if (selected > 0) totalPages = selected;
  }

  if (settings.printSides === 'double') {
    totalPages = Math.ceil(totalPages / 2);
  }

  const chargedPages = totalPages * settings.copies;
  return {
    basePrice: pricePerPage,
    totalPages: chargedPages,
    total: option ? Number(Math.max(chargedPages * pricePerPage, printOptions?.minCharge ?? 0).toFixed(2)) : 0,
  };
}

/**
 * The option to use for a paper and colour mode. If the kiosk no longer offers
 * that exact combination, keep the paper when it can still be printed in some
 * colour mode, otherwise fall back to the first option the kiosk lists.
 */
export function pickOption(options: KioskOption[], paperType: string, colorMode: ColorMode): KioskOption | undefined {
  return (
    options.find((o) => o.paperType === paperType && o.colorMode === colorMode) ??
    options.find((o) => o.paperType === paperType) ??
    options[0]
  );
}

/**
 * The settings changes needed to keep a choice within what the kiosk offers:
 * the paper and colour mode must be an available option, copies cannot exceed
 * its maxCopies, and double-sided is dropped when it is not offered. Returns
 * only the fields that change; an empty object means the settings are already valid.
 */
export function constrainSettings(
  settings: Pick<Settings, 'paperType' | 'colorMode' | 'copies' | 'printSides'>,
  options: KioskOption[]
): Partial<Settings> {
  if (options.length === 0) return {};
  const option = pickOption(options, settings.paperType, settings.colorMode);
  if (!option) return {};

  const patch: Partial<Settings> = {};
  if (option.paperType !== settings.paperType) patch.paperType = option.paperType;
  if (option.colorMode !== settings.colorMode) patch.colorMode = option.colorMode;
  if (settings.copies > option.maxCopies) patch.copies = option.maxCopies;
  if (settings.printSides === 'double' && !option.doubleSided) patch.printSides = 'single';
  return patch;
}

/** One paper the kiosk can print, with the colour modes it offers and its lowest price. */
export interface PaperChoice {
  paperType: string;
  label: string;
  paperSize: string;
  finish: string;
  colorModes: ColorMode[];
  minPricePerPage: number;
}

/** Group the kiosk's options by paper, keeping the order the backend lists them in. */
export function paperChoices(options: KioskOption[]): PaperChoice[] {
  const byPaper = new Map<string, PaperChoice>();
  for (const o of options) {
    const existing = byPaper.get(o.paperType);
    if (existing) {
      existing.colorModes.push(o.colorMode);
      existing.minPricePerPage = Math.min(existing.minPricePerPage, o.pricePerPage);
      continue;
    }
    byPaper.set(o.paperType, {
      paperType: o.paperType,
      label: o.label,
      paperSize: o.paperSize,
      finish: o.finish,
      colorModes: [o.colorMode],
      minPricePerPage: o.pricePerPage,
    });
  }
  return Array.from(byPaper.values());
}

/** Checks the shape of GET /public/options `data`. Throws rather than guess at a broken response. */
export function parseKioskOptions(data: unknown): KioskOptions {
  const raw = data as Partial<KioskOptions> | null;
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.options) || typeof raw.minCharge !== 'number') {
    throw new Error('Print options response was not in the expected shape');
  }
  return {
    kioskId: String(raw.kioskId ?? ''),
    currency: raw.currency ?? 'INR',
    minCharge: raw.minCharge,
    options: raw.options.map((o) => ({
      paperType: String(o.paperType),
      label: String(o.label),
      paperSize: String(o.paperSize),
      finish: String(o.finish ?? ''),
      colorMode: o.colorMode === 'color' ? 'color' : 'bw',
      pricePerPage: Number(o.pricePerPage),
      doubleSided: o.doubleSided === true,
      maxCopies: Math.max(1, Math.floor(Number(o.maxCopies)) || 1),
    })),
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
  const settings = { ...prev.settings, ...patch };
  return {
    ...prev,
    settings,
    pricing: getPricing(settings, prev.document, prev.printOptions),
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
    pricing: getPricing(prev.settings, document, prev.printOptions),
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
    return {
      ...defaultPrintJob,
      ...stored,
      document: { ...defaultPrintJob.document, ...stored.document, file: null },
      settings: { ...defaultPrintJob.settings, ...stored.settings },
      pricing: { ...defaultPrintJob.pricing, ...stored.pricing },
      printOptions: stored.printOptions ?? null,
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
