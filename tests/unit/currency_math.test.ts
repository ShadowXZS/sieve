/**
 * Currency Formatting & Mathematical Invariants Unit Tests
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import {
  formatCurrency, detectCurrencyFromData, normalizeCurrencySymbol,
  SUPPORTED_CURRENCIES, DEFAULT_CURRENCY, type SupportedCurrency, toCurrencyMicros,
} from '../../src/utils/currency.ts';
import { calculateMarginalWaste, useSieveStore } from '../../src/state/useSieveStore.ts';
import { CurrencySelector } from '../../src/components/brand/CurrencySelector.tsx';

const CURRENCY_FORMAT_CASES: ReadonlyArray<{ amount: number; currency: SupportedCurrency; expected: string; description: string }> = [
  { amount: 1450.5, currency: '$', expected: '$1,450.50', description: 'USD 2-decimal' },
  { amount: 1450.5, currency: '₹', expected: '₹1,450.50', description: 'INR 2-decimal' },
  { amount: 1450.5, currency: '€', expected: '€1,450.50', description: 'EUR 2-decimal' },
  { amount: 1450.5, currency: '£', expected: '£1,450.50', description: 'GBP 2-decimal' },
  { amount: 1450.5, currency: '¥', expected: '¥1,451', description: 'JPY zero-decimal rounding' },
  { amount: NaN, currency: '$', expected: '$0.00', description: 'NaN USD guard' },
  { amount: Infinity, currency: '¥', expected: '¥0', description: 'Infinity JPY guard' },
  { amount: -Infinity, currency: '€', expected: '€0.00', description: '-Infinity EUR guard' },
];

for (const tc of CURRENCY_FORMAT_CASES) {
  test(`formatCurrency(${tc.amount}, ${tc.currency}) [${tc.description}] -> returns "${tc.expected}"`, () => {
    assert.strictEqual(formatCurrency(tc.amount, tc.currency), tc.expected, `formatCurrency failed for ${tc.description}`);
  });
}

test('normalizeCurrencySymbol across ISO codes and unsupported inputs -> maps 5 supported symbols and falls back to $', () => {
  assert.deepEqual([...SUPPORTED_CURRENCIES], ['$', '₹', '€', '¥', '£'], 'Supported currencies list must match 5-currency contract');
  assert.equal(DEFAULT_CURRENCY, '$', 'Default currency must be USD');
  const pairs: ReadonlyArray<[string | undefined, SupportedCurrency]> = [
    ['$', '$'], ['USD', '$'], ['₹', '₹'], ['INR', '₹'], ['€', '€'], ['EUR', '€'],
    ['¥', '¥'], ['JPY', '¥'], ['£', '£'], ['GBP', '£'], ['CAD', '$'], ['AUD', '$'], ['BTC', '$'], [undefined, '$'],
  ];
  for (const [input, expected] of pairs) {
    assert.equal(normalizeCurrencySymbol(input), expected, `normalizeCurrencySymbol(${String(input)}) must return ${expected}`);
  }
});

const MARGINAL_WASTE_CASES: ReadonlyArray<{ scenario: string; spend: number; conv: number; cpa: number; currency?: SupportedCurrency; expected: number }> = [
  { scenario: 'zero-conversion query', spend: 100, conv: 0, cpa: 50, expected: 100 },
  { scenario: 'converting query above target CPA', spend: 200, conv: 2, cpa: 50, expected: 100 },
  { scenario: 'converting query below target CPA', spend: 80, conv: 2, cpa: 50, expected: 0 },
  { scenario: 'negative inputs clamped to 0', spend: -100, conv: -2, cpa: -50, expected: 0 },
  { scenario: 'NaN inputs guarded to 0', spend: NaN, conv: NaN, cpa: NaN, expected: 0 },
  { scenario: 'Infinity spend guarded to 0', spend: Infinity, conv: 0, cpa: 50, expected: 0 },
  { scenario: 'JPY zero-decimal rounding', spend: 12450.6, conv: 0, cpa: 50, currency: '¥', expected: 12451 },
];

for (const tc of MARGINAL_WASTE_CASES) {
  test(`calculateMarginalWaste for ${tc.scenario} -> returns ${tc.expected}`, () => {
    const actual = calculateMarginalWaste(tc.spend, tc.conv, tc.cpa, 0, tc.currency);
    assert.strictEqual(actual, tc.expected, `Failed marginal waste contract for ${tc.scenario}`);
  });
}

const TO_MICROS_CASES: ReadonlyArray<[unknown, bigint]> = [
  [175.5285, 175_528_500n], ['175.5285', 175_528_500n], ['$175.5285', 175_528_500n],
  ['0.015', 15_000n], [0.015, 15_000n], [175528.49999999997, 175_528_500_000n],
  [0.17552849999999998, 175_528n], ['-$175.5285', -175_528_500n], ['($175.5285)', -175_528_500n],
  [-175.5285, -175_528_500n], [0, 0n], ['0', 0n], ['$0.00', 0n], [NaN, 0n], [Infinity, 0n],
  [-Infinity, 0n], [null, 0n], [undefined, 0n], ['--', 0n], ['', 0n], ['abc', 0n], [100_000_000n, 100_000_000n],
];

test('toCurrencyMicros across fractional floats, strings, negatives, and non-finite inputs -> quantizes to exact bigint micros', () => {
  for (const [input, expected] of TO_MICROS_CASES) {
    assert.strictEqual(toCurrencyMicros(input as never), expected, `toCurrencyMicros(${String(input)}) must equal ${expected}n`);
  }
});

const HEADER_DETECTION_CASES: ReadonlyArray<{ header: string; expected: SupportedCurrency; label: string }> = [
  { header: 'Search keyword,Campaign,Ad group,Currency,Clicks,Impressions,Cost,Conversions\n"scarpe",Camp1,Adg1,EUR,10,100,"12,50 €",1.0\n', expected: '€', label: 'EUR multi-column' },
  { header: 'Search Term,Clicks,Cost ($),Conversions\n"shoes",15,$35.50,1\n', expected: '$', label: 'USD ($)' },
  { header: 'Customer Search Term,Spend,Currency\n"saree",₹1,234.50,INR\n', expected: '₹', label: 'INR (₹)' },
  { header: 'Campaign,Search term,Cost,Currency\nCamp1,"jacket",£120.00,GBP\n', expected: '£', label: 'GBP (£)' },
  { header: 'Search terms report\nCurrency: JPY\n\nSearch term,Cost\n"靴",¥12450\n', expected: '¥', label: 'JPY (¥)' },
];

for (const tc of HEADER_DETECTION_CASES) {
  test(`detectCurrencyFromData for ${tc.label} -> resolves "${tc.expected}"`, () => {
    assert.strictEqual(detectCurrencyFromData(tc.header), tc.expected, `Failed currency detection for ${tc.label}`);
  });
}

test('detectCurrencyFromData on Uint8Array and ArrayBuffer -> resolves JPY from binary payloads', () => {
  const bytes = new TextEncoder().encode('Customer Search Term,Cost,Currency\n"watch",¥12,450,JPY\n');
  assert.strictEqual(detectCurrencyFromData(bytes), '¥', 'Uint8Array payload must detect ¥');
  assert.strictEqual(detectCurrencyFromData(bytes.buffer), '¥', 'ArrayBuffer payload must detect ¥');
});

test('formatCurrency across 100,000 iterations -> completes within 250ms budget', () => {
  const t0 = performance.now();
  let checkSum = 0;
  for (let i = 0; i < 100000; i++) checkSum += formatCurrency(i * 1.5, SUPPORTED_CURRENCIES[i % 5]).length;
  const durationMs = performance.now() - t0;
  assert.ok(checkSum > 0 && durationMs < 250, `100,000 calls took ${durationMs.toFixed(2)}ms; expected < 250ms`);
});

test('CurrencySelector click interaction -> updates store currency and sets isCurrencyManual=true', () => {
  cleanup();
  useSieveStore.getState().reset();
  render(React.createElement(CurrencySelector, null));
  fireEvent.click(screen.getByRole('button', { name: /Select € currency/i }));
  const state = useSieveStore.getState();
  assert.deepEqual({ cur: state.currency, manual: state.isCurrencyManual }, { cur: '€', manual: true }, 'Selecting € must set manual currency flag');
});
