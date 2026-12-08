/**
 * Multithreaded Sieve Web Worker Pool: real Web Workers (Browser) and worker_threads (Node.js)
 * backed by SieveWasmBridge in sieve.worker.ts with zero-copy Transferables & sessionId pinning.
 */
import { WorkerExecutionError, getTransferables, type PersistedNegativeKeyword, type WorkerCommand, type WorkerResponse, type IngestChunkCompleteResponse } from './protocol.ts';
import type { WorkerCandidate } from './sieve.worker.ts';

export type { WorkerCandidate };
export type WorkerIngestMessage =
  | { type: 'PROGRESS'; stage: string; percent: number }
  | { type: 'SUCCESS'; recordBatches: Uint8Array[]; recordCount: number; keywords: PersistedNegativeKeyword[] }
  | { type: 'ERROR'; message: string; stack?: string };
export type IngestCommand = { type: 'INGEST_CHUNK'; chunkBuffer: ArrayBuffer; isFinal: boolean; totalBytes: number; bytesProcessed: number; targetCPA?: number } | { type: 'RESET' };
export interface WorkerPoolOptions { concurrency?: number; wasmUrl?: string; wasmBuffer?: ArrayBuffer; }
export interface IngestChunkResult { recordBatches: Uint8Array[]; recordCount: number; keywords: PersistedNegativeKeyword[]; workerId?: number; rawRowsEvaluated?: number; uniqueQueriesAggregated?: number; }
export interface IngestOptions { sessionId?: string; chunkIndex?: number; totalChunks?: number; totalBytes?: number; bytesProcessed?: number; targetCPA?: number; onProgress?: (msg: WorkerIngestMessage) => void; onError?: (err: Error) => void; }
export interface SqlResult { columns: string[]; rows: Array<Record<string, unknown>>; rowCount: number; executionTimeMs: number; }

export function clampConcurrency(options?: WorkerPoolOptions): number {
  const hw = typeof navigator !== 'undefined' && navigator.hardwareConcurrency ? navigator.hardwareConcurrency : 4;
  return Math.min(16, Math.max(2, options?.concurrency ?? hw));
}
export function extractTransferables(command: unknown): Transferable[] {
  const cmd = command as Record<string, unknown> | null;
  return cmd && typeof cmd.type === 'string' ? getTransferables(command as WorkerCommand) : [];
}
interface QueuedTask {
  command: Record<string, unknown>; transferables: Transferable[]; targetWorkerId?: number;
  onProgress?: (msg: WorkerResponse) => void; resolve: (value: unknown) => void; reject: (reason?: unknown) => void;
}
interface WasmInitConfig { wasmUrl?: string; wasmBuffer?: ArrayBuffer; }
interface RawWorkerHandle { postMessage: (msg: unknown, transfer?: Transferable[]) => void; terminate: () => Promise<number | void> | void; }

function resolveWasmAssetUrl(explicitUrl?: string): string | undefined {
  if (explicitUrl) return explicitUrl;
  const origin = typeof globalThis !== 'undefined' ? globalThis.location?.origin : undefined;
  return origin && origin !== 'null' ? new URL('/sieve_core_bg.wasm', origin).href : undefined;
}
function formatWorkerErrorEvent(e: ErrorEvent): string {
  const errObj = e.error as { message?: string } | undefined;
  const msg = (e.message && e.message.trim()) || (errObj?.message && errObj.message.trim()) || 'Worker thread execution crashed';
  return `${msg}${e.filename ? ` (${e.filename}${e.lineno ? `:${e.lineno}` : ''})` : ''}`;
}

class WorkerSlot {
  public readonly id: number;
  public busy = false;
  public terminated = false;
  private handle: RawWorkerHandle | null = null;
  private currentResolve: ((v: unknown) => void) | null = null;
  private currentReject: ((r?: unknown) => void) | null = null;
  private currentProgress: ((msg: WorkerResponse) => void) | null = null;
  private readonly getWasmInit?: () => WasmInitConfig;

  constructor(id: number, getWasmInit?: () => WasmInitConfig) { this.id = id; this.getWasmInit = getWasmInit; }

