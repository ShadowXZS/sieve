import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SieveWasmBridge, NegativeMatchMode } from '../../src/sieve.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const canonicalWasmPath = path.resolve(__dirname, '../../Public/sieve_core_bg.wasm');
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

test('Statistical Confidence exports -> computes Wilson score and Beta posterior bounds accurately', async () => {
  const { exports, memory } = await loadWasm();

  assert.strictEqual(typeof exports.stats_calculate_wilson_score, 'function', "WASM must export 'stats_calculate_wilson_score'");
  assert.strictEqual(typeof exports.stats_calculate_beta_posterior, 'function', "WASM must export 'stats_calculate_beta_posterior'");
  assert.strictEqual(typeof exports.stats_beta_cdf, 'function', "WASM must export 'stats_beta_cdf'");
  assert.strictEqual(typeof exports.stats_calculate_cpa_drag, 'function', "WASM must export 'stats_calculate_cpa_drag'");

  const outPtr = exports.allocate_buffer(64);
  try {
    let status = exports.stats_calculate_wilson_score(100n, 0n, 1.95996, outPtr);
    assert.strictEqual(status, 0, 'Wilson score for k=0 must succeed');
    let view = new Float64Array(memory.buffer, outPtr, 2);
    assert.strictEqual(view[0], 0.0, 'Lower bound for 0 conversions must be 0');
    assert.ok(Math.abs(view[1] - 0.037) < 0.002, `Expected upper bound ~0.037, got ${view[1]}`);

    status = exports.stats_calculate_wilson_score(100n, 10n, 1.95996, outPtr);
    assert.strictEqual(status, 0, 'Wilson score for k=10 must succeed');
    view = new Float64Array(memory.buffer, outPtr, 2);
    assert.ok(Math.abs(view[0] - 0.0552) < 0.005, `Expected lower bound ~0.0552, got ${view[0]}`);
    assert.ok(Math.abs(view[1] - 0.1744) < 0.005, `Expected upper bound ~0.1744, got ${view[1]}`);

    status = exports.stats_calculate_beta_posterior(50n, 0n, 1.0, 1.0, outPtr);
    assert.strictEqual(status, 0, 'Beta posterior must succeed');
    const betaView = new Float64Array(memory.buffer, outPtr, 4);
    assert.strictEqual(betaView[0], 1.0, 'Posterior alpha must equal 1.0');
    assert.strictEqual(betaView[1], 51.0, 'Posterior beta must equal 51.0');
    assert.ok(Math.abs(betaView[2] - 1.0 / 52.0) < 1e-5, 'Posterior mean must equal 1/52');

    const probBelow5Pct = exports.stats_beta_cdf(1.0, 51.0, 0.05);
    assert.ok(probBelow5Pct > 0.9 && probBelow5Pct < 0.95, `Expected Beta CDF ~0.927, got ${probBelow5Pct}`);
  } finally {
    exports.deallocate_buffer(outPtr, 64);
  }
});

for (const tc of [
  { name: 'converting over-target ($500, 5 conv, $50 target)', cost: 500.0, conv: 5.0, target: 50.0, cpa: 100.0, drag: 250.0, ratio: 0.5 },
  { name: 'zero-conversion waste ($320, 0 conv, $50 target)', cost: 320.0, conv: 0.0, target: 50.0, cpa: 320.0, drag: 320.0, ratio: 1.0 },
  { name: 'profitable under-target ($80, 2 conv, $50 target)', cost: 80.0, conv: 2.0, target: 50.0, cpa: 40.0, drag: 0.0, ratio: 0.0 },
]) {
  test(`stats_calculate_cpa_drag on ${tc.name} -> returns CPA=${tc.cpa}, drag=${tc.drag}, ratio=${tc.ratio}`, async () => {
    const { exports, memory } = await loadWasm();
    const outPtr = exports.allocate_buffer(64);
    try {
      const status = exports.stats_calculate_cpa_drag(tc.cost, tc.conv, tc.target, outPtr);
      assert.strictEqual(status, 0, `${tc.name} CPA drag calculation must succeed`);
      const cpaView = new Float64Array(memory.buffer, outPtr, 3);
      assert.strictEqual(cpaView[0], tc.cpa, `${tc.name} realized CPA mismatch`);
      assert.strictEqual(cpaView[1], tc.drag, `${tc.name} marginal drag mismatch`);
      assert.strictEqual(cpaView[2], tc.ratio, `${tc.name} waste ratio mismatch`);
    } finally {
      exports.deallocate_buffer(outPtr, 64);
    }
  });
}

