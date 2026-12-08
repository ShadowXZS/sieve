/**
 * SIEVE Zero-PII Local Diagnostic Telemetry & Ring-Buffer
 * Non-blocking, zero-egress in-memory circular diagnostic buffer (`maxEntries = 200`).
 * Strictly scrubs PII, search queries, campaign names, SQL literals, and file paths.
 */
import { containsPii, scrubPiiText } from '../crypto/pii_scrubber.ts';
export const MAX_TELEMETRY_ENTRIES = 200;
export const SIEVE_ERROR_CODES = [
  'SIEVE_WASM_INIT_ERR',
  'SIEVE_INGEST_QUOTA_ERR',
  'SIEVE_CSV_CORRUPT_ERR',
  'SIEVE_WORKER_CRASH_ERR',
  'SIEVE_DUCKDB_TIMEOUT_ERR',
  'SIEVE_AIRGAP_BLOCK_ERR',
] as const;
export type SieveErrorCode = (typeof SIEVE_ERROR_CODES)[number];
export type SievePipelineStage =
  | 'wasm_init' | 'ingest_validate' | 'ingest_chunk' | 'wasm_aggregate'
  | 'worker_ipc' | 'duckdb_query' | 'airgap_guard' | 'export';
export type SieveTelemetryEventKind = 'STAGE_TIMING' | 'ERROR_EVENT' | 'AGGREGATE_METRIC' | 'SECURITY_BLOCK';

export interface SieveAggregateCounts {
  readonly rowsEvaluated?: number; readonly uniqueQueries?: number; readonly bytesProcessed?: number;
  readonly chunksProcessed?: number; readonly blockedCount?: number; readonly piiRedactedCount?: number;
}
export type SieveTelemetryAttributes = Readonly<Record<string, string | number | boolean>>;
export interface SieveTelemetryRecord {
  readonly seq: number; readonly timestampMs: number; readonly kind: SieveTelemetryEventKind;
  readonly stage: SievePipelineStage; readonly durationMs?: number; readonly errorCode?: SieveErrorCode;
  readonly message?: string; readonly counts?: SieveAggregateCounts; readonly attributes?: SieveTelemetryAttributes;
  readonly sessionRef?: string; readonly traceId?: string; readonly spanId?: string;
}
export interface SieveTelemetrySnapshot {
  readonly maxEntries: number; readonly size: number; readonly totalRecorded: number; readonly evictedCount: number;
  readonly errorCounts: Readonly<Record<SieveErrorCode, number>>; readonly entries: readonly SieveTelemetryRecord[];
}
export interface SieveTelemetryErrorOptions {
  readonly stage?: SievePipelineStage; readonly durationMs?: number; readonly counts?: SieveAggregateCounts;
  readonly attributes?: SieveTelemetryAttributes; readonly sessionRef?: string;
  readonly traceId?: string; readonly spanId?: string;
}
export interface SieveTraceSpan {
  readonly traceId: string; readonly spanId: string; readonly stage: SievePipelineStage;
  readonly end: (counts?: SieveAggregateCounts, error?: unknown) => SieveTelemetryRecord;
}
export type SieveTelemetryListener = (record: Readonly<SieveTelemetryRecord>) => void;
const COUNT_KEYS = ['rowsEvaluated', 'uniqueQueries', 'bytesProcessed', 'chunksProcessed', 'blockedCount', 'piiRedactedCount'] as const;
const SENSITIVE_ATTR_KEY_RE = /(?:query|term|keyword|campaign|adgroup|file|path|email|phone|card|ssn|ip|secret|token|password|passwd|sql|url|address)/i;
const LABELED_FIELD_RE = /\b(query|rawQuery|normalizedQuery|search_term|searchTerm|keyword|term|campaign|campaignName|ad_group|adGroup|adGroupName)\s*([:=])\s*(?:"[^"]*"|'[^']*'|[^\s,;}\]]+)/gi;
const SAFE_SQL_IDENTIFIERS = new Set(['search_terms', 'token_matrix', 'safe_list']);
const roundMs = (v?: number): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.round(v * 100) / 100) : undefined;

function sanitizeCounts(counts?: SieveAggregateCounts): SieveAggregateCounts | undefined {
  if (!counts) return undefined;
  const out: Record<string, number> = {};
  for (const key of COUNT_KEYS) {
    const val = counts[key];
    if (typeof val === 'number' && Number.isFinite(val)) out[key] = Math.max(0, Math.round(val));
  }
  return Object.keys(out).length > 0 ? Object.freeze(out as SieveAggregateCounts) : undefined;
}

