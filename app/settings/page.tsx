'use client';

import { formatINR, pluralize } from '@/lib/format';
import { useRouter } from 'next/navigation';
import { usePrintJob } from '@/context/PrintJobContext';
import { ProgressBar } from '@/components/ProgressBar';
import { SessionTimer } from '@/components/SessionTimer';
import { ErrorCard } from '@/components/ErrorCard';
import {
  constrainSettings,
  countPagesInRange,
  findOption,
  paperChoices,
  type ColorMode,
  type Settings,
} from '@/lib/jobState';
import { useEffect } from 'react';

interface SegmentedProps<T extends string> {
  label: string;
  value: T;
  options: { value: T; label: string; disabled?: boolean }[];
  onChange: (value: T) => void;
}

// Label on the left, compact toggle group on the right — one row per setting.
function SegmentedRow<T extends string>({ label, value, options, onChange }: SegmentedProps<T>) {
  return (
    <div className="flex items-center justify-between gap-3 py-2.5">
      <span className="text-sm text-text-muted">{label}</span>
      <div role="radiogroup" aria-label={label} className="flex p-1 rounded-xl bg-surface-secondary border border-border">
        {options.map((o) => {
          const selected = o.value === value;
          return (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={o.disabled}
              onClick={() => onChange(o.value)}
              className={`px-3 py-1.5 rounded-lg text-sm font-semibold whitespace-nowrap transition-all ${
                selected ? 'bg-primary text-white shadow-sm' : 'text-text-muted hover:text-text'
              } disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:text-text-muted`}
            >
              {o.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

const COLOR_LABEL: Record<ColorMode, string> = { bw: 'B&W', color: 'Colour' };
const COLOR_SWATCH: Record<ColorMode, string> = {
  bw: 'bg-text',
  color: 'bg-gradient-to-br from-amber-500 via-red-500 to-primary',
};

export default function SettingsPage() {
  const router = useRouter();
  const { printJob, updateSettings, hydrated, optionsStatus, reloadPrintOptions } = usePrintJob();
  const { settings, document, pricing, printOptions } = printJob;

  const hasDocument = !!printJob.document.documentId;
  const options = printOptions?.options ?? [];
  const papers = paperChoices(options);
  // The option the customer has picked. Null while nothing is chosen or the kiosk does not offer it.
  const selected = findOption(printOptions, settings.paperType, settings.colorMode);
  const colorModesForPaper = papers.find((p) => p.paperType === settings.paperType)?.colorModes ?? [];

  // A custom range must name at least one real page, or it would print nothing
  // (or silently everything). Pages past the end are ignored, and we say so.
  const custom = settings.pageRange === 'custom';
  const typed = (settings.customRange ?? '').trim();
  const validPages = custom && typed ? countPagesInRange(typed, document.pages) : 0;
  const rangeInvalid = custom && validPages === 0;
  const minChargeApplies = !!selected && !rangeInvalid && pricing.total > pricing.totalPages * pricing.basePrice + 0.001;
  const rangeHint = !custom
    ? null
    : !typed
      ? `Enter the pages to print, like 1-3, 5. This document has ${pluralize(document.pages, 'page')}.`
      : validPages === 0
        ? `We couldn't find any pages there. Use numbers like 1-3, 5 (1 to ${document.pages}).`
        : /\d+/.test(typed) && Math.max(...(typed.match(/\d+/g) ?? ['0']).map(Number)) > document.pages
          ? `This document only has ${pluralize(document.pages, 'page')}, so pages after that are skipped.`
          : null;

  useEffect(() => {
    if (hydrated && !hasDocument) {
      router.push('/upload');
    }
  }, [hydrated, hasDocument, router]);

  // Keep the choice inside what the kiosk offers: a paper it no longer prints,
  // copies above its limit, or double-sided it cannot do are corrected here.
  useEffect(() => {
    if (!hydrated || !printOptions) return;
    const patch = constrainSettings(settings, printOptions.options);
    if (Object.keys(patch).length > 0) updateSettings(patch);
  }, [hydrated, printOptions, settings, updateSettings]);

  if (!hasDocument) {
    return null;
  }

  // Change paper and/or colour together, then bring copies and sides in line with the new option.
  const applyChoice = (patch: Partial<Settings>) => {
    updateSettings({ ...patch, ...constrainSettings({ ...settings, ...patch }, options) });
  };

  const choosePaper = (paperType: string) => {
    const paper = papers.find((p) => p.paperType === paperType);
    if (!paper) return;
    const colorMode = paper.colorModes.includes(settings.colorMode) ? settings.colorMode : paper.colorModes[0];
    applyChoice({ paperType, colorMode });
  };

  const maxCopies = selected?.maxCopies ?? 1;
  const doubleSidedAllowed = !!selected?.doubleSided;

  const printsAvailable = !!printOptions && options.length > 0;

  return (
    <div className="min-h-screen bg-surface flex flex-col">
      {/* Header */}
      <div className="p-4 border-b border-border bg-surface/80 backdrop-blur-lg sticky top-0 z-10">
        <div className="max-w-2xl mx-auto">
          <div className="flex items-center justify-between mb-3">
            <button
              onClick={() => router.push('/preview')}
              className="flex items-center gap-2 text-text-muted hover:text-text transition-colors"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
              </svg>
              Back
            </button>
            <SessionTimer />
          </div>
          <ProgressBar currentStep={3} totalSteps={5} />
          <div className="text-center mt-3">
            <h1 className="text-2xl font-bold text-text">Print Settings</h1>
            <p className="text-text-muted mt-0.5 text-sm">Step 3 of 5</p>
          </div>
        </div>
      </div>

      {/* Settings */}
      <div className="flex-1 px-4 py-5 overflow-y-auto pb-52">
        <div className="max-w-2xl mx-auto animate-on-scroll">
          {!printOptions && optionsStatus !== 'error' && (
            <p role="status" className="py-6 text-center text-sm text-text-muted">Loading print options…</p>
          )}

          {!printOptions && optionsStatus === 'error' && (
            <ErrorCard
              title="Could not load print options"
              message="Check your connection, then try again."
              action={{ label: 'Try again', onClick: reloadPrintOptions }}
            />
          )}

          {printOptions && options.length === 0 && (
            <ErrorCard
              tone="warning"
              title="No options available at this kiosk right now"
              message="No paper or colour option can be printed here at the moment. Try another kiosk, or come back later."
            />
          )}

          {printsAvailable && (
            <>
              {/* Paper type */}
              <div role="radiogroup" aria-label="Paper type" className="grid grid-cols-1 min-[360px]:grid-cols-2 gap-3 mb-3">
                {papers.map((paper) => {
                  const chosen = paper.paperType === settings.paperType;
                  return (
                    <button
                      key={paper.paperType}
                      type="button"
                      role="radio"
                      aria-checked={chosen}
                      onClick={() => choosePaper(paper.paperType)}
                      className={`rounded-2xl p-3 min-[360px]:p-4 text-left transition-all ${
                        chosen ? 'border-2 border-primary bg-primary/10' : 'border border-border hover:border-primary/40'
                      }`}
                    >
                      <span className="block font-bold text-text leading-tight">{paper.label}</span>
                      <span className="block text-sm text-text-muted">
                        {[paper.paperSize, paper.finish].filter(Boolean).join(' · ')}
                      </span>
                      <span className="block text-sm text-text-muted">from {formatINR(paper.minPricePerPage)} / page</span>
                    </button>
                  );
                })}
              </div>

              {/* Colour mode: only the modes this paper can be printed in */}
              <div role="radiogroup" aria-label="Colour mode" className="grid grid-cols-2 gap-3 mb-3">
                {(['bw', 'color'] as const)
                  .filter((mode) => colorModesForPaper.includes(mode))
                  .map((mode) => {
                    const option = findOption(printOptions, settings.paperType, mode);
                    const isSelected = settings.colorMode === mode;
                    return (
                      <button
                        key={mode}
                        type="button"
                        role="radio"
                        aria-checked={isSelected}
                        onClick={() => applyChoice({ colorMode: mode })}
                        className={`flex items-center gap-2.5 rounded-2xl p-3 min-[360px]:gap-3 min-[360px]:p-4 text-left transition-all ${
                          isSelected ? 'border-2 border-primary bg-primary/10' : 'border border-border hover:border-primary/40'
                        }`}
                      >
                        <span className={`w-6 h-6 rounded-full flex-shrink-0 ${COLOR_SWATCH[mode]}`} />
                        <span>
                          <span className="block font-bold text-text leading-tight">{COLOR_LABEL[mode]}</span>
                          <span className="block text-sm text-text-muted">
                            {option ? `${formatINR(option.pricePerPage)} / page` : '…'}
                          </span>
                        </span>
                      </button>
                    );
                  })}
              </div>

              <p className="text-xs text-text-muted mb-2">
                Minimum charge per job: {formatINR(printOptions.minCharge)}
              </p>

              <div className="divide-y divide-border/60">
                {/* Copies */}
                <div className="flex items-center justify-between gap-3 py-2.5">
                  <span className="text-sm text-text-muted">
                    Copies
                    {selected && <span className="block text-xs">Up to {maxCopies} on this paper</span>}
                  </span>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      aria-label="Fewer copies"
                      onClick={() => updateSettings({ copies: Math.max(1, settings.copies - 1) })}
                      disabled={settings.copies <= 1}
                      className="w-9 h-9 rounded-lg border border-border text-lg font-bold text-text flex items-center justify-center hover:border-primary disabled:opacity-30"
                    >
                      −
                    </button>
                    <span className="w-6 text-center text-lg font-bold text-text" aria-live="polite">
                      {settings.copies}
                    </span>
                    <button
                      type="button"
                      aria-label="More copies"
                      onClick={() => updateSettings({ copies: Math.min(maxCopies, settings.copies + 1) })}
                      disabled={!selected || settings.copies >= maxCopies}
                      className="w-9 h-9 rounded-lg border border-border text-lg font-bold text-text flex items-center justify-center hover:border-primary disabled:opacity-30"
                    >
                      +
                    </button>
                  </div>
                </div>

                {/* Page range */}
                <div>
                  <SegmentedRow
                    label="Page range"
                    value={settings.pageRange}
                    options={[
                      { value: 'all', label: `All (${document.pages})` },
                      { value: 'custom', label: 'Custom' },
                    ]}
                    onChange={(pageRange) => updateSettings({ pageRange })}
                  />
                  {settings.pageRange === 'custom' && (
                    <div className="pb-3">
                      <input
                        type="text"
                        inputMode="numeric"
                        value={settings.customRange ?? ''}
                        onChange={(e) => updateSettings({ customRange: e.target.value })}
                        placeholder={`e.g. 1-3, 5 (of ${document.pages})`}
                        aria-label="Pages to print"
                        aria-invalid={rangeInvalid}
                        className={`w-full px-4 py-3 rounded-xl bg-surface-secondary border text-text placeholder-text-muted focus:outline-none focus:ring-2 focus:ring-primary/50 ${
                          rangeInvalid && typed ? 'border-error' : 'border-border'
                        }`}
                      />
                      {rangeHint && (
                        <p className={`mt-1.5 text-xs ${rangeInvalid && typed ? 'text-error' : 'text-text-muted'}`}>{rangeHint}</p>
                      )}
                    </div>
                  )}
                </div>

                <SegmentedRow
                  label="Orientation"
                  value={settings.orientation}
                  options={[
                    { value: 'portrait', label: 'Portrait' },
                    { value: 'landscape', label: 'Landscape' },
                  ]}
                  onChange={(orientation) => updateSettings({ orientation })}
                />

                <div>
                  <SegmentedRow
                    label="Sides"
                    value={settings.printSides}
                    options={[
                      { value: 'single', label: 'Single' },
                      { value: 'double', label: 'Double', disabled: !doubleSidedAllowed },
                    ]}
                    onChange={(printSides) => updateSettings({ printSides })}
                  />
                  {selected && !doubleSidedAllowed && (
                    <p className="pb-3 text-xs text-text-muted">Double-sided is not available on this paper at this kiosk.</p>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Bottom bar: estimate + continue */}
      <div className="fixed bottom-0 left-0 right-0 bg-surface border-t border-border px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-lg">
        <div className="max-w-2xl mx-auto">
          <div className="flex items-center justify-between rounded-2xl bg-primary/10 px-4 py-3 mb-3">
            <div>
              <div className="text-sm text-text-muted">Estimated cost</div>
              <div className="text-sm text-text-muted">
                {rangeInvalid
                  ? 'Choose pages to see the cost'
                  : !selected
                    ? 'Choose a paper to see the cost'
                    : <>{pluralize(pricing.totalPages, 'page')} · {formatINR(pricing.basePrice)}/page</>}
              </div>
              <div className="text-xs text-text-muted">
                {minChargeApplies && printOptions ? `Minimum charge ${formatINR(printOptions.minCharge)} applies` : null}
              </div>
            </div>
            <div className="text-2xl min-[360px]:text-3xl font-black text-primary">
              {selected && !rangeInvalid ? formatINR(pricing.total) : '—'}
            </div>
          </div>
          <button
            onClick={() => router.push('/review')}
            disabled={rangeInvalid || !selected}
            className="w-full py-4 disabled:opacity-50 disabled:cursor-not-allowed bg-primary hover:bg-primary-dark text-white rounded-xl font-semibold transition-all flex items-center justify-center gap-2 shadow-lg shadow-primary/20 active:scale-[0.98]"
          >
            Continue to Review
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7l5 5m0 0l-5 5m5-5H6" />
            </svg>
          </button>
        </div>
      </div>
    </div>
  );
}
