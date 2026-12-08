/**
 * Platform Formatters, Syntax Normalizers, Scripts & Intent Presets Unit Tests
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { formatGoogleAdsEditorTSV } from '../../src/formatters/clipboard.ts';
import { normalizeAmazonKeyword } from '../../src/formatters/syntax.ts';
import { generateGoogleAdsScript } from '../../src/formatters/scripts.ts';
import { matchIntentPresets, filterKeywordsByPresets } from '../../src/presets/dictionaries.ts';
import { PlatformSchema, type PersistedNegativeKeyword } from '../../src/workers/protocol.ts';

function createMockKeyword(overrides: Partial<PersistedNegativeKeyword> = {}): PersistedNegativeKeyword {
  return {
    sha256Hash: `hash_${Math.random().toString(36).substring(2, 9)}`,
    keyword: 'free trial software', matchType: 'phrase', formattedRule: '"free trial software"',
    platform: PlatformSchema.GoogleAds, confidenceScore: 0.95, marginalWaste: 145.5,
    hasCollision: false, createdAt: Date.now(),
    scope: { campaign: 'US_Search_NonBrand', adGroup: 'Software_Core' },
    ...overrides,
  };
}

test('formatGoogleAdsEditorTSV across match types and collision locks -> outputs 4-column TSV with Negative Exact escalation', () => {
  const tsv = formatGoogleAdsEditorTSV([
    createMockKeyword({ keyword: 'free download', matchType: 'phrase', scope: { campaign: 'Camp_Alpha', adGroup: 'AdGroup_1' } }),
    createMockKeyword({ keyword: 'cheap crack keygen', matchType: 'broad', scope: { campaign: 'Camp_Alpha', adGroup: 'AdGroup_2' } }),
    createMockKeyword({ keyword: 'competitor login portal', matchType: 'exact', scope: { campaign: 'Camp_Beta' }, hasCollision: true }),
  ]);
  assert.deepEqual(
    tsv.trim().split('\n'),
    [
      'Campaign\tAd Group\tKeyword Text\tCriterion Type',
      'Camp_Alpha\tAdGroup_1\tfree download\tNegative Phrase',
      'Camp_Alpha\tAdGroup_2\tcheap crack keygen\tNegative Broad',
      'Camp_Beta\t\tcompetitor login portal\tNegative Exact',
    ],
    'TSV rows must format Campaign, Ad Group, Keyword Text, and Criterion Type'
  );
});

test('formatGoogleAdsEditorTSV with embedded tabs and newlines -> sanitizes delimiters to preserve 4-column alignment', () => {
  const lines = formatGoogleAdsEditorTSV([
    createMockKeyword({ keyword: 'invalid\ttab\r\nterm', matchType: 'phrase', scope: { campaign: 'Clean\tCampaign', adGroup: 'Clean\nAdGroup' } }),
  ]).trim().split('\n');
  assert.strictEqual(lines.length, 2, 'Embedded linebreaks must not split TSV rows');
  const cols = lines[1].split('\t');
  assert.ok(cols.length === 4 && !cols[2].includes('\t'), 'Tabs inside fields must be sanitized');
});

test('normalizeAmazonKeyword with punctuation and modifiers -> strips brackets, quotes, and symbols', () => {
  const res = normalizeAmazonKeyword('["+cheap-deals! & *discounts*? @home"]', 'phrase');
  assert.ok(res.isValid && !/[[\]"+*?!&]/.test(res.normalizedText), 'Amazon normalizer must strip disallowed punctuation');
  assert.strictEqual(res.matchType, 'Negative Phrase', 'Phrase input must map to Negative Phrase');
});

for (const tc of [
  { label: '> 10 words', input: 'one two three four five six seven eight nine ten eleven', expectedMsg: '10 words' },
  { label: '> 80 characters', input: 'a'.repeat(81), expectedMsg: '80 character' },
]) {
  test(`normalizeAmazonKeyword exceeding ${tc.label} -> rejects with validation error`, () => {
    const res = normalizeAmazonKeyword(tc.input, 'exact');
    assert.strictEqual(res.isValid, false, `Input exceeding ${tc.label} must be rejected`);
    assert.ok(res.errors.some((e) => e.toLowerCase().includes(tc.expectedMsg)), `Errors must mention "${tc.expectedMsg}"`);
  });
}

test('normalizeAmazonKeyword on broad match -> coerces matchType to Negative Exact or Negative Phrase', () => {
  const res = normalizeAmazonKeyword('budget sample', 'broad');
  assert.ok(res.matchType === 'Negative Exact' || res.matchType === 'Negative Phrase', 'Amazon PPC must disallow Negative Broad');
});

test('generateGoogleAdsScript -> emits valid ES6 main() with embedded rules and zero network calls', () => {
  const script = generateGoogleAdsScript([
    createMockKeyword({ keyword: 'free download crack', matchType: 'exact', scope: { campaign: 'Alpha_Campaign' } }),
    createMockKeyword({ keyword: 'diy cheap tutorial', matchType: 'phrase', scope: { campaign: 'Beta_Campaign' } }),
  ], { batchSize: 50 });

  assert.doesNotThrow(() => new Function(script), 'Generated Ads Script must parse as valid JS');
  assert.ok(script.includes('function main()') && script.includes('free download crack') && script.includes('Alpha_Campaign'), 'Script must define main() and embed targets');
  for (const forbidden of ['require(', 'import ', 'fetch(', 'XMLHttpRequest', 'http://', 'https://']) {
    assert.ok(!script.includes(forbidden), `Generated script must forbid "${forbidden}"`);
  }
});

for (const tc of [
  { query: 'software engineer salary in tech', preset: 'B2B', expectedToken: 'salary' },
  { query: 'crm software free download crack', preset: 'B2B', expectedToken: undefined },
  { query: 'running shoes user manual and repair guide', preset: 'ECOMMERCE', expectedToken: 'repair' },
  { query: 'plumber apprenticeship and certification school', preset: 'LOCAL_SERVICES', expectedToken: undefined },
]) {
  test(`matchIntentPresets("${tc.query}") -> flags ${tc.preset} waste intent`, () => {
    const match = matchIntentPresets(tc.query);
    assert.ok(match.matchedPresets.includes(tc.preset as never), `Query must match preset ${tc.preset}`);
    if (tc.expectedToken) assert.ok(match.matchedTokens.includes(tc.expectedToken), `Must capture token "${tc.expectedToken}"`);
  });
}

test('matchIntentPresets on substring "freeway" -> respects word boundaries with zero false positive', () => {
  assert.ok(!matchIntentPresets('freeway transport logistics').matchedTokens.includes('free'), '"free" must not match inside "freeway"');
});

test('filterKeywordsByPresets -> isolates keywords matching selected B2B and ECOMMERCE presets', () => {
  const keywords = [
    createMockKeyword({ keyword: 'enterprise software pricing' }),
    createMockKeyword({ keyword: 'software developer jobs and careers' }),
    createMockKeyword({ keyword: 'appliance repair pdf manual' }),
  ];
  assert.strictEqual(filterKeywordsByPresets(keywords, ['B2B']).length, 1, 'B2B filter must match 1 career query');
  assert.strictEqual(filterKeywordsByPresets(keywords, ['B2B', 'ECOMMERCE']).length, 2, 'Combined filter must match 2 queries');
});
