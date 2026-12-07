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

test('1. executeQuery runs standard SQL against search_terms, token_matrix, and safe_list', async () => {
  const adapter = new DuckDbAdapter();
  await adapter.resetDatabase();
  const records = [
    createMockRecord({ rawQuery: 'running shoes' as QueryString, conversions: 5.0 }),
    createMockRecord({ rawQuery: 'free download' as QueryString, clicks: 50 as ClickCount, spendMicros: 100_000_000n as CurrencyMicros, conversions: 0.0, hasCollision: true }),
  ];
  await adapter.registerSearchTermsTable(searchTermsContract, recordsToArrowIpc(records).buffer as ArrayBuffer);
  await adapter.registerTokenMatrixTable(tokenMatrixContract, tokensToArrowIpc(mockTokens).buffer as ArrayBuffer);

  const stRes = await adapter.executeQuery<{ query: string; clicks: number }>('SELECT query, clicks FROM search_terms ORDER BY clicks DESC;');
  assert.equal(stRes.rowCount, 2);
  assert.equal(stRes.rows[0].query, 'running shoes');
  assert.equal(stRes.rows[0].clicks, 100);

  const tmRes = await adapter.executeQuery<{ token_text: string }>('SELECT token_text FROM token_matrix;');
  assert.equal(tmRes.rowCount, 1);
  assert.equal(tmRes.rows[0].token_text, 'shoes');

  const slRes = await adapter.executeQuery<{ term: string; conversions: number }>('SELECT term, conversions FROM safe_list;');
  assert.equal(slRes.rowCount, 1);
  assert.equal(slRes.rows[0].term, 'running shoes');
  assert.equal(slRes.rows[0].conversions, 5.0);
});

test('2. explainQuery executes EXPLAIN and returns scan operator details and projections', async () => {
  const explanation = await new DuckDbAdapter().explainQuery('SELECT query FROM search_terms WHERE clicks > 10;');
  assert.ok(explanation.rawPlan.length > 0);
  assert.ok(explanation.operators.includes('SEQ_SCAN'));
  assert.ok(explanation.projections.some((p) => p.includes('query')));
  assert.ok(explanation.scanDetails.length > 0);
});

test('3. zeroConvWastePreset generates correct SQL filtering and executes accurately', async () => {
  const sql = zeroConvWastePreset(4, 5000000n);
  assert.match(sql, /conversions\s*=\s*0/);
  assert.match(sql, /clicks\s*>=\s*4/);
  assert.match(sql, /spend_micros\s*>=\s*5000000/);
  assert.match(sql, /CAST\(round\(spend_micros \/ nullif\(clicks, 0\)\) AS UBIGINT\) AS cpc_micros/);
  const res = await new DuckDbAdapter().executeQuery(sql);
  assert.equal(res.rowCount, 1);
  assert.equal(res.rows[0].query, 'free download');
});

test('4. Malformed SQL queries return structured descriptive DuckDbExecutionError without crashing', async () => {
  await assert.rejects(
    async () => new DuckDbAdapter().executeQuery('SELEEEECT * FROM non_existent_table;'),
    (err: unknown) => err instanceof DuckDbExecutionError
      && (err.message.includes('Parser Error') || err.message.includes('syntax error'))
      && err.title.length > 0
  );
});

test('5. executeArrowIpcQuery produces valid zero-copy Arrow IPC byte stream', async () => {
  const result = await new DuckDbAdapter().executeArrowIpcQuery('SELECT query, clicks, spend_micros FROM search_terms;');
  assert.ok(result.ipcStreamBuffer instanceof ArrayBuffer && result.byteLength > 0);
  assert.equal(result.rowCount, 2);
  const roundtripped = arrow.tableFromIPC(new Uint8Array(result.ipcStreamBuffer));
  assert.equal(roundtripped.numRows, 2);
  assert.equal(roundtripped.getChild('query')?.get(0), 'running shoes');
});

test('6. Database catalog tracks table registration and supports preset execution', async () => {
  const adapter = new DuckDbAdapter();
  assert.equal(await adapter.isTableRegistered('search_terms'), true);
  assert.equal(await adapter.isTableRegistered('token_matrix'), true);
  assert.equal(await adapter.isTableRegistered('safe_list'), true);
  assert.equal(await adapter.isTableRegistered('ghost_table'), false);
  const topRes = await adapter.executeDiagnosticPreset({ presetId: 'TOP_SPENDERS', parameters: { limit: 1 } });
  assert.equal(topRes.rowCount, 1);
  await adapter.unregisterTable('token_matrix');
  assert.equal(await adapter.isTableRegistered('token_matrix'), false);
});

