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

test('1. recordsToArrowIpc builds valid Arrow Table with 11 analytical columns', () => {
  const records = [
    createMockRecord(),
    createMockRecord({ rawQuery: 'trail boots' as QueryString, normalizedQuery: 'trail boots' as QueryString, matchType: 'BROAD', hasCollision: true }),
  ];
  const ipcBuffer = recordsToArrowIpc(records);
  assert.ok(ipcBuffer instanceof Uint8Array && ipcBuffer.byteLength > 0);
  const table = arrow.tableFromIPC(ipcBuffer);
  assert.equal(table.numRows, 2);
  const expectedSchema: Record<string, string> = {
    query: 'Utf8', campaign: 'Utf8', adgroup: 'Utf8', match_type: 'Utf8',
    impressions: 'Uint32', clicks: 'Uint32', spend_micros: 'Uint64',
    conversions: 'Float64', revenue_micros: 'Uint64', cpc_micros: 'Uint64', is_safe: 'Bool',
  };
  assert.equal(table.schema.fields.length, 11);
  for (const field of table.schema.fields) assert.equal(field.type.toString(), expectedSchema[field.name]);
  assert.equal(table.getChild('query')?.get(0), 'running shoes');
  assert.equal(table.getChild('match_type')?.get(0), 'EXACT');
  assert.equal(table.getChild('impressions')?.get(0), 1250);
  assert.equal(table.getChild('clicks')?.get(0), 120);
  assert.equal(table.getChild('spend_micros')?.get(0), 240_500_000n);
  assert.equal(table.getChild('conversions')?.get(0), 8.5);
  assert.equal(table.getChild('is_safe')?.get(0), true);
  assert.equal(table.getChild('is_safe')?.get(1), false);
});

test('2. spend_micros and revenue_micros retain exact 64-bit integer values', () => {
  const largeSpend = 9_007_199_254_740_993n as CurrencyMicros;
  const largeRevenue = 18_000_000_000_000_000n as CurrencyMicros;
  const table = recordsToArrowTable([createMockRecord({ spendMicros: largeSpend, revenueMicros: largeRevenue })]);
  assert.equal(table.getChild('spend_micros')?.get(0), largeSpend);
  assert.equal(table.getChild('revenue_micros')?.get(0), largeRevenue);
});

test('3. Arrow table serializes to IPC streaming buffer and cleanly roundtrips', () => {
  const table = recordsToArrowTable([createMockRecord(), createMockRecord({ rawQuery: 'climbing shoes' as QueryString })]);
  const roundtripped = arrow.tableFromIPC(serializeToArrowIPC(table));
  assert.equal(roundtripped.numRows, table.numRows);
  assert.equal(roundtripped.schema.fields.length, table.schema.fields.length);
  for (let i = 0; i < roundtripped.schema.fields.length; i++) {
    assert.equal(roundtripped.schema.fields[i].name, table.schema.fields[i].name);
    assert.equal(roundtripped.schema.fields[i].type.toString(), table.schema.fields[i].type.toString());
  }
});

test('4. tokenMatrix Arrow batch generation retains analytical types', () => {
  const tokens: AggregatedTokenMetric[] = [{
    tokenText: 'shoes' as TokenString, gramDegree: 1, classification: 'COMMERCIAL', occurrences: 45,
    subClickQueriesCount: 5, totalClicks: 210 as ClickCount, totalSpendMicros: 420_000_000n as CurrencyMicros,
    conversions: 15.0, wilsonScoreUpperBound: 0.1245,
  }];
  const table = arrow.tableFromIPC(tokensToArrowIpc(tokens));
  assert.equal(table.numRows, 1);
  assert.equal(table.schema.fields.length, 6);
  assert.equal(table.schema.fields[3].name, 'total_spend_micros');
  assert.equal(table.schema.fields[3].type.toString(), 'Uint64');
  assert.equal(table.getChild('token_text')?.get(0), 'shoes');
  assert.equal(table.getChild('total_spend_micros')?.get(0), 420_000_000n);
  assert.equal(table.getChild('wilson_upper_bound')?.get(0), 0.1245);
});

