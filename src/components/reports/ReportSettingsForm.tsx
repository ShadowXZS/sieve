/**
 * PDF Report Settings Form Component
 * Executive controls for layout, organization title, accent color, and reallocation parameters.
 * Line ceiling: <= 150 lines.
 */
import React from 'react';
import type { ReallocationModel } from '../../reports/reallocation.ts';
import type { KPISummary } from '../../state/useSieveStore.ts';
import { ReportReallocationBox } from './ReportReallocationBox.tsx';
import { ReportLayoutSelector, ACCENT_PRESETS, type ReportType } from './ReportLayoutSelector.tsx';

export type { ReportType };
export { ACCENT_PRESETS };

export interface ReportSettingsFormProps {
  reportType: ReportType;
  setReportType: (type: ReportType) => void;
  organizationTitle: string;
  setOrganizationTitle: (title: string) => void;
  accentColor: string;
  setAccentColor: (color: string) => void;
  marginalCPA: number;
  setMarginalCPA: (cpa: number) => void;
  notes: string;
  setNotes: (notes: string) => void;
  redactPii: boolean;
  setRedactPii: (redact: boolean) => void;
  reallocation: ReallocationModel;
  kpi: KPISummary;
  currency: string;
  errorMessage: string | null;
}

export const ReportSettingsForm: React.FC<ReportSettingsFormProps> = ({
  reportType,
  setReportType,
  organizationTitle,
  setOrganizationTitle,
  accentColor,
  setAccentColor,
  marginalCPA,
  setMarginalCPA,
  notes,
  setNotes,
  redactPii,
  setRedactPii,
  reallocation,
  kpi,
  currency,
  errorMessage,
}) => (
  <div className="p-6 overflow-y-auto space-y-5 text-xs text-zinc-300">
    <ReportLayoutSelector reportType={reportType} setReportType={setReportType} />

    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
      <div>
        <label htmlFor="org-title" className="block text-xs font-medium text-zinc-300 mb-1.5">
          Client / Organization Title
        </label>
        <input
          id="org-title"
          type="text"
          value={organizationTitle}
          onChange={(e) => setOrganizationTitle(e.target.value)}
          placeholder="e.g. Acme Corp PPC Audit"
          className="w-full px-3 py-2 bg-zinc-950 border border-zinc-700 rounded-lg text-xs text-zinc-100 focus:outline-none focus:border-emerald-500"
        />
      </div>

      <div>
        <label className="block text-xs font-medium text-zinc-300 mb-1.5">Accent Theme Color</label>
        <div className="flex items-center gap-2">
          {ACCENT_PRESETS.map((preset) => (
            <button
              key={preset.hex}
              type="button"
              onClick={() => setAccentColor(preset.hex)}
              title={preset.label}
              aria-label={`Select ${preset.label} accent color`}
              className={`w-7 h-7 rounded-full border-2 transition-transform ${preset.swatchClass} ${
                accentColor === preset.hex ? 'border-white scale-110 shadow-lg' : 'border-transparent hover:scale-105'
              }`}
            />
          ))}
          <input
            type="color"
            value={accentColor}
            onChange={(e) => setAccentColor(e.target.value)}
            className="w-7 h-7 bg-transparent cursor-pointer rounded overflow-hidden"
            title="Custom Color"
          />
        </div>
      </div>
    </div>

    <ReportReallocationBox
      marginalCPA={marginalCPA}
      setMarginalCPA={setMarginalCPA}
      reallocation={reallocation}
      kpi={kpi}
      currency={currency}
      redactPii={redactPii}
      setRedactPii={setRedactPii}
      errorMessage={errorMessage}
    />

    <div>
      <label htmlFor="exec-notes" className="block text-xs font-medium text-zinc-300 mb-1.5">
        Custom Strategic Notes & Directives
      </label>
      <textarea
        id="exec-notes"
        rows={3}
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        placeholder="Add client-facing strategic recommendations..."
        className="w-full px-3 py-2 bg-zinc-950 border border-zinc-700 rounded-lg text-xs text-zinc-100 focus:outline-none focus:border-emerald-500 resize-none font-sans"
      />
    </div>
  </div>
);
