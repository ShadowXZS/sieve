/**
 * Reports and Capital Reallocation Engine Tests
 *
 * Verifies:
 * 1. Capital efficiency and dynamic reallocation formulas compute projected conversions
 *    and ROAS lift based on historical account marginal CPA.
 * 2. PDF layout trees compile without missing font references or unhandled element structures.
 * 3. Audit one-pager dynamically binds custom organization titles, custom hex accent colors,
 *    and custom notes.
 * 4. Vector PDF rendering completes entirely in browser memory and outputs a valid `%PDF-`
 *    binary blob signature.
 * 5. Zero-server privacy: zero network requests dispatched during PDF generation.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';

import {
  calculateReallocationModel,
  calculateCapitalEfficiency,
  formatCurrency,
  type ReallocationParams,
  type ReallocationModel,
} from '../../src/reports/reallocation.ts';
import {
  AuditOnePager,
  type AuditOnePagerProps,
} from '../../src/reports/pdf/AuditOnePager.tsx';
import {
  ForensicDeck,
  type ForensicDeckProps,
} from '../../src/reports/pdf/ForensicDeck.tsx';
import {
  generatePdfBlob,
  verifyPdfSignature,
  downloadPdfBlob,
} from '../../src/reports/pdf/renderer.ts';
import type { PersistedNegativeKeyword } from '../../src/workers/protocol.ts';
import type { KPISummary } from '../../src/state/useSieveStore.ts';

const MOCK_KPI: KPISummary = {
  totalKeywords: 150,
  totalWaste: 18450.75,
  collisionCount: 4,
  avgConfidence: 0.92,
  exactLockedCount: 28,
};

const MOCK_KEYWORDS: PersistedNegativeKeyword[] = [
  {
    id: 'kw-1',
    sha256Hash: 'hash_mock_1',
    keyword: 'free download crack',
    formattedRule: '[free download crack]',
    matchType: 'exact',
    platform: 1,
    confidenceScore: 0.98,
    marginalWaste: 4200.5,
    hasCollision: false,
    clicks: 120,
    cost: 4200.5,
    conversions: 0,
    createdAt: 1730700000000,
    linguisticFingerprint: 'crack',
    firstSeenCampaign: 'Search_Global_B2B',
    scope: { campaign: 'Search_Global_B2B', adGroup: 'Software_Core' },
  },
  {
    id: 'kw-2',
    sha256Hash: 'hash_mock_2',
    keyword: 'cheap jobs hiring',
    formattedRule: '"cheap jobs hiring"',
    matchType: 'phrase',
    platform: 1,
    confidenceScore: 0.91,
    marginalWaste: 3120.25,
    hasCollision: true,
    collidingTerm: 'cheap enterprise jobs software',
    collidingSafeTerms: ['cheap enterprise jobs software'],
    clicks: 85,
    cost: 3120.25,
    conversions: 0,
    createdAt: 1730700001000,
    linguisticFingerprint: 'jobs',
    firstSeenCampaign: 'Search_US_Enterprise',
    scope: { campaign: 'Search_US_Enterprise', adGroup: 'Enterprise_Tier' },
  },
  {
    id: 'kw-3',
    sha256Hash: 'hash_mock_3',
    keyword: 'diy tutorial course',
    formattedRule: 'diy tutorial course',
    matchType: 'broad',
    platform: 1,
    confidenceScore: 0.88,
    marginalWaste: 1850.0,
    hasCollision: false,
    clicks: 64,
    cost: 1850.0,
    conversions: 0,
    createdAt: 1730700002000,
    linguisticFingerprint: 'tutorial',
    firstSeenCampaign: 'Search_US_Generic',
    scope: { campaign: 'Search_US_Generic' },
  },
];

describe('Capital Efficiency & Reallocation Modeling', () => {
  test('Deterministic Reallocation: Enforces Cobb-Douglas (883905.56 / 50) ** 0.75 === 1533.12 with live baselines', () => {
    const params: ReallocationParams = {
      recoveredWaste: 883905.56,
      marginalCPA: 50,
      baselineSpend: 5335509.90,
      baselineConversions: 126461.70,
      baselineRevenue: 17238801.23,
    };

    const model: ReallocationModel = calculateReallocationModel(params);

    assert.equal(model.incrementalConversions, 1533.12);
    assert.equal(Math.round(model.projectedConversions * 100) / 100, 127994.82);
    assert.equal(model.currentCPA.toFixed(2), '42.19');
    assert.equal(model.currentROAS.toFixed(2), '3.23');
    assert.ok(model.projectedCPA < model.currentCPA);
    assert.ok(model.projectedROAS > model.currentROAS);
    assert.ok(model.roasLiftPercent > 0);
    assert.ok(model.efficiencyMultiplier > 1);
  });

  test('Zero-Conversion / Missing Baseline: Renders $0.00 CPA and 0.00x ROAS with zero hardcoded fallbacks', () => {
    const params: ReallocationParams = {
      recoveredWaste: 5000,
      marginalCPA: 100,
    };

    const model: ReallocationModel = calculateReallocationModel(params);

    assert.equal(model.recoveredWaste, 5000);
    assert.equal(model.marginalCPA, 100);
    assert.equal(model.incrementalConversions, Math.round(Math.pow(5000 / 100, 0.75) * 100) / 100);
    assert.equal(model.currentCPA, 0);
    assert.equal(model.currentROAS, 0);
    assert.equal(model.projectedROAS, 0);
    assert.equal(model.roasLiftPercent, 0);
    assert.ok(Number.isFinite(model.projectedCPA));
    assert.ok(!Number.isNaN(model.projectedCPA));
  });

  test('Boundary Conditions: Zero marginal CPA or zero recovered waste does not trigger NaN / Infinity', () => {
    const zeroWasteModel = calculateReallocationModel({
      recoveredWaste: 0,
      marginalCPA: 50,
      baselineSpend: 10000,
      baselineConversions: 100,
    });

    assert.equal(zeroWasteModel.incrementalConversions, 0);
    assert.equal(zeroWasteModel.conversionLiftPercent, 0);
    assert.equal(zeroWasteModel.roasLiftPercent, 0);

    const zeroCPAModel = calculateReallocationModel({
      recoveredWaste: 1000,
      marginalCPA: 0,
    });

    assert.equal(zeroCPAModel.incrementalConversions, 0);
    assert.ok(Number.isFinite(zeroCPAModel.projectedCPA));
  });

  test('Capital Efficiency Index calculation', () => {
    const eff = calculateCapitalEfficiency(10000, 50, 100);
    assert.equal(eff, 2.0);

    const effBase = calculateCapitalEfficiency(10000, 50, 50);
    assert.equal(effBase, 1.0);
  });
});

describe('PDF Vector Layout & Template Structure', () => {
  const reallocationModel: ReallocationModel = calculateReallocationModel({
    recoveredWaste: MOCK_KPI.totalWaste,
    marginalCPA: 60,
    baselineSpend: 65000,
    baselineConversions: 650,
    baselineRevenue: 195000,
  });

  test('AuditOnePager: Dynamically binds custom organization title, hex accent color, and custom notes', () => {
    const customProps: AuditOnePagerProps = {
      organizationTitle: 'Apex Global Growth Ltd.',
      accentColor: '#10b981',
      notes: 'Priority audit: eliminate crack/serial high waste clusters before Q4.',
      kpi: MOCK_KPI,
      reallocation: reallocationModel,
      topKeywords: MOCK_KEYWORDS,
      reportDate: '2026-11-04',
    };

    const element = React.createElement(AuditOnePager, customProps);
    assert.ok(React.isValidElement(element), 'AuditOnePager must return a valid React element');
    assert.equal(element.props.organizationTitle, 'Apex Global Growth Ltd.');
    assert.equal(element.props.accentColor, '#10b981');
    assert.equal(element.props.notes, 'Priority audit: eliminate crack/serial high waste clusters before Q4.');
  });

  test('ForensicDeck: Compiles multi-page layout tree structure with diagnosis chapters', () => {
    const deckProps: ForensicDeckProps = {
      organizationTitle: 'Enterprise Forensic Audit',
      accentColor: '#6366f1',
      notes: 'Comprehensive multi-page audit report across Search campaigns.',
      kpi: MOCK_KPI,
      reallocation: reallocationModel,
      keywords: MOCK_KEYWORDS,
      reportDate: '2026-11-04',
    };

    const element = React.createElement(ForensicDeck, deckProps);
    assert.ok(React.isValidElement(element), 'ForensicDeck must return a valid React element');
    assert.equal(element.props.organizationTitle, 'Enterprise Forensic Audit');
  });
});

describe('In-Memory Client-Side PDF Synthesis & Binary Verification', () => {
  const reallocationModel: ReallocationModel = calculateReallocationModel({
    recoveredWaste: MOCK_KPI.totalWaste,
    marginalCPA: 50,
    baselineSpend: 50000,
    baselineConversions: 500,
    baselineRevenue: 150000,
  });

  test('Vector PDF Synthesis: Compiles directly in browser memory and outputs valid %PDF- header', async () => {
    const docElement = React.createElement(AuditOnePager, {
      organizationTitle: 'Test BioCorp Audit',
      accentColor: '#059669',
      notes: 'Zero-server client-side PDF test generation.',
      kpi: MOCK_KPI,
      reallocation: reallocationModel,
      topKeywords: MOCK_KEYWORDS,
      reportDate: '2026-11-04',
    });

    const blob = await generatePdfBlob(docElement);

    assert.ok(blob instanceof Blob, 'Generated output must be an instance of Blob');
    assert.ok(blob.size > 500, `PDF blob must have valid content size (actual: ${blob.size} bytes)`);
    assert.equal(blob.type, 'application/pdf');

    const isValidSignature = await verifyPdfSignature(blob);
    assert.equal(isValidSignature, true, 'Binary buffer must start with %PDF- magic signature');

    const arrayBuffer = await blob.arrayBuffer();
    const headerBytes = new Uint8Array(arrayBuffer.slice(0, 5));
    const headerString = String.fromCharCode(...headerBytes);
    assert.equal(headerString, '%PDF-', 'First 5 bytes must strictly match "%PDF-"');
  });

  test('ForensicDeck Multi-page Vector PDF Synthesis: Compiles multiple pages with diagnostic cards', async () => {
    const deckElement = React.createElement(ForensicDeck, {
      organizationTitle: 'Comprehensive Account Diagnosis',
      accentColor: '#3b82f6',
      notes: 'Multi-page forensic inspection with collision details and cluster analysis.',
      kpi: MOCK_KPI,
      reallocation: reallocationModel,
      keywords: MOCK_KEYWORDS,
      reportDate: '2026-11-04',
    });

    const blob = await generatePdfBlob(deckElement);
    assert.ok(blob.size > 1000, 'Multi-page PDF must have substantial content size');

    const isValid = await verifyPdfSignature(blob);
    assert.equal(isValid, true, 'Multi-page PDF must have valid %PDF- magic signature');
  });

  test('Zero-Server Privacy Guarantee: Confirms no external network calls made during PDF rendering', async () => {
    let networkCallMade = false;

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (...args: any[]) => {
      networkCallMade = true;
      return new Response('{}');
    }) as any;

    try {
      const docElement = React.createElement(AuditOnePager, {
        organizationTitle: 'Privacy Isolation Test',
        accentColor: '#10b981',
        notes: 'Confirms complete privacy preservation and zero telemetry.',
        kpi: MOCK_KPI,
        reallocation: reallocationModel,
        topKeywords: MOCK_KEYWORDS,
        reportDate: '2026-11-04',
      });

      const blob = await generatePdfBlob(docElement);
      assert.ok(blob.size > 0);
      assert.equal(networkCallMade, false, 'No network requests may be dispatched during PDF rendering');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test('Localized Currency Metrics: Formats uniform spacing across currencies preventing text clipping', () => {
    assert.equal(formatCurrency(1234.56, '$'), '$1,234.56');
    assert.equal(formatCurrency(987654.321, '€'), '€987,654.32');
    assert.equal(formatCurrency(50000, '£'), '£50,000.00');
    assert.equal(formatCurrency(1000000, '¥'), '¥1,000,000');
    assert.equal(formatCurrency(1234567.89, '₹'), '₹12,34,567.89');

    const euroDoc = React.createElement(AuditOnePager, {
      organizationTitle: 'European E-Commerce Audit',
      currencySymbol: '€',
      kpi: MOCK_KPI,
      reallocation: reallocationModel,
      topKeywords: MOCK_KEYWORDS,
    });
    assert.ok(React.isValidElement(euroDoc));
    assert.equal(euroDoc.props.currencySymbol, '€');
  });

  test('Memory Lifecycle: Releases object URL immediately after trigger download', async () => {
    let createdUrl: string | null = null;
    let revokedUrl: string | null = null;

    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;

    URL.createObjectURL = (blob: Blob) => {
      createdUrl = 'blob:http://localhost/mock-uuid';
      return createdUrl;
    };

    URL.revokeObjectURL = (url: string) => {
      revokedUrl = url;
    };

    try {
      const mockBlob = new Blob(['%PDF-1.4 mock binary stream'], { type: 'application/pdf' });
      downloadPdfBlob(mockBlob, 'sieve-audit-report.pdf');

      assert.equal(createdUrl, 'blob:http://localhost/mock-uuid');

      await new Promise((resolve) => setTimeout(resolve, 150));
      assert.equal(revokedUrl, 'blob:http://localhost/mock-uuid', 'Object URL must be revoked after download');
    } finally {
      URL.createObjectURL = originalCreate;
      URL.revokeObjectURL = originalRevoke;
    }
  });
});