test('guard_evaluate_negative against safe-list -> locks subset collisions to exact brackets and keeps unrelated broad', async () => {
  const { exports, memory } = await loadWasm();

  assert.strictEqual(typeof exports.guard_new, 'function', "WASM must export 'guard_new'");
  assert.strictEqual(typeof exports.guard_free, 'function', "WASM must export 'guard_free'");
  assert.strictEqual(typeof exports.guard_add_safe_term, 'function', "WASM must export 'guard_add_safe_term'");
  assert.strictEqual(typeof exports.guard_evaluate_negative, 'function', "WASM must export 'guard_evaluate_negative'");

  const guard = exports.guard_new();
  assert.ok(guard > 0, 'guard_new must return valid pointer');

  try {
    const enc = new TextEncoder();
    const dec = new TextDecoder();

    for (const safe of [
      { term: 'buy cheap shoes online', conv: 12.0 },
      { term: 'best running footwear', conv: 8.0 },
    ]) {
      const bytes = enc.encode(safe.term);
      const ptr = exports.allocate_buffer(bytes.length);
      new Uint8Array(memory.buffer, ptr, bytes.length).set(bytes);
      const addStatus = exports.guard_add_safe_term(guard, ptr, bytes.length, safe.conv);
      exports.deallocate_buffer(ptr, bytes.length);
      assert.strictEqual(addStatus, 0, `Adding safe term "${safe.term}" must succeed`);
    }

    const outCap = 4096;
    const outPtr = exports.allocate_buffer(outCap);
    const evaluateCandidate = (term: string) => {
      const bytes = enc.encode(term);
      const ptr = exports.allocate_buffer(bytes.length);
      new Uint8Array(memory.buffer, ptr, bytes.length).set(bytes);
      const written = exports.guard_evaluate_negative(guard, ptr, bytes.length, outPtr, outCap);
      exports.deallocate_buffer(ptr, bytes.length);
      return { written, result: JSON.parse(dec.decode(new Uint8Array(memory.buffer, outPtr, written))) };
    };

    const eval1 = evaluateCandidate('cheap shoes');
    assert.ok(eval1.written > 0, 'Must output evaluation result for cheap shoes');
    assert.strictEqual(eval1.result.has_collision, true, "Collision must be detected for 'cheap shoes'");
    assert.strictEqual(eval1.result.forced_match, '[cheap shoes]', 'Forced match must be bracketed exact exclusion');
    assert.strictEqual(eval1.result.exclusion_type, 'exact', 'Exclusion type must be exact');
    assert.ok(Array.isArray(eval1.result.colliding_terms), 'Colliding terms must be an array');
    assert.ok(eval1.result.colliding_terms.includes('buy cheap shoes online'), 'Must flag colliding safe term');

    const eval2 = evaluateCandidate('expensive boots');
    assert.ok(eval2.written > 0, 'Must output evaluation result for expensive boots');
    assert.strictEqual(eval2.result.has_collision, false, 'Unrelated candidate must have no collision');
    assert.strictEqual(eval2.result.forced_match, 'expensive boots', 'Unforced match must keep broad syntax');
    assert.strictEqual(eval2.result.exclusion_type, 'broad', 'Exclusion type must be broad when collision-free');
    assert.strictEqual(eval2.result.colliding_terms.length, 0, 'Colliding terms array must be empty');

    exports.deallocate_buffer(outPtr, outCap);
  } finally {
    exports.guard_free(guard);
  }
});

