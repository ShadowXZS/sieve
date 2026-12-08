import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { SieveWasmBridge, NegativeMatchMode } from '../../src/sieve.ts';
import { parseSearchTermReport } from '../../src/adapters/parsers/search_term_parser.ts';
import { EconometricEngine, computeCobbDouglasYield } from '../../src/domain/engines/econometric_engine.ts';
import { ConversionShieldEngine } from '../../src/domain/engines/shield_engine.ts';
import { computeFragmentedLongTail } from '../../src/utils/executiveAnalytics.ts';
import type { CollisionMatchMode, CurrencyMicros, QueryString, SafeListTerm } from '../../src/domain/types/index.ts';
import type { PersistedNegativeKeyword } from '../../src/workers/protocol.ts';

const ROOT = process.cwd();
const WASM_PATH = path.resolve(ROOT, 'Public/sieve_core_bg.wasm');
const CSV_100K = path.resolve(ROOT, 'tests/google_ads_search_terms_100k.csv');

async function initBridge(): Promise<SieveWasmBridge> {
  return SieveWasmBridge.init(new Uint8Array(fs.readFileSync(WASM_PATH)));
}

test('Tap-Compare Spend & Conversions -> micro-unit equality across 100k CSV and localized rows', async () => {
  const bridge = await initBridge();
  const csvText = fs.readFileSync(CSV_100K, 'utf8');
  const session = bridge.createSession();
  try {
    session.ingestChunk(new TextEncoder().encode(csvText), true);
    const gapMicros = session.getReportingGapMicros();
    const qRecords = session.exportQueryRecords();

    let wasmRevMicros = 0n;
    let wasmConvs = 0;
    for (const r of qRecords) {
      wasmRevMicros += BigInt(Math.round(r.revenue_micros));
      wasmConvs += r.conversions;
    }

    const tsRecords = parseSearchTermReport(csvText);
    const tsBaseline = new EconometricEngine().computeLiveBaselineMetrics(tsRecords);
    const tsTotalClicks = tsRecords.reduce((acc, r) => acc + r.clicks, 0);

    assert.strictEqual(gapMicros.aggregatedCostMicros, tsBaseline.totalSpendMicros, 'Spend micros must match 1:1');
    assert.strictEqual(wasmRevMicros, tsBaseline.totalRevenueMicros, 'Revenue micros must match 1:1');
    assert.strictEqual(gapMicros.aggregatedClicks, BigInt(tsTotalClicks), 'Aggregated clicks must match 1:1');
    assert.strictEqual(
      Math.round(wasmConvs * 1_000_000),
      Math.round(tsBaseline.totalConversions * 1_000_000),
      'Total conversions in micros must match 1:1'
    );

    const wasmBaselineCpaMicros = BigInt(Math.round(Number(gapMicros.aggregatedCostMicros) / wasmConvs));
    assert.strictEqual(wasmBaselineCpaMicros, tsBaseline.baselineCpaMicros, 'Baseline CPA micros must match 1:1');
  } finally {
    session.destroy();
  }
});

test('Tap-Compare Cobb-Douglas Yield -> exact parity across WASM and TS econometric engines', async () => {
  const bridge = await initBridge();
  const econ = new EconometricEngine();
  const cases = [
    { wasteMicros: 797_439_070_000n, cpaMicros: 50_000_000n, gamma: 0.75 },
    { wasteMicros: 883_905_560_000n, cpaMicros: 50_000_000n, gamma: 0.75 },
    { wasteMicros: 1_446_599_100_000n, cpaMicros: 50_000_000n, gamma: 0.70 },
    { wasteMicros: 500_000_000_000n, cpaMicros: 42_190_000n, gamma: 0.85 },
    { wasteMicros: 0n, cpaMicros: 50_000_000n, gamma: 0.75 },
    { wasteMicros: 100_000_000n, cpaMicros: 0n, gamma: 0.75 },
  ];

  for (const tc of cases) {
    const wasmRaw = bridge.calculateReallocationYield(tc.wasteMicros, tc.cpaMicros, tc.gamma);
    const wasmRounded = Math.round(wasmRaw * 100) / 100;
    const tsDirect = computeCobbDouglasYield(Number(tc.wasteMicros) / 1e6, Number(tc.cpaMicros) / 1e6, tc.gamma);
    const tsEngine = econ.computeConvexReallocationYield(
      tc.wasteMicros as CurrencyMicros,
      5_000_000_000_000n as CurrencyMicros,
      100_000,
      tc.cpaMicros as CurrencyMicros,
      { gammaDamping: tc.gamma }
    );
    assert.strictEqual(wasmRounded, tsDirect, `Rounded Cobb-Douglas yield mismatch for ${tc.wasteMicros}`);
    assert.strictEqual(wasmRounded, tsEngine.incrementalConversions, `Engine yield mismatch for ${tc.wasteMicros}`);
  }
});

