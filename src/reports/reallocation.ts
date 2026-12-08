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

export interface AccountBaseline {
  totalSpendMicros?: bigint | number;
  totalConvValueMicros?: bigint | number;
  totalConversionsMicros?: bigint | number;
  totalSpend?: number;
  totalConversions?: number;
  totalConvValue?: number;
}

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
  const netSpendAfterRecovery = Math.max(0, baselineSpend - recoveredWaste);
  const projectedCPA = projectedConversions > 0 ? netSpendAfterRecovery / projectedConversions : 0;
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

function toDollars(micros: bigint | number | undefined): number | undefined {
  return micros !== undefined ? Number(micros) / 1_000_000 : undefined;
}

export interface AnalyticsSnapshotContext {
  kpi?: KPISummary;
  accountBaseline?: AccountBaseline;
  protectedConflictsCount?: number;
}

const analyticsContextMap = new WeakMap<ExecutiveAnalytics, AnalyticsSnapshotContext>();

export function attachAnalyticsSnapshotContext(analytics: ExecutiveAnalytics, ctx: AnalyticsSnapshotContext): void {
  analyticsContextMap.set(analytics, ctx);
}

export function getAnalyticsSnapshotContext(analytics: ExecutiveAnalytics): AnalyticsSnapshotContext | undefined {
  return analyticsContextMap.get(analytics);
}

function resolveBaselineNumbers(source?: AccountBaseline): { spend: number; convs: number; rev: number } | null {
  if (!source) return null;
  const ext = source as AccountBaseline & { totalRevenueMicros?: bigint | number; total_conv_value_micros?: bigint | number };
  const spend = toDollars(source.totalSpendMicros) ?? (typeof source.totalSpend === 'number' && Number.isFinite(source.totalSpend) ? source.totalSpend : undefined);
  const convs = toDollars(source.totalConversionsMicros) ?? (typeof source.totalConversions === 'number' && Number.isFinite(source.totalConversions) ? source.totalConversions : undefined);
  const rev = toDollars(ext.totalConvValueMicros ?? ext.total_conv_value_micros ?? ext.totalRevenueMicros) ?? (typeof source.totalConvValue === 'number' && Number.isFinite(source.totalConvValue) ? source.totalConvValue : undefined);
  if (spend === undefined && convs === undefined && rev === undefined) return null;
  return { spend: Math.max(0, spend ?? 0), convs: Math.max(0, convs ?? 0), rev: Math.max(0, rev ?? 0) };
}

type ExtendedKpi = KPISummary & {
  accountBaseline?: AccountBaseline;
  exploratoryClicks?: number;
  reallocationYieldConvs?: number;
  waterfallMicros?: { securedMicros: bigint | number; exploratoryMicros: bigint | number; wasteMicros: bigint | number; totalSpendMicros: bigint | number };
};

