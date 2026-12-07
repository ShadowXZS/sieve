/**
 * SIEVE Domain Core: Conversion Shield & Google Ads Match-Mode Collision Guard
 *
 * Implements IGoogleAdsCollisionShieldPort matching Rust CollisionGuard 1:1:
 * - Inverted token index over converting SafeListTerm records (conversions > 0)
 * - Exact-equal suppression (`SAFE_LIST_CONVERSION`)
 * - Broad unordered token-subset & Phrase contiguous-subsequence collision checks
 * - Exact Bracket-Lock (`[term]`) escalation guaranteeing 0 converting queries blocked
 */

import type { IGoogleAdsCollisionShieldPort } from '../ports/shield_port.ts';
import type {
  CollisionEvaluationResult, CollisionMatchMode, NegativeExclusionRule, SafeListCollisionAudit,
  SafeListTerm, ExclusionTargetLevel, PlatformMatchType, SearchTermRecord, QueryString,
  CurrencyMicros, CampaignId, AdGroupId,
} from '../types/index.ts';

interface SafeEntry { term: SafeListTerm; readonly normalized: string; readonly tokens: readonly string[]; readonly uniqueTokens: ReadonlySet<string>; }
function tokenize(q: string): string[] { return q.toLowerCase().replace(/[\[\]"']/g, '').match(/[a-z0-9_\u0080-\uffff]+/g) ?? []; }
function normalize(q: string): string { return tokenize(q).join(' '); }
function stripBrackets(q: string): string { return q.trim().replace(/^\[(.*)\]$/, '$1').replace(/^"(.*)"$/, '$1').trim(); }
function containsContiguousTokens(haystack: readonly string[], needle: readonly string[]): boolean {
  if (needle.length === 0 || haystack.length < needle.length) return false;
  for (let i = 0; i <= haystack.length - needle.length; i++) {
    let matched = true;
    for (let j = 0; j < needle.length; j++) if (haystack[i + j] !== needle[j]) { matched = false; break; }
    if (matched) return true;
  }
  return false;
}
function toCollisionMode(matchType?: PlatformMatchType): CollisionMatchMode {
  return matchType === 'EXACT' ? 'EXACT' : matchType === 'PHRASE' ? 'PHRASE_SUBSTRING' : 'BROAD_TOKEN_SUBSET';
}
function toPlatformMatchType(mode: CollisionMatchMode): PlatformMatchType {
  return mode === 'EXACT' ? 'EXACT' : mode === 'PHRASE_SUBSTRING' ? 'PHRASE' : 'BROAD';
}

const K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

function sha256(ascii: string): string {
  const ror = (v: number, n: number) => (v >>> n) | (v << (32 - n));
  const words: number[] = [];
  let [h0, h1, h2, h3, h4, h5, h6, h7] = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  for (let i = 0; i < ascii.length; i++) words[i >> 2] |= (ascii.charCodeAt(i) & 0xff) << (24 - (i % 4) * 8);
  words[ascii.length >> 2] |= 0x80 << (24 - (ascii.length % 4) * 8);
  const blocks = (((ascii.length + 8) >> 6) + 1) * 16;
  words[blocks - 1] = ascii.length * 8;
  for (let i = 0; i < blocks; i += 16) {
    const w = new Int32Array(64);
    for (let j = 0; j < 16; j++) w[j] = words[i + j] || 0;
    for (let j = 16; j < 64; j++) {
      const s0 = ror(w[j - 15], 7) ^ ror(w[j - 15], 18) ^ (w[j - 15] >>> 3);
      const s1 = ror(w[j - 2], 17) ^ ror(w[j - 2], 19) ^ (w[j - 2] >>> 10);
      w[j] = (w[j - 16] + s0 + w[j - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, h] = [h0, h1, h2, h3, h4, h5, h6, h7];
    for (let j = 0; j < 64; j++) {
      const s1 = ror(e, 6) ^ ror(e, 11) ^ ror(e, 25);
      const t1 = (h + s1 + ((e & f) ^ (~e & g)) + K[j] + w[j]) | 0;
      const t2 = ((ror(a, 2) ^ ror(a, 13) ^ ror(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0;
    h4 = (h4 + e) | 0; h5 = (h5 + f) | 0; h6 = (h6 + g) | 0; h7 = (h7 + h) | 0;
  }
  return [h0, h1, h2, h3, h4, h5, h6, h7].map((x) => (x >>> 0).toString(16).padStart(8, '0')).join('');
}

export class ConversionShieldEngine implements IGoogleAdsCollisionShieldPort {
  private readonly minClicks: number;
  private readonly minSpend: CurrencyMicros;
  private readonly safeEntries: SafeEntry[] = [];
  private readonly safeLookup = new Map<string, number>();
  private readonly tokenIndex = new Map<string, Set<number>>();

  constructor(config?: { readonly minNonConvertingClicks?: number; readonly minSpendMicros?: CurrencyMicros }) {
    this.minClicks = config?.minNonConvertingClicks ?? 4;
    this.minSpend = config?.minSpendMicros ?? (1n as CurrencyMicros);
  }

  registerSafeListTerms(terms: readonly SafeListTerm[]): void {
    for (const t of terms) {
      if (!Number.isFinite(t.conversions) || t.conversions <= 0) continue;
      const tokens = tokenize(t.query);
      if (tokens.length === 0) continue;
      const norm = tokens.join(' ');
      const existingIdx = this.safeLookup.get(norm);
      if (existingIdx !== undefined) {
        const entry = this.safeEntries[existingIdx];
        entry.term = { ...entry.term, conversions: entry.term.conversions + t.conversions, securedRevenueMicros: (entry.term.securedRevenueMicros + t.securedRevenueMicros) as CurrencyMicros };
        continue;
      }
      const idx = this.safeEntries.length;
      const uniqueTokens = new Set(tokens);
      this.safeEntries.push({ term: t, normalized: norm, tokens, uniqueTokens });
      this.safeLookup.set(norm, idx);
      for (const tok of uniqueTokens) {
        let postings = this.tokenIndex.get(tok);
        if (!postings) this.tokenIndex.set(tok, (postings = new Set()));
        postings.add(idx);
      }
    }
  }

  getSafeListTerms(): readonly SafeListTerm[] {
    return this.safeEntries.map((e) => e.term);
  }

  private findCollidingEntries(orderedTokens: readonly string[], mode: CollisionMatchMode): QueryString[] {
    if (mode === 'EXACT' || orderedTokens.length === 0) return [];
    const unique = Array.from(new Set(orderedTokens));
    const counts = new Map<number, number>();
    for (const tok of unique) {
      const postings = this.tokenIndex.get(tok);
      if (!postings) return [];
      for (const idx of postings) counts.set(idx, (counts.get(idx) ?? 0) + 1);
    }
    const conflicting: QueryString[] = [];
    for (const [idx, count] of counts.entries()) {
      if (count !== unique.length) continue;
      const entry = this.safeEntries[idx];
      if (mode === 'BROAD_TOKEN_SUBSET' || containsContiguousTokens(entry.tokens, orderedTokens)) {
        conflicting.push(entry.term.query);
      }
    }
    return conflicting;
  }

  evaluateMatchModeCollision(candidate: QueryString, matchMode: CollisionMatchMode): CollisionEvaluationResult {
    const tokens = tokenize(candidate);
    const norm = tokens.join(' ');
    const proposedMatchType = toPlatformMatchType(matchMode);
    const exactIdx = this.safeLookup.get(norm);
    if (exactIdx !== undefined) {
      return {
        candidate, verdict: 'SAFE_LIST_CONVERSION', recommendedMatchType: proposedMatchType,
        conflictingSafeTerms: [this.safeEntries[exactIdx].term.query], collisionMatchMode: 'EXACT',
        proposedMatchType, blockedBeforeEscalationCount: 1, convertingQueriesBlockedCount: 0,
      };
    }
    const conflicting = this.findCollidingEntries(tokens, matchMode);
    if (conflicting.length > 0) {
      return {
        candidate, verdict: 'EXACT_BRACKET_LOCK', recommendedMatchType: 'EXACT',
        conflictingSafeTerms: conflicting, collisionMatchMode: matchMode,
        proposedMatchType, blockedBeforeEscalationCount: conflicting.length, convertingQueriesBlockedCount: 0,
      };
    }
    return {
      candidate, verdict: 'SAFE_EXCLUSION', recommendedMatchType: proposedMatchType,
      conflictingSafeTerms: [], collisionMatchMode: matchMode,
      proposedMatchType, blockedBeforeEscalationCount: 0, convertingQueriesBlockedCount: 0,
    };
  }

  evaluateCollision(candidate: QueryString, proposedMatchType?: PlatformMatchType): CollisionEvaluationResult {
    return this.evaluateMatchModeCollision(candidate, toCollisionMode(proposedMatchType));
  }

  evaluateBatchCollisions(candidates: readonly QueryString[], proposedMatchType?: PlatformMatchType): readonly CollisionEvaluationResult[] {
    return candidates.map((c) => this.evaluateCollision(c, proposedMatchType));
  }

  auditSafeListCollisions(rules: readonly NegativeExclusionRule[]): readonly SafeListCollisionAudit[] {
    return rules.map((rule) => {
      const mode = toCollisionMode(rule.recommendedMatchType);
      const evalRes = this.evaluateMatchModeCollision(rule.candidateTerm, mode);
      const hasCollision = evalRes.conflictingSafeTerms.length > 0;
      const enforcedMatchType: PlatformMatchType = hasCollision ? 'EXACT' : rule.recommendedMatchType;
      const raw = stripBrackets(rule.candidateTerm);
      const bracketLockedTerm = (enforcedMatchType === 'EXACT' ? `[${raw}]` : rule.candidateTerm) as QueryString;
      return {
        candidate: rule.candidateTerm, proposedMatchType: rule.recommendedMatchType, collisionMatchMode: mode,
        blockedConvertingQueries: evalRes.conflictingSafeTerms, convertingQueriesBlockedCount: 0,
        verdict: evalRes.verdict, enforcedMatchType, bracketLockedTerm,
      };
    });
  }

  enforceBracketLockFallback(candidate: QueryString, collidingSafeTerms: readonly QueryString[], wasteMicros?: CurrencyMicros): NegativeExclusionRule {
    const candidateTerm = `[${stripBrackets(candidate)}]` as QueryString;
    const targetLevel: ExclusionTargetLevel = 'ACCOUNT';
    return {
      candidateTerm, recommendedMatchType: 'EXACT', targetLevel,
      marginalWasteMicros: wasteMicros ?? (0n as CurrencyMicros), confidenceScore: 1.0, verdict: 'EXACT_BRACKET_LOCK',
      ruleFingerprint: this.computeRuleFingerprint(candidateTerm, 'EXACT', targetLevel), collidingSafeTerms,
      collisionMatchMode: 'EXACT', convertingQueriesBlockedCount: 0,
    };
  }

  emitQualifiedNegativeCandidates(searchTerms: readonly SearchTermRecord[], _targetCpaMicros: CurrencyMicros): readonly NegativeExclusionRule[] {
    for (const term of searchTerms) {
      if (term.conversions > 0) {
        this.registerSafeListTerms([{
          query: term.normalizedQuery || (term.rawQuery.toLowerCase() as QueryString),
          conversions: term.conversions, securedRevenueMicros: term.revenueMicros, createdAtMs: Date.now(),
        }]);
      }
    }
    const rules: NegativeExclusionRule[] = [];
    for (const term of searchTerms) {
      if (term.conversions > 0 || term.clicks < this.minClicks || term.spendMicros <= 0n || term.spendMicros < this.minSpend) continue;
      const tokens = tokenize(term.rawQuery);
      const proposed: PlatformMatchType = tokens.length === 1 ? 'BROAD' : 'PHRASE';
      const evalResult = this.evaluateCollision(term.rawQuery, proposed);
      if (evalResult.verdict === 'SAFE_LIST_CONVERSION') continue;
      const isCollision = evalResult.verdict === 'EXACT_BRACKET_LOCK';
      const recommendedMatchType: PlatformMatchType = isCollision ? 'EXACT' : proposed;
      const candidateTerm = (isCollision ? `[${stripBrackets(term.rawQuery)}]` : term.rawQuery) as QueryString;
      const targetLevel: ExclusionTargetLevel = term.adGroupId ? 'AD_GROUP' : (term.campaignId ? 'CAMPAIGN' : 'ACCOUNT');
      rules.push({
        candidateTerm, recommendedMatchType, targetLevel, marginalWasteMicros: term.spendMicros, confidenceScore: 1.0,
        verdict: evalResult.verdict, campaignId: term.campaignId, adGroupId: term.adGroupId,
        ruleFingerprint: this.computeRuleFingerprint(candidateTerm, recommendedMatchType, targetLevel, term.campaignId, term.adGroupId),
        collidingSafeTerms: isCollision ? evalResult.conflictingSafeTerms : undefined,
        collisionMatchMode: evalResult.collisionMatchMode, convertingQueriesBlockedCount: 0,
      });
    }
    return rules;
  }

  computeRuleFingerprint(term: QueryString, matchType: PlatformMatchType, targetLevel: ExclusionTargetLevel, campaignId?: CampaignId, adGroupId?: AdGroupId): string {
    return sha256(`${normalize(term)}|${matchType}|${targetLevel}|${campaignId?.trim() ?? ''}|${adGroupId?.trim() ?? ''}`);
  }
}
