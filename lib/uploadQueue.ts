/**
 * Helpers for sending several files over a connection that may be slow or drop.
 * The pure parts have no DOM use, so they can be unit tested with `node --test`.
 */

/** A4 at 300 dpi is 2480 px across. Anything larger cannot print any sharper. */
export const PRINT_LONG_SIDE_PX = 2480;

/** Attempts per file, including the first. */
export const MAX_ATTEMPTS = 3;

/** Files sent at the same time. Two is enough to hide one slow request on a weak link. */
export const PARALLEL_UPLOADS = 2;

/** Waiting before each retry: 1 s, then 3 s. */
export function retryDelayMs(attempt: number): number {
  return attempt <= 1 ? 1000 : 3000;
}

/** A network drop or a server error may succeed on retry. A rejected file never will. */
export function isRetryable(error: unknown): boolean {
  // APIError carries the HTTP status; 0 means the request never got a reply.
  const status = (error as { statusCode?: unknown } | null)?.statusCode;
  if (typeof status === 'number') return status === 0 || status >= 500;
  return true;
}

/**
 * Seconds left, from the average speed so far. Null until there is enough data to say,
 * so the screen does not show a wild guess in the first moment.
 */
export function secondsLeft(sentBytes: number, totalBytes: number, elapsedMs: number): number | null {
  if (elapsedMs < 1500 || sentBytes <= 0) return null;
  const bytesPerSecond = sentBytes / (elapsedMs / 1000);
  const remaining = totalBytes - sentBytes;
  return remaining <= 0 ? 0 : Math.ceil(remaining / bytesPerSecond);
}

/** Bytes per second, or null before there is enough data. */
export function bytesPerSecond(sentBytes: number, elapsedMs: number): number | null {
  if (elapsedMs < 1000 || sentBytes <= 0) return null;
  return sentBytes / (elapsedMs / 1000);
}

/** Runs `worker` over every item, with at most `limit` running at once. Results keep item order. */
export async function runPool<T, R>(items: T[], limit: number, worker: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const lanes = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await worker(items[index], index);
    }
  });
  await Promise.all(lanes);
  return results;
}

/** Runs `attempt` until it succeeds, the error is not retryable, or attempts run out. */
export async function withRetries<T>(
  attempt: (n: number) => Promise<T>,
  onRetry: (nextAttempt: number, error: unknown) => void,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
): Promise<T> {
  let n = 1;
  for (;;) {
    try {
      return await attempt(n);
    } catch (error) {
      if (n >= MAX_ATTEMPTS || !isRetryable(error)) throw error;
      onRetry(n + 1, error);
      await sleep(retryDelayMs(n));
      n += 1;
    }
  }
}

/**
 * A photo larger than A4 at 300 dpi is made smaller before it is sent. The print
 * cannot show more detail than that, so the picture looks the same and is much
 * quicker to send. Anything else is sent as it is.
 */
export async function shrinkForPrint(file: File): Promise<File> {
  if (file.type !== 'image/jpeg' && file.type !== 'image/png') return file;
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return file;

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    return file;
  }
  const longSide = Math.max(bitmap.width, bitmap.height);
  if (longSide <= PRINT_LONG_SIDE_PX) {
    bitmap.close();
    return file;
  }

  const scale = PRINT_LONG_SIDE_PX / longSide;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const context = canvas.getContext('2d');
  if (!context) {
    bitmap.close();
    return file;
  }
  // White under everything, so a transparent PNG prints on white paper.
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();

  const blob = await new Promise<Blob | null>((resolve) =>
    file.type === 'image/jpeg' ? canvas.toBlob(resolve, 'image/jpeg', 0.92) : canvas.toBlob(resolve, 'image/png')
  );
  if (!blob || blob.size >= file.size) return file;
  return new File([blob], file.name, { type: file.type, lastModified: file.lastModified });
}
