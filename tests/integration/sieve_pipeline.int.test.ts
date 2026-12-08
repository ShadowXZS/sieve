import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { config } from '../../src/config/env.ts';
import { SieveWorkerCore } from '../../src/workers/sieve.worker.ts';
import { useSieveStore } from '../../src/state/useSieveStore.ts';
import { computeExecutiveAnalytics, computeFragmentedLongTail } from '../../src/utils/executiveAnalytics.ts';
import { calculateReallocationModel, reconcilePdfSnapshot } from '../../src/reports/reallocation.ts';
import { generateGoogleAdsEditorTsv } from '../../src/formatters/platform_exporters.ts';
import { parseSearchTermReport } from '../../src/adapters/parsers/search_term_parser.ts';
import { AuditOnePager } from '../../src/reports/pdf/AuditOnePager.tsx';
import { ForensicDeck } from '../../src/reports/pdf/ForensicDeck.tsx';
import { generatePdfBlob, verifyPdfSignature } from '../../src/reports/pdf/renderer.ts';

const ROOT = process.cwd();
const CSV_100K = path.resolve(ROOT, 'tests/google_ads_search_terms_100k.csv');
const CSV_200K = path.resolve(ROOT, 'tests/google_ads_search_terms_200k.csv');

function tokenize(q: string): string[] {
  return q.toLowerCase().replace(/[\[\]"']/g, '').match(/[a-z0-9_\u0080-\uffff]+/g) ?? [];
}

function matchesNegativeRule(keywordCol: string, criterionType: string, query: string): boolean {
  const qToks = tokenize(query);
  const rToks = tokenize(keywordCol);
  if (rToks.length === 0) return false;
  if (criterionType === 'Exact') return qToks.join(' ') === rToks.join(' ');
  if (criterionType === 'Phrase') {
    if (qToks.length < rToks.length) return false;
    for (let i = 0; i <= qToks.length - rToks.length; i++) {
      if (rToks.every((tok, j) => qToks[i + j] === tok)) return true;
    }
    return false;
  }
  const qSet = new Set(qToks);
  return rToks.every((t) => qSet.has(t));
}

async function runStreamingPipeline(csvPath: string, sessionId: string) {
  const csvBuffer = fs.readFileSync(csvPath);
  const csvText = csvBuffer.toString('utf8');
  const rawRecords = parseSearchTermReport(csvText);
  const convertingQueries = Array.from(
    new Set(rawRecords.filter((r) => r.conversions > 0).map((r) => r.normalizedQuery))
  );

  const worker = new SieveWorkerCore(0);
  useSieveStore.getState().reset();
  try {
    const chunkBytes = 4 * 1024 * 1024;
    let finalRes: Awaited<ReturnType<SieveWorkerCore['handleCommand']>>['response'] | null = null;
    for (let offset = 0, idx = 0; offset < csvBuffer.length; offset += chunkBytes, idx++) {
      const end = Math.min(offset + chunkBytes, csvBuffer.length);
      const slice = csvBuffer.subarray(offset, end);
      const ab = slice.buffer.slice(slice.byteOffset, slice.byteOffset + slice.byteLength);
      const { response } = await worker.handleCommand({
        type: 'INGEST_CSV_CHUNK',
        requestId: `${sessionId}_${idx}`,
        sessionId,
        chunkBuffer: ab,
        isFinal: end === csvBuffer.length,
        chunkIndex: idx,
        targetCPA: 50,
      });
      assert.strictEqual(response.type, 'INGEST_CHUNK_COMPLETE');
      finalRes = response;
    }
    assert.ok(finalRes && finalRes.type === 'INGEST_CHUNK_COMPLETE');
    useSieveStore.getState().handleParseSuccess({
      records: finalRes.keywords ?? [],
      summary: finalRes.telemetry?.baselineMetrics
        ? { accountBaseline: finalRes.telemetry.baselineMetrics, baselineMetrics: finalRes.telemetry.baselineMetrics }
        : undefined,
      sessionId,
    });
    const state = useSieveStore.getState();
    const waterfall = state.getSpendWaterfall();
    const longTail = computeFragmentedLongTail(state.keywords, 50, '$');
    const analytics = computeExecutiveAnalytics(
      finalRes.keywords ?? [],
      { targetCPA: 50, minClicks: 5 },
      {
        totalKeywords: state.keywords.length,
        totalWaste: 0,
        collisionCount: state.kpi.collisionCount,
        avgConfidence: state.kpi.avgConfidence,
        exactLockedCount: state.kpi.exactLockedCount,
        baselineMetrics: state.kpi.baselineMetrics,
      },
      '$'
    );
    const reallocation = calculateReallocationModel({
      recoveredWaste: analytics.spendWaterfall.wasteSpend,
      marginalCPA: 50,
      baselineSpend: analytics.spendWaterfall.totalSpend,
      baselineConversions: state.kpi.baselineMetrics?.totalConversions ?? 0,
      baselineRevenue: Number(state.kpi.baselineMetrics?.totalRevenueMicros ?? 0n) / 1e6,
    });
    const reconciled = reconcilePdfSnapshot({
      analytics,
      reallocation,
      currency: '$',
      kpi: { ...state.kpi, totalWaste: analytics.spendWaterfall.wasteSpend, totalWasteMicros: undefined, actionableWasteMicros: undefined },
    });
    const tsv = generateGoogleAdsEditorTsv(state.qualifiedNegativeRules, { keywordHeader: 'Keyword Text' });
    return { finalRes, state, waterfall, longTail, analytics, reallocation, reconciled, tsv, convertingQueries };
  } finally {
    worker.cleanup();
  }
}

async function assertValidPdfsAndZeroNetwork(
  kpi: ReturnType<typeof useSieveStore.getState>['kpi'],
  reallocation: ReturnType<typeof calculateReallocationModel>,
  keywords: ReturnType<typeof useSieveStore.getState>['qualifiedNegativeRules'],
  longTailResult: ReturnType<typeof computeFragmentedLongTail>
): Promise<void> {
  let networkCalled = false;
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (u.startsWith('data:')) return origFetch(input, init);
    networkCalled = true;
    return new Response('{}');
  }) as typeof fetch;
  try {
    const topKeywords = keywords.slice(0, 25);
    const onePagerBlob = await generatePdfBlob(
      React.createElement(AuditOnePager, { organizationTitle: 'SIEVE Release Gate', kpi, reallocation, topKeywords })
    );
    const deckBlob = await generatePdfBlob(
      React.createElement(ForensicDeck, { organizationTitle: 'SIEVE Release Deck', kpi, reallocation, keywords: topKeywords, longTailResult })
    );
    assert.strictEqual(await verifyPdfSignature(onePagerBlob), true, 'AuditOnePager must emit valid %PDF-');
    assert.strictEqual(await verifyPdfSignature(deckBlob), true, 'ForensicDeck must emit valid %PDF-');
    assert.strictEqual(networkCalled, false, 'PDF compilation must remain strictly air-gapped');
  } finally {
    globalThis.fetch = origFetch;
  }
}

