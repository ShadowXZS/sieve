/**
 * Sieve WebAssembly Bridge — deterministic linear-memory bridge to `sieve_core_bg.wasm`.
 */
import { SieveStreamingSession } from './sieve_session.ts';
export { SieveStreamingSession };
export enum FilterOp { PassThrough = 0, ExactMatch = 1, Contains = 2, StartsWith = 3, EndsWith = 4, ExactMatchCaseInsensitive = 5, ContainsCaseInsensitive = 6, NotEmpty = 7 }
export enum PlatformSchema { Unknown = 0, GoogleAds = 1, AmazonPPC = 2, MicrosoftAdvertising = 3 }
export enum CurrencySymbol { Unknown = 0, Dollar = 1, Inr = 2, Eur = 3, Jpy = 4, Gbp = 5 }
export enum NegativeMatchMode { Broad = 0, Phrase = 1, Exact = 2 }
export type SieveWasmErrorCode = 'WASM_INIT_ERROR' | 'WASM_ALLOC_ERROR' | 'SESSION_LIFECYCLE_ERROR' | 'WASM_EXECUTION_ERROR';

export class SieveWasmError extends Error {
  public readonly code: SieveWasmErrorCode;
  constructor(code: SieveWasmErrorCode, message: string, cause?: unknown) {
    super(message); this.name = 'SieveWasmError'; this.code = code;
    if (cause !== undefined) (this as { cause?: unknown }).cause = cause;
  }
}

export interface ReportingGap { summaryClicks: number; aggregatedClicks: number; gapClicks: number; summaryCost: number; aggregatedCost: number; gapCost: number }
export interface ReportingGapMicros { summaryClicks: bigint; aggregatedClicks: bigint; gapClicks: bigint; summaryCostMicros: bigint; aggregatedCostMicros: bigint; gapCostMicros: bigint }
export interface WilsonScoreInterval { lower: number; upper: number }
export interface BetaPosteriorResult { alpha: number; beta: number; mean: number; variance: number }
export interface CpaDragResult { realizedCpa: number; marginalDrag: number; wasteRatio: number }
export interface CpaDragMicrosResult { realizedCpaMicros: bigint; marginalDragMicros: bigint; wasteRatioMicros: bigint }
export interface CollisionEvaluationOutput { has_collision: boolean; suppressed: boolean; verdict: string; forced_match: string; exclusion_type: string; collision_match_mode: string; converting_queries_blocked: number; colliding_terms: string[] }
export interface QueryRecordJson { query: string; campaign: string; adgroup: string; occurrence_count: number; clicks: number; cost: number; cost_micros: number; conversions: number; revenue_micros: number; has_collision: boolean }
export interface NgramMetricJson { token: string; clicks: number; cost: number; cost_micros: number; conversions: number }
export interface LongTailRootJson { token: string; query_count: number; total_clicks: number; total_cost: number; total_cost_micros: number; total_conversions: number; waste: number; waste_micros: number }
export interface LongTailReportJson { total_long_tail_queries: number; total_long_tail_clicks: number; total_long_tail_cost: number; total_long_tail_cost_micros: number; total_long_tail_waste: number; total_long_tail_waste_micros: number; identified_root_tokens_count: number; root_tokens: LongTailRootJson[] }
export interface DilutedQueryJson { query: string; broad_cpc: number; broad_cpc_micros: number; exact_cpc: number; exact_cpc_micros: number; clicks: number; budget_lost: number; budget_lost_micros: number; cpc_inflation_ratio: number }
export interface DilutionReportJson { dilution_index: number; budget_lost: number; budget_lost_micros: number; diluted_queries_count: number; total_diluted_clicks: number; diluted_spend: number; diluted_spend_micros: number; exact_benchmark_spend: number; exact_benchmark_spend_micros: number; average_cpc_inflation: number; items: DilutedQueryJson[] }
export interface AuctionCollisionJson { query: string; competing_campaigns_count: number; campaigns: string[]; total_clicks: number; total_cost: number; total_cost_micros: number }
export interface PmaxCannibalizationJson { query: string; search_cpc: number; search_cpc_micros: number; pmax_cpc: number; pmax_cpc_micros: number; search_conversions: number; pmax_conversions: number; cpc_inflation_ratio: number }
export interface TokenClusterJson { root: string; variants: string[] }
export interface ParsedColumnarBuffer {
  magic: number; version: number; rowCount: number;
  queryOffsets: Int32Array; queryData: Uint8Array; campaignOffsets: Int32Array; campaignData: Uint8Array;
  adgroupOffsets: Int32Array; adgroupData: Uint8Array; clicks: BigUint64Array; costMicros: BigInt64Array; conversions: Float64Array; hasCollision: Uint8Array;
}

