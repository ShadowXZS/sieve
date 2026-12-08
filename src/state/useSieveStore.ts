/**
 * Sieve Reactive UI State Store (Zustand)
 * Manages keyword datasets, deterministic 7-state lifecycle, thresholds, and micro-unit metrics.
 */
import { create } from 'zustand';
import type { PersistedNegativeKeyword, FragmentedLongTailResult, MatchTypeDilutionResult } from '../workers/protocol.ts';
import { type SupportedCurrency, SUPPORTED_CURRENCIES, DEFAULT_CURRENCY, detectCurrencyFromData } from '../utils/currency.ts';
import {
  type BaselineAccountMetrics, type CurrencyMicros, type SearchTermRecord, type SpendWaterfallSpectrum,
  type ConvexReallocationYield, type BidElasticitySpectrum, type PlatformMatchType, type ClickCount,
  type ImpressionCount, type QueryString, type IngestionLifecycleState, type IngestionLifecycleStatus,
  type SessionId, toCurrencyMicros,
} from '../domain/types/index.ts';
import { EconometricEngine } from '../domain/engines/econometric_engine.ts';
import { ConversionShieldEngine } from '../domain/engines/shield_engine.ts';
import { aggregateKeywordsByNormalizedQuery, normalizeQueryKey } from '../utils/executiveAnalytics.ts';
import { ensureTablesRegistered } from '../analytics/duckdb_adapter.ts';
import type { AccountBaseline } from '../reports/reallocation.ts';

export type { SupportedCurrency, FragmentedLongTailResult, MatchTypeDilutionResult };
export { SUPPORTED_CURRENCIES, DEFAULT_CURRENCY };

