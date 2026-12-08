import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SieveWasmBridge, SieveWasmError, parseColumnarBuffer } from '../../src/sieve.ts';
import { SieveStreamingSession } from '../../src/sieve_session.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const canonicalWasmPath = path.resolve(__dirname, '../../public/sieve_core_bg.wasm');
const pkgWasmPath = path.resolve(__dirname, '../../crates/sieve_core/pkg/sieve_core_bg.wasm');

async function readWasmBuffer(): Promise<Buffer> {
  try {
    return await fs.readFile(canonicalWasmPath);
  } catch {
    return await fs.readFile(pkgWasmPath);
  }
}

async function loadWasm() {
  const wasmBuffer = await readWasmBuffer();
  const wasmModule = await WebAssembly.compile(new Uint8Array(wasmBuffer));
  const exports: Record<string, any> = {};
  const imports = {
    './sieve_core_bg.js': {
      __wbindgen_init_externref_table() {
        if (exports.__wbindgen_externrefs) {
          exports.__wbindgen_externrefs.set(0, undefined);
          exports.__wbindgen_externrefs.set(1024, undefined);
          exports.__wbindgen_externrefs.set(1025, null);
          exports.__wbindgen_externrefs.set(1026, true);
          exports.__wbindgen_externrefs.set(1027, false);
        }
      },
    },
    wbg: {},
    env: {},
  };
  const instance = await WebAssembly.instantiate(wasmModule, imports);
  Object.assign(exports, instance.exports);
  if (typeof exports.__wbindgen_start === 'function') {
    exports.__wbindgen_start();
  }
  const memory = exports.memory as WebAssembly.Memory;
  return { instance, exports, memory };
}

export const PlatformSchema = {
  Unknown: 0,
  GoogleAds: 1,
  AmazonPPC: 2,
  MicrosoftAdvertising: 3,
} as const;
export type PlatformSchema = (typeof PlatformSchema)[keyof typeof PlatformSchema];

function encodeUtf16LeWithBom(text: string): Uint8Array {
  const buf = new Uint8Array(2 + text.length * 2);
  buf[0] = 0xff;
  buf[1] = 0xfe;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    buf[2 + i * 2] = code & 0xff;
    buf[3 + i * 2] = (code >> 8) & 0xff;
  }
  return buf;
}

function prependUtf8Bom(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(3 + bytes.length);
  out[0] = 0xef;
  out[1] = 0xbb;
  out[2] = 0xbf;
  out.set(bytes, 3);
  return out;
}

test('allocate_buffer & deallocate_buffer -> aligns non-zero pointers to 8 bytes and preserves pattern', async () => {
  const { exports, memory } = await loadWasm();

  assert.strictEqual(typeof exports.allocate_buffer, 'function', "WASM module must export 'allocate_buffer'");
  assert.strictEqual(typeof exports.deallocate_buffer, 'function', "WASM module must export 'deallocate_buffer'");

  const zeroPtr = exports.allocate_buffer(0);
  assert.strictEqual(zeroPtr, 0, 'allocate_buffer(0) must return null pointer 0');

  const size = 64 * 1024;
  const ptr = exports.allocate_buffer(size);
  assert.ok(ptr > 0, 'allocate_buffer must return non-null pointer');
  assert.strictEqual(ptr % 8, 0, 'allocate_buffer pointer must be 8-byte aligned');

  const pattern = new Uint8Array(size);
  for (let i = 0; i < size; i++) pattern[i] = (i * 31) & 0xff;

  new Uint8Array(memory.buffer, ptr, size).set(pattern);
  const readBack = new Uint8Array(memory.buffer, ptr, size);
  for (let i = 0; i < size; i++) {
    assert.strictEqual(readBack[i], pattern[i], `Byte mismatch at index ${i}`);
  }

  exports.deallocate_buffer(ptr, size);
  exports.deallocate_buffer(0, 0);
});

const googleMultilineBytes = new TextEncoder().encode(
  'Search terms report\nOct 1, 2024 - Oct 31, 2024\nCurrency: USD\n\nSearch term,Campaign,Ad group,Impressions,Clicks,Cost,Conversions\n"running shoes",Camp1,Adg1,200,15,"12.50",2\n'
);