test('linguistics exports -> computes Damerau-Levenshtein edits, phonetic codes, and token clusters', async () => {
  const { exports, memory } = await loadWasm();

  assert.strictEqual(typeof exports.linguistics_damerau_levenshtein, 'function', "WASM must export 'linguistics_damerau_levenshtein'");
  assert.strictEqual(typeof exports.linguistics_phonetic_code, 'function', "WASM must export 'linguistics_phonetic_code'");
  assert.strictEqual(typeof exports.linguistics_cluster_tokens, 'function', "WASM must export 'linguistics_cluster_tokens'");

  const enc = new TextEncoder();
  const dec = new TextDecoder();

  const getDistance = (s1: string, s2: string, maxDistance = 2): number => {
    const b1 = enc.encode(s1);
    const b2 = enc.encode(s2);
    const p1 = exports.allocate_buffer(b1.length);
    const p2 = exports.allocate_buffer(b2.length);
    try {
      new Uint8Array(memory.buffer, p1, b1.length).set(b1);
      new Uint8Array(memory.buffer, p2, b2.length).set(b2);
      return exports.linguistics_damerau_levenshtein(p1, b1.length, p2, b2.length, maxDistance);
    } finally {
      exports.deallocate_buffer(p1, b1.length);
      exports.deallocate_buffer(p2, b2.length);
    }
  };

  for (const tc of [
    { a: 'receipt', b: 'reciept', expected: 1, label: 'transposition' },
    { a: 'receipt', b: 'receit', expected: 1, label: 'omission' },
    { a: 'receipt', b: 'recet', expected: 2, label: 'double omission' },
    { a: 'receipt', b: 'receipts', expected: 1, label: 'addition' },
  ]) {
    assert.strictEqual(getDistance(tc.a, tc.b), tc.expected, `${tc.label} edit distance must equal ${tc.expected}`);
  }

  const shortCircuited = getDistance('receipt', 'receipt_confirmation_download', 2);
  assert.ok(shortCircuited > 2, 'Candidate with length delta > 2 must short-circuit above maxDistance');

  const sBuf = enc.encode('receipt');
  const sPtr = exports.allocate_buffer(sBuf.length);
  const codePtr = exports.allocate_buffer(16);
  new Uint8Array(memory.buffer, sPtr, sBuf.length).set(sBuf);
  const codeLen = exports.linguistics_phonetic_code(sPtr, sBuf.length, codePtr, 16);
  assert.ok(codeLen > 0, 'Phonetic code must be generated');
  const codeStr = dec.decode(new Uint8Array(memory.buffer, codePtr, codeLen));
  exports.deallocate_buffer(sPtr, sBuf.length);
  exports.deallocate_buffer(codePtr, 16);
  assert.ok(codeStr.length >= 4, 'Phonetic code must have standard 4+ character format');

  const tokensJson = JSON.stringify(['receipt', 'reciept', 'receit', 'running', 'runing']);
  const tBytes = enc.encode(tokensJson);
  const tPtr = exports.allocate_buffer(tBytes.length);
  const outCap = 4096;
  const outPtr = exports.allocate_buffer(outCap);

  new Uint8Array(memory.buffer, tPtr, tBytes.length).set(tBytes);
  const clusterBytes = exports.linguistics_cluster_tokens(tPtr, tBytes.length, outPtr, outCap);
  exports.deallocate_buffer(tPtr, tBytes.length);

  assert.ok(clusterBytes > 0, 'Must return non-empty cluster JSON');
  const clusters = JSON.parse(dec.decode(new Uint8Array(memory.buffer, outPtr, clusterBytes))) as Array<{ root: string; variants: string[] }>;
  exports.deallocate_buffer(outPtr, outCap);

  const receiptCluster = clusters.find((c) => c.root === 'receipt' || c.variants.includes('receipt'));
  assert.ok(receiptCluster, 'Must find receipt cluster');
  assert.ok(receiptCluster.variants.includes('reciept'), 'Receipt cluster must include reciept');
  assert.ok(receiptCluster.variants.includes('receit'), 'Receipt cluster must include receit');

  const runningCluster = clusters.find((c) => c.root === 'running' || c.variants.includes('running'));
  assert.ok(runningCluster, 'Must find running cluster');
  assert.ok(runningCluster.variants.includes('runing'), 'Running cluster must include runing');
});

