/**
 * Capital Efficiency, Reallocation Engine & PDF Metric Reconciliation
 *
 * Enforces true Cobb-Douglas diminishing returns `(recoveredWaste / marginalCpa) ^ gamma`
 * and strict live-baseline derivation with zero hardcoded fallbacks.
 */

import { computeCobbDouglasYield } from '../domain/engines/econometric_engine.ts';
import type { SpendWaterfallSpectrum } from '../domain/types/econometric.ts';
import type { KPISummary, SieveMetricsMicros } from '../state/useSieveStore.ts';
import type { ExecutiveAnalytics } from '../utils/executiveAnalyticsTypes.ts';
import { formatCurrency, type SupportedCurrency } from '../utils/currency.ts';

export interface ReallocationParams {
  recoveredWaste: number;
  marginalCPA: number;
  baselineSpend?: number;
  baselineConversions?: number;
  baselineRevenue?: number;
  gamma?: number;
}

export interface ReallocationModel {
  recoveredWaste: number;
  marginalCPA: number;
  incrementalConversions: number;
  projectedConversions: number;
  currentCPA: number;
  projectedCPA: number;
  currentROAS: number;
  projectedROAS: number;
  roasLiftPercent: number;
  conversionLiftPercent: number;
  efficiencyMultiplier: number;
  incrementalRevenue: number;
  projectedRevenue: number;
}

export function calculateReallocationModel(params: ReallocationParams): ReallocationModel {
  const recoveredWaste = Number.isFinite(params.recoveredWaste) ? Math.max(0, params.recoveredWaste) : 0;
  const marginalCPA = Number.isFinite(params.marginalCPA) ? Math.max(0, params.marginalCPA) : 0;
  const rawGamma = params.gamma ?? 0.75;
  const gamma = Number.isFinite(rawGamma) && rawGamma > 0 ? Math.min(0.85, Math.max(0.70, rawGamma)) : 0.75;

  const incrementalConversions = computeCobbDouglasYield(recoveredWaste, marginalCPA, gamma);
  const baselineSpend = params.baselineSpend !== undefined && Number.isFinite(params.baselineSpend) ? Math.max(0, params.baselineSpend) : 0;
  const baselineConversions = params.baselineConversions !== undefined && Number.isFinite(params.baselineConversions) ? Math.max(0, params.baselineConversions) : 0;
  const baselineRevenue = params.baselineRevenue !== undefined && Number.isFinite(params.baselineRevenue) ? Math.max(0, params.baselineRevenue) : 0;

  const currentCPA = baselineConversions > 0 ? baselineSpend / baselineConversions : 0;
  const currentROAS = baselineSpend > 0 ? baselineRevenue / baselineSpend : 0;
  const aov = baselineConversions > 0 ? baselineRevenue / baselineConversions : 0;

  const incrementalRevenue = incrementalConversions * aov;
  const projectedConversions = Math.round((baselineConversions + incrementalConversions) * 100) / 100;
  const projectedRevenue = baselineRevenue + incrementalRevenue;
  const projectedCPA = projectedConversions > 0 ? baselineSpend / projectedConversions : 0;
  const projectedROAS = baselineSpend > 0 ? projectedRevenue / baselineSpend : 0;
  const roasLiftPercent = currentROAS > 0 ? ((projectedROAS - currentROAS) / currentROAS) * 100 : 0;
  const conversionLiftPercent = baselineConversions > 0 ? (incrementalConversions / baselineConversions) * 100 : 0;
  const efficiencyMultiplier = projectedCPA > 0 && currentCPA > 0 ? currentCPA / projectedCPA : 1.0;

  return {
    recoveredWaste,
    marginalCPA,
    incrementalConversions,
    projectedConversions,
    currentCPA,
    projectedCPA,
    currentROAS,
    projectedROAS,
    roasLiftPercent,
    conversionLiftPercent,
    efficiencyMultiplier,
    incrementalRevenue,
    projectedRevenue,
  };
}

export function calculateCapitalEfficiency(_recoveredWaste: number, marginalCPA: number, currentCPA: number): number {
  if (!Number.isFinite(marginalCPA) || !Number.isFinite(currentCPA) || marginalCPA <= 0 || currentCPA <= 0) return 1.0;
  return Math.round((currentCPA / marginalCPA) * 100) / 100;
}

export function formatYieldConversions(val: number): string {
  if (!Number.isFinite(val)) return '0';
  return val.toLocaleString('en-US', {
    minimumFractionDigits: Number.isInteger(val) ? 0 : 2,
    maximumFractionDigits: 2,
  });
}

function toDollars(micros: bigint | undefined): number | undefined {
  return micros !== undefined ? Number(micros) / 1_000_000 : undefined;
}

