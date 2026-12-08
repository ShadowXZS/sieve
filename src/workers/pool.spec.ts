/**
 * Behavioral Unit Tests: Multithreaded Web Worker Orchestrator & Worker Pool
 * File line ceiling: <= 250 lines.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SieveWorkerPool } from './worker_pool.ts';
import type { WorkerCommand } from './protocol.ts';

const sampleCsv = [
  'Search term,Match type,Campaign,Ad group,Impressions,Clicks,Cost,Conversions,Conv. value',
  'running shoes,Exact match,Search - Shoes,Running,1500,120,$144.50,12,$360.00',
  'trail hiking boots,Phrase match,Search - Boots,Hiking,800,40,$80.00,0,$0.00',
  'best outdoor sandals,Broad match,Search - Sandals,Sandals,500,25,$50.00,0,$0.00',
  'cheap running shoes,Broad match,Search - Shoes,Running,400,15,$30.00,0,$0.00',
  'free running shoes,Broad match,Search - Shoes,Running,300,8,$12.00,0,$0.00',
].join('\n');

test('parseAndIngest with raw CSV ArrayBuffer -> detaches input buffer and returns unified payload without thread starvation', async () => {
  const pool = new SieveWorkerPool({ concurrency: 4 });
  try {
    const buffer = new TextEncoder().encode(sampleCsv).buffer.slice(0);
    const result = await pool.parseAndIngest(buffer);
    assert.strictEqual(buffer.byteLength, 0, 'Raw CSV buffer must be detached post-transfer');
    assert.ok(result.recordCount >= 5 && result.candidates.length > 0, 'Must parse >= 5 records and emit candidates');
    assert.ok(result.arrowIpcBuffer instanceof ArrayBuffer && result.arrowIpcBuffer.byteLength > 0, 'Must return non-empty Arrow IPC buffer');
    assert.strictEqual(pool.busyWorkersCount, 0, 'All worker slots must return to idle');
  } finally {
    await pool.terminateAll();
  }
});

test('refilterThresholds after ingestion -> re-evaluates rules under 10ms without reparsing', async () => {
  const pool = new SieveWorkerPool({ concurrency: 2 });
  try {
    await pool.parseAndIngest(new TextEncoder().encode(sampleCsv).buffer.slice(0));
    const t0 = performance.now();
    const res = await pool.refilterThresholds({ minClicks: 20, confidenceThreshold: 0.7 });
    const duration = performance.now() - t0;

    assert.ok(duration < 10, `Re-evaluation took ${duration.toFixed(2)}ms; must stay under 10ms`);
    assert.ok(res.candidates.length > 0 && res.candidates.every((c) => c.clicks >= 20 && c.confidenceScore >= 0.7), 'Filtered candidates must satisfy minClicks >= 20 and confidence >= 0.7');
    assert.strictEqual(res.reparsed, false, 'Refilter must not re-trigger file parsing');
  } finally {
    await pool.terminateAll();
  }
});

test('terminateAll on active worker pool -> purges workers and rejects subsequent dispatch', async () => {
  const pool = new SieveWorkerPool({ concurrency: 3 });
  assert.strictEqual(pool.activeWorkersCount, 3, 'Pool must initialize 3 active workers');
  await pool.terminateAll();
  assert.deepEqual([pool.activeWorkersCount, pool.busyWorkersCount, pool.queueDepth], [0, 0, 0], 'Pool counters must zero after termination');
  await assert.rejects(pool.parseAndIngest(new ArrayBuffer(64)), /terminated/i, 'Dispatching to terminated pool must reject');
});

test('parseAndIngest with malformed binary payload -> emits typed error and preserves pool availability', async () => {
  const pool = new SieveWorkerPool({ concurrency: 2 });
  try {
    let caught: { code?: string; message?: string } | null = null;
    try {
      await pool.parseAndIngest(new Uint8Array([0x00, 0x01, 0x02, 0x03, 0x04]).buffer);
    } catch (err: unknown) {
      caught = err as { code?: string; message?: string };
    }
    assert.ok(caught && (caught.code === 'TASK_ERROR' || caught.code === 'PARSE_ERROR' || caught.message?.includes('PARSE_ERROR')), 'Malformed payload must raise typed TASK_ERROR or PARSE_ERROR');
    const recovery = await pool.parseAndIngest(new TextEncoder().encode(sampleCsv).buffer.slice(0));
    assert.ok(recovery.recordCount > 0 && pool.activeWorkersCount === 2, 'Pool must remain healthy for subsequent valid requests');
  } finally {
    await pool.terminateAll();
  }
});

for (const tc of [
  { requested: 1, expected: 2, label: 'below minimum' },
  { requested: 32, expected: 16, label: 'above maximum' },
]) {
  test(`SieveWorkerPool concurrency ${tc.label} (${tc.requested}) -> clamps to ${tc.expected} threads`, async () => {
    const pool = new SieveWorkerPool({ concurrency: tc.requested });
    assert.strictEqual(pool.concurrency, tc.expected, `Requested concurrency ${tc.requested} must clamp to ${tc.expected}`);
    await pool.terminateAll();
  });
}

test('INGEST_CSV_CHUNK streaming across 4MB chunks -> ingests 100,000 rows losslessly and detaches buffers', async () => {
  const csvPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../tests/google_ads_search_terms_100k.csv');
  const csvBytes = new Uint8Array(await fs.readFile(csvPath));
  const pool = new SieveWorkerPool({ concurrency: 2 });
  try {
    const chunkSize = 4 * 1024 * 1024;
    const totalChunks = Math.ceil(csvBytes.length / chunkSize);
    let lastRes: Record<string, unknown> = {};
    for (let i = 0; i < totalChunks; i++) {
      const chunkBuf = csvBytes.slice(i * chunkSize, Math.min((i + 1) * chunkSize, csvBytes.length)).buffer;
      lastRes = await pool.execute({ type: 'INGEST_CSV_CHUNK', requestId: `100k_${i}`, sessionId: 'session_100k_pinned', chunkBuffer: chunkBuf, isFinal: i === totalChunks - 1, chunkIndex: i, totalChunks });
      assert.strictEqual(chunkBuf.byteLength, 0, `Chunk ${i} ArrayBuffer must detach post-transfer`);
    }
    assert.strictEqual(lastRes.type, 'INGEST_CHUNK_COMPLETE', 'Final chunk must resolve INGEST_CHUNK_COMPLETE');
    assert.strictEqual(lastRes.rawRowsEvaluated, 100_000, 'Must ingest exact 100,000 rows losslessly');
    assert.ok(lastRes.arrowIpcBuffer instanceof ArrayBuffer && lastRes.arrowIpcBuffer.byteLength > 0, 'Complete payload must include Arrow IPC buffer');
  } finally {
    await pool.terminateAll();
  }
});

test('WorkerCommand contract suite -> executes schema, math, guard, and reset commands deterministically', async () => {
  const pool = new SieveWorkerPool({ concurrency: 2 });
  try {
    const sid = 'sess_contract_1';
    const commandCases: ReadonlyArray<{ cmd: WorkerCommand; check: (res: Record<string, unknown>) => void }> = [
      {
        cmd: { type: 'DETECT_PLATFORM_SCHEMA', requestId: 'cmd_schema', sessionId: sid, headerBuffer: new TextEncoder().encode('Search term,Clicks,Cost,Conversions\n"shoes",10,"20.00",1\n').buffer },
        check: (r) => assert.ok(r.type === 'DETECT_PLATFORM_SCHEMA_RESULT' && r.schema === 1, 'Schema detection must identify Google Ads (1)'),
      },
      {
        cmd: { type: 'CALCULATE_WILSON_SCORE', requestId: 'cmd_wilson', sessionId: sid, trials: 100, successes: 0, z: 1.96 },
        check: (r) => { const b = r.bounds as { upper: number }; assert.ok(r.type === 'CALCULATE_WILSON_SCORE_RESULT' && b.upper > 0 && b.upper < 0.1, 'Wilson upper bound must lie in (0, 0.1)'); },
      },
      {
        cmd: { type: 'CALCULATE_BETA_CONFIDENCE', requestId: 'cmd_beta', sessionId: sid, trials: 50, successes: 0, priorAlpha: 1, priorBeta: 10, thresholdRate: 0.05 },
        check: (r) => assert.ok(r.type === 'CALCULATE_BETA_CONFIDENCE_RESULT' && (r.probabilityBelowThreshold as number) > 0.5, 'Beta confidence probability must exceed 0.5'),
      },
      {
        cmd: { type: 'CALCULATE_CPA_DRAG', requestId: 'cmd_cpa', sessionId: sid, cost: 200, conversions: 2, targetCPA: 50 },
        check: (r) => assert.strictEqual((r.cpaMetrics as { realizedCPA: number }).realizedCPA, 100, 'Realized CPA must equal 100'),
      },
      {
        cmd: { type: 'GUARD_ADD_SAFE_TERMS', requestId: 'cmd_safe', sessionId: sid, safeTerms: [{ term: 'running shoes', conversions: 10 }] },
        check: () => {},
      },
      {
        cmd: { type: 'GUARD_EVALUATE_CANDIDATES', requestId: 'cmd_eval', sessionId: sid, candidates: ['shoes', 'sandals'], matchMode: 'BROAD_TOKEN_SUBSET' },
        check: (r) => assert.deepEqual((r.evaluations as Array<{ has_collision: boolean }>).map((e) => e.has_collision), [true, false], 'Guard must flag "shoes" collision and clear "sandals"'),
      },
      {
        cmd: { type: 'RESET_ENGINE', requestId: 'cmd_reset', sessionId: sid },
        check: (r) => assert.strictEqual(r.type, 'RESET_ENGINE_SUCCESS', 'Reset command must emit RESET_ENGINE_SUCCESS'),
      },
    ];
    for (const tc of commandCases) tc.check(await pool.execute(tc.cmd));
  } finally {
    await pool.terminateAll();
  }
});