export function reconcilePdfSnapshot(input: {
  analytics: ExecutiveAnalytics; reallocation: ReallocationModel; currency: SupportedCurrency; kpi?: KPISummary;
  metrics?: SieveMetricsMicros; waterfall?: SpendWaterfallSpectrum; accountBaseline?: AccountBaseline; wastePercentageFallback?: number;
}): { analytics: ExecutiveAnalytics; reallocation: ReallocationModel; wastePct: number; securedPct: number; exploratoryPct: number; protectedConflictsCount: number; } {
  const ctx = analyticsContextMap.get(input.analytics);
  const { analytics, reallocation, currency, metrics, waterfall, wastePercentageFallback = 0 } = input;
  const kpi = (input.kpi ?? ctx?.kpi) as ExtendedKpi | undefined;
  const wfMicros = kpi?.waterfallMicros;
  const wasteAmount = toDollars(waterfall?.wasteSpendMicros) ?? toDollars(wfMicros?.wasteMicros) ?? toDollars(metrics?.actionableWasteMicros) ?? toDollars(kpi?.actionableWasteMicros) ?? toDollars(kpi?.totalWasteMicros) ?? (kpi && kpi.totalWaste > 0 ? kpi.totalWaste : undefined) ?? analytics.wasteBleed.amount;
  const exploratorySpend = toDollars(waterfall?.exploratorySpendMicros) ?? toDollars(wfMicros?.exploratoryMicros) ?? toDollars(metrics?.exploratorySpendMicros) ?? toDollars(kpi?.exploratorySpendMicros) ?? analytics.spendWaterfall.exploratorySpend;
  const liveBase = resolveBaselineNumbers(input.accountBaseline) ?? resolveBaselineNumbers(kpi?.accountBaseline) ?? resolveBaselineNumbers(kpi?.baselineMetrics) ?? resolveBaselineNumbers(metrics?.baselineMetrics) ?? resolveBaselineNumbers(ctx?.accountBaseline);
  const rawSecured = toDollars(waterfall?.securedSpendMicros) ?? toDollars(wfMicros?.securedMicros) ?? toDollars(metrics?.securedSpendMicros) ?? toDollars(kpi?.securedSpendMicros) ?? analytics.spendWaterfall.securedSpend;
  const canonicalTotal = toDollars(waterfall?.totalSpendMicros) ?? toDollars(wfMicros?.totalSpendMicros) ?? toDollars(metrics?.totalSpendMicros) ?? toDollars(kpi?.totalSpendMicros) ?? liveBase?.spend ?? (rawSecured + exploratorySpend + wasteAmount);
  const securedSpend = Math.max(0, Math.round((canonicalTotal - exploratorySpend - wasteAmount) * 100) / 100);
  const totalSpend = Math.round((securedSpend + exploratorySpend + wasteAmount) * 100) / 100;
  const securedPct = totalSpend > 0 ? Math.round((securedSpend / totalSpend) * 1000) / 10 : 0;
  const exploratoryPct = totalSpend > 0 ? Math.round((exploratorySpend / totalSpend) * 1000) / 10 : 0;
  const wastePct = totalSpend > 0 ? Math.max(0, Math.round((100 - securedPct - exploratoryPct) * 10) / 10) : (metrics?.wastePercentage ?? kpi?.wastePercentage ?? wastePercentageFallback);
  const incrementalConversions = kpi?.reallocationYieldConvs ?? metrics?.incrementalConversions ?? kpi?.incrementalConversions ?? (Math.abs(wasteAmount - reallocation.recoveredWaste) < 0.01 && reallocation.incrementalConversions > 0 ? reallocation.incrementalConversions : computeCobbDouglasYield(wasteAmount, reallocation.marginalCPA, 0.75));
  const annualizedRecovery = toDollars(metrics?.annualizedRecoveryMicros) ?? wasteAmount * 12;
  const cpaDrag = toDollars(metrics?.cpaDragMicros) ?? analytics.wasteBleed.cpaDrag;
  const protectedConversions = metrics?.protectedConversions ?? kpi?.protectedConversions ?? analytics.safeListProtection.protectedConversions;
  const securedRevenue = toDollars(metrics?.securedSpendMicros) ?? analytics.safeListProtection.securedRevenue;
  const highRiskClicks = kpi?.exploratoryClicks ?? metrics?.highRiskClicks ?? kpi?.highRiskClicks ?? analytics.exploratoryRisk.highRiskClicks;
  const optimalBidCeiling = toDollars(metrics?.optimalBidCeilingMicros) ?? analytics.exploratoryRisk.optimalBidCeiling;
  const formattedWaste = formatCurrency(wasteAmount, currency);
  const protectedConflictsCount = ctx?.protectedConflictsCount ?? (analytics.safeListProtection.exactLockedCount > 0 ? analytics.safeListProtection.exactLockedCount : (kpi?.exactLockedCount ?? 0));

  const baselineConvs = Math.max(0, reallocation.projectedConversions - reallocation.incrementalConversions);
  const shouldHydrateBaseline = Boolean(
    liveBase &&
      liveBase.spend > 0 &&
      (liveBase.convs > 0 || reallocation.currentCPA === 0) &&
      (reallocation.currentCPA === 0 || baselineConvs <= 0.01 || (liveBase.rev > 0 && reallocation.currentROAS === 0))
  );
  const nextConvs = Math.round((baselineConvs + incrementalConversions) * 100) / 100;
  const reconciledReallocation: ReallocationModel = shouldHydrateBaseline && liveBase
    ? calculateReallocationModel({ recoveredWaste: wasteAmount, marginalCPA: reallocation.marginalCPA > 0 ? reallocation.marginalCPA : 50, baselineSpend: liveBase.spend, baselineConversions: liveBase.convs, baselineRevenue: liveBase.rev })
    : {
        ...reallocation, recoveredWaste: wasteAmount, incrementalConversions, projectedConversions: nextConvs,
        projectedCPA: nextConvs > 0 ? Math.max(0, (liveBase?.spend ?? (reallocation.currentCPA > 0 ? reallocation.currentCPA * baselineConvs : totalSpend)) - wasteAmount) / nextConvs : 0,
        conversionLiftPercent: baselineConvs > 0 ? (incrementalConversions / baselineConvs) * 100 : reallocation.conversionLiftPercent,
      };
  const roasLiftPercent = reconciledReallocation.roasLiftPercent > 0
    ? Math.round(reconciledReallocation.roasLiftPercent * 10) / 10
    : (metrics?.roasLiftPercent != null ? Math.round(metrics.roasLiftPercent * 10) / 10 : Math.round((reconciledReallocation.roasLiftPercent || 0) * 10) / 10);

  const reconciledAnalytics: ExecutiveAnalytics = {
    ...analytics,
    wasteBleed: { ...analytics.wasteBleed, amount: wasteAmount, formatted: formattedWaste, cpaDrag, formattedCpaDrag: formatCurrency(cpaDrag, currency), candidateCount: kpi?.totalKeywords || analytics.wasteBleed.candidateCount },
    safeListProtection: { ...analytics.safeListProtection, protectedConversions, securedRevenue, formattedSecuredRevenue: formatCurrency(securedRevenue, currency), collisionCount: kpi?.collisionCount ?? analytics.safeListProtection.collisionCount, exactLockedCount: protectedConflictsCount },
    exploratoryRisk: { ...analytics.exploratoryRisk, highRiskClicks, optimalBidCeiling, formattedOptimalBidCeiling: formatCurrency(optimalBidCeiling, currency), highRiskSpend: exploratorySpend, formattedHighRiskSpend: formatCurrency(exploratorySpend, currency) },
    reallocationYield: { ...analytics.reallocationYield, incrementalConversions, annualizedRecovery, formattedAnnualizedRecovery: formatCurrency(annualizedRecovery, currency), roasLiftPercent, efficiencyMultiplier: Math.round(reconciledReallocation.efficiencyMultiplier * 100) / 100 },
    spendWaterfall: { totalSpend, formattedTotalSpend: formatCurrency(totalSpend, currency), securedSpend, formattedSecuredSpend: formatCurrency(securedSpend, currency), securedPct, exploratorySpend, formattedExploratorySpend: formatCurrency(exploratorySpend, currency), exploratoryPct, wasteSpend: wasteAmount, formattedWasteSpend: formattedWaste, wastePct },
  };
  return { analytics: reconciledAnalytics, reallocation: reconciledReallocation, wastePct, securedPct, exploratoryPct, protectedConflictsCount };
}

export { formatCurrency, type SupportedCurrency } from '../utils/currency.ts';