test('Tap-Compare Long-Tail Root Aggregation -> exact micro-unit and stopword-masking parity', async () => {
  const bridge = await initBridge();
  const csv = [
    'Search term,Match type,Campaign,Ad group,Clicks,Cost,Conversions',
    'how to get free manual,Broad,C1,A1,1,1.50,0',
    'how to get free pdf for the desk,Broad,C1,A1,2,2.50,0',
    'free pdf viewer with ads,Broad,C1,A1,2,3.15,0',
    'to and for the in,Broad,C1,A1,1,0.85,0',
    'head term high volume,Broad,C1,A1,15,45.00,0',
  ].join('\n');

  const session = bridge.createSession();
  try {
    session.ingestChunk(new TextEncoder().encode(csv), true);
    const wasmLt = session.exportLongTailMicros(50_000_000n);
    const tsInput: PersistedNegativeKeyword[] = parseSearchTermReport(csv).map((r, i) => ({
      sha256Hash: `lt_${i}`,
      keyword: r.rawQuery,
      matchType: 'broad',
      confidenceScore: 0.9,
      marginalWaste: Number(r.spendMicros) / 1e6,
      cost: Number(r.spendMicros) / 1e6,
      clicks: r.clicks,
      conversions: r.conversions,
      hasCollision: false,
      createdAt: i,
    }));
    const tsLt = computeFragmentedLongTail(tsInput, 50, '$');

    assert.strictEqual(wasmLt.total_long_tail_queries, tsLt.total_long_tail_queries);
    assert.strictEqual(wasmLt.total_long_tail_clicks, tsLt.total_long_tail_clicks);
    assert.strictEqual(wasmLt.total_long_tail_cost_micros, Math.round(tsLt.total_long_tail_cost * 1e6));
    assert.strictEqual(wasmLt.total_long_tail_waste_micros, Math.round(tsLt.total_long_tail_waste * 1e6));
    assert.strictEqual(wasmLt.identified_root_tokens_count, tsLt.identified_root_tokens_count);

    for (const sw of ['to', 'how', 'get', 'for', 'the', 'with', 'and', 'in']) {
      assert.strictEqual(wasmLt.root_tokens.some((r) => r.token === sw), false, `WASM must mask "${sw}"`);
      assert.strictEqual(tsLt.root_tokens.some((r) => r.token === sw), false, `TS must mask "${sw}"`);
    }

    assert.deepStrictEqual(
      wasmLt.root_tokens.map((r) => ({ token: r.token, q: r.query_count, c: r.total_clicks, w: r.waste_micros })),
      tsLt.root_tokens.map((r) => ({ token: r.token, q: r.query_count, c: r.total_clicks, w: Math.round(r.waste * 1e6) }))
    );
  } finally {
    session.destroy();
  }
});

test('Tap-Compare Broad/Phrase/Exact Collision Guard -> 1:1 verdict and bracket-lock parity', async () => {
  const bridge = await initBridge();
  const session = bridge.createSession();
  const shield = new ConversionShieldEngine();
  try {
    const safeTerms: Array<{ query: string; conv: number }> = [
      { query: 'mens running shoes buy', conv: 14 },
      { query: 'ergonomic standing desk converter', conv: 8 },
      { query: 'enterprise crm pricing quote', conv: 5 },
    ];
    const tsSafeTerms: SafeListTerm[] = safeTerms.map((s, idx) => ({
      query: s.query as QueryString,
      conversions: s.conv,
      securedRevenueMicros: 0n as CurrencyMicros,
      createdAtMs: idx,
    }));
    shield.registerSafeListTerms(tsSafeTerms);
    for (const s of safeTerms) session.addSafeTermMicros(s.query, BigInt(s.conv * 1_000_000));

    const matrix: Array<{ candidate: string; wasmMode: NegativeMatchMode; tsMode: CollisionMatchMode }> = [
      { candidate: 'shoes running', wasmMode: NegativeMatchMode.Broad, tsMode: 'BROAD_TOKEN_SUBSET' },
      { candidate: 'running shoes', wasmMode: NegativeMatchMode.Phrase, tsMode: 'PHRASE_SUBSTRING' },
      { candidate: 'mens shoes', wasmMode: NegativeMatchMode.Phrase, tsMode: 'PHRASE_SUBSTRING' },
      { candidate: 'mens shoes', wasmMode: NegativeMatchMode.Broad, tsMode: 'BROAD_TOKEN_SUBSET' },
      { candidate: 'mens running shoes buy', wasmMode: NegativeMatchMode.Broad, tsMode: 'BROAD_TOKEN_SUBSET' },
      { candidate: 'standing desk', wasmMode: NegativeMatchMode.Exact, tsMode: 'EXACT' },
      { candidate: 'free pdf repair', wasmMode: NegativeMatchMode.Broad, tsMode: 'BROAD_TOKEN_SUBSET' },
    ];

    for (const row of matrix) {
      const w = session.evaluateNegativeRule(row.candidate, row.wasmMode);
      const t = shield.evaluateMatchModeCollision(row.candidate as QueryString, row.tsMode);
      assert.strictEqual(w.verdict, t.verdict, `Verdict mismatch for "${row.candidate}" (${row.tsMode})`);
      if (w.verdict === 'SAFE_LIST_CONVERSION') {
        assert.strictEqual(w.suppressed, true, `WASM must suppress "${row.candidate}"`);
      } else {
        assert.strictEqual(w.exclusion_type, t.recommendedMatchType.toLowerCase(), `Match type mismatch for "${row.candidate}"`);
      }
      assert.strictEqual(w.converting_queries_blocked, 0);
      assert.strictEqual(t.convertingQueriesBlockedCount, 0);
      assert.deepStrictEqual([...w.colliding_terms].sort(), [...t.conflictingSafeTerms].sort());
    }
  } finally {
    session.destroy();
  }
});
