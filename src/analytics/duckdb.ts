/**
 * Sieve Local DuckDB-Wasm Analytics Engine
 *
 * Provides in-memory SQL analytics over search term data with zero server compute.
 * Zero-copy Arrow IPC table registration and production analytical DDL.
 */
import * as duckdb from '@duckdb/duckdb-wasm/blocking';
import { config } from '../config/env.ts';
import { logger } from '../utils/logger.ts';

export type DuckDbErrorCode =
  | 'QUERY_TIMEOUT'
  | 'DDL_REGISTRATION_FAILED'
  | 'INVALID_TABLE_IDENTIFIER'
  | 'QUERY_EXECUTION_FAILED';

export class DuckDbExecutionError extends Error {
  readonly code: DuckDbErrorCode;
  readonly title: string;
  readonly sqlContext?: string;
  readonly originalError?: unknown;

  constructor(
    message: string,
    title = 'DuckDB Execution Error',
    originalError?: unknown,
    code: DuckDbErrorCode = 'QUERY_EXECUTION_FAILED',
    sqlContext?: string
  ) {
    super(message);
    this.name = 'DuckDbExecutionError';
    this.title = title;
    this.originalError = originalError;
    this.code = code;
    this.sqlContext = sqlContext;
  }
}

export type ArrowVectorArray =
  | Int8Array | Uint8Array | Uint8ClampedArray | Int16Array | Uint16Array
  | Int32Array | Uint32Array | Float32Array | Float64Array | BigInt64Array | BigUint64Array | readonly unknown[];
export interface ArrowChildVectorLike { toArray: () => ArrowVectorArray; }
export interface ArrowResultLike {
  schema?: { fields: ReadonlyArray<{ name: string; type: { toString(): string } }> };
  toArray: () => ReadonlyArray<Record<string, unknown>>;
  getChild?: (name: string) => ArrowChildVectorLike | null;
}
export interface PreparedStatementLike {
  query: (...params: unknown[]) => ArrowResultLike | Promise<ArrowResultLike>;
  close: () => void | Promise<void>;
}
export interface DuckDBConnection {
  query: (query: string) => ArrowResultLike;
  prepare: (query: string) => PreparedStatementLike | Promise<PreparedStatementLike>;
  insertArrowFromIPCStream: (buffer: Uint8Array, options?: { name: string }) => void;
  close: () => void;
}
export interface DuckDBDatabase {
  connect: () => DuckDBConnection;
  instantiate: (callback?: () => void) => Promise<void>;
  terminate?: () => void;
}
export interface DuckDBQueryResult {
  columns: string[];
  rows: Array<Record<string, unknown>>;
  rowCount: number;
  executionTimeMs: number;
}
type DuckdbBlockingExtras = typeof duckdb & { NODE_RUNTIME?: duckdb.DuckDBRuntime; DEFAULT_RUNTIME: duckdb.DuckDBRuntime };

let dbInstance: DuckDBDatabase | null = null;
let connInstance: DuckDBConnection | null = null;
let initPromise: Promise<DuckDBConnection> | null = null;
const TABLE_IDENTIFIER_REGEX = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

export function sanitizeSqlContext(sql: string): string {
  return sql.replace(/\s+/g, ' ').trim().slice(0, 240);
}

export function validateTableName(tableName: string): string {
  if (!TABLE_IDENTIFIER_REGEX.test(tableName)) {
    throw new DuckDbExecutionError(
      `Invalid table identifier: "${tableName}". Alphanumeric and underscores only.`,
      'Invalid Table Identifier', undefined, 'INVALID_TABLE_IDENTIFIER', sanitizeSqlContext(tableName)
    );
  }
  return tableName;
}

function extractResult(arrowResult: ArrowResultLike, elapsed: number): DuckDBQueryResult {
  const columns = arrowResult.schema ? arrowResult.schema.fields.map((f) => f.name) : [];
  const rows = arrowResult.toArray().map((r) => {
    const obj: Record<string, unknown> = {};
    for (const col of columns) {
      const val = r[col];
      obj[col] = typeof val === 'bigint' ? Number(val) : val;
    }
    return obj;
  });
  return { columns, rows, rowCount: rows.length, executionTimeMs: Math.round(elapsed * 100) / 100 };
}

