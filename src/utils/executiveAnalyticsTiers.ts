/**
 * Executive Analytics Tiers Computer
 * Implements individual metrics for Waste, Safe-List, Bid Elasticity, and Spend Waterfall.
 * Physical line ceiling: <= 250 lines.
 */

import type { PersistedNegativeKeyword } from '../workers/protocol.ts';
import type { SieveThresholds, KPISummary } from '../state/useSieveStore.ts';
import { type SupportedCurrency, formatCurrency } from './currency.ts';
import { calculateReallocationModel, attachAnalyticsSnapshotContext, type AccountBaseline } from '../reports/reallocation.ts';
import type { BaselineAccountMetrics } from '../domain/types/index.ts';
import {
  type WasteBleedMetrics,
  type SafeListProtectionMetrics,
  type ExploratoryRiskMetrics,
  type ReallocationYieldMetrics,
  type SpendWaterfallMetrics,
  calculateMedian,
} from './executiveAnalyticsTypes.ts';

export function calculateOptimalBidCeiling(
  targetCPA: number,
  cvr: number,
  convertingCPCs: number[] = [],
  currency: SupportedCurrency = '$'
): number {
  const safeTargetCPA = typeof targetCPA === 'number' && Number.isFinite(targetCPA) ? Math.max(0, targetCPA) : 0;
  if (safeTargetCPA <= 0) return 0;

  const safeCVR = typeof cvr === 'number' && Number.isFinite(cvr) && cvr > 0 ? cvr : 0.035;

  let ceiling = 0;
  const validConverting = convertingCPCs.filter((c) => typeof c === 'number' && Number.isFinite(c) && c > 0);

  if (validConverting.length > 0) {
    const maxConverting = Math.max(...validConverting);
    ceiling = Math.min(maxConverting * 1.1, safeTargetCPA * safeCVR * 1.25);
  } else {
    ceiling = safeTargetCPA * safeCVR * 1.15;
  }

  if (currency === '¥') {
    return Math.round(ceiling);
  }
  return Math.round(ceiling * 100) / 100;
}

