/**
 * KeywordVirtualGrid & Threshold Controls Specification Suite
 * Line ceiling: <= 150 lines.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { render, screen, fireEvent, act, cleanup } from '@testing-library/react';
import { useSieveStore } from '../../state/useSieveStore.ts';
import { ThresholdControls } from '../sliders/ThresholdControls.tsx';
import { KeywordVirtualGrid } from './KeywordVirtualGrid.tsx';
import type { PersistedNegativeKeyword } from '../../workers/protocol.ts';

if (typeof window !== 'undefined') {
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, value: 600 });
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, value: 1000 });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, value: 600 });
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, value: 1000 });
  Object.defineProperty(HTMLElement.prototype, 'scrollHeight', { configurable: true, value: 1000000 });
  Object.defineProperty(HTMLElement.prototype, 'getBoundingClientRect', {
    configurable: true,
    value: () => ({ width: 1000, height: 600, top: 0, left: 0, bottom: 600, right: 1000 }),
  });
}

function makeKeyword(overrides: Partial<PersistedNegativeKeyword> = {}): PersistedNegativeKeyword {
  const keyword = overrides.keyword ?? 'sample negative candidate';
  const matchType = overrides.matchType ?? 'broad';
  return {
    sha256Hash: `hash_${Math.random().toString(36).substring(2, 9)}`,
    keyword, matchType, platform: 1, confidenceScore: 0.92,
    marginalWaste: 150, cost: 150, clicks: 10, conversions: 0, hasCollision: false, createdAt: Date.now(),
    formattedRule: overrides.formattedRule ?? (matchType === 'exact' ? `[${keyword}]` : matchType === 'phrase' ? `"${keyword}"` : keyword),
    ...overrides,
  };
}

test('KeywordVirtualGrid minClicks threshold update -> removes queries below threshold and updates rule count', () => {
  cleanup();
  useSieveStore.getState().reset();
  act(() => {
    useSieveStore.getState().updateThresholds({ minClicks: 1 });
    useSieveStore.getState().setKeywords([
      makeKeyword({ sha256Hash: 'h_1', keyword: 'term with 1 click', clicks: 1, cost: 50, marginalWaste: 50 }),
      makeKeyword({ sha256Hash: 'h_3', keyword: 'term with 3 clicks', clicks: 3, cost: 80, marginalWaste: 80 }),
      makeKeyword({ sha256Hash: 'h_5', keyword: 'term with 5 clicks', clicks: 5, cost: 120, marginalWaste: 120 }),
    ]);
  });

  const { container } = render(<div className="h-96 w-full"><KeywordVirtualGrid /></div>);
  act(() => { useSieveStore.getState().updateThresholds({ minClicks: 4 }); });
  assert.ok(!container.textContent?.includes('term with 1 click') && !container.textContent?.includes('term with 3 clicks'), 'Queries with < 4 clicks must be removed');
  assert.ok(container.textContent?.includes('term with 5 clicks') && container.textContent?.includes('1 of 3 qualifying rules'), 'Qualifying row and counter must reflect minClicks=4');
});

test('KeywordVirtualGrid candidate filtering -> omits zero-spend, zero-waste, and zero-click rows', () => {
  cleanup();
  useSieveStore.getState().reset();
  act(() => {
    useSieveStore.getState().setKeywords([
      makeKeyword({ sha256Hash: 'z_cost', keyword: 'zero spend query', cost: 0, marginalWaste: 0, clicks: 8 }),
      makeKeyword({ sha256Hash: 'z_waste', keyword: 'zero waste query', cost: 50, conversions: 2, marginalWaste: 0, clicks: 8 }),
      makeKeyword({ sha256Hash: 'z_clicks', keyword: 'zero click query', cost: 40, marginalWaste: 40, clicks: 0 }),
      makeKeyword({ sha256Hash: 'v_term', keyword: 'valid actionable term', cost: 65, marginalWaste: 65, clicks: 6 }),
    ]);
  });
  const { container } = render(<div className="h-96 w-full"><KeywordVirtualGrid /></div>);
  for (const omitted of ['zero spend query', 'zero waste query', 'zero click query']) {
    assert.ok(!container.textContent?.includes(omitted), `Non-qualifying row "${omitted}" must be omitted`);
  }
  assert.ok(container.textContent?.includes('valid actionable term'), 'Qualifying candidate must remain visible');
});

test('KeywordVirtualGrid row controls -> updates targetLevel scope and cycles matchType formatting in store', () => {
  cleanup();
  useSieveStore.getState().reset();
  act(() => { useSieveStore.getState().setKeywords([makeKeyword({ sha256Hash: 'scope_1', keyword: 'nike shoes discount', matchType: 'broad' })]); });
  const { container } = render(<div className="h-96 w-full"><KeywordVirtualGrid /></div>);

  act(() => { fireEvent.change(container.querySelector('select[aria-label="Scope for nike shoes discount"]')!, { target: { value: 'CAMPAIGN' } }); });
  const scoped = useSieveStore.getState().keywords.find((k) => k.sha256Hash === 'scope_1') as { targetLevel?: string };
  assert.equal(scoped?.targetLevel, 'CAMPAIGN', 'Scope select must persist targetLevel in store');

  act(() => { fireEvent.click(screen.getByRole('button', { name: /Toggle match type for nike shoes discount/i })); });
  const toggled = useSieveStore.getState().keywords.find((k) => k.sha256Hash === 'scope_1');
  assert.equal(toggled?.formattedRule, '"nike shoes discount"', 'Match type toggle must cycle broad -> phrase with quotes');
});

test('KeywordVirtualGrid bulk actions bar -> toggles selected match types and dismisses rows from store', () => {
  cleanup();
  useSieveStore.getState().reset();
  act(() => {
    useSieveStore.getState().setKeywords([
      makeKeyword({ sha256Hash: 'bulk_a', keyword: 'term bulk alpha', matchType: 'broad', clicks: 5, cost: 50, marginalWaste: 50 }),
      makeKeyword({ sha256Hash: 'bulk_b', keyword: 'term bulk beta', matchType: 'broad', clicks: 6, cost: 60, marginalWaste: 60 }),
    ]);
  });

  render(<div className="h-96 w-full"><KeywordVirtualGrid /></div>);
  act(() => { fireEvent.click(screen.getByRole('checkbox', { name: /Select all qualifying rules/i })); });
  assert.ok(screen.getByTestId('staging-actions-bar').textContent?.includes('2 selected'), 'Staging bar must report 2 selected rows');

  act(() => { fireEvent.click(screen.getByTestId('bulk-toggle-match-type')); });
  assert.ok(useSieveStore.getState().keywords.every((k) => k.matchType === 'phrase'), 'Bulk toggle must transition all selected rules to phrase');

  act(() => { fireEvent.click(screen.getByTestId('bulk-dismiss')); });
  assert.equal(useSieveStore.getState().keywords.length, 0, 'Bulk dismiss must clear selected rows from store');
});

const GRID_COOPER_STATES: ReadonlyArray<{
  label: string;
  setup: () => void;
  assertion: (container: HTMLElement) => void;
}> = [
  { label: 'Empty', setup: () => {}, assertion: () => assert.ok(screen.getByTestId('grid-empty-state'), 'Empty state banner must mount') },
  { label: 'Loading', setup: () => useSieveStore.getState().setIsLoading(true), assertion: () => assert.ok(screen.getByTestId('grid-loading-state'), 'Loading HUD must mount') },
  { label: 'Error', setup: () => useSieveStore.getState().setErrorMessage('Fatal CSV parsing collision'), assertion: () => assert.ok(screen.getByTestId('grid-error-banner').textContent?.includes('Fatal CSV parsing collision'), 'Error banner must display error text') },
  { label: 'Partial', setup: () => useSieveStore.getState().setKeywords([makeKeyword({ sha256Hash: 'p1' }), makeKeyword({ sha256Hash: 'p2' })]), assertion: () => assert.ok(screen.getByTestId('grid-partial-badge'), 'Partial badge must mount for < 5 items') },
  { label: 'Ideal', setup: () => useSieveStore.getState().setKeywords([1, 2, 3, 4, 5, 6].map((i) => makeKeyword({ sha256Hash: `id_${i}`, keyword: `ideal query ${i}` }))), assertion: (c) => assert.ok(c.querySelectorAll('[data-testid="virtual-grid-row"]').length >= 5, 'Ideal state must render virtualized rows') },
];

for (const tc of GRID_COOPER_STATES) {
  test(`KeywordVirtualGrid in ${tc.label} Cooper state -> renders deterministic grid surface`, () => {
    cleanup();
    useSieveStore.getState().reset();
    act(() => tc.setup());
    const { container } = render(<div className="h-96 w-full"><KeywordVirtualGrid /></div>);
    tc.assertion(container);
  });
}

test('ThresholdControls slider change -> debounces store update and filters KeywordVirtualGrid under 60ms', async () => {
  cleanup();
  useSieveStore.getState().reset();
  act(() => {
    useSieveStore.getState().updateThresholds({ minClicks: 1 });
    useSieveStore.getState().setKeywords([
      makeKeyword({ sha256Hash: 'tc_1', keyword: 'slider query 1 click', clicks: 1, cost: 50, marginalWaste: 50 }),
      makeKeyword({ sha256Hash: 'tc_4', keyword: 'slider query 4 clicks', clicks: 4, cost: 90, marginalWaste: 90 }),
    ]);
  });

  const { container } = render(<div><ThresholdControls /><div className="h-96 w-full"><KeywordVirtualGrid /></div></div>);
  const t0 = performance.now();
  act(() => { fireEvent.change(screen.getByRole('slider', { name: /Min Non-Converting Clicks/i }), { target: { value: '3' } }); });
  await new Promise((r) => setTimeout(r, 15));
  const elapsed = performance.now() - t0;

  assert.ok(elapsed < 60, `Slider recalculation took ${elapsed.toFixed(2)}ms; expected < 60ms`);
  assert.ok(!container.textContent?.includes('slider query 1 click') && container.textContent?.includes('slider query 4 clicks'), 'Grid must filter out 1-click query after slider commit');
});