for (const tc of [
  {
    name: 'Google Ads localized EUR CSV',
    bytes: new TextEncoder().encode(
      'Search keyword,Campaign,Ad group,Currency,Clicks,Impressions,Cost,Conversions\n"running shoes",Camp1,Adg1,EUR,15,200,"12,50 €",2.0\n'
    ),
    expected: PlatformSchema.GoogleAds,
  },
  {
    name: 'Amazon PPC header',
    bytes: new TextEncoder().encode(
      'Date,Portfolio name,Currency,Campaign Name,Ad Group Name,Targeting,Customer Search Term,Impressions,Clicks,Click-Thru Rate (CTR),Cost Per Click (CPC),Spend,7 Day Total Sales\n'
    ),
    expected: PlatformSchema.AmazonPPC,
  },
  {
    name: 'Microsoft Ads UTF-16LE BOM header',
    bytes: encodeUtf16LeWithBom('Search term\tCampaign Name\tAd Group\tClicks\tSpend\tAll Conv.\n'),
    expected: PlatformSchema.MicrosoftAdvertising,
  },
  {
    name: 'Google Ads multi-line metadata header',
    bytes: googleMultilineBytes,
    expected: PlatformSchema.GoogleAds,
  },
  {
    name: 'Google Ads multi-line metadata with UTF-8 BOM',
    bytes: prependUtf8Bom(googleMultilineBytes),
    expected: PlatformSchema.GoogleAds,
  },
]) {
  test(`detect_schema on ${tc.name} -> identifies schema ${tc.expected}`, async () => {
    const { exports, memory } = await loadWasm();
    assert.strictEqual(typeof exports.detect_schema, 'function', "WASM module must export 'detect_schema'");

    const ptr = exports.allocate_buffer(tc.bytes.length);
    let detected: PlatformSchema;
    try {
      new Uint8Array(memory.buffer, ptr, tc.bytes.length).set(tc.bytes);
      detected = exports.detect_schema(ptr, tc.bytes.length) as PlatformSchema;
    } finally {
      exports.deallocate_buffer(ptr, tc.bytes.length);
    }

    assert.strictEqual(detected, tc.expected, `Failed to detect expected schema for ${tc.name}`);
  });
}

test('engine_export_ngram_metrics across 1/2/3-grams -> aggregates clicks, cost, and conversions accurately', async () => {
  const { exports, memory } = await loadWasm();

  assert.strictEqual(typeof exports.engine_new, 'function', "WASM must export 'engine_new'");
  assert.strictEqual(typeof exports.engine_free, 'function', "WASM must export 'engine_free'");
  assert.strictEqual(typeof exports.engine_ingest_chunk, 'function', "WASM must export 'engine_ingest_chunk'");
  assert.strictEqual(typeof exports.engine_export_ngram_metrics, 'function', "WASM must export 'engine_export_ngram_metrics'");

  const engine = exports.engine_new();
  assert.ok(engine > 0, 'engine_new must return valid instance pointer');

  try {
    const csv = [
      'Search keyword,Clicks,Cost,Conversions',
      '"running shoes",10,"20.00",2',
      '"trail running shoes",5,"15.00",1',
      '"Total: Account",15,"35.00",3',
    ].join('\n');

    const csvBytes = new TextEncoder().encode(csv);
    const inPtr = exports.allocate_buffer(csvBytes.length);
    new Uint8Array(memory.buffer, inPtr, csvBytes.length).set(csvBytes);

    const ingestStatus = exports.engine_ingest_chunk(engine, inPtr, csvBytes.length, 1);
    exports.deallocate_buffer(inPtr, csvBytes.length);
    assert.strictEqual(ingestStatus, 0, 'Ingestion must succeed with code 0');

    const exportNgram = (n: number) => {
      const outCap = 64 * 1024;
      const outPtr = exports.allocate_buffer(outCap);
      const written = exports.engine_export_ngram_metrics(engine, n, outPtr, outCap);
      const parsed = JSON.parse(new TextDecoder().decode(new Uint8Array(memory.buffer, outPtr, written))) as Array<Record<string, any>>;
      exports.deallocate_buffer(outPtr, outCap);
      return { written, parsed };
    };

    const { written: uWritten, parsed: unigrams } = exportNgram(1);
    assert.ok(uWritten > 0, 'Must export unigram metrics');
    const shoes = unigrams.find((u) => u.token === 'shoes');
    assert.ok(shoes, "Unigram 'shoes' must exist");
    assert.strictEqual(shoes.clicks, 15, "'shoes' clicks must equal 15");
    assert.strictEqual(Math.round(shoes.cost * 100), 3500, "'shoes' cost cents must equal 3500");
    assert.strictEqual(shoes.conversions, 3, "'shoes' conversions must equal 3");

    const trail = unigrams.find((u) => u.token === 'trail');
    assert.ok(trail, "Unigram 'trail' must exist");
    assert.strictEqual(trail.clicks, 5, "'trail' clicks must equal 5");
    assert.strictEqual(Math.round(trail.cost * 100), 1500, "'trail' cost cents must equal 1500");

    const { parsed: bigrams } = exportNgram(2);
    const runningShoes = bigrams.find((b) => b.token === 'running shoes');
    assert.ok(runningShoes, "Bigram 'running shoes' must exist");
    assert.strictEqual(runningShoes.clicks, 15, "'running shoes' clicks must equal 15");
    assert.strictEqual(Math.round(runningShoes.cost * 100), 3500, "'running shoes' cost cents must equal 3500");

    const { parsed: trigrams } = exportNgram(3);
    const trailRunningShoes = trigrams.find((t) => t.token === 'trail running shoes');
    assert.ok(trailRunningShoes, "Trigram 'trail running shoes' must exist");
    assert.strictEqual(trailRunningShoes.clicks, 5, "'trail running shoes' clicks must equal 5");
  } finally {
    exports.engine_free(engine);
  }
});

