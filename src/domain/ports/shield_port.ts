/**
 * SIEVE Domain Port: Conversion Shield & Google Ads Match-Mode Collision Guard
 *
 * Enforces DEFECT-01: Evaluates candidate negative rules (`EXACT`, `PHRASE`, `BROAD`)
 * against converting `SafeListTerm` entries using Google Ads matching semantics
 * (`CollisionMatchMode`), escalating colliding rules to `EXACT` (`[term]`) so
 * converting queries blocked equals `0`.
 * Strict Dependency Rule: Depends ONLY on `src/domain/types`.
 */

import type {
  CollisionEvaluationResult,
  CollisionMatchMode,
  NegativeExclusionRule,
  SafeListCollisionAudit,
  SafeListTerm,
  ExclusionTargetLevel,
  PlatformMatchType,
  SearchTermRecord,
  QueryString,
  CurrencyMicros,
  CampaignId,
  AdGroupId,
} from '../types/index.ts';

/** Decoupled Port Contract for Conversion Protection & Collision Mitigation. */
export interface IConversionShieldPort {
  /** Registers proven converting terms (`conversions > 0`) into the conversion safe-list. */
  registerSafeListTerms(terms: readonly SafeListTerm[]): void;

  /** Retrieves all currently registered safe-list converting terms. */
  getSafeListTerms(): readonly SafeListTerm[];

  /**
   * Evaluates a candidate negative rule at `EXACT`, `PHRASE`, or `BROAD` against all
   * `SafeListTerm` records via Google Ads matching semantics (`CollisionMatchMode`),
   * escalating colliding candidates to `EXACT` (`[term]`) so converting queries blocked equals `0`.
   */
  evaluateCollision(
    candidate: QueryString,
    proposedMatchType?: PlatformMatchType
  ): CollisionEvaluationResult;

  /** Evaluates a batch of candidate negative terms against the safe-list in bulk. */
  evaluateBatchCollisions(
    candidates: readonly QueryString[],
    proposedMatchType?: PlatformMatchType
  ): readonly CollisionEvaluationResult[];

  /**
   * Evaluates a candidate explicitly under a `CollisionMatchMode`
   * (`EXACT` | `PHRASE_SUBSTRING` | `BROAD_TOKEN_SUBSET`), escalating to `EXACT` on collision.
   */
  evaluateMatchModeCollision?(
    candidate: QueryString,
    matchMode: CollisionMatchMode
  ): CollisionEvaluationResult;

  /** Audits negative rules against the safe-list to certify `convertingQueriesBlockedCount === 0`. */
  auditSafeListCollisions?(
    rules: readonly NegativeExclusionRule[]
  ): readonly SafeListCollisionAudit[];

  /** Enforces Exact Bracket-Lock (`[term]`) fallback when Broad/Phrase exclusions collide. */
  enforceBracketLockFallback(
    candidate: QueryString,
    collidingSafeTerms: readonly QueryString[],
    wasteMicros?: CurrencyMicros
  ): NegativeExclusionRule;

  /** Evaluates search term performance against target CPA and emits qualified negative candidates. */
  emitQualifiedNegativeCandidates(
    searchTerms: readonly SearchTermRecord[],
    targetCpaMicros: CurrencyMicros
  ): readonly NegativeExclusionRule[];

  /** Computes a deterministic SHA-256 fingerprint for rule idempotency. */
  computeRuleFingerprint(
    term: QueryString,
    matchType: PlatformMatchType,
    targetLevel: ExclusionTargetLevel,
    campaignId?: CampaignId,
    adGroupId?: AdGroupId
  ): string;
}

/** Strict Google Ads Match-Mode Collision Shield port requiring explicit mode & audit methods. */
export interface IGoogleAdsCollisionShieldPort extends IConversionShieldPort {
  evaluateMatchModeCollision(
    candidate: QueryString,
    matchMode: CollisionMatchMode
  ): CollisionEvaluationResult;

  auditSafeListCollisions(
    rules: readonly NegativeExclusionRule[]
  ): readonly SafeListCollisionAudit[];
}
