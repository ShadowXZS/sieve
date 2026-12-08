/**
 * Executive Analytics Mathematical Invariants & CPA Drag Audit Unit Tests
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { render, cleanup, act } from '@testing-library/react';
import { calculateOptimalBidCeiling, computeExecutiveAnalytics, computeFragmentedLongTail } from '../../src/utils/executiveAnalytics.ts';
import { calculateMarginalWaste, useSieveStore, type SieveThresholds, type KPISummary } from '../../src/state/useSieveStore.ts';
import { EconometricEngine } from '../../src/domain/engines/econometric_engine.ts';
import { parseSearchTermReport } from '../../src/adapters/parsers/search_term_parser.ts';
import { useFileIngestion } from '../../src/hooks/useFileIngestion.ts';
import { SieveWorkerCore } from '../../src/workers/sieve.worker.ts';
import { LongTailBleedCard } from '../../src/components/analytics/LongTailBleedCard.tsx';
import { ExecutiveDashboard } from '../../src/components/dashboard/ExecutiveDashboard.tsx';
import { config } from '../../src/config/env.ts';
import { parseCsvTextToRecords } from '../../src/utils/csvParser.ts';
import type { PersistedNegativeKeyword } from '../../src/workers/protocol.ts';
import type { SupportedCurrency } from '../../src/utils/currency.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgWasmPath = path.resolve(__dirname, '../../crates/sieve_core/pkg/sieve_core_bg.wasm');
const targetWasmPath = path.resolve(__dirname, '../../target/wasm32-unknown-unknown/release/sieve_core.wasm');

async function loadWasm() {
  let wasmBuffer: Buffer;
  try { wasmBuffer = await fs.readFile(pkgWasmPath); } catch { wasmBuffer = await fs.readFile(targetWasmPath); }
  const wasmModule = await WebAssembly.compile(new Uint8Array(wasmBuffer));
  const exports: Record<string, unknown> = {};
  const instance = await WebAssembly.instantiate(wasmModule, {
    './sieve_core_bg.js': { __wbindgen_init_externref_table: () => {} },
    wbg: {},
    env: {},
  });
  Object.assign(exports, instance.exports);
  if (typeof exports.__wbindgen_start === 'function') (exports.__wbindgen_start as () => void)();
  return { exports };
}

const DEFAULT_THRESHOLDS: SieveThresholds = { confidenceScore: 0.8, maxMarginalWaste: 100000, minClicks: 5, targetCPA: 50 };

for (const tc of [
  { targetCPA: 50, cvr: 0.04, cpcs: [2.1, 2.3], currency: '$' as SupportedCurrency, expected: 2.5 },
  { targetCPA: 5000, cvr: 0.04, cpcs: [210, 230], currency: '¥' as SupportedCurrency, expected: 250 },
  { targetCPA: 40, cvr: 0.05, cpcs: [], currency: '€' as SupportedCurrency, expected: 2.3 },
  { targetCPA: 2000, cvr: 0.03, cpcs: [], currency: '₹' as SupportedCurrency, expected: 69.0 },
  { targetCPA: 30, cvr: 0.04, cpcs: [], currency: '£' as SupportedCurrency, expected: 1.38 },
  { targetCPA: 0, cvr: 0.05, cpcs: [], currency: '$' as SupportedCurrency, expected: 0 },
  { targetCPA: -50, cvr: 0.05, cpcs: [], currency: '$' as SupportedCurrency, expected: 0 },
  { targetCPA: NaN, cvr: 0.05, cpcs: [], currency: '$' as SupportedCurrency, expected: 0 },
  { targetCPA: Infinity, cvr: 0.05, cpcs: [], currency: '$' as SupportedCurrency, expected: 0 },
]) {
  test(`calculateOptimalBidCeiling(${tc.targetCPA}, ${tc.cvr}, ${tc.currency}) -> returns ${tc.expected}`, () => {
    const actual = calculateOptimalBidCeiling(tc.targetCPA, tc.cvr, tc.cpcs, tc.currency);
    assert.strictEqual(actual, tc.expected, `Optimal bid ceiling mismatch for ${tc.currency}`);
  });
}

test('calculateOptimalBidCeiling with NaN CVR -> falls back to safe positive default', () => {
  assert.ok(calculateOptimalBidCeiling(50, NaN, [], '$') > 0, 'NaN CVR must fall back to positive default CVR');
});

test('computeExecutiveAnalytics Tier 1 Waste Bleed -> computes $800.00 formatted waste and positive CPA drag', () => {
  const kws: PersistedNegativeKeyword[] = [
    { sha256Hash: 'kw1', keyword: 'free shoes online', matchType: 'broad', confidenceScore: 0.95, marginalWaste: 500, cost: 500, clicks: 100, conversions: 0, hasCollision: false, createdAt: 1 },
    { sha256Hash: 'kw2', keyword: 'cheap shoes discount', matchType: 'phrase', confidenceScore: 0.9, marginalWaste: 300, cost: 400, clicks: 80, conversions: 2, hasCollision: false, createdAt: 2 },
  ];
  const analytics = computeExecutiveAnalytics(kws, DEFAULT_THRESHOLDS, { totalKeywords: 2, totalWaste: 800, collisionCount: 0, avgConfidence: 0.925, exactLockedCount: 0 }, '$');
  assert.deepEqual(
    { amt: analytics.wasteBleed.amount, fmt: analytics.wasteBleed.formatted, cnt: analytics.wasteBleed.candidateCount },
    { amt: 800, fmt: '$800.00', cnt: 2 },
    'Tier 1 waste bleed must match $800.00 across 2 candidates'
  );
  assert.ok(analytics.wasteBleed.cpaDrag >= 0 && analytics.wasteBleed.dragRatioPercent > 0, 'CPA drag and ratio must be non-negative/positive');
});

test('computeExecutiveAnalytics Tier 2 Safe-List Protection -> computes protected conversions and JPY rounding', () => {
  const kws: PersistedNegativeKeyword[] = [
    { sha256Hash: 's1', keyword: 'running shoes brand', matchType: 'exact', confidenceScore: 0.95, marginalWaste: 50, cost: 300, clicks: 50, conversions: 5, hasCollision: true, createdAt: 1 },
    { sha256Hash: 's2', keyword: 'marathon shoes sale', matchType: 'exact', confidenceScore: 0.9, marginalWaste: 0, cost: 200, clicks: 40, conversions: 3, hasCollision: true, createdAt: 2 },
  ];
  const kpi: KPISummary = { totalKeywords: 2, totalWaste: 50, collisionCount: 2, avgConfidence: 0.925, exactLockedCount: 2 };
  const usd = computeExecutiveAnalytics(kws, DEFAULT_THRESHOLDS, kpi, '$');
  assert.deepEqual(
    { conv: usd.safeListProtection.protectedConversions, rev: usd.safeListProtection.securedRevenue, fmt: usd.safeListProtection.formattedSecuredRevenue },
    { conv: 8, rev: 1200, fmt: '$1,200.00' },
    'USD safe-list protection must sum 8 conversions and $1,200.00'
  );
  const jpy = computeExecutiveAnalytics(kws, { ...DEFAULT_THRESHOLDS, targetCPA: 5000 }, kpi, '¥');
  assert.strictEqual(jpy.safeListProtection.formattedSecuredRevenue, '¥120,000', 'JPY secured revenue must format without decimals');
});

test('computeExecutiveAnalytics Tier 3 & Tier 4 -> computes high-risk clicks and Cobb-Douglas 1533.12 yield', () => {
  const kws: PersistedNegativeKeyword[] = [
    { sha256Hash: 'c1', keyword: 'enterprise software', matchType: 'exact', confidenceScore: 0.95, marginalWaste: 0, cost: 2000, clicks: 100, conversions: 40, hasCollision: true, createdAt: 1 },
    { sha256Hash: 'w1', keyword: 'free software', matchType: 'broad', confidenceScore: 0.95, marginalWaste: 883905.56, cost: 883905.56, clicks: 50000, conversions: 0, hasCollision: false, createdAt: 2 },
    { sha256Hash: 'r1', keyword: 'custom luxury shoes', matchType: 'broad', confidenceScore: 0.75, marginalWaste: 250, cost: 250, clicks: 8, conversions: 0, hasCollision: false, createdAt: 3 },
  ];
  const analytics = computeExecutiveAnalytics(kws, DEFAULT_THRESHOLDS, { totalKeywords: 3, totalWaste: 883905.56, collisionCount: 1, avgConfidence: 0.88, exactLockedCount: 1 }, '$');
  assert.strictEqual(analytics.exploratoryRisk.highRiskClicks, 8, 'Tier 3 must count 8 low-sample exploratory clicks');
  assert.strictEqual(analytics.reallocationYield.incrementalConversions, 1533.12, 'Tier 4 must compute Cobb-Douglas 1533.12 yield');

  const jpy = computeExecutiveAnalytics([], { ...DEFAULT_THRESHOLDS, targetCPA: 5000 }, { totalKeywords: 0, totalWaste: 10000, collisionCount: 0, avgConfidence: 0, exactLockedCount: 0 }, '¥');
  assert.strictEqual(jpy.reallocationYield.formattedAnnualizedRecovery, '¥120,000', 'JPY annualized recovery must round cleanly');
});

test('computeExecutiveAnalytics spendWaterfall -> partitions total spend across secured, exploratory, and waste tiers summing to 100%', () => {
  const kws: PersistedNegativeKeyword[] = [
    { sha256Hash: 'w', keyword: 'waste term', matchType: 'broad', confidenceScore: 0.95, marginalWaste: 400, cost: 400, clicks: 100, conversions: 0, hasCollision: false, createdAt: 1 },
    { sha256Hash: 'e', keyword: 'exploratory term', matchType: 'phrase', confidenceScore: 0.7, marginalWaste: 150, cost: 150, clicks: 6, conversions: 0, hasCollision: false, createdAt: 2 },
    { sha256Hash: 's', keyword: 'converting safe term', matchType: 'exact', confidenceScore: 0.9, marginalWaste: 0, cost: 450, clicks: 90, conversions: 9, hasCollision: true, createdAt: 3 },
  ];
  const wf = computeExecutiveAnalytics(kws, DEFAULT_THRESHOLDS, { totalKeywords: 3, totalWaste: 400, collisionCount: 1, avgConfidence: 0.85, exactLockedCount: 1 }, '$').spendWaterfall;
  assert.deepEqual({ tot: wf.totalSpend, wst: wf.wasteSpend, exp: wf.exploratorySpend, sec: wf.securedSpend }, { tot: 1000, wst: 400, exp: 150, sec: 450 }, 'Waterfall dollars must partition $1,000 total spend');
  assert.ok(Math.abs(wf.securedPct + wf.exploratoryPct + wf.wastePct - 100) < 0.2, 'Waterfall percentages must sum to ~100%');
});

for (const tc of [
  { label: '0 conversions ($52.30 spend)', spend: 52.3, conv: 0, cpa: 50, expected: 52.3 },
  { label: '2 conversions above target CPA ($150 spend)', spend: 150, conv: 2, cpa: 50, expected: 50 },
  { label: '3 conversions below target CPA ($90 spend)', spend: 90, conv: 3, cpa: 50, expected: 0 },
  { label: 'zero spend and zero conversions', spend: 0, conv: 0, cpa: 50, expected: 0 },
  { label: 'zero target CPA', spend: 100, conv: 2, cpa: 0, expected: 100 },
]) {
  test(`calculateMarginalWaste with ${tc.label} -> returns finite ${tc.expected}`, () => {
    const waste = calculateMarginalWaste(tc.spend, tc.conv, tc.cpa);
    assert.ok(Number.isFinite(waste) && waste === tc.expected, `Expected finite marginalWaste=${tc.expected}, got ${waste}`);
  });
}

test('WASM stats_calculate_cpa_drag with 0 inputs -> returns finite 0.0 without panic', async () => {
  const { exports } = await loadWasm();
  const allocate = exports.allocate_buffer as (n: number) => number;
  const deallocate = exports.deallocate_buffer as (p: number, n: number) => void;
  const calc = exports.stats_calculate_cpa_drag as (c: number, s: number, v: number, p: number) => number;
  const memory = exports.memory as WebAssembly.Memory;
  const ptr = allocate(4);
  try {
    new Float32Array(memory.buffer, ptr, 1)[0] = 0.0;
    const drag = calc(0, 0, 0, ptr);
    assert.strictEqual(drag, 0.0, 'CPA drag with 0 inputs must equal 0.0');
  } finally {
    deallocate(ptr, 4);
  }
});

test('computeFragmentedLongTail with glue stopwords -> masks "to", "how", "get" while retaining macro totals', () => {
  const kw = (keyword: string, clicks: number, cost: number): PersistedNegativeKeyword => ({
    sha256Hash: keyword, keyword, matchType: 'broad', confidenceScore: 0.9,
    marginalWaste: cost, cost, clicks, conversions: 0, hasCollision: false, createdAt: 1,
  });
  const res = computeFragmentedLongTail([kw('how to get free manual', 1, 1.5), kw('how to get free pdf for the desk', 2, 2.5), kw('to the', 1, 1.0)], 50, '$');
  assert.deepEqual({ q: res.total_long_tail_queries, c: res.total_long_tail_clicks, w: res.total_long_tail_waste }, { q: 3, c: 4, w: 5.0 }, 'Macro long-tail totals must include all 3 sub-click rows');
  for (const sw of ['to', 'how', 'get', 'for', 'the']) {
    assert.strictEqual(res.root_tokens.some((r) => r.token === sw), false, `Stopword "${sw}" must be masked`);
  }
  assert.strictEqual(res.root_tokens.find((r) => r.token === 'free')?.waste, 4.0, 'Non-stopword "free" must retain $4.00 waste');
});

test('useSieveStore on 100k CSV -> preserves raw-first hydration, aggregates 47 rows to $4,369.01, and filters on threshold change', () => {
  const csvText = fsSync.readFileSync(path.resolve(process.cwd(), 'tests/google_ads_search_terms_100k.csv'), 'utf8');
  const parsed = parseCsvTextToRecords(csvText, 50);
  useSieveStore.getState().reset();
  useSieveStore.getState().handleParseSuccess({ records: parsed.records, currency: parsed.currency });

  const state = useSieveStore.getState();
  assert.strictEqual(state.filteredKeywords.length, state.records.length, 'Raw-first hydration must set filteredKeywords = raw');
  const rscr = state.getTopExclusions(500).find((k) => k.keyword.toLowerCase() === 'running shoes consumer reports');
  assert.deepEqual({ occ: rscr?.occurrenceCount, clicks: rscr?.clicks, waste: rscr?.marginalWaste }, { occ: 47, clicks: 1309, waste: 4369.01 }, 'Normalized query aggregation must sum all 47 occurrences');

  useSieveStore.getState().updateThresholds({ confidenceScore: 0.95, maxMarginalWaste: 200 });
  assert.ok(useSieveStore.getState().filteredKeywords.length < state.records.length, 'Threshold update must narrow filteredKeywords');
});

test('useSieveStore getReallocationYield & EconometricEngine on 100k CSV -> enforce Cobb-Douglas 1533.12 and live $42.19 CPA / 3.23x ROAS', () => {
  useSieveStore.getState().reset();
  useSieveStore.getState().updateThresholds({ maxMarginalWaste: 2_000_000, targetCPA: 50, confidenceScore: 0.5 });
  useSieveStore.getState().handleParseSuccess({
    records: [{ sha256Hash: 'w1', keyword: 'waste query', matchType: 'broad', confidenceScore: 0.95, marginalWaste: 883905.56, cost: 883905.56, clicks: 20000, conversions: 0, hasCollision: false, createdAt: 1 }],
  });
  const yieldModel = useSieveStore.getState().getReallocationYield();
  assert.deepEqual({ inc: yieldModel.incrementalConversions, base: yieldModel.baselineConversions, formula: yieldModel.reallocationFormula }, { inc: 1533.12, base: 0, formula: 'COBB_DOUGLAS_POWER' }, 'Store reallocation yield must use Cobb-Douglas without 100_000 fallback');

  const records = parseSearchTermReport(fsSync.readFileSync(path.resolve(process.cwd(), 'tests/google_ads_search_terms_100k.csv'), 'utf8'));
  const baseline = new EconometricEngine().computeLiveBaselineMetrics(records);
  assert.strictEqual(baseline.source, 'LIVE_INGESTED_DATA', 'Baseline source must be LIVE_INGESTED_DATA');
  assert.strictEqual((Number(baseline.baselineCpaMicros) / 1_000_000).toFixed(2), '42.19', '100k CSV baseline CPA must equal $42.19');
  assert.strictEqual(baseline.baselineRoas.toFixed(2), '3.23', '100k CSV baseline ROAS must equal 3.23x');
});

test('useFileIngestion on file > config.maxIngestMb -> transitions lifecycle to FAILURE before slicing or worker dispatch', async () => {
  cleanup();
  useSieveStore.getState().reset();
  let sliceCalled = false;
  let workerCalled = false;
  let hookRef: ReturnType<typeof useFileIngestion> | null = null;
  const Harness: React.FC = () => {
    hookRef = useFileIngestion({ workerPool: { executeChunk: async () => { workerCalled = true; return { keywords: [] }; } } });
    return null;
  };
  render(React.createElement(Harness));

  const oversized = new File(['a,b,c\n1,2,3\n'], 'huge.csv', { type: 'text/csv' });
  Object.defineProperty(oversized, 'size', { value: (config.maxIngestMb + 1) * 1024 * 1024 });
  oversized.slice = () => { sliceCalled = true; throw new Error('slice must not be called'); };

  await act(async () => {
    await hookRef!.handleDrop({ preventDefault: () => {}, stopPropagation: () => {}, dataTransfer: { files: [oversized] } } as unknown as React.DragEvent<HTMLDivElement>);
  });

  const storeState = useSieveStore.getState();
  assert.deepEqual({ slice: sliceCalled, worker: workerCalled, status: storeState.lifecycle.status, ingesting: storeState.isIngesting }, { slice: false, worker: false, status: 'FAILURE', ingesting: false }, 'Oversized file must abort before slicing or worker dispatch');
  assert.ok(storeState.errorMessage?.includes(String(config.maxIngestMb)), 'Error banner must cite maxIngestMb limit');
});

test('Round 2 Defects 1, 2, 3, 5 -> 100k ingestion retains 47,967 queries, $17.24M conv value (3.23x ROAS), $72,225.62 long-tail roots, and 6 locks under minClicks=9', async () => {
  cleanup();
  useSieveStore.getState().reset();
  const csvBuffer = fsSync.readFileSync(path.resolve(process.cwd(), 'tests/google_ads_search_terms_100k.csv'));
  const worker = new SieveWorkerCore(0);
  const { response } = await worker.handleCommand({
    type: 'INGEST_CSV_CHUNK',
    requestId: 'r2_100k',
    sessionId: 'r2_session',
    chunkBuffer: csvBuffer.buffer.slice(csvBuffer.byteOffset, csvBuffer.byteOffset + csvBuffer.byteLength),
    isFinal: true,
    chunkIndex: 0,
    targetCPA: 50,
  });
  assert.strictEqual(response.type, 'INGEST_CHUNK_COMPLETE');
  if (response.type !== 'INGEST_CHUNK_COMPLETE') return;
  assert.strictEqual(response.rawRowsEvaluated, 100000, 'Worker must evaluate all 100,000 rows');
  assert.strictEqual(response.uniqueQueriesAggregated, 47967, 'Worker must aggregate all 47,967 unique normalized queries');

  const preSliderLongTail = computeFragmentedLongTail(response.keywords ?? [], 50, '$');
  useSieveStore.getState().setLongTailResult(preSliderLongTail);

  useSieveStore.getState().handleParseSuccess({
    records: response.keywords ?? [],
    summary: response.telemetry?.baselineMetrics ? { accountBaseline: response.telemetry.baselineMetrics, baselineMetrics: response.telemetry.baselineMetrics } : undefined,
    sessionId: 'r2_session',
  });
  useSieveStore.getState().updateThresholds({ minClicks: 9, confidenceScore: 0.8, targetCPA: 50 });

  const st = useSieveStore.getState();
  assert.strictEqual(st.keywords.length, 47967, 'Store keywords must retain all 47,967 queries under minClicks=9');
  assert.strictEqual(st.records.length, 47967, 'Store records must retain all 47,967 queries under minClicks=9');
  assert.strictEqual(st.kpi.totalSpendMicros, 5_335_509_900_000n, 'Total spend must equal $5,335,509.90');
  assert.strictEqual(st.kpi.baselineMetrics?.totalConversions, 126461.7, 'Baseline conversions must equal 126,461.70');
  assert.strictEqual(st.kpi.baselineMetrics?.totalRevenueMicros, 17_238_801_230_000n, 'Total conv value must equal 17,238,801,230,000 micros');
  assert.strictEqual(st.kpi.baselineMetrics?.baselineRoas.toFixed(2), '3.23', 'Baseline ROAS must equal 3.23x');

  const wf = st.getSpendWaterfall();
  assert.strictEqual(wf.securedSpendMicros + wf.exploratorySpendMicros + wf.wasteSpendMicros, 5_335_509_900_000n, 'Waterfall must conserve $5,335,509.90 exactly under minClicks=9');

  const ltAnalytics = computeFragmentedLongTail(st.keywords, 50, '$') as ReturnType<typeof computeFragmentedLongTail> & { topRoots?: Array<{ token: string; waste: number }> };
  assert.deepEqual(
    { q: ltAnalytics.total_long_tail_queries, c: ltAnalytics.total_long_tail_clicks, w: ltAnalytics.total_long_tail_waste, roots: ltAnalytics.identified_root_tokens_count },
    { q: 44767, c: 53786, w: 72225.62, roots: 5079 },
    'TS computeFragmentedLongTail must match 44,767 queries, 53,786 clicks, $72,225.62 waste, and 5,079 roots'
  );
  assert.deepEqual(
    ltAnalytics.topRoots?.slice(0, 4).map((r) => [r.token, r.waste]),
    [['free', 25110.26], ['reddit', 14362.99], ['how', 14000.9], ['get', 13255.02]],
    'topRoots must emit free/reddit/how/get long-tail bleed roots'
  );

  const { container } = render(React.createElement('div', null, React.createElement(ExecutiveDashboard), React.createElement(LongTailBleedCard)));
  const pillsText = container.querySelector('[data-testid="long-tail-roots-pills"]')?.textContent ?? '';
  for (const token of ['free', '$25,110.26', 'reddit', '$14,362.99', 'how', '$14,000.90', 'get', '$13,255.02']) {
    assert.ok(pillsText.includes(token), `TOP BLEED ROOTS pills must include "${token}", got: ${pillsText}`);
  }
  assert.ok(!pillsText.includes('desk') && !pillsText.includes('shoes'), 'TOP BLEED ROOTS must never emit head converting terms desk/shoes');
  const safeCardText = container.querySelector('[data-testid="executive-card-safe"]')?.textContent ?? '';
  assert.ok(safeCardText.includes('6 locked'), `SAFE-LIST PROTECTED card must display 6 locked matching PDFs, got: ${safeCardText}`);
  worker.cleanup();
  cleanup();
});
