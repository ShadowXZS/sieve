/**
 * PDF Report Configuration & Generation Modal (Phase 6)
 * Provides executive styling controls and client-side vector PDF generation.
 * Line ceiling: <= 150 lines.
 */
import React, { useMemo } from 'react';
import { createPortal } from 'react-dom';
import { X, Download, Loader2, CheckCircle2 } from 'lucide-react';
import { SieveLogo } from '../brand/SieveLogo.tsx';
import { ReportSettingsForm, type ReportType, ACCENT_PRESETS } from './ReportSettingsForm.tsx';
import { useReportConfig } from './useReportConfig.ts';
import { calculateReallocationModel, type AccountBaseline, type ReallocationModel } from '../../reports/reallocation.ts';
import { useSieveStore, type KPISummary } from '../../state/useSieveStore.ts';

export type { ReportType };
export { ACCENT_PRESETS };

export interface ReportConfigModalProps {
  isOpen: boolean;
  onClose: () => void;
}

function resolveBaselineField(base: AccountBaseline | undefined, microsKey: 'totalSpendMicros' | 'totalConversionsMicros' | 'totalConvValueMicros', numKey: 'totalSpend' | 'totalConversions' | 'totalConvValue'): number | undefined {
  if (!base) return undefined;
  const ext = base as AccountBaseline & { totalRevenueMicros?: bigint | number; total_conv_value_micros?: bigint | number };
  const rawMicros = microsKey === 'totalConvValueMicros' ? (ext.totalConvValueMicros ?? ext.total_conv_value_micros ?? ext.totalRevenueMicros) : ext[microsKey];
  if (rawMicros !== undefined) return Number(rawMicros) / 1_000_000;
  const rawNum = ext[numKey];
  return typeof rawNum === 'number' && Number.isFinite(rawNum) ? rawNum : undefined;
}

function hydrateModalReallocation(kpi: KPISummary, marginalCPA: number, targetCPA: number, fallback: ReallocationModel): ReallocationModel {
  const base = (kpi.accountBaseline ?? kpi.baselineMetrics) as AccountBaseline | undefined;
  const baselineConversions = resolveBaselineField(base, 'totalConversionsMicros', 'totalConversions') ?? 0;
  if (baselineConversions <= 0) return fallback;
  const baselineSpend = resolveBaselineField(base, 'totalSpendMicros', 'totalSpend') ?? (kpi.totalSpendMicros ? Number(kpi.totalSpendMicros) / 1e6 : fallback.recoveredWaste * 5);
  const baselineRevenue = resolveBaselineField(base, 'totalConvValueMicros', 'totalConvValue') ?? 0;
  const model = calculateReallocationModel({ recoveredWaste: kpi.totalWaste || 0, marginalCPA: marginalCPA > 0 ? marginalCPA : 50, baselineSpend, baselineConversions, baselineRevenue });
  if (kpi.reallocationYieldConvs !== undefined && kpi.reallocationYieldConvs > 0 && marginalCPA === targetCPA) {
    return { ...model, incrementalConversions: kpi.reallocationYieldConvs, conversionLiftPercent: (kpi.reallocationYieldConvs / baselineConversions) * 100 };
  }
  return model;
}

export const ReportConfigModal: React.FC<ReportConfigModalProps> = ({ isOpen, onClose }) => {
  const cfg = useReportConfig(isOpen, onClose);
  const targetCPA = useSieveStore((s) => s.thresholds.targetCPA);
  const liveReallocation = useMemo(() => hydrateModalReallocation(cfg.kpi, cfg.marginalCPA, targetCPA || 50, cfg.reallocation), [cfg.kpi, cfg.marginalCPA, targetCPA, cfg.reallocation]);
  if (!isOpen) return null;

  const modalContent = (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="report-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 overflow-y-auto transition-opacity duration-150 ease-out"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl rounded-xl bg-zinc-900 border border-zinc-800 shadow-2xl overflow-hidden flex flex-col max-h-[90vh] transition-transform duration-150 ease-out scale-100"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-zinc-800 bg-zinc-950/60">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-zinc-900 border border-zinc-800 flex items-center justify-center p-1.5 shrink-0 shadow-inner">
              <SieveLogo size="sm" alt="Sieve" data-testid="report-modal-logo" className="w-full h-full object-contain" />
            </div>
            <div>
              <h2 id="report-modal-title" className="text-base font-semibold text-zinc-100 flex items-center gap-2">
                Generate Vector Audit Report
              </h2>
              <p className="text-xs text-zinc-400 font-mono mt-0.5">
                Zero-Server • 100% Client-Side In-Memory PDF Compilation
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={cfg.isGenerating}
            aria-label="Close report modal"
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-900 transition-all duration-150 ease-out disabled:opacity-50 active:scale-95"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <ReportSettingsForm
          reportType={cfg.reportType} setReportType={cfg.setReportType}
          organizationTitle={cfg.organizationTitle} setOrganizationTitle={cfg.setOrganizationTitle}
          accentColor={cfg.accentColor} setAccentColor={cfg.setAccentColor}
          marginalCPA={cfg.marginalCPA} setMarginalCPA={cfg.setMarginalCPA}
          notes={cfg.notes} setNotes={cfg.setNotes}
          redactPii={cfg.redactPii} setRedactPii={cfg.setRedactPii}
          reallocation={liveReallocation} kpi={cfg.kpi} currency={cfg.currency} errorMessage={cfg.errorMessage}
        />

        <div className="flex items-center justify-between px-6 py-4 border-t border-zinc-800 bg-zinc-950/60">
          <div className="text-xs text-zinc-500 font-mono">
            Direct browser compilation • 0 bytes dispatched externally
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              disabled={cfg.isGenerating}
              className="px-4 py-2 rounded-lg text-xs font-medium text-zinc-300 hover:text-white hover:bg-zinc-800 transition-all duration-150 ease-out active:scale-95 disabled:opacity-50 outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-900"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={cfg.handleGenerate}
              disabled={cfg.isGenerating || cfg.isSuccess}
              className="flex items-center gap-2 px-5 py-2 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white transition-all duration-150 ease-out active:scale-[0.98] disabled:opacity-50 shadow-md shadow-emerald-950/30 outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-900"
            >
              {cfg.isGenerating ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Compiling PDF...
                </>
              ) : cfg.isSuccess ? (
                <>
                  <CheckCircle2 className="w-4 h-4 text-white" />
                  PDF Downloaded!
                </>
              ) : (
                <>
                  <Download className="w-4 h-4" />
                  Download PDF Report
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};