function sanitizeAttributes(attrs?: SieveTelemetryAttributes): SieveTelemetryAttributes | undefined {
  if (!attrs) return undefined;
  const clean: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(attrs)) {
    if (SENSITIVE_ATTR_KEY_RE.test(k)) clean[k] = '[REDACTED]';
    else if (typeof v === 'string') clean[k] = scrubTelemetryText(v);
    else if (typeof v === 'number') clean[k] = Number.isFinite(v) ? v : 0;
    else if (typeof v === 'boolean') clean[k] = v;
  }
  return Object.keys(clean).length > 0 ? Object.freeze(clean) : undefined;
}

export function scrubTelemetryText(raw: string): string {
  if (!raw || typeof raw !== 'string') return '';
  let text = raw
    .replace(/\b((?:https?|wss?):\/\/)[^@\s"'<>]+@/gi, '$1[REDACTED_AUTH]@')
    .replace(/\b((?:https?|wss?):\/\/[^\s"'<>?#]+)[?#][^\s"'<>)]*/gi, '$1')
    .replace(/\bdata:[^\s"'<>)]+/gi, 'data:[REDACTED]')
    .replace(/\bblob:[^\s"'<>)]+/gi, 'blob:[REDACTED]')
    .replace(/\bfile:\/\/[^\s"'<>)]+/gi, '[REDACTED_PATH]')
    .replace(/(?:[A-Za-z]:\\|\\\\)[^\s"'<>)]+/g, '[REDACTED_PATH]')
    .replace(/(^|[\s"'(=:])(\/(?!\/)[^\s"'<>)]+\/[^\s"'<>)]+)/g, '$1[REDACTED_PATH]')
    .replace(/[^\s"'<>:/\\]+\.(?:csv|tsv|sievevault)\b/gi, '[REDACTED_FILE]')
    .replace(LABELED_FIELD_RE, '$1$2[REDACTED_VALUE]')
    .replace(/\b(?:bearer|token|api[_-]?key|secret)\s+[A-Za-z0-9_\-.~+/=]{12,}\b/gi, '[REDACTED_SECRET]')
    .replace(/\bsk_(?:live|test)_[A-Za-z0-9_]{8,}\b/gi, '[REDACTED_SECRET]')
    .replace(/'(?:[^'\\]|\\.)*'/g, "'[REDACTED_SQL]'")
    .replace(/"([^"]*)"/g, (_m, inner: string) =>
      SAFE_SQL_IDENTIFIERS.has(inner) || /^\[REDACTED(?:_[A-Z]+)?\]$/.test(inner) ? `"${inner}"` : '"[REDACTED_TEXT]"'
    );
  text = scrubPiiText(text, { mode: 'labeled' }).scrubbedText.replace(/\s+/g, ' ').trim();
  const secondPass = scrubPiiText(text, { mode: 'labeled' }).scrubbedText.slice(0, 240);
  return containsPii(secondPass) ? '[REDACTED_TELEMETRY_MESSAGE]' : secondPass;
}

function readErrorProps(err: unknown): { name: string; code: string; message: string } {
  if (err instanceof Error) {
    const rec = err as Error & { code?: unknown; sqlContext?: unknown };
    const code = typeof rec.code === 'string' ? rec.code : '';
    const sqlCtx = typeof rec.sqlContext === 'string' ? ` (${rec.sqlContext})` : '';
    return { name: err.name, code, message: `${err.message}${sqlCtx}` };
  }
  if (typeof err === 'object' && err !== null) {
    const rec = err as { name?: unknown; code?: unknown; message?: unknown };
    return {
      name: typeof rec.name === 'string' ? rec.name : '',
      code: typeof rec.code === 'string' ? rec.code : '',
      message: typeof rec.message === 'string' ? rec.message : String(err),
    };
  }
  return { name: '', code: '', message: String(err ?? '') };
}

export function classifySieveError(err: unknown, fallback: SieveErrorCode = 'SIEVE_WORKER_CRASH_ERR'): SieveErrorCode {
  const { name, code, message } = readErrorProps(err);
  if ((SIEVE_ERROR_CODES as readonly string[]).includes(code)) return code as SieveErrorCode;
  if (code === 'QUERY_TIMEOUT' || /query timed out|QUERY_TIMEOUT/i.test(message)) return 'SIEVE_DUCKDB_TIMEOUT_ERR';
  if (code === 'PAYLOAD_TOO_LARGE' || name === 'QuotaExceededError' || /exceeds maximum ingest limit|VITE_MAX_INGEST_MB|QuotaExceededError/i.test(message)) {
    return 'SIEVE_INGEST_QUOTA_ERR';
  }
  if (code === 'WASM_INIT_ERROR' || code === 'WASM_ALLOC_ERROR' || /WebAssembly init|Corrupt or truncated WebAssembly|WASM missing export|WASM_INIT|WASM_ALLOC/i.test(message)) {
    return 'SIEVE_WASM_INIT_ERR';
  }
  if (code === 'PARSE_ERROR' || code === 'EMPTY_FILE' || code === 'INVALID_SCHEMA' || /PARSE_ERROR|Corrupted binary payload|Invalid CSV|No valid search term/i.test(message)) {
    return 'SIEVE_CSV_CORRUPT_ERR';
  }
  if (/Zero-Telemetry policy blocked|Air-Gap Zero-Telemetry policy blocked|AIRGAP/i.test(message)) return 'SIEVE_AIRGAP_BLOCK_ERR';
  if (code === 'WORKER_ERROR' || name === 'WorkerExecutionError' || /WorkerSlot|terminated|deserialization error|crashed|SieveWorkerPool/i.test(message)) {
    return 'SIEVE_WORKER_CRASH_ERR';
  }
  return fallback;
}

const createEmptyErrorCounts = (): Record<SieveErrorCode, number> => ({
  SIEVE_WASM_INIT_ERR: 0, SIEVE_INGEST_QUOTA_ERR: 0, SIEVE_CSV_CORRUPT_ERR: 0,
  SIEVE_WORKER_CRASH_ERR: 0, SIEVE_DUCKDB_TIMEOUT_ERR: 0, SIEVE_AIRGAP_BLOCK_ERR: 0,
});

function tryPerfMark(name: string): void {
  try { globalThis.performance?.mark?.(name); } catch { /* noop in restricted runtimes */ }
}

export class SieveTelemetryRingBuffer {
  private readonly maxEntries: number;
  private readonly slots: Array<SieveTelemetryRecord | undefined>;
  private readonly errorCounts: Record<SieveErrorCode, number> = createEmptyErrorCounts();
  private readonly listeners = new Set<SieveTelemetryListener>();
  private writeIndex = 0;
  private count = 0;
  private sequence = 0;
  private evictedCount = 0;

  constructor(maxEntries: number = MAX_TELEMETRY_ENTRIES) {
    this.maxEntries = Number.isFinite(maxEntries) && maxEntries >= 1 ? Math.floor(maxEntries) : MAX_TELEMETRY_ENTRIES;
    this.slots = new Array<SieveTelemetryRecord | undefined>(this.maxEntries);
  }

  private push(input: Omit<SieveTelemetryRecord, 'seq' | 'timestampMs'>): SieveTelemetryRecord {
    const seq = ++this.sequence;
    const record: SieveTelemetryRecord = Object.freeze({
      seq, timestampMs: Date.now(), kind: input.kind, stage: input.stage,
      ...(input.durationMs !== undefined ? { durationMs: input.durationMs } : {}),
      ...(input.errorCode !== undefined ? { errorCode: input.errorCode } : {}),
      ...(input.message !== undefined ? { message: input.message } : {}),
      ...(input.counts !== undefined ? { counts: input.counts } : {}),
      ...(input.attributes !== undefined ? { attributes: input.attributes } : {}),
      ...(input.sessionRef ? { sessionRef: scrubTelemetryText(input.sessionRef).slice(0, 48) } : {}),
      ...(input.traceId ? { traceId: input.traceId } : {}),
      ...(input.spanId ? { spanId: input.spanId } : {}),
    });
    if (this.count === this.maxEntries) this.evictedCount++;
    else this.count++;
    this.slots[this.writeIndex] = record;
    this.writeIndex = (this.writeIndex + 1) % this.maxEntries;
    for (const listener of this.listeners) {
      try { listener(record); } catch { /* non-blocking fire-and-forget isolation */ }
    }
    return record;
  }

  public recordStageTiming(stage: SievePipelineStage, durationMs: number, counts?: SieveAggregateCounts, sessionRef?: string): SieveTelemetryRecord {
    return this.push({ kind: 'STAGE_TIMING', stage, durationMs: roundMs(durationMs), counts: sanitizeCounts(counts), sessionRef });
  }
  public recordAggregate(stage: SievePipelineStage, counts: SieveAggregateCounts, durationMs?: number, sessionRef?: string): SieveTelemetryRecord {
    return this.push({ kind: 'AGGREGATE_METRIC', stage, durationMs: roundMs(durationMs), counts: sanitizeCounts(counts), sessionRef });
  }
  public recordError(errorCode: SieveErrorCode, errorOrMessage: unknown, options: SieveTelemetryErrorOptions = {}): SieveTelemetryRecord {
    this.errorCounts[errorCode]++;
    const stage = options.stage ?? (errorCode === 'SIEVE_AIRGAP_BLOCK_ERR' ? 'airgap_guard' : errorCode === 'SIEVE_DUCKDB_TIMEOUT_ERR' ? 'duckdb_query' : 'worker_ipc');
    return this.push({
      kind: errorCode === 'SIEVE_AIRGAP_BLOCK_ERR' ? 'SECURITY_BLOCK' : 'ERROR_EVENT', stage, errorCode,
      message: scrubTelemetryText(readErrorProps(errorOrMessage).message) || errorCode,
      durationMs: roundMs(options.durationMs), counts: sanitizeCounts(options.counts),
      attributes: sanitizeAttributes(options.attributes), sessionRef: options.sessionRef,
      traceId: options.traceId, spanId: options.spanId,
    });
  }
  public recordCapturedException(err: unknown, options: SieveTelemetryErrorOptions = {}): SieveTelemetryRecord {
    return this.recordError(classifySieveError(err), err, options);
  }
  public startSpan(stage: SievePipelineStage, sessionRef?: string): SieveTraceSpan {
    const startNow = typeof globalThis.performance?.now === 'function' ? globalThis.performance.now() : Date.now();
    const traceId = `tr_${this.sequence + 1}_${Math.round(startNow * 100)}`;
    const spanId = `sp_${stage}_${this.sequence + 1}`;
    tryPerfMark(`sieve:${spanId}:start`);
    return {
      traceId, spanId, stage,
      end: (counts?: SieveAggregateCounts, error?: unknown): SieveTelemetryRecord => {
        const endNow = typeof globalThis.performance?.now === 'function' ? globalThis.performance.now() : Date.now();
        tryPerfMark(`sieve:${spanId}:end`);
        const durationMs = Math.max(0, endNow - startNow);
        if (error !== undefined) return this.recordCapturedException(error, { stage, durationMs, counts, sessionRef, traceId, spanId });
        return this.push({ kind: 'STAGE_TIMING', stage, durationMs: roundMs(durationMs), counts: sanitizeCounts(counts), sessionRef, traceId, spanId });
      },
    };
  }
  public addTeeListener(listener: SieveTelemetryListener): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }
  public getEntries(): readonly SieveTelemetryRecord[] {
    if (this.count === 0) return [];
    if (this.count < this.maxEntries) return this.slots.slice(0, this.count) as SieveTelemetryRecord[];
    return [...this.slots.slice(this.writeIndex), ...this.slots.slice(0, this.writeIndex)] as SieveTelemetryRecord[];
  }
  public getErrorCounts(): Readonly<Record<SieveErrorCode, number>> { return { ...this.errorCounts }; }
  public getSize(): number { return this.count; }
  public getMaxEntries(): number { return this.maxEntries; }
  public getEvictedCount(): number { return this.evictedCount; }
  public getSnapshot(): SieveTelemetrySnapshot {
    return Object.freeze({
      maxEntries: this.maxEntries, size: this.count, totalRecorded: this.sequence,
      evictedCount: this.evictedCount, errorCounts: this.getErrorCounts(), entries: this.getEntries(),
    });
  }
  public clear(): void {
    this.slots.fill(undefined);
    this.writeIndex = 0; this.count = 0; this.sequence = 0; this.evictedCount = 0;
    Object.assign(this.errorCounts, createEmptyErrorCounts());
  }
}
export const sieveTelemetry = new SieveTelemetryRingBuffer(MAX_TELEMETRY_ENTRIES);
export const recordTelemetryError = (code: SieveErrorCode, err: unknown, opts?: SieveTelemetryErrorOptions) => sieveTelemetry.recordError(code, err, opts);
export const recordStageTiming = (stage: SievePipelineStage, durationMs: number, counts?: SieveAggregateCounts, sessionRef?: string) => sieveTelemetry.recordStageTiming(stage, durationMs, counts, sessionRef);
export const startTelemetrySpan = (stage: SievePipelineStage, sessionRef?: string) => sieveTelemetry.startSpan(stage, sessionRef);
export const getTelemetrySnapshot = (): SieveTelemetrySnapshot => sieveTelemetry.getSnapshot();
