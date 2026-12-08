/**
 * Real-Time Threshold Recalculation Controls
 * Live non-blocking throttled slider controls for statistical confidence,
 * CPA drag targets, marginal waste boundaries, and click thresholds.
 * Line ceiling: <= 150 lines.
 */
import React, { useCallback, useRef, useState, useEffect } from 'react';
import { Sliders, Percent, Target, MousePointerClick } from 'lucide-react';
import { useSieveStore, type SieveThresholds } from '../../state/useSieveStore.ts';
import { formatCurrency } from '../../utils/currency.ts';
import type { SieveWorkerPool } from '../../workers/worker_pool.ts';

export interface ThresholdControlsProps {
  workerPool?: SieveWorkerPool;
  className?: string;
}

export const ThresholdControls: React.FC<ThresholdControlsProps> = ({ workerPool, className = '' }) => {
  const { thresholds, updateThresholds, currency } = useSieveStore();

  const [localConfidence, setLocalConfidence] = useState<number>(() => thresholds.confidenceScore ?? 0.8);
  const [localWaste, setLocalWaste] = useState<number>(() => thresholds.maxMarginalWaste ?? 100000);
  const [localCPA, setLocalCPA] = useState<number>(() => thresholds.targetCPA ?? 50);
  const [localClicks, setLocalClicks] = useState<number>(() => thresholds.minClicks ?? 5);

  const pendingUpdates = useRef<Partial<SieveThresholds>>({});
  const debounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!debounceTimer.current) {
      setLocalConfidence(thresholds.confidenceScore ?? 0.8);
      setLocalWaste(thresholds.maxMarginalWaste ?? 100000);
      setLocalCPA(thresholds.targetCPA ?? 50);
      setLocalClicks(thresholds.minClicks ?? 5);
    }
  }, [thresholds.confidenceScore, thresholds.maxMarginalWaste, thresholds.targetCPA, thresholds.minClicks]);

  useEffect(() => () => {
    if (debounceTimer.current) {
      clearTimeout(debounceTimer.current);
      debounceTimer.current = null;
    }
  }, []);

  const dispatchWorkerRecalculation = useCallback((t: SieveThresholds) => {
    if (!workerPool) return;
    workerPool.execute({
      type: 'REFILTER_THRESHOLDS',
      requestId: `recalc_${Date.now()}`,
      minClicks: t.minClicks,
      confidenceThreshold: t.confidenceScore ?? t.minConfidence ?? 0.8,
      targetCPA: t.targetCPA,
    }).catch(() => {});
  }, [workerPool]);

  const scheduleDebouncedCommit = useCallback((updates: Partial<SieveThresholds>) => {
    Object.assign(pendingUpdates.current, updates);
    if (debounceTimer.current) clearTimeout(debounceTimer.current);
    debounceTimer.current = setTimeout(() => {
      debounceTimer.current = null;
      const batched = { ...pendingUpdates.current };
      pendingUpdates.current = {};
      updateThresholds(batched);
      const nextThresholds = { ...useSieveStore.getState().thresholds, ...batched };
      dispatchWorkerRecalculation(nextThresholds);
    }, 5);
  }, [updateThresholds, dispatchWorkerRecalculation]);

  const sliders = [
    {
      id: 'confidence-slider', label: 'Confidence Threshold', min: '0.5', max: '0.99', step: '0.01',
      value: localConfidence, minLabel: '50% (Exploratory)', maxLabel: '99% (Strict)',
      readout: `${Math.round(localConfidence * 100)}%`,
      readoutClass: 'text-indigo-400 min-w-10',
      sliderClass: 'accent-indigo-500 focus-visible:ring-indigo-500',
      icon: <Percent className="w-3.5 h-3.5 text-indigo-400" />,
      onChange: (raw: string) => { const v = parseFloat(raw); setLocalConfidence(v); scheduleDebouncedCommit({ confidenceScore: v }); },
    },
    {
      id: 'waste-slider', label: 'Max Marginal Waste', min: '50', max: '10000', step: '50',
      value: localWaste, minLabel: formatCurrency(50, currency, true), maxLabel: formatCurrency(10000, currency, true),
      readout: formatCurrency(localWaste, currency, true),
      readoutClass: 'text-rose-400 min-w-16',
      sliderClass: 'accent-rose-500 focus-visible:ring-rose-500',
      icon: <span className="w-3.5 h-3.5 flex items-center justify-center font-bold text-xs text-rose-400 font-mono select-none">{currency}</span>,
      onChange: (raw: string) => { const v = parseFloat(raw); setLocalWaste(v); scheduleDebouncedCommit({ maxMarginalWaste: v }); },
    },
    {
      id: 'cpa-slider', label: 'Target Account CPA', min: '10', max: '300', step: '5',
      value: localCPA, minLabel: formatCurrency(10, currency, true), maxLabel: formatCurrency(300, currency, true),
      readout: formatCurrency(localCPA, currency, true),
      readoutClass: 'text-emerald-400 min-w-10',
      sliderClass: 'accent-emerald-500 focus-visible:ring-emerald-500',
      icon: <Target className="w-3.5 h-3.5 text-emerald-400" />,
      onChange: (raw: string) => { const v = parseFloat(raw); setLocalCPA(v); scheduleDebouncedCommit({ targetCPA: v }); },
    },
    {
      id: 'clicks-slider', label: 'Min Non-Converting Clicks', min: '1', max: '50', step: '1',
      value: localClicks, minLabel: '1', maxLabel: '50',
      readout: `${localClicks} clicks`,
      readoutClass: 'text-amber-400 min-w-16',
      sliderClass: 'accent-amber-500 focus-visible:ring-amber-500',
      icon: <MousePointerClick className="w-3.5 h-3.5 text-amber-400" />,
      onChange: (raw: string) => { const v = parseInt(raw, 10); setLocalClicks(v); scheduleDebouncedCommit({ minClicks: v }); },
    },
  ];

  return (
    <div
      data-testid="threshold-controls"
      className={`p-5 rounded-xl bg-zinc-900/70 border border-zinc-800 shadow-lg backdrop-blur-md transition-all duration-150 ease-out ${className}`}
    >
      <div className="flex items-center justify-between pb-4 mb-4 border-b border-zinc-800">
        <div className="flex items-center gap-2">
          <div className="p-1.5 rounded-lg bg-emerald-500/10 text-emerald-400"><Sliders className="w-4 h-4" /></div>
          <div>
            <h3 className="text-sm font-semibold text-zinc-100">Threshold Controls</h3>
            <p className="text-xs text-zinc-400">Live WASM pointer re-evaluations under &lt; 10ms</p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {sliders.map((s) => (
          <div key={s.id} className="flex flex-col gap-2 p-3 rounded-lg bg-zinc-950/40 border border-zinc-800/60 transition-all duration-150 ease-out hover:border-zinc-700/60">
            <div className="flex items-center justify-between text-xs">
              <label htmlFor={s.id} className="flex items-center gap-1.5 font-medium text-zinc-300">
                {s.icon}
                <span>{s.label}</span>
              </label>
              <span className={`font-mono tabular-nums font-semibold text-right ${s.readoutClass}`}>{s.readout}</span>
            </div>
            <input
              id={s.id} type="range" aria-label={s.label} min={s.min} max={s.max} step={s.step}
              value={s.value} onChange={(e) => s.onChange(e.target.value)}
              className={`w-full h-1.5 bg-zinc-800 rounded-lg appearance-none cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-950 transition-all duration-150 ease-out ${s.sliderClass}`}
            />
            <div className="flex justify-between text-xs text-zinc-500 font-mono tabular-nums">
              <span>{s.minLabel}</span>
              <span>{s.maxLabel}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
