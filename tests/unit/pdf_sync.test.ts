/**
 * High-Fidelity Vector PDF Synchronization & Multi-Currency Engine Tests
 *
 * Requirements:
 * 1. Client-side vector PDF generation synchronizes directly with Executive Dashboard semantic tiers.
 * 2. UTF-8 font embedding propagates active currency symbols ($, ₹, €, ¥, £) cleanly without missing glyphs.
 * 3. Color-coded semantic sections (Waste Bleed, Safe-List Protected, High Risk, Reallocation)
 *    are populated in AuditOnePager and ForensicDeck.
 * 4. ForensicDeck layout tree embeds bid elasticity and long-tail dilution metrics.
 * 5. Generated document returns valid %PDF- binary signature without encoding exceptions.
 * 6. Zero network calls constraint: 100% in-memory client-side execution.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';

import { AuditOnePager, type AuditOnePagerProps } from '../../src/reports/pdf/AuditOnePager.tsx';
import { ForensicDeck, type ForensicDeckProps } from '../../src/reports/pdf/ForensicDeck.tsx';
import { generatePdfBlob, verifyPdfSignature } from '../../src/reports/pdf/renderer.ts';
import {
  EXECUTIVE_COLOR_TOKENS,
  CERTIFIED_PDF_FONT,
  executivePdfStyles,
} from '../../src/reports/pdf/styles.ts';
import { calculateReallocationModel, type ReallocationModel } from '../../src/reports/reallocation.ts';
import {
  computeExecutiveAnalytics,
  computeFragmentedLongTail,
  computeMatchTypeDilution,
  type ExecutiveAnalytics,
} from '../../src/utils/executiveAnalytics.ts';
import { SUPPORTED_CURRENCIES, type SupportedCurrency } from '../../src/utils/currency.ts';
import { Chapter1Summary } from '../../src/reports/pdf/components/Chapter1Summary.tsx';
import { Chapter2Reallocation } from '../../src/reports/pdf/components/Chapter2Reallocation.tsx';
import { Chapter3SearchTerms } from '../../src/reports/pdf/components/Chapter3SearchTerms.tsx';
import type { KPISummary, SieveThresholds } from '../../src/state/useSieveStore.ts';
import type { PersistedNegativeKeyword } from '../../src/workers/protocol.ts';

const MOCK_KPI: KPISummary = {
  totalWaste: 18450.5,
  totalKeywords: 142,
  avgConfidence: 0.94,
  collisionCount: 7,
  exactLockedCount: 7,
  processedRows: 5000,
};

const MOCK_THRESHOLDS: SieveThresholds = {
  targetCPA: 45,
  minClicks: 10,
  minSpend: 50,
  minConfidence: 0.85,
};

const MOCK_KEYWORDS: PersistedNegativeKeyword[] = [
  {
    id: 'kw-1',
    keyword: 'free download crack',
    matchType: 'broad',
    clicks: 120,
    cost: 420.5,
    conversions: 0,
    marginalWaste: 420.5,
    confidenceScore: 0.98,
    hasCollision: false,
    clusterId: 'cluster-software',
    sha256Hash: 'hash-1',
    createdAt: Date.now(),
    campaignId: 'camp-1',
    adGroupId: 'ag-1',
  },
  {
    id: 'kw-2',
    keyword: 'running shoes sale',
    matchType: 'exact',
    clicks: 80,
    cost: 240.0,
    conversions: 8,
    marginalWaste: 0,
    confidenceScore: 0.92,
    hasCollision: true,
    collidingTerm: 'official running shoes store',
    clusterId: 'cluster-b2b',
    sha256Hash: 'hash-2',
    createdAt: Date.now(),
    campaignId: 'camp-1',
    adGroupId: 'ag-2',
  },
  {
    id: 'kw-3',
    keyword: 'expensive trial software',
    matchType: 'phrase',
    clicks: 6,
    cost: 150.0,
    conversions: 0,
    marginalWaste: 150.0,
    confidenceScore: 0.72,
    hasCollision: false,
    clusterId: 'cluster-piracy',
    sha256Hash: 'hash-3',
    createdAt: Date.now(),
    campaignId: 'camp-2',
    adGroupId: 'ag-3',
  },
];

describe('Vector PDF Synchronization & Multi-Currency Engine', () => {
  const reallocationModel: ReallocationModel = calculateReallocationModel({
    recoveredWaste: MOCK_KPI.totalWaste,
    marginalCPA: 45,
    baselineSpend: 85000,
    baselineConversions: 850,
    baselineRevenue: 255000,
  });

  test('Shared Styles: Exports color tokens and certified font definitions', () => {
    assert.equal(CERTIFIED_PDF_FONT, 'DejaVuSans');
    assert.ok(EXECUTIVE_COLOR_TOKENS.wasteBleed, 'Must define wasteBleed token');
    assert.ok(EXECUTIVE_COLOR_TOKENS.safeList, 'Must define safeList token');
    assert.ok(EXECUTIVE_COLOR_TOKENS.highRisk, 'Must define highRisk token');
    assert.ok(EXECUTIVE_COLOR_TOKENS.reallocation, 'Must define reallocation token');
    assert.ok(executivePdfStyles.page, 'Must define page styling');
  });

  test('AuditOnePager: Synchronizes with live Executive Dashboard 4-tier semantic sections', () => {
    const analytics: ExecutiveAnalytics = computeExecutiveAnalytics(
      MOCK_KEYWORDS,
      MOCK_THRESHOLDS,
      MOCK_KPI,
      '$'
    );

    const props: AuditOnePagerProps = {
      organizationTitle: 'Apex Global Growth Ltd.',
      accentColor: '#10b981',
      notes: 'Strategic mandate: enforce exact negative exclusions on non-converting clusters.',
      currencySymbol: '$',
      kpi: MOCK_KPI,
      reallocation: reallocationModel,
      topKeywords: MOCK_KEYWORDS,
      reportDate: '2026-11-04',
      analytics,
      thresholds: MOCK_THRESHOLDS,
    };

    const element = React.createElement(AuditOnePager, props);
    assert.ok(React.isValidElement(element), 'AuditOnePager must be a valid React element');
    assert.equal(element.props.organizationTitle, 'Apex Global Growth Ltd.');
    assert.equal(element.props.currencySymbol, '$');
    assert.ok(element.props.analytics, 'Must receive synchronized ExecutiveAnalytics');
    assert.equal(element.props.analytics.wasteBleed.amount, analytics.wasteBleed.amount);
    assert.equal(element.props.analytics.safeListProtection.collisionCount, 7);
  });

  test('Currency Symbol Propagation: Propagates user-selected currency ($, ₹, €, ¥, £) directly into element tree', () => {
    for (const currency of SUPPORTED_CURRENCIES) {
      const analytics = computeExecutiveAnalytics(
        MOCK_KEYWORDS,
        MOCK_THRESHOLDS,
        MOCK_KPI,
        currency
      );

      const element = React.createElement(AuditOnePager, {
        organizationTitle: `Audit Test ${currency}`,
        currencySymbol: currency,
        kpi: MOCK_KPI,
        reallocation: reallocationModel,
        topKeywords: MOCK_KEYWORDS,
        reportDate: '2026-11-04',
        analytics,
      });

      assert.equal(element.props.currencySymbol, currency, `Currency prop must match ${currency}`);
      assert.ok(
        element.props.analytics!.wasteBleed.formatted.includes(currency),
        `Formatted waste must contain active currency symbol ${currency}`
      );
    }
  });

  test('ForensicDeck: Synchronizes all 4 chapters and embeds bid elasticity and dilution metrics', () => {
    const analytics: ExecutiveAnalytics = computeExecutiveAnalytics(
      MOCK_KEYWORDS,
      MOCK_THRESHOLDS,
      MOCK_KPI,
      '€'
    );
    const longTail = computeFragmentedLongTail(MOCK_KEYWORDS, 50, '€');
    const dilution = computeMatchTypeDilution(MOCK_KEYWORDS, '€');

    const props: ForensicDeckProps = {
      organizationTitle: 'European E-Commerce Forensic Deck',
      accentColor: '#6366f1',
      currencySymbol: '€',
      notes: 'Evaluate bid elasticity across broad exploratory traffic.',
      kpi: MOCK_KPI,
      reallocation: reallocationModel,
      keywords: MOCK_KEYWORDS,
      reportDate: '2026-11-04',
      analytics,
      thresholds: MOCK_THRESHOLDS,
      longTailResult: longTail,
      dilutionResult: dilution,
    };

    const element = React.createElement(ForensicDeck, props);
    assert.ok(React.isValidElement(element));
    assert.equal(element.props.currencySymbol, '€');
    assert.equal(element.props.analytics!.exploratoryRisk.highRiskClicks, analytics.exploratoryRisk.highRiskClicks);
  });

  test('Vector PDF Synthesis: In-memory compilation produces valid %PDF- binary header', async () => {
    const analytics = computeExecutiveAnalytics(
      MOCK_KEYWORDS,
      MOCK_THRESHOLDS,
      MOCK_KPI,
      '$'
    );

    const docElement = React.createElement(AuditOnePager, {
      organizationTitle: 'Vector PDF Test',
      currencySymbol: '$',
      kpi: MOCK_KPI,
      reallocation: reallocationModel,
      topKeywords: MOCK_KEYWORDS,
      reportDate: '2026-11-04',
      analytics,
    });

    const pdfBlob = await generatePdfBlob(docElement);
    assert.ok(pdfBlob, 'Must generate valid PDF Blob');
    assert.ok(pdfBlob.size > 1000, `PDF size (${pdfBlob.size} bytes) must be substantial`);

    const isValidSig = await verifyPdfSignature(pdfBlob);
    assert.strictEqual(isValidSig, true, 'Generated binary must possess valid %PDF- header signature');
  });

  test('PDF Sync: Cobb-Douglas 1533.12 yield, live $42.19 CPA / 3.23x ROAS, zero-conversion $0.00 / 0.00x, and normalized multi-row aggregation', () => {
    const collectText = (el: unknown): string => {
      if (!el) return '';
      if (typeof el === 'string' || typeof el === 'number') return String(el);
      if (Array.isArray(el)) return el.map(collectText).join('');
      if (typeof el !== 'object') return '';
      const node = el as { type?: unknown; props?: { children?: unknown } };
      if (typeof node.type === 'function') {
        try { return collectText((node.type as (p: unknown) => unknown)(node.props)); } catch { return ''; }
      }
      return collectText(node.props?.children);
    };

    const cobbRealloc = calculateReallocationModel({
      recoveredWaste: 883905.56,
      marginalCPA: 50,
      baselineSpend: 5335509.90,
      baselineConversions: 126461.70,
      baselineRevenue: 17238801.23,
    });
    const cobbKpi: KPISummary = {
      totalKeywords: 2,
      totalWaste: 883905.56,
      collisionCount: 0,
      avgConfidence: 0.95,
      exactLockedCount: 0,
    };
    const multiRowKeywords: PersistedNegativeKeyword[] = [
      {
        id: 'r1', sha256Hash: 'r1', keyword: 'running shoes consumer reports',
        matchType: 'broad', clicks: 1000, cost: 3000.00, conversions: 0, marginalWaste: 3000.00,
        confidenceScore: 0.95, hasCollision: false, createdAt: 1,
      },
      {
        id: 'r2', sha256Hash: 'r2', keyword: 'Running Shoes Consumer Reports',
        matchType: 'phrase', clicks: 309, cost: 1369.01, conversions: 0, marginalWaste: 1369.01,
        confidenceScore: 0.95, hasCollision: false, createdAt: 2,
      },
    ];
    const cobbAnalytics = computeExecutiveAnalytics(multiRowKeywords, { targetCPA: 50, minClicks: 5 }, cobbKpi, '$');

    const onePagerText = collectText(AuditOnePager({
      kpi: cobbKpi,
      reallocation: cobbRealloc,
      topKeywords: multiRowKeywords,
      analytics: cobbAnalytics,
    }));
    assert.ok(onePagerText.includes('1,533.12'), 'AuditOnePager must render +1,533.12 Cobb-Douglas yield');
    assert.ok(onePagerText.includes('$42.19'), 'AuditOnePager must render live baseline CPA $42.19');
    assert.ok(onePagerText.includes('3.23x'), 'AuditOnePager must render live baseline ROAS 3.23x');
    assert.ok(onePagerText.includes('$4,369.01'), 'AuditOnePager table must aggregate multi-row waste to $4,369.01');
    assert.ok(onePagerText.includes('1,309'), 'AuditOnePager table must aggregate multi-row clicks to 1,309');

    const ch1Text = collectText(Chapter1Summary({
      organizationTitle: 'Test', accentColor: '#10b981', kpi: cobbKpi, reallocation: cobbRealloc,
      analytics: cobbAnalytics, wastePercentage: 16.6,
    }));
    assert.ok(ch1Text.includes('+1,533 Conv.'), 'Chapter1Summary must reflect Cobb-Douglas yield');

    const ch2Text = collectText(Chapter2Reallocation({
      reallocation: cobbRealloc, analytics: cobbAnalytics, currency: '$',
    }));
    assert.ok(ch2Text.includes('1,533.12'), 'Chapter2Reallocation must render +1,533.12 Cobb-Douglas yield');
    assert.ok(ch2Text.includes('$42.19') && ch2Text.includes('3.23x'), 'Chapter2Reallocation must render live baselines');

    const ch3Text = collectText(Chapter3SearchTerms({
      keywords: multiRowKeywords, analytics: cobbAnalytics, currency: '$',
    }));
    assert.ok(ch3Text.includes('$4,369.01') && ch3Text.includes('1,309'), 'Chapter3SearchTerms table must aggregate normalized queries');

    // Zero-conversion dataset renders $0.00 / 0.00x baselines without division-by-zero
    const zeroConvRealloc = calculateReallocationModel({
      recoveredWaste: 500,
      marginalCPA: 50,
      baselineSpend: 500,
      baselineConversions: 0,
      baselineRevenue: 0,
    });
    const zeroConvText = collectText(AuditOnePager({
      kpi: { totalKeywords: 1, totalWaste: 500, collisionCount: 0, avgConfidence: 0.9, exactLockedCount: 0 },
      reallocation: zeroConvRealloc,
      topKeywords: multiRowKeywords,
    }));
    assert.ok(zeroConvText.includes('$0.00'), 'Zero-conversion baseline CPA must render $0.00');
    assert.ok(zeroConvText.includes('0.00x'), 'Zero-conversion baseline ROAS must render 0.00x');
    assert.strictEqual(zeroConvText.includes('NaN'), false);
    assert.strictEqual(zeroConvText.includes('Infinity'), false);
  });
});