test('engine_ingest_chunk on multi-line Google Ads CSV -> skips preamble/summary and extracts metadata fields', async () => {
  const { exports, memory } = await loadWasm();
  const engine = exports.engine_new();
  assert.ok(engine > 0, 'engine_new must return positive handle');

  try {
    const csv = [
      'Search terms report',
      'Oct 1, 2024 - Oct 31, 2024',
      'Customer ID: 123-456-7890',
      '',
      'Search term,Match type,Campaign,Ad group,Impressions,Clicks,Cost,Conversions',
      '"cheap winter jackets",Broad,Winter Apparel,Outerwear,250,20,"45.00",0',
      '"waterproof ski boots",Exact,Winter Apparel,Footwear,180,12,"30.00",2',
      '"Total: Account",,,430,32,"75.00",2',
    ].join('\n');

    const csvBytes = new TextEncoder().encode(csv);
    const inPtr = exports.allocate_buffer(csvBytes.length);
    new Uint8Array(memory.buffer, inPtr, csvBytes.length).set(csvBytes);

    const ingestStatus = exports.engine_ingest_chunk(engine, inPtr, csvBytes.length, 1);
    exports.deallocate_buffer(inPtr, csvBytes.length);
    assert.strictEqual(ingestStatus, 0, 'Ingestion of multi-line Google Ads CSV must succeed');

    const outCap = 64 * 1024;
    const outPtr = exports.allocate_buffer(outCap);
    const written = exports.engine_export_query_records(engine, outPtr, outCap);
    assert.ok(written > 0, 'Query records must be exported');

    const jsonStr = new TextDecoder().decode(new Uint8Array(memory.buffer, outPtr, written));
    exports.deallocate_buffer(outPtr, outCap);

    const records = JSON.parse(jsonStr) as Array<Record<string, any>>;
    assert.strictEqual(records.length, 2, 'Must contain exactly 2 search query records (excluding summary row)');

    const jackets = records.find((r) => r.query === 'cheap winter jackets');
    assert.ok(jackets, "Record 'cheap winter jackets' must exist");
    assert.strictEqual(jackets.clicks, 20, 'Jackets clicks must be 20');
    assert.strictEqual(Math.round(jackets.cost * 100), 4500, 'Jackets cost cents must be 4500');
    assert.strictEqual(jackets.conversions, 0, 'Jackets conversions must be 0');
    assert.strictEqual(jackets.campaign, 'Winter Apparel', 'Jackets campaign must match');
    assert.strictEqual(jackets.adgroup, 'Outerwear', 'Jackets adgroup must match');

    const boots = records.find((r) => r.query === 'waterproof ski boots');
    assert.ok(boots, "Record 'waterproof ski boots' must exist");
    assert.strictEqual(boots.clicks, 12, 'Boots clicks must be 12');
    assert.strictEqual(Math.round(boots.cost * 100), 3000, 'Boots cost cents must be 3000');
    assert.strictEqual(boots.conversions, 2, 'Boots conversions must be 2');
  } finally {
    exports.engine_free(engine);
  }
});

