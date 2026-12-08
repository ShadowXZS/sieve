/**
 * High-Fidelity Vector PDF Synchronization & Multi-Currency Engine Tests
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { AuditOnePager } from '../../src/reports/pdf/AuditOnePager.tsx';
import { ForensicDeck } from '../../src/reports/pdf/ForensicDeck.tsx';
import { generatePdfBlob, verifyPdfSignature } from '../../src/reports/pdf/renderer.ts';
import { EXECUTIVE_COLOR_TOKENS, CERTIFIED_PDF_FONT, executivePdfStyles } from '../../src/reports/pdf/styles.ts';
import { calculateReallocationModel } from '../../src/reports/reallocation.ts';
import { computeExecutiveAnalytics, computeFragmentedLongTail, computeMatchTypeDilution } from '../../src/utils/executiveAnalytics.ts';
import { SUPPORTED_CURRENCIES } from '../../src/utils/currency.ts';
import { Chapter1Summary } from '../../src/reports/pdf/components/Chapter1Summary.tsx';
import { Chapter2Reallocation } from '../../src/reports/pdf/components/Chapter2Reallocation.tsx';
import { Chapter3SearchTerms } from '../../src/reports/pdf/components/Chapter3SearchTerms.tsx';
import type { KPISummary, SieveThresholds } from '../../src/state/useSieveStore.ts';
import type { PersistedNegativeKeyword } from '../../src/workers/protocol.ts';

const MOCK_KPI: KPISummary = { totalWaste: 18450.5, totalKeywords: 142, avgConfidence: 0.94, collisionCount: 7, exactLockedCount: 7, processedRows: 5000 };
const MOCK_THRESHOLDS: SieveThresholds = { targetCPA: 45, minClicks: 10, minSpend: 50, minConfidence: 0.85 };
const MOCK_KEYWORDS: PersistedNegativeKeyword[] = [
  { id: 'kw-1', keyword: 'free download crack', matchType: 'broad', clicks: 120, cost: 420.5, conversions: 0, marginalWaste: 420.5, confidenceScore: 0.98, hasCollision: false, sha256Hash: 'hash-1', createdAt: 1 },
  { id: 'kw-2', keyword: 'running shoes sale', matchType: 'exact', clicks: 80, cost: 240.0, conversions: 8, marginalWaste: 0, confidenceScore: 0.92, hasCollision: true, collidingTerm: 'official running shoes store', sha256Hash: 'hash-2', createdAt: 2 },
  { id: 'kw-3', keyword: 'expensive trial software', matchType: 'phrase', clicks: 6, cost: 150.0, conversions: 0, marginalWaste: 150.0, confidenceScore: 0.72, hasCollision: false, sha256Hash: 'hash-3', createdAt: 3 },
];

function collectText(el: unknown): string {
  if (!el) return '';
  if (typeof el === 'string' || typeof el === 'number') return String(el);
  if (Array.isArray(el)) return el.map(collectText).join('');
  if (typeof el !== 'object') return '';
  const node = el as { type?: unknown; props?: { children?: unknown } };
  if (typeof node.type === 'function') {
    try { return collectText((node.type as (p: unknown) => unknown)(node.props)); } catch { return ''; }
  }
  return collectText(node.props?.children);
}

describe('Vector PDF Synchronization & Multi-Currency Engine', () => {
  const reallocation = calculateReallocationModel({ recoveredWaste: MOCK_KPI.totalWaste, marginalCPA: 45, baselineSpend: 85000, baselineConversions: 850, baselineRevenue: 255000 });

  test('PDF shared styles -> export DejaVuSans font and 4-tier executive color tokens', () => {
    assert.equal(CERTIFIED_PDF_FONT, 'DejaVuSans', 'Certified PDF font must be DejaVuSans');
    assert.ok(EXECUTIVE_COLOR_TOKENS.wasteBleed && EXECUTIVE_COLOR_TOKENS.safeList && EXECUTIVE_COLOR_TOKENS.highRisk && EXECUTIVE_COLOR_TOKENS.reallocation && executivePdfStyles.page, 'Must export all 4 semantic palettes and page style');
  });

  test('AuditOnePager & ForensicDeck -> bind synchronized ExecutiveAnalytics, long-tail, and dilution props', () => {
    const analytics = computeExecutiveAnalytics(MOCK_KEYWORDS, MOCK_THRESHOLDS, MOCK_KPI, '$');
    const onePager = React.createElement(AuditOnePager, { organizationTitle: 'Apex Global Growth Ltd.', accentColor: '#10b981', currencySymbol: '$', kpi: MOCK_KPI, reallocation, topKeywords: MOCK_KEYWORDS, analytics, thresholds: MOCK_THRESHOLDS });
    assert.equal(onePager.props.analytics?.safeListProtection.collisionCount, 7, 'AuditOnePager must reflect collision count 7');

    const euAnalytics = computeExecutiveAnalytics(MOCK_KEYWORDS, MOCK_THRESHOLDS, MOCK_KPI, '€');
    const deck = React.createElement(ForensicDeck, {
      organizationTitle: 'EU Deck', currencySymbol: '€', kpi: MOCK_KPI, reallocation, keywords: MOCK_KEYWORDS,
      analytics: euAnalytics, thresholds: MOCK_THRESHOLDS, longTailResult: computeFragmentedLongTail(MOCK_KEYWORDS, 50, '€'), dilutionResult: computeMatchTypeDilution(MOCK_KEYWORDS, '€'),
    });
    assert.equal(deck.props.analytics?.exploratoryRisk.highRiskClicks, euAnalytics.exploratoryRisk.highRiskClicks, 'ForensicDeck must propagate exploratoryRisk clicks');
  });

  for (const currency of SUPPORTED_CURRENCIES) {
    test(`AuditOnePager currency="${currency}" -> propagates symbol into formatted waste metrics`, () => {
      const analytics = computeExecutiveAnalytics(MOCK_KEYWORDS, MOCK_THRESHOLDS, MOCK_KPI, currency);
      const element = React.createElement(AuditOnePager, { organizationTitle: `Audit ${currency}`, currencySymbol: currency, kpi: MOCK_KPI, reallocation, topKeywords: MOCK_KEYWORDS, analytics });
      assert.ok(element.props.currencySymbol === currency && element.props.analytics!.wasteBleed.formatted.includes(currency), `Waste metric must carry symbol ${currency}`);
    });
  }

  test('generatePdfBlob on AuditOnePager -> compiles in-memory PDF Blob with %PDF- signature', async () => {
    const analytics = computeExecutiveAnalytics(MOCK_KEYWORDS, MOCK_THRESHOLDS, MOCK_KPI, '$');
    const blob = await generatePdfBlob(React.createElement(AuditOnePager, { organizationTitle: 'Vector PDF Test', currencySymbol: '$', kpi: MOCK_KPI, reallocation, topKeywords: MOCK_KEYWORDS, analytics }));
    assert.ok(blob.size > 1000, `PDF blob size (${blob.size}) must exceed 1000 bytes`);
    assert.strictEqual(await verifyPdfSignature(blob), true, 'Generated Blob must start with %PDF- signature');
  });

  test('AuditOnePager & ForensicDeck chapters -> synchronize Cobb-Douglas 1,533.12 yield, live $42.19/3.23x baselines, and zero-conversion safety', () => {
    const cobbRealloc = calculateReallocationModel({ recoveredWaste: 883905.56, marginalCPA: 50, baselineSpend: 5335509.90, baselineConversions: 126461.70, baselineRevenue: 17238801.23 });
    const cobbKpi: KPISummary = { totalKeywords: 2, totalWaste: 883905.56, collisionCount: 0, avgConfidence: 0.95, exactLockedCount: 0 };
    const multiRow: PersistedNegativeKeyword[] = [
      { id: 'r1', sha256Hash: 'r1', keyword: 'running shoes consumer reports', matchType: 'broad', clicks: 1000, cost: 3000, conversions: 0, marginalWaste: 3000, confidenceScore: 0.95, hasCollision: false, createdAt: 1 },
      { id: 'r2', sha256Hash: 'r2', keyword: 'Running Shoes Consumer Reports', matchType: 'phrase', clicks: 309, cost: 1369.01, conversions: 0, marginalWaste: 1369.01, confidenceScore: 0.95, hasCollision: false, createdAt: 2 },
    ];
    const cobbAnalytics = computeExecutiveAnalytics(multiRow, { targetCPA: 50, minClicks: 5 }, cobbKpi, '$');

    const onePagerText = collectText(AuditOnePager({ kpi: cobbKpi, reallocation: cobbRealloc, topKeywords: multiRow, analytics: cobbAnalytics }));
    for (const token of ['1,533.12', '$42.19', '3.23x', '$4,369.01', '1,309']) {
      assert.ok(onePagerText.includes(token), `AuditOnePager must display "${token}"`);
    }
    assert.ok(collectText(Chapter1Summary({ organizationTitle: 'Test', accentColor: '#10b981', kpi: cobbKpi, reallocation: cobbRealloc, analytics: cobbAnalytics, wastePercentage: 16.6 })).includes('+1,533 Conv.'), 'Chapter 1 must display +1,533 Conv.');
    const ch2Text = collectText(Chapter2Reallocation({ reallocation: cobbRealloc, analytics: cobbAnalytics, currency: '$' }));
    assert.ok(ch2Text.includes('1,533.12') && ch2Text.includes('$42.19') && ch2Text.includes('3.23x'), 'Chapter 2 must display Cobb-Douglas yield and live baselines');
    const ch3Text = collectText(Chapter3SearchTerms({ keywords: multiRow, analytics: cobbAnalytics, currency: '$' }));
    assert.ok(ch3Text.includes('$4,369.01') && ch3Text.includes('1,309'), 'Chapter 3 must aggregate normalized query totals');

    const zeroRealloc = calculateReallocationModel({ recoveredWaste: 500, marginalCPA: 50, baselineSpend: 500, baselineConversions: 0, baselineRevenue: 0 });
    const zeroText = collectText(AuditOnePager({ kpi: { totalKeywords: 1, totalWaste: 500, collisionCount: 0, avgConfidence: 0.9, exactLockedCount: 0 }, reallocation: zeroRealloc, topKeywords: multiRow }));
    assert.ok(zeroText.includes('$0.00') && zeroText.includes('0.00x') && !zeroText.includes('NaN') && !zeroText.includes('Infinity'), 'Zero-conversion dataset must render $0.00/0.00x without NaN/Infinity');
  });
});
