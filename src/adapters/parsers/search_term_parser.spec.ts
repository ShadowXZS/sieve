/**
 * Behavioral Unit Tests: Multi-Platform Search Term Report Parser
 * File line ceiling: <= 200 lines.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SearchTermParser,
  parseSearchTermReport,
  parseCurrencyToMicros,
  normalizeMatchType,
} from './search_term_parser.ts';
import { detectPlatformFromHeaders } from './platform_detector.ts';

test('parseSearchTermReport on Google Ads TSV with preamble and Total row -> excludes metadata and maps SearchTermRecord fields', () => {
  const googleTsv = [
    'Search terms report',
    'Oct 1, 2026 - Oct 31, 2026',
    '',
    'Search term\tMatch type\tCampaign\tAd group\tImpressions\tClicks\tCost\tConversions\tConv. value',
    'running shoes\tExact match\tSearch - Shoes\tRunning Footwear\t1,500\t120\t$144.50\t12\t$360.00',
    'trail hiking boots\tPhrase match\tSearch - Boots\tHiking Gear\t800\t40\t$80.00\t2.5\t$125.00',
    'best outdoor sandals\tBroad match\tSearch - Sandals\tSandals\t500\t25\t$50.00\t0\t$0.00',
    'Total: Account\t--\t--\t--\t2,800\t185\t$274.50\t14.5\t$485.00',
  ].join('\n');

  const records = parseSearchTermReport(googleTsv);
  assert.equal(records.length, 3, 'Metadata and Total rows must be excluded');
  assert.deepEqual(
    { raw: records[0].rawQuery, camp: records[0].campaignName, ag: records[0].adGroupName, match: records[0].matchType, imp: records[0].impressions, clicks: records[0].clicks, spend: records[0].spendMicros, conv: records[0].conversions, rev: records[0].revenueMicros, cpc: records[0].averageCpcMicros },
    { raw: 'running shoes', camp: 'Search - Shoes', ag: 'Running Footwear', match: 'EXACT', imp: 1500, clicks: 120, spend: 144_500_000n, conv: 12, rev: 360_000_000n, cpc: 144_500_000n / 120n },
    'Row 0 must map exact Google Ads TSV columns into CurrencyMicros'
  );
  assert.equal(records[1].matchType, 'PHRASE', 'Row 1 must map Phrase match');
  assert.equal(records[1].conversions, 2.5, 'Row 1 must retain fractional conversions');
  assert.equal(records[2].matchType, 'BROAD', 'Row 2 must map Broad match');
});

const CURRENCY_MICROS_CASES: ReadonlyArray<{ input: string | number | undefined; expected: bigint }> = [
  { input: '$1,234.56', expected: 1_234_560_000n },
  { input: '€12.50', expected: 12_500_000n },
  { input: '£99.99', expected: 99_990_000n },
  { input: '$0.00', expected: 0n },
  { input: '$1.14', expected: 1_140_000n },
  { input: '1,234,567.89', expected: 1_234_567_890_000n },
  { input: '$0.05', expected: 50_000n },
  { input: '', expected: 0n },
  { input: undefined, expected: 0n },
  { input: '175.5285', expected: 175_528_500n },
  { input: '0.015', expected: 15_000n },
  { input: 175528.49999999997, expected: 175_528_500_000n },
  { input: 0.17552849999999998, expected: 175_528n },
  { input: '-$175.5285', expected: -175_528_500n },
  { input: '($175.5285)', expected: -175_528_500n },
  { input: NaN, expected: 0n },
];

for (const tc of CURRENCY_MICROS_CASES) {
  test(`parseCurrencyToMicros(${String(tc.input)}) -> converts to exact integer micros ${tc.expected}n`, () => {
    assert.equal(parseCurrencyToMicros(tc.input), tc.expected, `Input ${String(tc.input)} must map to ${tc.expected}n`);
  });
}

test('parseSearchTermReport with 4-decimal fractional costs -> ingests without RangeError', () => {
  const csv = [
    'Search term,Match type,Campaign,Ad group,Impressions,Clicks,Cost,Conversions,Conv. value',
    'fractional cost item,Exact,Camp A,Grp A,100,10,175.5285,1.5,350.25',
    'micro bid query,Phrase,Camp B,Grp B,50,5,0.015,0,0',
  ].join('\n');
  const records = parseSearchTermReport(csv);
  assert.deepEqual(
    records.map((r) => ({ spend: r.spendMicros, rev: r.revenueMicros })),
    [{ spend: 175_528_500n, rev: 350_250_000n }, { spend: 15_000n, rev: 0n }],
    'Fractional 4-decimal strings must scale cleanly into integer micros'
  );
});

test('SearchTermParser on Amazon PPC report -> maps customer search term and 7-day sales metrics', () => {
  const amazonCsv = [
    'Customer Search Term,Campaign Name,Ad Group Name,Match Type,Impressions,Clicks,Spend,7 Day Total Orders (#),7 Day Total Sales ($)',
    'wireless earbuds bluetooth,Audio Campaign,Earbuds,EXACT,2500,150,$225.00,15,$750.00',
    'noise cancelling headphones,Audio Campaign,Over-Ear,BROAD,1000,50,$100.00,4,$200.00',
  ].join('\n');

  const records = new SearchTermParser().parse(amazonCsv);
  assert.equal(records.length, 2, 'Must parse both Amazon PPC rows');
  assert.deepEqual(
    { raw: records[0].rawQuery, camp: records[0].campaignName, ag: records[0].adGroupName, match: records[0].matchType, spend: records[0].spendMicros, rev: records[0].revenueMicros, cpc: records[0].averageCpcMicros },
    { raw: 'wireless earbuds bluetooth', camp: 'Audio Campaign', ag: 'Earbuds', match: 'EXACT', spend: 225_000_000n, rev: 750_000_000n, cpc: 1_500_000n },
    'Amazon PPC row 0 must map 7-day metrics accurately'
  );
  assert.equal(records[1].spendMicros, 100_000_000n, 'Amazon PPC row 1 must map $100.00 spendMicros');
});

test('parseSearchTermReport on malformed CSV with quoted commas and blank lines -> recovers cleanly', () => {
  const messyCsv = [
    '',
    'Search term,Campaign,Ad group,Match type,Clicks,Cost,',
    '"shoes, running waterproof",Footwear Campaign,Road Running,Phrase,10,$15.50,',
    '"laptop ""ultra"" slim",Electronics,,Exact,5,$25.00,',
    ',,,,,',
    '   ',
  ].join('\n');

  const records = parseSearchTermReport(messyCsv);
  assert.equal(records.length, 2, 'Blank and delimiter-only lines must be skipped');
  assert.deepEqual(
    { raw: records[0].rawQuery, norm: records[0].normalizedQuery, match: records[0].matchType, spend: records[0].spendMicros, cpc: records[0].averageCpcMicros },
    { raw: 'shoes, running waterproof', norm: 'shoes running waterproof', match: 'PHRASE', spend: 15_500_000n, cpc: 1_550_000n },
    'Quoted commas must remain intact in rawQuery'
  );
  assert.equal(records[1].rawQuery, 'laptop "ultra" slim', 'Escaped double quotes must unescape cleanly');
});

test('parseSearchTermReport on Microsoft Ads report -> maps Delivered match type and Amount spent', () => {
  const msCsv = [
    'Query,Campaign,Ad group,Delivered match type,Impressions,Clicks,Amount spent,All conversions,Revenue',
    'accounting software,SaaS Campaign,Finance Group,Exact,3000,100,$250.00,10,"$1,000.00"',
    'cloud payroll,SaaS Campaign,HR Group,Phrase,1200,40,$80.00,2,$200.00',
  ].join('\n');
  const records = parseSearchTermReport(msCsv);
  assert.equal(records.length, 2, 'Microsoft Ads parser must ingest both rows');
  assert.deepEqual(
    { spend: records[0].spendMicros, rev: records[0].revenueMicros, cpc: records[0].averageCpcMicros, match1: records[1].matchType },
    { spend: 250_000_000n, rev: 1_000_000_000n, cpc: 2_500_000n, match1: 'PHRASE' },
    'Microsoft Ads metrics and match types must map accurately'
  );
});

for (const tc of [
  { input: 'Exact match', expected: 'EXACT' },
  { input: 'Phrase match', expected: 'PHRASE' },
  { input: 'Broad match', expected: 'BROAD' },
  { input: 'exact', expected: 'EXACT' },
  { input: 'PHRASE', expected: 'PHRASE' },
  { input: 'bRoAd', expected: 'BROAD' },
  { input: undefined, expected: 'BROAD' },
]) {
  test(`normalizeMatchType(${String(tc.input)}) -> returns ${tc.expected}`, () => {
    assert.equal(normalizeMatchType(tc.input), tc.expected, `Match type ${String(tc.input)} must normalize to ${tc.expected}`);
  });
}

test('parseSearchTermReport on 5,000 rows -> completes within 500ms budget with exact micros', () => {
  const rows = ['Search term,Campaign,Ad group,Match type,Impressions,Clicks,Cost,Conversions,Conv. value'];
  for (let i = 0; i < 5000; i++) rows.push(`"term query ${i}",Campaign ${i % 10},AdGroup ${i % 20},Exact,100,10,$12.50,1,$50.00`);
  const start = performance.now();
  const records = parseSearchTermReport(rows.join('\n'));
  const elapsed = performance.now() - start;

  assert.equal(records.length, 5000, 'Must parse all 5,000 rows without drop');
  assert.ok(elapsed < 500, `Parsing 5,000 rows took ${elapsed.toFixed(2)}ms; must stay under 500ms`);
});

for (const tc of [
  { headers: ['Search term', 'Match type', 'Cost'], expected: 'GOOGLE_ADS' },
  { headers: ['Customer Search Term', 'Spend', '7 Day Total Orders (#)'], expected: 'AMAZON_PPC' },
  { headers: ['Query', 'Amount spent', 'Delivered match type'], expected: 'MICROSOFT_ADS' },
  { headers: ['Random', 'Unknown'], expected: 'UNKNOWN' },
]) {
  test(`detectPlatformFromHeaders(${tc.headers[0]}) -> classifies as ${tc.expected}`, () => {
    assert.equal(detectPlatformFromHeaders(tc.headers), tc.expected, `Headers must resolve to ${tc.expected}`);
  });
}