export interface SieveCoreWasmExports {
  memory: WebAssembly.Memory;
  allocate_buffer: (size: number) => number; deallocate_buffer: (ptr: number, size: number) => void;
  alloc: (size: number) => number; dealloc: (ptr: number, size: number) => void;
  detect_schema: (ptr: number, len: number) => number; detect_currency_symbol: (ptr: number, len: number) => number;
  engine_new: () => number; engine_free: (ptr: number) => void; engine_reset: (ptr: number) => void;
  engine_ingest_chunk: (ptr: number, chunkPtr: number, chunkLen: number, isFinal: number) => number;
  engine_export_ngram_metrics: (ptr: number, n: number, outPtr: number, outCap: number) => number;
  engine_get_reporting_gap: (ptr: number, gapOutPtr: number) => number; engine_get_reporting_gap_micros: (ptr: number, gapOutPtr: number) => number;
  engine_get_raw_rows_evaluated: (ptr: number) => bigint; engine_get_unique_query_count: (ptr: number) => number;
  engine_detect_auction_collisions: (ptr: number, outPtr: number, outCap: number) => number;
  engine_detect_pmax_cannibalization: (ptr: number, outPtr: number, outCap: number) => number;
  engine_export_query_records: (ptr: number, outPtr: number, outCap: number) => number;
  engine_export_columnar_records: (ptr: number, outPtr: number, outCap: number) => number;
  engine_aggregate_fragmented_long_tail: (ptr: number, targetCpa: number, outPtr: number, outCap: number) => number;
  engine_aggregate_fragmented_long_tail_micros: (ptr: number, targetCpaMicros: bigint, outPtr: number, outCap: number) => number;
  engine_detect_match_type_dilution: (ptr: number, outPtr: number, outCap: number) => number;
  engine_add_exact_benchmark: (ptr: number, queryPtr: number, queryLen: number, benchmarkCpc: number) => number;
  engine_add_exact_benchmark_micros: (ptr: number, queryPtr: number, queryLen: number, benchmarkCpcMicros: bigint) => number;
  stats_calculate_wilson_score: (trials: bigint, successes: bigint, z: number, outPtr: number) => number;
  stats_calculate_beta_posterior: (trials: bigint, successes: bigint, priorAlpha: number, priorBeta: number, outPtr: number) => number;
  stats_beta_cdf: (a: number, b: number, x: number) => number;
  stats_calculate_cpa_drag: (cost: number, conversions: number, targetCpa: number, outPtr: number) => number;
  stats_calculate_cpa_drag_micros: (costMicros: bigint, conversions: number, targetCpaMicros: bigint, outPtr: number) => number;
  stats_calculate_reallocation_yield: (wasteMicros: bigint, marginalCpaMicros: bigint, gamma: number) => number;
  guard_new: () => number; guard_free: (ptr: number) => void;
  guard_add_safe_term: (ptr: number, termPtr: number, termLen: number, conversions: number) => number;
  guard_add_safe_term_micros: (ptr: number, termPtr: number, termLen: number, conversionsMicros: bigint) => number;
  guard_evaluate_negative: (ptr: number, candPtr: number, candLen: number, outPtr: number, outCap: number) => number;
  guard_evaluate_negative_with_mode: (ptr: number, candPtr: number, candLen: number, matchMode: number, outPtr: number, outCap: number) => number;
  linguistics_damerau_levenshtein: (s1Ptr: number, s1Len: number, s2Ptr: number, s2Len: number, maxDistance: number) => number;
  linguistics_phonetic_code: (srcPtr: number, srcLen: number, outPtr: number, outCap: number) => number;
  linguistics_cluster_tokens: (jsonPtr: number, jsonLen: number, outPtr: number, outCap: number) => number;
  matrix_evaluate_combinatorial_scale: (variationsCount: number) => number;
  sieve_filter_csv: (inPtr: number, inLen: number, col: number, op: number, queryPtr: number, queryLen: number, outPtr: number, outCap: number, statsPtr: number) => number;
  sieve_pipeline_new: () => number; sieve_pipeline_free: (ptr: number) => void; sieve_pipeline_reset: (ptr: number) => void;
  sieve_pipeline_set_filter: (ptr: number, col: number, op: number, queryPtr: number, queryLen: number) => number;
  sieve_pipeline_process_chunk: (ptr: number, inPtr: number, inLen: number, outPtr: number, outCap: number, statsPtr: number) => number;
  __wbindgen_externrefs?: WebAssembly.Table; __wbindgen_start?: () => void;
}