export interface SieveThresholds { confidenceScore?: number; maxMarginalWaste?: number; minClicks: number; targetCPA: number; minSpend?: number; minConfidence?: number; }
export interface KPISummary {
  totalKeywords: number; totalWaste: number; collisionCount: number; avgConfidence: number; exactLockedCount: number;
  totalWasteMicros?: CurrencyMicros; actionableWasteMicros?: CurrencyMicros; totalSpendMicros?: CurrencyMicros; securedSpendMicros?: CurrencyMicros;
  exploratorySpendMicros?: CurrencyMicros; filterMatchedVolumeMicros?: CurrencyMicros; protectedConversions?: number; highRiskClicks?: number;
  incrementalConversions?: number; projectedConversions?: number; roasLiftPercent?: number; annualizedRecoveryMicros?: CurrencyMicros;
  optimalBidCeilingMicros?: CurrencyMicros; wastePercentage?: number; processedRows?: number; baselineMetrics?: BaselineAccountMetrics;
  accountBaseline?: AccountBaseline; exploratoryClicks?: number; reallocationYieldConvs?: number;
}
export interface SqlQueryResult { columns: string[]; rows: Array<Record<string, unknown>>; rowCount: number; executionTimeMs: number; query: string; }
export interface IngestedFileInfo { name: string; size: number; recordsCount?: number; }
export interface SieveMetricsMicros {
  totalSpendMicros: CurrencyMicros; wasteSpendMicros: CurrencyMicros; securedSpendMicros: CurrencyMicros; exploratorySpendMicros: CurrencyMicros;
  actionableWasteMicros: CurrencyMicros; filterMatchedVolumeMicros: CurrencyMicros; protectedConversions: number; highRiskClicks: number;
  incrementalConversions: number; projectedConversions: number; annualizedRecoveryMicros: CurrencyMicros; optimalBidCeilingMicros: CurrencyMicros;
  roasLiftPercent: number; wastePercentage: number; cpaDragMicros: CurrencyMicros; exactLockedCount: number; baselineMetrics?: BaselineAccountMetrics;
  securedPct?: number; exploratoryPct?: number; wastePct?: number; accountBaseline?: AccountBaseline;
}
export interface ParseSuccessPayload {
  records: PersistedNegativeKeyword[]; summary?: Partial<KPISummary>; currency?: SupportedCurrency; sessionId?: SessionId | string;
}
export interface SieveState {
  keywords: PersistedNegativeKeyword[]; filteredKeywords: PersistedNegativeKeyword[]; records: PersistedNegativeKeyword[]; filteredRecords: PersistedNegativeKeyword[];
  qualifiedNegativeRules: PersistedNegativeKeyword[]; thresholds: SieveThresholds; kpi: KPISummary; summary: KPISummary; currency: SupportedCurrency; isCurrencyManual: boolean;
  lifecycle: IngestionLifecycleState; isIngesting: boolean; isLoading: boolean; ingestionProgress: number; ingestedFiles: IngestedFileInfo[];
  selectedKeyword: PersistedNegativeKeyword | null; errorMessage: string | null; longTailResult: FragmentedLongTailResult | null;
  dilutionResult: MatchTypeDilutionResult | null; isAnalyticalDrawerOpen: boolean; activeAnalyticalTab: 'long-tail' | 'dilution';
  isPowerQueryOpen: boolean; powerQuerySql: string; sqlQueryResult: SqlQueryResult | null; isQueryRunning: boolean; sqlQueryError: string | null; fileLoaded: boolean;
  setFileLoaded: (loaded: boolean) => void; setKeywords: (keywords: PersistedNegativeKeyword[]) => void; setRecords: (records: PersistedNegativeKeyword[]) => void;
  handleParseSuccess: (payload: ParseSuccessPayload) => void; onParseSuccess: (payload: ParseSuccessPayload) => void;
  clearDataset: () => void; updateThresholds: (partial: Partial<SieveThresholds>) => void; setCurrency: (currency: SupportedCurrency, isManual?: boolean) => void;
  autoDetectCurrency: (data: string | ArrayBuffer | Uint8Array) => SupportedCurrency | null; setLifecycle: (state: IngestionLifecycleState) => void;
  setIngesting: (isIngesting: boolean, progress?: number) => void; setIsLoading: (isLoading: boolean) => void;
  setErrorMessage: (msg: string | null, failedAt?: Exclude<IngestionLifecycleStatus, 'IDLE' | 'SUCCESS' | 'FAILURE'>) => void;
  addIngestedFiles: (files: File[]) => void; setSelectedKeyword: (kw: PersistedNegativeKeyword | null) => void;
  setLongTailResult: (res: FragmentedLongTailResult | null) => void; setDilutionResult: (res: MatchTypeDilutionResult | null) => void;
  setAnalyticalDrawerOpen: (isOpen: boolean, tab?: 'long-tail' | 'dilution') => void; setActiveAnalyticalTab: (tab: 'long-tail' | 'dilution') => void;
  setPowerQueryOpen: (isOpen: boolean) => void; setPowerQuerySql: (sql: string) => void; setSqlQueryResult: (result: SqlQueryResult | null) => void;
  setIsQueryRunning: (isRunning: boolean) => void; setSqlQueryError: (error: string | null) => void; resetPowerQuery: () => void; reset: () => void;
  getSummaryMetrics: () => SieveMetricsMicros; getSpendWaterfall: () => SpendWaterfallSpectrum; getReallocationYield: () => ConvexReallocationYield;
  getBidElasticitySpectrum: () => BidElasticitySpectrum; getTopExclusions: (limit?: number) => PersistedNegativeKeyword[]; getLiveBaselineMetrics: () => BaselineAccountMetrics;
}

export const toMicros = toCurrencyMicros;

export function formatCurrencyMicros(micros: CurrencyMicros, currency: SupportedCurrency = '$', compact: boolean = false): string {
  const isNeg = micros < 0n; const abs = isNeg ? -micros : micros; const whole = abs / 1_000_000n; const frac = abs % 1_000_000n;
  if (compact && abs >= 1_000_000_000_000n) return `${isNeg ? '-' : ''}${currency}${(Number(abs) / 1_000_000_000_000).toFixed(1)}M`;
  const loc = currency === '¥' ? 'ja-JP' : (currency === '₹' ? 'en-IN' : (currency === '£' ? 'en-GB' : 'en-US'));
  if (currency === '¥') return `${isNeg ? '-' : ''}¥${Number(frac >= 500_000n ? whole + 1n : whole).toLocaleString(loc)}`;
  const cents = (frac + 5_000n) / 10_000n; let finalWhole = whole; let finalCents = cents;
  if (cents >= 100n) { finalWhole += 1n; finalCents = 0n; }
  return `${isNeg ? '-' : ''}${currency}${Number(finalWhole).toLocaleString(loc)}.${finalCents.toString().padStart(2, '0')}`;
}

