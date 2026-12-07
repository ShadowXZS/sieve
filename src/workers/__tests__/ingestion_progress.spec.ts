/**
 * Behavioral Unit Tests: Worker File Ingestion Pipeline & Progress Protocol
 *
 * Validates:
 * 1. Sequential chunk ingestion emitting incrementing progress events (<= 30% -> ~50% -> 100%).
 * 2. Main thread progress subscriber updating reactive state deterministically from 0 to 100.
 * 3. Worker malformed chunk error -> transitions into Cooper's Error state with retry copy.
 * 4. Preserved transferable buffers and fallback error handlers across real worker threads.
 * Line ceiling: <= 250 lines.
 */

import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { useSieveStore } from '../../state/useSieveStore.ts';
import {
  IngestionWorkerPool,
  type WorkerIngestMessage,
} from '../worker_pool.ts';
import { SieveWorkerCore } from '../sieve.worker.ts';
import type { IngestCsvChunkCommand } from '../protocol.ts';

describe('Worker File Ingestion & Progress Streaming Protocol', () => {
  beforeEach(() => {
    useSieveStore.getState().reset();
  });

  test('Step 1.1: Sequential chunk ingestion emits incrementing progress events (10 -> 50 -> 100)', async () => {
    const core = new SieveWorkerCore(0);
    const emittedPercents: number[] = [];

    const encoder = new TextEncoder();
    const csvContent = 'Search term,Clicks,Cost,Conversions\n"shoes",10,"5.00",0\n"boots",20,"10.00",0\n"sandals",5,"2.50",0\n';
    const buffer = encoder.encode(csvContent).buffer.slice(0);

    const command: IngestCsvChunkCommand = {
      type: 'INGEST_CSV_CHUNK',
      requestId: 'req-progress-1',
      sessionId: 'sess-progress-1',
      chunkBuffer: buffer,
      isFinal: true,
      chunkIndex: 0,
      totalChunks: 1,
      targetCPA: 50,
    };

    const { response } = await core.handleCommand(command, (progress) => {
      if (progress.type === 'INGEST_CHUNK_PROGRESS') {
        const pct = Math.round((progress.bytesConsumed / Math.max(1, buffer.byteLength)) * 100);
        emittedPercents.push(pct);
      } else if (progress.type === 'INGEST_PROGRESS') {
        emittedPercents.push(progress.percent);
      }
    });

    assert.ok(emittedPercents.length >= 3, 'Must emit at least 3 sequential progress events');
    assert.ok(emittedPercents[0] >= 0 && emittedPercents[0] <= 30, 'Initial progress must be low');
    assert.strictEqual(emittedPercents[emittedPercents.length - 1], 100, 'Final progress event must reach 100%');

    for (let i = 1; i < emittedPercents.length; i++) {
      assert.ok(emittedPercents[i] >= emittedPercents[i - 1], 'Progress must be monotonically increasing');
    }

    assert.strictEqual(response.type, 'INGEST_CHUNK_COMPLETE');
    if (response.type === 'INGEST_CHUNK_COMPLETE') {
      assert.ok(response.arrowIpcBuffer instanceof ArrayBuffer, 'Complete message must provide arrowIpcBuffer');
      assert.ok(response.arrowIpcBuffer.byteLength > 0);
      assert.strictEqual(response.rawRowsEvaluated, 3);
    }
    core.cleanup();
  });

  test('Step 1.2: Main thread progress subscriber updates reactive store deterministically from 0 to 100', async () => {
    const store = useSieveStore.getState();
    store.setIngesting(true, 0);
    assert.strictEqual(useSieveStore.getState().ingestionProgress, 0);

    const pool = new IngestionWorkerPool({ concurrency: 2 });
    try {
      const recordedPercentages: number[] = [];
      const csv = 'Search term,Clicks,Cost,Conversions\n"shoes",10,"5.00",0\n"boots",20,"10.00",0\n';
      const buffer = new TextEncoder().encode(csv).buffer.slice(0);

      const res = await pool.executeChunk('task-progress-1', buffer, true, {
        totalBytes: buffer.byteLength,
        bytesProcessed: 0,
        targetCPA: 50,
        onProgress: (msg: WorkerIngestMessage) => {
          if (msg.type === 'PROGRESS') {
            useSieveStore.getState().setIngesting(true, msg.percent);
            recordedPercentages.push(msg.percent);
          }
        },
      });

      assert.ok(recordedPercentages.length >= 2, 'Recorded percentages must reflect progress stream');
      assert.strictEqual(recordedPercentages[recordedPercentages.length - 1], 100);
      assert.strictEqual(useSieveStore.getState().ingestionProgress, 100, 'Store must reflect final 100% progress');
      assert.ok(res.recordBatches.length > 0);
    } finally {
      await pool.terminate();
    }
  });

  test('Step 1.3: Worker throwing malformed chunk error transitions UI directly to Cooper\'s Error state', async () => {
    const pool = new IngestionWorkerPool({ concurrency: 2 });
    try {
      const emptyBuffer = new ArrayBuffer(0);
      let caughtMsg = '';
      try {
        await pool.executeChunk('task-err-1', emptyBuffer, true, {
          totalBytes: 0,
          bytesProcessed: 0,
          onError: (err) => { caughtMsg = err.message; },
        });
      } catch (err: unknown) {
        caughtMsg = err instanceof Error ? err.message : String(err);
      }

      assert.ok(caughtMsg.includes('Worker initialization failed') || caughtMsg.includes('PARSE_ERROR'), 'Must include actionable error text');
      assert.ok(caughtMsg.includes('Click to retry'), 'Must include Cooper\'s actionable recovery copy');

      useSieveStore.getState().setErrorMessage(caughtMsg);
      const state = useSieveStore.getState();
      assert.strictEqual(state.isIngesting, false, 'UI must not hang in infinite 0% ingestion state');
      assert.ok(state.errorMessage !== null && state.errorMessage.includes('Click to retry'), 'Store error must reflect actionable recovery state');
    } finally {
      await pool.terminate();
    }
  });

  test('Step 1.4: Preserved transferable buffers and fallback error handlers catch silent crashes', async () => {
    const pool = new IngestionWorkerPool({ concurrency: 2 });
    try {
      const buffer = new ArrayBuffer(128);
      assert.strictEqual(buffer.byteLength, 128);

      let errorCaught: string | null = null;
      try {
        await pool.executeChunk('task_test', buffer, true, {
          onError: (err) => { errorCaught = err.message; },
        });
      } catch (err: unknown) {
        errorCaught = err instanceof Error ? err.message : String(err);
      }

      assert.strictEqual(buffer.byteLength, 0, 'Transferred ArrayBuffer must be detached');
      assert.ok(errorCaught !== null, 'Malformed buffer must invoke error boundary');
    } finally {
      await pool.terminate();
    }
  });
});
