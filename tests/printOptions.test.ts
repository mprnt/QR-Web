import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  constrainSettings,
  defaultPrintJob,
  findOption,
  getPricing,
  paperChoices,
  parseKioskOptions,
  pickOption,
  type KioskOption,
  type KioskOptions,
} from '../lib/jobState.ts';

// What GET /public/options can return for one kiosk: A4 glossy is colour only
// up to 4 copies and single-sided; A4 plain runs in both modes, duplex, 10 copies.
const glossyColor: KioskOption = {
  paperType: 'A4_GLOSSY', label: 'A4 Glossy', paperSize: 'a4', finish: 'glossy',
  colorMode: 'color', pricePerPage: 12, doubleSided: false, maxCopies: 4,
};
const plainBw: KioskOption = {
  paperType: 'A4_PLAIN', label: 'A4 Plain', paperSize: 'a4', finish: 'plain',
  colorMode: 'bw', pricePerPage: 2, doubleSided: true, maxCopies: 10,
};
const plainColor: KioskOption = { ...plainBw, colorMode: 'color', pricePerPage: 5 };

const kiosk: KioskOptions = {
  kioskId: 'KIOSK007',
  currency: 'INR',
  minCharge: 10,
  options: [plainBw, plainColor, glossyColor],
};

const settings = { ...defaultPrintJob.settings };

test('paperChoices groups by paper in the backend order, with its colour modes and lowest price', () => {
  const papers = paperChoices(kiosk.options);
  assert.deepEqual(
    papers.map((p) => [p.paperType, p.colorModes, p.minPricePerPage]),
    [
      ['A4_PLAIN', ['bw', 'color'], 2],
      ['A4_GLOSSY', ['color'], 12],
    ]
  );
  assert.equal(papers[1].label, 'A4 Glossy');
  assert.equal(papers[1].finish, 'glossy');
});

test('findOption finds only a combination the kiosk lists', () => {
  assert.equal(findOption(kiosk, 'A4_GLOSSY', 'color'), glossyColor);
  assert.equal(findOption(kiosk, 'A4_GLOSSY', 'bw'), undefined, 'B&W glossy is not offered');
  assert.equal(findOption(kiosk, 'A3_PLAIN', 'bw'), undefined, 'unlisted paper is not offered');
  assert.equal(findOption(null, 'A4_PLAIN', 'bw'), undefined, 'no options loaded yet');
});

test('pickOption keeps the paper when the colour mode is gone, else takes the first listed option', () => {
  assert.equal(pickOption(kiosk.options, 'A4_GLOSSY', 'bw'), glossyColor);
  assert.equal(pickOption(kiosk.options, 'GONE', 'bw'), plainBw);
});

test('constrainSettings returns nothing when the choice is already allowed', () => {
  const ok = { ...settings, paperType: 'A4_PLAIN', colorMode: 'color' as const, copies: 10, printSides: 'double' as const };
  assert.deepEqual(constrainSettings(ok, kiosk.options), {});
});

test('copies are capped at the chosen option maxCopies', () => {
  const many = { ...settings, paperType: 'A4_GLOSSY', colorMode: 'color' as const, copies: 9, printSides: 'single' as const };
  assert.deepEqual(constrainSettings(many, kiosk.options), { copies: 4 });
});

test('double-sided is dropped when the chosen option cannot print it', () => {
  const duplex = { ...settings, paperType: 'A4_GLOSSY', colorMode: 'color' as const, copies: 1, printSides: 'double' as const };
  assert.deepEqual(constrainSettings(duplex, kiosk.options), { printSides: 'single' });
});

test('a paper the kiosk no longer lists moves to an available one', () => {
  const gone = { ...settings, paperType: 'LETTER_PLAIN', colorMode: 'bw' as const, copies: 1, printSides: 'single' as const };
  assert.deepEqual(constrainSettings(gone, kiosk.options), { paperType: 'A4_PLAIN' });
});

test('with no options at all nothing is changed, so nothing can be chosen or priced', () => {
  const chosen = { ...settings, paperType: 'A4_PLAIN', copies: 3, printSides: 'double' as const };
  assert.deepEqual(constrainSettings(chosen, []), {});
  assert.deepEqual(getPricing(chosen, { ...defaultPrintJob.document, pages: 2 }, { ...kiosk, options: [] }), {
    basePrice: 0,
    totalPages: 3,
    total: 0,
  });
});

test('the minimum charge applies to the chosen option price', () => {
  const pricing = getPricing(
    { ...settings, paperType: 'A4_PLAIN', colorMode: 'bw', copies: 1 },
    { ...defaultPrintJob.document, pages: 2 },
    kiosk
  );
  assert.equal(pricing.total, 10, '2 pages at ₹2 is below the ₹10 minimum');
});

test('parseKioskOptions accepts the backend shape, including an empty list', () => {
  const parsed = parseKioskOptions({ kioskId: 'KIOSK007', currency: 'INR', minCharge: 10, options: [plainBw] });
  assert.equal(parsed.options.length, 1);
  assert.equal(parsed.minCharge, 10);

  const empty = parseKioskOptions({ kioskId: 'NOPE', currency: 'INR', minCharge: 0, options: [] });
  assert.deepEqual(empty.options, [], 'an unknown kiosk is an empty list, not an error');
});

test('parseKioskOptions refuses a response it cannot read', () => {
  assert.throws(() => parseKioskOptions(null), /expected shape/);
  assert.throws(() => parseKioskOptions({ minCharge: 0 }), /expected shape/);
  assert.throws(() => parseKioskOptions({ options: [] }), /expected shape/, 'minCharge is required');
});
