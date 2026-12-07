/**
 * SIEVE DuckDB-Wasm Analytical Query Adapter
 *
 * Implements IAnalyticalDatabasePort with zero-copy Arrow IPC streaming,
 * dynamic diagnostic preset resolution, and EXPLAIN query plan extraction.
 */
import * as arrow from 'apache-arrow';
import type {
  IAnalyticalDatabasePort, QueryExecutionResult, ArrowIpcStreamResult, DiagnosticPresetQuery, SqlQueryParam,
} from '../domain/ports/database_port.ts';
import type {
  SearchTermsTableContract, TokenMatrixTableContract, SafeListTableContract, DuckDbTableContract,
  SearchTermRecord, CurrencyMicros, ClickCount, ImpressionCount, QueryString, PlatformMatchType,
} from '../domain/types/index.ts';
import { toCurrencyMicros } from '../domain/types/index.ts';
import type { PersistedNegativeKeyword } from '../workers/protocol.ts';
import { recordsToArrowIpc, tokensToArrowIpc } from './arrow_bridge.ts';
import { NgramTokenizerEngine } from '../domain/engines/tokenizer_engine.ts';
import {
  initDuckDB, executeDuckDBSQL, executePreparedStatement, registerArrowTable,
  dropRelationIfExists, validateTableName, sanitizeSqlContext,
  DuckDbExecutionError, type DuckDbErrorCode, type ArrowChildVectorLike, type DuckDBConnection,
} from './duckdb.ts';
import { resolveDiagnosticPreset } from './presets.ts';

export { DuckDbExecutionError, type DuckDbErrorCode };

export interface QueryPlanExplanation {
  readonly plan: string;
  readonly rawPlan: string;
  readonly operators: readonly string[];
  readonly scanDetails: string;
  readonly projections: readonly string[];
  readonly filters: readonly string[];
}

const SAFE_LIST_VIEW_SQL = `
  CREATE OR REPLACE VIEW safe_list AS
  SELECT DISTINCT query AS term, query, conversions, revenue_micros, spend_micros, CAST(0 AS BIGINT) AS created_at
  FROM search_terms WHERE conversions > 0;
`;

function wrapError(err: unknown, fallbackCode: DuckDbErrorCode = 'QUERY_EXECUTION_FAILED', sql?: string): DuckDbExecutionError {
  if (err instanceof DuckDbExecutionError) return err;
  const msg = err instanceof Error ? err.message : String(err ?? '');
  const title = fallbackCode === 'DDL_REGISTRATION_FAILED'
    ? 'DDL Registration Failed'
    : msg.includes('Parser Error') ? 'SQL Syntax / Parser Error'
      : msg.includes('Catalog Error') ? 'DuckDB Catalog Error' : 'DuckDB Execution Error';
  return new DuckDbExecutionError(msg, title, err, fallbackCode, sql ? sanitizeSqlContext(sql) : undefined);
}

function toAppVector(field: { name: string; type: { toString(): string } }, child: ArrowChildVectorLike): arrow.Vector {
  const arr = child.toArray();
  if (Array.isArray(arr) && arr.length === 0) {
    return field.type.toString() === 'Bool'
      ? arrow.vectorFromArray([] as boolean[], new arrow.Bool())
      : arrow.vectorFromArray([] as string[], new arrow.Utf8());
  }
  return arrow.vectorFromArray(arr);
}

function parseMicrosField(val: unknown): bigint | undefined {
  if (typeof val === 'bigint') return val;
  if (typeof val === 'number' && Number.isFinite(val)) return BigInt(Math.round(val));
  return undefined;
}

function normalizeRecordRow(rawRow: SearchTermRecord | PersistedNegativeKeyword, idx: number): SearchTermRecord {
  const r = rawRow as unknown as Record<string, unknown>;
  const raw = String(r.rawQuery || r.normalizedQuery || r.keyword || `query_${idx}`) as QueryString;
  const clicks = (Number(r.clicks ?? 0) || 0) as ClickCount;
  const convs = typeof r.conversions === 'number' ? r.conversions : Number(r.conversions || 0);
  const spend = parseMicrosField(r.spendMicros ?? r.spend_micros)
    ?? (r.cost !== undefined ? toCurrencyMicros(Number(r.cost))
      : r.marginalWaste !== undefined ? toCurrencyMicros(Number(r.marginalWaste)) : 0n);
  const rev = parseMicrosField(r.revenueMicros ?? r.revenue_micros) ?? 0n;
  const cpc = parseMicrosField(r.averageCpcMicros ?? r.cpc_micros)
    ?? (clicks > 0 && spend > 0n ? spend / BigInt(Math.round(clicks)) : 0n);
  const rawMatch = String(r.match_type ?? r.matchType ?? r['Match type'] ?? 'BROAD').trim().toUpperCase();
  const matchType = (rawMatch.includes('EXACT') ? 'EXACT' : rawMatch.includes('PHRASE') ? 'PHRASE' : 'BROAD') as PlatformMatchType;
  return {
    rawQuery: raw,
    normalizedQuery: String(r.normalizedQuery || raw.toLowerCase()) as QueryString,
    campaignName: String(r.campaignName || r.firstSeenCampaign || (r.scope as { campaign?: string } | undefined)?.campaign || r.campaignId || r.campaign || 'campaign'),
    adGroupName: String(r.adGroupName || (r.scope as { adGroup?: string } | undefined)?.adGroup || r.adGroupId || r.adgroup || 'adgroup'),
    matchType, impressions: (Number(r.impressions ?? 0) || 0) as ImpressionCount, clicks,
    spendMicros: spend as CurrencyMicros, conversions: convs, revenueMicros: rev as CurrencyMicros,
    averageCpcMicros: cpc as CurrencyMicros, hasCollision: Boolean(r.hasCollision ?? (r.is_safe === false)),
  };
}

