import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SieveWasmBridge, SieveWasmError, parseColumnarBuffer } from "../../src/sieve.ts";
import { SieveStreamingSession } from "../../src/sieve_session.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Canonical WASM artifact in Public/, with fallback to freshly built wasm-pack output
const canonicalWasmPath = path.resolve(__dirname, "../../Public/sieve_core_bg.wasm");
const pkgWasmPath = path.resolve(__dirname, "../../crates/sieve_core/pkg/sieve_core_bg.wasm");

async function loadWasm() {
  let wasmBuffer: Buffer;
  try {
    wasmBuffer = await fs.readFile(canonicalWasmPath);
  } catch {
    wasmBuffer = await fs.readFile(pkgWasmPath);
  }
  const wasmModule = await WebAssembly.compile(new Uint8Array(wasmBuffer));
  const exports: Record<string, any> = {};
  const imports = {
    "./sieve_core_bg.js": {
      __wbindgen_init_externref_table: function () {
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
  if (typeof exports.__wbindgen_start === "function") {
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
export type PlatformSchema = typeof PlatformSchema[keyof typeof PlatformSchema];

test("Linear Memory Allocation ABI: allocate_buffer & deallocate_buffer", async () => {
  const { exports, memory } = await loadWasm();

  assert.strictEqual(
    typeof exports.allocate_buffer,
    "function",
    "WASM module must export 'allocate_buffer'"
  );
  assert.strictEqual(
    typeof exports.deallocate_buffer,
    "function",
    "WASM module must export 'deallocate_buffer'"
  );

  // Zero size allocation returns null pointer (0)
  const zeroPtr = exports.allocate_buffer(0);
  assert.strictEqual(zeroPtr, 0, "allocate_buffer(0) must return 0");

  // Non-zero allocation returns 8-byte aligned pointer
  const size = 64 * 1024; // 64 KiB
  const ptr = exports.allocate_buffer(size);
  assert.ok(ptr > 0, "allocate_buffer must return valid non-null pointer");
  assert.strictEqual(ptr % 8, 0, "allocate_buffer pointer must be 8-byte aligned");

  // Write and verify linear memory block
  const pattern = new Uint8Array(size);
  for (let i = 0; i < size; i++) pattern[i] = (i * 31) & 0xff;

  new Uint8Array(memory.buffer, ptr, size).set(pattern);
  const readBack = new Uint8Array(memory.buffer, ptr, size);
  for (let i = 0; i < size; i++) {
    assert.strictEqual(readBack[i], pattern[i], `Byte mismatch at index ${i}`);
  }

  // Deallocate buffer
  exports.deallocate_buffer(ptr, size);
  exports.deallocate_buffer(0, 0); // null safe no-op
});

test("Platform Schema Detection: Google Ads, Amazon PPC, and Microsoft Advertising (with BOM and localized currency)", async () => {
  const { exports, memory } = await loadWasm();

  assert.strictEqual(
    typeof exports.detect_schema,
    "function",
    "WASM module must export 'detect_schema'"
  );

  const testSchemaSniff = (headerBytes: Uint8Array): PlatformSchema => {
    const ptr = exports.allocate_buffer(headerBytes.length);
    try {
      new Uint8Array(memory.buffer, ptr, headerBytes.length).set(headerBytes);
      return exports.detect_schema(ptr, headerBytes.length) as PlatformSchema;
    } finally {
      exports.deallocate_buffer(ptr, headerBytes.length);
    }
  };

  // 1. Google Ads header (with Euro localized currency and comma decimal format in data)
  const googleHeader = new TextEncoder().encode(
    'Search keyword,Campaign,Ad group,Currency,Clicks,Impressions,Cost,Conversions\n"running shoes",Camp1,Adg1,EUR,15,200,"12,50 €",2.0\n'
  );
  assert.strictEqual(
    testSchemaSniff(googleHeader),
    PlatformSchema.GoogleAds,
    "Failed to detect Google Ads schema"
  );

  // 2. Amazon PPC header
  const amazonHeader = new TextEncoder().encode(
    'Date,Portfolio name,Currency,Campaign Name,Ad Group Name,Targeting,Customer Search Term,Impressions,Clicks,Click-Thru Rate (CTR),Cost Per Click (CPC),Spend,7 Day Total Sales\n'
  );
  assert.strictEqual(
    testSchemaSniff(amazonHeader),
    PlatformSchema.AmazonPPC,
    "Failed to detect Amazon PPC schema"
  );

  // 3. Microsoft Advertising header with UTF-16LE Byte Order Mark (BOM: 0xFF, 0xFE)
  const msHeaderStr = "Search term\tCampaign Name\tAd Group\tClicks\tSpend\tAll Conv.\n";
  const msHeaderUtf16 = new Uint8Array(2 + msHeaderStr.length * 2);
  msHeaderUtf16[0] = 0xff; // BOM LE
  msHeaderUtf16[1] = 0xfe;
  for (let i = 0; i < msHeaderStr.length; i++) {
    const code = msHeaderStr.charCodeAt(i);
    msHeaderUtf16[2 + i * 2] = code & 0xff;
    msHeaderUtf16[3 + i * 2] = (code >> 8) & 0xff;
  }
  assert.strictEqual(
    testSchemaSniff(msHeaderUtf16),
    PlatformSchema.MicrosoftAdvertising,
    "Failed to detect Microsoft Advertising schema with UTF-16LE BOM"
  );

  // 4. Real-world Google Ads export with multi-line metadata header
  const googleMultiline = new TextEncoder().encode(
    'Search terms report\nOct 1, 2024 - Oct 31, 2024\nCurrency: USD\n\nSearch term,Campaign,Ad group,Impressions,Clicks,Cost,Conversions\n"running shoes",Camp1,Adg1,200,15,"12.50",2\n'
  );
  assert.strictEqual(
    testSchemaSniff(googleMultiline),
    PlatformSchema.GoogleAds,
    "Failed to detect Google Ads schema with multi-line metadata headers"
  );

  // 5. Multi-line Google Ads export with UTF-8 BOM
  const googleWithBom = new Uint8Array(3 + googleMultiline.length);
  googleWithBom[0] = 0xef;
  googleWithBom[1] = 0xbb;
  googleWithBom[2] = 0xbf;
  googleWithBom.set(googleMultiline, 3);
  assert.strictEqual(
    testSchemaSniff(googleWithBom),
    PlatformSchema.GoogleAds,
    "Failed to detect Google Ads schema with UTF-8 BOM and multi-line metadata headers"
  );
});

test("N-Gram Radix Trie Aggregation: Unigrams, Bigrams, and Trigrams metrics", async () => {
  const { exports, memory } = await loadWasm();

  assert.strictEqual(typeof exports.engine_new, "function");
  assert.strictEqual(typeof exports.engine_free, "function");
  assert.strictEqual(typeof exports.engine_ingest_chunk, "function");
  assert.strictEqual(typeof exports.engine_export_ngram_metrics, "function");

  const engine = exports.engine_new();
  assert.ok(engine > 0, "engine_new must return valid instance pointer");

  try {
    // Feed Google Ads CSV chunk:
    // query "running shoes" -> unigram "running", "shoes", bigram "running shoes"
    // query "trail running shoes" -> unigram "trail", "running", "shoes", bigram "trail running", "running shoes", trigram "trail running shoes"
    const csv = [
      "Search keyword,Clicks,Cost,Conversions",
      '"running shoes",10,"20.00",2',
      '"trail running shoes",5,"15.00",1',
      '"Total: Account",15,"35.00",3', // Summary row
    ].join("\n");

    const csvBytes = new TextEncoder().encode(csv);
    const inPtr = exports.allocate_buffer(csvBytes.length);
    new Uint8Array(memory.buffer, inPtr, csvBytes.length).set(csvBytes);

    const ingestStatus = exports.engine_ingest_chunk(engine, inPtr, csvBytes.length, 1);
    exports.deallocate_buffer(inPtr, csvBytes.length);
    assert.strictEqual(ingestStatus, 0, "Ingestion must succeed");

    // Export and verify Unigrams (n=1)
    const outCap = 64 * 1024;
    const outPtr = exports.allocate_buffer(outCap);
    const bytesWritten = exports.engine_export_ngram_metrics(engine, 1, outPtr, outCap);
    assert.ok(bytesWritten > 0, "Must export unigram metrics");

    const jsonStr = new TextDecoder().decode(new Uint8Array(memory.buffer, outPtr, bytesWritten));
    exports.deallocate_buffer(outPtr, outCap);

    const unigrams = JSON.parse(jsonStr);
    // "shoes" appears in both rows (10+5=15 clicks, 20+15=35 cost, 2+1=3 conversions)
    const shoes = unigrams.find((u: any) => u.token === "shoes");
    assert.ok(shoes, "Unigram 'shoes' must exist");
    assert.strictEqual(shoes.clicks, 15);
    assert.strictEqual(Math.round(shoes.cost * 100), 3500);
    assert.strictEqual(shoes.conversions, 3);

    // "trail" appears only in second row (5 clicks, 15 cost, 1 conversion)
    const trail = unigrams.find((u: any) => u.token === "trail");
    assert.ok(trail, "Unigram 'trail' must exist");
    assert.strictEqual(trail.clicks, 5);
    assert.strictEqual(Math.round(trail.cost * 100), 1500);

    // Export and verify Bigrams (n=2)
    const outBigramPtr = exports.allocate_buffer(outCap);
    const bigramBytes = exports.engine_export_ngram_metrics(engine, 2, outBigramPtr, outCap);
    const bigrams = JSON.parse(new TextDecoder().decode(new Uint8Array(memory.buffer, outBigramPtr, bigramBytes)));
    exports.deallocate_buffer(outBigramPtr, outCap);

    const runningShoes = bigrams.find((b: any) => b.token === "running shoes");
    assert.ok(runningShoes, "Bigram 'running shoes' must exist");
    assert.strictEqual(runningShoes.clicks, 15);
    assert.strictEqual(Math.round(runningShoes.cost * 100), 3500);

    // Export and verify Trigrams (n=3)
    const outTrigramPtr = exports.allocate_buffer(outCap);
    const trigramBytes = exports.engine_export_ngram_metrics(engine, 3, outTrigramPtr, outCap);
    const trigrams = JSON.parse(new TextDecoder().decode(new Uint8Array(memory.buffer, outTrigramPtr, trigramBytes)));
    exports.deallocate_buffer(outTrigramPtr, outCap);

    const trailRunningShoes = trigrams.find((t: any) => t.token === "trail running shoes");
    assert.ok(trailRunningShoes, "Trigram 'trail running shoes' must exist");
    assert.strictEqual(trailRunningShoes.clicks, 5);
  } finally {
    exports.engine_free(engine);
  }
});

test("Multi-line Google Ads CSV export: Correct metadata offset skipping and query record ingestion", async () => {
  const { exports, memory } = await loadWasm();

  const engine = exports.engine_new();
  assert.ok(engine > 0);

  try {
    const csv = [
      "Search terms report",
      "Oct 1, 2024 - Oct 31, 2024",
      "Customer ID: 123-456-7890",
      "",
      "Search term,Match type,Campaign,Ad group,Impressions,Clicks,Cost,Conversions",
      '"cheap winter jackets",Broad,Winter Apparel,Outerwear,250,20,"45.00",0',
      '"waterproof ski boots",Exact,Winter Apparel,Footwear,180,12,"30.00",2',
      '"Total: Account",,,430,32,"75.00",2',
    ].join("\n");

    const csvBytes = new TextEncoder().encode(csv);
    const inPtr = exports.allocate_buffer(csvBytes.length);
    new Uint8Array(memory.buffer, inPtr, csvBytes.length).set(csvBytes);

    const ingestStatus = exports.engine_ingest_chunk(engine, inPtr, csvBytes.length, 1);
    exports.deallocate_buffer(inPtr, csvBytes.length);
    assert.strictEqual(ingestStatus, 0, "Ingestion of multi-line Google Ads CSV must succeed");

    // Export query records
    const outCap = 64 * 1024;
    const outPtr = exports.allocate_buffer(outCap);
    const written = exports.engine_export_query_records(engine, outPtr, outCap);
    assert.ok(written > 0, "Query records must be exported");

    const jsonStr = new TextDecoder().decode(new Uint8Array(memory.buffer, outPtr, written));
    exports.deallocate_buffer(outPtr, outCap);

    const records = JSON.parse(jsonStr);
    assert.strictEqual(records.length, 2, "Must contain exactly 2 search query records (excluding summary row)");

    const jackets = records.find((r: any) => r.query === "cheap winter jackets");
    assert.ok(jackets, "Record 'cheap winter jackets' must exist");
    assert.strictEqual(jackets.clicks, 20);
    assert.strictEqual(Math.round(jackets.cost * 100), 4500);
    assert.strictEqual(jackets.conversions, 0);
    assert.strictEqual(jackets.campaign, "Winter Apparel");
    assert.strictEqual(jackets.adgroup, "Outerwear");

    const boots = records.find((r: any) => r.query === "waterproof ski boots");
    assert.ok(boots, "Record 'waterproof ski boots' must exist");
    assert.strictEqual(boots.clicks, 12);
    assert.strictEqual(Math.round(boots.cost * 100), 3000);
    assert.strictEqual(boots.conversions, 2);
  } finally {
    exports.engine_free(engine);
  }
});

test("Deterministic Reporting Gap Tracking: Summary Row vs Aggregated Queries", async () => {
  const { exports, memory } = await loadWasm();

  assert.strictEqual(typeof exports.engine_get_reporting_gap, "function");

  const engine = exports.engine_new();
  try {
    // Total row states 50 clicks and 100.00 cost.
    // Query rows sum to 10 + 25 = 35 clicks and 20.00 + 40.00 = 60.00 cost.
    // Gap: 50 - 35 = 15 clicks, 100.00 - 60.00 = 40.00 cost.
    const csv = [
      "Search keyword,Clicks,Cost,Conversions",
      '"nike pegasus",10,"20.00",1',
      '"adidas ultraboost",25,"40.00",2',
      '"Total: Account",50,"100.00",5', // Summary row
    ].join("\n");

    const csvBytes = new TextEncoder().encode(csv);
    const inPtr = exports.allocate_buffer(csvBytes.length);
    new Uint8Array(memory.buffer, inPtr, csvBytes.length).set(csvBytes);
    exports.engine_ingest_chunk(engine, inPtr, csvBytes.length, 1);
    exports.deallocate_buffer(inPtr, csvBytes.length);

    const gapPtr = exports.allocate_buffer(64); // space for gap struct
    const status = exports.engine_get_reporting_gap(engine, gapPtr);
    assert.strictEqual(status, 0, "Reporting gap query must succeed");

    // Layout: 6 x f64 or u64:
    // [0]: summary_clicks, [1]: aggregated_clicks, [2]: gap_clicks
    // [3]: summary_cost,   [4]: aggregated_cost,   [5]: gap_cost
    const gapView = new Float64Array(memory.buffer, gapPtr, 6);
    const summaryClicks = gapView[0];
    const aggregatedClicks = gapView[1];
    const gapClicks = gapView[2];
    const summaryCost = gapView[3];
    const aggregatedCost = gapView[4];
    const gapCost = gapView[5];

    exports.deallocate_buffer(gapPtr, 64);

    assert.strictEqual(summaryClicks, 50, "Summary clicks");
    assert.strictEqual(aggregatedClicks, 35, "Aggregated query clicks");
    assert.strictEqual(gapClicks, 15, "Clicks reporting gap");

    assert.strictEqual(Math.round(summaryCost * 100), 10000, "Summary cost");
    assert.strictEqual(Math.round(aggregatedCost * 100), 6000, "Aggregated cost");
    assert.strictEqual(Math.round(gapCost * 100), 4000, "Cost reporting gap");
  } finally {
    exports.engine_free(engine);
  }
});

test("Stream Ingestion Integrity: Process 600 MB CSV via chunked slices without arbitrary millisecond failure gates", async () => {
  const { exports, memory } = await loadWasm();

  const engine = exports.engine_new();
  assert.ok(engine > 0);

  try {
    // Generate a 600MB streaming dataset processed in consecutive 16MB chunks:
    // Row pattern: "best running shoes for men 2026",12,"24.50",1\n
    // Query: "best running shoes for men 2026" (clicks: 12, cost: 24.50, conversions: 1)
    const header = "Search keyword,Clicks,Cost,Conversions\n";
    const rowTemplate = '"best running shoes for men 2026",12,"24.50",1\n';
    const enc = new TextEncoder();
    const headerBytes = enc.encode(header);
    const rowBytes = enc.encode(rowTemplate);

    const target600MB = 600 * 1024 * 1024; // 600 MB
    const totalRows = Math.floor((target600MB - headerBytes.length) / rowBytes.length);
    const totalTargetBytes = headerBytes.length + totalRows * rowBytes.length;

    const chunkSize = 16 * 1024 * 1024; // consecutive 16 MB slices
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

      // Generate continuous stream bytes across chunk boundaries
      let rowPos = (totalStreamedBytes + offset - headerBytes.length) % rowBytes.length;
      for (let i = offset; i < currentChunkSize; i++) {
        chunkBuf[i] = rowBytes[rowPos];
        rowPos = (rowPos + 1) % rowBytes.length;
      }

      // Linear memory allocation for single 24MB chunk (not 600MB monolithic!)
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

    // 1. WASM Linear Memory Safety: verify memory remained within 32-bit browser limits (< 512 MB)
    const wasmMemBytes = memory.buffer.byteLength;
    assert.ok(
      wasmMemBytes < 512 * 1024 * 1024,
      `WASM memory must not exceed 512MB under 600MB streaming (current: ${(wasmMemBytes / (1024 * 1024)).toFixed(1)}MB)`
    );

    // 2. Data Integrity: verify aggregated unigram metrics reflect exact stream totals
    const outCap = 64 * 1024;
    const outPtr = exports.allocate_buffer(outCap);
    const bytesWritten = exports.engine_export_ngram_metrics(engine, 1, outPtr, outCap);
    assert.ok(bytesWritten > 0, "Must export unigram metrics after 600MB stream");

    const jsonStr = new TextDecoder().decode(new Uint8Array(memory.buffer, outPtr, bytesWritten));
    exports.deallocate_buffer(outPtr, outCap);

    const unigrams = JSON.parse(jsonStr);
    const shoes = unigrams.find((u: any) => u.token === "shoes");
    assert.ok(shoes, "Token 'shoes' must be present in aggregates");
    // Verify mathematical integrity: clicks = totalRows * 12
    assert.strictEqual(
      shoes.clicks,
      totalRows * 12,
      "Aggregated clicks must exactly equal expected stream total"
    );
    assert.strictEqual(
      shoes.conversions,
      totalRows * 1,
      "Aggregated conversions must exactly equal expected stream total"
    );
  } finally {
    exports.engine_free(engine);
  }
});

test("Quality Audit: Zero Allocation Leaks under 900,000 Synthetic Rows", async () => {
  const { exports, memory } = await loadWasm();

  const engine = exports.engine_new();
  try {
    const enc = new TextEncoder();
    const header = "Search keyword,Clicks,Cost,Conversions\n";
    const headerBytes = enc.encode(header);
    const rowTemplate = '"performance running sneaker",5,"10.50",1\n';
    const rowBytes = enc.encode(rowTemplate);

    const rowCount = 900_000;
    const batchRows = 100_000;
    const batchSize = headerBytes.length + batchRows * rowBytes.length;

    const batchBuf = new Uint8Array(batchSize);
    batchBuf.set(headerBytes, 0);
    let offset = headerBytes.length;
    for (let r = 0; r < batchRows; r++) {
      batchBuf.set(rowBytes, offset);
      offset += rowBytes.length;
    }

    // Record initial memory pages
    const initialPages = memory.buffer.byteLength / 65536;

    // Stream 9 batches of 100,000 rows = 900,000 rows
    for (let b = 0; b < rowCount / batchRows; b++) {
      const inPtr = exports.allocate_buffer(offset);
      new Uint8Array(memory.buffer, inPtr, offset).set(batchBuf);
      const status = exports.engine_ingest_chunk(engine, inPtr, offset, b === (rowCount / batchRows) - 1 ? 1 : 0);
      assert.strictEqual(status, 0);
      exports.deallocate_buffer(inPtr, offset);
    }

    // Verify memory has not ballooned
    const finalPages = memory.buffer.byteLength / 65536;
    console.log(`900,000 rows processed. WASM memory pages: initial=${initialPages}, final=${finalPages}`);
    assert.ok(finalPages - initialPages < 100, "Memory must not leak under 900,000 synthetic rows");

    // Verify aggregates accurately calculated
    const outPtr = exports.allocate_buffer(1024);
    const bytesWritten = exports.engine_export_ngram_metrics(engine, 1, outPtr, 1024);
    const unigrams = JSON.parse(new TextDecoder().decode(new Uint8Array(memory.buffer, outPtr, bytesWritten)));
    exports.deallocate_buffer(outPtr, 1024);

    const sneaker = unigrams.find((u: any) => u.token === "sneaker");
    assert.ok(sneaker, "Token 'sneaker' must exist");
    assert.strictEqual(sneaker.clicks, 900_000 * 5);
  } finally {
    exports.engine_free(engine);
  }
});

test("SieveStreamingSession: 100k CSV multi-chunk ingestion, 0x53494556 columnar export, exact micros & idempotent destroy", async () => {
  let wasmBuffer: Buffer;
  try {
    wasmBuffer = await fs.readFile(canonicalWasmPath);
  } catch {
    wasmBuffer = await fs.readFile(pkgWasmPath);
  }
  const bridge = await SieveWasmBridge.init(new Uint8Array(wasmBuffer));
  const csvPath = path.resolve(__dirname, "../google_ads_search_terms_100k.csv");
  const csvBytes = new Uint8Array(await fs.readFile(csvPath));

  const session: SieveStreamingSession = bridge.createSession();
  try {
    const chunkSize = 4 * 1024 * 1024;
    for (let offset = 0; offset < csvBytes.length; offset += chunkSize) {
      const end = Math.min(offset + chunkSize, csvBytes.length);
      const isFinal = end === csvBytes.length;
      const status = session.ingestChunk(csvBytes.subarray(offset, end), isFinal);
      assert.strictEqual(status, 0, "Streaming chunk ingestion must succeed");
    }

    assert.strictEqual(session.getRawRowsEvaluated(), 100_000n, "Must evaluate exact 100,000 rows");

    const gapMicros = session.getReportingGapMicros();
    assert.strictEqual(gapMicros.aggregatedClicks, 2_724_625n, "Exact aggregated clicks");
    assert.strictEqual(gapMicros.aggregatedCostMicros, 5_335_509_900_000n, "Exact $5,335,509.90 spend in micros");

    // 0x53494556 Binary Columnar Export reconciliation
    const columnarBuf = session.exportColumnarBuffer();
    const parsed = parseColumnarBuffer(columnarBuf);
    assert.strictEqual(parsed.magic, 0x53494556);
    assert.strictEqual(parsed.version, 1);
    assert.strictEqual(parsed.rowCount, session.getUniqueQueryCount());

    let colClicks = 0n;
    let colCostMicros = 0n;
    let colConversions = 0;
    for (let i = 0; i < parsed.rowCount; i++) {
      colClicks += parsed.clicks[i];
      colCostMicros += parsed.costMicros[i];
      colConversions += parsed.conversions[i];
    }
    assert.strictEqual(colClicks, 2_724_625n, "Columnar clicks must reconcile");
    assert.strictEqual(colCostMicros, 5_335_509_900_000n, "Columnar cost_micros must reconcile to exact micro-units");
    assert.strictEqual(Math.round(colConversions * 100), 12_646_170, "Columnar conversions must reconcile to 126,461.70");

    // Query records export
    const queryRecords = session.exportQueryRecords();
    assert.strictEqual(queryRecords.length, parsed.rowCount);
    const rscr = queryRecords.find((r) => r.query === "running shoes consumer reports");
    assert.ok(rscr, "Normalized query 'running shoes consumer reports' must exist");
    assert.strictEqual(rscr.occurrence_count, 47);
    assert.strictEqual(rscr.clicks, 1_309);
    assert.strictEqual(rscr.cost_micros, 4_369_010_000);

    // N-gram export
    const unigrams = session.exportNgramMetrics(1);
    assert.ok(unigrams.length > 0, "Must export unigram metrics");

    // Long-tail export: 45,000 queries, $72,497.89
    const longTail = session.exportLongTail(50.0);
    assert.strictEqual(longTail.total_long_tail_queries, 45_000);
    assert.strictEqual(longTail.total_long_tail_clicks, 53_982);
    assert.strictEqual(longTail.total_long_tail_cost_micros, 72_497_890_000);
    assert.strictEqual(longTail.root_tokens.find((t) => t.token === "to"), undefined);
    assert.strictEqual(longTail.root_tokens.find((t) => t.token === "how"), undefined);
    assert.ok(longTail.root_tokens.find((t) => t.token === "free"), "Non-stopword root 'free' must exist");

    // Dilution & auction collision exports
    const dilution = session.exportDilution();
    assert.ok(typeof dilution.dilution_index === "number");
    assert.ok(Array.isArray(session.detectAuctionCollisions()));
    assert.ok(Array.isArray(session.detectPmaxCannibalization()));
  } finally {
    // Idempotent destroy
    session.destroy();
    session.destroy();
  }

  // Deterministic lifecycle error after destroy()
  assert.throws(
    () => session.processChunk(new Uint8Array([1, 2, 3]), true),
    (err: unknown) => err instanceof SieveWasmError && err.code === "SESSION_LIFECYCLE_ERROR"
  );
  assert.throws(
    () => session.ingestChunk(new Uint8Array([1, 2, 3]), true),
    (err: unknown) => err instanceof SieveWasmError && err.code === "SESSION_LIFECYCLE_ERROR"
  );
});

test("SieveStreamingSession: 16 MB boundary chunking & zero memory leak across repeated sessions", async () => {
  let wasmBuffer: Buffer;
  try {
    wasmBuffer = await fs.readFile(canonicalWasmPath);
  } catch {
    wasmBuffer = await fs.readFile(pkgWasmPath);
  }
  const bridge = await SieveWasmBridge.init(new Uint8Array(wasmBuffer));
  const csvPath = path.resolve(__dirname, "../google_ads_search_terms_100k.csv");
  const csvBytes = new Uint8Array(await fs.readFile(csvPath));

  const header = bridge.encodeUtf8("Search keyword,Clicks,Cost,Conversions\n");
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
    assert.strictEqual(s1.ingestChunk(payload.subarray(0, chunkBoundary), false), 0);
    assert.strictEqual(s1.ingestChunk(payload.subarray(chunkBoundary), true), 0);
    assert.strictEqual(s1.getRawRowsEvaluated(), BigInt(rowsCount));
    assert.strictEqual(s1.getReportingGapMicros().aggregatedCostMicros, BigInt(rowsCount) * 8_500_000n);
  } finally {
    s1.destroy();
  }

  // Warmup 100k session at 16 MB boundary, then repeat sessions and verify zero linear memory growth
  const s2 = bridge.createSession();
  try {
    const splitAt = Math.min(chunkBoundary, csvBytes.length - 1);
    assert.strictEqual(s2.ingestChunk(csvBytes.subarray(0, splitAt), false), 0);
    assert.strictEqual(s2.ingestChunk(csvBytes.subarray(splitAt), true), 0);
    assert.strictEqual(s2.getRawRowsEvaluated(), 100_000n);
    assert.strictEqual(s2.getReportingGapMicros().aggregatedCostMicros, 5_335_509_900_000n);
  } finally {
    s2.destroy();
  }

  const pagesAfterWarmup = bridge.memoryBuffer.byteLength / 65536;
  for (let repeat = 0; repeat < 3; repeat++) {
    const sRepeat = bridge.createSession();
    try {
      const splitAt = Math.min(chunkBoundary, csvBytes.length - 1);
      assert.strictEqual(sRepeat.ingestChunk(csvBytes.subarray(0, splitAt), false), 0);
      assert.strictEqual(sRepeat.ingestChunk(csvBytes.subarray(splitAt), true), 0);
      assert.strictEqual(sRepeat.getRawRowsEvaluated(), 100_000n);
      assert.strictEqual(sRepeat.getReportingGapMicros().aggregatedCostMicros, 5_335_509_900_000n);
    } finally {
      sRepeat.destroy();
    }
  }
  const pagesAfterRepeats = bridge.memoryBuffer.byteLength / 65536;
  assert.strictEqual(
    pagesAfterRepeats,
    pagesAfterWarmup,
    `WASM linear memory must not grow across repeated 100k sessions (warmup=${pagesAfterWarmup}, after=${pagesAfterRepeats})`
  );
});

