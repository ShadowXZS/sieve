/**
 * Export Preview & Format Selector Section
 * Handles format switching, intent preset filtering, PII toggle, and text preview.
 * Line ceiling: <= 150 lines.
 */
import React from 'react';
import { Filter, ShieldCheck } from 'lucide-react';
import { INTENT_PRESETS } from '../../presets/dictionaries.ts';
import type { PiiScrubStats } from '../../crypto/pii_scrubber.ts';
import { FORMAT_TABS, type ExportFormat } from './exportFormatTabs.ts';

export type { ExportFormat };

export interface ExportPreviewSectionProps {
  selectedFormat: ExportFormat;
  onSelectFormat: (format: ExportFormat) => void;
  activePresets: string[];
  onTogglePreset: (id: string) => void;
  onClearPresets: () => void;
  isPiiScrubbed: boolean;
  onTogglePii: () => void;
  piiStats: PiiScrubStats | null;
  exportPayload: string;
}

const INACTIVE_TAB_CLASS = 'bg-zinc-800/50 border-zinc-700/50 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200';

export const ExportPreviewSection: React.FC<ExportPreviewSectionProps> = ({
  selectedFormat,
  onSelectFormat,
  activePresets,
  onTogglePreset,
  onClearPresets,
  isPiiScrubbed,
  onTogglePii,
  piiStats,
  exportPayload,
}) => (
  <>
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 p-4 bg-zinc-950/30 border-b border-zinc-800/80 shrink-0">
      {FORMAT_TABS.map((tab) => {
        const Icon = tab.icon;
        const isActive = selectedFormat === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            onClick={() => onSelectFormat(tab.id)}
            className={`flex items-center gap-2 px-3 py-2.5 rounded-lg text-xs font-medium border outline-none focus-visible:ring-2 ${tab.ringClass} focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-900 transition-all duration-150 ease-out active:scale-[0.98] ${
              isActive ? tab.activeClass : INACTIVE_TAB_CLASS
            }`}
          >
            <Icon className={`w-4 h-4 ${tab.iconClass} shrink-0`} />
            <div className="text-left">
              <div className="font-semibold">{tab.title}</div>
              <div className="text-xs text-zinc-500 font-mono">{tab.subtitle}</div>
            </div>
          </button>
        );
      })}
    </div>

    <div className="px-6 py-3 border-b border-zinc-800/80 bg-zinc-950/20 flex flex-wrap items-center justify-between gap-3 shrink-0">
      <div className="flex items-center gap-2">
        <Filter className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
        <span className="text-xs font-medium text-zinc-400">Filter Presets:</span>
        <div className="flex flex-wrap gap-1.5">
          {Object.values(INTENT_PRESETS).map((preset) => {
            const isSelected = activePresets.includes(preset.id);
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => onTogglePreset(preset.id)}
                className={`px-2 py-0.5 rounded text-xs font-mono outline-none focus-visible:ring-1 focus-visible:ring-emerald-500 transition-all duration-150 ease-out active:scale-95 border ${
                  isSelected
                    ? 'bg-emerald-950/60 text-emerald-300 border-emerald-700/60'
                    : 'bg-zinc-800/60 text-zinc-400 border-zinc-700/50 hover:bg-zinc-800 hover:text-zinc-300'
                }`}
              >
                {preset.name.split(' ')[0]}
              </button>
            );
          })}
          {activePresets.length > 0 && (
            <button
              type="button"
              onClick={onClearPresets}
              className="text-xs text-zinc-500 hover:text-zinc-300 underline font-mono transition-colors duration-150 ml-1"
            >
              Clear
            </button>
          )}
        </div>
      </div>

      <button
        type="button"
        data-testid="export-pii-toggle"
        onClick={onTogglePii}
        className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-mono transition-all duration-150 border outline-none active:scale-95 ${
          isPiiScrubbed
            ? 'bg-emerald-950/70 text-emerald-300 border-emerald-700/60 hover:bg-emerald-900/80'
            : 'bg-zinc-800/60 text-zinc-400 border-zinc-700/50 hover:bg-zinc-800 hover:text-zinc-300'
        }`}
        title="Toggle client-side redaction of emails, phone numbers, cards, SSNs, and IPs prior to export"
      >
        <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
        <span>PII Scrubber: {isPiiScrubbed ? 'Redacted' : 'Raw'}</span>
        {piiStats && piiStats.redactedTokens > 0 && isPiiScrubbed && (
          <span className="px-1 py-0.5 rounded text-xs bg-emerald-900/90 text-emerald-200 border border-emerald-700/60 font-semibold">
            {piiStats.redactedTokens}
          </span>
        )}
      </button>
    </div>

    <div className="flex-1 overflow-hidden flex flex-col p-6 space-y-2">
      <div className="flex items-center justify-between text-xs text-zinc-400">
        <span>Payload Preview</span>
        <span className="font-mono tabular-nums text-xs">
          {exportPayload.length.toLocaleString()} characters •{' '}
          {exportPayload.split('\n').length.toLocaleString()} lines
        </span>
      </div>

      <div className="flex-1 overflow-auto bg-zinc-950 border border-zinc-800 rounded-lg p-3 font-mono text-xs text-zinc-300 selection:bg-emerald-500/40 whitespace-pre">
        {exportPayload.slice(0, 15000)}
        {exportPayload.length > 15000 && '\n\n... (preview truncated to first 15,000 characters)'}
      </div>
    </div>
  </>
);
