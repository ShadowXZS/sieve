/**
 * Sieve Executive Analytics Engine
 *
 * Provides analytical models for Executive Dashboard, Normalized Query Aggregation,
 * Fragmented Long-Tail (stopword-masked), and Match-Type Dilution Index.
 * Physical line ceiling: <= 250 lines.
 */

import type {
  PersistedNegativeKeyword,
  FragmentedLongTailResult,
  MatchTypeDilutionResult,
  LongTailRootTokenRecord,
  DilutedQueryRecord,
} from '../workers/protocol.ts';
import type { SieveThresholds, KPISummary } from '../state/useSieveStore.ts';
import { type SupportedCurrency } from './currency.ts';
import { isSyntacticStopword } from '../domain/engines/stopwords.ts';
import {
  type WasteBleedMetrics,
  type SafeListProtectionMetrics,
  type ExploratoryRiskMetrics,
  type ReallocationYieldMetrics,
  type SpendWaterfallMetrics,
  type ExecutiveAnalytics,
  calculateMedian,
} from './executiveAnalyticsTypes.ts';
import { calculateOptimalBidCeiling, computeExecutiveTiers } from './executiveAnalyticsTiers.ts';

export type {
  WasteBleedMetrics, SafeListProtectionMetrics, ExploratoryRiskMetrics,
  ReallocationYieldMetrics, SpendWaterfallMetrics, ExecutiveAnalytics,
};
export { calculateMedian, calculateOptimalBidCeiling };

const LONG_TAIL_GLUE_STOPWORDS: ReadonlySet<string> = new Set([
  'how', 'get', 'is', 'are', 'was', 'were', 'be', 'been', 'being', 'am',
  'do', 'does', 'did', 'can', 'could', 'would', 'should', 'will', 'shall',
  'may', 'might', 'must', 'have', 'has', 'had', 'this', 'that', 'these',
  'those', 'it', 'its', 'you', 'your', 'my', 'we', 'our', 'they', 'their',
  'me', 'he', 'she', 'him', 'her', 'what', 'when', 'where', 'who', 'whom',
  'which', 'why',
]);