function runDdlSync(conn: DuckDBConnection, sql: string): void {
  try { conn.query(sql); } catch (err) { throw wrapError(err, 'DDL_REGISTRATION_FAILED', sql); }
}

export class DuckDbAdapter implements IAnalyticalDatabasePort {
  private async registerContract(tableName: string, ddl: string, sourceBuffer?: ArrayBuffer): Promise<void> {
    const safeName = validateTableName(tableName);
    if (sourceBuffer) {
      try { await registerArrowTable(safeName, sourceBuffer); }
      catch (err) { throw wrapError(err, 'DDL_REGISTRATION_FAILED', `REGISTER ARROW TABLE ${safeName}`); }
    } else {
      try { await executeDuckDBSQL(ddl); }
      catch (err) { throw wrapError(err, 'DDL_REGISTRATION_FAILED', ddl); }
    }
  }

  async registerSearchTermsTable(contract: SearchTermsTableContract, sourceBuffer?: ArrayBuffer): Promise<void> {
    await this.registerContract('search_terms', contract.ddl, sourceBuffer);
    if (sourceBuffer) {
      try { await executeDuckDBSQL(SAFE_LIST_VIEW_SQL); }
      catch (err) { throw wrapError(err, 'DDL_REGISTRATION_FAILED', SAFE_LIST_VIEW_SQL); }
    }
  }

  async registerTokenMatrixTable(contract: TokenMatrixTableContract, sourceBuffer?: ArrayBuffer): Promise<void> {
    await this.registerContract('token_matrix', contract.ddl, sourceBuffer);
  }

  async registerSafeListTable(contract: SafeListTableContract, sourceBuffer?: ArrayBuffer): Promise<void> {
    await this.registerContract('safe_list', contract.ddl, sourceBuffer);
  }

  async registerVirtualTable<TName extends string, TRow extends object>(
    contract: DuckDbTableContract<TName, TRow>, sourceBuffer?: ArrayBuffer
  ): Promise<void> {
    await this.registerContract(contract.tableName, contract.ddl, sourceBuffer);
  }

  async unregisterTable(tableName: string): Promise<void> {
    const safe = validateTableName(tableName);
    const conn = await initDuckDB();
    try { dropRelationIfExists(conn, safe); }
    catch (err) { throw wrapError(err, 'DDL_REGISTRATION_FAILED', `DROP RELATION ${safe}`); }
  }

  async isTableRegistered(tableName: string): Promise<boolean> {
    const safe = validateTableName(tableName);
    const res = await this.executeQuery(`SELECT count(*) as cnt FROM information_schema.tables WHERE table_name = '${safe}';`);
    return Number(res.rows[0]?.cnt ?? 0) > 0;
  }

  async executeQuery<TRow extends Record<string, unknown> = Record<string, unknown>>(
    sql: string, params?: readonly SqlQueryParam[]
  ): Promise<QueryExecutionResult<TRow>> {
    try {
      const res = params && params.length > 0 ? await executePreparedStatement(sql, [...params]) : await executeDuckDBSQL(sql);
      return { columns: res.columns, rows: res.rows as TRow[], rowCount: res.rowCount, executionTimeMs: res.executionTimeMs };
    } catch (err) {
      throw wrapError(err, 'QUERY_EXECUTION_FAILED', sql);
    }
  }

