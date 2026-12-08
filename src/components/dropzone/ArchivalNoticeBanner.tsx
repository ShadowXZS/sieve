/**
 * Archival Notice Banner Component
 *
 * Displays the executive development transparency, operational advisory,
 * and local-first privacy disclosure directly above the file dropzone.
 */

import React, { useId } from 'react';
import { AlertTriangle, Info, ShieldCheck } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

export interface ArchivalNoticeBannerProps {
  className?: string;
}

interface NoticeCalloutItem {
  id: string;
  Icon: LucideIcon;
  iconClassName: string;
  label: string;
  labelClassName: string;
  body: string;
}

const NOTICE_CALLOUTS: readonly NoticeCalloutItem[] = [
  {
    id: 'operational-advisory',
    Icon: Info,
    iconClassName: 'text-amber-300',
    label: 'Operational Advisory:',
    labelClassName: 'text-amber-300',
    body: 'Use these audit findings as an analytical reference and always review exported negative keyword lists and bid recommendations in Google Ads Editor before applying changes to live campaigns.',
  },
  {
    id: 'local-first-privacy',
    Icon: ShieldCheck,
    iconClassName: 'text-emerald-300',
    label: 'Local-First Privacy (0 B Outbound Transfer):',
    labelClassName: 'text-emerald-300',
    body: 'Because SIEVE runs locally in browser WebAssembly memory with active outbound network interception, your raw search term reports, spend metrics, and queries remain on your device with zero data egress or external telemetry.',
  },
];

export const ArchivalNoticeBanner: React.FC<ArchivalNoticeBannerProps> = ({
  className = '',
}) => {
  const headingId = useId();

  return (
    <div
      role="region"
      aria-labelledby={headingId}
      data-testid="archival-notice-banner"
      className={`w-full max-w-3xl mx-auto mb-6 rounded-xl bg-zinc-900/85 backdrop-blur-sm border border-amber-500/35 border-l-4 border-l-amber-400 p-4 sm:p-5 shadow-[0_0_30px_-12px_rgba(245,158,11,0.22)] ${className}`.trim()}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="p-2 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-400 shrink-0">
            <AlertTriangle className="w-5 h-5" aria-hidden="true" />
          </div>
          <h2
            id={headingId}
            className="text-base font-semibold tracking-tight text-amber-300"
          >
            Development Transparency &amp; Local-Compute Notice
          </h2>
        </div>

        <span className="inline-flex items-center rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-[11px] uppercase tracking-wider text-emerald-300 shrink-0">
          0 B EGRESS • WASM LOCAL
        </span>
      </div>

      <div className="space-y-2.5">
        <p className="text-sm leading-relaxed text-zinc-200">
          This project was built using AI-assisted engineering workflows, and its core analytics engine has been audited against independent Python Decimal micro-unit benchmarks across 100,000- and 200,000-row datasets. At runtime, the application executes deterministically inside your browser with no AI models processing your data.
        </p>

        {NOTICE_CALLOUTS.map(({ id, Icon, iconClassName, label, labelClassName, body }) => (
          <div
            key={id}
            className="flex items-start gap-2.5 rounded-lg border border-zinc-800/90 bg-zinc-950/60 px-3.5 py-2.5"
          >
            <Icon className={`w-4 h-4 shrink-0 mt-0.5 ${iconClassName}`} aria-hidden="true" />
            <p className="text-xs sm:text-sm leading-relaxed text-zinc-300">
              <strong className={`font-semibold ${labelClassName}`}>{label}</strong>{' '}
              {body}
            </p>
          </div>
        ))}
      </div>
    </div>
  );
};
