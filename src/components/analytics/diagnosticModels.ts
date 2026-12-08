/**
 * Headless Diagnostic Models for Long-Tail Bleed and Match-Type Dilution Cards.
 * Enforces domain/presentation separation and eliminates duplicated SearchTermRecord mapping.
 */

import { toMicros } from '../../state/useSieveStore.ts';
import type { PersistedNegativeKeyword } from '../../workers/protocol.ts';
import { NgramTokenizerEngine } from '../../domain/engines/tokenizer_engine.ts';
import { isSyntacticStopword } from '../../domain/engines/stopwords.ts';
import { MatchDilutionEngine } from '../../domain/engines/dilution_engine.ts';
import type {
  AggregatedTokenMetric,
  ClickCount,
  CurrencyMicros,
  DilutionSummary,
  ImpressionCount,
  PlatformMatchType,
  QueryString,
  SearchTermRecord,
} from '../../domain/types/index.ts';

function toDiagnosticSearchTerms(
  activeKeywords: readonly PersistedNegativeKeyword[],
  binaryExactInference: boolean
): SearchTermRecord[] {
  return activeKeywords.map((k, idx) => {
    const q = (k.keyword || `term_${idx}`) as QueryString;
    const clicks = (k.clicks ?? 0) as ClickCount;
    const spendMicros = toMicros(k.cost !== undefined ? k.cost : (k.marginalWaste ?? 0));
    const isExact = k.matchType === 'exact' || (k.keyword.startsWith('[') && k.keyword.endsWith(']'));
    const matchType: PlatformMatchType = binaryExactInference
      ? (isExact ? 'EXACT' : 'BROAD')
      : (k.matchType ? (k.matchType.toUpperCase() as PlatformMatchType) : 'BROAD');

    return {
      id: k.id || k.sha256Hash || `kw_${idx}`,
      rawQuery: q,
      normalizedQuery: q.toLowerCase().replace(/[\[\]]/g, '') as QueryString,
      campaignName: k.firstSeenCampaign || k.campaignId || 'campaign',
      adGroupName: k.adGroupId || 'adgroup',
      matchType,
      clicks,
      impressions: 0 as unknown as ImpressionCount,
      conversions: k.conversions ?? 0,
      spendMicros,
      revenueMicros: 0n as CurrencyMicros,
      averageCpcMicros: clicks > 0 ? ((spendMicros / BigInt(Math.round(clicks))) as CurrencyMicros) : (0n as CurrencyMicros),
      hasCollision: Boolean(k.hasCollision),
    };
  });
}

export interface LongTailBleedModel {
  topBleedRoots: AggregatedTokenMetric[];
  totalQueries: number;
  totalWasteMicros: CurrencyMicros;
  isPartialDetected: boolean;
}

export function deriveLongTailBleedModel(
  activeKeywords: readonly PersistedNegativeKeyword[],
  storeRoots: readonly AggregatedTokenMetric[] | null | undefined,
  targetCPA: number,
  isPartialExplicit: boolean
): LongTailBleedModel {
  let rawRoots: readonly AggregatedTokenMetric[] = storeRoots ?? [];
  let totalQueries = 0;
  let totalWasteMicros = 0n as CurrencyMicros;
  const targetCpaMicros = toMicros(targetCPA);

  if (!storeRoots && activeKeywords.length > 0) {
    const searchTerms = toDiagnosticSearchTerms(activeKeywords, false);
    const bleedTerms = searchTerms.filter((t) => t.clicks <= 2);
    totalQueries = bleedTerms.length;
    for (const t of bleedTerms) {
      const termWaste = t.conversions <= 0 ? t.spendMicros : (t.spendMicros > targetCpaMicros ? t.spendMicros - targetCpaMicros : 0n);
      totalWasteMicros = (totalWasteMicros + termWaste) as CurrencyMicros;
    }
    rawRoots = new NgramTokenizerEngine().topBleedRoots(searchTerms, 10);
  } else if (storeRoots) {
    totalQueries = storeRoots.reduce((s, r) => s + r.occurrences, 0);
    totalWasteMicros = storeRoots.reduce((s, r) => (s + r.totalSpendMicros) as CurrencyMicros, 0n as CurrencyMicros);
  }

  const topBleedRoots = rawRoots.filter((root) => {
    const token = root.tokenText.toLowerCase().trim();
    if (isSyntacticStopword(token)) return false;
    return root.classification === 'COMMERCIAL' || root.classification === 'INFORMATIONAL' || root.classification === 'BRAND';
  });

  const isPartialDetected = isPartialExplicit || (topBleedRoots.length > 0 && activeKeywords.some((k) => (k.clicks ?? 0) > 2));
  return { topBleedRoots, totalQueries, totalWasteMicros, isPartialDetected };
}

export interface DilutionAuditModel {
  dilutionSummary: DilutionSummary;
  isPartialDetected: boolean;
}

const EMPTY_DILUTION_SUMMARY: DilutionSummary = {
  dilutionIndexPercent: 0,
  totalBudgetLostMicros: 0n as CurrencyMicros,
  dilutedQueryCount: 0,
  averageInflationRatio: 0,
  pairs: [],
  totalDilutedClicks: 0 as ClickCount,
  totalDilutedSpendMicros: 0n as CurrencyMicros,
};

export function deriveDilutionAuditModel(
  activeKeywords: readonly PersistedNegativeKeyword[],
  storeDilution: DilutionSummary | null | undefined,
  isPartialExplicit: boolean
): DilutionAuditModel {
  if (storeDilution) return { dilutionSummary: storeDilution, isPartialDetected: isPartialExplicit };
  if (activeKeywords.length === 0) return { dilutionSummary: EMPTY_DILUTION_SUMMARY, isPartialDetected: false };

  const searchTerms = toDiagnosticSearchTerms(activeKeywords, true);
  const dilutionSummary = new MatchDilutionEngine().detectDilution(searchTerms);
  const adGroups = new Set(searchTerms.map((s) => s.adGroupName));
  const dilutedAdGroups = new Set(
    dilutionSummary.pairs.map((p) => searchTerms.find((s) => s.rawQuery === p.broadQuery)?.adGroupName || 'default')
  );
  const isPartialDetected =
    isPartialExplicit || (dilutionSummary.dilutedQueryCount > 0 && adGroups.size > 1 && dilutedAdGroups.size < adGroups.size);

  return { dilutionSummary, isPartialDetected };
}
