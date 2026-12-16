/**
 * MPRNT Backend API Client
 * Matches the actual backend implementation at http://localhost:3000/api/v1
 */

import { APIError, handleResponse } from './http';
import { STORAGE_KEY, type KioskOffers, type ServerSession } from '../jobState';
import { resolveSessionToken } from './sessionToken';

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3000/api/v1';

export const SESSION_TOKEN_HEADER = 'X-Session-Token';

// The per-session secret the backend returns once from POST /sessions. Every
// session, document, job, payment and queue call must carry it.
// `undefined` means "not set yet": then the token is read from the saved job,
// so a request made before the page has restored its state still carries it.
// An explicit `null` (after a reset) means no token, even if storage has one.
let sessionToken: string | null | undefined = undefined;

export function setSessionToken(token: string | null | undefined): void {
  sessionToken = token || null;
}

function savedJobJson(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function authHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...extra };
  const token = resolveSessionToken(sessionToken, savedJobJson());
  if (token) headers[SESSION_TOKEN_HEADER] = token;
  return headers;
}

const JSON_HEADERS = { 'Content-Type': 'application/json' };

// ==================== SESSION ENDPOINTS ====================

export interface CreateSessionRequest {
  kioskId: string;
}

export interface SessionResponse {
  status: string;
  data: {
    sessionId: string;
    /** Per-session secret, returned only here. Send it as X-Session-Token. */
    sessionToken?: string;
    expiresAt: string;
    createdAt: string;
    status: string;
    kioskInfo: {
      kioskId: string;
      /** The printer's name as the shop labels it. Older backends may not send it. */
      name?: string;
      location: string;
      capabilities: any;
      status: string;
    };
  };
}

export interface GetSessionResponse {
  status: string;
  data: ServerSession;
}

export async function createSession(kioskId: string): Promise<SessionResponse> {
  const response = await fetch(`${API_BASE_URL}/sessions`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ kioskId }),
  });
  return handleResponse<SessionResponse>(response);
}

export async function getSession(sessionId: string): Promise<GetSessionResponse['data']> {
  const response = await fetch(`${API_BASE_URL}/sessions/${sessionId}`, {
    headers: authHeaders(),
  });
  const result = await handleResponse<GetSessionResponse>(response);
  return result.data;
}

// ==================== PRINT OPTIONS ====================

/**
 * What this kiosk can print right now, with prices (GET /public/options). Only
 * combinations a printer there has loaded and can make are listed. An inactive
 * or unknown kiosk gets an empty list, which the app shows as unavailable.
 */
export async function getKioskOffers(kioskId: string): Promise<KioskOffers> {
  const response = await fetch(`${API_BASE_URL}/public/options?kioskId=${encodeURIComponent(kioskId)}`);
  const result = await handleResponse<{ status: string; data: KioskOffers }>(response);
  return { minCharge: result.data.minCharge, options: result.data.options ?? [], cash: result.data.cash };
}

// ==================== DOCUMENT ENDPOINTS ====================

export interface UploadDocumentResponse {
  status: string;
  message: string;
  data: {
    documentId: string;
    filename: string;
    fileType: string;
    fileSizeBytes: number;
    pageCount: number;
    processed: boolean;
    uploadedAt: string;
  };
}

export async function uploadDocument(
  sessionId: string,
  file: File,
  onProgress?: (progress: number) => void
): Promise<UploadDocumentResponse['data']> {
  return new Promise((resolve, reject) => {
    const formData = new FormData();
    formData.append('document', file);

    const xhr = new XMLHttpRequest();

    if (onProgress) {
      xhr.upload.addEventListener('progress', (e) => {
        if (e.lengthComputable) {
          onProgress((e.loaded / e.total) * 100);
        }
      });
    }

    xhr.addEventListener('load', () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const response: UploadDocumentResponse = JSON.parse(xhr.responseText);
          resolve(response.data);
        } catch (err) {
          reject(new APIError('Invalid response format', xhr.status));
        }
      } else {
        try {
          const error = JSON.parse(xhr.responseText);
          reject(new APIError(error.message || 'Upload failed', xhr.status, error.code));
        } catch (err) {
          reject(new APIError('Upload failed', xhr.status));
        }
      }
    });

    xhr.addEventListener('error', () => {
      reject(new APIError('Network error during upload', 0));
    });

    xhr.open('POST', `${API_BASE_URL}/sessions/${sessionId}/documents`);
    for (const [name, value] of Object.entries(authHeaders())) {
      xhr.setRequestHeader(name, value);
    }
    xhr.send(formData);
  });
}

