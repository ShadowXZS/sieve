/**
 * Sieve Streaming Session — pins `SieveEngine` & `CollisionGuard` linear-memory handles
 * across multi-chunk CSV ingestion with deterministic `try / finally` cleanup.
 */
import {
  SieveWasmError,
  NegativeMatchMode,
  parseColumnarBuffer,
  type SieveWasmBridge,
  type ReportingGap,
  type ReportingGapMicros,
  type QueryRecordJson,
  type NgramMetricJson,
  type LongTailReportJson,
  type DilutionReportJson,
  type AuctionCollisionJson,
  type PmaxCannibalizationJson,
  type CollisionEvaluationOutput,
} from './sieve.ts';

type SessionState = 'ACTIVE' | 'DESTROYED';

export class SieveStreamingSession {
  private readonly bridge: SieveWasmBridge;
  private enginePtr: number;
  private guardPtr: number;
  private state: SessionState = 'ACTIVE';
  private guardTermCount = 0;
  private safeListSynced = false;

  constructor(bridge: SieveWasmBridge) {
    this.bridge = bridge;
    const enginePtr = bridge.wasm.engine_new();
    if (enginePtr === 0) throw new SieveWasmError('WASM_ALLOC_ERROR', 'Failed to allocate SieveEngine instance');
    const guardPtr = bridge.wasm.guard_new();
    if (guardPtr === 0) {
      bridge.wasm.engine_free(enginePtr);
      throw new SieveWasmError('WASM_ALLOC_ERROR', 'Failed to allocate CollisionGuard instance');
    }
    this.enginePtr = enginePtr;
    this.guardPtr = guardPtr;
  }

  public get isDestroyed(): boolean {
    return this.state === 'DESTROYED';
  }

  private assertActive(): void {
    if (this.state === 'DESTROYED' || this.enginePtr === 0) {
      throw new SieveWasmError('SESSION_LIFECYCLE_ERROR', 'SieveStreamingSession has been destroyed');
    }
  }

  private readEngineJson<T>(fn: (outPtr: number, outCap: number) => number, initialCap: number = 128 * 1024): T {
    this.assertActive();
    return this.bridge.readJsonOutput<T>(fn, initialCap);
  }

  public ingestChunk(chunkBytes: Uint8Array, isFinal: boolean = false): number {
    this.assertActive();
    this.safeListSynced = false;
    return this.bridge.withMemory(chunkBytes, (ptr, len) =>
      this.bridge.wasm.engine_ingest_chunk(this.enginePtr, ptr, len, isFinal ? 1 : 0)
    );
  }

  public processChunk(chunkBytes: Uint8Array, isFinal: boolean = false): number {
    return this.ingestChunk(chunkBytes, isFinal);
  }

  public reset(): void {
    this.assertActive();
    this.bridge.wasm.engine_reset(this.enginePtr);
    this.bridge.wasm.guard_free(this.guardPtr);
    const freshGuard = this.bridge.wasm.guard_new();
    if (freshGuard === 0) throw new SieveWasmError('WASM_ALLOC_ERROR', 'Failed to reallocate CollisionGuard on reset');
    this.guardPtr = freshGuard;
    this.guardTermCount = 0;
    this.safeListSynced = false;
  }

  public getRawRowsEvaluated(): bigint {
    this.assertActive();
    return this.bridge.wasm.engine_get_raw_rows_evaluated(this.enginePtr);
  }

  public getUniqueQueryCount(): number {
    this.assertActive();
    return this.bridge.wasm.engine_get_unique_query_count(this.enginePtr);
  }

  public getReportingGap(): ReportingGap {
    this.assertActive();
    return this.bridge.withBuffer(48, (outPtr) => {
      const status = this.bridge.wasm.engine_get_reporting_gap(this.enginePtr, outPtr);
      if (status !== 0) throw new SieveWasmError('WASM_EXECUTION_ERROR', `engine_get_reporting_gap failed (${status})`);
      const v = new Float64Array(this.bridge.memoryBuffer, outPtr, 6);
      return { summaryClicks: v[0], aggregatedClicks: v[1], gapClicks: v[2], summaryCost: v[3], aggregatedCost: v[4], gapCost: v[5] };
    });
  }

  public getReportingGapMicros(): ReportingGapMicros {
    this.assertActive();
    return this.bridge.withBuffer(48, (outPtr) => {
      const status = this.bridge.wasm.engine_get_reporting_gap_micros(this.enginePtr, outPtr);
      if (status !== 0) throw new SieveWasmError('WASM_EXECUTION_ERROR', `engine_get_reporting_gap_micros failed (${status})`);
      const v = new BigInt64Array(this.bridge.memoryBuffer, outPtr, 6);
      return { summaryClicks: v[0], aggregatedClicks: v[1], gapClicks: v[2], summaryCostMicros: v[3], aggregatedCostMicros: v[4], gapCostMicros: v[5] };
    });
  }

  public exportColumnarBuffer(initialCap?: number): Uint8Array {
    this.assertActive();
    const uniqueCount = this.getUniqueQueryCount();
    if (uniqueCount === 0) return new Uint8Array(0);
    return this.bridge.readBinaryOutput(
      (outPtr, outCap) => this.bridge.wasm.engine_export_columnar_records(this.enginePtr, outPtr, outCap),
      initialCap ?? Math.max(65_536, uniqueCount * 160),
      true
    );
  }