test('engine_detect_auction_collisions -> isolates multi-campaign colliding queries and ignores singletons', async () => {
  const { exports, memory } = await loadWasm();

  assert.strictEqual(typeof exports.engine_new, 'function', "WASM must export 'engine_new'");
  assert.strictEqual(typeof exports.engine_free, 'function', "WASM must export 'engine_free'");
  assert.strictEqual(typeof exports.engine_ingest_chunk, 'function', "WASM must export 'engine_ingest_chunk'");
  assert.strictEqual(typeof exports.engine_detect_auction_collisions, 'function', "WASM must export 'engine_detect_auction_collisions'");

  const engine = exports.engine_new();
  try {
    const enc = new TextEncoder();
    const dec = new TextDecoder();

    const csv = [
      'Search keyword,Campaign,Ad group,Clicks,Cost,Conversions',
      '"running sneakers","Brand_Search","Brand_Exact",30,"45.00",6',
      '"running sneakers","Generic_Search","Generic_Broad",40,"80.00",2',
      '"trail boots","Generic_Search","Generic_Broad",15,"30.00",1',
    ].join('\n');

    const csvBytes = enc.encode(csv);
    const inPtr = exports.allocate_buffer(csvBytes.length);
    new Uint8Array(memory.buffer, inPtr, csvBytes.length).set(csvBytes);
    exports.engine_ingest_chunk(engine, inPtr, csvBytes.length, 1);
    exports.deallocate_buffer(inPtr, csvBytes.length);

    const outCap = 8192;
    const outPtr = exports.allocate_buffer(outCap);
    const written = exports.engine_detect_auction_collisions(engine, outPtr, outCap);
    assert.ok(written > 0, 'Must export auction collision data');

    const collisions = JSON.parse(dec.decode(new Uint8Array(memory.buffer, outPtr, written))) as Array<Record<string, any>>;
    exports.deallocate_buffer(outPtr, outCap);
    assert.ok(Array.isArray(collisions), 'Collisions output must be an array');

    const sneakerCollision = collisions.find((c) => c.query === 'running sneakers');
    assert.ok(sneakerCollision, "Query 'running sneakers' must be flagged as internal auction collision");
    assert.strictEqual(sneakerCollision.competing_campaigns_count, 2, 'Competing campaign count must be 2');
    assert.ok(sneakerCollision.campaigns.includes('Brand_Search'), 'Colliding campaigns must include Brand_Search');
    assert.ok(sneakerCollision.campaigns.includes('Generic_Search'), 'Colliding campaigns must include Generic_Search');
    assert.strictEqual(sneakerCollision.total_clicks, 70, 'Total colliding clicks must be 70');
    assert.strictEqual(Math.round(sneakerCollision.total_cost * 100), 12500, 'Total colliding cost cents must be 12500');

    const trailCollision = collisions.find((c) => c.query === 'trail boots');
    assert.strictEqual(trailCollision, undefined, "Non-competing 'trail boots' must not be flagged");
  } finally {
    exports.engine_free(engine);
  }
});

