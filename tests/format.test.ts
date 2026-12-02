import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatBytes, formatINR, pluralize } from '../lib/format.ts';

test('whole rupees have no decimals, paise always two', () => {
  assert.equal(formatINR(6), '₹6');
  assert.equal(formatINR(12.5), '₹12.50');
  assert.equal(formatINR(0.5), '₹0.50');
  assert.equal(formatINR(1500), '₹1,500');
  assert.equal(formatINR(123456.75), '₹1,23,456.75');
});

test('float noise does not leak into the price', () => {
  assert.equal(formatINR(0.1 + 0.2), '₹0.30');
  assert.equal(formatINR(35.5 * 100 / 100), '₹35.50');
});

test('bad numbers do not render NaN', () => {
  assert.equal(formatINR(NaN), '—');
});

test('pluralize', () => {
  assert.equal(pluralize(1, 'page'), '1 page');
  assert.equal(pluralize(0, 'page'), '0 pages');
  assert.equal(pluralize(2, 'copy', 'copies'), '2 copies');
});

test('file sizes', () => {
  assert.equal(formatBytes(1133), '1 KB');
  assert.equal(formatBytes(90 * 1024), '90 KB');
  assert.equal(formatBytes(2.5 * 1024 * 1024), '2.5 MB');
  assert.equal(formatBytes(0), '0 KB');
});

import { shortFileName } from '../lib/format.ts';

test('long file names keep their start and extension', () => {
  const long = 'Final_Year_Engineering_Project_Report_Submission_Draft_v12_FINAL_p240.pdf';
  const out = shortFileName(long);
  assert.ok(out.length <= 34, out);
  assert.ok(out.startsWith('Final_Year'));
  assert.ok(out.endsWith('.pdf'));
  assert.ok(out.includes('…'));
});

test('short names and odd names are untouched or safe', () => {
  assert.equal(shortFileName('a.png'), 'a.png');
  assert.equal(shortFileName('résumé 📄.pdf'), 'résumé 📄.pdf');
  assert.ok(shortFileName('x'.repeat(100)).length <= 34);
});
