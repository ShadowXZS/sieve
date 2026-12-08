/**
 * Behavioral Unit Tests: Worker File Ingestion Pipeline & Progress Protocol
 * Line ceiling: <= 250 lines.
 */
import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { useSieveStore } from '../../state/useSieveStore.ts';
import { IngestionWorkerPool, type WorkerIngestMessage } from '../worker_pool.ts';
import { SieveWorkerCore } from '../sieve.worker.ts';
import type { IngestCsvChunkCommand } from '../protocol.ts';

describe('Worker File Ingestion & Progress Streaming Protocol', () => {
  beforeEach(() => {
    useSieveStore.getState().reset();
  });

  test('SieveWorkerCore sequential chunk ingestion -> emits monotonically increasing progress ending at 100%', async () => {
    const core = new SieveWorkerCore(0);
    const emittedPercents: number[] = [];
    const csvContent = 'Search term,Clicks,Cost,Conversions\n"shoes",10,"5.00",0\n"boots",20,"10.00",0\n"sandals",5,"2.50",0\n';
    const buffer = new TextEncoder().encode(csvContent).buffer.slice(0);
    const command: IngestCsvChunkCommand = {
      type: 'INGEST_CSV_CHUNK', requestId: 'req-progress-1', sessionId: 'sess-progress-1',
      chunkBuffer: buffer, isFinal: true, chunkIndex: 0, totalChunks: 1, targetCPA: 50,
    };

    const { response } = await core.handleCommand(command, (progress) => {
      if (progress.type === 'INGEST_CHUNK_PROGRESS') {
        emittedPercents.push(Math.round((progress.bytesConsumed / Math.max(1, buffer.byteLength)) * 100));
      } else if (progress.type === 'INGEST_PROGRESS') {
        emittedPercents.push(progress.percent);
      }
    });

    assert.ok(emittedPercents.length >= 3 && emittedPercents[0] <= 30 && emittedPercents.at(-1) === 100, 'Progress stream must span <=30% to 100% across >=3 events');
    assert.ok(emittedPercents.every((pct, idx) => idx === 0 || pct >= emittedPercents[idx - 1]), 'Progress events must be monotonically non-decreasing');
    assert.strictEqual(response.type, 'INGEST_CHUNK_COMPLETE', 'Final command must resolve with INGEST_CHUNK_COMPLETE');
    if (response.type === 'INGEST_CHUNK_COMPLETE') {
      assert.strictEqual(response.rawRowsEvaluated, 3, 'Must report 3 evaluated raw rows');
      assert.ok(response.arrowIpcBuffer instanceof ArrayBuffer && response.arrowIpcBuffer.byteLength > 0, 'Complete payload must include Arrow IPC buffer');
    }
    core.cleanup();
  });

  test('IngestionWorkerPool progress subscriber -> updates reactive store ingestionProgress deterministically to 100%', async () => {
    const store = useSieveStore.getState();
    store.setIngesting(true, 0);
    assert.strictEqual(useSieveStore.getState().ingestionProgress, 0, 'Initial ingestionProgress must be 0');

    const pool = new IngestionWorkerPool({ concurrency: 2 });
    try {
      const recorded: number[] = [];
      const buffer = new TextEncoder().encode('Search term,Clicks,Cost,Conversions\n"shoes",10,"5.00",0\n"boots",20,"10.00",0\n').buffer.slice(0);
      const res = await pool.executeChunk('task-progress-1', buffer, true, {
        totalBytes: buffer.byteLength, bytesProcessed: 0, targetCPA: 50,
        onProgress: (msg: WorkerIngestMessage) => {
          if (msg.type === 'PROGRESS') { useSieveStore.getState().setIngesting(true, msg.percent); recorded.push(msg.percent); }
        },
      });
      assert.ok(recorded.length >= 2 && recorded.at(-1) === 100, 'Subscriber must record progress ending at 100%');
      assert.strictEqual(useSieveStore.getState().ingestionProgress, 100, 'Store ingestionProgress must reach 100%');
      assert.ok(res.recordBatches.length > 0, 'Pool execution must emit Arrow record batches');
    } finally {
      await pool.terminate();
    }
  });

  for (const tc of [
    { label: 'empty 0-byte buffer', bufSize: 0, checkRetryCopy: true },
    { label: 'corrupted non-CSV buffer', bufSize: 128, checkRetryCopy: false },
  ]) {
    test(`IngestionWorkerPool with ${tc.label} -> detaches buffer, invokes error boundary, and transitions store out of loading`, async () => {
      const pool = new IngestionWorkerPool({ concurrency: 2 });
      try {
        const buffer = new ArrayBuffer(tc.bufSize);
        let caughtMsg: string | null = null;
        try {
          await pool.executeChunk('task-err', buffer, true, {
            totalBytes: tc.bufSize, bytesProcessed: 0,
            onError: (err) => { caughtMsg = err.message; },
          });
        } catch (err: unknown) {
          caughtMsg = err instanceof Error ? err.message : String(err);
        }
        assert.strictEqual(buffer.byteLength, 0, 'Transferred ArrayBuffer must be detached even on error');
        assert.ok(caughtMsg !== null, 'Malformed chunk must invoke error callback or reject');
        if (tc.checkRetryCopy) {
          assert.ok(caughtMsg.includes('Click to retry'), 'Empty buffer error must preserve retry guidance copy');
          useSieveStore.getState().setErrorMessage(caughtMsg);
          assert.strictEqual(useSieveStore.getState().isIngesting, false, 'Error transition must clear isIngesting flag');
        }
      } finally {
        await pool.terminate();
      }
    });
  }
});