test('engine_detect_pmax_cannibalization -> flags higher-CPC lower-conversion PMax cannibalization', async () => {
  const { exports, memory } = await loadWasm();
  assert.strictEqual(typeof exports.engine_detect_pmax_cannibalization, 'function', "WASM must export 'engine_detect_pmax_cannibalization'");

  const engine = exports.engine_new();
  try {
    const enc = new TextEncoder();
    const dec = new TextDecoder();

    const csv = [
      'Search keyword,Campaign,Ad group,Clicks,Cost,Conversions',
      '"wireless noise cancelling headphones","Search_Audio_Campaign","Search_AdGroup",100,"150.00",15',
      '"wireless noise cancelling headphones","PMax_Audio_Targeting","Asset_Group_1",120,"360.00",6',
      '"studio monitors","Search_Pro_Audio","Search_AdGroup",50,"100.00",5',
      '"studio monitors","PMax_Studio_Targeting","Asset_Group_2",80,"96.00",10',
    ].join('\n');

    const csvBytes = enc.encode(csv);
    const inPtr = exports.allocate_buffer(csvBytes.length);
    new Uint8Array(memory.buffer, inPtr, csvBytes.length).set(csvBytes);
    exports.engine_ingest_chunk(engine, inPtr, csvBytes.length, 1);
    exports.deallocate_buffer(inPtr, csvBytes.length);

    const outCap = 8192;
    const outPtr = exports.allocate_buffer(outCap);
    const written = exports.engine_detect_pmax_cannibalization(engine, outPtr, outCap);
    assert.ok(written > 0, 'Must export PMax cannibalization report');

    const cannibalizedList = JSON.parse(dec.decode(new Uint8Array(memory.buffer, outPtr, written))) as Array<Record<string, any>>;
    exports.deallocate_buffer(outPtr, outCap);
    assert.ok(Array.isArray(cannibalizedList), 'PMax cannibalization output must be an array');

    const headphones = cannibalizedList.find((c) => c.query === 'wireless noise cancelling headphones');
    assert.ok(headphones, 'Must flag headphones as PMax cannibalized');
    assert.strictEqual(Math.round(headphones.search_cpc * 100), 150, 'Search CPC cents must be 150');
    assert.strictEqual(Math.round(headphones.pmax_cpc * 100), 300, 'PMax CPC cents must be 300');
    assert.strictEqual(headphones.search_conversions, 15, 'Search conversions must be 15');
    assert.strictEqual(headphones.pmax_conversions, 6, 'PMax conversions must be 6');
    assert.ok(headphones.cpc_inflation_ratio >= 2.0, 'CPC inflation ratio must be >= 2.0');

    const studioMonitors = cannibalizedList.find((c) => c.query === 'studio monitors');
    assert.strictEqual(studioMonitors, undefined, 'Efficient PMax term studio monitors must not be flagged');
  } finally {
    exports.engine_free(engine);
  }
});

test('matrix_evaluate_combinatorial_scale over 50,000 variations -> completes without heap panics', async () => {
  const { exports } = await loadWasm();
  assert.strictEqual(
    typeof exports.matrix_evaluate_combinatorial_scale,
    'function',
    "WASM module must export 'matrix_evaluate_combinatorial_scale'"
  );

  exports.matrix_evaluate_combinatorial_scale(100);
  const start = performance.now();
  const matches = exports.matrix_evaluate_combinatorial_scale(50_000);
  const duration = performance.now() - start;

  console.log(`Evaluated 50,000 combinatorial variations in ${duration.toFixed(2)}ms (matches: ${matches})`);
  assert.ok(matches > 0, 'Must compute positive match count');
  assert.ok(duration > 0, 'Execution must record non-zero positive elapsed duration');
});

