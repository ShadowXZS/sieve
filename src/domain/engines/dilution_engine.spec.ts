/**
 * Behavioral Unit Tests: Match-Type Dilution & Cannibalization Engine
 * File line ceiling: <= 200 lines.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { MatchDilutionEngine } from './dilution_engine.ts';
import type { SearchTermRecord, CurrencyMicros, ClickCount, ImpressionCount, QueryString, DilutionDetectionConfig } from '../types/index.ts';

function createTerm(overrides: Partial<SearchTermRecord>): SearchTermRecord {
  const rawQuery = overrides.rawQuery ?? ('sample query' as QueryString);
  return {
    rawQuery, normalizedQuery: overrides.normalizedQuery ?? rawQuery,
    campaignName: 'Campaign Alpha', adGroupName: 'AdGroup 1', matchType: 'BROAD',
    impressions: 100 as ImpressionCount, clicks: 10 as ClickCount, spendMicros: 20_000_000n as CurrencyMicros,
    conversions: 0, revenueMicros: 0n as CurrencyMicros, averageCpcMicros: 2_000_000n as CurrencyMicros,
    ...overrides,
  };
}

test('detectDilution on exact-broad CPC collision -> computes DilutedQueryPair inflation, lost budget, and CRITICAL severity', () => {
  const engine = new MatchDilutionEngine();
  const exactRecord = createTerm({ rawQuery: 'crm software' as QueryString, adGroupName: 'Exact AG', matchType: 'EXACT', clicks: 20 as ClickCount, spendMicros: 40_000_000n as CurrencyMicros, averageCpcMicros: 2_000_000n as CurrencyMicros });
  const broadRecord = createTerm({ rawQuery: 'crm software' as QueryString, adGroupName: 'Broad AG', matchType: 'BROAD', clicks: 50 as ClickCount, spendMicros: 225_000_000n as CurrencyMicros, averageCpcMicros: 4_500_000n as CurrencyMicros });

  const summary = engine.detectDilution([exactRecord, broadRecord]);
  assert.equal(summary.pairs.length, 1, 'Exact vs Broad collision must produce 1 diluted pair');
  assert.deepEqual(
    { exactCpc: summary.pairs[0].exactCpcMicros, broadCpc: summary.pairs[0].broadCpcMicros, ratio: summary.pairs[0].cpcInflationRatio, clicks: summary.pairs[0].hijackedClicks, lost: summary.pairs[0].budgetLostMicros, severity: summary.pairs[0].severity },
    { exactCpc: 2_000_000n, broadCpc: 4_500_000n, ratio: 2.25, clicks: 50, lost: 125_000_000n, severity: 'CRITICAL' },
    'DilutedQueryPair must reflect exact CPC inflation and lost budget'
  );
  assert.equal(engine.identifyHijackedClicks(exactRecord, broadRecord), 50, 'Hijacked clicks helper must return 50');
  assert.equal(engine.classifySeverity(2.25), 'CRITICAL', '2.25x inflation must classify as CRITICAL');
});

const NON_DILUTED_CASES: ReadonlyArray<{ label: string; terms: SearchTermRecord[] }> = [
  {
    label: 'unbenchmarked broad query',
    terms: [createTerm({ rawQuery: 'bespoke enterprise platform' as QueryString, matchType: 'BROAD', clicks: 30 as ClickCount, spendMicros: 90_000_000n as CurrencyMicros, averageCpcMicros: 3_000_000n as CurrencyMicros })],
  },
  { label: 'empty search term list', terms: [] },
  {
    label: 'broad and phrase CPC <= exact CPC',
    terms: [
      createTerm({ rawQuery: 'cloud storage' as QueryString, matchType: 'EXACT', clicks: 10 as ClickCount, spendMicros: 50_000_000n as CurrencyMicros, averageCpcMicros: 5_000_000n as CurrencyMicros }),
      createTerm({ rawQuery: 'cloud storage' as QueryString, matchType: 'BROAD', clicks: 20 as ClickCount, spendMicros: 60_000_000n as CurrencyMicros, averageCpcMicros: 3_000_000n as CurrencyMicros }),
      createTerm({ rawQuery: 'cloud storage' as QueryString, matchType: 'PHRASE', clicks: 15 as ClickCount, spendMicros: 75_000_000n as CurrencyMicros, averageCpcMicros: 5_000_000n as CurrencyMicros }),
    ],
  },
];

for (const tc of NON_DILUTED_CASES) {
  test(`detectDilution on ${tc.label} -> returns zero diluted pairs and 0n lost budget`, () => {
    const summary = new MatchDilutionEngine().detectDilution(tc.terms);
    assert.deepEqual(
      { pairs: summary.pairs.length, index: summary.dilutionIndexPercent, count: summary.dilutedQueryCount, lost: summary.totalBudgetLostMicros },
      { pairs: 0, index: 0, count: 0, lost: 0n },
      `${tc.label} must produce zero dilution`
    );
  });
}

test('calculateInflationRatio and calculateLostBudget with zero or non-inflated exact CPC -> return 0 without NaN', () => {
  const engine = new MatchDilutionEngine();
  assert.equal(engine.calculateInflationRatio(0n as CurrencyMicros, 5_000_000n as CurrencyMicros), 0, 'Zero exact CPC must yield 0 ratio');
  assert.equal(engine.calculateLostBudget(5_000_000n as CurrencyMicros, 3_000_000n as CurrencyMicros, 20 as ClickCount), 0n, 'Cheaper broad CPC must yield 0n lost budget');
  assert.equal(engine.calculateLostBudget(5_000_000n as CurrencyMicros, 5_000_000n as CurrencyMicros, 15 as ClickCount), 0n, 'Equal broad CPC must yield 0n lost budget');
});

test('detectDilution across multiple pairs with threshold config -> aggregates totals and applies filter criteria', () => {
  const engine = new MatchDilutionEngine();
  const terms = [
    createTerm({ rawQuery: 'cloud backup' as QueryString, matchType: 'EXACT', clicks: 10 as ClickCount, spendMicros: 20_000_000n as CurrencyMicros, averageCpcMicros: 2_000_000n as CurrencyMicros }),
    createTerm({ rawQuery: 'cloud backup' as QueryString, matchType: 'BROAD', clicks: 50 as ClickCount, spendMicros: 200_000_000n as CurrencyMicros, averageCpcMicros: 4_000_000n as CurrencyMicros }),
    createTerm({ rawQuery: 'data recovery' as QueryString, matchType: 'EXACT', clicks: 10 as ClickCount, spendMicros: 20_000_000n as CurrencyMicros, averageCpcMicros: 2_000_000n as CurrencyMicros }),
    createTerm({ rawQuery: 'data recovery' as QueryString, matchType: 'BROAD', clicks: 50 as ClickCount, spendMicros: 300_000_000n as CurrencyMicros, averageCpcMicros: 6_000_000n as CurrencyMicros }),
    createTerm({ rawQuery: 'general tech news' as QueryString, matchType: 'BROAD', clicks: 100 as ClickCount, spendMicros: 460_000_000n as CurrencyMicros, averageCpcMicros: 4_600_000n as CurrencyMicros }),
  ];

  const summary = engine.detectDilution(terms);
  assert.deepEqual(
    { count: summary.dilutedQueryCount, lost: summary.totalBudgetLostMicros, clicks: summary.totalDilutedClicks, spend: summary.totalDilutedSpendMicros, index: summary.dilutionIndexPercent, avgInf: summary.averageInflationRatio },
    { count: 2, lost: 300_000_000n, clicks: 100, spend: 500_000_000n, index: 50.0, avgInf: 2.5 },
    'DilutionSummary must aggregate multi-pair budget lost and weighted inflation'
  );

  const config: DilutionDetectionConfig = { minInflationRatio: 2.5, minHijackedClicks: 10 as ClickCount, minBudgetLostMicros: 150_000_000n as CurrencyMicros };
  const filtered = engine.detectDilution(terms, config);
  assert.equal(filtered.dilutedQueryCount, 1, 'Config thresholds must isolate qualifying pair');
  assert.equal(filtered.pairs[0].broadQuery, 'data recovery', 'Filtered pair must be data recovery');
});

test('findDilutedPairs across punctuation and whitespace variants -> normalizes queries across ad groups', () => {
  const exactAlpha = createTerm({ rawQuery: '[Enterprise - Backup!]' as QueryString, adGroupName: 'Alpha Exact Group', matchType: 'EXACT', clicks: 10 as ClickCount, spendMicros: 20_000_000n as CurrencyMicros, averageCpcMicros: 2_000_000n as CurrencyMicros });
  const phraseBeta = createTerm({ rawQuery: '  Enterprise,   Backup  ' as QueryString, adGroupName: 'Beta Phrase Group', matchType: 'PHRASE', clicks: 30 as ClickCount, spendMicros: 90_000_000n as CurrencyMicros, averageCpcMicros: 3_000_000n as CurrencyMicros });

  const pairs = new MatchDilutionEngine().findDilutedPairs([exactAlpha], [phraseBeta]);
  assert.equal(pairs.length, 1, 'Normalized queries must match despite brackets, commas, and spacing');
  assert.deepEqual(
    { ratio: pairs[0].cpcInflationRatio, lost: pairs[0].budgetLostMicros, severity: pairs[0].severity },
    { ratio: 1.5, lost: 30_000_000n, severity: 'SEVERE' },
    '1.5x phrase inflation must classify as SEVERE'
  );
});
