/**
 * Worker Protocol Transferable Integrity & Worker Pool Concurrency Tests
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { getTransferables, type WorkerCommand } from '../../src/workers/protocol.ts';
import { SieveWorkerPool } from '../../src/workers/worker_pool.ts';

test('getTransferables + MessageChannel dispatch -> detaches 4MB ArrayBuffer on sender and delivers intact payload', async () => {
  const payloadSize = 4 * 1024 * 1024;
  const buffer = new ArrayBuffer(payloadSize);
  new Uint8Array(buffer).set(Array.from({ length: 100 }, (_, i) => i & 0xff));

  const command: WorkerCommand = { type: 'INGEST_CSV_CHUNK', requestId: 'req-transfer-test-1', chunkBuffer: buffer, isFinal: true };
  const transferables = getTransferables(command);
  assert.strictEqual(transferables[0], buffer, 'getTransferables must extract chunkBuffer');

  const { MessageChannel } = await import('node:worker_threads');
  const { port1, port2 } = new MessageChannel();
  try {
    const receivedPromise = new Promise<{ buf: ArrayBuffer }>((resolve) => port2.once('message', resolve));
    port1.postMessage({ buf: command.chunkBuffer }, [command.chunkBuffer]);
    assert.strictEqual(buffer.byteLength, 0, 'Sender ArrayBuffer must detach immediately post-transfer');
    assert.strictEqual((await receivedPromise).buf.byteLength, payloadSize, 'Receiver must obtain full 4MB payload');
  } finally {
    port1.close();
    port2.close();
  }
});

test('SieveWorkerPool concurrent dispatch across 4 workers -> balances 12 tasks round-robin and drains queue', async () => {
  const poolSize = 4;
  const pool = new SieveWorkerPool({ concurrency: poolSize });
  assert.deepEqual({ c: pool.concurrency, a: pool.activeWorkersCount, b: pool.busyWorkersCount }, { c: 4, a: 4, b: 0 }, 'Pool must initialize 4 idle workers');

  try {
    const sampleCsv = 'Search keyword,Clicks,Cost,Conversions\n"shoes",10,"20.00",2\n';
    const workerIds: number[] = [];
    const results = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        pool.executeIngestion(`task-${i}`, new TextEncoder().encode(sampleCsv).buffer.slice(0), true).then((r) => {
          workerIds.push(r.workerId);
          return r;
        })
      )
    );
    assert.ok(results.every((r) => r.statusCode === 0), 'All 12 concurrent tasks must succeed');

    const counts = new Map<number, number>();
    for (const id of workerIds) counts.set(id, (counts.get(id) || 0) + 1);
    assert.strictEqual(counts.size, poolSize, 'All 4 workers must share round-robin execution');
    assert.ok(Array.from(counts.values()).every((n) => n >= 2), 'Each worker must receive balanced load');
    assert.deepEqual({ q: pool.queueDepth, b: pool.busyWorkersCount }, { q: 0, b: 0 }, 'Queue and busy count must return to 0');
  } finally {
    await pool.terminate();
  }
});

test('SieveWorkerPool on corrupted binary chunk -> emits PARSE_ERROR/INVALID_SCHEMA and recovers for valid CSV', async () => {
  const pool = new SieveWorkerPool({ concurrency: 2 });
  try {
    let caught: Error | null = null;
    try {
      await pool.executeIngestion('corrupt-task-1', new Uint8Array([0xde, 0xad, 0xbe, 0xef, 0x00, 0x01, 0x02, 0x03]).buffer, true);
    } catch (err: unknown) {
      caught = err as Error;
    }
    assert.ok(caught && (caught.message.includes('PARSE_ERROR') || caught.message.includes('INVALID_SCHEMA')), 'Corrupted payload must emit typed parse/schema error');

    const recovery = await pool.executeIngestion('recovery-task-2', new TextEncoder().encode('Search keyword,Clicks,Cost,Conversions\n"running shoes",15,"30.00",3\n').buffer.slice(0), true);
    assert.strictEqual(recovery.statusCode, 0, 'Pool must process subsequent valid CSV after error');
  } finally {
    await pool.terminate();
  }
});

test('SieveWorkerPool terminate -> cleans up all workers and rejects post-termination execution', async () => {
  const pool = new SieveWorkerPool({ concurrency: 3 });
  const buf = new TextEncoder().encode('Search keyword,Clicks,Cost,Conversions\n"sneakers",5,"10.00",1\n').buffer.slice(0);
  await pool.executeIngestion('warmup-task', buf, true);
  assert.strictEqual(pool.activeWorkersCount, 3, 'All 3 workers must be active before termination');

  await pool.terminate();
  assert.deepEqual({ a: pool.activeWorkersCount, b: pool.busyWorkersCount }, { a: 0, b: 0 }, 'Worker counts must zero after terminate()');
  await assert.rejects(pool.executeIngestion('post-term-task', new TextEncoder().encode('a,b\n1,2\n').buffer.slice(0), true), /terminated/, 'Terminated pool must reject new tasks');
});

test('SieveWorkerPool 100MB 4-chunk ingestion -> detaches all buffers immediately without blocking main event loop', async () => {
  const pool = new SieveWorkerPool({ concurrency: 4 });
  try {
    const chunkSize = 25 * 1024 * 1024;
    const enc = new TextEncoder();
    const headerBytes = enc.encode('Search keyword,Clicks,Cost,Conversions\n');
    const rowBytes = enc.encode('"nike air zoom pegasus running shoe 2026",10,"25.00",1\n');
    const chunkBuffers = Array.from({ length: 4 }, () => {
      const u8 = new Uint8Array(chunkSize);
      u8.set(headerBytes, 0);
      let off = headerBytes.length;
      while (off + rowBytes.length <= chunkSize) { u8.set(rowBytes, off); off += rowBytes.length; }
      return u8.buffer;
    });

    let tickCount = 0;
    const tickInterval = setInterval(() => { tickCount++; }, 10);
    const promises = chunkBuffers.map((buf, idx) => pool.executeIngestion(`100mb-chunk-${idx}`, buf, idx === 3));
    for (const b of chunkBuffers) assert.strictEqual(b.byteLength, 0, 'All 25MB buffers must detach on dispatch');

    const results = await Promise.all(promises);
    clearInterval(tickInterval);
    assert.ok(results.every((r) => r.statusCode === 0) && tickCount >= 1, 'All 4 chunks must succeed without blocking main thread ticks');
  } finally {
    await pool.terminate();
  }
});
