/**
 * SIEVE Web Worker Core: SieveWasmBridge + SieveStreamingSession execution,
 * pinned sessionId streaming, Arrow IPC transferables, exhaustive 1:1 WorkerCommand handling.
 */
import * as arrow from 'apache-arrow';
import { SieveWasmBridge, SieveStreamingSession, NegativeMatchMode, parseColumnarBuffer, type ParsedColumnarBuffer, type QueryRecordJson } from '../sieve.ts';
import { getResponseTransferables, type WorkerCommand, type WorkerResponse, type PersistedNegativeKeyword, type NegativeCollisionResult, type MetricAggregateRecord } from './protocol.ts';
import type { CollisionMatchMode, CurrencyMicros } from '../domain/types/index.ts';

export interface WorkerCandidate {
  readonly keyword: string; readonly matchType: 'broad' | 'phrase' | 'exact'; readonly confidenceScore: number;
  readonly marginalWaste: number; readonly hasCollision: boolean; readonly clicks: number; readonly cost: number; readonly conversions?: number;
}
interface CachedRow extends WorkerCandidate { readonly conversions: number; }
interface SessionEntry { session: SieveStreamingSession; finalized: boolean; bytesIngested: number; cachedRows: CachedRow[]; }
interface IngestOpts {
  rawBuf: ArrayBuffer; isFinal: boolean; chunkIndex?: number; targetCPA?: number; minClicks?: number; minConf?: number;
  mode: 'chunk' | 'parse_ingest' | 'parse'; cmd: WorkerCommand; emit?: (msg: WorkerResponse) => void;
}
const UTF8_DECODER = new TextDecoder();

function resolveDefaultWasmSource(): Uint8Array | string {
  if (typeof process !== 'undefined' && process.versions?.node) {
    const fs = process.getBuiltinModule('node:fs'), path = process.getBuiltinModule('node:path'), url = process.getBuiltinModule('node:url');
    const dir = path.dirname(url.fileURLToPath(import.meta.url));
    const canonical = path.resolve(dir, '../../Public/sieve_core_bg.wasm'), fallback = path.resolve(dir, '../../crates/sieve_core/pkg/sieve_core_bg.wasm');
    return new Uint8Array(fs.readFileSync(fs.existsSync(canonical) ? canonical : fallback));
  }
  const origin = typeof globalThis !== 'undefined' ? globalThis.location?.origin : undefined;
  return origin && origin !== 'null' ? new URL('/sieve_core_bg.wasm', origin).href : '/sieve_core_bg.wasm';
}

function validateChunkBytes(u8: Uint8Array, isFirst: boolean): void {
  if (isFirst && u8.byteLength < 8) throw new Error('PARSE_ERROR: Invalid CSV structure or corrupted binary payload (< 8 bytes)');
  if (!isFirst || u8.byteLength < 2 || (u8[0] === 0xff && u8[1] === 0xfe) || (u8[0] === 0xfe && u8[1] === 0xff)) return;
  const start = u8.length >= 3 && u8[0] === 0xef && u8[1] === 0xbb && u8[2] === 0xbf ? 3 : 0;
  let printable = 0, nonPrintable = 0;
  for (let i = start; i < Math.min(u8.length, 64 + start); i++) {
    const b = u8[i];
    if (b === 9 || b === 10 || b === 13 || (b >= 32 && b <= 126) || b >= 160) printable++;
    else if (b < 32 || b === 127) nonPrintable++;
  }
  if (!printable || nonPrintable > 2) throw new Error('PARSE_ERROR: Corrupted binary payload or invalid CSV structure');
}