test('engine_get_reporting_gap with summary row -> computes exact click and cost reporting gaps', async () => {
  const { exports, memory } = await loadWasm();
  assert.strictEqual(typeof exports.engine_get_reporting_gap, 'function', "WASM must export 'engine_get_reporting_gap'");

  const engine = exports.engine_new();
  try {
    const csv = [
      'Search keyword,Clicks,Cost,Conversions',
      '"nike pegasus",10,"20.00",1',
      '"adidas ultraboost",25,"40.00",2',
      '"Total: Account",50,"100.00",5',
    ].join('\n');

    const csvBytes = new TextEncoder().encode(csv);
    const inPtr = exports.allocate_buffer(csvBytes.length);
    new Uint8Array(memory.buffer, inPtr, csvBytes.length).set(csvBytes);
    exports.engine_ingest_chunk(engine, inPtr, csvBytes.length, 1);
    exports.deallocate_buffer(inPtr, csvBytes.length);

    const gapPtr = exports.allocate_buffer(64);
    const status = exports.engine_get_reporting_gap(engine, gapPtr);
    assert.strictEqual(status, 0, 'Reporting gap query must succeed');

    const gapView = new Float64Array(memory.buffer, gapPtr, 6);
    const [summaryClicks, aggregatedClicks, gapClicks, summaryCost, aggregatedCost, gapCost] = gapView;
    exports.deallocate_buffer(gapPtr, 64);

    assert.strictEqual(summaryClicks, 50, 'Summary clicks must equal 50');
    assert.strictEqual(aggregatedClicks, 35, 'Aggregated query clicks must equal 35');
    assert.strictEqual(gapClicks, 15, 'Clicks reporting gap must equal 15');
    assert.strictEqual(Math.round(summaryCost * 100), 10000, 'Summary cost cents must equal 10000');
    assert.strictEqual(Math.round(aggregatedCost * 100), 6000, 'Aggregated cost cents must equal 6000');
    assert.strictEqual(Math.round(gapCost * 100), 4000, 'Cost reporting gap cents must equal 4000');
  } finally {
    exports.engine_free(engine);
  }
});

