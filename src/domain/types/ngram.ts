/**
 * SIEVE Domain Core: N-Gram Metrics, Linguistic Classification & Fragmented Long-Tail
 *
 * Enforces DEFECT-06: Syntactic stopword filtering (`isSyntacticStopword`) across both
 * main n-gram aggregations and sub-click (`<= 2` clicks) root token aggregations.
 */

import type {
  CurrencyMicros,
  ClickCount,
  TokenString,
} from './primitives.ts';

/** N-gram degree designating token sequence length (unigram, bigram, trigram). */
export type GramDegree = 1 | 2 | 3;

/** Semantic intent classification taxonomy assigned to tokens based on linguistic heuristics. */
export type TokenClassification =
  | 'INFORMATIONAL'
  | 'EMPLOYMENT'
  | 'COMMERCIAL'
  | 'BRAND'
  | 'SYNTACTIC_STOPWORD';

/** Token classifications permitted in non-stopword n-gram and long-tail root outputs. */
export type NonStopwordTokenClassification = Exclude<TokenClassification, 'SYNTACTIC_STOPWORD'>;

/** Aggregated metric record representing performance across queries containing a token. */
export interface AggregatedTokenMetric {
  readonly tokenText: TokenString;
  readonly gramDegree: GramDegree;
  readonly classification: TokenClassification;
  readonly occurrences: number;
  readonly subClickQueriesCount: number;
  readonly totalClicks: ClickCount;
  readonly totalSpendMicros: CurrencyMicros;
  readonly conversions: number;
  readonly wilsonScoreUpperBound: number;
  readonly wilsonScoreLowerBound?: number;
  readonly averageCpcMicros?: CurrencyMicros;
}

/**
 * Root token aggregation for fragmented sub-click (`<= 2` clicks) long-tail queries.
 * Syntactic stopwords MUST be masked out via `isSyntacticStopword` prior to emission.
 */
export interface FragmentedLongTailRootMetric {
  readonly tokenText: TokenString;
  readonly classification: NonStopwordTokenClassification;
  readonly subClickQueryCount: number;
  readonly totalClicks: ClickCount;
  readonly totalSpendMicros: CurrencyMicros;
  readonly totalConversions: number;
  readonly wasteMicros: CurrencyMicros;
  readonly stopwordMasked: true;
}

/**
 * Domain contract for sub-click (`<= 2` clicks) fragmented long-tail bleed analysis (`DEFECT-06`).
 */
export interface FragmentedLongTail {
  readonly totalLongTailQueries: number;
  readonly totalLongTailClicks: ClickCount;
  readonly totalLongTailSpendMicros: CurrencyMicros;
  readonly totalLongTailWasteMicros: CurrencyMicros;
  readonly maxSubClickThreshold: 2;
  readonly stopwordsExcluded: true;
  readonly rootTokens: readonly FragmentedLongTailRootMetric[];
}

/** Filter and sorting criteria for querying the token aggregate matrix. */
export interface TokenMatrixFilter {
  readonly gramDegree?: GramDegree;
  readonly classifications?: readonly TokenClassification[];
  readonly minOccurrences?: number;
  readonly minClicks?: ClickCount;
  readonly minSpendMicros?: CurrencyMicros;
  readonly maxWilsonScoreUpperBound?: number;
  readonly excludeStopwords?: boolean;
}
