/**
 * Long-Tail & Match Dilution Analytical Engine Unit Tests
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { computeFragmentedLongTail, computeMatchTypeDilution } from '../../src/utils/executiveAnalytics.ts';
import type { PersistedNegativeKeyword } from '../../src/workers/protocol.ts';

function makeKw(overrides: Partial<PersistedNegativeKeyword>): PersistedNegativeKeyword {
  return {
    sha256Hash: `hash_${Math.random().toString(36).slice(2, 8)}`,
    keyword: 'sample', matchType: 'broad', formattedRule: 'sample', platform: 1,
    confidenceScore: 0.9, cost: 10, marginalWaste: 10, clicks: 1, conversions: 0,
    hasCollision: false, createdAt: Date.now(), ...overrides,
  };
}

test('computeFragmentedLongTail across 1,000 1-click "free" variations -> aggregates $3,000 waste and excludes 50-click term', () => {
  const keywords: PersistedNegativeKeyword[] = Array.from({ length: 1000 }, (_, i) =>
    makeKw({ sha256Hash: `hash_free_${i}`, keyword: `free query variation ${i}`, cost: 3.0, marginalWaste: 3.0, clicks: 1, createdAt: Date.now() - i * 10 })
  );
  keywords.push(makeKw({ sha256Hash: 'high_vol_converting', keyword: 'enterprise converting license', matchType: 'exact', formattedRule: '[enterprise converting license]', confidenceScore: 0.95, cost: 150.0, marginalWaste: 0, clicks: 50, conversions: 5 }));

  const result = computeFragmentedLongTail(keywords, 50, '$');
  assert.deepEqual(
    { q: result.total_long_tail_queries, c: result.total_long_tail_clicks, w: result.total_long_tail_waste },
    { q: 1000, c: 1000, w: 3000.0 },
    'Long-tail summary must aggregate only <= 2 click queries into $3,000.00'
  );
  const freeToken = result.root_tokens.find((t) => t.token === 'free');
  assert.deepEqual(
    { q: freeToken?.query_count, c: freeToken?.total_clicks, w: freeToken?.waste },
    { q: 1000, c: 1000, w: 3000.0 },
    'Root token "free" must roll up all 1,000 queries'
  );
});

test('computeFragmentedLongTail with <= 2 click root clusters and JPY currency -> rolls up shared roots and rounds JPY', () => {
  const result = computeFragmentedLongTail([
    makeKw({ sha256Hash: 'h1', keyword: 'free download manual pdf', cost: 6, marginalWaste: 6, clicks: 1 }),
    makeKw({ sha256Hash: 'h2', keyword: 'nikon camera manual free', cost: 10, marginalWaste: 10, clicks: 2 }),
    makeKw({ sha256Hash: 'h3', keyword: 'free user guide setup', cost: 8, marginalWaste: 8, clicks: 1 }),
    makeKw({ sha256Hash: 'h4', keyword: 'high traffic converting camera', matchType: 'phrase', cost: 120, marginalWaste: 0, clicks: 40, conversions: 3 }),
  ], 50, '$');

  assert.deepEqual({ q: result.total_long_tail_queries, c: result.total_long_tail_clicks, w: result.total_long_tail_waste }, { q: 3, c: 4, w: 24.0 }, '3 sub-click queries must sum to 4 clicks and $24.00 waste');
  const manual = result.root_tokens.find((t) => t.token === 'manual');
  assert.deepEqual({ q: manual?.query_count, c: manual?.total_clicks, w: manual?.waste }, { q: 2, c: 3, w: 16.0 }, 'Root "manual" must roll up 2 queries and $16.00 waste');

  const jpyResult = computeFragmentedLongTail([
    makeKw({ sha256Hash: 'j1', keyword: 'free guide 1', cost: 1250.6, marginalWaste: 1250.6, clicks: 1 }),
    makeKw({ sha256Hash: 'j2', keyword: 'free guide 2', cost: 1250.6, marginalWaste: 1250.6, clicks: 1 }),
  ], 5000, '¥');
  assert.strictEqual(jpyResult.total_long_tail_waste, 2501, 'JPY long-tail waste must round to zero decimals');
});

test('computeMatchTypeDilution on exact vs broad CPC spread -> isolates hijacked queries under 10ms', () => {
  const keywords = [
    makeKw({ sha256Hash: 'ex_shoes', keyword: 'running shoes', matchType: 'exact', formattedRule: '[running shoes]', cost: 60, clicks: 50, conversions: 5 }),
    makeKw({ sha256Hash: 'br_shoes', keyword: 'running shoes', matchType: 'broad', cost: 200, clicks: 80, conversions: 2 }),
    makeKw({ sha256Hash: 'ex_coat', keyword: 'winter coat', matchType: 'exact', formattedRule: '[winter coat]', cost: 80, clicks: 40, conversions: 4 }),
    makeKw({ sha256Hash: 'br_coat', keyword: 'winter coat', matchType: 'broad', cost: 210, clicks: 60, conversions: 1 }),
  ];

  const t0 = performance.now();
  const result = computeMatchTypeDilution(keywords, '$');
  const durationMs = performance.now() - t0;

  assert.ok(durationMs < 10, `Dilution evaluation took ${durationMs.toFixed(3)}ms; expected < 10ms`);
  assert.deepEqual({ count: result.diluted_queries_count, lost: result.budget_lost }, { count: 2, lost: 194.0 }, 'Total budget lost must equal $104 + $90 = $194.00');
  assert.deepEqual(
    result.items.map((i) => ({ q: i.query, ex: i.exact_cpc, br: i.broad_cpc, lost: i.budget_lost, ratio: i.cpc_inflation_ratio })),
    [
      { q: 'running shoes', ex: 1.2, br: 2.5, lost: 104.0, ratio: 2.08 },
      { q: 'winter coat', ex: 2.0, br: 3.5, lost: 90.0, ratio: 1.75 },
    ],
    'Per-query dilution metrics must match excess CPC formulas'
  );
});

test('computeMatchTypeDilution on unbenchmarked broad traffic -> returns zero dilution', () => {
  const result = computeMatchTypeDilution([
    makeKw({ sha256Hash: 'only_broad', keyword: 'standalone query without exact match', cost: 50, clicks: 25, conversions: 1 }),
  ], '$');
  assert.deepEqual({ count: result.diluted_queries_count, lost: result.budget_lost, idx: result.dilution_index, len: result.items.length }, { count: 0, lost: 0, idx: 0, len: 0 }, 'Unbenchmarked broad traffic must yield zero dilution');
});
