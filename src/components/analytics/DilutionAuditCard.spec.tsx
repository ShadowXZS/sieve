/**
 * DilutionAuditCard, LongTailBleedCard & AnalyticalDrawer Specification Suite
 * Line ceiling: <= 150 lines.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { render, cleanup, act, fireEvent } from '@testing-library/react';
import { DilutionAuditCard } from './DilutionAuditCard.tsx';
import { LongTailBleedCard } from './LongTailBleedCard.tsx';
import { AnalyticalDrawer } from '../dashboard/AnalyticalDrawer.tsx';
import { useSieveStore } from '../../state/useSieveStore.ts';
import type { DilutionSummary } from '../../domain/types/dilution.ts';
import type { AggregatedTokenMetric } from '../../domain/types/ngram.ts';
import type { CurrencyMicros, ClickCount, QueryString, TokenString } from '../../domain/types/primitives.ts';

if (typeof window !== 'undefined') {
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, value: 600 });
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, value: 1000 });
}

function resetStore() {
  cleanup();
  useSieveStore.getState().reset();
  useSieveStore.setState({ dilutionSummary: null, topBleedRoots: null, isPartial: false, fileLoaded: false } as Record<string, unknown>);
}

const mockDilutionSummary: DilutionSummary = {
  dilutionIndexPercent: 24.5, totalBudgetLostMicros: 1_250_000_000n as CurrencyMicros,
  dilutedQueryCount: 2, averageInflationRatio: 1.85,
  pairs: [
    { exactQuery: 'running shoes' as QueryString, broadQuery: 'running shoes sale' as QueryString, exactCpcMicros: 1_000_000n as CurrencyMicros, broadCpcMicros: 2_000_000n as CurrencyMicros, cpcInflationRatio: 2.0, hijackedClicks: 50 as ClickCount, budgetLostMicros: 50_000_000n as CurrencyMicros, severity: 'CRITICAL' },
    { exactQuery: 'trail sneakers' as QueryString, broadQuery: 'cheap trail sneakers' as QueryString, exactCpcMicros: 1_500_000n as CurrencyMicros, broadCpcMicros: 2_500_000n as CurrencyMicros, cpcInflationRatio: 1.67, hijackedClicks: 70 as ClickCount, budgetLostMicros: 70_000_000n as CurrencyMicros, severity: 'SEVERE' },
  ],
  totalDilutedClicks: 120 as ClickCount, totalDilutedSpendMicros: 3_000_000_000n as CurrencyMicros,
};

const mockBleedRoots: readonly AggregatedTokenMetric[] = [
  { tokenText: 'software' as TokenString, gramDegree: 1, classification: 'COMMERCIAL', occurrences: 15, subClickQueriesCount: 10, totalClicks: 8 as ClickCount, totalSpendMicros: 45_000_000n as CurrencyMicros, conversions: 0, wilsonScoreUpperBound: 0.12 },
  { tokenText: 'tutorial' as TokenString, gramDegree: 1, classification: 'INFORMATIONAL', occurrences: 20, subClickQueriesCount: 18, totalClicks: 12 as ClickCount, totalSpendMicros: 60_000_000n as CurrencyMicros, conversions: 0, wilsonScoreUpperBound: 0.05 },
  { tokenText: 'and' as TokenString, gramDegree: 1, classification: 'SYNTACTIC_STOPWORD', occurrences: 50, subClickQueriesCount: 40, totalClicks: 30 as ClickCount, totalSpendMicros: 100_000_000n as CurrencyMicros, conversions: 0, wilsonScoreUpperBound: 0.02 },
  { tokenText: 'with' as TokenString, gramDegree: 1, classification: 'SYNTACTIC_STOPWORD', occurrences: 30, subClickQueriesCount: 25, totalClicks: 20 as ClickCount, totalSpendMicros: 80_000_000n as CurrencyMicros, conversions: 0, wilsonScoreUpperBound: 0.03 },
];

test('DilutionAuditCard with populated DilutionSummary -> renders metrics and triggers drawer callback', () => {
  resetStore();
  act(() => { useSieveStore.setState({ dilutionSummary: mockDilutionSummary, fileLoaded: true } as Record<string, unknown>); });
  const { container } = render(<DilutionAuditCard />);
  const card = container.querySelector('[data-testid="dilution-audit-card"]');
  assert.ok(card?.textContent?.includes('$1,250.00'), 'Card must format $1,250.00 budget lost');
  assert.ok(card?.textContent?.includes('24.5% Dilution'), 'Badge must render 24.5% Dilution');
  assert.ok(card?.textContent?.includes('1.85x CPC Inflation'), 'Card must render 1.85x CPC inflation');

  let drawerOpened = false;
  const { container: custom } = render(<DilutionAuditCard onOpenDrawer={() => { drawerOpened = true; }} />);
  act(() => { fireEvent.click(custom.querySelector('[data-testid="open-dilution-details-btn"]')!); });
  assert.equal(drawerOpened, true, 'Inspect button must invoke onOpenDrawer callback');
});

test('LongTailBleedCard with mixed token classifications -> suppresses syntactic stopwords and retains intent tokens', () => {
  resetStore();
  act(() => { useSieveStore.setState({ topBleedRoots: mockBleedRoots, fileLoaded: true } as Record<string, unknown>); });
  const { container } = render(<LongTailBleedCard />);
  const pills = container.querySelector('[data-testid="long-tail-roots-pills"]')?.textContent ?? '';
  assert.ok(pills.includes('software') && pills.includes('tutorial'), 'Must render COMMERCIAL and INFORMATIONAL roots');
  assert.ok(!pills.includes('and') && !pills.includes('with'), 'Must suppress SYNTACTIC_STOPWORD tokens');
});

const COOPER_CARD_CASES: ReadonlyArray<{
  label: string;
  setup: () => void;
  card: 'dilution' | 'longtail';
  expectedText?: string;
  expectedTestId?: string;
}> = [
  { label: 'DilutionAuditCard Blank', setup: () => {}, card: 'dilution', expectedText: 'Upload Search Term CSV' },
  { label: 'DilutionAuditCard Loading', setup: () => useSieveStore.getState().setIsLoading(true), card: 'dilution', expectedTestId: 'dilution-skeleton' },
  {
    label: 'DilutionAuditCard Empty',
    setup: () => useSieveStore.setState({ dilutionSummary: { ...mockDilutionSummary, dilutionIndexPercent: 0, totalBudgetLostMicros: 0n as CurrencyMicros, dilutedQueryCount: 0, pairs: [] }, fileLoaded: true } as Record<string, unknown>),
    card: 'dilution',
    expectedText: 'Zero match dilution detected',
  },
  {
    label: 'DilutionAuditCard Partial',
    setup: () => useSieveStore.setState({ dilutionSummary: mockDilutionSummary, isPartial: true, fileLoaded: true } as Record<string, unknown>),
    card: 'dilution',
    expectedTestId: 'dilution-partial-badge',
  },
  { label: 'LongTailBleedCard Blank', setup: () => {}, card: 'longtail', expectedText: 'Upload Search Term CSV' },
  { label: 'LongTailBleedCard Loading', setup: () => useSieveStore.getState().setIsLoading(true), card: 'longtail', expectedTestId: 'longtail-skeleton' },
];

for (const tc of COOPER_CARD_CASES) {
  test(`Diagnostic card in ${tc.label} state -> renders deterministic Cooper UI state`, () => {
    resetStore();
    act(() => tc.setup());
    const { container } = render(tc.card === 'dilution' ? <DilutionAuditCard /> : <LongTailBleedCard />);
    if (tc.expectedTestId) {
      assert.ok(container.querySelector(`[data-testid="${tc.expectedTestId}"]`), `${tc.label} must render [data-testid="${tc.expectedTestId}"]`);
    }
    if (tc.expectedText) {
      assert.ok(container.textContent?.includes(tc.expectedText), `${tc.label} must render "${tc.expectedText}"`);
    }
  });
}

test('AnalyticalDrawer on dilution tab -> binds summary badges, renders query table, and filters by search', () => {
  resetStore();
  act(() => {
    useSieveStore.setState({
      fileLoaded: true,
      isAnalyticalDrawerOpen: true,
      activeAnalyticalTab: 'dilution',
      dilutionResult: {
        dilution_index: 0.245, budget_lost: 120, diluted_queries_count: 2,
        total_diluted_clicks: 120, diluted_spend: 290, exact_benchmark_spend: 170, average_cpc_inflation: 1.85,
        items: [
          { query: 'running shoes', exact_cpc: 1.0, broad_cpc: 2.0, clicks: 50, budget_lost: 50, cpc_inflation_ratio: 2.0 },
          { query: 'trail sneakers', exact_cpc: 1.5, broad_cpc: 2.5, clicks: 70, budget_lost: 70, cpc_inflation_ratio: 1.67 },
        ],
      },
    });
  });

  const { container } = render(<AnalyticalDrawer />);
  const drawer = container.querySelector('[role="dialog"]');
  assert.ok(drawer, 'AnalyticalDrawer dialog must render');
  assert.ok(drawer.textContent?.includes('running shoes') && drawer.textContent?.includes('$50.00'), 'Dilution table must display running shoes and $50.00 loss');
  assert.ok(drawer.textContent?.includes('trail sneakers') && drawer.textContent?.includes('2.00x'), 'Dilution table must display trail sneakers and 2.00x inflation');

  const input = drawer.querySelector('input[placeholder="Filter queries..."]') as HTMLInputElement;
  act(() => { fireEvent.change(input, { target: { value: 'running' } }); });
  assert.ok(drawer.textContent?.includes('running shoes') && !drawer.textContent?.includes('trail sneakers'), 'Search filter must narrow dilution table rows');
});