test('engine_ingest_chunk streaming 600 MB in 16 MB slices -> preserves memory bounds and exact totals', async () => {
  const { exports, memory } = await loadWasm();
  const engine = exports.engine_new();
  assert.ok(engine > 0, 'engine_new must return valid handle');

  try {
    const enc = new TextEncoder();
    const headerBytes = enc.encode('Search keyword,Clicks,Cost,Conversions\n');
    const rowBytes = enc.encode('"best running shoes for men 2026",12,"24.50",1\n');

    const target600MB = 600 * 1024 * 1024;
    const totalRows = Math.floor((target600MB - headerBytes.length) / rowBytes.length);
    const totalTargetBytes = headerBytes.length + totalRows * rowBytes.length;

    const chunkSize = 16 * 1024 * 1024;
    const totalChunks = Math.ceil(totalTargetBytes / chunkSize);

    let totalStreamedBytes = 0;
    const start = performance.now();

    for (let c = 0; c < totalChunks; c++) {
      const isInitial = c === 0;
      const isFinal = c === totalChunks - 1;
      const currentChunkSize = isFinal ? totalTargetBytes - totalStreamedBytes : chunkSize;

      const chunkBuf = new Uint8Array(currentChunkSize);
      let offset = 0;
      if (isInitial) {
        chunkBuf.set(headerBytes, 0);
        offset = headerBytes.length;
      }

      let rowPos = (totalStreamedBytes + offset - headerBytes.length) % rowBytes.length;
      for (let i = offset; i < currentChunkSize; i++) {
        chunkBuf[i] = rowBytes[rowPos];
        rowPos = (rowPos + 1) % rowBytes.length;
      }

      const inPtr = exports.allocate_buffer(currentChunkSize);
      assert.ok(inPtr > 0, `Failed to allocate ${currentChunkSize} bytes in WASM linear memory`);

      new Uint8Array(memory.buffer, inPtr, currentChunkSize).set(chunkBuf);
      const status = exports.engine_ingest_chunk(engine, inPtr, currentChunkSize, isFinal ? 1 : 0);
      exports.deallocate_buffer(inPtr, currentChunkSize);

      assert.strictEqual(status, 0, `Chunk ${c + 1}/${totalChunks} ingestion must succeed`);
      totalStreamedBytes += currentChunkSize;
    }

    const duration = performance.now() - start;
    console.log(
      `Ingested ${(totalStreamedBytes / (1024 * 1024)).toFixed(2)} MB across ${totalChunks} chunks in ${duration.toFixed(2)}ms (${totalRows.toLocaleString()} rows)`
    );

    const wasmMemBytes = memory.buffer.byteLength;
    assert.ok(
      wasmMemBytes < 512 * 1024 * 1024,
      `WASM memory must stay below 512MB under 600MB stream (got ${(wasmMemBytes / (1024 * 1024)).toFixed(1)}MB)`
    );

    const outCap = 64 * 1024;
    const outPtr = exports.allocate_buffer(outCap);
    const bytesWritten = exports.engine_export_ngram_metrics(engine, 1, outPtr, outCap);
    assert.ok(bytesWritten > 0, 'Must export unigram metrics after 600MB stream');

    const jsonStr = new TextDecoder().decode(new Uint8Array(memory.buffer, outPtr, bytesWritten));
    exports.deallocate_buffer(outPtr, outCap);

    const unigrams = JSON.parse(jsonStr) as Array<Record<string, any>>;
    const shoes = unigrams.find((u) => u.token === 'shoes');
    assert.ok(shoes, "Token 'shoes' must be present in aggregates");
    assert.strictEqual(shoes.clicks, totalRows * 12, 'Aggregated clicks must equal expected stream total');
    assert.strictEqual(shoes.conversions, totalRows * 1, 'Aggregated conversions must equal expected stream total');
  } finally {
    exports.engine_free(engine);
  }
});

test('engine_ingest_chunk across 900,000 synthetic rows -> incurs zero allocation leaks', async () => {
  const { exports, memory } = await loadWasm();
  const engine = exports.engine_new();

  try {
    const enc = new TextEncoder();
    const headerBytes = enc.encode('Search keyword,Clicks,Cost,Conversions\n');
    const rowBytes = enc.encode('"performance running sneaker",5,"10.50",1\n');

    const rowCount = 900_000;
    const batchRows = 100_000;
    const batchBuf = new Uint8Array(headerBytes.length + batchRows * rowBytes.length);
    batchBuf.set(headerBytes, 0);
    let offset = headerBytes.length;
    for (let r = 0; r < batchRows; r++) {
      batchBuf.set(rowBytes, offset);
      offset += rowBytes.length;
    }

    const initialPages = memory.buffer.byteLength / 65536;
    const totalBatches = rowCount / batchRows;

    for (let b = 0; b < totalBatches; b++) {
      const inPtr = exports.allocate_buffer(offset);
      new Uint8Array(memory.buffer, inPtr, offset).set(batchBuf);
      const status = exports.engine_ingest_chunk(engine, inPtr, offset, b === totalBatches - 1 ? 1 : 0);
      assert.strictEqual(status, 0, `Batch ${b + 1}/${totalBatches} ingestion must succeed`);
      exports.deallocate_buffer(inPtr, offset);
    }

    const finalPages = memory.buffer.byteLength / 65536;
    console.log(`900,000 rows processed. WASM memory pages: initial=${initialPages}, final=${finalPages}`);
    assert.ok(finalPages - initialPages < 100, 'Memory must not leak under 900,000 synthetic rows');

    const outPtr = exports.allocate_buffer(1024);
    const bytesWritten = exports.engine_export_ngram_metrics(engine, 1, outPtr, 1024);
    const unigrams = JSON.parse(new TextDecoder().decode(new Uint8Array(memory.buffer, outPtr, bytesWritten))) as Array<Record<string, any>>;
    exports.deallocate_buffer(outPtr, 1024);

    const sneaker = unigrams.find((u) => u.token === 'sneaker');
    assert.ok(sneaker, "Token 'sneaker' must exist");
    assert.strictEqual(sneaker.clicks, 900_000 * 5, "Token 'sneaker' clicks must match 4,500,000");
  } finally {
    exports.engine_free(engine);
  }
});

