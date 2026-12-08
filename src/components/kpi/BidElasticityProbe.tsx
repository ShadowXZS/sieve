/**
 * Bid Elasticity Probe Component
 * Displays Optimal Bid Ceiling and boundary delta between converting & non-converting CPCs.
 * Line ceiling: <= 150 lines.
 */
import React, { useMemo } from 'react';
import { Gauge, Activity } from 'lucide-react';
import { useSieveStore } from '../../state/useSieveStore.ts';
import { computeExecutiveAnalytics } from '../../utils/executiveAnalytics.ts';
import { formatCurrency } from '../../utils/currency.ts';
import { ElasticitySpectrumPanel } from './ElasticitySpectrumPanel.tsx';

export interface BidElasticityProbeProps {
  className?: string;
}

const ZONE_BADGE_MAP = {
  efficient: {
    label: 'Optimal Efficiency',
    className: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20',
    dot: 'bg-emerald-400',
  },
  diminishing: {
    label: 'Diminishing Returns',
    className: 'bg-amber-500/10 text-amber-400 border-amber-500/20',
    dot: 'bg-amber-400',
  },
  negative: {
    label: 'Negative Elasticity',
    className: 'bg-rose-500/10 text-rose-400 border-rose-500/20',
    dot: 'bg-rose-400',
  },
} as const;

export const BidElasticityProbe: React.FC<BidElasticityProbeProps> = ({ className = '' }) => {
  const { keywords, filteredKeywords, thresholds, kpi, currency } = useSieveStore();

  const analytics = useMemo(() => {
    const activeKeywords = filteredKeywords.length > 0 ? filteredKeywords : keywords;
    return computeExecutiveAnalytics(activeKeywords, thresholds, kpi, currency);
  }, [keywords, filteredKeywords, thresholds, kpi, currency]);

  const { exploratoryRisk } = analytics;
  const ceiling = exploratoryRisk.optimalBidCeiling;
  const formattedCeiling = exploratoryRisk.formattedOptimalBidCeiling;
  const formattedTargetCPA = formatCurrency(thresholds.targetCPA, currency);
  const cautionThreshold = currency === '¥' ? Math.round(ceiling * 1.5) : Math.round(ceiling * 1.5 * 100) / 100;
  const formattedCautionThreshold = formatCurrency(cautionThreshold, currency);
  const zoneBadgeConfig = ZONE_BADGE_MAP[exploratoryRisk.elasticityZone];

  return (
    <div
      data-testid="bid-elasticity-probe"
      className={`p-4 sm:p-5 rounded-xl bg-zinc-900/60 border border-zinc-800 backdrop-blur-sm transition-all duration-150 ease-out hover:border-zinc-700 ${className}`}
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-zinc-800/80 mb-4">
        <div className="flex items-center gap-3">
          <div className="p-2 rounded-lg bg-amber-500/10 text-amber-400">
            <Gauge className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-semibold text-zinc-100 uppercase tracking-wider">
                Bid Elasticity Probe
              </h3>
              <span
                data-testid="elasticity-zone-badge"
                className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-xs font-medium border font-mono ${zoneBadgeConfig.className}`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${zoneBadgeConfig.dot}`} />
                {zoneBadgeConfig.label}
              </span>
            </div>
            <p className="text-xs text-zinc-400 mt-0.5">
              Boundary delta evaluation and calculated Optimal Bid Ceiling where higher bids stop yielding conversions
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto text-xs font-mono tabular-nums bg-zinc-800/40 px-3 py-1.5 rounded-lg border border-zinc-700/50">
          <span className="text-zinc-400">Target CPA:</span>
          <span className="text-zinc-100 font-bold">{formattedTargetCPA}</span>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
        <div className="lg:col-span-5 bg-zinc-950/40 p-4 rounded-lg border border-zinc-800/60 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium uppercase tracking-wider text-amber-400/90">
                Optimal Bid Ceiling
              </span>
              <span className="text-xs font-mono tabular-nums text-zinc-500">
                Modeled CVR: {(exploratoryRisk.baselineCVR * 100).toFixed(2)}%
              </span>
            </div>
            <div
              data-testid="optimal-bid-ceiling-value"
              className="text-3xl sm:text-4xl font-bold font-mono tabular-nums text-zinc-100 mt-1 mb-2 tracking-tight"
            >
              {formattedCeiling}
            </div>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Bids beyond <span className="font-mono text-amber-400 font-semibold">{formattedCeiling}</span> trigger
              rapid CPA drag with zero incremental conversions.
            </p>
          </div>

          <div className="mt-4 pt-3 border-t border-zinc-800/80 space-y-2">
            <div className="flex items-center justify-between text-xs font-mono tabular-nums">
              <span className="text-zinc-400">Converting Median CPC:</span>
              <span data-testid="converting-median-cpc" className="text-emerald-400 font-semibold">
                {exploratoryRisk.formattedConvertingMedianCPC}
              </span>
            </div>
            <div className="flex items-center justify-between text-xs font-mono tabular-nums">
              <span className="text-zinc-400">Non-Converting Median CPC:</span>
              <span data-testid="non-converting-median-cpc" className="text-rose-400 font-semibold">
                {exploratoryRisk.formattedNonConvertingMedianCPC}
              </span>
            </div>
            <div className="flex items-center justify-between text-xs font-mono tabular-nums pt-1 border-t border-zinc-800/40">
              <span className="text-zinc-300 font-medium flex items-center gap-1">
                <Activity className="w-3 h-3 text-amber-400 inline" />
                CPC Boundary Delta (&Delta;):
              </span>
              <span data-testid="cpc-boundary-delta" className="text-amber-400 font-bold">
                {exploratoryRisk.formattedBoundaryDelta}
              </span>
            </div>
          </div>
        </div>

        <ElasticitySpectrumPanel
          formattedCeiling={formattedCeiling}
          formattedCautionThreshold={formattedCautionThreshold}
          formattedMaxObservedCPC={exploratoryRisk.formattedMaxObservedCPC}
        />
      </div>
    </div>
  );
};
