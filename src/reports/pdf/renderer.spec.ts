/**
 * SIEVE Client-Side Vector PDF Engine Specification & Integration Suite
 * Line ceiling: <= 250 lines.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { AuditOnePager } from './AuditOnePager.tsx';
import { ForensicDeck } from './ForensicDeck.tsx';
import { Chapter1Summary } from './components/Chapter1Summary.tsx';
import { Chapter2Reallocation } from './components/Chapter2Reallocation.tsx';
import { Chapter3SearchTerms } from './components/Chapter3SearchTerms.tsx';
import { generatePdfBlob, verifyPdfSignature } from './renderer.ts';
import { useSieveStore } from '../../state/useSieveStore.ts';
import { calculateReallocationModel } from '../reallocation.ts';
import { computeExecutiveAnalytics } from '../../utils/executiveAnalytics.ts';
import type { DilutionSummary } from '../../domain/types/dilution.ts';
import type { CurrencyMicros, ClickCount, QueryString } from '../../domain/types/primitives.ts';
import type { PersistedNegativeKeyword } from '../../workers/protocol.ts';

function flattenTree(element: unknown): unknown[] {
  if (!element) return [];
  if (Array.isArray(element)) return element.flatMap(flattenTree);
  if (typeof element !== 'object') return [];
  const el = element as { type?: unknown; props?: { children?: unknown } };
  if (typeof el.type === 'function') {
    try { return flattenTree((el.type as (props: unknown) => unknown)(el.props)); } catch { return [element]; }
  }
  const nodes: unknown[] = [element];
  const children = el.props?.children;
  if (Array.isArray(children)) for (const child of children) nodes.push(...flattenTree(child));
  else if (children && typeof children === 'object') nodes.push(...flattenTree(children));
  return nodes;
}

function getNodeText(node: unknown): string {
  if (!node) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  const children = (node as { props?: { children?: unknown } }).props?.children;
  if (Array.isArray(children)) return children.map(getNodeText).join('');
  return children ? getNodeText(children) : '';
}

function makeKeyword(overrides: Partial<PersistedNegativeKeyword> = {}): PersistedNegativeKeyword {
  return {
    sha256Hash: `hash_${Math.random().toString(36).substring(2, 8)}`,
    keyword: 'sample query', matchType: 'broad', confidenceScore: 0.95, marginalWaste: 100,
    cost: 100, clicks: 10, conversions: 0, hasCollision: false, createdAt: Date.now(),
    ...overrides,
  };
}

const BENCHMARK_KEYWORDS: PersistedNegativeKeyword[] = [
  makeKeyword({ sha256Hash: 'sec_1', keyword: 'secured brand query', matchType: 'exact', cost: 25_800_000, conversions: 516_000, clicks: 500_000, hasCollision: true }),
  makeKeyword({ sha256Hash: 'wst_1', keyword: 'zero conv waste bleed', matchType: 'broad', cost: 2_375_590.85, conversions: 0, clicks: 70_000, confidenceScore: 0.95 }),
  makeKeyword({ sha256Hash: 'vol_1', keyword: 'filter matched volume term', matchType: 'phrase', cost: 17_332_697.01, conversions: 0, clicks: 120_000, confidenceScore: 0.70 }),
];

const MOCK_DILUTION_SUMMARY: DilutionSummary = {
  dilutionIndexPercent: 14.5, totalBudgetLostMicros: 125_500_000n as CurrencyMicros, dilutedQueryCount: 2, averageInflationRatio: 1.65,
  pairs: [
    { exactQuery: 'crm software' as QueryString, broadQuery: 'best crm software tools' as QueryString, exactCpcMicros: 2_000_000n as CurrencyMicros, broadCpcMicros: 3_500_000n as CurrencyMicros, cpcInflationRatio: 1.75, hijackedClicks: 50 as ClickCount, budgetLostMicros: 75_000_000n as CurrencyMicros },
    { exactQuery: 'accounting tool' as QueryString, broadQuery: 'online accounting tool free' as QueryString, exactCpcMicros: 1_500_000n as CurrencyMicros, broadCpcMicros: 2_510_000n as CurrencyMicros, cpcInflationRatio: 1.67, hijackedClicks: 50 as ClickCount, budgetLostMicros: 50_500_000n as CurrencyMicros },
  ],
};

function setupBenchmarkStore() {
  useSieveStore.getState().reset();
  useSieveStore.getState().updateThresholds({ maxMarginalWaste: 100_000_000, targetCPA: 50 });
  useSieveStore.getState().setKeywords(BENCHMARK_KEYWORDS);
  useSieveStore.getState().setCurrency('$', true);
  const store = useSieveStore.getState();
  const metrics = store.getSummaryMetrics();
  const waterfall = store.getSpendWaterfall();
  const kpi = store.kpi;
  const reallocation = calculateReallocationModel({
    recoveredWaste: Number(metrics.actionableWasteMicros) / 1_000_000,
    marginalCPA: 50,
    baselineSpend: Number(metrics.totalSpendMicros) / 1_000_000,
    baselineConversions: metrics.protectedConversions,
  });
  const analytics = computeExecutiveAnalytics(store.filteredKeywords, store.thresholds, kpi, '$');
  return { store, metrics, waterfall, kpi, reallocation, analytics };
}

describe('Vector PDF Engine: Metric Parity & Dilution Restoration', () => {
  test('AuditOnePager with unified store metrics -> reconciles actionable waste and Cobb-Douglas gamma yield', () => {
    const { store, metrics, kpi, reallocation, analytics } = setupBenchmarkStore();
    const tree = AuditOnePager({ kpi, reallocation, analytics, metrics, currencySymbol: '$', topKeywords: store.filteredKeywords });
    const allText = flattenTree(tree).map(getNodeText).join(' ');

    assert.ok(allText.includes('$2,375,590.85'), 'Hero card must display $2,375,590.85 actionable waste');
    assert.ok(!allText.includes('$19,708,287.86'), 'Hero card must not display $19.7M gross volume');
    assert.ok(allText.includes('+3,218 Conv.'), 'Reallocation card must reflect Cobb-Douglas gamma=0.75 yield (+3,218 Conv.)');
    assert.ok(allText.includes('Cobb-Douglas Damping'), 'Formula callout must reference convex damping equation');
  });

  test('Chapter1Summary and Chapter2Reallocation -> preserve 100% waste parity and waterfall percentage allocation', () => {
    const { metrics, waterfall, kpi, reallocation, analytics } = setupBenchmarkStore();
    const ch1Text = flattenTree(Chapter1Summary({ organizationTitle: 'Test Audit', accentColor: '#10b981', kpi, reallocation, analytics, metrics, wastePercentage: metrics.wastePercentage })).map(getNodeText).join(' ');
    const ch2Text = flattenTree(Chapter2Reallocation({ reallocation, analytics, metrics, waterfall, currency: '$' })).map(getNodeText).join(' ');

    assert.ok(ch1Text.includes('$2,375,590.85') && ch2Text.includes('$2,375,590.85'), 'Chapter 1 and Chapter 2 must share $2,375,590.85 waste');
    for (const token of ['91.6%', '0%', '8.4%', '+3,218']) {
      assert.ok(ch2Text.includes(token), `Chapter 2 must display reconciled token "${token}"`);
    }
  });

  test('Chapter3SearchTerms with populated DilutionSummary -> renders non-zero dilution metrics and hijacked query rows', () => {
    const analytics = computeExecutiveAnalytics(BENCHMARK_KEYWORDS, { targetCPA: 50, minClicks: 5 }, { totalWaste: 2375590.85 } as never, '$');
    const ch3Text = flattenTree(Chapter3SearchTerms({
      keywords: BENCHMARK_KEYWORDS, analytics, currency: '$', dilutionSummary: MOCK_DILUTION_SUMMARY,
      longTail: { total_long_tail_queries: 12, total_long_tail_clicks: 18, total_long_tail_cost: 450, total_long_tail_waste: 450, identified_root_tokens_count: 3, root_tokens: [] },
    })).map(getNodeText).join(' ');

    for (const token of ['14.5%', '$125.50', '2 diluted queries', '1.65x', 'best crm software tools', '$2.00', '$3.50', '$75.00', 'online accounting tool free']) {
      assert.ok(ch3Text.includes(token), `Chapter 3 must render dilution token "${token}"`);
    }
    assert.ok(!ch3Text.includes('$0.00 across 0 diluted queries'), 'Chapter 3 must not emit zeroed fallback copy');
  });

  test('ForensicDeck PDF compiler -> emits in-memory Blob with valid %PDF- binary header', async () => {
    const kpi = useSieveStore.getState().kpi;
    const reallocation = calculateReallocationModel({ recoveredWaste: 1000, marginalCPA: 50 });
    const analytics = computeExecutiveAnalytics([], { targetCPA: 50, minClicks: 5 }, kpi, '$');
    const doc = React.createElement(ForensicDeck, {
      kpi, reallocation, analytics,
      dilutionResult: {
        dilution_index: 0.145, budget_lost: 125.5, diluted_queries_count: 2, total_diluted_clicks: 100,
        diluted_spend: 300, exact_benchmark_spend: 174.5, average_cpc_inflation: 1.65,
        items: [{ query: 'best crm software tools', exact_cpc: 2.0, broad_cpc: 3.5, clicks: 50, budget_lost: 75.0, cpc_inflation_ratio: 1.75 }],
      },
    });
    const blob = await generatePdfBlob(doc);
    assert.ok(blob.size > 1000, 'Compiled PDF Blob must exceed 1000 bytes');
    assert.strictEqual(await verifyPdfSignature(blob), true, 'Compiled Blob must start with %PDF- signature');
  });
});