test('Security & Configuration Gate -> validates VITE_MAX_INGEST_MB, COOP/COEP headers, and strict CSP', () => {
  assert.strictEqual(config.maxIngestMb, 600, 'VITE_MAX_INGEST_MB default ceiling must be 600 MB');
  assert.ok(config.duckdbTimeoutMs >= 1000 && config.s3.bucket === '', 'Config must enforce positive timeout and zero embedded bucket');

  const viteCfg = fs.readFileSync(path.resolve(ROOT, 'vite.config.ts'), 'utf8');
  assert.ok(viteCfg.includes('"Cross-Origin-Opener-Policy": "same-origin"'), 'vite.config.ts must set COOP same-origin');
  assert.ok(viteCfg.includes('"Cross-Origin-Embedder-Policy": "require-corp"'), 'vite.config.ts must set COEP require-corp');

  const html = fs.readFileSync(path.resolve(ROOT, 'index.html'), 'utf8');
  assert.ok(html.includes("default-src 'self'") && html.includes("'wasm-unsafe-eval'"), 'index.html CSP must lock default-src self + wasm-unsafe-eval');
  assert.ok(!/https?:\/\//i.test(html), 'index.html must contain zero external HTTP/HTTPS references');
});

test('E2E Ground-Truth Integration Gate (100k CSV) -> reconciles all 10 forensic invariants', async () => {
  const res = await runStreamingPipeline(CSV_100K, 'int_100k');

  assert.strictEqual(res.finalRes.rawRowsEvaluated, 100_000);
  assert.strictEqual(res.finalRes.uniqueQueriesAggregated, 47_967);
  assert.strictEqual(res.waterfall.totalSpendMicros, 5_335_509_900_000n);
  assert.strictEqual(
    res.waterfall.securedSpendMicros + res.waterfall.exploratorySpendMicros + res.waterfall.wasteSpendMicros,
    res.waterfall.totalSpendMicros,
    'Spend waterfall must conserve $5,335,509.90 to the exact micro'
  );

  assert.strictEqual(res.reallocation.currentCPA.toFixed(2), '42.19');
  assert.strictEqual(res.reallocation.currentROAS.toFixed(2), '3.23');
  assert.strictEqual(res.state.kpi.baselineMetrics?.totalConversions, 126_461.7);

  const expectedStoreYield = Math.round(Math.pow(res.state.kpi.totalWaste / 50, 0.75) * 100) / 100;
  assert.strictEqual(res.state.kpi.incrementalConversions, expectedStoreYield, 'Store must apply Cobb-Douglas (waste/50)^0.75');
  assert.strictEqual(res.reallocation.incrementalConversions, 1419.21, 'Canonical tier reallocation must match (797439.07/50)^0.75');
  assert.strictEqual(res.reallocation.projectedCPA.toFixed(2), '35.49');

  assert.strictEqual(res.longTail.total_long_tail_queries, 44_767);
  assert.strictEqual(res.longTail.total_long_tail_waste, 72_225.62);

  const tsvLines = res.tsv.split('\n');
  assert.strictEqual(tsvLines[0], 'Campaign\tAd Group\tKeyword Text\tCriterion Type');
  assert.strictEqual(res.convertingQueries.length, 2_654);

  let blockedCount = 0;
  for (const row of tsvLines.slice(1)) {
    const cols = row.split('\t');
    assert.strictEqual(cols.length, 4, 'Every TSV row must have 4 columns');
    if (cols[3] === 'Exact') {
      assert.ok(cols[2].startsWith('[') && cols[2].endsWith(']'), `Exact rule must carry [brackets]: ${cols[2]}`);
    }
    for (const q of res.convertingQueries) {
      if (matchesNegativeRule(cols[2], cols[3], q)) blockedCount++;
    }
  }
  assert.strictEqual(blockedCount, 0, 'Zero converting queries may be blocked by any exported TSV rule');

  await assertValidPdfsAndZeroNetwork(res.state.kpi, res.reconciled.reallocation, res.state.qualifiedNegativeRules, res.longTail);
});

test('E2E Ground-Truth Integration Gate (200k CSV) -> reconciles all 10 forensic invariants when fixture present', { skip: !fs.existsSync(CSV_200K) }, async () => {
  const res = await runStreamingPipeline(CSV_200K, 'int_200k');

  assert.strictEqual(res.finalRes.rawRowsEvaluated, 200_000);
  assert.strictEqual(res.finalRes.uniqueQueriesAggregated, 92_942);
  assert.strictEqual(res.waterfall.totalSpendMicros, 10_641_262_690_000n);
  assert.strictEqual(
    res.waterfall.securedSpendMicros + res.waterfall.exploratorySpendMicros + res.waterfall.wasteSpendMicros,
    res.waterfall.totalSpendMicros
  );
  assert.strictEqual(res.reallocation.currentCPA.toFixed(2), '42.25');
  assert.strictEqual(res.reallocation.currentROAS.toFixed(2), '3.21');
  assert.strictEqual(res.state.kpi.baselineMetrics?.totalConversions, 251_850.52);
  assert.strictEqual(res.reallocation.projectedCPA.toFixed(2), '35.57');
  assert.ok(Math.abs(res.reallocation.incrementalConversions - 2390.22) < 1.0);
  assert.strictEqual(res.longTail.total_long_tail_queries, 89_540);
  assert.strictEqual(res.longTail.total_long_tail_waste, 144_659.91);

  const tsvLines = res.tsv.split('\n');
  assert.strictEqual(tsvLines[0], 'Campaign\tAd Group\tKeyword Text\tCriterion Type');
  for (const row of tsvLines.slice(1)) {
    const cols = row.split('\t');
    assert.strictEqual(cols.length, 4);
    if (cols[3] === 'Exact') assert.ok(cols[2].startsWith('[') && cols[2].endsWith(']'));
    for (const q of res.convertingQueries) {
      assert.strictEqual(matchesNegativeRule(cols[2], cols[3], q), false);
    }
  }
  await assertValidPdfsAndZeroNetwork(res.state.kpi, res.reconciled.reallocation, res.state.qualifiedNegativeRules, res.longTail);
});
