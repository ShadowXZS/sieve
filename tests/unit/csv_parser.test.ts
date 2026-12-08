/**
 * CSV Parser & Ingestion Normalization Unit Tests
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { useSieveStore } from '../../src/state/useSieveStore.ts';
import { cleanNumeric, detectColumnMapping, parseCsvTextToRecords } from '../../src/utils/csvParser.ts';

const PLATFORM_HEADER_CASES: ReadonlyArray<{ platform: string; headers: string[]; expected: [number, number, number, number] }> = [
  { platform: 'Google Ads', headers: ['Search term', 'Clicks', 'Cost', 'Conversions', 'Campaign'], expected: [0, 1, 2, 3] },
  { platform: 'Amazon PPC', headers: ['Customer Search Term', 'Clicks', 'Spend', '7 Day Total Orders (#)', 'Campaign Name'], expected: [0, 1, 2, 3] },
  { platform: 'Microsoft Ads', headers: ['Query', 'Clicks', 'Amount spent', 'Orders'], expected: [0, 1, 2, 3] },
];

for (const tc of PLATFORM_HEADER_CASES) {
  test(`detectColumnMapping on ${tc.platform} headers -> resolves query, clicks, cost, and conversions indices`, () => {
    const m = detectColumnMapping(tc.headers);
    assert.deepEqual([m.queryCol, m.clicksCol, m.costCol, m.conversionsCol], tc.expected, `${tc.platform} column mapping mismatch`);
  });
}

for (const tc of [
  { raw: '$1,234.50', expected: 1234.5 },
  { raw: '₹1,23,456.78', expected: 123456.78 },
  { raw: '€50.25', expected: 50.25 },
  { raw: '¥12,450', expected: 12450 },
  { raw: '£99.99', expected: 99.99 },
  { raw: '1,500', expected: 1500 },
]) {
  test(`cleanNumeric("${tc.raw}") -> strips currency symbol and grouping commas to ${tc.expected}`, () => {
    assert.strictEqual(cleanNumeric(tc.raw), tc.expected, `cleanNumeric("${tc.raw}") must equal ${tc.expected}`);
  });
}

test('useSieveStore handleParseSuccess and clearDataset -> preserves raw records without threshold zeroing and resets cleanly', () => {
  useSieveStore.getState().reset();
  assert.strictEqual(useSieveStore.getState().fileLoaded, false, 'Store must start with fileLoaded=false');

  useSieveStore.getState().handleParseSuccess({
    records: [{ sha256Hash: 'hash-1', keyword: 'enterprise crm', matchType: 'exact', clicks: 50, cost: 250, conversions: 0, confidenceScore: 0.65, hasCollision: false, createdAt: Date.now() }],
    summary: { totalKeywords: 1, totalWaste: 250, collisionCount: 0, avgConfidence: 0.65, exactLockedCount: 1 },
    currency: '$',
  });

  const loaded = useSieveStore.getState();
  assert.deepEqual(
    { loaded: loaded.fileLoaded, loading: loaded.isLoading, rec: loaded.records.length, fRec: loaded.filteredRecords.length, fKw: loaded.filteredKeywords.length },
    { loaded: true, loading: false, rec: 1, fRec: 1, fKw: 1 },
    'handleParseSuccess must hydrate filteredRecords without threshold zeroing'
  );

  useSieveStore.getState().clearDataset();
  const cleared = useSieveStore.getState();
  assert.deepEqual(
    { loaded: cleared.fileLoaded, rec: cleared.records.length, fRec: cleared.filteredRecords.length, kw: cleared.keywords.length },
    { loaded: false, rec: 0, fRec: 0, kw: 0 },
    'clearDataset must clear all dataset arrays and fileLoaded'
  );
});

test('parseCsvTextToRecords on Amazon PPC CSV -> computes marginal waste after target CPA allowance', () => {
  const amazonCsv = `Customer Search Term,Clicks,Spend,7 Day Total Orders (#)
"amazon wireless earbuds",120,"$1,450.50",0
"noise cancelling headphones",35,"$420.00",2`;
  const parsed = parseCsvTextToRecords(amazonCsv, 50);

  assert.strictEqual(parsed.currency, '$', 'Must detect USD symbol');
  assert.deepEqual(
    parsed.records.map((r) => ({ kw: r.keyword, clicks: r.clicks, cost: r.cost, conv: r.conversions, waste: r.marginalWaste })),
    [
      { kw: 'amazon wireless earbuds', clicks: 120, cost: 1450.5, conv: 0, waste: 1450.5 },
      { kw: 'noise cancelling headphones', clicks: 35, cost: 420, conv: 2, waste: 320 },
    ],
    'Marginal waste must subtract conversions * targetCPA'
  );
});

test('parseCsvTextToRecords with 4-decimal fractional spend -> hydrates store without RangeError', () => {
  const csv = `Search term,Clicks,Cost,Conversions
"fractional search term 1",10,175.5285,1.5
"micro spend search term 2",5,0.015,0
"precision drift term 3",20,0.1755285,0`;
  const parsed = parseCsvTextToRecords(csv, 50);
  assert.deepEqual(parsed.records.slice(0, 2).map((r) => r.cost), [175.5285, 0.015], 'Parsed cost must retain fractional precision');

  useSieveStore.getState().reset();
  assert.doesNotThrow(() => useSieveStore.getState().handleParseSuccess({ records: parsed.records }), 'Store micro-unit scaling must not throw RangeError');
  assert.deepEqual(
    { len: useSieveStore.getState().records.length, loaded: useSieveStore.getState().fileLoaded },
    { len: 3, loaded: true },
    'Store must hydrate all 3 fractional records'
  );
});
