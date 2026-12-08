/**
 * Marginal Elasticity Spectrum & Zone Legend Sub-component for BidElasticityProbe.
 * Line ceiling: <= 150 lines.
 */
import React from 'react';
import { Info } from 'lucide-react';

export interface ElasticitySpectrumPanelProps {
  formattedCeiling: string;
  formattedCautionThreshold: string;
  formattedMaxObservedCPC: string;
}

export const ElasticitySpectrumPanel: React.FC<ElasticitySpectrumPanelProps> = ({
  formattedCeiling,
  formattedCautionThreshold,
  formattedMaxObservedCPC,
}) => {
  const zones = [
    {
      label: 'Profitable Zone',
      range: `<= ${formattedCeiling}`,
      caption: 'High conversion elasticity',
      border: 'border-emerald-500/20',
      text: 'text-emerald-400',
      dot: 'bg-emerald-500',
    },
    {
      label: 'Diminishing Yield',
      range: `${formattedCeiling} - ${formattedCautionThreshold}`,
      caption: 'Plateauing conversions',
      border: 'border-amber-500/20',
      text: 'text-amber-400',
      dot: 'bg-amber-500',
    },
    {
      label: 'Dead Zone',
      range: `> ${formattedCautionThreshold}`,
      caption: '100% CPA drag waste',
      border: 'border-rose-500/20',
      text: 'text-rose-400',
      dot: 'bg-rose-500',
    },
  ];

  return (
    <div className="lg:col-span-7 flex flex-col gap-3">
      <div className="flex items-center justify-between text-xs">
        <span className="font-medium text-zinc-300 flex items-center gap-1.5">
          <Info className="w-3.5 h-3.5 text-zinc-500" />
          Marginal Elasticity Spectrum
        </span>
        <span className="font-mono tabular-nums text-zinc-400 text-xs">
          Max Observed CPC: <span className="text-zinc-200 font-semibold">{formattedMaxObservedCPC}</span>
        </span>
      </div>

      <div
        data-testid="elasticity-spectrum-bar"
        className="w-full h-4 rounded-full overflow-hidden flex bg-zinc-800 p-0.5 gap-0.5"
        role="progressbar"
        aria-label="Bid Elasticity Zones"
      >
        <div
          className="bg-emerald-500/80 hover:bg-emerald-500 transition-all duration-300 rounded-l-full relative group"
          style={{ width: '45%' }}
          title={`Efficient Zone: <= ${formattedCeiling}`}
        />
        <div
          className="bg-amber-500/80 hover:bg-amber-500 transition-all duration-300 relative group"
          style={{ width: '30%' }}
          title={`Diminishing Return Zone: ${formattedCeiling} - ${formattedCautionThreshold}`}
        />
        <div
          className="bg-rose-500/80 hover:bg-rose-500 transition-all duration-300 rounded-r-full relative group"
          style={{ width: '25%' }}
          title={`Dead Zone: > ${formattedCautionThreshold}`}
        />
      </div>

      <div className="grid grid-cols-3 gap-2 mt-1">
        {zones.map((z) => (
          <div key={z.label} className={`bg-zinc-950/30 p-2.5 rounded-lg border ${z.border}`}>
            <div className={`flex items-center gap-1.5 ${z.text} text-xs font-semibold`}>
              <span className={`w-2 h-2 rounded-full ${z.dot}`} />
              <span>{z.label}</span>
            </div>
            <div className="text-xs font-mono tabular-nums text-zinc-300 mt-1">{z.range}</div>
            <div className="text-xs text-zinc-500 mt-0.5">{z.caption}</div>
          </div>
        ))}
      </div>
    </div>
  );
};