export function calculateMarginalWaste(cost?: number, conversions?: number, targetCPA: number = 50, fallbackWaste: number = 0, currency?: SupportedCurrency): number {
  const c = typeof cost === 'number' && Number.isFinite(cost) ? Math.max(0, cost) : undefined;
  const cv = typeof conversions === 'number' && Number.isFinite(conversions) ? Math.max(0, conversions) : undefined;
  const t = typeof targetCPA === 'number' && Number.isFinite(targetCPA) ? Math.max(0, targetCPA) : 0;
  if (c !== undefined && cv !== undefined) return currency === '¥' ? Math.round(cv <= 0 ? c : Math.max(0, c - cv * t)) : Math.round((cv <= 0 ? c : Math.max(0, c - cv * t)) * 100) / 100;
  const safe = typeof fallbackWaste === 'number' && Number.isFinite(fallbackWaste) ? Math.max(0, fallbackWaste) : 0;
  return currency === '¥' ? Math.round(safe) : Math.round(safe * 100) / 100;
}

const econometricEngine = new EconometricEngine();

function buildQualifiedNegativeRules(list: readonly PersistedNegativeKeyword[], thresholds: SieveThresholds): PersistedNegativeKeyword[] {
  const shield = new ConversionShieldEngine(), minClicks = thresholds.minClicks ?? 0, minSpend = thresholds.minSpend ?? 0;
  const safeTerms = list.filter((k) => (k.conversions ?? 0) > 0).map((k) => ({ query: normalizeQueryKey(k.keyword) as QueryString, conversions: k.conversions ?? 0, securedRevenueMicros: 0n as CurrencyMicros, createdAtMs: k.createdAt || 0 }));
  for (const k of list) { for (const s of k.collidingSafeTerms ?? (k.collidingTerm ? [k.collidingTerm] : [])) safeTerms.push({ query: normalizeQueryKey(s) as QueryString, conversions: 1, securedRevenueMicros: 0n as CurrencyMicros, createdAtMs: 0 }); }
  if (safeTerms.length > 0) shield.registerSafeListTerms(safeTerms);
  const rules: PersistedNegativeKeyword[] = [];
  for (const k of list) {
    const belowClicks = typeof k.clicks === 'number' && (k.clicks <= 0 || k.clicks < minClicks);
    const belowCost = k.cost !== undefined && (k.cost <= 0 || k.cost < minSpend);
    const zeroWaste = k.marginalWaste !== undefined && k.marginalWaste <= 0;
    if ((k.conversions ?? 0) > 0 || belowClicks || belowCost || zeroWaste) continue;
    const baseMode = k.matchType === 'exact' ? 'EXACT' : k.matchType === 'phrase' ? 'PHRASE' : 'BROAD';
    const res = shield.evaluateCollision(k.keyword as QueryString, baseMode);
    if (res.verdict === 'SAFE_LIST_CONVERSION') continue;
    const locked = res.verdict === 'EXACT_BRACKET_LOCK' || k.hasCollision;
    const clean = k.keyword.replace(/^["[]|["\]]$/g, '').trim();
    const matchType = locked || k.matchType === 'exact' ? 'exact' : k.matchType === 'phrase' ? 'phrase' : 'broad';
    const formattedRule = matchType === 'exact' ? `[${clean}]` : matchType === 'phrase' ? `"${clean}"` : clean;
    rules.push({ ...k, matchType, hasCollision: locked, formattedRule, collidingSafeTerms: res.conflictingSafeTerms.length ? [...res.conflictingSafeTerms] : k.collidingSafeTerms });
  }
  return rules;
}

