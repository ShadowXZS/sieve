/**
 * SIEVE Domain Port: N-Gram Tokenizer, Stopword Masking & Fragmented Long-Tail
 *
 * Enforces DEFECT-06: Syntactic stopword filtering (`isSyntacticStopword`) across
 * both main n-gram aggregations and sub-click (`<= 2` clicks) root token aggregations.
 * Strict Dependency Rule: Depends ONLY on `src/domain/types`.
 */

import type {
  GramDegree,
  TokenClassification,
  AggregatedTokenMetric,
  FragmentedLongTail,
  TokenMatrixFilter,
  QueryString,
  TokenString,
  ClickCount,
  ConversionCount,
  CurrencyMicros,
  SearchTermRecord,
} from '../types/index.ts';

/** Wilson score 95% confidence interval computation bounds. */
export interface WilsonScoreResult {
  readonly lowerBound: number;
  readonly upperBound: number;
}

/** Token decomposition configuration parameters. */
export interface TokenizeOptions {
  readonly minDegree?: GramDegree;
  readonly maxDegree?: GramDegree;
  readonly stripStopwords?: boolean;
  readonly excludeStopwords?: boolean;
}

/**
 * Decoupled Port Contract for N-Gram Tokenization, Intent Classification & Stopword Masking.
 */
export interface INgramTokenizerPort {
  /** Decomposes a search term query into constituent N-gram token strings. */
  tokenize(query: QueryString, options?: TokenizeOptions): readonly TokenString[];

  /** Classifies a token into a semantic category based on linguistic intent. */
  classifyToken(token: TokenString): TokenClassification;

  /** Applies syntactic stopword mask (`isSyntacticStopword`), filtering non-discriminative tokens. */
  applyStopwordMask(tokens: readonly TokenString[]): readonly TokenString[];

  /** Evaluates whether a token is a syntactic stopword. */
  isStopword(token: TokenString): boolean;

  /** Canonical alias for `isStopword` enforcing `isSyntacticStopword` contract naming. */
  isSyntacticStopword?(token: TokenString): boolean;

  /** Computes Wilson score confidence interval upper and lower bounds for conversion rate. */
  calculateWilsonScore(
    trials: ClickCount | number,
    successes: ConversionCount | number,
    confidenceZ?: number
  ): WilsonScoreResult;

  /**
   * Aggregates token statistics across search term records.
   * Must exclude syntactic stopwords unless explicitly requested in `filter.classifications`.
   */
  aggregateTokens(
    searchTerms: readonly SearchTermRecord[],
    filter?: TokenMatrixFilter
  ): readonly AggregatedTokenMetric[];

  /** Returns top non-stopword root bleed tokens from sub-click (`<= 2` clicks) queries. */
  topBleedRoots?(
    searchTerms: readonly SearchTermRecord[],
    limit?: number
  ): readonly AggregatedTokenMetric[];

  /** Computes stopword-masked fragmented long-tail (`<= 2` clicks) bleed aggregation. */
  computeFragmentedLongTail?(
    searchTerms: readonly SearchTermRecord[],
    targetCpaMicros: CurrencyMicros
  ): FragmentedLongTail;
}

/** Canonical tokenizer port alias required by architectural boundary specifications. */
export type ITokenizerPort = INgramTokenizerPort;

/** Strict tokenizer port requiring explicit `isSyntacticStopword` and `computeFragmentedLongTail`. */
export interface IStrictTokenizerPort extends INgramTokenizerPort {
  isSyntacticStopword(token: TokenString): boolean;
  computeFragmentedLongTail(
    searchTerms: readonly SearchTermRecord[],
    targetCpaMicros: CurrencyMicros
  ): FragmentedLongTail;
}