test('engine_aggregate_fragmented_long_tail -> groups <= 2-click queries by shared root tokens', async () => {
  const { exports, memory } = await loadWasm();
  assert.strictEqual(
    typeof exports.engine_aggregate_fragmented_long_tail,
    'function',
    "WASM module must export 'engine_aggregate_fragmented_long_tail'"
  );

  const engine = exports.engine_new();
  try {
    const enc = new TextEncoder();
    const dec = new TextDecoder();

    const csv = [
      'Search term,Clicks,Cost,Conversions',
      '"free camera manual download",1,"6.50",0',
      '"nikon d850 user manual pdf",2,"12.00",0',
      '"printer driver download setup",1,"8.00",0',
      '"free manual torrent file",1,"5.00",0',
      '"buy winter boots",30,"90.00",4',
    ].join('\n');

    const csvBytes = enc.encode(csv);
    const inPtr = exports.allocate_buffer(csvBytes.length);
    new Uint8Array(memory.buffer, inPtr, csvBytes.length).set(csvBytes);
    exports.engine_ingest_chunk(engine, inPtr, csvBytes.length, 1);
    exports.deallocate_buffer(inPtr, csvBytes.length);

    const outCap = 16384;
    const outPtr = exports.allocate_buffer(outCap);
    const written = exports.engine_aggregate_fragmented_long_tail(engine, 50.0, outPtr, outCap);
    assert.ok(written > 0, 'Must export long-tail aggregate JSON');

    const res = JSON.parse(dec.decode(new Uint8Array(memory.buffer, outPtr, written)));
    exports.deallocate_buffer(outPtr, outCap);

    assert.strictEqual(res.total_long_tail_queries, 4, 'Total long-tail queries must be 4');
    assert.strictEqual(res.total_long_tail_clicks, 5, 'Total long-tail clicks must be 5');
    assert.strictEqual(Math.round(res.total_long_tail_cost * 100), 3150, 'Total long-tail spend must equal $31.50');
    assert.strictEqual(Math.round(res.total_long_tail_waste * 100), 3150, 'Total long-tail waste must equal $31.50');

    const manualToken = res.root_tokens.find((t: any) => t.token === 'manual');
    assert.ok(manualToken, "Root token 'manual' must be identified");
    assert.strictEqual(manualToken.query_count, 3, "'manual' must span 3 distinct long-tail queries");
    assert.strictEqual(manualToken.total_clicks, 4, "'manual' total clicks must equal 4");
    assert.strictEqual(Math.round(manualToken.total_cost * 100), 2350, "'manual' cost cents must equal 2350");
    assert.strictEqual(Math.round(manualToken.waste * 100), 2350, "'manual' waste cents must equal 2350");

    const downloadToken = res.root_tokens.find((t: any) => t.token === 'download');
    assert.ok(downloadToken, "Root token 'download' must be identified");
    assert.strictEqual(downloadToken.query_count, 2, "'download' must span 2 queries");

    const bootsToken = res.root_tokens.find((t: any) => t.token === 'boots');
    assert.strictEqual(bootsToken, undefined, "High-volume 'boots' query (30 clicks) must not enter long-tail roots");
  } finally {
    exports.engine_free(engine);
  }
});

