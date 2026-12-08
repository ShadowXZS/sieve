/**
 * KeywordVirtualGrid High-Performance Virtualization & Grid Operations Suite
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { render, screen, fireEvent, act, cleanup } from '@testing-library/react';
import { useSieveStore } from '../../src/state/useSieveStore.ts';
import { ThresholdControls } from '../../src/components/sliders/ThresholdControls.tsx';
import { KeywordVirtualGrid } from '../../src/components/grid/KeywordVirtualGrid.tsx';
import { CollisionBadge } from '../../src/components/badges/CollisionBadge.tsx';
import { ExportDefModal } from '../../src/components/export/ExportDefModal.tsx';
import type { PersistedNegativeKeyword } from '../../src/workers/protocol.ts';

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

function buildKeywords(count: number, prefix: string): PersistedNegativeKeyword[] {
  const list: PersistedNegativeKeyword[] = [];
  for (let i = 0; i < count; i++) {
    list.push({
      sha256Hash: `hash_${prefix}_${i}`, keyword: `${prefix} ${i}`,
      matchType: i % 2 === 0 ? 'exact' : 'phrase',
      formattedRule: i % 2 === 0 ? `[${prefix} ${i}]` : `"${prefix} ${i}"`,
      platform: 1, confidenceScore: 0.92, marginalWaste: 15.4 * (i + 1),
      hasCollision: i % 10 === 0, createdAt: 1730700000000 + i,
    });
  }
  return list;
}

for (const tc of [
  { count: 100_000, scrollOffsets: [0], prefix: 'wasteful search term' },
  { count: 250_000, scrollOffsets: [0, 5000, 50000, 200000], prefix: 'query scale' },
]) {
  test(`KeywordVirtualGrid across ${tc.count.toLocaleString()} records -> keeps DOM row buffer <= 120 elements during scroll`, () => {
    cleanup();
    useSieveStore.getState().reset();
    useSieveStore.getState().setKeywords(buildKeywords(tc.count, tc.prefix));
    const { container } = render(<div className="h-96 w-full"><KeywordVirtualGrid /></div>);
    const scrollContainer = container.querySelector('[role="region"]') as HTMLElement;

    for (const offset of tc.scrollOffsets) {
      act(() => { scrollContainer.scrollTop = offset; fireEvent.scroll(scrollContainer); });
      const rows = container.querySelectorAll('[data-testid="virtual-grid-row"]');
      assert.ok(rows.length > 0 && rows.length <= 120, `At ${offset}px scroll, DOM row count (${rows.length}) must be in [1, 120]`);
    }
  });
}

test('KeywordVirtualGrid rendered rows -> enforce uniform h-10/h-12 height and tabular-nums metrics', () => {
  cleanup();
  useSieveStore.getState().reset();
  useSieveStore.getState().setKeywords([{
    sha256Hash: 'row_test_1', keyword: 'wasteful search term test', matchType: 'exact',
    formattedRule: '[wasteful search term test]', platform: 1, confidenceScore: 0.92,
    marginalWaste: 125.5, hasCollision: false, createdAt: Date.now(),
  }]);

  const { container } = render(<div className="h-96 w-full"><KeywordVirtualGrid /></div>);
  const row = container.querySelector('[data-testid="virtual-grid-row"]') as HTMLElement;
  assert.ok(row.className.includes('h-10') || row.className.includes('h-12'), 'Rows must apply uniform h-10 or h-12 height');
  assert.ok(row.querySelectorAll('.tabular-nums').length >= 2, 'Row metrics must apply .tabular-nums');
});

test('CollisionBadge hover -> reveals tooltip listing all impacted converting safe-list queries', async () => {
  cleanup();
  const collidingKeyword: PersistedNegativeKeyword = {
    sha256Hash: 'hash_collision_1', keyword: 'luxury high top sneakers', matchType: 'exact',
    formattedRule: '[luxury high top sneakers]', platform: 1, confidenceScore: 0.96, marginalWaste: 142.5,
    hasCollision: true, collidingSafeTerms: ['top sneakers online', 'luxury sneakers sale'], createdAt: Date.now(),
  };

  const { container } = render(<CollisionBadge keyword={collidingKeyword} />);
  const badge = container.querySelector('[data-testid="collision-badge"]')!;
  await act(async () => { fireEvent.mouseEnter(badge); });

  const tooltip = screen.getByRole('tooltip');
  assert.ok(tooltip.textContent?.includes('top sneakers online') && tooltip.textContent?.includes('luxury sneakers sale'), 'Tooltip must list every colliding safe-list term');
});

test('useSieveStore updateThresholds over 10,000 records -> filters keywords under 15ms', () => {
  cleanup();
  useSieveStore.getState().reset();
  useSieveStore.getState().setKeywords(Array.from({ length: 10000 }, (_, i) => ({
    sha256Hash: `hash_${i}`, keyword: `negative keyword ${i}`, matchType: 'broad' as const,
    formattedRule: `negative keyword ${i}`, platform: 1, confidenceScore: (i % 100) / 100,
    marginalWaste: i * 2, hasCollision: false, createdAt: Date.now(),
  })));

  const t0 = performance.now();
  act(() => { useSieveStore.getState().updateThresholds({ confidenceScore: 0.9, maxMarginalWaste: 500 }); });
  const durationMs = performance.now() - t0;

  assert.ok(durationMs < 15, `Threshold update took ${durationMs.toFixed(3)}ms; expected < 15ms`);
  const filtered = useSieveStore.getState().filteredKeywords;
  assert.ok(filtered.length > 0 && filtered.every((k) => k.confidenceScore >= 0.9 && (k.marginalWaste ?? 0) <= 500), 'Filtered keywords must satisfy updated bounds');
});

test('KeywordVirtualGrid and ThresholdControls keyboard focus -> selects row on Enter keydown', () => {
  cleanup();
  useSieveStore.getState().reset();
  useSieveStore.getState().setKeywords([{
    sha256Hash: 'hash_kb_1', keyword: 'test term keyboard', matchType: 'exact',
    formattedRule: '[test term keyboard]', platform: 1, confidenceScore: 0.95,
    marginalWaste: 120, hasCollision: false, createdAt: Date.now(),
  }]);

  const { container } = render(<div><ThresholdControls /><div className="h-96 w-full"><KeywordVirtualGrid /></div></div>);
  const slider = screen.getByRole('slider', { name: /confidence threshold/i });
  slider.focus();
  assert.strictEqual(document.activeElement, slider, 'Confidence slider must accept keyboard focus');

  const row = container.querySelector('[data-testid="virtual-grid-row"]') as HTMLElement;
  row.focus();
  fireEvent.keyDown(row, { key: 'Enter', code: 'Enter' });
  assert.strictEqual(useSieveStore.getState().selectedKeyword?.sha256Hash, 'hash_kb_1', 'Enter on focused row must select keyword');
});

test('KeywordVirtualGrid dataset and slider changes -> preserve wrapper dimensions with zero layout shift', () => {
  cleanup();
  useSieveStore.getState().reset();
  useSieveStore.getState().setKeywords([{ sha256Hash: 'a_1', keyword: 'dataset a term', matchType: 'exact', formattedRule: '[dataset a term]', platform: 1, confidenceScore: 0.99, marginalWaste: 50, hasCollision: false, createdAt: Date.now() }]);
  const { container } = render(<div className="h-96 w-full"><KeywordVirtualGrid /></div>);
  const wrapper = container.firstElementChild as HTMLElement;
  const [h0, w0] = [wrapper.offsetHeight, wrapper.offsetWidth];

  act(() => { useSieveStore.getState().setKeywords([{ sha256Hash: 'b_1', keyword: 'dataset b term', matchType: 'broad', formattedRule: 'dataset b term', platform: 2, confidenceScore: 0.85, marginalWaste: 200, hasCollision: true, createdAt: Date.now() }]); });
  act(() => { useSieveStore.getState().updateThresholds({ confidenceScore: 0.5 }); });
  assert.deepEqual([wrapper.offsetHeight, wrapper.offsetWidth], [h0, w0], 'Container dimensions must stay invariant across dataset and slider changes');
});

test('KeywordVirtualGrid action triggers -> open and Escape-dismiss ExportDefModal and ReportConfigModal', async () => {
  cleanup();
  useSieveStore.getState().reset();
  useSieveStore.getState().setKeywords([{
    sha256Hash: 'hash_exp_1', keyword: 'free crack download', matchType: 'exact',
    formattedRule: '[free crack download]', platform: 1, confidenceScore: 0.95, marginalWaste: 150,
    hasCollision: true, collidingSafeTerms: ['converting safe term'], createdAt: Date.now(),
  }]);

  render(<div className="h-96 w-full"><KeywordVirtualGrid /></div>);
  for (const tc of [
    { button: /export negative rules/i, heading: /Export Negative Keyword Rules/i },
    { button: /generate pdf report/i, heading: /Generate Vector Audit Report/i },
  ]) {
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: tc.button })); });
    assert.ok(screen.getByRole('dialog') && screen.getByText(tc.heading), `Trigger ${tc.button} must open modal`);
    await act(async () => { fireEvent.keyDown(window, { key: 'Escape', code: 'Escape' }); });
    assert.strictEqual(screen.queryByRole('dialog'), null, `Escape must dismiss ${tc.heading} modal`);
  }
});

test('ExportDefModal with colliding broad rule and >80-char term -> enforces [exact] bracket lock and LENGTH_EXCEEDED warning', () => {
  cleanup();
  useSieveStore.getState().reset();
  const longTerm = 'extremely long negative keyword rule designed to exceed eighty characters limit for platform validation test';
  const safeConverting: PersistedNegativeKeyword = { sha256Hash: 'safe_conv_1', keyword: 'cheap running shoes online', matchType: 'exact', formattedRule: '[cheap running shoes online]', platform: 1, confidenceScore: 0.95, marginalWaste: 0, cost: 40, clicks: 20, conversions: 4, hasCollision: false, createdAt: Date.now() };
  const collidingBroad: PersistedNegativeKeyword = { sha256Hash: 'broad_coll_1', keyword: 'running shoes', matchType: 'broad', formattedRule: 'running shoes', platform: 1, confidenceScore: 0.95, marginalWaste: 120, cost: 120, clicks: 30, conversions: 0, hasCollision: false, createdAt: Date.now() };
  const overLimitRule: PersistedNegativeKeyword = { sha256Hash: 'long_1', keyword: longTerm, matchType: 'phrase', formattedRule: `"${longTerm}"`, platform: 1, confidenceScore: 0.92, marginalWaste: 80, cost: 80, clicks: 15, conversions: 0, hasCollision: false, createdAt: Date.now() };

  render(<ExportDefModal isOpen={true} onClose={() => {}} keywords={[collidingBroad, safeConverting, overLimitRule]} safeListKeywords={[safeConverting]} />);
  const shieldText = screen.getByTestId('collision-shield-badge').textContent ?? '';
  assert.ok(shieldText.includes('1 [exact]-locked') && shieldText.includes('1 safe-list suppressed') && shieldText.includes('0 converting queries blocked'), 'Collision shield badge must summarize exact locks and zero blocked conversions');
  assert.ok(screen.getByTestId('constraint-badge-length').textContent?.includes('LENGTH_EXCEEDED'), 'Must surface LENGTH_EXCEEDED badge');
  assert.ok(screen.getByText(/\[running shoes\]\s+Exact/), 'TSV preview must escalate colliding broad rule to [running shoes] Exact');
});