function buildArrowIpc(col: ParsedColumnarBuffer): Uint8Array {
  const n = col.rowCount;
  if (n === 0) {
    return arrow.tableToIPC(new arrow.Table({
      query: arrow.vectorFromArray([] as string[], new arrow.Utf8()), campaign: arrow.vectorFromArray([] as string[], new arrow.Utf8()),
      adgroup: arrow.vectorFromArray([] as string[], new arrow.Utf8()), clicks: arrow.makeVector(new Float64Array(0)),
      cost: arrow.makeVector(new Float64Array(0)), conversions: arrow.makeVector(new Float64Array(0)),
      has_collision: arrow.vectorFromArray([] as boolean[], new arrow.Bool()),
    }), 'stream');
  }
  const clicks = new Float64Array(n), cost = new Float64Array(n), hasCollision = new Array<boolean>(n);
  for (let i = 0; i < n; i++) { clicks[i] = Number(col.clicks[i]); cost[i] = Number(col.costMicros[i]) / 1_000_000; hasCollision[i] = col.hasCollision[i] !== 0; }
  const strVec = (data: Uint8Array, valueOffsets: Int32Array) => arrow.makeVector({ type: new arrow.Utf8(), offset: 0, length: n, nullCount: 0, data, valueOffsets });
  return arrow.tableToIPC(new arrow.Table({
    query: strVec(col.queryData, col.queryOffsets), campaign: strVec(col.campaignData, col.campaignOffsets),
    adgroup: strVec(col.adgroupData, col.adgroupOffsets), clicks: arrow.makeVector(clicks),
    cost: arrow.makeVector(cost), conversions: arrow.makeVector(col.conversions), has_collision: arrow.vectorFromArray(hasCollision, new arrow.Bool()),
  }), 'stream');
}

function buildRowsFromColumnar(bridge: SieveWasmBridge, col: ParsedColumnarBuffer, targetCpa: number, queryRecords: QueryRecordJson[]): { rows: CachedRow[]; keywords: PersistedNegativeKeyword[] } {
  const n = col.rowCount, now = Date.now(), rows = new Array<CachedRow>(n), keywords = new Array<PersistedNegativeKeyword>(n);
  bridge.withBuffer(16, (outPtr) => {
    for (let i = 0; i < n; i++) {
      const keyword = UTF8_DECODER.decode(col.queryData.subarray(col.queryOffsets[i], col.queryOffsets[i + 1]));
      const campaign = UTF8_DECODER.decode(col.campaignData.subarray(col.campaignOffsets[i], col.campaignOffsets[i + 1]));
      const clicks = Number(col.clicks[i]), cost = Number(col.costMicros[i]) / 1_000_000, conversions = col.conversions[i];
      const marginalWaste = conversions <= 0 ? cost : Math.max(0, cost - conversions * targetCpa);
      let confidenceScore = 0.7;
      if (clicks > 0) {
        bridge.wasm.stats_calculate_wilson_score(BigInt(clicks), BigInt(Math.max(0, Math.round(conversions))), 1.95996, outPtr);
        confidenceScore = Math.min(0.99, Math.max(0.5, Math.round((1 - new Float64Array(bridge.memoryBuffer, outPtr, 2)[1]) * 100) / 100));
      }
      const hasCollision = col.hasCollision[i] !== 0 || conversions > 0, qRec = queryRecords[i];
      const revMicros = qRec ? qRec.revenue_micros : 0, occ = qRec ? qRec.occurrence_count : 1;
      rows[i] = { keyword, matchType: 'broad', confidenceScore, marginalWaste, hasCollision, clicks, cost, conversions };
      keywords[i] = { id: `kw_${i}`, sha256Hash: `h_${i}`, keyword, matchType: 'broad', confidenceScore, marginalWaste, hasCollision, clicks, cost, conversions, occurrenceCount: occ, firstSeenCampaign: campaign, createdAt: now, ...(revMicros ? { revenue: revMicros / 1_000_000, revenueMicros: revMicros } : {}) } as PersistedNegativeKeyword;
    }
  });
  return { rows, keywords };
}

export class SieveWorkerCore {
  public workerId: number;
  private bridge: SieveWasmBridge | null = null;
  private initPromise: Promise<SieveWasmBridge> | null = null;
  private sessions = new Map<string, SessionEntry>();
  private activeSessionId = '__default__';
  private pendingDuckDbIpc: Uint8Array | null = null;
  private duckDbUsed = false;

  constructor(workerId: number = 0) { this.workerId = workerId; }

  public async init(wasmSource?: ArrayBuffer | Uint8Array | string): Promise<SieveWasmBridge> {
    if (this.bridge && !wasmSource) return this.bridge;
    if (!wasmSource && this.initPromise) return this.initPromise;
    this.initPromise = SieveWasmBridge.init(wasmSource ?? resolveDefaultWasmSource()).then((b) => (this.bridge = b));
    try { return await this.initPromise; }
    catch (err) { this.initPromise = null; throw err; }
  }