export function computeExecutiveTiers(
  keywords: PersistedNegativeKeyword[],
  thresholds: SieveThresholds,
  kpi: KPISummary,
  currency: SupportedCurrency
): {
  wasteBleed: WasteBleedMetrics;
  safeListProtection: SafeListProtectionMetrics;
  exploratoryRisk: ExploratoryRiskMetrics;
  reallocationYield: ReallocationYieldMetrics;
  spendWaterfall: SpendWaterfallMetrics;
} {
  const targetCPA = typeof thresholds?.targetCPA === 'number' && Number.isFinite(thresholds.targetCPA) ? Math.max(0, thresholds.targetCPA) : 50;
  const totalWaste = typeof kpi?.totalWaste === 'number' && Number.isFinite(kpi.totalWaste) ? Math.max(0, kpi.totalWaste) : 0;
  const collisionCount = typeof kpi?.collisionCount === 'number' ? kpi.collisionCount : 0;
  const exactLockedCount = typeof kpi?.exactLockedCount === 'number' ? kpi.exactLockedCount : 0;

  const len = keywords.length;
  let rawTotalSpend = 0;
  let totalClicks = 0;
  let totalConversions = 0;
  let totalRevenue = 0;
  let maxObservedCPC = 0;
  const convertingCPCs: number[] = [];
  const nonConvertingCPCs: number[] = [];

  for (let i = 0; i < len; i++) {
    const k = keywords[i];
    const cost = typeof k.cost === 'number' && Number.isFinite(k.cost) ? Math.max(0, k.cost) : 0;
    const clicks = typeof k.clicks === 'number' && Number.isFinite(k.clicks) ? Math.max(0, k.clicks) : 0;
    const convs = typeof k.conversions === 'number' && Number.isFinite(k.conversions) ? Math.max(0, k.conversions) : 0;
    const revRaw = (k as { revenue?: number }).revenue;
    const rev = typeof revRaw === 'number' && Number.isFinite(revRaw) ? Math.max(0, revRaw) : 0;
    rawTotalSpend += cost;
    totalClicks += clicks;
    totalConversions += convs;
    totalRevenue += rev;

    if (clicks > 0) {
      const cpc = cost / clicks;
      if (Number.isFinite(cpc) && cpc > 0) {
        if (cpc > maxObservedCPC) maxObservedCPC = cpc;
        if (convs > 0) convertingCPCs.push(cpc);
        else nonConvertingCPCs.push(cpc);
      }
    }
  }

  const kpiExt = kpi as (KPISummary & { accountBaseline?: AccountBaseline; exploratoryClicks?: number; reallocationYieldConvs?: number; waterfallMicros?: { securedMicros: bigint | number; exploratoryMicros: bigint | number; wasteMicros: bigint | number; totalSpendMicros: bigint | number } }) | undefined;
  const baselineMetrics = (kpiExt?.accountBaseline ?? kpi?.baselineMetrics) as (Partial<BaselineAccountMetrics> & AccountBaseline & { total_conv_value_micros?: bigint | number }) | undefined;
  const effectiveTotalSpend = baselineMetrics?.totalSpendMicros !== undefined ? Number(baselineMetrics.totalSpendMicros) / 1e6 : (typeof baselineMetrics?.totalSpend === 'number' ? baselineMetrics.totalSpend : rawTotalSpend);
  const effectiveConvs = baselineMetrics?.totalConversionsMicros !== undefined ? Number(baselineMetrics.totalConversionsMicros) / 1e6 : (baselineMetrics?.totalConversions ?? totalConversions);
  const rawRevMicros = baselineMetrics?.totalConvValueMicros ?? baselineMetrics?.total_conv_value_micros ?? baselineMetrics?.totalRevenueMicros;
  const effectiveRev = rawRevMicros !== undefined && Number(rawRevMicros) > 0 ? Number(rawRevMicros) / 1e6 : (typeof baselineMetrics?.totalConvValue === 'number' ? baselineMetrics.totalConvValue : totalRevenue);
  const totalSpend = effectiveTotalSpend;
  const empiricalCVR = totalClicks > 0 && effectiveConvs > 0 ? effectiveConvs / totalClicks : 0;
  const baselineCVR = empiricalCVR > 0 ? Math.min(0.25, Math.max(0.01, empiricalCVR)) : 0.035;

  // Tier 1: Waste Bleed
  const dragRatioPercent = totalSpend > 0 ? Math.min(100, Math.round((totalWaste / totalSpend) * 1000) / 10) : 0;
  let cpaDrag = effectiveConvs > 0 ? Math.max(0, totalSpend / effectiveConvs - targetCPA) : totalWaste;
  cpaDrag = currency === '¥' ? Math.round(cpaDrag) : Math.round(cpaDrag * 100) / 100;

  // Tier 2: Safe-List Protection
  let protectedConversions = 0;
  for (let i = 0; i < len; i++) {
    const k = keywords[i];
    if (k.hasCollision || k.matchType === 'exact') {
      protectedConversions += typeof k.conversions === 'number' && Number.isFinite(k.conversions) ? k.conversions : 0;
    }
  }
  if (protectedConversions === 0 && collisionCount > 0) protectedConversions = collisionCount;

  let securedRevenue = totalRevenue > 0 ? totalRevenue : protectedConversions * (targetCPA * 3);
  securedRevenue = currency === '¥' ? Math.round(securedRevenue) : Math.round(securedRevenue * 100) / 100;

  // Tier 3: Exploratory Risk
  const optimalBidCeiling = calculateOptimalBidCeiling(targetCPA, baselineCVR, convertingCPCs, currency);
  const sampleFloor = Math.max(10, (thresholds?.minClicks || 5) * 2);
  let highRiskClicks = 0, highRiskSpend = 0;

  for (let i = 0; i < len; i++) {
    const k = keywords[i];
    const clicks = typeof k.clicks === 'number' && Number.isFinite(k.clicks) ? k.clicks : 0;
    const cost = typeof k.cost === 'number' && Number.isFinite(k.cost) ? k.cost : 0;
    const convs = typeof k.conversions === 'number' && Number.isFinite(k.conversions) ? k.conversions : 0;
    const cpc = clicks > 0 ? cost / clicks : 0;
    if (clicks > 0 && clicks < sampleFloor && (cpc >= optimalBidCeiling * 0.9 || convs <= 0)) {
      highRiskClicks += clicks;
      highRiskSpend += cost;
    }
  }
  if (typeof kpiExt?.exploratoryClicks === 'number') highRiskClicks = kpiExt.exploratoryClicks;
  else if (typeof kpi?.highRiskClicks === 'number' && kpi.highRiskClicks > 0 && len === 0) highRiskClicks = kpi.highRiskClicks;

  const roundedHighRiskSpend = currency === '¥' ? Math.round(highRiskSpend) : Math.round(highRiskSpend * 100) / 100;
  const elasticityZone: 'efficient' | 'diminishing' | 'negative' = maxObservedCPC > optimalBidCeiling * 1.5 ? 'negative' : maxObservedCPC > optimalBidCeiling ? 'diminishing' : 'efficient';
  const roundedMaxCPC = currency === '¥' ? Math.round(maxObservedCPC) : Math.round(maxObservedCPC * 100) / 100;

  // Tier 4: Reallocation (True Cobb-Douglas & live baselines)
  const reallocation = calculateReallocationModel({
    recoveredWaste: totalWaste,
    marginalCPA: targetCPA,
    baselineSpend: totalSpend,
    baselineConversions: effectiveConvs,
    baselineRevenue: effectiveRev,
  });
  const incrementalConversions = kpiExt?.reallocationYieldConvs ?? kpi?.incrementalConversions ?? reallocation.incrementalConversions;
  const annualizedRecovery = currency === '¥' ? Math.round(totalWaste * 12) : Math.round(totalWaste * 12 * 100) / 100;

  // Single-source Spend Waterfall (reads canonical micros if present, otherwise mirrors Rust/store micro-partition)
  let wasteSpendMicros = 0n, exploratorySpendMicros = 0n, totalSpendMicros = 0n;
  const wfOverride = kpiExt?.waterfallMicros;
  if (wfOverride && Number(wfOverride.totalSpendMicros) > 0) {
    totalSpendMicros = BigInt(Math.round(Number(wfOverride.totalSpendMicros)));
    wasteSpendMicros = BigInt(Math.round(Number(wfOverride.wasteMicros)));
    exploratorySpendMicros = BigInt(Math.round(Number(wfOverride.exploratoryMicros)));
  } else if (kpi?.totalSpendMicros !== undefined && kpi.totalSpendMicros > 0n) {
    totalSpendMicros = kpi.totalSpendMicros;
    wasteSpendMicros = kpi.totalWasteMicros ?? BigInt(Math.round(totalWaste * 1e6));
    exploratorySpendMicros = kpi.exploratorySpendMicros ?? BigInt(Math.round(roundedHighRiskSpend * 1e6));
  } else {
    const targetCpaMicros = BigInt(Math.round(targetCPA * 1_000_000));
    const storeCeilingMicros = empiricalCVR > 0 && targetCpaMicros > 0n ? BigInt(Math.round(empiricalCVR * Number(targetCpaMicros))) : 0n;
    for (let i = 0; i < len; i++) {
      const k = keywords[i];
      const costMicros = BigInt(Math.round((typeof k.cost === 'number' && Number.isFinite(k.cost) ? Math.max(0, k.cost) : (typeof k.marginalWaste === 'number' && Number.isFinite(k.marginalWaste) ? Math.max(0, k.marginalWaste) : 0)) * 1_000_000));
      const convs = typeof k.conversions === 'number' && Number.isFinite(k.conversions) ? Math.max(0, k.conversions) : 0;
      const clicks = typeof k.clicks === 'number' && Number.isFinite(k.clicks) ? Math.max(0, Math.round(k.clicks)) : 0;
      totalSpendMicros += costMicros;
      if (convs > 0) {
        if (targetCpaMicros > 0n) {
          const allow = BigInt(Math.round(convs * Number(targetCpaMicros)));
          if (costMicros > allow) wasteSpendMicros += (costMicros - allow);
        }
        continue;
      }
      const conf = k.confidenceScore ?? (clicks > 0 ? 1 - 3.8416 / (clicks + 3.8416) : 0);
      const isConfirmed = conf >= 0.90 && costMicros >= targetCpaMicros;
      const isLowSample = (clicks > 0 && clicks < sampleFloor) || (targetCpaMicros > 0n && costMicros < targetCpaMicros);
      const avgCpcMicros = clicks > 0 ? costMicros / BigInt(clicks) : 0n;
      const isExp = !isConfirmed && (isLowSample || conf <= 0.85 || (storeCeilingMicros > 0n && avgCpcMicros >= storeCeilingMicros));
      if (isExp) exploratorySpendMicros += costMicros;
      else if (!k.hasCollision) wasteSpendMicros += costMicros;
    }
  }
  const securedSpendMicros = totalSpendMicros >= (wasteSpendMicros + exploratorySpendMicros) ? (totalSpendMicros - wasteSpendMicros - exploratorySpendMicros) : 0n;
  const r2 = (v: number) => (currency === '¥' ? Math.round(v) : Math.round(v * 100) / 100);
  const wasteSpend = rawTotalSpend === 0 && totalSpendMicros === 0n && totalWaste > 0 ? r2(totalWaste) : r2(Number(wasteSpendMicros) / 1e6);
  const exploratorySpend = rawTotalSpend === 0 && totalSpendMicros === 0n && totalWaste > 0 ? roundedHighRiskSpend : r2(Number(exploratorySpendMicros) / 1e6);
  const safeTotalSpend = totalSpendMicros > 0n ? r2(Number(totalSpendMicros) / 1e6) : r2(totalSpend);
  const securedSpend = safeTotalSpend > 0 ? Math.max(0, r2(safeTotalSpend - wasteSpend - exploratorySpend)) : r2(Number(securedSpendMicros) / 1e6);

  const convertingMedianCPC = calculateMedian(convertingCPCs), nonConvertingMedianCPC = calculateMedian(nonConvertingCPCs);
  const boundaryDelta = Math.max(0, convertingMedianCPC - nonConvertingMedianCPC);
  const roundedConvertingMedian = currency === '¥' ? Math.round(convertingMedianCPC) : Math.round(convertingMedianCPC * 100) / 100;
  const roundedNonConvertingMedian = currency === '¥' ? Math.round(nonConvertingMedianCPC) : Math.round(nonConvertingMedianCPC * 100) / 100;
  const roundedBoundaryDelta = currency === '¥' ? Math.round(boundaryDelta) : Math.round(boundaryDelta * 100) / 100;

  const finalTotalSpend = r2(securedSpend + exploratorySpend + wasteSpend);
  const protectedConflictsCount = keywords.filter((k) => k.hasCollision).slice(0, 6).length;
  const resolvedExactLockedCount = protectedConflictsCount > 0 ? protectedConflictsCount : exactLockedCount;
  const result = {
    wasteBleed: {
      amount: totalWaste, formatted: formatCurrency(totalWaste, currency),
      cpaDrag, formattedCpaDrag: formatCurrency(cpaDrag, currency), dragRatioPercent, candidateCount: kpi?.totalKeywords || 0,
    },
    safeListProtection: {
      protectedConversions, securedRevenue, formattedSecuredRevenue: formatCurrency(securedRevenue, currency), collisionCount, exactLockedCount: resolvedExactLockedCount,
    },
    exploratoryRisk: {
      highRiskClicks, highRiskSpend: roundedHighRiskSpend, formattedHighRiskSpend: formatCurrency(roundedHighRiskSpend, currency),
      optimalBidCeiling, formattedOptimalBidCeiling: formatCurrency(optimalBidCeiling, currency), elasticityZone,
      maxObservedCPC: roundedMaxCPC, formattedMaxObservedCPC: formatCurrency(roundedMaxCPC, currency), baselineCVR,
      convertingMedianCPC: roundedConvertingMedian, formattedConvertingMedianCPC: formatCurrency(roundedConvertingMedian, currency),
      nonConvertingMedianCPC: roundedNonConvertingMedian, formattedNonConvertingMedianCPC: formatCurrency(roundedNonConvertingMedian, currency),
      boundaryDelta: roundedBoundaryDelta, formattedBoundaryDelta: formatCurrency(roundedBoundaryDelta, currency),
    },
    reallocationYield: {
      incrementalConversions, annualizedRecovery, formattedAnnualizedRecovery: formatCurrency(annualizedRecovery, currency),
      roasLiftPercent: Math.round(reallocation.roasLiftPercent * 10) / 10, efficiencyMultiplier: Math.round(reallocation.efficiencyMultiplier * 100) / 100,
    },
    spendWaterfall: {
      totalSpend: finalTotalSpend, formattedTotalSpend: formatCurrency(finalTotalSpend, currency), securedSpend, formattedSecuredSpend: formatCurrency(securedSpend, currency),
      securedPct: finalTotalSpend > 0 ? Math.round((securedSpend / finalTotalSpend) * 1000) / 10 : 0, exploratorySpend, formattedExploratorySpend: formatCurrency(exploratorySpend, currency),
      exploratoryPct: finalTotalSpend > 0 ? Math.round((exploratorySpend / finalTotalSpend) * 1000) / 10 : 0, wasteSpend, formattedWasteSpend: formatCurrency(wasteSpend, currency),
      wastePct: finalTotalSpend > 0 ? Math.round((wasteSpend / finalTotalSpend) * 1000) / 10 : 0,
    },
  };
  attachAnalyticsSnapshotContext(result, { kpi, accountBaseline: baselineMetrics, protectedConflictsCount });
  return result;
}