export async function initDuckDB(): Promise<DuckDBConnection> {
  if (connInstance) return connInstance;
  if (initPromise) return initPromise;
  initPromise = (async () => {
    try {
      const mod = duckdb as unknown as DuckdbBlockingExtras;
      let bundle: duckdb.DuckDBBundles;
      let runtime: duckdb.DuckDBRuntime;
      if (typeof process !== 'undefined' && process.versions?.node) {
        const path = await import(/* @vite-ignore */ 'node:path');
        const { fileURLToPath } = await import(/* @vite-ignore */ 'node:url');
        const wasmPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../Public/duckdb-eh.wasm');
        bundle = { mvp: { mainModule: wasmPath, mainWorker: '' }, eh: { mainModule: wasmPath, mainWorker: '' } };
        runtime = mod.NODE_RUNTIME ?? mod.DEFAULT_RUNTIME;
      } else {
        const origin = (typeof self !== 'undefined' && self.location?.origin) || '';
        bundle = {
          eh: { mainModule: origin ? `${origin}/duckdb-eh.wasm` : '/duckdb-eh.wasm', mainWorker: '' },
          mvp: { mainModule: origin ? `${origin}/duckdb-mvp.wasm` : '/duckdb-mvp.wasm', mainWorker: '' },
        };
        runtime = mod.DEFAULT_RUNTIME;
      }
      const created = (await duckdb.createDuckDB(bundle, new duckdb.VoidLogger(), runtime)) as unknown as DuckDBDatabase;
      await created.instantiate();
      const conn = created.connect();
      conn.query(`
        CREATE TABLE IF NOT EXISTS search_terms (
          query VARCHAR, campaign VARCHAR, adgroup VARCHAR, match_type VARCHAR,
          impressions UBIGINT, clicks UBIGINT, spend_micros UBIGINT,
          conversions DOUBLE, revenue_micros UBIGINT, cpc_micros UBIGINT, is_safe BOOLEAN
        );
        CREATE TABLE IF NOT EXISTS token_matrix (
          token_text VARCHAR, occurrences UBIGINT, total_clicks UBIGINT,
          total_spend_micros UBIGINT, conversions DOUBLE, wilson_upper_bound DOUBLE
        );
      `);
      dbInstance = created;
      connInstance = conn;
      return connInstance;
    } catch (err) { logger.error('Failed to initialize DuckDB:', err); throw err; }
    finally { initPromise = null; }
  })();
  return initPromise;
}

async function raceWithTimeout<T>(sql: string, timeoutMs: number, runner: (conn: DuckDBConnection) => Promise<T>): Promise<T> {
  const effectiveMs = Number.isFinite(timeoutMs) && timeoutMs >= 0 ? timeoutMs : config.duckdbTimeoutMs;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new DuckDbExecutionError(`DuckDB query timed out after ${effectiveMs}ms`, 'DuckDB Query Timeout', undefined, 'QUERY_TIMEOUT', sanitizeSqlContext(sql)));
    }, effectiveMs);
  });
  const queryExec = (async () => {
    const startWall = performance.now();
    const conn = await initDuckDB();
    const result = await runner(conn);
    const totalElapsed = performance.now() - startWall;
    if (totalElapsed > effectiveMs) {
      throw new DuckDbExecutionError(`DuckDB query timed out after ${effectiveMs}ms (elapsed ${Math.round(totalElapsed)}ms)`, 'DuckDB Query Timeout', undefined, 'QUERY_TIMEOUT', sanitizeSqlContext(sql));
    }
    return result;
  })();
  try { return await Promise.race([queryExec, timeoutPromise]); }
  finally {
    if (timer !== undefined) clearTimeout(timer);
    queryExec.catch(() => undefined);
  }
}

export async function executeDuckDBSQL(query: string, timeoutMs: number = config.duckdbTimeoutMs): Promise<DuckDBQueryResult> {
  return raceWithTimeout(query, timeoutMs, async (conn) => {
    const startTime = performance.now();
    return extractResult(await conn.query(query), performance.now() - startTime);
  });
}

export const executeDuckDBSQLWithTimeout = executeDuckDBSQL;

export async function executePreparedStatement(sql: string, params: unknown[] = [], timeoutMs: number = config.duckdbTimeoutMs): Promise<DuckDBQueryResult> {
  return raceWithTimeout(sql, timeoutMs, async (conn) => {
    const startTime = performance.now();
    const stmt = await conn.prepare(sql);
    try { return extractResult(await stmt.query(...params), performance.now() - startTime); }
    finally { await stmt.close(); }
  });
}

export function dropRelationIfExists(conn: DuckDBConnection, tableName: string): void {
  const safeName = validateTableName(tableName);
  const rows = conn.query(`SELECT table_type FROM information_schema.tables WHERE table_name = '${safeName}';`).toArray();
  if (rows.length === 0) return;
  const isView = String(rows[0].table_type ?? '').toUpperCase() === 'VIEW';
  conn.query(isView ? `DROP VIEW IF EXISTS ${safeName};` : `DROP TABLE IF EXISTS ${safeName};`);
}