function toSearchTerms(list: readonly PersistedNegativeKeyword[]): SearchTermRecord[] {
  return list.map((k, idx) => {
    const q = (k.keyword || `term_${idx}`) as QueryString;
    const clicks = (k.clicks ?? 0) as ClickCount;
    const spendMicros = toMicros(k.cost !== undefined ? k.cost : (k.marginalWaste !== undefined ? k.marginalWaste : 0));
    const kRev = k as { revenue?: number; revenueMicros?: number | bigint };
    const revMicros = kRev.revenueMicros !== undefined ? (BigInt(Math.round(Number(kRev.revenueMicros))) as CurrencyMicros) : toMicros(typeof kRev.revenue === 'number' ? kRev.revenue : 0);
    return {
      rawQuery: q, normalizedQuery: normalizeQueryKey(q) as QueryString,
      campaignName: k.firstSeenCampaign || k.campaignId || 'campaign', adGroupName: k.adGroupId || 'adgroup',
      matchType: (k.matchType ? k.matchType.toUpperCase() as PlatformMatchType : 'BROAD'),
      clicks, impressions: 0 as ImpressionCount, conversions: k.conversions ?? 0,
      spendMicros, revenueMicros: revMicros,
      averageCpcMicros: clicks > 0 ? ((spendMicros / BigInt(Math.round(clicks))) as CurrencyMicros) : (0n as CurrencyMicros),
      hasCollision: Boolean(k.hasCollision),
    };
  });
}

