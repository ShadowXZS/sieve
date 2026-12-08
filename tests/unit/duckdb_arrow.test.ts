/**
 * DuckDB-Wasm & Apache Arrow IPC Integration Suite
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { initDuckDB, executeDuckDBSQL, closeDuckDB } from '../../src/analytics/duckdb.ts';
import { convertWasmMemoryToArrowBatch, convertWasmMemoryToArrowTable, serializeToArrowIPC } from '../../src/analytics/arrow_bridge.ts';
import { DuckDbAdapter, DuckDbExecutionError } from '../../src/analytics/duckdb_adapter.ts';
import { config } from '../../src/config/env.ts';
import { PowerQueryDrawer } from '../../src/components/analytics/PowerQueryDrawer.tsx';
import { SieveWorkerPool } from '../../src/workers/worker_pool.ts';

function buildSampleColumnarBuffer(): ArrayBuffer {
  const rowCount = 2, enc = new TextEncoder();
  const queries = ['running shoes', 'hiking boots'], campaigns = ['Search_US', 'Search_UK'], adgroups = ['AG_Shoes', 'AG_Boots'];
  const qBytes = enc.encode(queries.join('')), cBytes = enc.encode(campaigns.join('')), aBytes = enc.encode(adgroups.join(''));
  const align8 = (p: number) => (p + 7) & ~7;
  const buffer = new ArrayBuffer(4096);
  const offLen = (rowCount + 1) * 4;
  const qOffPos = align8(80), qDataPos = align8(qOffPos + offLen), cOffPos = align8(qDataPos + qBytes.length), cDataPos = align8(cOffPos + offLen);
  const aOffPos = align8(cDataPos + cBytes.length), aDataPos = align8(aOffPos + offLen);
  const clicksPos = align8(aDataPos + aBytes.length), costPos = align8(clicksPos + rowCount * 8), convPos = align8(costPos + rowCount * 8), collPos = align8(convPos + rowCount * 8);

  new Uint32Array(buffer, 0, 20).set([
    0x53494556, 1, rowCount, qOffPos, offLen, qDataPos, qBytes.length, cOffPos, offLen, cDataPos, cBytes.length,
    aOffPos, offLen, aDataPos, aBytes.length, clicksPos, costPos, convPos, collPos, align8(collPos + rowCount),
  ]);
  for (const [parts, offPos, dataPos, raw] of [
    [queries, qOffPos, qDataPos, qBytes], [campaigns, cOffPos, cDataPos, cBytes], [adgroups, aOffPos, aDataPos, aBytes],
  ] as const) {
    const off = new Int32Array(buffer, offPos, rowCount + 1);
    off[0] = 0; off[1] = enc.encode(parts[0]).length; off[2] = raw.length;
    new Uint8Array(buffer, dataPos, raw.length).set(raw);
  }
  new BigUint64Array(buffer, clicksPos, rowCount).set([15n, 30n]);
  new BigInt64Array(buffer, costPos, rowCount).set([45_500_000n, 90_000_000n]);
  new Float64Array(buffer, convPos, rowCount).set([1, 3]);
  new Uint8Array(buffer, collPos, rowCount).set([0, 1]);
  return buffer;
}

test('initDuckDB + executeDuckDBSQL -> executes analytical aggregation under 25ms', async () => {
  assert.ok(await initDuckDB(), 'DuckDB instance must initialize');
  await executeDuckDBSQL('CREATE TABLE IF NOT EXISTS test_terms (query VARCHAR, clicks DOUBLE, cost DOUBLE, conversions DOUBLE);');
  await executeDuckDBSQL("INSERT INTO test_terms VALUES ('nike shoes', 120, 240.50, 5), ('adidas boots', 80, 180.00, 2), ('cheap sandals', 45, 90.00, 0);");
  const sql = 'SELECT query, clicks, cost, round(cost / clicks, 2) as cpc, conversions FROM test_terms WHERE cost > 100 ORDER BY cost DESC;';
  await executeDuckDBSQL(sql);
  const result = await executeDuckDBSQL(sql);

  assert.ok(result.executionTimeMs < 25, `DuckDB query took ${result.executionTimeMs}ms; expected < 25ms`);
  assert.deepEqual(result.columns, ['query', 'clicks', 'cost', 'cpc', 'conversions'], 'Projected columns must match SQL SELECT');
  assert.deepEqual(result.rows[0], { query: 'nike shoes', clicks: 120, cost: 240.5, cpc: 2.0, conversions: 5 }, 'Top row must match nike shoes metrics');
  await executeDuckDBSQL('DROP TABLE test_terms;');
});

test('convertWasmMemoryToArrowBatch -> builds 7-column RecordBatch with typed Arrow vectors and IPC output', () => {
  const batch = convertWasmMemoryToArrowBatch(buildSampleColumnarBuffer(), 0);
  const expectedTypes = [
    ['query', 'Utf8'], ['campaign', 'Utf8'], ['adgroup', 'Utf8'],
    ['clicks', 'Uint64'], ['spend_micros', 'Int64'], ['conversions', 'Float64'], ['has_collision', 'Bool'],
  ];
  assert.equal(batch.numRows, 2, 'RecordBatch must contain 2 rows');
  assert.deepEqual(batch.schema.fields.map((f) => [f.name, f.type.toString()]), expectedTypes, 'Schema fields must retain canonical Arrow types');
  assert.ok(serializeToArrowIPC(batch).byteLength > 0, 'Arrow IPC serialization must produce non-empty stream');
});

test('PowerQueryDrawer SQL execution and syntax error -> renders tabular results and categorized error banner', async () => {
  cleanup();
  const mockExecute = async (sql: string) => {
    if (sql.includes('SYNTAX_ERROR')) throw new Error('Parser Error: syntax error at or near "SYNTAX_ERROR"');
    return { columns: ['query', 'clicks', 'cost'], rows: [{ query: 'cheap flight tickets', clicks: 50, cost: 120.0 }], rowCount: 1, executionTimeMs: 1.8 };
  };
  render(React.createElement(PowerQueryDrawer, { isOpen: true, onExecuteQuery: mockExecute }));
  const input = screen.getByTestId('power-query-sql-input') as HTMLTextAreaElement;
  const runBtn = screen.getByTestId('power-query-run-btn');

  fireEvent.click(runBtn);
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(screen.getByTestId('power-query-table').textContent?.includes('cheap flight tickets'), 'Results table must display executed row');

  fireEvent.change(input, { target: { value: 'SELECT * FROM SYNTAX_ERROR' } });
  fireEvent.click(runBtn);
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(screen.getByTestId('power-query-error').textContent?.includes('Parser Error'), 'Invalid SQL must surface error banner');
});

test('SieveWorkerPool executeSQL -> computes scalar SQL expressions in background worker', async () => {
  const pool = new SieveWorkerPool({ concurrency: 2 });
  try {
    const res = await pool.executeSQL('SELECT 1 + 1 as sum_val, 42 as answer;');
    assert.deepEqual(res.rows[0], { sum_val: 2, answer: 42 }, 'Worker SQL execution must return exact scalar row');
  } finally {
    await pool.terminate();
  }
});

test('SieveWorkerPool ingestion to DuckDB SQL -> streams Arrow IPC and supports campaign GROUP BY rollups', async () => {
  const pool = new SieveWorkerPool({ concurrency: 1 });
  try {
    const csvBuffer = new TextEncoder().encode([
      'Search term,Campaign,Ad group,Clicks,Cost,Conversions',
      'cheap running shoes,US_Search,Shoes_AG,25,50.00,2',
      'best trail running shoes,US_Search,Shoes_AG,15,45.00,0',
      'luxury designer sneakers,UK_Search,Sneakers_AG,10,80.00,1',
      'free running shoes,US_Search,Free_AG,5,15.00,0',
      'custom orthotic insoles,UK_Search,Insoles_AG,30,120.00,5',
    ].join('\n')).buffer;
    const ingestRes = await pool.executeIngestion('task_arrow_ipc_1', csvBuffer, true, 0, 50);
    assert.equal(ingestRes.statusCode, 0, 'Worker ingestion must exit cleanly');

    const sqlRes = await pool.executeSQL('SELECT query, clicks, cost, conversions FROM search_terms ORDER BY clicks DESC;');
    assert.equal(sqlRes.rowCount, 5, 'search_terms must expose all 5 ingested rows');
    assert.deepEqual(sqlRes.rows[0], { query: 'custom orthotic insoles', clicks: 30, cost: 120, conversions: 5 }, 'Top clicked row must match CSV');

    const rollupRes = await pool.executeSQL('SELECT campaign, sum(clicks) as total_clicks, round(sum(cost), 2) as total_cost FROM search_terms GROUP BY campaign ORDER BY total_cost DESC;');
    assert.deepEqual(rollupRes.rows, [
      { campaign: 'UK_Search', total_clicks: 40, total_cost: 200 },
      { campaign: 'US_Search', total_clicks: 45, total_cost: 110 },
    ], 'Campaign rollup must match per-campaign spend and clicks');
  } finally {
    await pool.terminate();
  }
});

test('SieveWorkerPool unlinkTables -> drops in-memory search_terms prior to subsequent dataset ingestion', async () => {
  const pool = new SieveWorkerPool({ concurrency: 1 });
  try {
    const enc = new TextEncoder();
    await pool.executeIngestion('task_r1', enc.encode('Search term,Campaign,Ad group,Clicks,Cost,Conversions\nalpha query,Camp_A,AG1,10,20.00,1\nbeta query,Camp_A,AG1,20,40.00,2\n').buffer, true, 0);
    assert.equal((await pool.executeSQL('SELECT count(*) as cnt FROM search_terms;')).rows[0].cnt, 2, 'Initial report must load 2 rows');

    await pool.unlinkTables();
    assert.equal((await pool.executeSQL("SELECT count(*) as cnt FROM information_schema.tables WHERE table_name = 'search_terms';")).rows[0].cnt, 0, 'unlinkTables must drop search_terms');

    await pool.executeIngestion('task_r2', enc.encode('Search term,Campaign,Ad group,Clicks,Cost,Conversions\ngamma query,Camp_B,AG2,50,100.00,5\n').buffer, true, 0);
    assert.deepEqual((await pool.executeSQL('SELECT query, clicks FROM search_terms;')).rows, [{ query: 'gamma query', clicks: 50 }], 'Second report must replace table cleanly');
  } finally {
    await pool.terminate();
  }
});

test('DuckDB & Arrow hardening -> rejects invalid 0x53494556 magic, invalid table names, and 1ms query timeouts', async () => {
  assert.ok(config.duckdbTimeoutMs > 0, 'duckdbTimeoutMs must be positive');
  assert.throws(() => convertWasmMemoryToArrowTable(new ArrayBuffer(16)), /Truncated|header/i, 'Short buffer must throw truncation error');

  const badMagic = new ArrayBuffer(80);
  new DataView(badMagic).setUint32(0, 0x12345678, true);
  assert.throws(() => convertWasmMemoryToArrowTable(badMagic), /0x53494556|magic/i, 'Invalid magic header must throw');

  const adapter = new DuckDbAdapter();
  await assert.rejects(() => adapter.registerVirtualTable({ tableName: 'invalid-name', ddl: 'SELECT 1;', columns: [] }), (e: unknown) => e instanceof DuckDbExecutionError && e.code === 'INVALID_TABLE_IDENTIFIER', 'Hyphenated table identifier must throw INVALID_TABLE_IDENTIFIER');
  await assert.rejects(() => executeDuckDBSQL('SELECT count(*) FROM range(50000000);', 1), (e: unknown) => e instanceof DuckDbExecutionError && e.code === 'QUERY_TIMEOUT', 'Query exceeding 1ms timeout must throw QUERY_TIMEOUT');
  await closeDuckDB();
});