  private bootstrapWasm(handle: RawWorkerHandle, isBrowser: boolean): void {
    const cfg = this.getWasmInit?.();
    if (cfg?.wasmBuffer) { const buf = cfg.wasmBuffer.slice(0); handle.postMessage({ type: 'INIT_WASM', requestId: '__init__', wasmBuffer: buf }, [buf]); return; }
    const url = cfg?.wasmUrl ?? (isBrowser ? resolveWasmAssetUrl() : undefined);
    if (url) handle.postMessage({ type: 'INIT_WASM', requestId: '__init__', wasmUrl: url });
  }

  private ensureHandle(): RawWorkerHandle {
    if (this.handle) return this.handle;
    const deser = () => this.failInflight(new WorkerExecutionError('Message deserialization error', 'WORKER_ERROR', this.id));
    if (typeof Worker !== 'undefined') {
      const w = new Worker(new URL('./sieve.worker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (e: MessageEvent<WorkerResponse>) => this.handleMessage(e.data);
      w.onerror = (e: ErrorEvent) => { this.handle = null; w.terminate(); this.failInflight(new WorkerExecutionError(formatWorkerErrorEvent(e), 'WORKER_ERROR', this.id)); };
      w.onmessageerror = deser;
      this.handle = { postMessage: (m, t) => w.postMessage(m, t || []), terminate: () => w.terminate() };
      this.bootstrapWasm(this.handle, true);
      return this.handle;
    }
    const nt = typeof process !== 'undefined' && process.versions?.node ? process.getBuiltinModule('node:worker_threads') : undefined;
    if (!nt) throw new Error('Worker threads unavailable in current runtime');
    const workerSpec = './sieve.worker.ts';
    const nw = new nt.Worker(new URL(workerSpec, import.meta.url), { execArgv: ['--import', 'tsx'], workerData: { workerId: this.id } });
    nw.on('message', (data: WorkerResponse) => this.handleMessage(data));
    nw.on('error', (err: Error) => { this.handle = null; this.failInflight(new WorkerExecutionError(err.message, 'WORKER_ERROR', this.id)); });
    nw.on('messageerror', deser);
    this.handle = { postMessage: (m, t) => nw.postMessage(m, (t || []) as import('node:worker_threads').TransferListItem[]), terminate: () => nw.terminate() };
    this.bootstrapWasm(this.handle, false);
    return this.handle;
  }

  private handleMessage(res: WorkerResponse): void {
    res.workerId = this.id;
    if (res.requestId === '__init__') { if (res.type === 'TASK_ERROR' || res.type === 'WORKER_ERROR') this.failInflight(new WorkerExecutionError(res.error, res.code || 'WASM_INIT_ERROR', this.id)); return; }
    if (res.type === 'INGEST_CHUNK_PROGRESS' || res.type === 'INGEST_PROGRESS' || res.type === 'LIFECYCLE_STATE_TRANSITION') { this.currentProgress?.(res); return; }
    const resolve = this.currentResolve, reject = this.currentReject;
    this.currentResolve = null; this.currentReject = null; this.currentProgress = null;
    if (res.type === 'TASK_ERROR' || res.type === 'WORKER_ERROR') reject?.(new WorkerExecutionError(res.error, res.code || 'TASK_ERROR', this.id));
    else resolve?.(res);
  }
  private failInflight(err: Error): void { const reject = this.currentReject; this.currentResolve = null; this.currentReject = null; this.currentProgress = null; reject?.(err); }
  public dispatch(cmd: Record<string, unknown>, transferables: Transferable[], resolve: (v: unknown) => void, reject: (r?: unknown) => void, onProgress?: (m: WorkerResponse) => void): void {
    this.busy = true; this.currentResolve = resolve; this.currentReject = reject; this.currentProgress = onProgress ?? null;
    try { this.ensureHandle().postMessage(cmd, transferables); } catch (err) { this.failInflight(err instanceof Error ? err : new Error(String(err))); }
  }
  public async terminate(): Promise<void> {
    if (this.terminated) return;
    this.terminated = true; this.failInflight(new Error(`WorkerSlot ${this.id} terminated`));
    if (this.handle) await this.handle.terminate();
  }
}

export class SieveWorkerPool {
  public readonly concurrency: number;
  private workers: WorkerSlot[] = [];
  private taskQueue: QueuedTask[] = [];
  private sessionWorkerMap = new Map<string, number>();
  private roundRobinIdx = 0;
  private sqlWorkerId = 0;
  private terminated = false;
  private readonly wasmInitOpts: WasmInitConfig;

  constructor(options?: WorkerPoolOptions) {
    this.concurrency = clampConcurrency(options);
    this.wasmInitOpts = { wasmUrl: options?.wasmUrl, wasmBuffer: options?.wasmBuffer };
    for (let i = 0; i < this.concurrency; i++) this.workers.push(new WorkerSlot(i, () => this.wasmInitOpts));
  }

  public get activeWorkersCount(): number { return this.workers.filter((w) => !w.terminated).length; }
  public get busyWorkersCount(): number { return this.workers.filter((w) => w.busy).length; }
  public get queueDepth(): number { return this.taskQueue.length; }
  public getAvailableWorkerId(): number { return this.findNextAvailableWorker()?.id ?? this.roundRobinIdx; }

  public async execute<T = Record<string, unknown>>(command: WorkerCommand | Record<string, unknown>, targetWorkerId?: number, extraTransferables?: Transferable[], onProgress?: (msg: WorkerResponse) => void): Promise<T> {
    if (this.terminated) throw new Error('SieveWorkerPool has been terminated');
    const cmd = command as Record<string, unknown>, transferables = Array.from(new Set([...extractTransferables(cmd), ...(extraTransferables || [])]));
    const pinnedId = this.resolveTargetWorkerId(cmd, targetWorkerId);
    return new Promise<T>((resolve, reject) => {
      const worker = pinnedId !== undefined && pinnedId < this.workers.length ? this.workers[pinnedId] : this.findNextAvailableWorker();
      const queuedTarget = pinnedId ?? (worker ? worker.id : (this.roundRobinIdx++ % Math.max(1, this.workers.length)));
      const task: QueuedTask = { command: cmd, transferables, targetWorkerId: queuedTarget, onProgress, resolve: resolve as (v: unknown) => void, reject };
      if (worker && !worker.busy && !worker.terminated) this.runTask(worker, task);
      else this.taskQueue.push(task);
    });
  }

  private resolveTargetWorkerId(cmd: Record<string, unknown>, explicit?: number): number | undefined {
    if (explicit !== undefined) return explicit;
    const sid = typeof cmd.sessionId === 'string' && cmd.sessionId ? cmd.sessionId : undefined;
    if (!sid) return undefined;
    if (cmd.type === 'RESET_ENGINE') { const existing = this.sessionWorkerMap.get(sid); this.sessionWorkerMap.delete(sid); return existing; }
    let mapped = this.sessionWorkerMap.get(sid);
    if (mapped === undefined) { mapped = this.findNextAvailableWorker()?.id ?? (this.roundRobinIdx++ % Math.max(1, this.workers.length)); this.sessionWorkerMap.set(sid, mapped); }
    return mapped;
  }

  private async runIngestChunk(taskId: string, chunkBuffer: ArrayBuffer, isFinal: boolean, opts: {
    workerId?: number; sessionId?: string; chunkIndex?: number; totalChunks?: number; totalBytes: number; bytesProcessed: number; targetCPA?: number; onProgress?: (msg: WorkerIngestMessage) => void;
  }): Promise<{ res: IngestChunkCompleteResponse; recordBatches: Uint8Array[] }> {
    const res = await this.execute<IngestChunkCompleteResponse>({
      type: 'INGEST_CSV_CHUNK', requestId: taskId, sessionId: opts.sessionId, chunkBuffer, isFinal, chunkIndex: opts.chunkIndex, totalChunks: opts.totalChunks, targetCPA: opts.targetCPA,
    }, opts.workerId, undefined, (msg) => {
      if (msg.type === 'INGEST_CHUNK_PROGRESS' && opts.onProgress) {
        opts.onProgress({ type: 'PROGRESS', stage: 'Transferable Memory Ingestion', percent: Math.min(99, Math.max(1, Math.round(((opts.bytesProcessed + msg.bytesConsumed) / Math.max(1, opts.totalBytes)) * 100))) });
      }
    });
    const recordBatches = res.arrowIpcBuffer ? [new Uint8Array(res.arrowIpcBuffer)] : [];
    opts.onProgress?.({ type: 'PROGRESS', stage: 'Transferable Memory Ingestion', percent: 100 });
    opts.onProgress?.({ type: 'SUCCESS', recordBatches, recordCount: res.recordCount ?? 0, keywords: res.keywords ?? [] });
    return { res, recordBatches };
  }
  public async executeChunk(taskId: string, chunkBuffer: ArrayBuffer, isFinal: boolean, options?: IngestOptions): Promise<IngestChunkResult> {
    if (this.terminated) throw new Error('Worker initialization failed: Worker pool terminated. Click to retry.');
    try {
      const { res, recordBatches } = await this.runIngestChunk(taskId, chunkBuffer, isFinal, {
        sessionId: options?.sessionId, chunkIndex: options?.chunkIndex, totalChunks: options?.totalChunks,
        totalBytes: options?.totalBytes ?? chunkBuffer.byteLength, bytesProcessed: options?.bytesProcessed ?? 0, targetCPA: options?.targetCPA, onProgress: options?.onProgress,
      });
      return { recordBatches, recordCount: res.recordCount ?? 0, keywords: res.keywords ?? [], workerId: res.workerId, rawRowsEvaluated: res.rawRowsEvaluated, uniqueQueriesAggregated: res.uniqueQueriesAggregated };
    } catch (err: unknown) {
      const raw = err instanceof Error ? err.message : String(err);
      const code = raw.includes('PARSE_ERROR') ? 'PARSE_ERROR' : (err instanceof WorkerExecutionError ? err.code : 'TASK_ERROR');
      const formatted = new WorkerExecutionError(raw.includes('Click to retry') ? raw : `Worker initialization failed: ${raw}. Click to retry.`, code, err instanceof WorkerExecutionError ? err.workerId : undefined);
      options?.onProgress?.({ type: 'ERROR', message: formatted.message });
      options?.onError?.(formatted);
      throw formatted;
    }
  }
  public async executeIngestion(taskId: string, chunkBuffer: ArrayBuffer, isFinal: boolean, workerId?: number, targetCPA?: number, onProgress?: (msg: WorkerIngestMessage) => void, sessionId?: string): Promise<{ statusCode: number; workerId: number; bytesConsumed: number; keywords: PersistedNegativeKeyword[]; rawRowsEvaluated?: number; uniqueQueriesAggregated?: number }> {
    const byteLen = chunkBuffer.byteLength, { res } = await this.runIngestChunk(taskId, chunkBuffer, isFinal, { workerId, sessionId, totalBytes: byteLen, bytesProcessed: 0, targetCPA, onProgress });
    return { statusCode: res.statusCode ?? 0, workerId: res.workerId ?? 0, bytesConsumed: res.bytesConsumed ?? byteLen, keywords: res.keywords ?? [], rawRowsEvaluated: res.rawRowsEvaluated, uniqueQueriesAggregated: res.uniqueQueriesAggregated };
  }
  public async parseAndIngest(csvBuffer: ArrayBuffer, options?: { minClicks?: number; confidenceThreshold?: number; targetCPA?: number; sessionId?: string }): Promise<{ recordCount: number; candidates: WorkerCandidate[]; arrowIpcBuffer: ArrayBuffer; tokensCount: number }> {
    if (this.terminated) throw new Error('SieveWorkerPool has been terminated');
    if (csvBuffer.byteLength < 8) return this.execute({ type: 'PARSE_AND_INGEST', requestId: `req_${Date.now()}`, buffer: csvBuffer });
    const lines = new TextDecoder('utf-8', { fatal: false }).decode(new Uint8Array(csvBuffer)).split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length > 2 && this.concurrency > 1) {
      const header = lines[0], dataLines = lines.slice(1), chunkCount = Math.min(this.concurrency, Math.max(1, Math.ceil(dataLines.length / 2))), chunkSize = Math.ceil(dataLines.length / chunkCount), enc = new TextEncoder();
      const promises: Promise<{ candidates?: WorkerCandidate[]; recordCount?: number; tokensCount?: number; arrowIpcBuffer?: ArrayBuffer }>[] = [];
      for (let c = 0; c < chunkCount; c++) {
        const slice = dataLines.slice(c * chunkSize, (c + 1) * chunkSize);
        if (slice.length === 0) continue;
        promises.push(this.execute({ type: 'PARSE_AND_INGEST', requestId: `chunk_${Date.now()}_${c}`, buffer: enc.encode([header, ...slice].join('\n')).buffer.slice(0), ...options }, c % this.concurrency, c === 0 ? [csvBuffer] : []));
      }
      const results = await Promise.all(promises);
      return { recordCount: results.reduce((s, r) => s + (r.recordCount || 0), 0), candidates: results.flatMap((r) => r.candidates || []), arrowIpcBuffer: results[0]?.arrowIpcBuffer as ArrayBuffer, tokensCount: results.reduce((s, r) => s + (r.tokensCount || 0), 0) };
    }
    return this.execute({ type: 'PARSE_AND_INGEST', requestId: `req_${Date.now()}`, buffer: csvBuffer, ...options });
  }
  public async refilterThresholds(options: { minClicks: number; confidenceThreshold: number; targetCPA?: number; sessionId?: string }): Promise<{ candidates: WorkerCandidate[]; durationMs: number; reparsed: boolean }> {
    if (this.terminated) throw new Error('SieveWorkerPool has been terminated');
    const t0 = performance.now(), cmd: WorkerCommand = { type: 'REFILTER_THRESHOLDS', requestId: `refilter_${Date.now()}`, ...options };
    const results = await Promise.all(this.workers.filter((w) => !w.terminated).map((w) => this.execute<{ candidates?: WorkerCandidate[] }>(cmd, w.id)));
    return { candidates: results.flatMap((r) => r.candidates || []), durationMs: performance.now() - t0, reparsed: false };
  }
  public async executeSQL(query: string, workerId?: number): Promise<SqlResult> { return this.execute<SqlResult>({ type: 'RUN_QUERY', requestId: `sql_${Date.now()}`, query }, workerId ?? this.sqlWorkerId); }
  public async unlinkTables(workerId?: number): Promise<void> {
    if (workerId !== undefined) { await this.execute({ type: 'UNLINK_TABLES', requestId: `unlink_${Date.now()}` }, workerId); return; }
    await Promise.all(this.workers.filter((w) => !w.terminated).map((w) => this.execute({ type: 'UNLINK_TABLES', requestId: `unlink_${w.id}_${Date.now()}` }, w.id)));
  }
  public async resetAll(): Promise<void> { this.sessionWorkerMap.clear(); await Promise.all(this.workers.filter((w) => !w.terminated).map((w) => this.execute({ type: 'RESET_ENGINE', requestId: `reset_${w.id}` }, w.id))); }
  public async terminateAll(): Promise<void> {
    if (this.terminated) return;
    this.terminated = true; this.sessionWorkerMap.clear();
    while (this.taskQueue.length > 0) this.taskQueue.shift()!.reject(new Error('SieveWorkerPool terminated while task was queued'));
    const slots = this.workers; this.workers = [];
    await Promise.all(slots.map((w) => w.terminate()));
  }
  public async terminate(): Promise<void> { return this.terminateAll(); }
  public async dispose(): Promise<void> { return this.terminateAll(); }

  private findNextAvailableWorker(): WorkerSlot | null {
    for (let i = 0; i < this.workers.length; i++) {
      const idx = (this.roundRobinIdx + i) % this.workers.length, worker = this.workers[idx];
      if (!worker.busy && !worker.terminated) { this.roundRobinIdx = (idx + 1) % this.workers.length; return worker; }
    }
    return null;
  }
  private runTask(worker: WorkerSlot, task: QueuedTask): void {
    const t = task.command.type;
    if (t === 'INGEST_CSV_CHUNK' || t === 'INGEST_FILE' || t === 'PARSE_AND_INGEST' || t === 'PARSE_REQUEST') this.sqlWorkerId = worker.id;
    worker.dispatch(task.command, task.transferables, (res) => { task.resolve(res); this.onWorkerDone(worker); }, (err) => { task.reject(err); this.onWorkerDone(worker); }, task.onProgress);
  }
  private onWorkerDone(worker: WorkerSlot): void {
    worker.busy = false;
    if (this.terminated || this.taskQueue.length === 0) return;
    const idx = this.taskQueue.findIndex((t) => t.targetWorkerId === undefined || t.targetWorkerId === worker.id);
    if (idx >= 0) { const [next] = this.taskQueue.splice(idx, 1); this.runTask(worker, next); }
  }
}

export { SieveWorkerPool as IngestionWorkerPool, SieveWorkerPool as WorkerPool };