test('5. DuckDB registers virtual tables from Arrow IPC streams and queries accurately', async () => {
  assert.ok(await initDuckDB());
  await registerArrowTable('search_terms', recordsToArrowIpc([createMockRecord({ rawQuery: 'duckdb wasm test' as QueryString, clicks: 50 as ClickCount })]));
  const res = await executeDuckDBSQL('SELECT query, clicks, spend_micros, is_safe FROM search_terms;');
  assert.equal(res.rowCount, 1);
  assert.equal(res.rows[0].query, 'duckdb wasm test');
  assert.equal(res.rows[0].clicks, 50);
  assert.equal(res.rows[0].spend_micros, 240500000);
  assert.equal(res.rows[0].is_safe, true);
});

test('6. convertWasmMemoryToArrowTable rejects invalid 0x53494556 magic and truncated buffers', () => {
  assert.throws(() => convertWasmMemoryToArrowTable(new ArrayBuffer(32)), /Truncated|header|80/i);
  const badMagic = buildWasmColumnarBuffer([]);
  new DataView(badMagic).setUint32(0, 0xdeadbeef, true);
  assert.throws(() => convertWasmMemoryToArrowTable(badMagic), /0x53494556|magic/i);
  const badVersion = buildWasmColumnarBuffer([]);
  new DataView(badVersion).setUint32(4, 99, true);
  assert.throws(() => convertWasmMemoryToArrowTable(badVersion), /version/i);
  const full = buildWasmColumnarBuffer([{ query: 'shoes', campaign: 'c1', adgroup: 'a1', clicks: 10n, costMicros: 25_000_000n, conversions: 1, hasCollision: false }]);
  assert.throws(() => convertWasmMemoryToArrowTable(full.slice(0, full.byteLength - 4)), /Truncated|buffer/i);
});

test('7. convertWasmMemoryToArrowTable preserves u64 clicks and i64 spend_micros into DuckDB', async () => {
  const buf = buildWasmColumnarBuffer([{ query: 'exact micros term', campaign: 'Search_US', adgroup: 'AG_1', clicks: 42n, costMicros: 175_528_500n, conversions: 3.5, hasCollision: false }]);
  const table = convertWasmMemoryToArrowTable(buf);
  assert.equal(table.numRows, 1);
  assert.equal(table.schema.fields.find((f) => f.name === 'clicks')?.type.toString(), 'Uint64');
  assert.equal(table.schema.fields.find((f) => f.name === 'spend_micros')?.type.toString(), 'Int64');
  assert.equal(table.getChild('clicks')?.get(0), 42n);
  assert.equal(table.getChild('spend_micros')?.get(0), 175_528_500n);
  await registerArrowTable('search_terms', serializeToArrowIPC(table));
  const res = await executeDuckDBSQL('SELECT query, clicks, spend_micros, cpc_micros, is_safe FROM search_terms;');
  assert.equal(res.rowCount, 1);
  assert.equal(res.rows[0].spend_micros, 175_528_500);
  assert.equal(res.rows[0].cpc_micros, Math.round(175_528_500 / 42));
  assert.equal(res.rows[0].is_safe, true);
});

test('8. Empty 0-row Arrow IPC and 0x53494556 buffers register valid empty schema tables', async () => {
  const emptyWasmTable = convertWasmMemoryToArrowTable(buildWasmColumnarBuffer([]));
  assert.equal(emptyWasmTable.numRows, 0);
  assert.equal(emptyWasmTable.schema.fields.find((f) => f.name === 'spend_micros')?.type.toString(), 'Int64');
  await registerArrowTable('search_terms', recordsToArrowIpc([]));
  await registerArrowTable('token_matrix', tokensToArrowIpc([]));
  assert.equal((await executeDuckDBSQL('SELECT count(*) AS cnt FROM search_terms;')).rows[0].cnt, 0);
  assert.equal((await executeDuckDBSQL('SELECT count(*) AS cnt FROM token_matrix;')).rows[0].cnt, 0);
});