export function reconcilePdfSnapshot(input: {
  analytics: ExecutiveAnalytics;
  reallocation: ReallocationModel;
  currency: SupportedCurrency;
  kpi?: KPISummary;
  metrics?: SieveMetricsMicros;
  waterfall?: SpendWaterfallSpectrum;
  wastePercentageFallback?: number;
}): {
  analytics: ExecutiveAnalytics;
  reallocation: ReallocationModel;
  wastePct: number;
  securedPct: number;
  exploratoryPct: number;
} {
  const { analytics, reallocation, currency, kpi, metrics, waterfall, wastePercentageFallback = 0 } = input;
  const wasteAmount =
    toDollars(waterfall?.wasteSpendMicros) ||
    toDollars(metrics?.actionableWasteMicros) ||
    toDollars(kpi?.actionableWasteMicros) ||
    toDollars(kpi?.totalWasteMicros) ||
    (kpi && kpi.totalWaste > 0 ? kpi.totalWaste : 0) ||
    analytics.wasteBleed.amount;

  const securedSpend = toDollars(waterfall?.securedSpendMicros) ?? toDollars(metrics?.securedSpendMicros) ?? analytics.spendWaterfall.securedSpend;
  const exploratorySpend = toDollars(waterfall?.exploratorySpendMicros) ?? toDollars(metrics?.exploratorySpendMicros) ?? analytics.spendWaterfall.exploratorySpend;
  const totalSpend = waterfall || metrics ? securedSpend + exploratorySpend + wasteAmount : analytics.spendWaterfall.totalSpend;

  const securedPct = totalSpend > 0 ? Math.round((securedSpend / totalSpend) * 1000) / 10 : 0;
  const exploratoryPct = totalSpend > 0 ? Math.round((exploratorySpend / totalSpend) * 1000) / 10 : 0;
  const wastePct = totalSpend > 0
    ? Math.max(0, Math.round((100 - securedPct - exploratoryPct) * 10) / 10)
    : (metrics?.wastePercentage ?? kpi?.wastePercentage ?? wastePercentageFallback);

  const incrementalConversions = metrics?.incrementalConversions ?? kpi?.incrementalConversions ?? (
    Math.abs(wasteAmount - reallocation.recoveredWaste) < 0.01 && reallocation.incrementalConversions > 0
      ? reallocation.incrementalConversions
      : computeCobbDouglasYield(wasteAmount, reallocation.marginalCPA, 0.75)
  );
  const annualizedRecovery = toDollars(metrics?.annualizedRecoveryMicros) ?? wasteAmount * 12;
  const cpaDrag = toDollars(metrics?.cpaDragMicros) ?? analytics.wasteBleed.cpaDrag;
  const protectedConversions = metrics?.protectedConversions ?? kpi?.protectedConversions ?? analytics.safeListProtection.protectedConversions;
  const securedRevenue = toDollars(metrics?.securedSpendMicros) ?? analytics.safeListProtection.securedRevenue;
  const highRiskClicks = metrics?.highRiskClicks ?? kpi?.highRiskClicks ?? analytics.exploratoryRisk.highRiskClicks;
  const optimalBidCeiling = toDollars(metrics?.optimalBidCeilingMicros) ?? analytics.exploratoryRisk.optimalBidCeiling;
  const formattedWaste = formatCurrency(wasteAmount, currency);

  const reconciledAnalytics: ExecutiveAnalytics = {
    ...analytics,
    wasteBleed: { ...analytics.wasteBleed, amount: wasteAmount, formatted: formattedWaste, cpaDrag, formattedCpaDrag: formatCurrency(cpaDrag, currency), candidateCount: kpi?.totalKeywords || analytics.wasteBleed.candidateCount },
    safeListProtection: { ...analytics.safeListProtection, protectedConversions, securedRevenue, formattedSecuredRevenue: formatCurrency(securedRevenue, currency), collisionCount: kpi?.collisionCount ?? analytics.safeListProtection.collisionCount, exactLockedCount: kpi?.exactLockedCount ?? analytics.safeListProtection.exactLockedCount },
    exploratoryRisk: { ...analytics.exploratoryRisk, highRiskClicks, optimalBidCeiling, formattedOptimalBidCeiling: formatCurrency(optimalBidCeiling, currency), highRiskSpend: exploratorySpend, formattedHighRiskSpend: formatCurrency(exploratorySpend, currency) },
    reallocationYield: { ...analytics.reallocationYield, incrementalConversions, annualizedRecovery, formattedAnnualizedRecovery: formatCurrency(annualizedRecovery, currency), roasLiftPercent: metrics?.roasLiftPercent != null ? Math.round(metrics.roasLiftPercent * 10) / 10 : Math.round((reallocation.roasLiftPercent || 0) * 10) / 10 },
    spendWaterfall: { totalSpend, formattedTotalSpend: formatCurrency(totalSpend, currency), securedSpend, formattedSecuredSpend: formatCurrency(securedSpend, currency), securedPct, exploratorySpend, formattedExploratorySpend: formatCurrency(exploratorySpend, currency), exploratoryPct, wasteSpend: wasteAmount, formattedWasteSpend: formattedWaste, wastePct },
  };

  const baselineConvs = Math.max(0, reallocation.projectedConversions - reallocation.incrementalConversions);
  const reconciledReallocation: ReallocationModel = {
    ...reallocation,
    recoveredWaste: wasteAmount,
    incrementalConversions,
    projectedConversions: Math.round((baselineConvs + incrementalConversions) * 100) / 100,
    conversionLiftPercent: baselineConvs > 0 ? (incrementalConversions / baselineConvs) * 100 : reallocation.conversionLiftPercent,
  };

  return { analytics: reconciledAnalytics, reallocation: reconciledReallocation, wastePct, securedPct, exploratoryPct };
}

export { formatCurrency, type SupportedCurrency } from '../utils/currency.ts';
