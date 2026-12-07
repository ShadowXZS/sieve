/**
 * SIEVE Domain Port: Econometric Bid Elasticity, Live Baselines & Cobb-Douglas Reallocation
 *
 * Clean Architecture port contract enforcing:
 * - True Cobb-Douglas diminishing returns `deltaConversions = (recoveredWaste / marginalCpa) ^ gamma`
 * - Live `BaselineAccountMetrics` derived exclusively from ingested records
 *   (banning `$100.00` CPA, `1.5x` ROAS, `44,195`, or `100,000` hardcoded fallbacks)
 * Strict Dependency Rule: Depends ONLY on `src/domain/types`.
 */

import type {
  BaselineAccountMetrics,
  BidElasticitySpectrum,
  ConvexReallocationYield,
  SpendWaterfallSpectrum,
  ElasticityZone,
  CurrencyMicros,
  SearchTermRecord,
} from '../types/index.ts';

/** Reallocation model configuration parameters. */
export interface ReallocationOptions {
  /** Cobb-Douglas elasticity damping exponent gamma (standard domain range: 0.70 to 0.85). */
  readonly gammaDamping?: number;
  /** Annualization multiplier for monetary yield projection (e.g., 12 for monthly). */
  readonly annualizationMultiplier?: number;
  /** Explicit marginal CPA override in integer micro-units for Cobb-Douglas scaling. */
  readonly marginalCpaMicros?: CurrencyMicros;
  /** Live baseline account metrics derived exclusively from ingested data. */
  readonly baselineMetrics?: BaselineAccountMetrics;
}

/** Decoupled Port Contract for Econometric Bid Elasticity & Capital Optimization. */
export interface IEconometricEnginePort {
  /** Computes break-even maximum bid ceiling: `AdGroup CVR * Target CPA`. */
  computeBreakEvenBidCeiling(
    conversionRate: number,
    targetCpaMicros: CurrencyMicros
  ): CurrencyMicros;

  /** Maps the bid elasticity spectrum between converting and non-converting auctions. */
  mapElasticitySpectrum(
    searchTerms: readonly SearchTermRecord[],
    targetCpaMicros?: CurrencyMicros
  ): BidElasticitySpectrum;

  /** Classifies an observed cost-per-click into an econometric elasticity zone. */
  classifyElasticityZone(
    cpcMicros: CurrencyMicros,
    optimalCeilingMicros: CurrencyMicros
  ): ElasticityZone;

  /**
   * Computes live account baseline metrics exclusively from ingested search term records.
   * Zero hardcoded fallbacks (`$100.00` CPA, `1.5x` ROAS, `44,195`, `100,000`) permitted.
   */
  computeLiveBaselineMetrics?(
    searchTerms: readonly SearchTermRecord[]
  ): BaselineAccountMetrics;

  /**
   * Computes convex reallocation yield via true Cobb-Douglas diminishing returns:
   * `deltaConversions = (recoveredWaste / marginalCpa) ^ gamma` (`gamma` in `[0.70, 0.85]`).
   */
  computeConvexReallocationYield(
    recoveredWasteMicros: CurrencyMicros,
    baselineSpendMicros: CurrencyMicros,
    baselineConversions: number,
    targetCpaMicros: CurrencyMicros,
    options?: ReallocationOptions
  ): ConvexReallocationYield;

  /** Decomposes total advertising spend into the four-tier spend waterfall spectrum. */
  computeSpendWaterfall(
    searchTerms: readonly SearchTermRecord[],
    targetCpaMicros: CurrencyMicros,
    options?: { readonly optimalBidCeilingMicros?: CurrencyMicros; readonly minClicks?: number }
  ): SpendWaterfallSpectrum;
}