// ==================== PRINT JOB ENDPOINTS ====================

export interface PrintSettings {
  paperType: string;
  colorMode: 'bw' | 'color';
  copies: number;
  pageRange: 'all' | 'custom';
  customRange?: string;
  printSides: 'single' | 'double';
  /** Kept alongside paperType for older readers of the job. Derived from the chosen offer. */
  paperSize: 'a4' | 'a3' | 'letter';
  orientation: 'portrait' | 'landscape';
}

export interface CreatePrintJobResponse {
  status: string;
  message: string;
  data: {
    jobId: string;
    sessionId: string;
    documentId: string;
    kioskId: string;
    settings: {
      colorMode: string;
      copies: number;
      pageRange: string;
      customRange: string | null;
      printSides: string;
      paperSize: string;
      orientation: string;
    };
    pricing: {
      pricePerPage: number;
      logicalPages: number;
      physicalPages: number;
      totalPages: number;
      totalAmount: number;
      breakdown: {
        logicalPages: number;
        physicalSheets: number;
        copiesMultiplier: number;
        pricePerPage: number;
      };
    };
    status: string;
    createdAt: string;
  };
}

export async function createPrintJob(
  sessionId: string,
  settings: PrintSettings
): Promise<CreatePrintJobResponse['data']> {
  const response = await fetch(`${API_BASE_URL}/sessions/${sessionId}/print-jobs`, {
    method: 'POST',
    headers: authHeaders(JSON_HEADERS),
    body: JSON.stringify(settings),
  });
  const result = await handleResponse<CreatePrintJobResponse>(response);
  return result.data;
}

export async function updatePrintJobSettings(
  jobId: string,
  settings: PrintSettings
): Promise<CreatePrintJobResponse['data']> {
  const response = await fetch(`${API_BASE_URL}/print-jobs/${jobId}/settings`, {
    method: 'PATCH',
    headers: authHeaders(JSON_HEADERS),
    body: JSON.stringify(settings),
  });
  const result = await handleResponse<CreatePrintJobResponse>(response);
  return result.data;
}

// ==================== PAYMENT ENDPOINTS ====================

export interface CreatePaymentOrderResponse {
  status: string;
  message: string;
  data: {
    keyId: string;
    orderId: string;
    amount: number;
    currency: string;
    jobId: string;
    status: string;
    createdAt: string;
  };
}

export async function createPaymentOrder(
  jobId: string
): Promise<CreatePaymentOrderResponse['data']> {
  const response = await fetch(`${API_BASE_URL}/print-jobs/${jobId}/payment/order`, {
    method: 'POST',
    headers: authHeaders(JSON_HEADERS),
  });
  const result = await handleResponse<CreatePaymentOrderResponse>(response);
  return result.data;
}

export interface SimulatePaymentSuccessResponse {
  status: string;
  message: string;
  data: {
    orderId: string;
    paymentId: string;
    signature: string;
    note: string;
  };
}

export async function simulatePaymentSuccess(
  orderId: string
): Promise<SimulatePaymentSuccessResponse['data']> {
  const response = await fetch(`${API_BASE_URL}/payment/mock/simulate-success`, {
    method: 'POST',
    headers: authHeaders(JSON_HEADERS),
    body: JSON.stringify({ orderId }),
  });
  const result = await handleResponse<SimulatePaymentSuccessResponse>(response);
  return result.data;
}

export interface VerifyPaymentRequest {
  orderId: string;
  paymentId: string;
  signature: string;
}

export interface VerifyPaymentResponse {
  status: string;
  message: string;
  data: {
    verified: boolean;
    paymentId: string;
    orderId: string;
    amount: number;
    currency: string;
    method: string;
    status: string;
    capturedAt: string;
  };
}

export async function verifyPayment(
  request: VerifyPaymentRequest
): Promise<VerifyPaymentResponse['data']> {
  const response = await fetch(`${API_BASE_URL}/payment/verify`, {
    method: 'POST',
    headers: authHeaders(JSON_HEADERS),
    body: JSON.stringify(request),
  });
  const result = await handleResponse<VerifyPaymentResponse>(response);
  return result.data;
}