  async executeArrowIpcQuery(sql: string, params?: readonly SqlQueryParam[]): Promise<ArrowIpcStreamResult> {
    const startTime = performance.now();
    const conn = await initDuckDB();
    let res;
    try {
      if (params && params.length > 0) {
        const stmt = await conn.prepare(sql);
        try { res = await stmt.query(...params); } finally { await stmt.close(); }
      } else {
        res = conn.query(sql);
      }
    } catch (err) {
      throw wrapError(err, 'QUERY_EXECUTION_FAILED', sql);
    }
    const cols: Record<string, arrow.Vector> = {};
    for (const field of res.schema?.fields ?? []) {
      const child = res.getChild?.(field.name);
      if (child) cols[field.name] = toAppVector(field, child);
    }
    const appTable = new arrow.Table(cols);
    const ipcBytes = arrow.tableToIPC(appTable, 'stream');
    return {
      ipcStreamBuffer: ipcBytes.buffer.slice(ipcBytes.byteOffset, ipcBytes.byteOffset + ipcBytes.byteLength) as ArrayBuffer,
      byteLength: ipcBytes.byteLength, rowCount: appTable.numRows,
      executionTimeMs: Math.round((performance.now() - startTime) * 100) / 100,
    };
  }

  async executeDiagnosticPreset<TRow extends Record<string, unknown> = Record<string, unknown>>(
    preset: DiagnosticPresetQuery
  ): Promise<QueryExecutionResult<TRow>> {
    return this.executeQuery<TRow>(resolveDiagnosticPreset(preset));
  }

  async explainQuery(sql: string, params?: readonly SqlQueryParam[]): Promise<QueryPlanExplanation> {
    const res = await this.executeQuery(`EXPLAIN ${sql}`, params);
    const rawPlan = String(res.rows[0]?.explain_value ?? '');
    const operators = Array.from(new Set(Array.from(rawPlan.matchAll(/│\s+([A-Z_]{3,})\s+│/g), (m) => m[1])));
    const projMatch = rawPlan.match(/Projections?:\s*([^\n│]+)/);
    const filterMatch = rawPlan.match(/Filters?:\s*([^\n│]+)/);
    const scanMatch = rawPlan.match(/(Type:\s*[^\n│]+)/) || rawPlan.match(/(Table:\s*[^\n│]+)/);
    return {
      plan: rawPlan, rawPlan, operators,
      scanDetails: scanMatch ? scanMatch[1].trim() : (operators.find((o) => o.includes('SCAN')) ?? ''),
      projections: projMatch ? projMatch[1].split(',').map((s) => s.trim()) : [],
      filters: filterMatch ? filterMatch[1].split(',').map((s) => s.trim()) : [],
    };
  }

  async resetDatabase(): Promise<void> {
    await this.unregisterTable('safe_list');
    await this.unregisterTable('token_matrix');
    await this.unregisterTable('search_terms');
  }

  async ensureTablesRegistered(records: readonly SearchTermRecord[] | readonly PersistedNegativeKeyword[], force = false): Promise<void> {
    return ensureTablesRegistered(records, force);
  }
}

export async function ensureTablesRegistered(records: readonly SearchTermRecord[] | readonly PersistedNegativeKeyword[], force = false): Promise<void> {
  const conn = await initDuckDB();
  const colNames = new Set(conn.query("SELECT column_name FROM information_schema.columns WHERE table_name = 'search_terms';").toArray().map((r) => String(r.column_name)));
  const required = ['match_type', 'impressions', 'clicks', 'spend_micros', 'conversions', 'revenue_micros', 'cpc_micros', 'is_safe'];
  const hasValidColumns = required.every((c) => colNames.has(c));
  const tmExists = conn.query("SELECT count(*) as cnt FROM information_schema.tables WHERE table_name = 'token_matrix';").toArray()[0]?.cnt;
  const slExists = conn.query("SELECT count(*) as cnt FROM information_schema.tables WHERE table_name = 'safe_list';").toArray()[0]?.cnt;

  if (!force && hasValidColumns && Number(tmExists ?? 0) > 0 && Number(slExists ?? 0) > 0) {
    if (Number(conn.query('SELECT COUNT(*) as cnt FROM search_terms;').toArray()[0]?.cnt ?? 0) === records.length) return;
  }

  const normalized = records.map(normalizeRecordRow);
  await registerArrowTable('search_terms', recordsToArrowIpc(normalized));
  runDdlSync(conn, 'ALTER TABLE search_terms ADD COLUMN IF NOT EXISTS cost DOUBLE; UPDATE search_terms SET cost = CAST(spend_micros AS DOUBLE) / 1000000.0;');
  runDdlSync(conn, SAFE_LIST_VIEW_SQL);

  const tokens = normalized.length > 0 ? new NgramTokenizerEngine().aggregateTokens(normalized) : [];
  await registerArrowTable('token_matrix', tokensToArrowIpc(tokens));
  runDdlSync(conn, 'ALTER TABLE token_matrix ADD COLUMN IF NOT EXISTS token VARCHAR; UPDATE token_matrix SET token = token_text; ALTER TABLE token_matrix ADD COLUMN IF NOT EXISTS wilson_score_upper DOUBLE; UPDATE token_matrix SET wilson_score_upper = wilson_upper_bound;');
}

export const duckDbAdapter = new DuckDbAdapter();
