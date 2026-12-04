'use client';

import { useState } from 'react';
import { SUPPORT } from '@/lib/support';

interface SupportBlockProps {
  /** Labelled IDs the shop needs to look the payment or job up. Empty ones are skipped. */
  references: Array<{ label: string; value: string | undefined }>;
}

/**
 * Shown only when money or a failed print is involved: the IDs the shop needs,
 * one tap to copy them, and one tap to call. Small errors do not carry this.
 */
export function SupportBlock({ references }: SupportBlockProps) {
  const [copied, setCopied] = useState(false);
  const refs = references.filter((r): r is { label: string; value: string } => !!r.value);
  const text = refs.map((r) => `${r.label}: ${r.value}`).join('\n');

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard can be unavailable (insecure page, old WebView). The IDs stay on screen to read out.
    }
  };

  return (
    <div className="mt-3 rounded-lg border border-border bg-surface p-3 text-sm">
      {refs.length > 0 && (
        <div className="space-y-1">
          {refs.map((r) => (
            <div key={r.label} className={r.value.length > 40 ? '' : 'flex items-baseline justify-between gap-3'}>
              <span className="text-text-muted">{r.label}</span>
              <span className={`break-words font-mono text-xs font-semibold text-text ${r.value.length > 40 ? 'mt-0.5 block' : 'text-right'}`}>{r.value}</span>
            </div>
          ))}
        </div>
      )}
      <div className={`flex flex-wrap items-center gap-2 ${refs.length > 0 ? 'mt-3' : ''}`}>
        <a
          href={`tel:${SUPPORT.phone.tel}`}
          className="rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-white hover:bg-primary-dark"
        >
          Call {SUPPORT.phone.display}
        </a>
        {refs.length > 0 && (
          <button
            onClick={copy}
            className="rounded-lg border border-border px-3 py-2 text-xs font-semibold text-text hover:border-primary"
          >
            {copied ? 'Copied ✓' : 'Copy details'}
          </button>
        )}
      </div>
    </div>
  );
}