const REQUIRED_WASM_FNS: readonly (keyof SieveCoreWasmExports)[] = [
  'allocate_buffer', 'deallocate_buffer', 'alloc', 'dealloc', 'detect_schema', 'detect_currency_symbol', 'engine_new', 'engine_free',
  'engine_reset', 'engine_ingest_chunk', 'engine_export_ngram_metrics', 'engine_get_reporting_gap', 'engine_get_reporting_gap_micros',
  'engine_get_raw_rows_evaluated', 'engine_get_unique_query_count', 'engine_detect_auction_collisions', 'engine_detect_pmax_cannibalization',
  'engine_export_query_records', 'engine_export_columnar_records', 'engine_aggregate_fragmented_long_tail', 'engine_aggregate_fragmented_long_tail_micros',
  'engine_detect_match_type_dilution', 'engine_add_exact_benchmark', 'engine_add_exact_benchmark_micros', 'stats_calculate_wilson_score',
  'stats_calculate_beta_posterior', 'stats_beta_cdf', 'stats_calculate_cpa_drag', 'stats_calculate_cpa_drag_micros', 'stats_calculate_reallocation_yield',
  'guard_new', 'guard_free', 'guard_add_safe_term', 'guard_add_safe_term_micros', 'guard_evaluate_negative', 'guard_evaluate_negative_with_mode',
  'linguistics_damerau_levenshtein', 'linguistics_phonetic_code', 'linguistics_cluster_tokens', 'matrix_evaluate_combinatorial_scale',
];
const MAX_EXPORT_BYTES = 256 * 1024 * 1024;
const UTF8_ENCODER = new TextEncoder();
const UTF8_DECODER = new TextDecoder();

function toUint8Bytes(source: BufferSource): Uint8Array {
  const bytes = ArrayBuffer.isView(source) ? new Uint8Array(source.buffer, source.byteOffset, source.byteLength) : new Uint8Array(source);
  if (bytes.byteLength < 8 || bytes[0] !== 0x00 || bytes[1] !== 0x61 || bytes[2] !== 0x73 || bytes[3] !== 0x6d) {
    throw new SieveWasmError('WASM_INIT_ERROR', `Corrupt or truncated WebAssembly binary (${bytes.byteLength} bytes)`);
  }
  return bytes;
}

function validateWasmExports(raw: WebAssembly.Exports): SieveCoreWasmExports {
  if (!(raw.memory instanceof WebAssembly.Memory)) throw new SieveWasmError('WASM_INIT_ERROR', 'WASM module must export linear WebAssembly.Memory');
  for (const name of REQUIRED_WASM_FNS) if (typeof raw[name] !== 'function') throw new SieveWasmError('WASM_INIT_ERROR', `WASM missing export: ${String(name)}`);
  return raw as unknown as SieveCoreWasmExports;
}