export interface PaymentOrderStatusResponse {
  status: string;
  data: {
    orderId: string;
    amount: number;
    currency: string;
    status: string;
    createdAt: string;
    isPaid: boolean;
    /** isPaid, but the amount did not match the job, so it was not queued. */
    amountMismatch?: boolean;
  };
}

/** Whether an order was captured, e.g. by the webhook while the phone was away. */
export async function getPaymentOrderStatus(
  orderId: string
): Promise<PaymentOrderStatusResponse['data']> {
  const response = await fetch(`${API_BASE_URL}/payment/order/${orderId}/status`, {
    headers: authHeaders(),
  });
  const result = await handleResponse<PaymentOrderStatusResponse>(response);
  return result.data;
}

// ==================== QUEUE ENDPOINTS ====================

export interface GetJobStatusResponse {
  status: string;
  data: {
    jobId: string;
    status: 'queued' | 'assigned' | 'printing' | 'completed' | 'failed' | 'cancelled';
    printedPages?: number;
    errorMessage?: string;
    startedAt?: string;
    completedAt?: string;
    failedAt?: string;
  };
}

export async function getJobStatus(jobId: string): Promise<GetJobStatusResponse['data']> {
  const response = await fetch(`${API_BASE_URL}/queue/jobs/${jobId}`, {
    headers: authHeaders(),
  });
  const result = await handleResponse<GetJobStatusResponse>(response);
  return result.data;
}

// ==================== KIOSK ENDPOINTS ====================

export interface Kiosk {
  kioskId: string;
  name: string;
  location: string;
  status: 'active' | 'inactive' | 'maintenance' | 'offline';
  capabilities: {
    supportsColor?: boolean;
    supportsDoubleSided?: boolean;
    paperSizes?: string[];
  };
}

export interface ListKiosksResponse {
  status: string;
  data: {
    count: number;
    kiosks: Kiosk[];
  };
}

export async function listKiosks(): Promise<Kiosk[]> {
  const response = await fetch(`${API_BASE_URL}/setup/kiosks`);
  const result = await handleResponse<ListKiosksResponse>(response);
  return result.data.kiosks;
}

// ==================== MULTI-FILE PRINT ====================
// Several files per session, merged into one PDF before printing. See
// mprnt-backend docs/MULTI_FILE_PRINT_SPEC.md.

export interface SourceFile {
  id: string;
  position: number;
  filename: string;
  fileType: string;
  sizeBytes: number;
  pageCount: number;
  /** 'front' or 'back' when this photo is one side of an ID card; otherwise null. */
  idCardSide: 'front' | 'back' | null;
}

export type SourceLayout =
  | { layout: 'standard' }
  | { layout: 'id_card'; frontId: string; backId: string };

/**
 * Sets how the files print. 'id_card' prints the front and back photos on one page,
 * front on the left and back on the right. 'standard' prints each file in order.
 */
export async function setSourceLayout(sessionId: string, layout: SourceLayout): Promise<SourceFile[]> {
  const response = await fetch(`${API_BASE_URL}/sessions/${sessionId}/sources/layout`, {
    method: 'PUT',
    headers: authHeaders(JSON_HEADERS),
    body: JSON.stringify(layout),
  });
  const result = await handleResponse<{ data: { files: SourceFile[] } }>(response);
  return result.data.files;
}

export interface SourceUploadResult {
  filename: string;
  ok: boolean;
  file?: SourceFile;
  error?: { code: string; message: string };
}

export interface SourceUploadResponse {
  results: SourceUploadResult[];
  files: SourceFile[];
}

export interface SourcePreviewPage {
  pageNumber: number;
  filename: string;
  pageInFile: number;
  /** PNG as a data URL. */
  thumbnail: string;
}

/** Adds files to the session. Each file's result is reported, so a bad file can be named. */
/**
 * Sends the files in one request. `onProgress` gets a fraction from 0 to 1 as the
 * bytes leave this device. fetch cannot report upload progress, so XMLHttpRequest is used.
 */
