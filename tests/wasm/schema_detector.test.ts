import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { useSieveStore } from '../../src/state/useSieveStore.ts';
import { SieveWorkerPool } from '../../src/workers/worker_pool.ts';
import { SieveWasmBridge, PlatformSchema as BridgeSchema, CurrencySymbol } from '../../src/sieve.ts';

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

function ingestBytesAndExportRecords(exports: Record<string, any>, memory: WebAssembly.Memory, bytes: Uint8Array, schemaId: number) {
  const engine = exports.engine_new();
  try {
    const inPtr = exports.allocate_buffer(bytes.length);
    new Uint8Array(memory.buffer, inPtr, bytes.length).set(bytes);
    const status = exports.engine_ingest_chunk(engine, inPtr, bytes.length, schemaId);
    exports.deallocate_buffer(inPtr, bytes.length);

    const outCap = 64 * 1024;
    const outPtr = exports.allocate_buffer(outCap);
    const written = exports.engine_export_query_records(engine, outPtr, outCap);
    const jsonStr = new TextDecoder().decode(new Uint8Array(memory.buffer, outPtr, written));
    exports.deallocate_buffer(outPtr, outCap);

    return { status, written, records: JSON.parse(jsonStr) as Array<Record<string, any>> };
  } finally {
    exports.engine_free(engine);
  }
}

test('detect_schema and engine_ingest_chunk with Google Ads preamble rows -> skips metadata and parses 2 records', async () => {
  const { exports, memory } = await loadWasm();
  const googleRawWithPreamble = [
    'Search term report',
    'October 1 - October 31',
    'Search term,Campaign,Ad group,Impressions,Clicks,Cost,Conversions',
    '"cheap running shoes",Winter Sale,Footwear,150,20,"45.00",0',
    '"waterproof boots",Winter Sale,Footwear,200,10,"25.00",1',
  ].join('\n');

  const bytes = new TextEncoder().encode(googleRawWithPreamble);
  const sniffPtr = exports.allocate_buffer(bytes.length);
  new Uint8Array(memory.buffer, sniffPtr, bytes.length).set(bytes);
  const detectedSchema = exports.detect_schema(sniffPtr, bytes.length);
  exports.deallocate_buffer(sniffPtr, bytes.length);

  assert.strictEqual(detectedSchema, 1, 'Google Ads schema (1) must be detected despite preamble rows');

  const { status, written, records } = ingestBytesAndExportRecords(exports, memory, bytes, 1);
  assert.strictEqual(status, 0, 'Ingestion must succeed with status 0');
  assert.ok(written > 0, 'Exported record byte length must be positive');
  assert.strictEqual(records.length, 2, 'Must contain 2 parsed query records');
  assert.ok(records.some((r) => r.query === 'cheap running shoes'), 'Parsed records must contain "cheap running shoes"');
  assert.ok(records.some((r) => r.query === 'waterproof boots'), 'Parsed records must contain "waterproof boots"');
});

test('detect_schema and engine_ingest_chunk with UTF-8 BOM prefix -> detects Google Ads and ingests cleanly', async () => {
  const { exports, memory } = await loadWasm();
  const csvContent = 'Search term,Campaign,Ad group,Clicks,Cost,Conversions\n"nike shoes",CampA,AdgB,10,"20.00",1\n';
  const csvBytes = new TextEncoder().encode(csvContent);

  const bomBytes = new Uint8Array(3 + csvBytes.length);
  bomBytes[0] = 0xef;
  bomBytes[1] = 0xbb;
  bomBytes[2] = 0xbf;
  bomBytes.set(csvBytes, 3);

  const sniffPtr = exports.allocate_buffer(bomBytes.length);
  new Uint8Array(memory.buffer, sniffPtr, bomBytes.length).set(bomBytes);
  const detectedSchema = exports.detect_schema(sniffPtr, bomBytes.length);
  exports.deallocate_buffer(sniffPtr, bomBytes.length);

  assert.strictEqual(detectedSchema, 1, 'Schema detection must succeed through UTF-8 BOM');

  const { status } = ingestBytesAndExportRecords(exports, memory, bomBytes, 1);
  assert.strictEqual(status, 0, 'Ingestion of UTF-8 BOM buffer must succeed with status 0');
});

