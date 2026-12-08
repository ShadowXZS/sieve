/**
 * Behavioral Unit Tests: N-Gram Tokenizer & Intent Classification Engine
 * File line ceiling: <= 200 lines.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { NgramTokenizerEngine } from './tokenizer_engine.ts';
import type { QueryString, TokenString, ClickCount, SearchTermRecord, CurrencyMicros, ImpressionCount } from '../types/index.ts';

function createTerm(overrides: Partial<SearchTermRecord>): SearchTermRecord {
  return {
    rawQuery: 'sample query' as QueryString, normalizedQuery: 'sample query' as QueryString,
    campaignName: 'Campaign A', adGroupName: 'AdGroup 1', matchType: 'BROAD',
    impressions: 50 as ImpressionCount, clicks: 1 as ClickCount, spendMicros: 5_000_000n as CurrencyMicros,
    conversions: 0, revenueMicros: 0n as CurrencyMicros, averageCpcMicros: 5_000_000n as CurrencyMicros,
    ...overrides,
  };
}

test('tokenize with punctuation and mixed case -> emits normalized unigrams and bigrams', () => {
  const engine = new NgramTokenizerEngine();
  const query = 'Enterprise, Cloud - Backup! Tools' as QueryString;
  assert.deepEqual(
    engine.tokenize(query, { minDegree: 1, maxDegree: 2 }),
    ['enterprise', 'cloud', 'backup', 'tools', 'enterprise cloud', 'cloud backup', 'backup tools'],
    'minDegree=1..2 must emit normalized unigrams followed by bigrams'
  );
  assert.deepEqual(engine.tokenize(query), ['enterprise', 'cloud', 'backup', 'tools'], 'Default tokenize must emit unigrams');
});

test('applyStopwordMask and topBleedRoots -> suppress syntactic stopwords while retaining semantic roots', () => {
  const engine = new NgramTokenizerEngine();
  const bleedRoots = engine.topBleedRoots([
    createTerm({ rawQuery: 'Software with backup for teams' as QueryString, normalizedQuery: 'software with backup for teams' as QueryString, clicks: 1 as ClickCount, spendMicros: 15_000_000n as CurrencyMicros }),
  ]).map((r) => r.tokenText);

  assert.ok(['software', 'backup', 'teams'].every((t) => bleedRoots.includes(t as TokenString)), 'Semantic roots must be retained');
  assert.ok(['with', 'for'].every((t) => !bleedRoots.includes(t as TokenString)), 'Prepositions must be excluded from bleed roots');
  assert.deepEqual(
    engine.applyStopwordMask(['software', 'with', 'backup', 'for', 'teams'] as TokenString[]),
    ['software', 'backup', 'teams'],
    'applyStopwordMask must strip syntactic stopwords'
  );
});

test('aggregateTokens across sub-click and multi-click queries -> rolls up occurrences, sub-clicks, and micro spend', () => {
  const aggregated = new NgramTokenizerEngine().aggregateTokens([
    createTerm({ rawQuery: 'cloud backup software' as QueryString, normalizedQuery: 'cloud backup software' as QueryString, clicks: 1 as ClickCount, spendMicros: 12_500_000n as CurrencyMicros, conversions: 0 }),
    createTerm({ rawQuery: 'fast cloud backup' as QueryString, normalizedQuery: 'fast cloud backup' as QueryString, clicks: 2 as ClickCount, spendMicros: 25_500_000n as CurrencyMicros, conversions: 0 }),
    createTerm({ rawQuery: 'cloud enterprise backup' as QueryString, normalizedQuery: 'cloud enterprise backup' as QueryString, clicks: 5 as ClickCount, spendMicros: 100_000_000n as CurrencyMicros, conversions: 1 }),
  ]);

  const backup = aggregated.find((m) => m.tokenText === 'backup');
  assert.ok(backup, 'Shared token "backup" must appear in aggregated output');
  assert.deepEqual(
    { occ: backup.occurrences, sub: backup.subClickQueriesCount, clicks: backup.totalClicks, spend: backup.totalSpendMicros, conv: backup.conversions, cpc: backup.averageCpcMicros },
    { occ: 3, sub: 2, clicks: 8, spend: 138_000_000n, conv: 1, cpc: 17_250_000n },
    'Aggregated token metrics must preserve exact integer micro-units'
  );
});

test('calculateWilsonScore across zero-trial, zero-success, and 10% conversion samples -> yields valid confidence bounds', () => {
  const engine = new NgramTokenizerEngine();
  const zeroConv = engine.calculateWilsonScore(100, 0, 1.96);
  assert.ok(zeroConv.lowerBound === 0 && Math.abs(zeroConv.upperBound - 3.8416 / 103.8416) < 1e-6, '0/100 Wilson upper bound must match analytical formula');

  const tenConv = engine.calculateWilsonScore(100, 10, 1.96);
  assert.ok(tenConv.lowerBound > 0.05 && tenConv.lowerBound < 0.08 && tenConv.upperBound > 0.14 && tenConv.upperBound < 0.18, '10/100 Wilson interval must bracket 10%');

  const zeroTrials = engine.calculateWilsonScore(0, 0);
  assert.deepEqual(zeroTrials, { lowerBound: 0, upperBound: 1 }, 'Zero trials must return full [0, 1] interval');
});

const TOKEN_CLASSIFICATION_CASES: ReadonlyArray<{ token: string; expected: string }> = [
  { token: 'tutorial', expected: 'INFORMATIONAL' },
  { token: 'how to', expected: 'INFORMATIONAL' },
  { token: 'jobs', expected: 'EMPLOYMENT' },
  { token: 'salary', expected: 'EMPLOYMENT' },
  { token: 'buy', expected: 'COMMERCIAL' },
  { token: 'pricing', expected: 'COMMERCIAL' },
  { token: 'sieve', expected: 'BRAND' },
  { token: 'salesforce', expected: 'BRAND' },
  { token: 'with', expected: 'SYNTACTIC_STOPWORD' },
  { token: 'and', expected: 'SYNTACTIC_STOPWORD' },
];

for (const tc of TOKEN_CLASSIFICATION_CASES) {
  test(`classifyToken("${tc.token}") -> classifies as ${tc.expected}`, () => {
    const engine = new NgramTokenizerEngine({ knownBrands: ['sieve', 'salesforce'] });
    assert.equal(engine.classifyToken(tc.token as TokenString), tc.expected, `Token "${tc.token}" must classify as ${tc.expected}`);
  });
}

test('topBleedRoots with syntactic stopwords -> suppresses all prohibited prepositions and articles', () => {
  const prohibited = ['and', 'with', 'for', 'in', 'to', 'at', 'by', 'from', 'a', 'an', 'the'];
  const terms = prohibited.map((word) =>
    createTerm({ rawQuery: `${word} cloud` as QueryString, normalizedQuery: `${word} cloud` as QueryString, clicks: 1 as ClickCount, spendMicros: 10_000_000n as CurrencyMicros })
  );
  const emitted = new Set(new NgramTokenizerEngine().topBleedRoots(terms).map((r) => r.tokenText));
  for (const stopword of prohibited) {
    assert.equal(emitted.has(stopword as TokenString), false, `Stopword "${stopword}" must be suppressed from topBleedRoots`);
  }
  assert.ok(emitted.has('cloud' as TokenString), 'Semantic root "cloud" must be retained');
});
