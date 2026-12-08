/**
 * Report Layout Selector Sub-component for ReportSettingsForm.
 * Line ceiling: <= 150 lines.
 */
import React from 'react';
import { FileText, Layers } from 'lucide-react';
import { EXECUTIVE_COLOR_TOKENS } from '../../reports/pdf/tokens.ts';

export type ReportType = 'one_pager' | 'forensic_deck';

export const ACCENT_PRESETS = [
  { label: 'Emerald', swatchClass: 'bg-emerald-500', hex: EXECUTIVE_COLOR_TOKENS.safeList.border },
  { label: 'Indigo', swatchClass: 'bg-indigo-500', hex: EXECUTIVE_COLOR_TOKENS.reallocation.border },
  { label: 'Amber', swatchClass: 'bg-amber-500', hex: EXECUTIVE_COLOR_TOKENS.highRisk.border },
  { label: 'Rose', swatchClass: 'bg-rose-500', hex: EXECUTIVE_COLOR_TOKENS.wasteBleed.border },
  { label: 'Cyan', swatchClass: 'bg-cyan-500', hex: EXECUTIVE_COLOR_TOKENS.neutral.cyan500 },
] as const;

export interface ReportLayoutSelectorProps {
  reportType: ReportType;
  setReportType: (type: ReportType) => void;
}

export const ReportLayoutSelector: React.FC<ReportLayoutSelectorProps> = ({
  reportType,
  setReportType,
}) => (
  <div>
    <label className="block text-xs font-medium text-zinc-300 mb-2">Report Layout</label>
    <div className="grid grid-cols-2 gap-3">
      <button
        type="button"
        onClick={() => setReportType('one_pager')}
        className={`flex items-start gap-3 p-3 rounded-lg border text-left transition-colors ${
          reportType === 'one_pager'
            ? 'bg-emerald-500/10 border-emerald-500/50 text-emerald-300'
            : 'bg-zinc-800/40 border-zinc-700/50 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200'
        }`}
      >
        <FileText className="w-5 h-5 mt-0.5 shrink-0" />
        <div>
          <div className="font-semibold text-zinc-100">Executive One-Pager</div>
          <div className="text-xs text-zinc-400 mt-0.5">
            Single-page C-suite audit summary, hero KPIs, top waste terms, and reallocation model.
          </div>
        </div>
      </button>

      <button
        type="button"
        onClick={() => setReportType('forensic_deck')}
        className={`flex items-start gap-3 p-3 rounded-lg border text-left transition-colors ${
          reportType === 'forensic_deck'
            ? 'bg-indigo-500/10 border-indigo-500/50 text-indigo-300'
            : 'bg-zinc-800/40 border-zinc-700/50 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200'
        }`}
      >
        <Layers className="w-5 h-5 mt-0.5 shrink-0" />
        <div>
          <div className="font-semibold text-zinc-100">Forensic Diagnostic Deck</div>
          <div className="text-xs text-zinc-400 mt-0.5">
            4-page comprehensive diagnostic audit covering search term dispersion, collisions, and safety.
          </div>
        </div>
      </button>
    </div>
  </div>
);