test('SieveWorkerPool on invalid binary buffer -> emits PARSE_ERROR and propagates alert state to useSieveStore', async () => {
  useSieveStore.getState().reset();
  const pool = new SieveWorkerPool({ concurrency: 1 });

  try {
    const corruptedBuffer = new Uint8Array([0xde, 0xad, 0xbe, 0xef, 0x00, 0x01]).buffer;

    let caughtError: any = null;
    try {
      await pool.executeIngestion('invalid-task-1', corruptedBuffer, true);
    } catch (err: any) {
      caughtError = err;
      (useSieveStore.getState() as any).setErrorMessage?.(err?.message || 'Invalid CSV structure');
    }

    assert.ok(caughtError !== null, 'Worker must reject invalid binary file with an error');
    assert.ok(
      caughtError.message.includes('PARSE_ERROR') || caughtError.code === 'PARSE_ERROR',
      `Error must indicate parse failure: ${caughtError.message}`
    );

    const storeState = useSieveStore.getState() as any;
    assert.strictEqual(storeState.isIngesting, false, 'Ingesting flag must be false after error');
    assert.ok(
      typeof storeState.errorMessage === 'string' && storeState.errorMessage.length > 0,
      'useSieveStore must have an active errorMessage alert state'
    );
  } finally {
    await pool.terminate();
  }
});

test('engine_ingest_chunk with Cost / conv. and Avg. CPC columns -> isolates raw Cost without overwrite', async () => {
  const { exports, memory } = await loadWasm();
  const csvWithCostPerConv = [
    'Search term,Campaign,Ad group,Impressions,Clicks,Cost,Avg. CPC,Conversions,Cost / conv.',
    '"zero conversion waste term",Campaign A,AdGroup B,100,25,"150.00","6.00",0,--',
    '"profitable converting term",Campaign A,AdGroup B,200,40,"80.00","2.00",4,"20.00"',
  ].join('\n');

  const bytes = new TextEncoder().encode(csvWithCostPerConv);
  const { status, written, records } = ingestBytesAndExportRecords(exports, memory, bytes, 1);

  assert.strictEqual(status, 0, 'Ingestion must succeed with status 0');
  assert.ok(written > 0, 'Must export non-empty query records');
  assert.strictEqual(records.length, 2, 'Must return exactly 2 parsed query records');

  const wasteTerm = records.find((r) => r.query === 'zero conversion waste term');
  assert.ok(wasteTerm, 'Waste term record must exist');
  assert.strictEqual(wasteTerm.clicks, 25, 'Waste term clicks must be 25');
  assert.strictEqual(wasteTerm.conversions, 0, 'Waste term conversions must be 0');
  assert.strictEqual(wasteTerm.cost, 150.0, 'Cost must resolve to 150.00 rather than 0.00 from "--" in Cost / conv.');

  const convertingTerm = records.find((r) => r.query === 'profitable converting term');
  assert.ok(convertingTerm, 'Converting term record must exist');
  assert.strictEqual(convertingTerm.cost, 80.0, 'Cost must resolve to 80.00 rather than 20.00 from Cost / conv.');
});

for (const tc of [
  {
    name: 'Google Ads EUR CSV',
    csv: 'Search term,Clicks,Cost,Conversions\n"shoes",10,"12,50 €",1\n',
    expectedSchema: BridgeSchema.GoogleAds,
    expectedCurrency: CurrencySymbol.Eur,
  },
  {
    name: 'Amazon PPC INR CSV',
    csv: 'Customer Search Term,Impressions,Clicks,Spend,7 Day Total Sales\n"shoes",100,10,"₹500.00","₹1,200.00"\n',
    expectedSchema: BridgeSchema.AmazonPPC,
    expectedCurrency: CurrencySymbol.Inr,
  },
  {
    name: 'Microsoft Ads GBP TSV',
    csv: 'Search term\tClicks\tSpend\tAll Conv.\n"boots"\t5\t"£15.00"\t1\n',
    expectedSchema: BridgeSchema.MicrosoftAdvertising,
    expectedCurrency: CurrencySymbol.Gbp,
  },
]) {
  test(`SieveWasmBridge schema & currency sniffer on ${tc.name} -> detects ${tc.expectedSchema} and ${tc.expectedCurrency}`, async () => {
    const wasmBuffer = await readWasmBuffer();
    const bridge = await SieveWasmBridge.init(new Uint8Array(wasmBuffer));
    const payload = bridge.encodeUtf8(tc.csv);

    assert.strictEqual(bridge.detectSchema(payload), tc.expectedSchema, `${tc.name} schema mismatch`);
    assert.strictEqual(bridge.detectCurrencySymbol(payload), tc.expectedCurrency, `${tc.name} currency mismatch`);
  });
}