export function uploadSources(
  sessionId: string,
  files: File[],
  onProgress?: (fraction: number) => void
): Promise<SourceUploadResponse> {
  const formData = new FormData();
  for (const file of files) formData.append('documents', file);

  return new Promise<SourceUploadResponse>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${API_BASE_URL}/sessions/${sessionId}/sources`);
    for (const [name, value] of Object.entries(authHeaders())) xhr.setRequestHeader(name, value);

    xhr.upload.onprogress = (event) => {
      if (onProgress && event.lengthComputable && event.total > 0) {
        onProgress(Math.min(1, event.loaded / event.total));
      }
    };
    xhr.onerror = () => reject(new APIError('Could not reach the print service. Check your connection and try again.', 0));
    xhr.ontimeout = () => reject(new APIError('The upload took too long. Please try again.', 0));
    xhr.onload = () => {
      // Same parsing and error messages as every other request.
      const response = new Response(xhr.responseText, { status: xhr.status });
      handleResponse<{ data: SourceUploadResponse }>(response)
        .then((result) => resolve(result.data), reject);
    };
    xhr.send(formData);
  });
}

export async function listSources(sessionId: string): Promise<SourceFile[]> {
  const response = await fetch(`${API_BASE_URL}/sessions/${sessionId}/sources`, {
    headers: authHeaders(),
  });
  const result = await handleResponse<{ data: { files: SourceFile[] } }>(response);
  return result.data.files;
}

/** Sets the print order. Pass every file id, in the order they should print. */
export async function reorderSources(sessionId: string, sourceIds: string[]): Promise<SourceFile[]> {
  const response = await fetch(`${API_BASE_URL}/sessions/${sessionId}/sources/order`, {
    method: 'PUT',
    headers: authHeaders(JSON_HEADERS),
    body: JSON.stringify({ sourceIds }),
  });
  const result = await handleResponse<{ data: { files: SourceFile[] } }>(response);
  return result.data.files;
}

export async function removeSource(sessionId: string, sourceId: string): Promise<SourceFile[]> {
  const response = await fetch(`${API_BASE_URL}/sessions/${sessionId}/sources/${sourceId}`, {
    method: 'DELETE',
    headers: authHeaders(),
  });
  const result = await handleResponse<{ data: { files: SourceFile[] } }>(response);
  return result.data.files;
}

/** The merged PDF as one thumbnail per page, labelled with its file. */
/**
 * The merged pages. With `thumbnails` false only the page list comes back (no images),
 * which is fast, so the screen can show its layout before the pictures are ready.
 */
export async function getSourcePreview(
  sessionId: string,
  options: { thumbnails?: boolean } = {}
): Promise<{ pageCount: number; pages: SourcePreviewPage[] }> {
  const query = options.thumbnails === false ? '?thumbnails=0' : '';
  const response = await fetch(`${API_BASE_URL}/sessions/${sessionId}/sources/preview${query}`, {
    headers: authHeaders(),
  });
  const result = await handleResponse<{ data: { pageCount: number; pages: SourcePreviewPage[] } }>(response);
  return result.data;
}

export interface SourceThumbnail {
  sourceId: string;
  filename: string;
  /** PNG as a data URL: the first page of the file. */
  thumbnail: string;
}

/** The first page of each file, whatever the layout, so each photo can be shown. */
export async function getSourceThumbnails(sessionId: string): Promise<SourceThumbnail[]> {
  const response = await fetch(`${API_BASE_URL}/sessions/${sessionId}/sources/thumbnails`, {
    headers: authHeaders(),
  });
  const result = await handleResponse<{ data: { files: SourceThumbnail[] } }>(response);
  return result.data.files;
}

export { APIError };

// ==================== CASH AT THE COUNTER ====================

export interface CreateCashOrderResponse {
  status: string;
  data: {
    orderId: string;
    orderCode: string;
    amount: number;
    status: string;
    expiresAt: string;
    pages: number;
    copies: number;
    kioskId: string;
    kioskName: string | null;
  };
}

/** Ask to pay cash at the counter. The shop staff confirm it with the order code. */
export async function createCashOrder(
  jobId: string
): Promise<CreateCashOrderResponse['data']> {
  const response = await fetch(`${API_BASE_URL}/print-jobs/${jobId}/payment/cash`, {
    method: 'POST',
    headers: authHeaders(),
  });
  const result = await handleResponse<CreateCashOrderResponse>(response);
  return result.data;
}

/** Leave the cash wait (the customer pays online instead). Harmless if already closed. */
export async function cancelCashOrder(orderId: string): Promise<{ status: string }> {
  const response = await fetch(`${API_BASE_URL}/payment/order/${orderId}/cancel`, {
    method: 'POST',
    headers: authHeaders(),
  });
  const result = await handleResponse<{ status: string; data: { status: string } }>(response);
  return { status: result.data.status };
}
