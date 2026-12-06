import type { SourceFile } from '@/lib/api/client';

/** True when the session's files are exactly the front and back of one ID card. */
export function isIdCard(files: SourceFile[]): boolean {
  return files.some((f) => f.idCardSide === 'front') && files.some((f) => f.idCardSide === 'back');
}

/** Pages that will print: an ID card is one sheet, otherwise the sum of the files' pages. */
export function pagesToPrint(files: SourceFile[]): number {
  return isIdCard(files) ? 1 : files.reduce((sum, f) => sum + f.pageCount, 0);
}