function deriveDomainMetrics(keywords: PersistedNegativeKeyword[], thresholds: SieveThresholds, currency: SupportedCurrency, applyFilter: boolean = true, accountBaseline?: AccountBaseline): { filtered: PersistedNegativeKeyword[]; kpi: KPISummary; metrics: SieveMetricsMicros } {
  const minConf = thresholds.confidenceScore ?? thresholds.minConfidence ?? 0.8, maxWaste = thresholds.maxMarginalWaste ?? 100000, targetCPA = thresholds.targetCPA ?? 50, targetCpaMicros = toMicros(targetCPA), filtered: PersistedNegativeKeyword[] = [];
  let totalConfidence = 0;
  for (const k of keywords) {
    if (k.cost !== undefined && k.conversions !== undefined) k.marginalWaste = calculateMarginalWaste(k.cost, k.conversions, targetCPA, k.marginalWaste, currency);
    if (!applyFilter || ((k.confidenceScore ?? 0) >= minConf && (k.marginalWaste ?? 0) <= maxWaste)) filtered.push(k);
    totalConfidence += (k.confidenceScore ?? 0);
  }
  const active = keywords;
  const searchTerms = toSearchTerms(active), rawBase = econometricEngine.computeLiveBaselineMetrics(searchTerms);
  const baseExt = accountBaseline as (AccountBaseline & { totalRevenueMicros?: bigint | number; total_conv_value_micros?: bigint | number }) | undefined;
  const baseSpendM = baseExt?.totalSpendMicros !== undefined ? BigInt(baseExt.totalSpendMicros) : rawBase.totalSpendMicros;
  const rawBaseRev = baseExt?.totalConvValueMicros ?? baseExt?.total_conv_value_micros ?? baseExt?.totalRevenueMicros;
  const baseRevM = rawBaseRev !== undefined && Number(rawBaseRev) > 0 ? BigInt(Math.round(Number(rawBaseRev))) : (baseExt?.totalConvValue !== undefined ? toMicros(baseExt.totalConvValue) : rawBase.totalRevenueMicros);
  const baseConvs = baseExt?.totalConversionsMicros !== undefined ? Number(baseExt.totalConversionsMicros) / 1e6 : (baseExt?.totalConversions ?? rawBase.totalConversions);
  const baselineMetrics: BaselineAccountMetrics = baseSpendM > 0n && baseConvs >= 0 ? {
    ...rawBase, totalSpendMicros: baseSpendM as CurrencyMicros, totalRevenueMicros: baseRevM as CurrencyMicros, totalConversions: baseConvs,
    baselineCpaMicros: (baseConvs > 0 ? BigInt(Math.round(Number(baseSpendM) / baseConvs)) : 0n) as CurrencyMicros, baselineRoas: baseSpendM > 0n && baseConvs > 0 ? Number(baseRevM) / Number(baseSpendM) : 0,
  } : rawBase;
  const elasticity = econometricEngine.mapElasticitySpectrum(searchTerms, targetCpaMicros), minClicks = Math.max(10, (thresholds.minClicks ?? 5) * 2), ceiling = elasticity.optimalBidCeilingMicros;
  let highRiskClicks = 0, exploratorySpendMicros = 0n as CurrencyMicros, wasteSpendMicros = 0n as CurrencyMicros, totalSpendMicros = 0n as CurrencyMicros;
  for (let i = 0; i < active.length; i++) {
    const k = active[i], term = searchTerms[i];
    totalSpendMicros = (totalSpendMicros + term.spendMicros) as CurrencyMicros;
    if (term.conversions > 0) {
      if (targetCpaMicros > 0n) { const allow = BigInt(Math.round(term.conversions * Number(targetCpaMicros))) as CurrencyMicros; if (term.spendMicros > allow) wasteSpendMicros = (wasteSpendMicros + (term.spendMicros - allow)) as CurrencyMicros; }
      continue;
    }
    if (term.clicks > 0 && term.clicks < minClicks) highRiskClicks += term.clicks;
    const conf = k.confidenceScore ?? 0, isConfirmed = conf >= Math.max(0.85, minConf) && term.spendMicros >= targetCpaMicros, isLow = (term.clicks > 0 && term.clicks < minClicks) || (targetCpaMicros > 0n && term.spendMicros < targetCpaMicros);
    if (!isConfirmed && (isLow || conf < minConf || (ceiling > 0n && term.averageCpcMicros >= ceiling))) exploratorySpendMicros = (exploratorySpendMicros + term.spendMicros) as CurrencyMicros;
    else if (!term.hasCollision) wasteSpendMicros = (wasteSpendMicros + term.spendMicros) as CurrencyMicros;
  }
  const securedSpendMicros = (totalSpendMicros >= (wasteSpendMicros + exploratorySpendMicros) ? (totalSpendMicros - wasteSpendMicros - exploratorySpendMicros) : 0n) as CurrencyMicros;
  const yieldModel = econometricEngine.computeConvexReallocationYield(wasteSpendMicros, totalSpendMicros, baselineMetrics.totalConversions, targetCpaMicros, { gammaDamping: 0.75, annualizationMultiplier: 12, baselineMetrics });
  let collisionCount = 0, exactLockedCount = 0, protectedConversions = 0;
  for (const k of active) { if (k.hasCollision) collisionCount++; if (k.matchType === 'exact') exactLockedCount++; if (k.hasCollision || (k.conversions && k.conversions > 0)) protectedConversions += (k.conversions || 0); }
  if (protectedConversions === 0 && collisionCount > 0) protectedConversions = collisionCount;
  const filterMatchedVolumeMicros = BigInt(Math.round(keywords.filter((k) => (k.conversions ?? 0) <= 0).reduce((s, k) => s + Math.round((k.cost ?? k.marginalWaste ?? 0) * 1_000_000), 0))) as CurrencyMicros;
  const securedPct = totalSpendMicros > 0n ? Math.round((Number(securedSpendMicros) / Number(totalSpendMicros)) * 1000) / 10 : 0;
  const exploratoryPct = totalSpendMicros > 0n ? Math.round((Number(exploratorySpendMicros) / Number(totalSpendMicros)) * 1000) / 10 : 0;
  const wastePercentage = totalSpendMicros > 0n ? Math.max(0, Math.round((100 - securedPct - exploratoryPct) * 10) / 10) : 0.0;
  const cpaDragMicros = baselineMetrics.totalConversions > 0 ? ((wasteSpendMicros / BigInt(Math.round(baselineMetrics.totalConversions))) as CurrencyMicros) : wasteSpendMicros;
  const metrics: SieveMetricsMicros = { totalSpendMicros, wasteSpendMicros, securedSpendMicros, exploratorySpendMicros, actionableWasteMicros: wasteSpendMicros, filterMatchedVolumeMicros, protectedConversions, highRiskClicks, incrementalConversions: yieldModel.incrementalConversions ?? 0, projectedConversions: yieldModel.projectedConversions ?? 0, annualizedRecoveryMicros: yieldModel.annualizedRecoveryMicros ?? (0n as CurrencyMicros), optimalBidCeilingMicros: elasticity.optimalBidCeilingMicros, roasLiftPercent: Math.round(yieldModel.projectedRoasLift * 1000) / 10, wastePercentage, cpaDragMicros, exactLockedCount, baselineMetrics, securedPct, exploratoryPct, wastePct: wastePercentage, accountBaseline };
  const rawWasteFloat = Number(wasteSpendMicros) / 1_000_000, roundedWaste = currency === '¥' ? Math.round(rawWasteFloat) : Math.round(rawWasteFloat * 100) / 100;
  const kpi: KPISummary = { totalKeywords: active.length, totalWaste: Number.isFinite(roundedWaste) ? roundedWaste : 0, totalWasteMicros: wasteSpendMicros, actionableWasteMicros: wasteSpendMicros, totalSpendMicros, securedSpendMicros, exploratorySpendMicros, filterMatchedVolumeMicros, collisionCount, avgConfidence: active.length > 0 ? Math.round((totalConfidence / active.length) * 1000) / 1000 : 0, exactLockedCount, protectedConversions, highRiskClicks, incrementalConversions: metrics.incrementalConversions, projectedConversions: metrics.projectedConversions, roasLiftPercent: metrics.roasLiftPercent, annualizedRecoveryMicros: metrics.annualizedRecoveryMicros, optimalBidCeilingMicros: metrics.optimalBidCeilingMicros, wastePercentage, baselineMetrics, accountBaseline, exploratoryClicks: highRiskClicks, reallocationYieldConvs: metrics.incrementalConversions };
  return { filtered, kpi, metrics };
}

