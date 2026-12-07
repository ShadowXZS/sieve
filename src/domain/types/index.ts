/**
 * SIEVE Domain Core: Type Contracts & Schema Index
 *
 * Central domain exports adhering to Clean Architecture & Domain-Driven Design:
 * - Nominal branded primitive types & 7-state IngestionLifecycleState
 * - Search term entities, rawRowsEvaluated telemetry & AggregatedSearchQueryMetric
 * - Match dilution and CPC cannibalization records
 * - N-Gram aggregates, stopword masking & FragmentedLongTail contracts
 * - Safety shield CollisionMatchMode, collision verdicts & exclusion rules
 * - Econometric bid elasticity, BaselineAccountMetrics & Cobb-Douglas yield
 * - DuckDB analytical virtual table relational schemas
 */

export * from './primitives.ts';
export * from './search_term.ts';
export * from './dilution.ts';
export * from './ngram.ts';
export * from './shield.ts';
export * from './econometric.ts';
export * from './schema.ts';
