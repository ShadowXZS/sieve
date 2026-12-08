/**
 * Capital Reallocation Preview, PII Redaction Toggle & Error Sub-component.
 * Line ceiling: <= 150 lines.
 */
import React from 'react';
import { TrendingUp, ShieldAlert, ShieldCheck } from 'lucide-react';
import { formatCurrency, type ReallocationModel } from '../../reports/reallocation.ts';
import type { KPISummary } from '../../state/useSieveStore.ts';

export interface ReportReallocationBoxProps {
  marginalCPA: number;
  setMarginalCPA: (cpa: number) => void;
  reallocation: ReallocationModel;
  kpi: KPISummary;
  currency: string;
  redactPii: boolean;
  setRedactPii: (redact: boolean) => void;
  errorMessage: string | null;
}

export const ReportReallocationBox: React.FC<ReportReallocationBoxProps> = ({
  marginalCPA,
  setMarginalCPA,
  reallocation,
  kpi,
  currency,
  redactPii,
  setRedactPii,
  errorMessage,
}) => (
  <>
    <div className="p-3.5 bg-zinc-950 border border-zinc-800 rounded-lg space-y-3">
      <div className="flex items-center justify-between">
        <span className="font-semibold text-zinc-200 flex items-center gap-1.5">
          <TrendingUp className="w-4 h-4 text-emerald-400" />
          Capital Reallocation Parameters
        </span>
        <div className="flex items-center gap-2">
          <span className="text-xs text-zinc-400">Historical Marginal CPA:</span>
          <div className="flex items-center bg-zinc-900 border border-zinc-700 rounded px-2 py-0.5">
            <span className="text-zinc-400 mr-1 font-mono">{currency}</span>
            <input
              type="number"
              min="1"
              step="1"
              value={marginalCPA}
              onChange={(e) => setMarginalCPA(Math.max(1, Number(e.target.value) || 1))}
              className="w-16 bg-transparent text-zinc-100 font-mono text-xs focus:outline-none text-right"
            />
          </div>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2 pt-2 border-t border-zinc-800/80">
        <div className="p-2 bg-zinc-900/60 rounded border border-zinc-800">
          <div className="text-xs text-zinc-400 uppercase font-mono">Waste Recovered</div>
          <div className="text-sm font-semibold text-emerald-400 mt-0.5 font-mono tabular-nums">
            {formatCurrency(kpi.totalWaste || 0, currency, true)}
          </div>
        </div>
        <div className="p-2 bg-zinc-900/60 rounded border border-zinc-800">
          <div className="text-xs text-zinc-400 uppercase font-mono">Projected Conv. Lift</div>
          <div className="text-sm font-semibold text-indigo-400 mt-0.5 font-mono tabular-nums">
            +{Math.round(reallocation.conversionLiftPercent * 10) / 10}%
          </div>
        </div>
        <div className="p-2 bg-zinc-900/60 rounded border border-zinc-800">
          <div className="text-xs text-zinc-400 uppercase font-mono">Efficiency Multiplier</div>
          <div className="text-sm font-semibold text-amber-400 mt-0.5 font-mono tabular-nums">
            {Math.round(reallocation.efficiencyMultiplier * 100) / 100}x
          </div>
        </div>
      </div>
    </div>

    <div className="p-3 bg-zinc-950 border border-emerald-900/40 rounded-lg flex items-center justify-between">
      <div className="flex items-center gap-2.5">
        <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
        <div>
          <span className="text-xs font-semibold text-zinc-200 block">Client-Side PII Scrubbing</span>
          <span className="text-xs text-zinc-400 block">
            Redact emails, phone numbers, and IDs from search terms prior to PDF synthesis.
          </span>
        </div>
      </div>
      <label className="relative inline-flex items-center cursor-pointer">
        <input
          type="checkbox"
          data-testid="report-pii-scrub-toggle"
          checked={redactPii}
          onChange={(e) => setRedactPii(e.target.checked)}
          className="sr-only peer"
        />
        <div className="w-9 h-5 bg-zinc-800 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:border-zinc-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-emerald-600" />
      </label>
    </div>

    {errorMessage && (
      <div className="p-3 bg-rose-950/40 border border-rose-800 rounded-lg text-rose-300 text-xs flex items-center gap-2">
        <ShieldAlert className="w-4 h-4 shrink-0" />
        {errorMessage}
      </div>
    )}
  </>
);
