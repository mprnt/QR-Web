/**
 * Display formatting shared by every screen, so numbers read the same
 * everywhere. Pure and dependency-free, so it can be unit tested with `node --test`.
 */

/** ₹1,234 for whole rupees, ₹1,234.50 when there are paise. Never ₹12.5 or ₹1500. */
export function formatINR(amount: number): string {
  if (!Number.isFinite(amount)) return '—';
  const whole = Math.round(amount * 100) % 100 === 0;
  return `₹${amount.toLocaleString('en-IN', {
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

/** "1 page", "3 pages". */
export function pluralize(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

/** 0.4 KB-scale files read as KB, never "0.00 MB". */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * Shortens a long file name from the middle so the start and the extension
 * both stay visible: "Final_Year_Engin…revised_p240.png".
 */
export function shortFileName(name: string, max = 34): string {
  if (name.length <= max) return name;
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 && name.length - dot <= 6 ? name.slice(dot) : '';
  const stem = ext ? name.slice(0, dot) : name;
  const keepEnd = 8;
  const keepStart = Math.max(6, max - ext.length - keepEnd - 1);
  return `${stem.slice(0, keepStart)}…${stem.slice(-keepEnd)}${ext}`;
}