  public cleanup(sessionId?: string): void {
    if (sessionId) { this.sessions.get(sessionId)?.session.destroy(); this.sessions.delete(sessionId); return; }
    for (const entry of this.sessions.values()) entry.session.destroy();
    this.sessions.clear();
    this.pendingDuckDbIpc = null;
    if (this.duckDbUsed) import('../analytics/duckdb.ts').then((d) => d.dropTable('search_terms')).catch(() => {});
  }

  private getEntry(bridge: SieveWasmBridge, sid: string): SessionEntry {
    let entry = this.sessions.get(sid);
    if (!entry || entry.session.isDestroyed) { entry = { session: bridge.createSession(), finalized: false, bytesIngested: 0, cachedRows: [] }; this.sessions.set(sid, entry); }
    this.activeSessionId = sid;
    return entry;
  }

  private pack(response: WorkerResponse): { response: WorkerResponse; transferables: Transferable[] } {
    return { response, transferables: getResponseTransferables(response) };
  }

  public async handleCommand(cmd: WorkerCommand, emit?: (msg: WorkerResponse) => void): Promise<{ response: WorkerResponse; transferables: Transferable[] }> {
    try {
      const cmdExtra = cmd as WorkerCommand & { wasmUrl?: string };
      const bridge = await this.init(cmd.type === 'INIT_WASM' ? (cmd.wasmBuffer ?? cmdExtra.wasmUrl) : undefined);
      const sid = cmd.sessionId ? String(cmd.sessionId) : this.activeSessionId, base = { requestId: cmd.requestId, sessionId: cmd.sessionId, workerId: this.workerId };
      switch (cmd.type) {
        case 'INIT_WASM': return this.pack({ ...base, type: 'INIT_WASM_SUCCESS' });
        case 'INGEST_CSV_CHUNK': return await this.ingest(bridge, sid, { rawBuf: cmd.chunkBuffer, isFinal: cmd.isFinal, chunkIndex: cmd.chunkIndex, targetCPA: cmd.targetCPA, mode: 'chunk', cmd, emit });
        case 'INGEST_FILE': return await this.ingest(bridge, sid, { rawBuf: cmd.payload.fileBuffer, isFinal: true, chunkIndex: 0, targetCPA: cmd.targetCPA, mode: 'chunk', cmd, emit });
        case 'PARSE_AND_INGEST': return await this.ingest(bridge, sid, { rawBuf: cmd.buffer, isFinal: true, chunkIndex: 0, targetCPA: cmd.targetCPA, minClicks: cmd.minClicks, minConf: cmd.confidenceThreshold, mode: 'parse_ingest', cmd, emit });
        case 'PARSE_REQUEST': return await this.ingest(bridge, sid, { rawBuf: cmd.buffer, isFinal: true, chunkIndex: 0, targetCPA: cmd.targetCPA, mode: 'parse', cmd, emit });
        case 'REFILTER_THRESHOLDS': return this.pack(this.refilter(sid, cmd));
        case 'DETECT_PLATFORM_SCHEMA': return this.pack({ ...base, type: 'DETECT_PLATFORM_SCHEMA_RESULT', schema: bridge.detectSchema(new Uint8Array(cmd.headerBuffer)) });
        case 'EXPORT_NGRAM_METRICS': {
          const metrics: MetricAggregateRecord[] = this.getEntry(bridge, sid).session.exportNgramMetrics(cmd.n).map((m) => ({ token: m.token, clicks: m.clicks, impressions: 0, cost: m.cost, conversions: m.conversions, conversion_value: 0 }));
          return this.pack({ ...base, type: 'EXPORT_NGRAM_METRICS_RESULT', n: cmd.n, metrics });
        }
        case 'GET_REPORTING_GAP': return this.pack({ ...base, type: 'GET_REPORTING_GAP_RESULT', gap: this.getEntry(bridge, sid).session.getReportingGap() });
        case 'DETECT_AUCTION_COLLISIONS': return this.pack({ ...base, type: 'DETECT_AUCTION_COLLISIONS_RESULT', collisions: this.getEntry(bridge, sid).session.detectAuctionCollisions() });
        case 'DETECT_PMAX_CANNIBALIZATION': return this.pack({ ...base, type: 'DETECT_PMAX_CANNIBALIZATION_RESULT', cannibalizations: this.getEntry(bridge, sid).session.detectPmaxCannibalization() });
        case 'GUARD_ADD_SAFE_TERMS': { const s = this.getEntry(bridge, sid).session; for (const x of cmd.safeTerms) s.addSafeTerm(x.term, x.conversions); return this.pack({ ...base, type: 'GUARD_ADD_SAFE_TERMS_SUCCESS', count: cmd.safeTerms.length }); }
        case 'GUARD_EVALUATE_CANDIDATES': return this.pack(this.evaluateGuard(bridge, sid, cmd));
        case 'CALCULATE_WILSON_SCORE': return this.pack({ ...base, type: 'CALCULATE_WILSON_SCORE_RESULT', bounds: bridge.calculateWilsonScore(cmd.trials, cmd.successes, cmd.z) });
        case 'CALCULATE_BETA_CONFIDENCE': { const p = bridge.calculateBetaPosterior(cmd.trials, cmd.successes, cmd.priorAlpha, cmd.priorBeta); return this.pack({ ...base, type: 'CALCULATE_BETA_CONFIDENCE_RESULT', posterior: p, probabilityBelowThreshold: bridge.betaCdf(p.alpha, p.beta, cmd.thresholdRate) }); }
        case 'CALCULATE_CPA_DRAG': { const c = bridge.calculateCpaDrag(cmd.cost, cmd.conversions, cmd.targetCPA); return this.pack({ ...base, type: 'CALCULATE_CPA_DRAG_RESULT', cpaMetrics: { realizedCPA: c.realizedCpa, marginalDrag: c.marginalDrag, wasteRatio: c.wasteRatio } }); }
        case 'AGGREGATE_FRAGMENTED_LONG_TAIL': return this.pack({ ...base, type: 'AGGREGATE_FRAGMENTED_LONG_TAIL_RESULT', result: { ...this.getEntry(bridge, sid).session.exportLongTail(cmd.targetCPA ?? 50), stopwords_excluded: true, max_sub_click_threshold: 2 } });
        case 'DETECT_MATCH_TYPE_DILUTION': return this.pack({ ...base, type: 'DETECT_MATCH_TYPE_DILUTION_RESULT', result: this.getEntry(bridge, sid).session.exportDilution() });
        case 'ADD_EXACT_BENCHMARKS': { const s = this.getEntry(bridge, sid).session; for (const b of cmd.benchmarks) s.addExactBenchmark(b.query, b.cpc); return this.pack({ ...base, type: 'ADD_EXACT_BENCHMARKS_SUCCESS', count: cmd.benchmarks.length }); }
        case 'RESET_ENGINE': this.cleanup(cmd.sessionId ? String(cmd.sessionId) : undefined); return this.pack({ ...base, type: 'RESET_ENGINE_SUCCESS' });
        case 'EXECUTE_SQL_QUERY':
        case 'RUN_QUERY': {
          this.duckDbUsed = true; const duck = await import('../analytics/duckdb.ts');
          if (this.pendingDuckDbIpc) { await duck.registerSearchTermsTable(this.pendingDuckDbIpc); this.pendingDuckDbIpc = null; }
          const res = await duck.executeDuckDBSQL(cmd.query);
          return this.pack({ ...base, type: cmd.type === 'EXECUTE_SQL_QUERY' ? 'EXECUTE_SQL_QUERY_RESULT' : 'RUN_QUERY_RESULT', columns: res.columns, rows: res.rows, rowCount: res.rowCount, executionTimeMs: res.executionTimeMs });
        }
        case 'UNLINK_TABLES': this.pendingDuckDbIpc = null; if (this.duckDbUsed) await (await import('../analytics/duckdb.ts')).dropTable('search_terms'); return this.pack({ ...base, type: 'UNLINK_TABLES_SUCCESS' });
        default: { const _exhaustive: never = cmd; throw new Error(`Unsupported command: ${String(_exhaustive)}`); }
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return this.pack({ type: 'TASK_ERROR', requestId: cmd.requestId, sessionId: cmd.sessionId, workerId: this.workerId, error: msg, code: msg.includes('PARSE_ERROR') ? 'PARSE_ERROR' : 'TASK_ERROR' });
    }
  }

  private evaluateGuard(bridge: SieveWasmBridge, sid: string, cmd: Extract<WorkerCommand, { type: 'GUARD_EVALUATE_CANDIDATES' }>): WorkerResponse {
    const session = this.getEntry(bridge, sid).session;
    const mode = cmd.matchMode === 'EXACT' ? NegativeMatchMode.Exact : cmd.matchMode === 'PHRASE_SUBSTRING' ? NegativeMatchMode.Phrase : NegativeMatchMode.Broad;
    const evaluations: NegativeCollisionResult[] = cmd.candidates.map((candidate) => {
      const r = session.evaluateNegativeRule(candidate, mode);
      return { candidate, has_collision: r.has_collision, forced_match: r.forced_match, exclusion_type: (r.exclusion_type || 'broad') as 'exact' | 'phrase' | 'broad', colliding_terms: r.colliding_terms, collision_match_mode: (r.collision_match_mode || cmd.matchMode) as CollisionMatchMode | undefined, blocked_converting_queries_count: r.converting_queries_blocked };
    });
    return { type: 'GUARD_EVALUATE_CANDIDATES_RESULT', requestId: cmd.requestId, sessionId: cmd.sessionId, workerId: this.workerId, evaluations };
  }

  private async ingest(bridge: SieveWasmBridge, sid: string, opts: IngestOpts): Promise<{ response: WorkerResponse; transferables: Transferable[] }> {
    const entry = this.getEntry(bridge, sid);
    if (entry.finalized || (opts.chunkIndex === 0 && entry.bytesIngested > 0)) { entry.session.reset(); entry.finalized = false; entry.bytesIngested = 0; entry.cachedRows = []; }
    const u8 = new Uint8Array(opts.rawBuf), total = Math.max(1, u8.byteLength), base = { requestId: opts.cmd.requestId, sessionId: opts.cmd.sessionId, workerId: this.workerId };
    validateChunkBytes(u8, entry.bytesIngested === 0);
    opts.emit?.({ ...base, type: 'INGEST_CHUNK_PROGRESS', bytesConsumed: Math.round(total * 0.1) });
    if (entry.session.ingestChunk(u8, opts.isFinal) !== 0) throw new Error('PARSE_ERROR: WASM engine chunk ingestion failed');
    entry.bytesIngested += u8.byteLength;
    const rawRows = Number(entry.session.getRawRowsEvaluated());
    opts.emit?.({ ...base, type: 'INGEST_CHUNK_PROGRESS', bytesConsumed: Math.round(total * 0.5), rawRowsEvaluated: rawRows });
    if (!opts.isFinal) return this.pack({ ...base, type: 'INGEST_CHUNK_COMPLETE', statusCode: 0, bytesConsumed: u8.byteLength, rawRowsEvaluated: rawRows, uniqueQueriesAggregated: entry.session.getUniqueQueryCount() });
    entry.finalized = true;
    if (rawRows === 0) throw new Error('PARSE_ERROR: No valid search term records found');
    const col = parseColumnarBuffer(entry.session.exportColumnarBuffer()), queryRecords = entry.session.exportQueryRecords(), ipcBytes = buildArrowIpc(col), arrowIpcBuffer = new ArrayBuffer(ipcBytes.byteLength);
    new Uint8Array(arrowIpcBuffer).set(ipcBytes);
    this.pendingDuckDbIpc = ipcBytes;
    const { rows, keywords } = buildRowsFromColumnar(bridge, col, opts.targetCPA ?? 50, queryRecords);
    let totalSpendM = 0n, totalRevM = 0n, totalConvs = 0;
    for (const q of queryRecords) { totalSpendM += BigInt(Math.round(q.cost_micros)); totalRevM += BigInt(Math.round(q.revenue_micros)); totalConvs += q.conversions; }
    const baselineMetrics = {
      totalSpendMicros: totalSpendM as CurrencyMicros, totalConversions: Math.round(totalConvs * 100) / 100, totalRevenueMicros: totalRevM as CurrencyMicros,
      baselineCpaMicros: (totalConvs > 0 ? BigInt(Math.round(Number(totalSpendM) / totalConvs)) : 0n) as CurrencyMicros,
      baselineRoas: totalSpendM > 0n && totalConvs > 0 ? Number(totalRevM) / Number(totalSpendM) : 0, source: 'LIVE_INGESTED_DATA' as const,
    };
    entry.cachedRows = rows;
    opts.emit?.({ ...base, type: 'INGEST_CHUNK_PROGRESS', bytesConsumed: total, rawRowsEvaluated: rawRows });
    const uniqueCount = entry.session.getUniqueQueryCount(), telemetry = { rawRowsEvaluated: rawRows, uniqueQueriesAggregated: uniqueCount, baselineMetrics };
    if (opts.mode === 'parse') return this.pack({ ...base, type: 'PARSE_SUCCESS', recordBatchBuffer: arrowIpcBuffer, rowCount: col.rowCount, rawRowsEvaluated: rawRows, uniqueQueriesAggregated: uniqueCount });
    if (opts.mode === 'parse_ingest') {
      const candidates = rows.filter((r) => r.clicks >= (opts.minClicks ?? 1) && r.confidenceScore >= (opts.minConf ?? 0));
      const res: WorkerResponse & { candidates: WorkerCandidate[] } = { ...base, type: 'PARSE_AND_INGEST_SUCCESS', statusCode: 0, recordCount: col.rowCount, rawRowsEvaluated: rawRows, uniqueQueriesAggregated: uniqueCount, tokensCount: entry.session.exportNgramMetrics(1).length, telemetry, candidates, arrowIpcBuffer };
      return this.pack(res);
    }
    return this.pack({ ...base, type: 'INGEST_CHUNK_COMPLETE', statusCode: 0, bytesConsumed: u8.byteLength, recordCount: col.rowCount, rawRowsEvaluated: rawRows, uniqueQueriesAggregated: uniqueCount, telemetry, keywords, arrowIpcBuffer });
  }

  private refilter(sid: string, cmd: Extract<WorkerCommand, { type: 'REFILTER_THRESHOLDS' }>): WorkerResponse {
    const t0 = performance.now(), entry = this.sessions.get(sid);
    if (!entry || entry.cachedRows.length === 0) return { type: 'REFILTER_SUCCESS', requestId: cmd.requestId, sessionId: cmd.sessionId, workerId: this.workerId, candidates: [], durationMs: performance.now() - t0, reparsed: false };
    const candidates: PersistedNegativeKeyword[] = [];
    for (let i = 0; i < entry.cachedRows.length; i++) {
      const r = entry.cachedRows[i], waste = cmd.targetCPA !== undefined ? (r.conversions <= 0 ? r.cost : Math.max(0, r.cost - r.conversions * cmd.targetCPA)) : r.marginalWaste;
      if (r.clicks >= cmd.minClicks && r.confidenceScore >= cmd.confidenceThreshold && (r.conversions <= 0 || waste > 0)) {
        candidates.push({ sha256Hash: `h_${i}`, keyword: r.keyword, matchType: r.matchType, confidenceScore: r.confidenceScore, marginalWaste: waste, hasCollision: r.hasCollision, clicks: r.clicks, cost: r.cost, conversions: r.conversions, createdAt: 0 });
      }
    }
    return { type: 'REFILTER_SUCCESS', requestId: cmd.requestId, sessionId: cmd.sessionId, workerId: this.workerId, candidates, durationMs: performance.now() - t0, reparsed: false };
  }
}

const nodeThreads = typeof process !== 'undefined' && process.versions?.node ? process.getBuiltinModule('node:worker_threads') : undefined;
if (nodeThreads?.parentPort) {
  const port = nodeThreads.parentPort, wData = nodeThreads.workerData as { workerId?: number } | undefined;
  const core = new SieveWorkerCore(typeof wData?.workerId === 'number' ? wData.workerId : 0);
  port.on('message', (cmd: WorkerCommand) => {
    void core.handleCommand(cmd, (p) => port.postMessage(p)).then(({ response, transferables }) => port.postMessage(response, transferables as import('node:worker_threads').TransferListItem[]));
  });
} else if (typeof self !== 'undefined' && 'postMessage' in self) {
  const core = new SieveWorkerCore(0), workerSelf = self as unknown as Worker;
  self.addEventListener('message', (e: MessageEvent<WorkerCommand>) => {
    void core.handleCommand(e.data, (p) => workerSelf.postMessage(p)).then(({ response, transferables }) => {
      workerSelf.postMessage(response, transferables);
    }).catch((err: unknown) => {
      workerSelf.postMessage({ type: 'TASK_ERROR', requestId: e.data?.requestId ?? '', sessionId: e.data?.sessionId, workerId: 0, error: err instanceof Error ? err.message : String(err), code: 'WORKER_ERROR' });
    });
  });
}
