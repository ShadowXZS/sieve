/**
 * SIEVE Domain Core: Port Interfaces Index
 *
 * Clean Architecture decoupled port contracts for core computation engines:
 * - ITokenizerPort / INgramTokenizerPort: N-gram decomposition, stopword masking, FragmentedLongTail, Wilson bounds.
 * - IMatchDilutionPort: Query match type comparison, hijacked click detection, CPC inflation, lost budget.
 * - IConversionShieldPort / IGoogleAdsCollisionShieldPort: Safe-list collision guard & Exact Bracket-Lock fallback.
 * - IEconometricEnginePort: Live baselines, break-even bid ceilings, Cobb-Douglas convex reallocation yield.
 * - IAnalyticalDatabasePort: In-browser SQL querying, virtual table registration, diagnostic preset audits.
 */

export * from './tokenizer_port.ts';
export * from './dilution_port.ts';
export * from './shield_port.ts';
export * from './econometric_port.ts';
export * from './database_port.ts';