test('engine_detect_match_type_dilution -> flags broad CPC inflation against exact benchmarks under 10ms', async () => {
  const { exports, memory } = await loadWasm();
  assert.strictEqual(
    typeof exports.engine_detect_match_type_dilution,
    'function',
    "WASM module must export 'engine_detect_match_type_dilution'"
  );

  const engine = exports.engine_new();
  try {
    const enc = new TextEncoder();
    const dec = new TextDecoder();

    const csv = [
      'Search term,Match type,Campaign,Ad group,Clicks,Cost,Conversions',
      '"waterproof trail runners",Exact,Trail_Exact_Camp,Adg_Exact,40,"60.00",4',
      '"waterproof trail runners",Broad,Smart_Broad_Camp,Adg_Broad,50,"160.00",1',
      '"merino wool hiking socks",Exact,Apparel_Exact_Camp,Adg_Exact,100,"80.00",10',
      '"merino wool hiking socks",Broad,Smart_Broad_Camp,Adg_Broad,60,"108.00",2',
      '"cheap camp stove",Broad,Camping_Broad_Camp,Adg_Broad,30,"45.00",1',
    ].join('\n');

    const csvBytes = enc.encode(csv);
    const inPtr = exports.allocate_buffer(csvBytes.length);
    new Uint8Array(memory.buffer, inPtr, csvBytes.length).set(csvBytes);
    exports.engine_ingest_chunk(engine, inPtr, csvBytes.length, 1);
    exports.deallocate_buffer(inPtr, csvBytes.length);

    const outCap = 16384;
    const outPtr = exports.allocate_buffer(outCap);

    const start = performance.now();
    const written = exports.engine_detect_match_type_dilution(engine, outPtr, outCap);
    const duration = performance.now() - start;

    console.log(`Match-Type Dilution Index evaluated in ${duration.toFixed(3)}ms (sub-10ms mandate)`);
    assert.ok(duration < 10.0, `Evaluation must complete sub-10ms (took ${duration.toFixed(2)}ms)`);
    assert.ok(written > 0, 'Must export dilution report JSON');

    const res = JSON.parse(dec.decode(new Uint8Array(memory.buffer, outPtr, written)));
    exports.deallocate_buffer(outPtr, outCap);

    assert.strictEqual(res.diluted_queries_count, 2, 'Must flag exactly 2 diluted queries');
    assert.strictEqual(res.total_diluted_clicks, 110, 'Total diluted clicks must equal 110');
    assert.strictEqual(Math.round(res.budget_lost * 100), 14500, 'Total budget lost must equal $145.00');

    const runners = res.items.find((i: any) => i.query === 'waterproof trail runners');
    assert.ok(runners, "Must find 'waterproof trail runners'");
    assert.strictEqual(Math.round(runners.broad_cpc * 100), 320, 'Runners broad CPC must be $3.20');
    assert.strictEqual(Math.round(runners.exact_cpc * 100), 150, 'Runners exact CPC must be $1.50');
    assert.strictEqual(Math.round(runners.budget_lost * 100), 8500, 'Runners budget lost must be $85.00');
    assert.strictEqual(Math.round(runners.cpc_inflation_ratio * 100), 213, 'Runners inflation ratio * 100 must be 213');

    const socks = res.items.find((i: any) => i.query === 'merino wool hiking socks');
    assert.ok(socks, "Must find 'merino wool hiking socks'");
    assert.strictEqual(Math.round(socks.broad_cpc * 100), 180, 'Socks broad CPC must be $1.80');
    assert.strictEqual(Math.round(socks.exact_cpc * 100), 80, 'Socks exact CPC must be $0.80');
    assert.strictEqual(Math.round(socks.budget_lost * 100), 6000, 'Socks budget lost must be $60.00');
    assert.strictEqual(Math.round(socks.cpc_inflation_ratio * 100), 225, 'Socks inflation ratio * 100 must be 225');

    const stove = res.items.find((i: any) => i.query === 'cheap camp stove');
    assert.strictEqual(stove, undefined, 'Query without exact benchmark must not be flagged');
  } finally {
    exports.engine_free(engine);
  }
});