export function parseColumnarBuffer(input: Uint8Array): ParsedColumnarBuffer {
  const buf = input.byteOffset % 8 === 0 ? input : input.slice();
  if (buf.byteLength === 0) {
    const empty = new Uint8Array(0);
    return { magic: 0x53494556, version: 1, rowCount: 0, queryOffsets: new Int32Array(0), queryData: empty, campaignOffsets: new Int32Array(0), campaignData: empty, adgroupOffsets: new Int32Array(0), adgroupData: empty, clicks: new BigUint64Array(0), costMicros: new BigInt64Array(0), conversions: new Float64Array(0), hasCollision: empty };
  }
  if (buf.byteLength < 80) throw new SieveWasmError('WASM_EXECUTION_ERROR', `Invalid columnar buffer length: ${buf.byteLength}`);
  const h = new DataView(buf.buffer, buf.byteOffset, 80);
  const magic = h.getUint32(0, true), version = h.getUint32(4, true), n = h.getUint32(8, true);
  if (magic !== 0x53494556 || version !== 1 || buf.byteLength < h.getUint32(76, true)) {
    throw new SieveWasmError('WASM_EXECUTION_ERROR', `Invalid 0x53494556 columnar header (magic=0x${magic.toString(16)}, version=${version})`);
  }
  return {
    magic, version, rowCount: n,
    queryOffsets: new Int32Array(buf.buffer, buf.byteOffset + h.getUint32(12, true), n + 1),
    queryData: buf.subarray(h.getUint32(20, true), h.getUint32(20, true) + h.getUint32(24, true)),
    campaignOffsets: new Int32Array(buf.buffer, buf.byteOffset + h.getUint32(28, true), n + 1),
    campaignData: buf.subarray(h.getUint32(36, true), h.getUint32(36, true) + h.getUint32(40, true)),
    adgroupOffsets: new Int32Array(buf.buffer, buf.byteOffset + h.getUint32(44, true), n + 1),
    adgroupData: buf.subarray(h.getUint32(52, true), h.getUint32(52, true) + h.getUint32(56, true)),
    clicks: new BigUint64Array(buf.buffer, buf.byteOffset + h.getUint32(60, true), n),
    costMicros: new BigInt64Array(buf.buffer, buf.byteOffset + h.getUint32(64, true), n),
    conversions: new Float64Array(buf.buffer, buf.byteOffset + h.getUint32(68, true), n),
    hasCollision: buf.subarray(h.getUint32(72, true), h.getUint32(72, true) + n),
  };
}

export class SieveWasmBridge {
  public readonly wasm: SieveCoreWasmExports;
  constructor(instance: WebAssembly.Instance) { this.wasm = validateWasmExports(instance.exports); }
  public get memoryBuffer(): ArrayBuffer { return this.wasm.memory.buffer; }
  public encodeUtf8(text: string): Uint8Array { return UTF8_ENCODER.encode(text); }
  public decodeUtf8(bytes: Uint8Array): string { return UTF8_DECODER.decode(bytes); }

  private static createImports(refHolder: { exports?: SieveCoreWasmExports }): WebAssembly.Imports {
    const initRefs = (): void => {
      const t = refHolder.exports?.__wbindgen_externrefs;
      if (t) { t.set(0, undefined); t.set(1024, undefined); t.set(1025, null); t.set(1026, true); t.set(1027, false); }
    };
    return { './sieve_core_bg.js': { __wbindgen_init_externref_table: initRefs }, __wbindgen_placeholder__: { __wbindgen_init_externref_table: initRefs }, wbg: {}, env: {} };
  }

  private static finalize(instance: WebAssembly.Instance, holder: { exports?: SieveCoreWasmExports }): SieveWasmBridge {
    const bridge = new SieveWasmBridge(instance);
    holder.exports = bridge.wasm;
    bridge.wasm.__wbindgen_start?.();
    return bridge;
  }

  private static resolveSourceUrl(source: string | URL): string | URL {
    if (typeof source !== 'string' || !source.startsWith('/')) return source;
    const origin = typeof globalThis !== 'undefined' ? globalThis.location?.origin : undefined;
    return origin && origin !== 'null' ? new URL(source, origin).href : source;
  }