  public exportQueryRecords(): QueryRecordJson[] {
    this.assertActive();
    const uniqueCount = this.getUniqueQueryCount();
    if (uniqueCount === 0) return [];
    return this.bridge.readJsonOutput<QueryRecordJson[]>(
      (outPtr, outCap) => this.bridge.wasm.engine_export_query_records(this.enginePtr, outPtr, outCap),
      Math.max(65_536, uniqueCount * 220)
    );
  }

  public exportNgramMetrics(n: 1 | 2 | 3): NgramMetricJson[] {
    return this.readEngineJson((p, c) => this.bridge.wasm.engine_export_ngram_metrics(this.enginePtr, n, p, c), 256 * 1024);
  }
  public exportLongTail(targetCpa: number = 50): LongTailReportJson {
    return this.readEngineJson((p, c) => this.bridge.wasm.engine_aggregate_fragmented_long_tail(this.enginePtr, targetCpa, p, c), 256 * 1024);
  }
  public exportLongTailMicros(targetCpaMicros: bigint): LongTailReportJson {
    return this.readEngineJson((p, c) => this.bridge.wasm.engine_aggregate_fragmented_long_tail_micros(this.enginePtr, targetCpaMicros, p, c), 256 * 1024);
  }
  public exportDilution(): DilutionReportJson {
    return this.readEngineJson((p, c) => this.bridge.wasm.engine_detect_match_type_dilution(this.enginePtr, p, c));
  }
  public detectAuctionCollisions(): AuctionCollisionJson[] {
    return this.readEngineJson((p, c) => this.bridge.wasm.engine_detect_auction_collisions(this.enginePtr, p, c));
  }
  public detectPmaxCannibalization(): PmaxCannibalizationJson[] {
    return this.readEngineJson((p, c) => this.bridge.wasm.engine_detect_pmax_cannibalization(this.enginePtr, p, c));
  }

  public addExactBenchmark(query: string | Uint8Array, benchmarkCpc: number): void {
    this.assertActive();
    this.bridge.withMemory(query, (p, l) => { if (l > 0) this.bridge.wasm.engine_add_exact_benchmark(this.enginePtr, p, l, benchmarkCpc); });
  }
  public addExactBenchmarkMicros(query: string | Uint8Array, benchmarkCpcMicros: bigint): void {
    this.assertActive();
    this.bridge.withMemory(query, (p, l) => { if (l > 0) this.bridge.wasm.engine_add_exact_benchmark_micros(this.enginePtr, p, l, benchmarkCpcMicros); });
  }
  public addSafeTerm(term: string | Uint8Array, conversions: number): void {
    this.assertActive();
    this.bridge.withMemory(term, (p, l) => {
      if (l > 0 && this.bridge.wasm.guard_add_safe_term(this.guardPtr, p, l, conversions) === 0) this.guardTermCount += 1;
    });
  }
  public addSafeTermMicros(term: string | Uint8Array, conversionsMicros: bigint): void {
    this.assertActive();
    this.bridge.withMemory(term, (p, l) => {
      if (l > 0 && this.bridge.wasm.guard_add_safe_term_micros(this.guardPtr, p, l, conversionsMicros) === 0) this.guardTermCount += 1;
    });
  }

  public syncSafeListFromEngine(): number {
    this.assertActive();
    const col = parseColumnarBuffer(this.exportColumnarBuffer());
    let maxLen = 0;
    for (let i = 0; i < col.rowCount; i++) {
      if (col.conversions[i] > 0) maxLen = Math.max(maxLen, col.queryOffsets[i + 1] - col.queryOffsets[i]);
    }
    let added = 0;
    if (maxLen > 0) {
      this.bridge.withBuffer(maxLen, (scratchPtr) => {
        for (let i = 0; i < col.rowCount; i++) {
          const conv = col.conversions[i];
          const qStart = col.queryOffsets[i];
          const qLen = col.queryOffsets[i + 1] - qStart;
          if (conv <= 0 || qLen <= 0) continue;
          this.bridge.writeMemory(scratchPtr, col.queryData.subarray(qStart, qStart + qLen));
          if (this.bridge.wasm.guard_add_safe_term(this.guardPtr, scratchPtr, qLen, conv) === 0) added += 1;
        }
      });
    }
    this.guardTermCount += added;
    this.safeListSynced = true;
    return added;
  }

  public evaluateNegativeRule(
    candidate: string | Uint8Array,
    matchMode: NegativeMatchMode = NegativeMatchMode.Broad
  ): CollisionEvaluationOutput {
    this.assertActive();
    if (!this.safeListSynced && this.guardTermCount === 0 && this.getRawRowsEvaluated() > 0n) this.syncSafeListFromEngine();
    return this.bridge.withMemory(candidate, (candPtr, candLen) => {
      if (candLen === 0) throw new SieveWasmError('WASM_EXECUTION_ERROR', 'Candidate negative rule cannot be empty');
      return this.bridge.readJsonOutput<CollisionEvaluationOutput>(
        (op, oc) => this.bridge.wasm.guard_evaluate_negative_with_mode(this.guardPtr, candPtr, candLen, matchMode, op, oc),
        8192
      );
    });
  }

  public destroy(): void {
    if (this.state === 'DESTROYED') return;
    this.state = 'DESTROYED';
    if (this.enginePtr !== 0) {
      this.bridge.wasm.engine_free(this.enginePtr);
      this.enginePtr = 0;
    }
    if (this.guardPtr !== 0) {
      this.bridge.wasm.guard_free(this.guardPtr);
      this.guardPtr = 0;
    }
  }
}