test('SieveStreamingSession on 100k CSV -> reconciles columnar, query, long-tail, and destroy lifecycle', async () => {
  const wasmBuffer = await readWasmBuffer();
  const bridge = await SieveWasmBridge.init(new Uint8Array(wasmBuffer));
  const csvPath = path.resolve(__dirname, '../google_ads_search_terms_100k.csv');
  const csvBytes = new Uint8Array(await fs.readFile(csvPath));

  const session: SieveStreamingSession = bridge.createSession();
  try {
    const chunkSize = 4 * 1024 * 1024;
    for (let offset = 0; offset < csvBytes.length; offset += chunkSize) {
      const end = Math.min(offset + chunkSize, csvBytes.length);
      const status = session.ingestChunk(csvBytes.subarray(offset, end), end === csvBytes.length);
      assert.strictEqual(status, 0, 'Streaming chunk ingestion must succeed');
    }

    assert.strictEqual(session.getRawRowsEvaluated(), 100_000n, 'Must evaluate exact 100,000 rows');

    const gapMicros = session.getReportingGapMicros();
    assert.strictEqual(gapMicros.aggregatedClicks, 2_724_625n, 'Exact aggregated clicks');
    assert.strictEqual(gapMicros.aggregatedCostMicros, 5_335_509_900_000n, 'Exact $5,335,509.90 spend in micros');

    const columnarBuf = session.exportColumnarBuffer();
    const parsed = parseColumnarBuffer(columnarBuf);
    assert.strictEqual(parsed.magic, 0x53494556, 'Columnar buffer magic must match 0x53494556');
    assert.strictEqual(parsed.version, 1, 'Columnar buffer version must be 1');
    assert.strictEqual(parsed.rowCount, session.getUniqueQueryCount(), 'Columnar row count must match unique query count');

    let colClicks = 0n;
    let colCostMicros = 0n;
    let colConversions = 0;
    for (let i = 0; i < parsed.rowCount; i++) {
      colClicks += parsed.clicks[i];
      colCostMicros += parsed.costMicros[i];
      colConversions += parsed.conversions[i];
    }
    assert.strictEqual(colClicks, 2_724_625n, 'Columnar clicks must reconcile');
    assert.strictEqual(colCostMicros, 5_335_509_900_000n, 'Columnar cost_micros must reconcile to exact micro-units');
    assert.strictEqual(Math.round(colConversions * 100), 12_646_170, 'Columnar conversions must reconcile to 126,461.70');

    const queryRecords = session.exportQueryRecords();
    assert.strictEqual(queryRecords.length, parsed.rowCount, 'Query record count must equal columnar row count');
    const rscr = queryRecords.find((r) => r.query === 'running shoes consumer reports');
    assert.ok(rscr, "Normalized query 'running shoes consumer reports' must exist");
    assert.strictEqual(rscr.occurrence_count, 47, 'Occurrence count must equal 47');
    assert.strictEqual(rscr.clicks, 1_309, 'Clicks must equal 1,309');
    assert.strictEqual(rscr.cost_micros, 4_369_010_000, 'Cost micros must equal 4,369,010,000');

    const unigrams = session.exportNgramMetrics(1);
    assert.ok(unigrams.length > 0, 'Must export unigram metrics');

    const longTail = session.exportLongTail(50.0);
    assert.strictEqual(longTail.total_long_tail_queries, 45_000, 'Long-tail query count must equal 45,000');
    assert.strictEqual(longTail.total_long_tail_clicks, 53_982, 'Long-tail clicks must equal 53,982');
    assert.strictEqual(longTail.total_long_tail_cost_micros, 72_497_890_000, 'Long-tail cost micros must equal 72,497,890,000');
    assert.strictEqual(longTail.root_tokens.find((t) => t.token === 'to'), undefined, "Stopword 'to' must be excluded");
    assert.strictEqual(longTail.root_tokens.find((t) => t.token === 'how'), undefined, "Stopword 'how' must be excluded");
    assert.ok(longTail.root_tokens.find((t) => t.token === 'free'), "Non-stopword root 'free' must exist");

    const dilution = session.exportDilution();
    assert.strictEqual(typeof dilution.dilution_index, 'number', 'dilution_index must be numeric');
    assert.ok(Array.isArray(session.detectAuctionCollisions()), 'detectAuctionCollisions must return array');
    assert.ok(Array.isArray(session.detectPmaxCannibalization()), 'detectPmaxCannibalization must return array');
  } finally {
    session.destroy();
    session.destroy();
  }

  assert.throws(
    () => session.processChunk(new Uint8Array([1, 2, 3]), true),
    (err: unknown) => err instanceof SieveWasmError && err.code === 'SESSION_LIFECYCLE_ERROR',
    'processChunk after destroy must throw SESSION_LIFECYCLE_ERROR'
  );
  assert.throws(
    () => session.ingestChunk(new Uint8Array([1, 2, 3]), true),
    (err: unknown) => err instanceof SieveWasmError && err.code === 'SESSION_LIFECYCLE_ERROR',
    'ingestChunk after destroy must throw SESSION_LIFECYCLE_ERROR'
  );
});