const EMPTY_KPI: KPISummary = {
  totalKeywords: 0, totalWaste: 0, totalWasteMicros: 0n as CurrencyMicros, actionableWasteMicros: 0n as CurrencyMicros,
  totalSpendMicros: 0n as CurrencyMicros, securedSpendMicros: 0n as CurrencyMicros, exploratorySpendMicros: 0n as CurrencyMicros,
  filterMatchedVolumeMicros: 0n as CurrencyMicros, collisionCount: 0, avgConfidence: 0, exactLockedCount: 0, protectedConversions: 0,
  highRiskClicks: 0, incrementalConversions: 0, projectedConversions: 0, roasLiftPercent: 0, annualizedRecoveryMicros: 0n as CurrencyMicros,
  optimalBidCeilingMicros: 0n as CurrencyMicros, wastePercentage: 0,
};

export const useSieveStore = create<SieveState>((set, get) => ({
  keywords: [], filteredKeywords: [], records: [], filteredRecords: [], qualifiedNegativeRules: [], thresholds: { confidenceScore: 0.8, maxMarginalWaste: 100000, minClicks: 5, targetCPA: 50 },
  kpi: EMPTY_KPI, summary: EMPTY_KPI, currency: DEFAULT_CURRENCY, isCurrencyManual: false, lifecycle: { status: 'IDLE' },
  isIngesting: false, isLoading: false, ingestionProgress: 0, ingestedFiles: [], selectedKeyword: null, errorMessage: null,
  longTailResult: null, dilutionResult: null, isAnalyticalDrawerOpen: false, activeAnalyticalTab: 'long-tail', isPowerQueryOpen: false,
  powerQuerySql: 'SELECT query, campaign, clicks, spend_micros, conversions FROM search_terms ORDER BY spend_micros DESC LIMIT 20;',
  sqlQueryResult: null, isQueryRunning: false, sqlQueryError: null, fileLoaded: false,
  setFileLoaded: (loaded) => set({ fileLoaded: loaded }),
  handleParseSuccess: (payload) => {
    const raw = payload.records || []; const cur = payload.currency || get().currency || DEFAULT_CURRENCY;
    const base = payload.summary?.accountBaseline ?? payload.summary?.baselineMetrics;
    const { kpi } = deriveDomainMetrics(raw, get().thresholds, cur, false, base);
    const qualifiedNegativeRules = buildQualifiedNegativeRules(raw, get().thresholds);
    const finalKPI = payload.summary ? { ...kpi, ...payload.summary, totalWasteMicros: payload.summary.totalWaste !== undefined ? toMicros(payload.summary.totalWaste) : kpi.totalWasteMicros, actionableWasteMicros: payload.summary.totalWaste !== undefined ? toMicros(payload.summary.totalWaste) : kpi.actionableWasteMicros } : kpi;
    if (raw.length > 0) ensureTablesRegistered(raw).catch(() => {});
    const sessionId = (payload.sessionId ?? 'session_local') as SessionId;
    set({ records: raw, keywords: raw, filteredRecords: raw, filteredKeywords: raw, qualifiedNegativeRules, kpi: finalKPI, summary: finalKPI, currency: cur, fileLoaded: raw.length > 0, isLoading: false, isIngesting: false, errorMessage: null, lifecycle: raw.length > 0 ? { status: 'SUCCESS', sessionId, rawRowsEvaluated: raw.length, uniqueQueriesAggregated: aggregateKeywordsByNormalizedQuery(raw).length, completedAtMs: Date.now() } : { status: 'IDLE' } });
  },
  onParseSuccess: (p) => get().handleParseSuccess(p),
  clearDataset: () => set({ fileLoaded: false, records: [], keywords: [], filteredRecords: [], filteredKeywords: [], qualifiedNegativeRules: [], lifecycle: { status: 'IDLE' }, isLoading: false, isIngesting: false, kpi: { ...EMPTY_KPI }, summary: { ...EMPTY_KPI }, selectedKeyword: null, errorMessage: null, longTailResult: null, dilutionResult: null, ingestedFiles: [], sqlQueryResult: null, sqlQueryError: null, isQueryRunning: false }),
  setKeywords: (kw) => {
    const { filtered, kpi } = deriveDomainMetrics(kw, get().thresholds, get().currency, true);
    const qualifiedNegativeRules = buildQualifiedNegativeRules(filtered.length > 0 ? filtered : kw, get().thresholds);
    if (kw.length > 0) ensureTablesRegistered(kw).catch(() => {});
    set({ records: kw, keywords: kw, filteredRecords: filtered, filteredKeywords: filtered, qualifiedNegativeRules, kpi, summary: kpi, fileLoaded: kw.length > 0, isLoading: false, isIngesting: false, lifecycle: kw.length > 0 ? { status: 'SUCCESS', sessionId: 'session_local' as SessionId, rawRowsEvaluated: kw.length, uniqueQueriesAggregated: aggregateKeywordsByNormalizedQuery(kw).length, completedAtMs: Date.now() } : { status: 'IDLE' } });
  },
  setRecords: (r) => get().setKeywords(r),
  setIsLoading: (isLoading) => set({ isLoading, isIngesting: isLoading }),
  updateThresholds: (partial) => { const next = { ...get().thresholds, ...partial }; const source = get().records.length > 0 ? get().records : get().keywords; const base = get().kpi.accountBaseline ?? get().kpi.baselineMetrics; const { filtered, kpi } = deriveDomainMetrics(source, next, get().currency, true, base); set({ thresholds: next, filteredRecords: filtered, filteredKeywords: filtered, qualifiedNegativeRules: buildQualifiedNegativeRules(filtered.length > 0 ? filtered : source, next), kpi, summary: kpi }); },
  setCurrency: (currency, isManual = true) => { const source = get().records.length > 0 ? get().records : get().keywords; const applyFilter = get().filteredKeywords.length !== source.length; const { filtered, kpi } = deriveDomainMetrics(source, get().thresholds, currency, applyFilter); set({ currency, isCurrencyManual: isManual, filteredRecords: applyFilter ? filtered : source, filteredKeywords: applyFilter ? filtered : source, kpi, summary: kpi }); },
  autoDetectCurrency: (d) => { if (get().isCurrencyManual) return get().currency; const det = detectCurrencyFromData(d); if (det) { get().setCurrency(det, false); return det; } return null; },
  setLifecycle: (lifecycle) => {
    const busy = lifecycle.status === 'VALIDATING' || lifecycle.status === 'STREAMING_CHUNKS' || lifecycle.status === 'AGGREGATING_WASM' || lifecycle.status === 'REGISTERING_DUCKDB';
    set({ lifecycle, isIngesting: busy, isLoading: busy, ...(lifecycle.status === 'FAILURE' ? { errorMessage: lifecycle.message } : busy ? { errorMessage: null } : {}) });
  },
  setIngesting: (isIngesting, progress = 0) => set((s) => ({ isIngesting, isLoading: isIngesting, ingestionProgress: progress, lifecycle: isIngesting && (s.lifecycle.status === 'IDLE' || s.lifecycle.status === 'SUCCESS' || s.lifecycle.status === 'FAILURE') ? { status: 'VALIDATING', sessionId: 'session_local' as SessionId, fileNames: [], totalBytes: 0 } : s.lifecycle })),
  setErrorMessage: (msg, failedAt = 'VALIDATING') => set((s) => ({ errorMessage: msg, isIngesting: false, isLoading: false, lifecycle: msg !== null ? { status: 'FAILURE', failedAtStatus: failedAt, code: 'INGESTION_ERROR', message: msg, recoverable: true } : (s.lifecycle.status === 'FAILURE' ? { status: 'IDLE' } : s.lifecycle) })),
  addIngestedFiles: (f) => set((s) => ({ ingestedFiles: [...s.ingestedFiles, ...f.map((x) => ({ name: x.name, size: x.size }))] })),
  setSelectedKeyword: (kw) => set({ selectedKeyword: kw }), setLongTailResult: (res) => set({ longTailResult: res }), setDilutionResult: (res) => set({ dilutionResult: res }),
  setAnalyticalDrawerOpen: (isOpen, tab) => set((s) => ({ isAnalyticalDrawerOpen: isOpen, activeAnalyticalTab: tab || s.activeAnalyticalTab })),
  setActiveAnalyticalTab: (tab) => set({ activeAnalyticalTab: tab }), setPowerQueryOpen: (isOpen) => set({ isPowerQueryOpen: isOpen }),
  setPowerQuerySql: (sql) => set({ powerQuerySql: sql }), setSqlQueryResult: (r) => set({ sqlQueryResult: r, sqlQueryError: null, isQueryRunning: false }),
  setIsQueryRunning: (r) => set({ isQueryRunning: r }), setSqlQueryError: (e) => set({ sqlQueryError: e, isQueryRunning: false }),
  resetPowerQuery: () => set({ sqlQueryResult: null, sqlQueryError: null, isQueryRunning: false }),
  reset: () => { get().clearDataset(); set({ thresholds: { confidenceScore: 0.8, maxMarginalWaste: 100000, minClicks: 5, targetCPA: 50 }, currency: DEFAULT_CURRENCY, isCurrencyManual: false, isAnalyticalDrawerOpen: false, activeAnalyticalTab: 'long-tail', isPowerQueryOpen: false }); },
  getSummaryMetrics: () => deriveDomainMetrics(get().records.length > 0 ? get().records : get().keywords, get().thresholds, get().currency, get().filteredKeywords.length !== get().records.length, get().kpi.accountBaseline ?? get().kpi.baselineMetrics).metrics,
  getSpendWaterfall: () => { const m = get().getSummaryMetrics(); return { totalSpendMicros: m.totalSpendMicros, wasteSpendMicros: m.wasteSpendMicros, securedSpendMicros: m.securedSpendMicros, exploratorySpendMicros: m.exploratorySpendMicros }; },
  getReallocationYield: () => { const m = get().getSummaryMetrics(); const active = get().filteredKeywords.length > 0 ? get().filteredKeywords : (get().records.length > 0 ? get().records : get().keywords); const baseline = m.baselineMetrics ?? econometricEngine.computeLiveBaselineMetrics(toSearchTerms(active)); return econometricEngine.computeConvexReallocationYield(m.wasteSpendMicros, m.totalSpendMicros, baseline.totalConversions, toMicros(get().thresholds.targetCPA ?? 50), { gammaDamping: 0.75, annualizationMultiplier: 12, baselineMetrics: baseline }); },
  getBidElasticitySpectrum: () => econometricEngine.mapElasticitySpectrum(toSearchTerms(get().records.length > 0 ? get().records : get().keywords), toMicros(get().thresholds.targetCPA ?? 50)),
  getTopExclusions: (limit) => { const active = get().filteredKeywords.length > 0 ? get().filteredKeywords : (get().records.length > 0 ? get().records : get().keywords); const agg = aggregateKeywordsByNormalizedQuery(active).filter((k) => (k.conversions ?? 0) <= 0); return limit !== undefined ? agg.slice(0, limit) : agg; },
  getLiveBaselineMetrics: () => econometricEngine.computeLiveBaselineMetrics(toSearchTerms(get().filteredKeywords.length > 0 ? get().filteredKeywords : (get().records.length > 0 ? get().records : get().keywords))),
}));

if (typeof window !== 'undefined') {
  window.addEventListener('message', (event: MessageEvent) => {
    if (event.data && typeof event.data === 'object') {
      if (event.data.type === 'PARSE_SUCCESS' && event.data.payload) useSieveStore.getState().handleParseSuccess(event.data.payload);
      else if (event.data.type === 'PARSE_ERROR') useSieveStore.getState().setErrorMessage(event.data.payload?.message || 'CSV parse error');
    }
  });
}
