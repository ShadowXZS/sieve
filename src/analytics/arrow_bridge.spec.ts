/**
 * Sieve Apache Arrow IPC Bridge Specification
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as arrow from 'apache-arrow';
import type {
  SearchTermRecord, CurrencyMicros, ClickCount, ImpressionCount,
  QueryString, AggregatedTokenMetric, TokenString,
} from '../domain/types/index.ts';
import {
  recordsToArrowIpc, recordsToArrowTable, tokensToArrowIpc,
  serializeToArrowIPC, convertWasmMemoryToArrowTable,
} from './arrow_bridge.ts';
import { initDuckDB, registerArrowTable, executeDuckDBSQL } from './duckdb.ts';

const createMockRecord = (overrides: Partial<SearchTermRecord> = {}): SearchTermRecord => ({
  rawQuery: 'running shoes' as QueryString, normalizedQuery: 'running shoes' as QueryString,
  campaignName: 'Search_US', adGroupName: 'Shoes_AG', matchType: 'EXACT',
  impressions: 1250 as ImpressionCount, clicks: 120 as ClickCount,
  spendMicros: 240_500_000n as CurrencyMicros, conversions: 8.5,
  revenueMicros: 850_000_000n as CurrencyMicros, averageCpcMicros: 2_004_166n as CurrencyMicros,
  hasCollision: false, ...overrides,
});

function buildWasmColumnarBuffer(rows: Array<{
  query: string; campaign: string; adgroup: string;
  clicks: bigint; costMicros: bigint; conversions: number; hasCollision: boolean;
}>): ArrayBuffer {
  const n = rows.length, enc = new TextEncoder();
  const qParts = rows.map((r) => enc.encode(r.query)), cParts = rows.map((r) => enc.encode(r.campaign)), aParts = rows.map((r) => enc.encode(r.adgroup));
  const sumLen = (parts: Uint8Array[]) => parts.reduce((acc, p) => acc + p.length, 0);
  const align8 = (p: number) => (p + 7) & ~7;
  const offLen = (n + 1) * 4, qOffPos = align8(80), qDataPos = align8(qOffPos + offLen), qDataLen = sumLen(qParts);
  const cOffPos = align8(qDataPos + qDataLen), cDataPos = align8(cOffPos + offLen), cDataLen = sumLen(cParts);
  const aOffPos = align8(cDataPos + cDataLen), aDataPos = align8(aOffPos + offLen), aDataLen = sumLen(aParts);
  const clicksPos = align8(aDataPos + aDataLen), costPos = align8(clicksPos + n * 8), convPos = align8(costPos + n * 8), collPos = align8(convPos + n * 8);
  const totalSize = align8(collPos + n), buffer = new ArrayBuffer(totalSize);
  new Uint32Array(buffer, 0, 20).set([
    0x53494556, 1, n, qOffPos, offLen, qDataPos, qDataLen, cOffPos, offLen, cDataPos, cDataLen,
    aOffPos, offLen, aDataPos, aDataLen, clicksPos, costPos, convPos, collPos, totalSize,
  ]);
  const writeStrCol = (parts: Uint8Array[], offPos: number, dataPos: number) => {
    const offView = new Int32Array(buffer, offPos, n + 1), dataView = new Uint8Array(buffer, dataPos, sumLen(parts));
    let cursor = 0;
    for (let i = 0; i < n; i++) { offView[i] = cursor; dataView.set(parts[i], cursor); cursor += parts[i].length; }
    offView[n] = cursor;
  };
  writeStrCol(qParts, qOffPos, qDataPos); writeStrCol(cParts, cOffPos, cDataPos); writeStrCol(aParts, aOffPos, aDataPos);
  const clk = new BigUint64Array(buffer, clicksPos, n), cst = new BigInt64Array(buffer, costPos, n);
  const cnv = new Float64Array(buffer, convPos, n), col = new Uint8Array(buffer, collPos, n);
  for (let i = 0; i < n; i++) { clk[i] = rows[i].clicks; cst[i] = rows[i].costMicros; cnv[i] = rows[i].conversions; col[i] = rows[i].hasCollision ? 1 : 0; }
  return buffer;
}

test('recordsToArrowIpc with search term records -> emits 11-column Arrow IPC table preserving field types', () => {
  const table = arrow.tableFromIPC(recordsToArrowIpc([
    createMockRecord(),
    createMockRecord({ rawQuery: 'trail boots' as QueryString, normalizedQuery: 'trail boots' as QueryString, matchType: 'BROAD', hasCollision: true }),
  ]));
  const expectedSchema: Record<string, string> = {
    query: 'Utf8', campaign: 'Utf8', adgroup: 'Utf8', match_type: 'Utf8',
    impressions: 'Uint32', clicks: 'Uint32', spend_micros: 'Uint64',
    conversions: 'Float64', revenue_micros: 'Uint64', cpc_micros: 'Uint64', is_safe: 'Bool',
  };
  assert.equal(table.numRows, 2, 'Arrow table must contain 2 rows');
  assert.deepEqual(Object.fromEntries(table.schema.fields.map((f) => [f.name, f.type.toString()])), expectedSchema, 'Schema must match 11 canonical analytical columns');
  assert.deepEqual(
    { q: table.getChild('query')?.get(0), spend: table.getChild('spend_micros')?.get(0), safe0: table.getChild('is_safe')?.get(0), safe1: table.getChild('is_safe')?.get(1) },
    { q: 'running shoes', spend: 240_500_000n, safe0: true, safe1: false },
    'Arrow column cells must preserve values and collision safety flags'
  );
});

test('recordsToArrowTable with > 2^53 CurrencyMicros -> preserves exact 64-bit bigint values', () => {
  const largeSpend = 9_007_199_254_740_993n as CurrencyMicros;
  const largeRevenue = 18_000_000_000_000_005n as CurrencyMicros;
  const table = recordsToArrowTable([createMockRecord({ spendMicros: largeSpend, revenueMicros: largeRevenue })]);
  assert.deepEqual(
    [table.getChild('spend_micros')?.get(0), table.getChild('revenue_micros')?.get(0)],
    [largeSpend, largeRevenue],
    '64-bit micro-units must not suffer IEEE-754 precision loss'
  );
});

test('serializeToArrowIPC roundtrip -> preserves row count and column schema', () => {
  const table = recordsToArrowTable([createMockRecord(), createMockRecord({ rawQuery: 'climbing shoes' as QueryString })]);
  const roundtripped = arrow.tableFromIPC(serializeToArrowIPC(table));
  assert.deepEqual(
    roundtripped.schema.fields.map((f) => [f.name, f.type.toString()]),
    table.schema.fields.map((f) => [f.name, f.type.toString()]),
    'Roundtripped Arrow IPC schema must match source table'
  );
});

test('tokensToArrowIpc with AggregatedTokenMetric -> produces 6-column table with Uint64 spend micros', () => {
  const tokens: AggregatedTokenMetric[] = [{
    tokenText: 'shoes' as TokenString, gramDegree: 1, classification: 'COMMERCIAL', occurrences: 45,
    subClickQueriesCount: 5, totalClicks: 210 as ClickCount, totalSpendMicros: 420_000_000n as CurrencyMicros,
    conversions: 15.0, wilsonScoreUpperBound: 0.1245,
  }];
  const table = arrow.tableFromIPC(tokensToArrowIpc(tokens));
  assert.equal(table.schema.fields.length, 6, 'Token matrix table must expose 6 columns');
  assert.equal(table.getChild('total_spend_micros')?.get(0), 420_000_000n, 'Token spend micros must preserve bigint');
});

test('registerArrowTable + executeDuckDBSQL -> queries Arrow IPC virtual table accurately', async () => {
  assert.ok(await initDuckDB(), 'DuckDB must initialize cleanly');
  await registerArrowTable('search_terms', recordsToArrowIpc([createMockRecord({ rawQuery: 'duckdb wasm test' as QueryString, clicks: 50 as ClickCount })]));
  const res = await executeDuckDBSQL('SELECT query, clicks, spend_micros, is_safe FROM search_terms;');
  assert.deepEqual(res.rows[0], { query: 'duckdb wasm test', clicks: 50, spend_micros: 240500000, is_safe: true }, 'DuckDB query must reflect Arrow IPC values');
});

const INVALID_COLUMNAR_BUFFERS: ReadonlyArray<{ label: string; makeBuffer: () => ArrayBuffer; pattern: RegExp }> = [
  { label: 'short header (< 80 bytes)', makeBuffer: () => new ArrayBuffer(32), pattern: /Truncated|header|80/i },
  {
    label: 'invalid magic number',
    makeBuffer: () => { const b = buildWasmColumnarBuffer([]); new DataView(b).setUint32(0, 0xdeadbeef, true); return b; },
    pattern: /0x53494556|magic/i,
  },
  {
    label: 'unsupported version',
    makeBuffer: () => { const b = buildWasmColumnarBuffer([]); new DataView(b).setUint32(4, 99, true); return b; },
    pattern: /version/i,
  },
  {
    label: 'truncated payload body',
    makeBuffer: () => buildWasmColumnarBuffer([{ query: 'shoes', campaign: 'c1', adgroup: 'a1', clicks: 10n, costMicros: 25_000_000n, conversions: 1, hasCollision: false }]).slice(0, -4),
    pattern: /Truncated|buffer/i,
  },
];

for (const tc of INVALID_COLUMNAR_BUFFERS) {
  test(`convertWasmMemoryToArrowTable with ${tc.label} -> throws validation error`, () => {
    assert.throws(() => convertWasmMemoryToArrowTable(tc.makeBuffer()), tc.pattern, `Must reject ${tc.label}`);
  });
}

test('convertWasmMemoryToArrowTable into DuckDB -> preserves Uint64 clicks and Int64 spend_micros', async () => {
  const buf = buildWasmColumnarBuffer([{ query: 'exact micros term', campaign: 'Search_US', adgroup: 'AG_1', clicks: 42n, costMicros: 175_528_500n, conversions: 3.5, hasCollision: false }]);
  const table = convertWasmMemoryToArrowTable(buf);
  assert.equal(table.getChild('clicks')?.get(0), 42n, 'WASM clicks must map to Uint64');
  assert.equal(table.getChild('spend_micros')?.get(0), 175_528_500n, 'WASM spend_micros must map to Int64');
  await registerArrowTable('search_terms', serializeToArrowIPC(table));
  const res = await executeDuckDBSQL('SELECT spend_micros, cpc_micros FROM search_terms;');
  assert.deepEqual(res.rows[0], { spend_micros: 175_528_500, cpc_micros: Math.round(175_528_500 / 42) }, 'DuckDB must derive cpc_micros from Int64 spend_micros');
});

test('Empty 0-row Arrow IPC and 0x53494556 buffers -> register zero-row tables with valid schema', async () => {
  const emptyWasmTable = convertWasmMemoryToArrowTable(buildWasmColumnarBuffer([]));
  assert.equal(emptyWasmTable.numRows, 0, 'Empty WASM columnar buffer must yield 0 rows');
  await registerArrowTable('search_terms', recordsToArrowIpc([]));
  await registerArrowTable('token_matrix', tokensToArrowIpc([]));
  assert.equal((await executeDuckDBSQL('SELECT count(*) AS cnt FROM search_terms;')).rows[0].cnt, 0, 'Empty search_terms table must count 0 rows');
  assert.equal((await executeDuckDBSQL('SELECT count(*) AS cnt FROM token_matrix;')).rows[0].cnt, 0, 'Empty token_matrix table must count 0 rows');
});