  public static async init(source: BufferSource | WebAssembly.Module | Response | URL | string): Promise<SieveWasmBridge> {
    if (!source) throw new SieveWasmError('WASM_INIT_ERROR', 'Missing WebAssembly source');
    const holder: { exports?: SieveCoreWasmExports } = {}, imports = SieveWasmBridge.createImports(holder);
    try {
      if (source instanceof WebAssembly.Module) return SieveWasmBridge.finalize(await WebAssembly.instantiate(source, imports), holder);
      let rawBuffer: BufferSource;
      if (typeof source === 'string' || source instanceof URL) {
        const target = SieveWasmBridge.resolveSourceUrl(source);
        const res = await fetch(target);
        if (!res.ok) throw new SieveWasmError('WASM_INIT_ERROR', `Failed to fetch WASM from ${String(target)} (${res.status})`);
        rawBuffer = await res.arrayBuffer();
      } else if (source instanceof Response) {
        if (!source.ok) throw new SieveWasmError('WASM_INIT_ERROR', `Invalid WASM Response (${source.status})`);
        rawBuffer = await source.arrayBuffer();
      } else rawBuffer = source;
      const mod = await WebAssembly.compile(toUint8Bytes(rawBuffer) as BufferSource);
      return SieveWasmBridge.finalize(await WebAssembly.instantiate(mod, imports), holder);
    } catch (err) {
      if (err instanceof SieveWasmError) throw err;
      throw new SieveWasmError('WASM_INIT_ERROR', `WebAssembly init failed: ${err instanceof Error ? err.message : String(err)}`, err);
    }
  }

  public static initSync(source: WebAssembly.Module | BufferSource): SieveWasmBridge {
    const holder: { exports?: SieveCoreWasmExports } = {};
    try {
      const mod = source instanceof WebAssembly.Module ? source : new WebAssembly.Module(toUint8Bytes(source) as BufferSource);
      return SieveWasmBridge.finalize(new WebAssembly.Instance(mod, SieveWasmBridge.createImports(holder)), holder);
    } catch (err) {
      if (err instanceof SieveWasmError) throw err;
      throw new SieveWasmError('WASM_INIT_ERROR', `WebAssembly sync init failed: ${err instanceof Error ? err.message : String(err)}`, err);
    }
  }

  public alloc(size: number): number {
    const ptr = this.wasm.allocate_buffer(size);
    if (ptr === 0 && size > 0) throw new SieveWasmError('WASM_ALLOC_ERROR', `Failed to allocate ${size} bytes`);
    return ptr;
  }
  public dealloc(ptr: number, size: number): void { if (ptr !== 0 && size > 0) this.wasm.deallocate_buffer(ptr, size); }
  public readMemory(ptr: number, len: number): Uint8Array { return len <= 0 ? new Uint8Array(0) : new Uint8Array(this.wasm.memory.buffer, ptr, len).slice(); }
  public writeMemory(ptr: number, data: Uint8Array): void { if (data.length > 0) new Uint8Array(this.wasm.memory.buffer, ptr, data.length).set(data); }
  public withBuffer<T>(size: number, fn: (ptr: number) => T): T { const p = this.alloc(size); try { return fn(p); } finally { this.dealloc(p, size); } }
  public withMemory<T>(input: string | Uint8Array, fn: (ptr: number, len: number) => T): T {
    const data = typeof input === 'string' ? UTF8_ENCODER.encode(input) : input;
    const p = this.alloc(data.length);
    try { this.writeMemory(p, data); return fn(p, data.length); } finally { this.dealloc(p, data.length); }
  }
  public readBinaryOutput(fn: (outPtr: number, outCap: number) => number, initialCap: number = 65_536, retryOnZero: boolean = false): Uint8Array {
    for (let cap = Math.max(256, initialCap); cap <= MAX_EXPORT_BYTES; cap *= 2) {
      const res = this.withBuffer(cap, (ptr) => {
        const written = fn(ptr, cap);
        return (written === 0 && retryOnZero) || written >= cap ? null : this.readMemory(ptr, written);
      });
      if (res !== null) return res;
    }
    throw new SieveWasmError('WASM_EXECUTION_ERROR', `WASM output exceeded max export buffer (${MAX_EXPORT_BYTES} bytes)`);
  }
  public readJsonOutput<T>(fn: (outPtr: number, outCap: number) => number, initialCap: number = 65_536): T {
    const bytes = this.readBinaryOutput(fn, initialCap, false);
    if (bytes.length === 0) throw new SieveWasmError('WASM_EXECUTION_ERROR', 'WASM returned empty JSON output');
    return JSON.parse(UTF8_DECODER.decode(bytes)) as T;
  }