export function normalizeQueryKey(query: string): string {
  return query.toLowerCase().replace(/[\[\]"']/g, '').replace(/[^\w\s]/g, ' ').trim().replace(/\s+/g, ' ');
}

function roundMoney(val: number, currency: SupportedCurrency = '$'): number {
  return currency === '¥' ? Math.round(val) : Math.round(val * 100) / 100;
}

/**
 * Aggregates multi-row search term records by `normalizedQuery`, summing clicks, cost,
 * conversions, marginalWaste, and occurrenceCount prior to sorting descending by waste.
 */
export function aggregateKeywordsByNormalizedQuery(
  keywords: readonly PersistedNegativeKeyword[]
): PersistedNegativeKeyword[] {
  const map = new Map<string, PersistedNegativeKeyword>();
  for (const kw of keywords) {
    const norm = normalizeQueryKey(kw.keyword);
    const key = norm || kw.sha256Hash || kw.keyword;
    const clicks = typeof kw.clicks === 'number' && Number.isFinite(kw.clicks) ? kw.clicks : 0;
    const cost = typeof kw.cost === 'number' && Number.isFinite(kw.cost) ? kw.cost : 0;
    const conversions = typeof kw.conversions === 'number' && Number.isFinite(kw.conversions) ? kw.conversions : 0;
    const waste = conversions > 0 ? 0 : (typeof kw.marginalWaste === 'number' && Number.isFinite(kw.marginalWaste) ? kw.marginalWaste : cost);
    const occ = typeof kw.occurrenceCount === 'number' && Number.isFinite(kw.occurrenceCount) ? kw.occurrenceCount : 1;

    const existing = map.get(key);
    if (!existing) {
      const cleanRule = kw.keyword.replace(/^["[]|["\]]$/g, '').trim();
      const lockedExact = Boolean(kw.hasCollision);
      map.set(key, {
        ...kw,
        matchType: lockedExact ? 'exact' : kw.matchType,
        formattedRule: lockedExact ? `[${cleanRule}]` : kw.formattedRule,
        clicks,
        cost: roundMoney(cost),
        conversions,
        marginalWaste: roundMoney(waste),
        occurrenceCount: occ,
      });
    } else {
      const nextHasCollision = existing.hasCollision || kw.hasCollision;
      const preferNewDisplay = kw.matchType === 'exact' && existing.matchType !== 'exact';
      const nextConversions = (existing.conversions ?? 0) + conversions;
      map.set(key, {
        ...existing,
        keyword: preferNewDisplay ? kw.keyword : existing.keyword,
        matchType: nextHasCollision ? 'exact' : (preferNewDisplay ? kw.matchType : existing.matchType),
        formattedRule: preferNewDisplay ? kw.formattedRule : existing.formattedRule,
        hasCollision: nextHasCollision,
        confidenceScore: Math.max(existing.confidenceScore ?? 0, kw.confidenceScore ?? 0),
        clicks: (existing.clicks ?? 0) + clicks,
        cost: roundMoney((existing.cost ?? 0) + cost),
        conversions: nextConversions,
        marginalWaste: nextConversions > 0 ? 0 : roundMoney((existing.marginalWaste ?? 0) + waste),
        occurrenceCount: (existing.occurrenceCount ?? 1) + occ,
      });
    }
  }

  return Array.from(map.values()).sort((a, b) => ((b.marginalWaste ?? 0) - (a.marginalWaste ?? 0)) || ((b.cost ?? 0) - (a.cost ?? 0)) || ((b.clicks ?? 0) - (a.clicks ?? 0)));
}
export function computeExecutiveAnalytics(keywords: PersistedNegativeKeyword[], thresholds: SieveThresholds, kpi: KPISummary, currency: SupportedCurrency = '$'): ExecutiveAnalytics {
  return computeExecutiveTiers(keywords, thresholds, kpi, currency);
}

export function computeFragmentedLongTail(
  keywords: PersistedNegativeKeyword[],
  _targetCPA: number = 50,
  currency: SupportedCurrency = '$'
): FragmentedLongTailResult & { topRoots: LongTailRootTokenRecord[] } {
  type Bucket = { query_count: number; total_clicks: number; total_cost: number; total_conversions: number; waste: number };
  const rootMap = new Map<string, Bucket>(), topRootsMap = new Map<string, Bucket>();
  const bump = (m: Map<string, Bucket>, w: string, clicks: number, cost: number, conv: number) => {
    const b = m.get(w) || { query_count: 0, total_clicks: 0, total_cost: 0, total_conversions: 0, waste: 0 };
    b.query_count += 1; b.total_clicks += clicks; b.total_cost += cost; b.total_conversions += conv; b.waste += cost;
    m.set(w, b);
  };

  let total_long_tail_queries = 0, total_long_tail_clicks = 0, total_long_tail_cost = 0, total_long_tail_waste = 0;
  for (const k of keywords) {
    const clicks = typeof k.clicks === 'number' && Number.isFinite(k.clicks) ? k.clicks : 0;
    const cost = typeof k.cost === 'number' && Number.isFinite(k.cost) ? k.cost : (k.marginalWaste || 0);
    const conv = typeof k.conversions === 'number' && Number.isFinite(k.conversions) ? k.conversions : 0;
    if (clicks > 2 || conv > 0) continue;

    total_long_tail_queries++; total_long_tail_clicks += clicks; total_long_tail_cost += cost; total_long_tail_waste += cost;
    const words = Array.from(new Set(k.keyword.replace(/[\[\]"']/g, '').toLowerCase().split(/[\s,\-_/]+/).filter((w) => w.length >= 2)));
    for (const word of words) {
      if (isSyntacticStopword(word)) continue;
      bump(topRootsMap, word, clicks, cost, conv);
      if (!LONG_TAIL_GLUE_STOPWORDS.has(word)) bump(rootMap, word, clicks, cost, conv);
    }
  }

  const toRecords = (m: Map<string, Bucket>) => Array.from(m.entries()).filter(([, a]) => a.query_count >= 2 && a.waste > 0)
    .map(([token, a]) => ({ token, query_count: a.query_count, total_clicks: a.total_clicks, total_cost: roundMoney(a.total_cost, currency), total_conversions: Math.round(a.total_conversions), waste: roundMoney(a.waste, currency) }))
    .sort((a, b) => b.waste - a.waste || a.token.localeCompare(b.token));

  const root_tokens = toRecords(rootMap);
  return {
    total_long_tail_queries, total_long_tail_clicks, total_long_tail_cost: roundMoney(total_long_tail_cost, currency),
    total_long_tail_waste: roundMoney(total_long_tail_waste, currency), identified_root_tokens_count: root_tokens.length,
    root_tokens, topRoots: toRecords(topRootsMap).slice(0, 10), stopwords_excluded: true, max_sub_click_threshold: 2,
  };
}

export function computeMatchTypeDilution(
  keywords: PersistedNegativeKeyword[],
  currency: SupportedCurrency = '$'
): MatchTypeDilutionResult {
  const exactMap = new Map<string, { clicks: number; cost: number; cpc: number }>();

  for (const k of keywords) {
    const isExact = k.matchType === 'exact' || (k.keyword.startsWith('[') && k.keyword.endsWith(']'));
    if (!isExact) continue;
    const clean = k.keyword.replace(/[\[\]"']/g, '').trim().toLowerCase();
    const clicks = typeof k.clicks === 'number' && Number.isFinite(k.clicks) ? k.clicks : 1;
    const cost = typeof k.cost === 'number' && Number.isFinite(k.cost) ? k.cost : (k.marginalWaste || 0);
    const cpc = clicks > 0 ? cost / clicks : cost;
    if (cpc <= 0) continue;
    const existing = exactMap.get(clean);
    if (existing) {
      existing.clicks += clicks;
      existing.cost += cost;
      existing.cpc = existing.clicks > 0 ? existing.cost / existing.clicks : existing.cpc;
    } else {
      exactMap.set(clean, { clicks, cost, cpc });
    }
  }

  const items: DilutedQueryRecord[] = [];
  let total_budget_lost = 0, total_diluted_clicks = 0, total_diluted_spend = 0, total_benchmark_spend = 0, total_account_spend = 0;

  for (const k of keywords) {
    const cost = typeof k.cost === 'number' && Number.isFinite(k.cost) ? k.cost : (k.marginalWaste || 0);
    total_account_spend += cost;
    const isExact = k.matchType === 'exact' || (k.keyword.startsWith('[') && k.keyword.endsWith(']'));
    if (isExact) continue;
    const clean = k.keyword.replace(/[\[\]"']/g, '').trim().toLowerCase();
    const clicks = typeof k.clicks === 'number' && Number.isFinite(k.clicks) ? k.clicks : 0;
    if (clicks <= 0 || cost <= 0) continue;
    const broad_cpc = cost / clicks;
    const benchmark = exactMap.get(clean);
    if (!benchmark || benchmark.cpc <= 0 || broad_cpc <= benchmark.cpc) continue;

    const budget_lost = (broad_cpc - benchmark.cpc) * clicks;
    const inflation = broad_cpc / benchmark.cpc;
    total_budget_lost += budget_lost;
    total_diluted_clicks += clicks;
    total_diluted_spend += cost;
    total_benchmark_spend += benchmark.cpc * clicks;
    items.push({
      query: clean,
      broad_cpc: roundMoney(broad_cpc, currency),
      exact_cpc: roundMoney(benchmark.cpc, currency),
      clicks,
      budget_lost: roundMoney(budget_lost, currency),
      cpc_inflation_ratio: Math.round(inflation * 100) / 100,
    });
  }

  items.sort((a, b) => b.budget_lost - a.budget_lost);
  const dilution_index = total_account_spend > 0 ? Math.min(1.0, Math.round((total_budget_lost / total_account_spend) * 10000) / 10000) : 0;
  const avg_inflation = total_benchmark_spend > 0
    ? Math.round((total_diluted_spend / total_benchmark_spend) * 100) / 100
    : items.length > 0 ? Math.round((items.reduce((s, i) => s + i.cpc_inflation_ratio, 0) / items.length) * 100) / 100 : 1.0;

  return {
    dilution_index,
    budget_lost: roundMoney(total_budget_lost, currency),
    diluted_queries_count: items.length,
    total_diluted_clicks,
    diluted_spend: roundMoney(total_diluted_spend, currency),
    exact_benchmark_spend: roundMoney(total_benchmark_spend, currency),
    average_cpc_inflation: avg_inflation,
    items,
  };
}