export function bindSearchTermsColumns(conn: DuckDBConnection): void {
  const cols = new Set(conn.query("SELECT column_name FROM information_schema.columns WHERE table_name = 'search_terms';").toArray().map((r) => String(r.column_name)));
  const required: ReadonlyArray<[string, string]> = [
    ['match_type', "ALTER TABLE search_terms ADD COLUMN match_type VARCHAR DEFAULT 'BROAD';"],
    ['impressions', 'ALTER TABLE search_terms ADD COLUMN impressions UBIGINT DEFAULT 0;'],
    ['clicks', 'ALTER TABLE search_terms ADD COLUMN clicks UBIGINT DEFAULT 0;'],
    ['spend_micros', 'ALTER TABLE search_terms ADD COLUMN spend_micros UBIGINT DEFAULT 0;'],
    ['conversions', 'ALTER TABLE search_terms ADD COLUMN conversions DOUBLE DEFAULT 0;'],
    ['revenue_micros', 'ALTER TABLE search_terms ADD COLUMN revenue_micros UBIGINT DEFAULT 0;'],
    ['cpc_micros', 'ALTER TABLE search_terms ADD COLUMN cpc_micros UBIGINT DEFAULT 0;'],
    ['is_safe', 'ALTER TABLE search_terms ADD COLUMN is_safe BOOLEAN DEFAULT true;'],
    ['cost', 'ALTER TABLE search_terms ADD COLUMN cost DOUBLE DEFAULT 0.0;'],
  ];
  for (const [col, ddl] of required) if (!cols.has(col)) { conn.query(ddl); cols.add(col); }
  conn.query('UPDATE search_terms SET spend_micros = CAST(round(cost * 1000000) AS UBIGINT) WHERE (spend_micros = 0 OR spend_micros IS NULL) AND cost IS NOT NULL AND cost > 0;');
  conn.query('UPDATE search_terms SET cost = CAST(spend_micros AS DOUBLE) / 1000000.0 WHERE (cost = 0 OR cost IS NULL) AND spend_micros IS NOT NULL AND spend_micros > 0;');
  conn.query('UPDATE search_terms SET cpc_micros = CAST(round(spend_micros / nullif(clicks, 0)) AS UBIGINT) WHERE (cpc_micros = 0 OR cpc_micros IS NULL) AND spend_micros > 0;');
  if (cols.has('has_collision')) conn.query('UPDATE search_terms SET is_safe = NOT has_collision WHERE has_collision IS NOT NULL;');
}

export async function registerArrowTable(tableName: string, ipcBuffer: Uint8Array | ArrayBuffer): Promise<void> {
  const safeName = validateTableName(tableName);
  const conn = await initDuckDB();
  try {
    dropRelationIfExists(conn, safeName);
    conn.insertArrowFromIPCStream(ipcBuffer instanceof Uint8Array ? ipcBuffer : new Uint8Array(ipcBuffer), { name: safeName });
    if (safeName === 'search_terms') bindSearchTermsColumns(conn);
  } catch (err) {
    if (err instanceof DuckDbExecutionError) throw err;
    throw new DuckDbExecutionError(`Failed to register Arrow IPC table "${safeName}": ${err instanceof Error ? err.message : String(err)}`, 'DDL Registration Failed', err, 'DDL_REGISTRATION_FAILED', `REGISTER ARROW TABLE ${safeName}`);
  }
}

export const registerSearchTermsTable = (buf: Uint8Array | ArrayBuffer) => registerArrowTable('search_terms', buf);
export const registerTokenMatrixTable = (buf: Uint8Array | ArrayBuffer) => registerArrowTable('token_matrix', buf);

export async function dropTable(tableName: string = 'search_terms'): Promise<void> {
  const safeName = validateTableName(tableName);
  if (!connInstance) return;
  try { dropRelationIfExists(connInstance, safeName); connInstance.query('CHECKPOINT;'); }
  catch (err) { throw new DuckDbExecutionError(`Failed to drop DuckDB relation "${safeName}": ${err instanceof Error ? err.message : String(err)}`, 'DDL Registration Failed', err, 'DDL_REGISTRATION_FAILED', `DROP RELATION ${safeName}`); }
}

export const resetDuckDB = (tableName = 'search_terms') => dropTable(tableName);
export async function closeDuckDB(): Promise<void> {
  if (connInstance) { try { connInstance.close(); } catch (err) { logger.warn('DuckDB close connection warning:', err); } connInstance = null; }
  if (dbInstance) { try { dbInstance.terminate?.(); } catch (err) { logger.warn('DuckDB terminate warning:', err); } dbInstance = null; }
}
export { ensureTablesRegistered } from './duckdb_adapter.ts';
