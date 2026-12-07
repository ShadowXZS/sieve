/**
 * SIEVE Domain Core: Search Term Entity, Lossless Row Telemetry & Normalized Aggregation
 *
 * Enforces lossless CSV row accounting (`rawRowsEvaluated`) alongside normalized
 * query-level aggregation (`AggregatedSearchQueryMetric`) grouped by `normalizedQuery`.
 * All financial metrics use integer `CurrencyMicros`.
 */

import type {
  CurrencyMicros,
  ClickCount,
  ImpressionCount,
  QueryString,
  CampaignId,
  AdGroupId,
} from './primitives.ts';

/**
 * Platform match type variants discriminating ad network keyword targeting precision.
 */
export type PlatformMatchType = 'EXACT' | 'PHRASE' | 'BROAD';

/**
 * Immutable search term entity record representing a single ingested CSV row.
 */
export interface SearchTermRecord {
  readonly rawQuery: QueryString;
  readonly normalizedQuery: QueryString;
  readonly campaignName: string;
  readonly adGroupName: string;
  readonly matchType: PlatformMatchType;
  readonly impressions: ImpressionCount;
  readonly clicks: ClickCount;
  readonly spendMicros: CurrencyMicros;
  readonly conversions: number;
  readonly revenueMicros: CurrencyMicros;
  readonly averageCpcMicros: CurrencyMicros;
  readonly campaignId?: CampaignId;
  readonly adGroupId?: AdGroupId;
  readonly hasCollision?: boolean;
}

/**
 * Search term metrics aggregated by `normalizedQuery` across all matching CSV rows.
 * Guarantees top-waste rankings reflect cumulative query spend rather than a single row.
 */
export interface AggregatedSearchQueryMetric {
  /** Grouping key: lowercase, punctuation-stripped search term. */
  readonly normalizedQuery: QueryString;
  /** Representative raw query string preserved for operator display. */
  readonly representativeRawQuery: QueryString;
  /** Exact count of raw ingested rows merged into this normalized query group. */
  readonly occurrenceCount: number;
  /** Distinct campaign names observed for this normalized query. */
  readonly campaigns: readonly string[];
  /** Distinct ad group names observed for this normalized query. */
  readonly adGroups: readonly string[];
  /** Distinct platform match types observed for this normalized query. */
  readonly matchTypes: readonly PlatformMatchType[];
  /** Summed impressions across all rows sharing `normalizedQuery`. */
  readonly impressions: ImpressionCount;
  /** Summed clicks across all rows sharing `normalizedQuery`. */
  readonly clicks: ClickCount;
  /** Summed advertising expenditure across all rows in integer micro-units. */
  readonly spendMicros: CurrencyMicros;
  /** Summed attributed conversions across all rows sharing `normalizedQuery`. */
  readonly conversions: number;
  /** Summed conversion value / revenue across all rows in integer micro-units. */
  readonly revenueMicros: CurrencyMicros;
  /** Weighted average CPC in integer micro-units (`spendMicros / clicks`). */
  readonly averageCpcMicros: CurrencyMicros;
  /** Whether any row or Safe-List evaluation flags a conversion collision. */
  readonly hasCollision: boolean;
}

/**
 * Lossless aggregated metrics summary distinguishing raw row count from
 * normalized unique query groups (`DEFECT-04` & `DEFECT-05`).
 */
export interface SearchTermMetricsSummary {
  /** Exact count of raw CSV data rows evaluated (e.g., 100,000; never sampled/truncated). */
  readonly rawRowsEvaluated: number;
  /** Count of distinct `normalizedQuery` groups (`aggregatedUniqueQueries.length`). */
  readonly uniqueQueryCount: number;
  /** Total record count matching `rawRowsEvaluated` for legacy consumers. */
  readonly recordCount: number;
  /** Query-level rollups grouped by `normalizedQuery`, summing clicks, impressions, spend, conversions, revenue, and occurrences. */
  readonly aggregatedUniqueQueries: readonly AggregatedSearchQueryMetric[];
  /** Sum of all ad impressions across raw rows. */
  readonly totalImpressions: ImpressionCount;
  /** Sum of all clicks across raw rows. */
  readonly totalClicks: ClickCount;
  /** Sum of all expenditure across raw rows in integer micro-units. */
  readonly totalSpendMicros: CurrencyMicros;
  /** Sum of all attributed conversions across raw rows. */
  readonly totalConversions: number;
  /** Sum of all revenue across raw rows in integer micro-units. */
  readonly totalRevenueMicros: CurrencyMicros;
  /** Weighted average cost-per-click across raw rows in integer micro-units. */
  readonly averageCpcMicros: CurrencyMicros;
}

/**
 * Filter criteria for filtering and partitioning collections of search term records.
 */
export interface SearchTermFilterCriteria {
  readonly matchTypes?: readonly PlatformMatchType[];
  readonly minSpendMicros?: CurrencyMicros;
  readonly minClicks?: ClickCount;
  readonly minImpressions?: ImpressionCount;
  readonly campaignName?: string;
  readonly adGroupName?: string;
}