  public detectSchema(bytes: string | Uint8Array): PlatformSchema { return this.withMemory(bytes, (p, l) => this.wasm.detect_schema(p, l) as PlatformSchema); }
  public detectCurrencySymbol(bytes: string | Uint8Array): CurrencySymbol { return this.withMemory(bytes, (p, l) => this.wasm.detect_currency_symbol(p, l) as CurrencySymbol); }
  public calculateWilsonScore(trials: number | bigint, successes: number | bigint, z: number = 1.95996): WilsonScoreInterval { return this.withBuffer(16, (p) => { this.wasm.stats_calculate_wilson_score(BigInt(trials), BigInt(successes), z, p); const v = new Float64Array(this.wasm.memory.buffer, p, 2); return { lower: v[0], upper: v[1] }; }); }
  public calculateBetaPosterior(trials: number | bigint, successes: number | bigint, priorAlpha: number, priorBeta: number): BetaPosteriorResult { return this.withBuffer(32, (p) => { this.wasm.stats_calculate_beta_posterior(BigInt(trials), BigInt(successes), priorAlpha, priorBeta, p); const v = new Float64Array(this.wasm.memory.buffer, p, 4); return { alpha: v[0], beta: v[1], mean: v[2], variance: v[3] }; }); }
  public betaCdf(a: number, b: number, x: number): number { return this.wasm.stats_beta_cdf(a, b, x); }
  public calculateCpaDrag(cost: number, conversions: number, targetCpa: number): CpaDragResult { return this.withBuffer(24, (p) => { this.wasm.stats_calculate_cpa_drag(cost, conversions, targetCpa, p); const v = new Float64Array(this.wasm.memory.buffer, p, 3); return { realizedCpa: v[0], marginalDrag: v[1], wasteRatio: v[2] }; }); }
  public calculateCpaDragMicros(costMicros: bigint, conversions: number, targetCpaMicros: bigint): CpaDragMicrosResult { return this.withBuffer(24, (p) => { this.wasm.stats_calculate_cpa_drag_micros(costMicros, conversions, targetCpaMicros, p); const v = new BigInt64Array(this.wasm.memory.buffer, p, 3); return { realizedCpaMicros: v[0], marginalDragMicros: v[1], wasteRatioMicros: v[2] }; }); }
  public calculateReallocationYield(wasteMicros: bigint, marginalCpaMicros: bigint, gamma: number): number { return this.wasm.stats_calculate_reallocation_yield(wasteMicros, marginalCpaMicros, gamma); }
  public damerauLevenshtein(s1: string | Uint8Array, s2: string | Uint8Array, maxDistance: number = 2): number { return this.withMemory(s1, (p1, l1) => this.withMemory(s2, (p2, l2) => this.wasm.linguistics_damerau_levenshtein(p1, l1, p2, l2, maxDistance))); }
  public phoneticCode(input: string | Uint8Array): string { return this.withMemory(input, (sp, sl) => this.withBuffer(16, (op) => UTF8_DECODER.decode(this.readMemory(op, this.wasm.linguistics_phonetic_code(sp, sl, op, 16))))); }
  public clusterTokens(tokens: readonly string[]): TokenClusterJson[] { return this.withMemory(JSON.stringify(tokens), (p, l) => this.readJsonOutput<TokenClusterJson[]>((op, oc) => this.wasm.linguistics_cluster_tokens(p, l, op, oc))); }
  public evaluateCombinatorialScale(variationsCount: number): number { return this.wasm.matrix_evaluate_combinatorial_scale(variationsCount); }
  public createSession(): SieveStreamingSession { return new SieveStreamingSession(this); }
}
