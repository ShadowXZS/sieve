/**
 * Reports and Capital Reallocation Engine Tests
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { calculateReallocationModel, calculateCapitalEfficiency, formatCurrency, reconcilePdfSnapshot, type ReallocationModel } from '../../src/reports/reallocation.ts';
import { AuditOnePager, type AuditOnePagerProps } from '../../src/reports/pdf/AuditOnePager.tsx';
import { ForensicDeck, type ForensicDeckProps } from '../../src/reports/pdf/ForensicDeck.tsx';
import { generatePdfBlob, verifyPdfSignature, downloadPdfBlob } from '../../src/reports/pdf/renderer.ts';
import { computeExecutiveAnalytics } from '../../src/utils/executiveAnalytics.ts';
import type { PersistedNegativeKeyword } from '../../src/workers/protocol.ts';
import type { KPISummary } from '../../src/state/useSieveStore.ts';
import type { CurrencyMicros } from '../../src/domain/types/index.ts';

const MOCK_KPI: KPISummary = { totalKeywords: 150, totalWaste: 18450.75, collisionCount: 4, avgConfidence: 0.92, exactLockedCount: 28 };
const MOCK_KEYWORDS: PersistedNegativeKeyword[] = [
  { id: 'kw-1', sha256Hash: 'hash_mock_1', keyword: 'free download crack', formattedRule: '[free download crack]', matchType: 'exact', platform: 1, confidenceScore: 0.98, marginalWaste: 4200.5, hasCollision: false, clicks: 120, cost: 4200.5, conversions: 0, createdAt: 1730700000000, firstSeenCampaign: 'Search_Global_B2B', scope: { campaign: 'Search_Global_B2B', adGroup: 'Software_Core' } },
  { id: 'kw-2', sha256Hash: 'hash_mock_2', keyword: 'cheap jobs hiring', formattedRule: '"cheap jobs hiring"', matchType: 'phrase', platform: 1, confidenceScore: 0.91, marginalWaste: 3120.25, hasCollision: true, collidingSafeTerms: ['cheap enterprise jobs software'], clicks: 85, cost: 3120.25, conversions: 0, createdAt: 1730700001000, firstSeenCampaign: 'Search_US_Enterprise', scope: { campaign: 'Search_US_Enterprise', adGroup: 'Enterprise_Tier' } },
  { id: 'kw-3', sha256Hash: 'hash_mock_3', keyword: 'diy tutorial course', formattedRule: 'diy tutorial course', matchType: 'broad', platform: 1, confidenceScore: 0.88, marginalWaste: 1850.0, hasCollision: false, clicks: 64, cost: 1850.0, conversions: 0, createdAt: 1730700002000, firstSeenCampaign: 'Search_US_Generic', scope: { campaign: 'Search_US_Generic' } },
];

describe('Capital Efficiency & Reallocation Modeling', () => {
  test('calculateReallocationModel with live baselines -> enforces Cobb-Douglas (883905.56/50)^0.75 = 1533.12', () => {
    const model = calculateReallocationModel({
      recoveredWaste: 883905.56, marginalCPA: 50,
      baselineSpend: 5335509.90, baselineConversions: 126461.70, baselineRevenue: 17238801.23,
    });
    assert.equal(model.incrementalConversions, 1533.12, 'Incremental conversions must use Cobb-Douglas exponent 0.75');
    assert.equal(Math.round(model.projectedConversions * 100) / 100, 127994.82, 'Projected conversions must sum baseline + delta');
    assert.equal(model.currentCPA.toFixed(2), '42.19', 'Current CPA must reflect live spend/conversions');
    assert.equal(model.currentROAS.toFixed(2), '3.23', 'Current ROAS must reflect live revenue/spend');
    assert.ok(model.projectedCPA < model.currentCPA && model.projectedROAS > model.currentROAS && model.efficiencyMultiplier > 1, 'Projected CPA, ROAS, and multiplier must improve');
  });

  test('calculateReallocationModel without baseline -> computes Cobb-Douglas yield with 0.00 CPA/ROAS fallback', () => {
    const model = calculateReallocationModel({ recoveredWaste: 5000, marginalCPA: 100 });
    assert.equal(model.incrementalConversions, Math.round(Math.pow(5000 / 100, 0.75) * 100) / 100, 'Delta conversions must use Cobb-Douglas power');
    assert.deepEqual({ cpa: model.currentCPA, roas: model.currentROAS, pRoas: model.projectedROAS, lift: model.roasLiftPercent }, { cpa: 0, roas: 0, pRoas: 0, lift: 0 }, 'Missing baseline must zero CPA/ROAS without hardcoded fallbacks');
    assert.ok(Number.isFinite(model.projectedCPA), 'projectedCPA must stay finite');
  });

  for (const tc of [
    { label: 'zero recoveredWaste', params: { recoveredWaste: 0, marginalCPA: 50, baselineSpend: 10000, baselineConversions: 100 } },
    { label: 'zero marginalCPA', params: { recoveredWaste: 1000, marginalCPA: 0 } },
  ]) {
    test(`calculateReallocationModel with ${tc.label} -> returns 0 yield without NaN or Infinity`, () => {
      const m = calculateReallocationModel(tc.params);
      assert.strictEqual(m.incrementalConversions, 0, `${tc.label} must yield 0 incremental conversions`);
      assert.ok(Number.isFinite(m.projectedCPA), `${tc.label} must keep projectedCPA finite`);
    });
  }

  for (const [current, marginal, expected] of [[100, 50, 2.0], [50, 50, 1.0]] as const) {
    test(`calculateCapitalEfficiency(${current}, ${marginal}) -> returns ${expected}x`, () => {
      assert.equal(calculateCapitalEfficiency(10000, marginal, current), expected, `Expected ${expected}x capital efficiency`);
    });
  }
});

describe('PDF Vector Layout & Template Structure', () => {
  const reallocation = calculateReallocationModel({ recoveredWaste: MOCK_KPI.totalWaste, marginalCPA: 60, baselineSpend: 65000, baselineConversions: 650, baselineRevenue: 195000 });

  test('AuditOnePager & ForensicDeck -> bind custom title, accent color, and notes props cleanly', () => {
    const onePagerProps: AuditOnePagerProps = { organizationTitle: 'Apex Global Growth Ltd.', accentColor: '#10b981', notes: 'Priority audit.', kpi: MOCK_KPI, reallocation, topKeywords: MOCK_KEYWORDS, reportDate: '2026-11-04' };
    const onePager = React.createElement(AuditOnePager, onePagerProps);
    assert.ok(React.isValidElement(onePager) && onePager.props.organizationTitle === 'Apex Global Growth Ltd.' && onePager.props.accentColor === '#10b981', 'AuditOnePager must bind custom props');

    const deckProps: ForensicDeckProps = { organizationTitle: 'Enterprise Forensic Audit', accentColor: '#6366f1', notes: 'Multi-page report.', kpi: MOCK_KPI, reallocation, keywords: MOCK_KEYWORDS, reportDate: '2026-11-04' };
    const deck = React.createElement(ForensicDeck, deckProps);
    assert.ok(React.isValidElement(deck) && deck.props.organizationTitle === 'Enterprise Forensic Audit', 'ForensicDeck must bind organizationTitle');
  });
});

describe('In-Memory Client-Side PDF Synthesis & Binary Verification', () => {
  const reallocation: ReallocationModel = calculateReallocationModel({ recoveredWaste: MOCK_KPI.totalWaste, marginalCPA: 50, baselineSpend: 50000, baselineConversions: 500, baselineRevenue: 150000 });

  for (const tc of [
    { name: 'AuditOnePager', minBytes: 500, element: React.createElement(AuditOnePager, { organizationTitle: 'Test BioCorp Audit', accentColor: '#059669', notes: 'Client-side PDF.', kpi: MOCK_KPI, reallocation, topKeywords: MOCK_KEYWORDS, reportDate: '2026-11-04' }) },
    { name: 'ForensicDeck', minBytes: 1000, element: React.createElement(ForensicDeck, { organizationTitle: 'Comprehensive Diagnosis', accentColor: '#3b82f6', notes: 'Multi-page.', kpi: MOCK_KPI, reallocation, keywords: MOCK_KEYWORDS, reportDate: '2026-11-04' }) },
  ]) {
    test(`generatePdfBlob(${tc.name}) -> compiles in-memory PDF Blob with %PDF- signature`, async () => {
      const blob = await generatePdfBlob(tc.element);
      assert.ok(blob instanceof Blob && blob.size > tc.minBytes && blob.type === 'application/pdf', `${tc.name} must emit > ${tc.minBytes} byte application/pdf Blob`);
      assert.equal(await verifyPdfSignature(blob), true, `${tc.name} Blob must begin with %PDF-`);
    });
  }

  test('generatePdfBlob under fetch spy -> executes with zero external network requests', async () => {
    let networkCallMade = false;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => { networkCallMade = true; return new Response('{}'); }) as typeof fetch;
    try {
      const blob = await generatePdfBlob(React.createElement(AuditOnePager, { organizationTitle: 'Privacy Isolation', accentColor: '#10b981', kpi: MOCK_KPI, reallocation, topKeywords: MOCK_KEYWORDS }));
      assert.ok(blob.size > 0 && !networkCallMade, 'PDF generation must emit zero network requests');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test('formatCurrency across all 5 currencies -> formats spacing and binds currencySymbol on AuditOnePager', () => {
    for (const [val, cur, expected] of [[1234.56, '$', '$1,234.56'], [987654.321, '€', '€987,654.32'], [50000, '£', '£50,000.00'], [1000000, '¥', '¥1,000,000'], [1234567.89, '₹', '₹12,34,567.89']] as const) {
      assert.equal(formatCurrency(val, cur), expected, `formatCurrency mismatch for ${cur}`);
    }
    const euroDoc = React.createElement(AuditOnePager, { organizationTitle: 'EU Audit', currencySymbol: '€', kpi: MOCK_KPI, reallocation, topKeywords: MOCK_KEYWORDS });
    assert.equal(euroDoc.props.currencySymbol, '€', 'AuditOnePager must bind currencySymbol prop');
  });

  test('downloadPdfBlob -> revokes object URL after triggering browser download', async () => {
    let createdUrl: string | null = null;
    let revokedUrl: string | null = null;
    const origCreate = URL.createObjectURL, origRevoke = URL.revokeObjectURL;
    URL.createObjectURL = () => (createdUrl = 'blob:http://localhost/mock-uuid');
    URL.revokeObjectURL = (url: string) => { revokedUrl = url; };
    try {
      downloadPdfBlob(new Blob(['%PDF-1.4'], { type: 'application/pdf' }), 'sieve-audit-report.pdf');
      assert.equal(createdUrl, 'blob:http://localhost/mock-uuid', 'Must allocate object URL');
      await new Promise((r) => setTimeout(r, 150));
      assert.equal(revokedUrl, 'blob:http://localhost/mock-uuid', 'Must revoke allocated object URL');
    } finally {
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  });
});

import { render, screen, cleanup } from '@testing-library/react';
import { SpendWaterfallBar } from '../../src/components/kpi/SpendWaterfallBar.tsx';
import { ExportDefModal } from '../../src/components/export/ExportDefModal.tsx';
import { useSieveStore } from '../../src/state/useSieveStore.ts';

describe('Forensic Econometric Audit Fixes (Issues 1, 2, 3, 4, 5)', () => {
  test('Issue 1 -> Projected CPA computes ($5,335,509.90 - $797,439.07) / 127,880.91 = $35.49 and 3.27x ROAS', () => {
    const model = calculateReallocationModel({
      recoveredWaste: 797439.07,
      marginalCPA: 50,
      baselineSpend: 5335509.90,
      baselineConversions: 126461.70,
      baselineRevenue: 17238801.23,
    });
    assert.equal(model.incrementalConversions, 1419.21);
    assert.equal(model.projectedConversions, 127880.91);
    assert.equal(model.currentCPA.toFixed(2), '42.19');
    assert.equal(model.currentROAS.toFixed(2), '3.23');
    assert.equal(model.projectedCPA.toFixed(2), '35.49');
    assert.equal(model.projectedROAS.toFixed(2), '3.27');

    const zeroConv = calculateReallocationModel({
      recoveredWaste: 500,
      marginalCPA: 50,
      baselineSpend: 1000,
      baselineConversions: 0,
      baselineRevenue: 0,
    });
    assert.equal(zeroConv.currentCPA, 0);
    assert.equal(zeroConv.currentROAS, 0);
    assert.ok(!Number.isNaN(zeroConv.projectedCPA) && !Number.isNaN(zeroConv.projectedROAS));
  });

  test('Issue 2, 3, 4 -> SpendWaterfallBar conserves total spend, matches store yield, and rejects converting queries', () => {
    useSieveStore.getState().reset();
    const keywords: PersistedNegativeKeyword[] = [
      { id: 'c1', sha256Hash: 'c1', keyword: 'noise cancelling headphones comparison', matchType: 'broad', clicks: 2000, cost: 25000, conversions: 188.5, marginalWaste: 15575, confidenceScore: 0.99, hasCollision: true, createdAt: 1 },
      { id: 'w1', sha256Hash: 'w1', keyword: 'free headphone repair pdf', matchType: 'broad', clicks: 400, cost: 797439.07 - 15575, conversions: 0, marginalWaste: 797439.07 - 15575, confidenceScore: 0.95, hasCollision: false, createdAt: 2 },
      { id: 'e1', sha256Hash: 'e1', keyword: 'obscure headset blog', matchType: 'broad', clicks: 5, cost: 72611.87, conversions: 0, marginalWaste: 0, confidenceScore: 0.4, hasCollision: false, createdAt: 3 },
      { id: 's1', sha256Hash: 's1', keyword: 'buy headphones', matchType: 'exact', clicks: 50000, cost: 4440458.96, conversions: 126273.2, marginalWaste: 0, confidenceScore: 0.99, hasCollision: true, createdAt: 4 },
    ];
    useSieveStore.getState().updateThresholds({ targetCPA: 50, minClicks: 10 });
    useSieveStore.getState().setKeywords(keywords);

    const summary = useSieveStore.getState().getSummaryMetrics();
    assert.equal(
      summary.securedSpendMicros + summary.exploratorySpendMicros + summary.wasteSpendMicros,
      summary.totalSpendMicros,
      'Spend waterfall must conserve totalSpendMicros exactly'
    );

    const exclusions = useSieveStore.getState().getTopExclusions(100);
    assert.ok(exclusions.every((k) => (k.conversions ?? 0) === 0), 'Negative exclusions must only contain conversions === 0');

    render(React.createElement(SpendWaterfallBar));
    const yieldEl = screen.getByTestId('waterfall-reallocation-value');
    assert.ok(
      yieldEl.textContent?.includes(summary.incrementalConversions.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })),
      `Waterfall footer (${yieldEl.textContent}) must match canonical incrementalConversions (${summary.incrementalConversions})`
    );
    cleanup();
  });

  test('Issue 5 -> ExportDefModal defaults to 4-column Google Ads Editor TSV and filters converting terms', () => {
    useSieveStore.getState().reset();
    const keywords: PersistedNegativeKeyword[] = [
      { id: 'conv-1', sha256Hash: 'conv-1', keyword: 'noise cancelling headphones comparison', matchType: 'broad', clicks: 500, cost: 12000, conversions: 188.5, marginalWaste: 2500, confidenceScore: 0.99, hasCollision: true, createdAt: 1, firstSeenCampaign: 'Camp_Audio', scope: { campaign: 'Camp_Audio', adGroup: 'Headphones' } },
      { id: 'neg-1', sha256Hash: 'neg-1', keyword: 'free download crack', matchType: 'broad', clicks: 120, cost: 420.5, conversions: 0, marginalWaste: 420.5, confidenceScore: 0.98, hasCollision: false, createdAt: 2, firstSeenCampaign: 'Camp_B2B', scope: { campaign: 'Camp_B2B', adGroup: 'Software' } },
      { id: 'neg-2', sha256Hash: 'neg-2', keyword: 'cheap shoes', formattedRule: '[cheap shoes]', matchType: 'exact', platform: 1, clicks: 45, cost: 180.0, conversions: 0, marginalWaste: 180.0, confidenceScore: 0.95, hasCollision: true, collidingSafeTerms: ['buy cheap shoes'], createdAt: 3, firstSeenCampaign: 'Camp_Retail', scope: { campaign: 'Camp_Retail', adGroup: 'Footwear' } },
    ];
    useSieveStore.getState().setKeywords(keywords);

    render(React.createElement(ExportDefModal, { isOpen: true, onClose: () => {} }));
    const preview = document.body.textContent ?? '';
    assert.ok(preview.includes('Campaign\tAd Group\tKeyword Text\tCriterion Type'), 'Default preview must use 4-column Google Ads Editor TSV header');
    assert.ok(preview.includes('[cheap shoes]\tExact') && preview.includes('free download crack\tBroad'), 'Default preview must emit bracketed/explicit match types');
    assert.ok(!preview.includes('noise cancelling headphones comparison'), 'Converting query must be excluded from ExportDefModal negative output');
    assert.ok(screen.getByText(/sieve-google-ads-editor\.tsv/i), 'Primary download/preview label must reference sieve-google-ads-editor.tsv');
    assert.ok(screen.getByText(/Quick Copy \.txt/i), 'Secondary Quick Copy .txt action must be available');
    cleanup();
  });

  test('Round 2 Defect 2 -> reconcilePdfSnapshot hydrates totalRevenueMicros (17_238_801_230_000) into 3.23x Current ROAS and 3.27x Projected ROAS', () => {
    const staleRealloc = calculateReallocationModel({ recoveredWaste: 797439.07, marginalCPA: 50 });
    const baseline = {
      totalSpendMicros: 5_335_509_900_000n as CurrencyMicros,
      totalConversions: 126461.7,
      totalRevenueMicros: 17_238_801_230_000n as CurrencyMicros,
      baselineCpaMicros: 42_190_718n as CurrencyMicros,
      baselineRoas: 17_238_801.23 / 5_335_509.9,
      source: 'LIVE_INGESTED_DATA' as const,
    };
    const kpi: KPISummary = {
      totalKeywords: 47967,
      totalWaste: 797439.07,
      collisionCount: 629,
      avgConfidence: 0.94,
      exactLockedCount: 6,
      baselineMetrics: baseline,
    };
    const analytics = computeExecutiveAnalytics([], { targetCPA: 50, minClicks: 9 }, kpi, '$');
    const rec = reconcilePdfSnapshot({ analytics, reallocation: staleRealloc, currency: '$', kpi });
    assert.strictEqual(rec.reallocation.currentROAS.toFixed(2), '3.23', 'Current ROAS must hydrate from totalRevenueMicros');
    assert.strictEqual(rec.reallocation.projectedROAS.toFixed(2), '3.27', 'Projected ROAS must hydrate to 3.27x');
    assert.strictEqual(rec.analytics.reallocationYield.roasLiftPercent, 1.1, 'Card 4 ROAS lift must reconcile to +1.1%');
  });
});
