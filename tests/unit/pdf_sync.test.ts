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
import type { CurrencyMicros } from '../../src/domain/types/index.ts';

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

  test('Issues 1, 2, 3, 4, 6 -> Hydrates AccountBaseline from KPI when reallocation omitted baseline, filters converting terms, conserves waterfall, and syncs lock counts', () => {
    const baseline = { totalSpend: 5335509.90, totalConversions: 126461.70, totalConvValue: 17238801.23 };
    const staleRealloc = calculateReallocationModel({ recoveredWaste: 797439.07, marginalCPA: 50, baselineSpend: 797439.07 * 5 });
    assert.equal(staleRealloc.currentCPA, 0, 'Precondition: reallocation without baseline has 0 CPA');

    const mixedKeywords: PersistedNegativeKeyword[] = [
      { id: 'head-conv', sha256Hash: 'head-conv', keyword: 'noise cancelling headphones comparison', matchType: 'broad', clicks: 2000, cost: 25000, conversions: 188.5, marginalWaste: 15575, confidenceScore: 0.99, hasCollision: true, createdAt: 1 },
      ...Array.from({ length: 6 }, (_, i) => ({
        id: `lock-${i}`,
        sha256Hash: `lock-${i}`,
        keyword: `protected brand term ${i}`,
        matchType: 'exact' as const,
        clicks: 25 + i,
        cost: 120 + i,
        conversions: 0,
        marginalWaste: 120 + i,
        confidenceScore: 0.96,
        hasCollision: true,
        collidingTerm: `safe term ${i}`,
        createdAt: i + 2,
      })),
      { id: 'exp-1', sha256Hash: 'exp-1', keyword: 'low sample waste query', matchType: 'broad', clicks: 54050, cost: 72611.87, conversions: 0, marginalWaste: 0, confidenceScore: 0.45, hasCollision: false, createdAt: 20 },
    ];

    const liveKpi: KPISummary & {
      accountBaseline: typeof baseline;
      exploratoryClicks: number;
      reallocationYieldConvs: number;
      waterfallMicros: { securedMicros: number; exploratoryMicros: number; wasteMicros: number; totalSpendMicros: number };
    } = {
      totalKeywords: mixedKeywords.length,
      totalWaste: 797439.07,
      collisionCount: 7,
      exactLockedCount: 0,
      avgConfidence: 0.91,
      accountBaseline: baseline,
      exploratoryClicks: 54050,
      reallocationYieldConvs: 1419.21,
      waterfallMicros: {
        securedMicros: Math.round(4465458.96 * 1e6),
        exploratoryMicros: Math.round(72611.87 * 1e6),
        wasteMicros: Math.round(797439.07 * 1e6),
        totalSpendMicros: Math.round(5335509.90 * 1e6),
      },
    };

    const analytics = computeExecutiveAnalytics(mixedKeywords, { targetCPA: 50, minClicks: 10 }, liveKpi, '$');
    const onePagerText = collectText(AuditOnePager({ kpi: liveKpi, reallocation: staleRealloc, topKeywords: mixedKeywords, analytics }));
    for (const token of ['$42.19', '3.23x', '$35.49', '3.27x', '1,419.21', '54,050']) {
      assert.ok(onePagerText.includes(token), `AuditOnePager must hydrate "${token}" from AccountBaseline & canonical snapshot`);
    }
    assert.ok(!onePagerText.includes('$2,809.45'), 'AuditOnePager must never emit fallback $2,809.45 Projected CPA');
    assert.ok(!onePagerText.includes('noise cancelling headphones comparison'), 'AuditOnePager must never emit converting query in top exclusions');

    const ch1Text = collectText(Chapter1Summary({ organizationTitle: 'Test', accentColor: '#10b981', kpi: liveKpi, reallocation: staleRealloc, analytics, wastePercentage: 14.9, protectedConflictsCount: 6 }));
    assert.ok(ch1Text.includes('6 Locks') || ch1Text.includes('6 Exact Locks'), `Chapter 1 lock badge must show 6 locks matching Chapter 4, got: ${ch1Text}`);
    assert.ok(ch1Text.includes('+1,419 Conv.'), 'Chapter 1 must display canonical +1,419 Conv.');

    const ch2Text = collectText(Chapter2Reallocation({ kpi: liveKpi, reallocation: staleRealloc, analytics, currency: '$' }));
    for (const token of ['$35.49', '$42.19', '3.23x', '3.27x', '126,461.70', '127,880.91']) {
      assert.ok(ch2Text.includes(token), `Chapter 2 must display "${token}" from AccountBaseline, got: ${ch2Text}`);
    }

    const ch3Text = collectText(Chapter3SearchTerms({ keywords: mixedKeywords, analytics, currency: '$' }));
    assert.ok(!ch3Text.includes('noise cancelling headphones comparison'), 'Chapter 3 negative table must never render converting head term');
    assert.ok(ch3Text.includes('54,050'), 'Chapter 3 must display canonical 54,050 exploratory clicks');
  });

  test('Round 2 Defects 2, 4, 5 -> TopExclusionsTable truncates URLs <= 34 chars, renders EXACT for locked rows, and syncs 6 locks & 3.23x/3.27x ROAS', () => {
    const urlKeywords: PersistedNegativeKeyword[] = [
      { id: 'u1', sha256Hash: 'u1', keyword: 'www.techbuyerforum.org/threads/desk-setup-2026?page=26', matchType: 'broad', clicks: 2077, cost: 6585.95, conversions: 0, marginalWaste: 6585.95, confidenceScore: 0.99, hasCollision: true, createdAt: 1 },
      { id: 'u2', sha256Hash: 'u2', keyword: 'www.coffeebrewershub.com/tutorials/dial-in-shots?page=6', matchType: 'broad', clicks: 1782, cost: 5911.99, conversions: 0, marginalWaste: 5911.99, confidenceScore: 0.99, hasCollision: true, createdAt: 2 },
      ...Array.from({ length: 4 }, (_, i) => ({
        id: `u_lock_${i}`, sha256Hash: `u_lock_${i}`, keyword: `protected lock term ${i}`, matchType: 'broad' as const,
        clicks: 40 + i, cost: 200 + i, conversions: 0, marginalWaste: 200 + i, confidenceScore: 0.95, hasCollision: true, createdAt: 3 + i,
      })),
    ];
    const baseline = {
      totalSpendMicros: 5_335_509_900_000n as CurrencyMicros,
      totalConversions: 126461.7,
      totalRevenueMicros: 17_238_801_230_000n as CurrencyMicros,
      baselineCpaMicros: 42_190_718n as CurrencyMicros,
      baselineRoas: 3.2309566,
      source: 'LIVE_INGESTED_DATA' as const,
    };
    const kpi: KPISummary = { totalKeywords: 47967, totalWaste: 797439.07, collisionCount: 629, avgConfidence: 0.94, exactLockedCount: 0, baselineMetrics: baseline };
    const analytics = computeExecutiveAnalytics(urlKeywords, { targetCPA: 50, minClicks: 9 }, kpi, '$');
    assert.strictEqual(analytics.safeListProtection.exactLockedCount, 6, 'ExecutiveAnalytics must sync exactLockedCount=6 matching Chapter 4 conflict slice');

    const onePagerText = collectText(AuditOnePager({ kpi, reallocation: calculateReallocationModel({ recoveredWaste: 797439.07, marginalCPA: 50 }), topKeywords: urlKeywords, analytics }));
    assert.ok(onePagerText.includes('3.23x') && onePagerText.includes('3.27x'), 'AuditOnePager must hydrate 3.23x and 3.27x ROAS from totalRevenueMicros');
    assert.ok(onePagerText.includes('+1.1% ROAS Lift'), `Card 4 must show +1.1% ROAS Lift, got: ${onePagerText}`);
    assert.ok(onePagerText.includes('6 exact locks'), 'AuditOnePager must show 6 exact locks');
    assert.ok(onePagerText.includes('www.techbuyerforum.org/threads/...'), 'Long URL must truncate to <= 34 chars ending with ...');
    assert.ok(!onePagerText.includes('www.techbuyerforum.org/threads/desk-s...'), 'Old 40-char truncation must not appear');
    assert.ok(onePagerText.includes('exact') || onePagerText.includes('EXACT'), 'Colliding locked row must display EXACT match type');
    assert.ok(!onePagerText.includes('BROAD'), 'Colliding locked row must not display BROAD match type');
  });
});
