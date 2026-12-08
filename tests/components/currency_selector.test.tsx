/**
 * CurrencySelector & Multi-Currency Presentation Layer Test Suite
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react';
import { BrandHeader } from '../../src/components/brand/BrandHeader.tsx';
import { CurrencySelector } from '../../src/components/brand/CurrencySelector.tsx';
import { ExecutiveDashboard } from '../../src/components/dashboard/ExecutiveDashboard.tsx';
import { ThresholdControls } from '../../src/components/sliders/ThresholdControls.tsx';
import { KeywordVirtualGrid } from '../../src/components/grid/KeywordVirtualGrid.tsx';
import { FileDropzone } from '../../src/components/dropzone/FileDropzone.tsx';
import { useSieveStore, SUPPORTED_CURRENCIES, type SupportedCurrency } from '../../src/state/useSieveStore.ts';
import type { PersistedNegativeKeyword } from '../../src/workers/protocol.ts';

if (typeof window !== 'undefined') {
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, value: 600 });
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, value: 1000 });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, value: 600 });
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, value: 1000 });
}

test('BrandHeader CurrencySelector toggle buttons -> render all 5 symbols and commit manual selection', () => {
  cleanup();
  useSieveStore.getState().reset();
  const { container } = render(<BrandHeader />);

  for (const sym of SUPPORTED_CURRENCIES) {
    const btn = container.querySelector(`[data-testid="currency-toggle-${sym}"]`);
    assert.equal(btn?.textContent?.trim(), sym, `Header must render currency toggle for ${sym}`);
  }
  for (const sym of ['€', '¥'] as const) {
    act(() => { fireEvent.click(container.querySelector(`[data-testid="currency-toggle-${sym}"]`)!); });
    assert.deepEqual(
      { cur: useSieveStore.getState().currency, manual: useSieveStore.getState().isCurrencyManual },
      { cur: sym, manual: true },
      `Clicking ${sym} must set manual currency to ${sym}`
    );
  }
});

test('CurrencySelector quick cycle button -> cycles sequentially through $, ₹, €, ¥, £ and back to $', () => {
  cleanup();
  useSieveStore.getState().reset();
  const { container } = render(<BrandHeader />);
  const cycleBtn = container.querySelector('[data-testid="currency-toggle"]') as HTMLButtonElement;
  for (const expected of ['₹', '€', '¥', '£', '$'] as const) {
    act(() => { fireEvent.click(cycleBtn); });
    assert.equal(useSieveStore.getState().currency, expected, `Cycle button must advance to ${expected}`);
  }
});

test('CurrencySelector ARIA button -> selects target currency directly', () => {
  cleanup();
  useSieveStore.getState().reset();
  render(<CurrencySelector />);
  fireEvent.click(screen.getByRole('button', { name: /Select € currency/i }));
  assert.deepEqual(
    { cur: useSieveStore.getState().currency, manual: useSieveStore.getState().isCurrencyManual },
    { cur: '€', manual: true },
    'Accessible currency button must switch currency to €'
  );
});

for (const tc of [
  { currency: '$' as SupportedCurrency, expected: '$12,450.40', label: 'USD 2-decimal' },
  { currency: '¥' as SupportedCurrency, expected: '¥12,450', label: 'JPY zero-decimal rounding' },
  { currency: '₹' as SupportedCurrency, expected: '₹12,450.40', label: 'INR symbol formatting' },
]) {
  test(`ExecutiveDashboard under ${tc.label} (${tc.currency}) -> updates waste formatting deterministically`, () => {
    cleanup();
    useSieveStore.getState().reset();
    const mockKeywords: PersistedNegativeKeyword[] = [{
      sha256Hash: 'hash_1', keyword: 'unprofitable shoes', matchType: 'exact',
      formattedRule: '[unprofitable shoes]', platform: 1, confidenceScore: 0.95,
      marginalWaste: 12450.4, cost: 12450.4, conversions: 0, hasCollision: false, createdAt: Date.now(),
    }];
    act(() => {
      useSieveStore.getState().setKeywords(mockKeywords);
      useSieveStore.getState().setCurrency(tc.currency, true);
    });

    const { container } = render(<div><ExecutiveDashboard /><div className="h-96 w-full"><KeywordVirtualGrid /></div></div>);
    const wasteCard = container.querySelector('.text-2xl.font-bold.font-mono.tabular-nums');
    assert.equal(wasteCard?.textContent?.trim(), tc.expected, `${tc.label} must format as ${tc.expected}`);
  });
}

test('FileDropzone currency auto-detection -> detects EUR automatically and preserves manual GBP override', async () => {
  cleanup();
  useSieveStore.getState().reset();
  const mockWorkerPool = {
    executeIngestion: async () => ({
      statusCode: 0, workerId: 0, bytesConsumed: 1024,
      keywords: [{ sha256Hash: 'hash_auto_1', keyword: 'chaussures de course', matchType: 'phrase', formattedRule: '"chaussures de course"', platform: 1, confidenceScore: 0.9, marginalWaste: 85.5, clicks: 30, cost: 85.5, conversions: 0, createdAt: Date.now() }],
    }),
  };

  const { container } = render(<div><FileDropzone workerPool={mockWorkerPool as never} /><ExecutiveDashboard /></div>);
  const input = container.querySelector('input[type="file"]') as HTMLInputElement;

  const euroFile = new File(['Search keyword,Campaign,Ad group,Currency,Clicks,Impressions,Cost,Conversions\n"chaussures",Camp1,Adg1,EUR,30,500,"85,50 €",0\n'], 'euro_report.csv', { type: 'text/csv' });
  await act(async () => { fireEvent.change(input, { target: { files: [euroFile] } }); });
  assert.deepEqual({ cur: useSieveStore.getState().currency, manual: useSieveStore.getState().isCurrencyManual }, { cur: '€', manual: false }, 'CSV € symbol must auto-detect EUR');

  act(() => { useSieveStore.getState().setCurrency('£', true); });
  const inrFile = new File(['Customer Search Term,Spend,Currency\n"shoes",₹500.00,INR\n'], 'inr_report.csv', { type: 'text/csv' });
  await act(async () => { fireEvent.change(input, { target: { files: [inrFile] } }); });
  assert.equal(useSieveStore.getState().currency, '£', 'Manual GBP override must not be overwritten by subsequent INR file');
});

test('Numerical KPI views -> apply tabular-nums and font-mono utility classes', () => {
  cleanup();
  useSieveStore.getState().reset();
  const { container } = render(<div><BrandHeader /><ExecutiveDashboard /><ThresholdControls /></div>);
  assert.ok(container.querySelectorAll('.tabular-nums.font-mono').length >= 5, 'Numerical displays must enforce .tabular-nums.font-mono');
});
