/**
 * Behavioral Unit Tests: Conversion Shield & Negative Rule Staging Engine
 * File line ceiling: <= 200 lines.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { ConversionShieldEngine } from './shield_engine.ts';
import type { SearchTermRecord, CurrencyMicros, ClickCount, ImpressionCount, QueryString, SafeListTerm, CollisionMatchMode } from '../types/index.ts';

function createTerm(overrides: Partial<SearchTermRecord>): SearchTermRecord {
  const rawQuery = overrides.rawQuery ?? ('sample query' as QueryString);
  return {
    rawQuery, normalizedQuery: overrides.normalizedQuery ?? (rawQuery.toLowerCase() as QueryString),
    campaignName: 'Test Campaign', adGroupName: 'Test AdGroup', matchType: 'BROAD',
    impressions: 100 as ImpressionCount, clicks: 5 as ClickCount, spendMicros: 25_000_000n as CurrencyMicros,
    conversions: 0, revenueMicros: 0n as CurrencyMicros, averageCpcMicros: 5_000_000n as CurrencyMicros,
    ...overrides,
  };
}

test('emitQualifiedNegativeCandidates on converting query -> registers Safe-List entry and emits zero negative rules', () => {
  const engine = new ConversionShieldEngine();
  const convertingTerm = createTerm({ rawQuery: 'enterprise crm software' as QueryString, conversions: 3, clicks: 15 as ClickCount, spendMicros: 30_000_000n as CurrencyMicros, revenueMicros: 150_000_000n as CurrencyMicros });

  const rules = engine.emitQualifiedNegativeCandidates([convertingTerm], 20_000_000n as CurrencyMicros);
  assert.equal(rules.length, 0, 'Converting queries must never be emitted as negative candidates');
  const safeList = engine.getSafeListTerms();
  assert.equal(safeList.length, 1, 'Converting query must be indexed in Safe-List');
  assert.equal(safeList[0].query, 'enterprise crm software', 'Safe-List must retain exact query');
});

test('emitQualifiedNegativeCandidates below minClicks or with $0 spend -> filters out non-qualifying queries', () => {
  const engine = new ConversionShieldEngine({ minNonConvertingClicks: 4 });
  const rules = engine.emitQualifiedNegativeCandidates([
    createTerm({ rawQuery: 'cheap crm' as QueryString, clicks: 2 as ClickCount, spendMicros: 10_000_000n as CurrencyMicros }),
    createTerm({ rawQuery: 'free crm demo' as QueryString, clicks: 10 as ClickCount, spendMicros: 0n as CurrencyMicros }),
  ], 15_000_000n as CurrencyMicros);
  assert.equal(rules.length, 0, 'Queries below minClicks or with zero spend must be excluded');
});

test('ConversionShieldEngine Broad/Phrase collision -> forces EXACT bracket lock with zero blocked conversions', () => {
  const engine = new ConversionShieldEngine();
  engine.registerSafeListTerms([
    { query: 'orbitly' as QueryString, conversions: 5, securedRevenueMicros: 500_000_000n as CurrencyMicros, createdAtMs: Date.now() },
    { query: 'orbitly enterprise pro plan' as QueryString, conversions: 12, securedRevenueMicros: 1_200_000_000n as CurrencyMicros, createdAtMs: Date.now() },
  ]);

  const broadEval = engine.evaluateCollision('plan orbitly' as QueryString, 'BROAD');
  assert.deepEqual(
    { verdict: broadEval.verdict, match: broadEval.recommendedMatchType, blocked: broadEval.convertingQueriesBlockedCount },
    { verdict: 'EXACT_BRACKET_LOCK', match: 'EXACT', blocked: 0 },
    'Broad subset collision must lock to EXACT with 0 blocked conversions'
  );
  assert.ok(broadEval.conflictingSafeTerms.includes('orbitly enterprise pro plan' as QueryString), 'Conflicting safe term must be cited');

  const phraseSafe = engine.evaluateCollision('plan orbitly' as QueryString, 'PHRASE');
  assert.equal(phraseSafe.verdict, 'SAFE_EXCLUSION', 'Non-contiguous token order must remain safe under PHRASE');

  const rules = engine.emitQualifiedNegativeCandidates([createTerm({ rawQuery: 'pro plan' as QueryString, clicks: 12 as ClickCount, spendMicros: 45_000_000n as CurrencyMicros })], 10_000_000n as CurrencyMicros);
  assert.deepEqual(
    { term: rules[0].candidateTerm, match: rules[0].recommendedMatchType, verdict: rules[0].verdict, blocked: rules[0].convertingQueriesBlockedCount },
    { term: '[pro plan]', match: 'EXACT', verdict: 'EXACT_BRACKET_LOCK', blocked: 0 },
    'Phrase substring collision must emit bracket-locked [pro plan]'
  );
});

for (const tc of [
  { label: 'single negative token', rawQuery: 'torrent', clicks: 5, spendMicros: 50_000_000n, checkMatch: (m: string) => m === 'BROAD' },
  { label: '7-word query', rawQuery: 'can email marketing platform handle schools and colleges', clicks: 8, spendMicros: 60_000_000n, checkMatch: (m: string) => m === 'PHRASE' || m === 'EXACT' },
]) {
  test(`emitQualifiedNegativeCandidates on ${tc.label} -> assigns safe match type`, () => {
    const engine = new ConversionShieldEngine();
    const rules = engine.emitQualifiedNegativeCandidates([
      createTerm({ rawQuery: tc.rawQuery as QueryString, clicks: tc.clicks as ClickCount, spendMicros: tc.spendMicros as CurrencyMicros }),
    ], 10_000_000n as CurrencyMicros);
    assert.equal(rules.length, 1, `Must emit 1 rule for ${tc.label}`);
    assert.ok(tc.checkMatch(rules[0].recommendedMatchType), `Unexpected match type ${rules[0].recommendedMatchType} for ${tc.label}`);
    assert.equal(rules[0].verdict, 'SAFE_EXCLUSION', `${tc.label} must emit SAFE_EXCLUSION`);
  });
}

const MATCH_MODE_CASES: ReadonlyArray<{ candidate: string; mode: CollisionMatchMode; verdict: string; match: string }> = [
  { candidate: 'Running Shoes', mode: 'BROAD_TOKEN_SUBSET', verdict: 'SAFE_LIST_CONVERSION', match: 'EXACT' },
  { candidate: 'worth ultrawide', mode: 'BROAD_TOKEN_SUBSET', verdict: 'EXACT_BRACKET_LOCK', match: 'EXACT' },
  { candidate: 'worth ultrawide', mode: 'PHRASE_SUBSTRING', verdict: 'SAFE_EXCLUSION', match: 'PHRASE' },
  { candidate: 'keyboard price', mode: 'PHRASE_SUBSTRING', verdict: 'EXACT_BRACKET_LOCK', match: 'EXACT' },
  { candidate: 'free pdf', mode: 'BROAD_TOKEN_SUBSET', verdict: 'SAFE_EXCLUSION', match: 'BROAD' },
];

for (const tc of MATCH_MODE_CASES) {
  test(`evaluateMatchModeCollision("${tc.candidate}", ${tc.mode}) -> returns ${tc.verdict} with 0 blocked conversions`, () => {
    const engine = new ConversionShieldEngine();
    engine.registerSafeListTerms([
      { query: 'running shoes' as QueryString, conversions: 719, securedRevenueMicros: 7_190_000_000n as CurrencyMicros, createdAtMs: 1 },
      { query: 'ultrawide monitor worth it' as QueryString, conversions: 168.5, securedRevenueMicros: 1_685_000_000n as CurrencyMicros, createdAtMs: 1 },
      { query: 'mechanical keyboard price' as QueryString, conversions: 182, securedRevenueMicros: 1_820_000_000n as CurrencyMicros, createdAtMs: 1 },
      { query: 'free pdf manual' as QueryString, conversions: 0, securedRevenueMicros: 0n as CurrencyMicros, createdAtMs: 1 },
    ]);
    const res = engine.evaluateMatchModeCollision(tc.candidate as QueryString, tc.mode);
    assert.equal(res.verdict, tc.verdict, `Expected verdict ${tc.verdict}`);
    assert.equal(res.convertingQueriesBlockedCount, 0, 'Must never block converting queries');
    if (tc.verdict === 'EXACT_BRACKET_LOCK') assert.equal(res.recommendedMatchType, tc.match, 'Locked collision must enforce EXACT');
  });
}

test('auditSafeListCollisions, enforceBracketLockFallback, and computeRuleFingerprint -> enforce bracket locks and SHA-256 determinism', () => {
  const engine = new ConversionShieldEngine();
  engine.registerSafeListTerms([
    { query: 'ultrawide monitor worth it' as QueryString, conversions: 168.5, securedRevenueMicros: 1_685_000_000n as CurrencyMicros, createdAtMs: 1 },
  ]);

  const audit = engine.auditSafeListCollisions([{
    candidateTerm: 'worth ultrawide' as QueryString, recommendedMatchType: 'BROAD', targetLevel: 'ACCOUNT',
    marginalWasteMicros: 10_000_000n as CurrencyMicros, confidenceScore: 0.9, verdict: 'SAFE_EXCLUSION', ruleFingerprint: 'fp-1',
  }]);
  assert.deepEqual(
    { match: audit[0].enforcedMatchType, term: audit[0].bracketLockedTerm, blocked: audit[0].convertingQueriesBlockedCount },
    { match: 'EXACT', term: '[worth ultrawide]', blocked: 0 },
    'Audit must lock colliding candidate to [worth ultrawide]'
  );

  const fallback = engine.enforceBracketLockFallback('orbitly login' as QueryString, ['orbitly' as QueryString], 15_000_000n as CurrencyMicros);
  assert.equal(fallback.candidateTerm, '[orbitly login]', 'Fallback must bracket-lock term');

  const fp1 = engine.computeRuleFingerprint('orbitly login' as QueryString, 'EXACT', 'ACCOUNT');
  const fp2 = engine.computeRuleFingerprint('orbitly login' as QueryString, 'EXACT', 'ACCOUNT');
  assert.ok(fp1.length === 64 && fp1 === fp2, 'Rule fingerprint must be deterministic 64-char SHA-256 hex');
});
