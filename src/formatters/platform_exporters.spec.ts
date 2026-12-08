/**
 * Behavioral Specification: Platform Directive Export Engines
 * File line ceiling: <= 250 lines.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateGoogleAdsEditorTsv,
  generateAmazonBulkCsv,
  validatePlatformConstraints,
  createGoogleAdsBlob,
  createAmazonBulkBlob,
  downloadPlatformExport,
} from './platform_exporters.ts';
import type { NegativeExclusionRule } from '../domain/types/shield.ts';
import type { QueryString, CampaignId, AdGroupId, CurrencyMicros } from '../domain/types/primitives.ts';

function createRule(overrides: Partial<NegativeExclusionRule> = {}): NegativeExclusionRule {
  const term = (overrides.candidateTerm ?? 'test term') as QueryString;
  const campaignId = 'campaignId' in overrides ? overrides.campaignId : ('Campaign_01' as CampaignId);
  return {
    candidateTerm: term,
    recommendedMatchType: 'BROAD',
    targetLevel: 'CAMPAIGN',
    marginalWasteMicros: 10_000_000n as CurrencyMicros,
    confidenceScore: 0.95,
    verdict: 'SAFE_EXCLUSION',
    campaignId,
    ruleFingerprint: `fp_${Math.random().toString(36).substring(2, 9)}`,
    ...overrides,
  };
}

test('generateGoogleAdsEditorTsv with mixed match types and bracket lock -> emits TSV with exact criterion syntax', () => {
  const rules = [
    createRule({ candidateTerm: 'exact keyword' as QueryString, recommendedMatchType: 'EXACT', campaignId: 'Alpha_Campaign' as CampaignId, adGroupId: 'Main_AdGroup' as AdGroupId }),
    createRule({ candidateTerm: 'phrase keyword' as QueryString, recommendedMatchType: 'PHRASE', campaignId: 'Beta_Campaign' as CampaignId }),
    createRule({ candidateTerm: 'broad keyword' as QueryString, recommendedMatchType: 'BROAD', campaignId: undefined }),
    createRule({ candidateTerm: 'colliding keyword' as QueryString, recommendedMatchType: 'BROAD', verdict: 'EXACT_BRACKET_LOCK', campaignId: 'Gamma_Campaign' as CampaignId }),
  ];

  const lines = generateGoogleAdsEditorTsv(rules).split('\n');
  assert.deepEqual(
    lines,
    [
      'Campaign\tAd Group\tKeyword\tCriterion Type',
      'Alpha_Campaign\tMain_AdGroup\t[exact keyword]\tExact',
      'Beta_Campaign\t\t"phrase keyword"\tPhrase',
      '\t\tbroad keyword\tBroad',
      'Gamma_Campaign\t\t[colliding keyword]\tExact',
    ],
    'Google Ads Editor TSV must format Exact/Phrase/Broad and force bracket-locked collisions to Exact'
  );
});

test('generateAmazonBulkCsv with Broad/Phrase/Exact rules -> maps Broad fallback and escapes CSV commas', () => {
  const rules = [
    createRule({ candidateTerm: 'broad, with comma' as QueryString, recommendedMatchType: 'BROAD', targetLevel: 'CAMPAIGN', campaignId: 'SP_Campaign_01' as CampaignId }),
    createRule({ candidateTerm: 'phrase candidate' as QueryString, recommendedMatchType: 'PHRASE', targetLevel: 'AD_GROUP', campaignId: 'SP_Campaign_01' as CampaignId, adGroupId: 'SP_AdGroup_01' as AdGroupId }),
    createRule({ candidateTerm: 'exact candidate' as QueryString, recommendedMatchType: 'EXACT', targetLevel: 'CAMPAIGN', campaignId: 'SP_Campaign_02' as CampaignId }),
  ];

  const defaultLines = generateAmazonBulkCsv(rules).split('\n');
  assert.deepEqual(
    defaultLines,
    [
      'Record Type,Campaign ID,Ad Group ID,Keyword or Product Targeting,Match Type',
      'Campaign Negative Keyword,SP_Campaign_01,,"broad, with comma",Negative Phrase',
      'Negative Keyword,SP_Campaign_01,SP_AdGroup_01,phrase candidate,Negative Phrase',
      'Campaign Negative Keyword,SP_Campaign_02,,exact candidate,Negative Exact',
    ],
    'Amazon bulk CSV must escape commas and default Broad to Negative Phrase'
  );
  const exactCsv = generateAmazonBulkCsv(rules, { fallbackBroadMatchType: 'Negative Exact' });
  assert.strictEqual(exactCsv.split('\n')[1], 'Campaign Negative Keyword,SP_Campaign_01,,"broad, with comma",Negative Exact', 'Custom Broad fallback must emit Negative Exact');
});

test('validatePlatformConstraints with term > 80 characters -> emits LENGTH_EXCEEDED error', () => {
  const validResult = validatePlatformConstraints([createRule({ candidateTerm: 'short valid term' as QueryString })]);
  assert.ok(validResult.isValid && !validResult.hasLengthExceeded, 'Short term must pass length validation');

  const invalidResult = validatePlatformConstraints([createRule({ candidateTerm: 'a'.repeat(81) as QueryString })]);
  assert.ok(!invalidResult.isValid && invalidResult.hasLengthExceeded, '81-character term must fail length validation');
  const issue = invalidResult.issues.find((i) => i.code === 'LENGTH_EXCEEDED');
  assert.strictEqual(issue?.severity, 'error', 'LENGTH_EXCEEDED issue must carry error severity');
});

for (const tc of [
  { level: 'ACCOUNT' as const, count: 5001, expectedCode: 'CAPACITY_EXCEEDED_ACCOUNT' },
  { level: 'CAMPAIGN' as const, count: 10001, expectedCode: 'CAPACITY_EXCEEDED_CAMPAIGN' },
]) {
  test(`validatePlatformConstraints with ${tc.count} ${tc.level} rules -> emits ${tc.expectedCode}`, () => {
    const rules = Array.from({ length: tc.count }, (_, i) =>
      createRule({ candidateTerm: `neg_term_${i}` as QueryString, targetLevel: tc.level })
    );
    const result = validatePlatformConstraints(rules, { targetLevel: tc.level });
    assert.strictEqual(result.hasCapacityExceeded, true, `${tc.level} list exceeding limit must set hasCapacityExceeded`);
    assert.ok(result.issues.some((i) => i.code === tc.expectedCode), `Issues must include ${tc.expectedCode}`);
  });
}

test('createGoogleAdsBlob, createAmazonBulkBlob, and downloadPlatformExport -> build typed Blobs and revoke object URL', () => {
  if (typeof document === 'undefined') {
    (globalThis as unknown as { document: unknown }).document = {
      createElement: () => ({ click: () => {}, href: '', download: '' }),
      body: { appendChild: () => {}, removeChild: () => {} },
    };
  }
  const rules = [createRule({ candidateTerm: 'sample rule' as QueryString })];
  const tsvBlob = createGoogleAdsBlob(generateGoogleAdsEditorTsv(rules));
  const csvBlob = createAmazonBulkBlob(generateAmazonBulkCsv(rules));

  assert.strictEqual(tsvBlob.type, 'text/tab-separated-values;charset=utf-8', 'Google Ads Blob must carry TSV MIME type');
  assert.strictEqual(csvBlob.type, 'text/csv;charset=utf-8', 'Amazon Blob must carry CSV MIME type');

  let revokedUrl = '';
  const originalRevoke = URL.revokeObjectURL;
  URL.revokeObjectURL = (url: string) => { revokedUrl = url; };
  try {
    downloadPlatformExport(csvBlob, 'test.csv');
    assert.ok(revokedUrl.startsWith('blob:'), 'Download helper must revoke object URL to avoid memory leaks');
  } finally {
    URL.revokeObjectURL = originalRevoke;
  }
});
