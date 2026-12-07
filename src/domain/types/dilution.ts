/**
 * SIEVE Domain Core: Match Type Dilution & Cannibalization Models
 *
 * Models query pairs where loose targeting (phrase or broad match) cannibalizes
 * exact match search intent, inflating CPC and draining campaign budgets.
 * All monetary values use integer micro-units to prevent IEEE-754 drift.
 */

import type {
  CurrencyMicros,
  ClickCount,
  QueryString,
} from './primitives.ts';

/** Qualitative dilution severity classifying the economic impact of cannibalization. */
export type DilutionSeverity = 'NEGLIGIBLE' | 'MODERATE' | 'SEVERE' | 'CRITICAL';

/**
 * Represents a pair of conflicting queries where a broad or phrase match
 * cannibalized traffic that should have routed to an exact match keyword benchmark,
 * incurring cost-per-click inflation and budget waste.
 */
export interface DilutedQueryPair {
  readonly exactQuery: QueryString;
  readonly broadQuery: QueryString;
  readonly exactCpcMicros: CurrencyMicros;
  readonly broadCpcMicros: CurrencyMicros;
  readonly cpcInflationRatio: number;
  readonly hijackedClicks: ClickCount;
  readonly budgetLostMicros: CurrencyMicros;
  readonly severity?: DilutionSeverity;
}

/** Aggregated summary of match dilution across an advertising account or campaign. */
export interface DilutionSummary {
  readonly dilutionIndexPercent: number;
  readonly totalBudgetLostMicros: CurrencyMicros;
  readonly dilutedQueryCount: number;
  readonly averageInflationRatio: number;
  readonly pairs: readonly DilutedQueryPair[];
  readonly totalDilutedClicks?: ClickCount;
  readonly totalDilutedSpendMicros?: CurrencyMicros;
}

/** Diagnostic configuration thresholds for detecting match type dilution. */
export interface DilutionDetectionConfig {
  readonly minInflationRatio: number;
  readonly minHijackedClicks: ClickCount;
  readonly minBudgetLostMicros: CurrencyMicros;
}
