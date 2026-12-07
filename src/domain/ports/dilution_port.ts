/**
 * SIEVE Domain Port: Match Type Dilution & Cannibalization Engine
 *
 * Clean Architecture port contract to compare queries across match types
 * (Exact vs. Broad/Phrase), identify hijacked clicks, calculate CPC inflation
 * ratios, and compute total lost budget.
 * Strict Dependency Rule: Depends ONLY on `src/domain/types`.
 */

import type {
  DilutedQueryPair,
  DilutionSummary,
  DilutionDetectionConfig,
  DilutionSeverity,
  SearchTermRecord,
  CurrencyMicros,
  ClickCount,
} from '../types/index.ts';

/** Decoupled Port Contract for Match Type Dilution & Cannibalization Analysis. */
export interface IMatchDilutionPort {
  detectDilution(
    searchTerms: readonly SearchTermRecord[],
    config?: DilutionDetectionConfig
  ): DilutionSummary;

  identifyHijackedClicks(
    exactRecord: SearchTermRecord,
    broadRecord: SearchTermRecord
  ): ClickCount;

  calculateInflationRatio(
    exactCpcMicros: CurrencyMicros,
    broadCpcMicros: CurrencyMicros
  ): number;

  calculateLostBudget(
    exactCpcMicros: CurrencyMicros,
    broadCpcMicros: CurrencyMicros,
    hijackedClicks: ClickCount
  ): CurrencyMicros;

  classifySeverity(inflationRatio: number): DilutionSeverity;

  findDilutedPairs(
    exactRecords: readonly SearchTermRecord[],
    broadRecords: readonly SearchTermRecord[],
    config?: DilutionDetectionConfig
  ): readonly DilutedQueryPair[];
}