test('7. executeDuckDBSQL enforces timeoutMs (default config.duckdbTimeoutMs / VITE_DUCKDB_TIMEOUT_MS)', async () => {
  assert.ok(config.duckdbTimeoutMs > 0);
  await assert.rejects(
    async () => executeDuckDBSQL('SELECT count(*) FROM range(50000000);', 1),
    (err: unknown) => err instanceof DuckDbExecutionError && err.code === 'QUERY_TIMEOUT' && /timed out/i.test(err.message)
  );
  const child = spawnSync(process.execPath, [
    '--import', 'tsx', '--input-type=module', '-e',
    "import { executeDuckDBSQL, DuckDbExecutionError } from './src/analytics/duckdb.ts'; executeDuckDBSQL('SELECT 1;').then(() => process.exit(1)).catch((e) => process.exit(e instanceof DuckDbExecutionError && e.code === 'QUERY_TIMEOUT' ? 0 : 2));",
  ], { env: { ...process.env, VITE_DUCKDB_TIMEOUT_MS: '1' }, encoding: 'utf8' });
  assert.equal(child.status, 0, `VITE_DUCKDB_TIMEOUT_MS=1 should trigger QUERY_TIMEOUT by default: ${child.stderr}`);
});

test('8. Malformed DDL and invalid table identifiers surface structured DuckDbExecutionError codes', async () => {
  const adapter = new DuckDbAdapter();
  await assert.rejects(
    async () => adapter.registerVirtualTable({ tableName: 'bad_ddl_table', ddl: 'CREATE TABLE bad_ddl_table (broken ;;', columns: [] }),
    (err: unknown) => err instanceof DuckDbExecutionError && err.code === 'DDL_REGISTRATION_FAILED' && Boolean(err.sqlContext?.includes('bad_ddl_table'))
  );
  await assert.rejects(
    async () => adapter.isTableRegistered('search_terms; DROP TABLE users'),
    (err: unknown) => err instanceof DuckDbExecutionError && err.code === 'INVALID_TABLE_IDENTIFIER'
  );
});

test('9. Empty dataset registers valid empty schema tables and preserves BIGINT micro-unit parity', async () => {
  const adapter = new DuckDbAdapter();
  await adapter.resetDatabase();
  await ensureTablesRegistered([], true);
  assert.equal(await adapter.isTableRegistered('search_terms'), true);
  assert.equal(await adapter.isTableRegistered('token_matrix'), true);
  assert.equal(await adapter.isTableRegistered('safe_list'), true);
  assert.equal((await adapter.executeQuery<{ cnt: number }>('SELECT count(*) AS cnt FROM search_terms;')).rows[0].cnt, 0);

  const largeSpend = 9_007_199_254_740_993n as CurrencyMicros;
  const largeRev = 18_000_000_000_000_005n as CurrencyMicros;
  const exactRecord = createMockRecord({
    rawQuery: 'high precision shoe' as QueryString, normalizedQuery: 'high precision shoe' as QueryString,
    clicks: 10 as ClickCount, spendMicros: largeSpend, conversions: 2,
    revenueMicros: largeRev, averageCpcMicros: 900_719_925_474_099n as CurrencyMicros,
  });
  await ensureTablesRegistered([exactRecord], true);

  const stTable = arrow.tableFromIPC(new Uint8Array((await adapter.executeArrowIpcQuery('SELECT spend_micros, revenue_micros, cpc_micros FROM search_terms;')).ipcStreamBuffer));
  assert.equal(stTable.getChild('spend_micros')?.get(0), largeSpend);
  assert.equal(stTable.getChild('revenue_micros')?.get(0), largeRev);
  assert.equal(stTable.getChild('cpc_micros')?.get(0), 900_719_925_474_099n);

  const tmTable = arrow.tableFromIPC(new Uint8Array((await adapter.executeArrowIpcQuery('SELECT total_spend_micros FROM token_matrix;')).ipcStreamBuffer));
  assert.equal(tmTable.getChild('total_spend_micros')?.get(0), largeSpend);

  const slTable = arrow.tableFromIPC(new Uint8Array((await adapter.executeArrowIpcQuery('SELECT spend_micros, revenue_micros FROM safe_list;')).ipcStreamBuffer));
  assert.equal(slTable.getChild('spend_micros')?.get(0), largeSpend);
  assert.equal(slTable.getChild('revenue_micros')?.get(0), largeRev);
});
