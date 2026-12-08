import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../../src/config/env.ts';
import { SieveWasmBridge } from '../../src/sieve.ts';

const ROOT = process.cwd();
const WASM_PATH = path.resolve(ROOT, 'Public/sieve_core_bg.wasm');
const CHUNK_LIMIT = 16 * 1024 * 1024;
const ROW_STR = '"best running shoes for men 2026",Broad match,Search - US,Broad - Shoes,12,"24.50",1\n';
const HEADER_STR = 'Search term,Match type,Campaign,Ad group,Clicks,Cost,Conversions\n';

function buildRepeatedRows(rowBytes: Uint8Array, rowCount: number, headerBytes?: Uint8Array): Uint8Array {
  const hdrLen = headerBytes ? headerBytes.length : 0;
  const buf = new Uint8Array(hdrLen + rowCount * rowBytes.length);
  if (headerBytes) buf.set(headerBytes, 0);
  let offset = hdrLen;
  for (let i = 0; i < rowCount; i++) {
    buf.set(rowBytes, offset);
    offset += rowBytes.length;
  }
  assert.strictEqual(buf[buf.length - 1], 0x0a, 'Synthetic chunk must be newline-aligned');
  return buf;
}

test('600 MB Throughput & Memory Load Gate -> streams 16 MB newline-aligned chunks and reclaims memory via engine_free', async () => {
  assert.strictEqual(config.maxIngestMb, 600, 'VITE_MAX_INGEST_MB must default to 600 MB');

  const wasmBytes = new Uint8Array(fs.readFileSync(WASM_PATH));
  const bridge = await SieveWasmBridge.init(wasmBytes);
  const enc = new TextEncoder();
  const headerBytes = enc.encode(HEADER_STR);
  const rowBytes = enc.encode(ROW_STR);

  const targetBytes = config.maxIngestMb * 1024 * 1024;
  const totalRows = Math.floor((targetBytes - headerBytes.length) / rowBytes.length);
  const firstChunkRows = Math.floor((CHUNK_LIMIT - headerBytes.length) / rowBytes.length);
  const fullChunkRows = Math.floor(CHUNK_LIMIT / rowBytes.length);

  const firstChunk = buildRepeatedRows(rowBytes, firstChunkRows, headerBytes);
  const fullChunk = buildRepeatedRows(rowBytes, fullChunkRows);

  const baselineHeap = process.memoryUsage().heapUsed;
  const streamAndVerify = (rowsTarget: number): { elapsedMs: number; streamedBytes: number; pagesAfter: number } => {
    const enginePtr = bridge.wasm.engine_new();
    assert.ok(enginePtr > 0, 'engine_new must allocate non-zero handle');
    let streamedBytes = 0;
    let remainingRows = rowsTarget;
    const t0 = performance.now();
    try {
      let chunkIdx = 0;
      while (remainingRows > 0) {
        const isFirst = chunkIdx === 0;
        const maxRows = isFirst ? firstChunkRows : fullChunkRows;
        const takeRows = Math.min(remainingRows, maxRows);
        const isFinal = remainingRows - takeRows === 0;
        const payload =
          isFirst && takeRows === firstChunkRows
            ? firstChunk
            : !isFirst && takeRows === fullChunkRows
              ? fullChunk
              : buildRepeatedRows(rowBytes, takeRows, isFirst ? headerBytes : undefined);

        assert.strictEqual(payload[payload.length - 1], 0x0a, `Chunk ${chunkIdx} must end on newline`);
        assert.ok(payload.byteLength <= CHUNK_LIMIT, `Chunk ${chunkIdx} must not exceed 16 MB`);

        const status = bridge.withMemory(payload, (ptr, len) =>
          bridge.wasm.engine_ingest_chunk(enginePtr, ptr, len, isFinal ? 1 : 0)
        );
        assert.strictEqual(status, 0, `Chunk ${chunkIdx} ingestion must return status 0`);
        streamedBytes += payload.byteLength;
        remainingRows -= takeRows;
        chunkIdx++;
      }

      const elapsedMs = performance.now() - t0;
      assert.strictEqual(
        bridge.wasm.engine_get_raw_rows_evaluated(enginePtr),
        BigInt(rowsTarget),
        'Raw rows evaluated must match exact synthetic row count'
      );

      const gap = bridge.withBuffer(48, (outPtr) => {
        const st = bridge.wasm.engine_get_reporting_gap_micros(enginePtr, outPtr);
        assert.strictEqual(st, 0);
        return new BigInt64Array(bridge.memoryBuffer, outPtr, 6).slice();
      });
      assert.strictEqual(gap[1], BigInt(rowsTarget) * 12n, 'Aggregated clicks must reconcile deterministically');
      assert.strictEqual(gap[4], BigInt(rowsTarget) * 24_500_000n, 'Aggregated cost micros must reconcile deterministically');

      return { elapsedMs, streamedBytes, pagesAfter: bridge.memoryBuffer.byteLength / 65536 };
    } finally {
      bridge.wasm.engine_free(enginePtr);
    }
  };

  const run1 = streamAndVerify(totalRows);
  const mbStreamed = run1.streamedBytes / (1024 * 1024);
  const throughputMbps = mbStreamed / Math.max(0.001, run1.elapsedMs / 1000);
  console.log(
    `[LOAD 600MB] Streamed ${mbStreamed.toFixed(2)} MB (${totalRows.toLocaleString()} rows) in ${run1.elapsedMs.toFixed(1)} ms (${throughputMbps.toFixed(1)} MB/s), WASM=${(bridge.memoryBuffer.byteLength / (1024 * 1024)).toFixed(1)} MB`
  );

  assert.ok(mbStreamed >= 599.9, `Expected ~600 MB streamed, got ${mbStreamed.toFixed(2)} MB`);
  assert.ok(bridge.memoryBuffer.byteLength < 512 * 1024 * 1024, 'WASM linear memory must remain bounded below 512 MB');

  // Second streaming pass verifies engine_free released internal allocations for deterministic reuse
  const run2 = streamAndVerify(totalRows);
  assert.strictEqual(
    run2.pagesAfter,
    run1.pagesAfter,
    `WASM linear memory pages must not grow across consecutive 600 MB runs after engine_free (${run1.pagesAfter} vs ${run2.pagesAfter})`
  );

  const heapGrowthMb = (process.memoryUsage().heapUsed - baselineHeap) / (1024 * 1024);
  assert.ok(heapGrowthMb < 128, `JS heap growth must stay bounded (<128 MB), got ${heapGrowthMb.toFixed(2)} MB`);
});