test('SieveWasmBridge & SieveStreamingSession -> verifies stats, linguistics, and safe-list match modes', async () => {
  const wasmBuffer = await readWasmBuffer();
  const bridge = await SieveWasmBridge.init(new Uint8Array(wasmBuffer));

  const wilson = bridge.calculateWilsonScore(100n, 10n, 1.95996);
  assert.ok(Math.abs(wilson.lower - 0.0552) < 0.005, 'Wilson lower bound must match ~0.0552');
  assert.ok(Math.abs(wilson.upper - 0.1744) < 0.005, 'Wilson upper bound must match ~0.1744');

  const beta = bridge.calculateBetaPosterior(50n, 0n, 1.0, 1.0);
  assert.strictEqual(beta.alpha, 1.0, 'Beta alpha must equal 1.0');
  assert.strictEqual(beta.beta, 51.0, 'Beta beta must equal 51.0');
  assert.ok(bridge.betaCdf(1.0, 51.0, 0.05) > 0.9, 'Beta CDF at 5% must exceed 0.9');

  const dragMicros = bridge.calculateCpaDragMicros(500_000_000n, 5.0, 50_000_000n);
  assert.strictEqual(dragMicros.realizedCpaMicros, 100_000_000n, 'Realized CPA micros must equal 100,000,000');
  assert.strictEqual(dragMicros.marginalDragMicros, 250_000_000n, 'Marginal drag micros must equal 250,000,000');

  const yieldVal = bridge.calculateReallocationYield(883_905_560_000n, 50_000_000n, 0.75);
  assert.ok(Math.abs(yieldVal - 1533.12) < 0.01, 'Reallocation yield must match 1533.12');

  assert.strictEqual(bridge.damerauLevenshtein('receipt', 'reciept', 2), 1, 'Bridge edit distance must equal 1');
  assert.strictEqual(bridge.phoneticCode('receipt'), 'R213', 'Bridge phonetic code must equal R213');
  assert.strictEqual(bridge.clusterTokens(['receipt', 'reciept', 'receit', 'running', 'runing']).length, 2, 'Should form 2 clusters');

  const csvPath = path.resolve(__dirname, '../google_ads_search_terms_100k.csv');
  const csvBytes = new Uint8Array(await fs.readFile(csvPath));
  const session = bridge.createSession();

  try {
    const mid = Math.floor(csvBytes.length / 2);
    assert.strictEqual(session.ingestChunk(csvBytes.subarray(0, mid), false), 0, 'First chunk ingestion must succeed');
    assert.strictEqual(session.ingestChunk(csvBytes.subarray(mid), true), 0, 'Second chunk ingestion must succeed');

    const collisionMatrix = [
      {
        term: 'worth ultrawide',
        mode: NegativeMatchMode.Broad,
        hasCollision: true,
        verdict: 'EXACT_BRACKET_LOCK',
        forcedMatch: '[worth ultrawide]',
        exclusionType: 'exact',
        suppressed: false,
      },
      {
        term: 'worth ultrawide',
        mode: NegativeMatchMode.Phrase,
        hasCollision: false,
        verdict: 'SAFE_EXCLUSION',
        forcedMatch: '"worth ultrawide"',
        exclusionType: 'phrase',
        suppressed: false,
      },
      {
        term: 'keyboard price',
        mode: NegativeMatchMode.Phrase,
        hasCollision: true,
        verdict: 'EXACT_BRACKET_LOCK',
        forcedMatch: '[keyboard price]',
        exclusionType: 'exact',
        suppressed: false,
      },
      {
        term: 'lumina standing desk converter',
        mode: NegativeMatchMode.Broad,
        hasCollision: true,
        verdict: 'SAFE_LIST_CONVERSION',
        forcedMatch: '',
        exclusionType: 'suppressed',
        suppressed: true,
      },
    ];

    for (const tc of collisionMatrix) {
      const verdict = session.evaluateNegativeRule(tc.term, tc.mode);
      assert.strictEqual(verdict.has_collision, tc.hasCollision, `${tc.term} (${tc.mode}) has_collision mismatch`);
      assert.strictEqual(verdict.verdict, tc.verdict, `${tc.term} (${tc.mode}) verdict mismatch`);
      assert.strictEqual(verdict.converting_queries_blocked, 0, `${tc.term} (${tc.mode}) must block 0 converting queries`);
      if (tc.suppressed) {
        assert.strictEqual(verdict.suppressed, true, `${tc.term} must be suppressed`);
      } else {
        assert.strictEqual(verdict.exclusion_type, tc.exclusionType, `${tc.term} (${tc.mode}) exclusion_type mismatch`);
        if (tc.hasCollision) {
          assert.strictEqual(verdict.forced_match, tc.forcedMatch, `${tc.term} (${tc.mode}) forced_match mismatch`);
        }
      }
    }
  } finally {
    session.destroy();
  }
});
