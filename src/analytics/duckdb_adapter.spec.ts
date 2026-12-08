/**
 * SIEVE DuckDB Analytical Query Adapter Behavioral Suite
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as arrow from 'apache-arrow';
import type {
  SearchTermRecord, AggregatedTokenMetric, SearchTermsTableContract, TokenMatrixTableContract,
  CurrencyMicros, ClickCount, ImpressionCount, QueryString, TokenString,
} from '../domain/types/index.ts';
import { SEARCH_TERMS_DDL, TOKEN_MATRIX_DDL } from '../domain/types/schema.ts';
import { recordsToArrowIpc, tokensToArrowIpc } from './arrow_bridge.ts';
import { zeroConvWastePreset } from './presets.ts';
import { executeDuckDBSQL } from './duckdb.ts';
import { config } from '../config/env.ts';
import { DuckDbAdapter, DuckDbExecutionError, ensureTablesRegistered } from './duckdb_adapter.ts';

const createMockRecord = (overrides: Partial<SearchTermRecord> = {}): SearchTermRecord => ({
  rawQuery: 'running shoes' as QueryString, normalizedQuery: 'running shoes' as QueryString,
  campaignName: 'Campaign_US', adGroupName: 'Shoes_AG', matchType: 'EXACT',
  impressions: 500 as ImpressionCount, clicks: 100 as ClickCount,
  spendMicros: 200_000_000n as CurrencyMicros, conversions: 5.0,
  revenueMicros: 800_000_000n as CurrencyMicros, averageCpcMicros: 2_000_000n as CurrencyMicros,
  hasCollision: false, ...overrides,
});

const mockTokens: AggregatedTokenMetric[] = [{
  tokenText: 'shoes' as TokenString, gramDegree: 1, classification: 'COMMERCIAL', occurrences: 15,
  subClickQueriesCount: 2, totalClicks: 120 as ClickCount, totalSpendMicros: 240_000_000n as CurrencyMicros,
  conversions: 5.0, wilsonScoreUpperBound: 0.15,
}];

const searchTermsContract: SearchTermsTableContract = { tableName: 'search_terms', ddl: SEARCH_TERMS_DDL, columns: [] };
const tokenMatrixContract: TokenMatrixTableContract = { tableName: 'token_matrix', ddl: TOKEN_MATRIX_DDL, columns: [] };

test('DuckDbAdapter executeQuery across virtual tables -> queries search_terms, token_matrix, and safe_list', async () => {
  const adapter = new DuckDbAdapter();
  await adapter.resetDatabase();
  const records = [
    createMockRecord({ rawQuery: 'running shoes' as QueryString, conversions: 5.0 }),
    createMockRecord({ rawQuery: 'free download' as QueryString, clicks: 50 as ClickCount, spendMicros: 100_000_000n as CurrencyMicros, conversions: 0.0, hasCollision: true }),
  ];
  await adapter.registerSearchTermsTable(searchTermsContract, recordsToArrowIpc(records).buffer as ArrayBuffer);
  await adapter.registerTokenMatrixTable(tokenMatrixContract, tokensToArrowIpc(mockTokens).buffer as ArrayBuffer);

  const stRes = await adapter.executeQuery<{ query: string; clicks: number }>('SELECT query, clicks FROM search_terms ORDER BY clicks DESC;');
  assert.deepEqual(stRes.rows[0], { query: 'running shoes', clicks: 100 }, 'search_terms must return ordered rows');
  const tmRes = await adapter.executeQuery<{ token_text: string }>('SELECT token_text FROM token_matrix;');
  assert.equal(tmRes.rows[0].token_text, 'shoes', 'token_matrix must return registered token');
  const slRes = await adapter.executeQuery<{ term: string; conversions: number }>('SELECT term, conversions FROM safe_list;');
  assert.deepEqual(slRes.rows[0], { term: 'running shoes', conversions: 5.0 }, 'safe_list view must isolate converting queries');
});

test('DuckDbAdapter explainQuery -> extracts SEQ_SCAN operator and query column projection', async () => {
  const explanation = await new DuckDbAdapter().explainQuery('SELECT query FROM search_terms WHERE clicks > 10;');
  assert.ok(explanation.rawPlan.length > 0 && explanation.operators.includes('SEQ_SCAN'), 'EXPLAIN must capture SEQ_SCAN operator');
  assert.ok(explanation.projections.some((p) => p.includes('query')), 'EXPLAIN must capture query column projection');
});

test('zeroConvWastePreset SQL generation and execution -> filters zero-conversion waste rows', async () => {
  const sql = zeroConvWastePreset(4, 5000000n);
  for (const pattern of [/conversions\s*=\s*0/, /clicks\s*>=\s*4/, /spend_micros\s*>=\s*5000000/, /CAST\(round\(spend_micros \/ nullif\(clicks, 0\)\) AS UBIGINT\) AS cpc_micros/]) {
    assert.match(sql, pattern, `Preset SQL must match ${pattern}`);
  }
  const res = await new DuckDbAdapter().executeQuery(sql);
  assert.equal(res.rows[0]?.query, 'free download', 'Preset must return zero-conversion waste term');
});

test('DuckDbAdapter executeArrowIpcQuery -> returns zero-copy Arrow IPC stream matching query rows', async () => {
  const result = await new DuckDbAdapter().executeArrowIpcQuery('SELECT query, clicks, spend_micros FROM search_terms;');
  const roundtripped = arrow.tableFromIPC(new Uint8Array(result.ipcStreamBuffer));
  assert.equal(roundtripped.numRows, 2, 'Arrow IPC stream must contain 2 rows');
  assert.equal(roundtripped.getChild('query')?.get(0), 'running shoes', 'Arrow IPC stream must preserve query text');
});

test('DuckDbAdapter catalog and presets -> tracks table registration and unregistration', async () => {
  const adapter = new DuckDbAdapter();
  for (const [tbl, expected] of [['search_terms', true], ['token_matrix', true], ['safe_list', true], ['ghost_table', false]] as const) {
    assert.equal(await adapter.isTableRegistered(tbl), expected, `isTableRegistered(${tbl}) must return ${expected}`);
  }
  assert.equal((await adapter.executeDiagnosticPreset({ presetId: 'TOP_SPENDERS', parameters: { limit: 1 } })).rowCount, 1, 'TOP_SPENDERS preset must honor limit=1');
  await adapter.unregisterTable('token_matrix');
  assert.equal(await adapter.isTableRegistered('token_matrix'), false, 'Unregistered table must no longer appear in catalog');
});

test('executeDuckDBSQL timeout enforcement -> throws QUERY_TIMEOUT when exceeding timeoutMs or VITE_DUCKDB_TIMEOUT_MS', async () => {
  assert.ok(config.duckdbTimeoutMs > 0, 'Default duckdbTimeoutMs must be positive');
  await assert.rejects(
    async () => executeDuckDBSQL('SELECT count(*) FROM range(50000000);', 1),
    (err: unknown) => err instanceof DuckDbExecutionError && err.code === 'QUERY_TIMEOUT' && /timed out/i.test(err.message),
    'Explicit 1ms timeout must trigger QUERY_TIMEOUT'
  );
  const child = spawnSync(process.execPath, [
    '--import', 'tsx', '--input-type=module', '-e',
    "import { executeDuckDBSQL, DuckDbExecutionError } from './src/analytics/duckdb.ts'; executeDuckDBSQL('SELECT 1;').then(() => process.exit(1)).catch((e) => process.exit(e instanceof DuckDbExecutionError && e.code === 'QUERY_TIMEOUT' ? 0 : 2));",
  ], { env: { ...process.env, VITE_DUCKDB_TIMEOUT_MS: '1' }, encoding: 'utf8' });
  assert.equal(child.status, 0, `VITE_DUCKDB_TIMEOUT_MS=1 must enforce QUERY_TIMEOUT: ${child.stderr}`);
});

const DUCKDB_ERROR_CASES: ReadonlyArray<{
  label: string;
  run: (adapter: DuckDbAdapter) => Promise<unknown>;
  check: (err: DuckDbExecutionError) => boolean;
}> = [
  {
    label: 'malformed SELECT query',
    run: (a) => a.executeQuery('SELEEEECT * FROM non_existent_table;'),
    check: (e) => (e.message.includes('Parser Error') || e.message.includes('syntax error')) && e.title.length > 0,
  },
  {
    label: 'malformed DDL registration',
    run: (a) => a.registerVirtualTable({ tableName: 'bad_ddl_table', ddl: 'CREATE TABLE bad_ddl_table (broken ;;', columns: [] }),
    check: (e) => e.code === 'DDL_REGISTRATION_FAILED' && Boolean(e.sqlContext?.includes('bad_ddl_table')),
  },
  {
    label: 'SQL injection table identifier',
    run: (a) => a.isTableRegistered('search_terms; DROP TABLE users'),
    check: (e) => e.code === 'INVALID_TABLE_IDENTIFIER',
  },
];

for (const tc of DUCKDB_ERROR_CASES) {
  test(`DuckDbAdapter on ${tc.label} -> rejects with structured DuckDbExecutionError`, async () => {
    const adapter = new DuckDbAdapter();
    await assert.rejects(
      () => tc.run(adapter),
      (err: unknown) => err instanceof DuckDbExecutionError && tc.check(err),
      `Expected structured DuckDbExecutionError for ${tc.label}`
    );
  });
}

test('ensureTablesRegistered with empty then >2^53 BIGINT records -> preserves schema and micro-unit parity', async () => {
  const adapter = new DuckDbAdapter();
  await adapter.resetDatabase();
  await ensureTablesRegistered([], true);
  assert.equal((await adapter.executeQuery<{ cnt: number }>('SELECT count(*) AS cnt FROM search_terms;')).rows[0].cnt, 0, 'Empty dataset must register 0-row search_terms');

  const largeSpend = 9_007_199_254_740_993n as CurrencyMicros;
  const largeRev = 18_000_000_000_000_005n as CurrencyMicros;
  await ensureTablesRegistered([
    createMockRecord({
      rawQuery: 'high precision shoe' as QueryString, normalizedQuery: 'high precision shoe' as QueryString,
      clicks: 10 as ClickCount, spendMicros: largeSpend, conversions: 2,
      revenueMicros: largeRev, averageCpcMicros: 900_719_925_474_099n as CurrencyMicros,
    }),
  ], true);

  const stTable = arrow.tableFromIPC(new Uint8Array((await adapter.executeArrowIpcQuery('SELECT spend_micros, revenue_micros, cpc_micros FROM search_terms;')).ipcStreamBuffer));
  assert.deepEqual(
    [stTable.getChild('spend_micros')?.get(0), stTable.getChild('revenue_micros')?.get(0), stTable.getChild('cpc_micros')?.get(0)],
    [largeSpend, largeRev, 900_719_925_474_099n],
    'search_terms Arrow IPC query must preserve exact 64-bit BIGINT micro-units'
  );
  const tmTable = arrow.tableFromIPC(new Uint8Array((await adapter.executeArrowIpcQuery('SELECT total_spend_micros FROM token_matrix;')).ipcStreamBuffer));
  assert.equal(tmTable.getChild('total_spend_micros')?.get(0), largeSpend, 'token_matrix must preserve exact 64-bit spend_micros');
});