test('SieveStreamingSession on 16 MB boundaries -> maintains zero memory growth across repeated 100k sessions', async () => {
  const wasmBuffer = await readWasmBuffer();
  const bridge = await SieveWasmBridge.init(new Uint8Array(wasmBuffer));
  const csvPath = path.resolve(__dirname, '../google_ads_search_terms_100k.csv');
  const csvBytes = new Uint8Array(await fs.readFile(csvPath));

  const header = bridge.encodeUtf8('Search keyword,Clicks,Cost,Conversions\n');
  const row = bridge.encodeUtf8('"running shoe deal",4,"8.50",1\n');
  const targetBytes = 17 * 1024 * 1024;
  const rowsCount = Math.floor((targetBytes - header.length) / row.length);
  const payload = new Uint8Array(header.length + rowsCount * row.length);
  payload.set(header, 0);
  let pos = header.length;
  for (let i = 0; i < rowsCount; i++) {
    payload.set(row, pos);
    pos += row.length;
  }

  const chunkBoundary = 16 * 1024 * 1024;
  const s1 = bridge.createSession();
  try {
    assert.strictEqual(s1.ingestChunk(payload.subarray(0, chunkBoundary), false), 0, 'First 16MB slice must succeed');
    assert.strictEqual(s1.ingestChunk(payload.subarray(chunkBoundary), true), 0, 'Trailing slice must succeed');
    assert.strictEqual(s1.getRawRowsEvaluated(), BigInt(rowsCount), 'Evaluated row count must match synthetic rowsCount');
    assert.strictEqual(
      s1.getReportingGapMicros().aggregatedCostMicros,
      BigInt(rowsCount) * 8_500_000n,
      'Aggregated cost micros must match row count * 8.50 USD'
    );
  } finally {
    s1.destroy();
  }

  const run100kBoundarySession = () => {
    const s = bridge.createSession();
    try {
      const splitAt = Math.min(chunkBoundary, csvBytes.length - 1);
      assert.strictEqual(s.ingestChunk(csvBytes.subarray(0, splitAt), false), 0, 'First chunk must succeed');
      assert.strictEqual(s.ingestChunk(csvBytes.subarray(splitAt), true), 0, 'Final chunk must succeed');
      assert.strictEqual(s.getRawRowsEvaluated(), 100_000n, 'Must evaluate 100,000 rows');
      assert.strictEqual(s.getReportingGapMicros().aggregatedCostMicros, 5_335_509_900_000n, 'Exact cost micros must reconcile');
    } finally {
      s.destroy();
    }
  };

  run100kBoundarySession();
  const pagesAfterWarmup = bridge.memoryBuffer.byteLength / 65536;

  for (let repeat = 0; repeat < 3; repeat++) {
    run100kBoundarySession();
  }

  const pagesAfterRepeats = bridge.memoryBuffer.byteLength / 65536;
  assert.strictEqual(
    pagesAfterRepeats,
    pagesAfterWarmup,
    `WASM linear memory must not grow across repeated 100k sessions (warmup=${pagesAfterWarmup}, after=${pagesAfterRepeats})`
  );
});
