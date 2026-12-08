/**
 * Long-Tail & Match Dilution UI Component Test Suite
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { render, cleanup, act, fireEvent } from '@testing-library/react';
import { AnalyticalDrawer } from '../../src/components/dashboard/AnalyticalDrawer.tsx';
import { LongTailBleedCard } from '../../src/components/analytics/LongTailBleedCard.tsx';
import { DilutionAuditCard } from '../../src/components/analytics/DilutionAuditCard.tsx';
import { useSieveStore } from '../../src/state/useSieveStore.ts';
import type { PersistedNegativeKeyword } from '../../src/workers/protocol.ts';

if (typeof window !== 'undefined') {
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, value: 600 });
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, value: 1000 });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, value: 600 });
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, value: 1000 });
}

function makeKw(overrides: Partial<PersistedNegativeKeyword>): PersistedNegativeKeyword {
  return {
    sha256Hash: `id_${Math.random().toString(36).slice(2, 8)}`,
    keyword: 'sample', matchType: 'broad', formattedRule: 'sample', platform: 1,
    confidenceScore: 0.9, cost: 20, marginalWaste: 20, clicks: 1, conversions: 0,
    hasCollision: false, createdAt: Date.now(), ...overrides,
  };
}

for (const tc of [
  {
    label: 'trail running shoes dilution ($80 lost)',
    keywords: [
      makeKw({ sha256Hash: 'lt_1', keyword: 'free download manual pdf', cost: 15, marginalWaste: 15, clicks: 1 }),
      makeKw({ sha256Hash: 'lt_2', keyword: 'free user guide setup', cost: 25, marginalWaste: 25, clicks: 2 }),
      makeKw({ sha256Hash: 'dil_exact', keyword: 'trail running shoes', matchType: 'exact', formattedRule: '[trail running shoes]', cost: 50, clicks: 50, conversions: 5 }),
      makeKw({ sha256Hash: 'dil_broad', keyword: 'trail running shoes', matchType: 'broad', cost: 160, clicks: 80, conversions: 2 }),
    ],
    expectedLost: '$80.00',
  },
  {
    label: 'cloud hosting dilution ($60 lost)',
    keywords: [
      makeKw({ sha256Hash: 'f1', keyword: 'free trial software', cost: 15, marginalWaste: 15, clicks: 1 }),
      makeKw({ sha256Hash: 'f2', keyword: 'free sample download', cost: 25, marginalWaste: 25, clicks: 2 }),
      makeKw({ sha256Hash: 'ex1', keyword: 'cloud hosting', matchType: 'exact', formattedRule: '[cloud hosting]', cost: 40, clicks: 40, conversions: 4 }),
      makeKw({ sha256Hash: 'br1', keyword: 'cloud hosting', matchType: 'broad', cost: 120, clicks: 60, conversions: 1 }),
    ],
    expectedLost: '$60.00',
  },
]) {
  test(`LongTailBleedCard & DilutionAuditCard with ${tc.label} -> compute $40.00 long-tail waste and ${tc.expectedLost} dilution loss`, () => {
    cleanup();
    useSieveStore.getState().reset();
    act(() => { useSieveStore.getState().setKeywords(tc.keywords); });

    const { container } = render(
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <LongTailBleedCard />
        <DilutionAuditCard />
      </div>
    );

    const ltCard = container.querySelector('[data-testid="long-tail-bleed-card"]');
    assert.ok(ltCard?.textContent?.includes('$40.00') && ltCard?.textContent?.includes('free'), 'LongTailBleedCard must show $40.00 waste and root "free"');
    const dilCard = container.querySelector('[data-testid="dilution-audit-card"]');
    assert.ok(dilCard?.textContent?.includes(tc.expectedLost), `DilutionAuditCard must show ${tc.expectedLost} lost budget`);
    assert.ok(container.querySelector('[data-testid="dilution-pct-badge"]'), 'Dilution percentage badge must render');
  });
}

test('AnalyticalDrawer tab switching and Escape shortcut -> displays long-tail & dilution breakdowns and closes on Escape', () => {
  cleanup();
  useSieveStore.getState().reset();
  act(() => {
    useSieveStore.getState().setKeywords([
      makeKw({ sha256Hash: 'kw1', keyword: 'free download guide', cost: 12, marginalWaste: 12, clicks: 1 }),
      makeKw({ sha256Hash: 'kw2', keyword: 'free camera manual', cost: 18, marginalWaste: 18, clicks: 1 }),
      makeKw({ sha256Hash: 'kw_ex', keyword: 'hiking backpack', matchType: 'exact', formattedRule: '[hiking backpack]', cost: 40, clicks: 40, conversions: 4 }),
      makeKw({ sha256Hash: 'kw_br', keyword: 'hiking backpack', matchType: 'broad', cost: 120, clicks: 60, conversions: 1 }),
    ]);
    useSieveStore.getState().setAnalyticalDrawerOpen(true, 'long-tail');
  });

  const { container } = render(<AnalyticalDrawer />);
  const drawer = container.querySelector('[data-testid="analytical-drawer"]')!;
  assert.ok(drawer.getAttribute('role') === 'dialog' && drawer.getAttribute('aria-modal') === 'true', 'Drawer must mount accessible dialog');
  assert.ok(container.textContent?.includes('free') && container.textContent?.includes('$30.00'), 'Long-tail tab must show "free" root and $30.00 waste');

  act(() => { fireEvent.click(container.querySelector('[data-testid="drawer-tab-dilution"]')!); });
  assert.ok(container.textContent?.includes('hiking backpack') && container.textContent?.includes('$60.00'), 'Dilution tab must display hijacked query and $60.00 loss');

  act(() => { fireEvent.keyDown(window, { key: 'Escape' }); });
  assert.strictEqual(useSieveStore.getState().isAnalyticalDrawerOpen, false, 'Escape key must close AnalyticalDrawer');
});
