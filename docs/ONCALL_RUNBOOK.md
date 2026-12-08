# SIEVE Post-Release On-Call & Resilience Runbook

## 1. Air-Gapped Observability Architecture & Zero-PII Invariant

SIEVE operates under a **Zero-Server Air-Gap Guarantee** (`0 B` outbound network egress) per [ARCH_RULES.md](file:///media/shadowz/Data/AI%20Forge/AI%20Workshop/sieve/docs/ARCH_RULES.md) and [RELEASE_RUNBOOK.md](file:///media/shadowz/Data/AI%20Forge/AI%20Workshop/sieve/docs/RELEASE_RUNBOOK.md). External error trackers, cloud RUM beacons, and remote log collectors are `BLOCKED` by CSP (`connect-src 'self' blob: data:;`) and runtime interception (`PrivacyMonitor` / `AirGapAuditor`).

All post-release diagnostics execute locally inside an in-memory, non-blocking, fixed-capacity ring-buffer (`SieveTelemetryRingBuffer`, `maxEntries = 200`) in [sieve.telemetry.ts](file:///media/shadowz/Data/AI%20Forge/AI%20Workshop/sieve/src/telemetry/sieve.telemetry.ts):
- **Zero PII / Query Persistence:** `scrubTelemetryText` strips URL credentials/queries, POSIX/Windows file paths, `.csv`/`.tsv`/`.sievevault` filenames, labeled search queries/campaigns/ad groups, SQL string literals, and PII patterns via `scrubPiiText` (`email`, `phone`, `credit_card`, `ssn`, `ip`, `secret`, `address`) before any record enters the ring-buffer.
- **Zero `localStorage` Egress:** Telemetry never writes to `localStorage`, `sessionStorage`, or outbound network APIs.
- **Bounded Memory:** Oldest entries are deterministically overwritten at capacity (`200`) in O(1) time without array reallocation growth.

---

## 2. Service Level Indicators (SLIs), Objectives (SLOs) & Thresholds

| Signal / SLI | Target SLO | Alert / Escalation Threshold | Runtime Enforcement / Guard |
|---|---|---|---|
| **Outbound Network Egress** | `0 B` external transfer | Any `SIEVE_AIRGAP_BLOCK_ERR` from app code | `PrivacyMonitor` (`network_interceptor.ts`), CSP in `index.html` |
| **Telemetry PII Purity** | `0` PII tokens stored | Any `containsPii(record) === true` | `scrubTelemetryText` + `scrubPiiText` (`pii_scrubber.ts`) |
| **Ingestion Payload Bound** | `<= VITE_MAX_INGEST_MB` (`600 MB`) | Any bypass of pre-slice validation | Pre-dispatch guard in `useFileIngestion.ts` (`PAYLOAD_TOO_LARGE`) |
| **WASM Linear Memory** | `< 512 MB` under `600 MB` stream | `>= 512 MB` or allocation null pointer | `SieveStreamingSession.destroy()`, `engine_free`, `guard_free` |
| **JS Heap Growth** | `< 128 MB` delta across sessions | Unbounded heap climb across resets | Zero-copy `postMessage(..., transferList)` & `worker_pool.ts` |
| **DuckDB Query Latency** | `< VITE_DUCKDB_TIMEOUT_MS` (`5000 ms`) | `p95 > 4000 ms` or `QUERY_TIMEOUT` | `raceWithTimeout` in `src/analytics/duckdb.ts` |

---

## 3. Diagnostic Audit Trail Schema (`SieveTelemetryRecord`)

Every entry emitted by `sieveTelemetry` conforms strictly to `SieveTelemetryRecord` in [sieve.telemetry.ts](file:///media/shadowz/Data/AI%20Forge/AI%20Workshop/sieve/src/telemetry/sieve.telemetry.ts):

| Field | Type | Constraints / Scrubbing |
|---|---|---|
| `seq` | `number` | Monotonic 1-based sequence counter |
| `timestampMs` | `number` | Local epoch milliseconds (`Date.now()`) |
| `kind` | `'STAGE_TIMING' \| 'ERROR_EVENT' \| 'AGGREGATE_METRIC' \| 'SECURITY_BLOCK'` | Discriminated event category |
| `stage` | `SievePipelineStage` | `'wasm_init' \| 'ingest_validate' \| 'ingest_chunk' \| 'wasm_aggregate' \| 'worker_ipc' \| 'duckdb_query' \| 'airgap_guard' \| 'export'` |
| `durationMs` | `number \| undefined` | Non-negative rounded millisecond duration |
| `errorCode` | `SieveErrorCode \| undefined` | One of the 6 canonical `SieveErrorCode` variants |
| `message` | `string \| undefined` | Scrubbed via `scrubTelemetryText` (max 240 chars, `containsPii === false`) |
| `counts` | `SieveAggregateCounts \| undefined` | Non-negative integers (`rowsEvaluated`, `uniqueQueries`, `bytesProcessed`, `chunksProcessed`, `blockedCount`, `piiRedactedCount`) |
| `sessionRef` | `string \| undefined` | Scrubbed session tag truncated to `<= 48` chars |
| `traceId` / `spanId` | `string \| undefined` | Ephemeral local span identifiers from `startSpan()` |

---

## 4. Error Code Triage & 1-to-1 Remediation Playbooks

| Error Code | Failing Boundary | Primary Source Module |
|---|---|---|
| `SIEVE_WASM_INIT_ERR` | Rust WASM load, instantiate, or linear-memory alloc | [sieve.ts](file:///media/shadowz/Data/AI%20Forge/AI%20Workshop/sieve/src/sieve.ts), [sieve_session.ts](file:///media/shadowz/Data/AI%20Forge/AI%20Workshop/sieve/src/sieve_session.ts) |
| `SIEVE_INGEST_QUOTA_ERR` | File size > `VITE_MAX_INGEST_MB` or IndexedDB quota | [useFileIngestion.ts](file:///media/shadowz/Data/AI%20Forge/AI%20Workshop/sieve/src/hooks/useFileIngestion.ts), [db.ts](file:///media/shadowz/Data/AI%20Forge/AI%20Workshop/sieve/src/storage/db.ts) |
| `SIEVE_CSV_CORRUPT_ERR` | Truncated/corrupt UTF-16 or binary CSV chunk | [sieve.worker.ts](file:///media/shadowz/Data/AI%20Forge/AI%20Workshop/sieve/src/workers/sieve.worker.ts) |
| `SIEVE_WORKER_CRASH_ERR` | Mid-stream worker termination, panic, or IPC error | [worker_pool.ts](file:///media/shadowz/Data/AI%20Forge/AI%20Workshop/sieve/src/workers/worker_pool.ts), [protocol.ts](file:///media/shadowz/Data/AI%20Forge/AI%20Workshop/sieve/src/workers/protocol.ts) |
| `SIEVE_DUCKDB_TIMEOUT_ERR` | Analytical SQL query > `VITE_DUCKDB_TIMEOUT_MS` | [duckdb.ts](file:///media/shadowz/Data/AI%20Forge/AI%20Workshop/sieve/src/analytics/duckdb.ts), [duckdb_adapter.ts](file:///media/shadowz/Data/AI%20Forge/AI%20Workshop/sieve/src/analytics/duckdb_adapter.ts) |
| `SIEVE_AIRGAP_BLOCK_ERR` | Outbound `fetch`/`XHR`/`sendBeacon`/`WebSocket` attempt | [network_interceptor.ts](file:///media/shadowz/Data/AI%20Forge/AI%20Workshop/sieve/src/crypto/network_interceptor.ts), [attestation.ts](file:///media/shadowz/Data/AI%20Forge/AI%20Workshop/sieve/src/crypto/attestation.ts) |

### `SIEVE_WASM_INIT_ERR`
- **Root Cause:** Missing, truncated, or corrupted `/sieve_core_bg.wasm` (magic bytes != `\0asm`) or `duckdb-eh.wasm` asset; CDN/proxy serving `.wasm` without `Content-Type: application/wasm`; missing `COOP`/`COEP` cross-origin isolation headers (`Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Embedder-Policy: require-corp`); CSP blocking `'wasm-unsafe-eval'`; or `allocate_buffer` / `engine_new` / `guard_new` returning null pointer `0` (`WASM_INIT_ERROR` / `WASM_ALLOC_ERROR`).
- **Browser DevTools Inspection Steps:**
  1. Open **Network** tab, filter for `.wasm`, and confirm HTTP `200`, `Content-Type: application/wasm`, and `Cross-Origin-Embedder-Policy: require-corp`.
  2. Open **Console** tab and evaluate `window.crossOriginIsolated` (must be `true`) and inspect `SieveWasmError` / CSP violation entries.
  3. Inspect **Memory** tab to verify browser address space is not exhausted by background tabs.
- **User Recovery Path:** Perform a hard reload (`Ctrl+Shift+R` / `Cmd+Shift+R`), close unused memory-heavy browser tabs, and re-select the CSV report (or click **Reset Workspace & Clear Memory** in the error recovery screen).
- **Deterministic Mitigation:** Rebuild the single canonical WASM artifact (`pnpm run build:wasm && pnpm run build`), verify `sha256sum Public/sieve_core_bg.wasm dist/sieve_core_bg.wasm`, validate static origin HTTP headers against `docs/RELEASE_RUNBOOK.md`, and run `tests/wasm/engine_pipeline.test.ts` + `tests/chaos/worker_duckdb.chaos.test.ts`.

### `SIEVE_INGEST_QUOTA_ERR`
- **Root Cause:** Input CSV/TSV file exceeds the pre-slice byte ceiling `config.maxIngestMb` (`VITE_MAX_INGEST_MB`, default `600 MB`) enforced in `useFileIngestion.ts` (`PAYLOAD_TOO_LARGE`), or client browser IndexedDB origin storage hits `QuotaExceededError` in Dexie (`sieve_local_db`).
- **Browser DevTools Inspection Steps:**
  1. Open **Application -> Storage** to inspect origin storage quota consumption and `sieve_local_db` IndexedDB table usage (`sessions`, `exclusions`, `hashChunks`).
  2. In **Console**, check the `FAILURE` lifecycle payload (`failedAtStatus: 'VALIDATING'`, `code: 'PAYLOAD_TOO_LARGE'`) and `counts.bytesProcessed` in local telemetry.
- **User Recovery Path:** Split large search term exports by date window or campaign inside Google Ads / Amazon PPC / Microsoft Advertising so each file is `<= VITE_MAX_INGEST_MB` (`600 MB`), or clear site storage / prior IndexedDB sessions before retrying.
- **Deterministic Mitigation:** Keep the pre-slice `config.maxIngestMb` check ahead of `file.slice()` and `IngestionWorkerPool` dispatch. Lower `VITE_MAX_INGEST_MB` (e.g., `600` -> `200`) and rebuild as a deterministic memory kill-switch when targeting constrained client hardware, verifying headroom via `tests/perf/ingest_600mb.load.ts`.

### `SIEVE_CSV_CORRUPT_ERR`
- **Root Cause:** Empty (`0` byte) or truncated (`< 8` bytes) payload; non-CSV binary payload failing printable-ASCII validation in `validateChunkBytes` (`src/workers/sieve.worker.ts`); truncated or malformed UTF-16LE (`0xFF 0xFE`) / UTF-8 BOM chunk stream yielding `0` parsed rows (`PARSE_ERROR`); or unsupported/renamed columns lacking search-term and metric headers.
- **Browser DevTools Inspection Steps:**
  1. In **Console**, verify `WorkerExecutionError` carries `code: 'PARSE_ERROR'` and `useSieveStore` lifecycle transitioned cleanly to `FAILURE` (`recoverable: true`) without uncaught exceptions.
  2. Verify the local export format matches Google Ads, Amazon PPC, or Microsoft Advertising CSV/TSV headers (without sending raw customer files off-device).
- **User Recovery Path:** Re-export the unmodified report directly from the ad platform (avoid re-saving through Excel if it alters delimiters or truncates UTF-16LE encoding) and click retry in `FileDropzone`.
- **Deterministic Mitigation:** Ensure `SieveWorkerCore.ingest` validates initial chunk bytes before WASM execution and `SieveStreamingSession.destroy()` frees handles on reset/cleanup; execute `tests/chaos/worker_duckdb.chaos.test.ts` and `tests/unit/csv_parser.test.ts` to verify non-crashing rejection and immediate worker-pool recovery.

### `SIEVE_WORKER_CRASH_ERR`
- **Root Cause:** Web Worker terminated mid-stream (`WorkerSlot terminated` / `SieveWorkerPool terminated while task was queued`), uncaught worker thread exception (`onerror` -> `WORKER_ERROR`), structured-clone/Transferable `onmessageerror` deserialization failure (`Message deserialization error`), or WASM linear-memory OOM inside a worker slot.
- **Browser DevTools Inspection Steps:**
  1. Open **Sources -> Threads** to check active worker count vs expected pool concurrency (`clampConcurrency`).
  2. Open **Console** for `WorkerExecutionError` (`WORKER_ERROR` / `TASK_ERROR`) and **Performance / Memory** snapshots for detached `ArrayBuffer` or worker OOM events.
  3. Confirm `useSieveStore` transitions to `FAILURE` (`recoverable: true`) and UI remains responsive.
- **User Recovery Path:** Click retry in `FileDropzone` or **Reset Workspace & Clear Memory** (`ErrorBoundary`) to terminate stale slots and allocate a fresh `SieveWorkerPool`; close competing browser tabs if caused by device memory exhaustion.
- **Deterministic Mitigation:** Verify `WorkerSlot.terminate()` and `SieveWorkerPool.terminateAll()` fail all in-flight and queued promises cleanly (`failInflight`), check `getTransferables` / `getResponseTransferables` ownership boundaries in `src/workers/protocol.ts`, and validate mid-stream kill recovery via `tests/chaos/worker_duckdb.chaos.test.ts`.

### `SIEVE_DUCKDB_TIMEOUT_ERR`
- **Root Cause:** Analytical SQL query in `PowerQueryDrawer` or worker `EXECUTE_SQL_QUERY` / `RUN_QUERY` exceeded `config.duckdbTimeoutMs` (`VITE_DUCKDB_TIMEOUT_MS`, default `5000 ms`) in `src/analytics/duckdb.ts` (`QUERY_TIMEOUT`), commonly triggered by unconstrained Cartesian joins, unindexed `range(...)` scans, or missing `LIMIT` on large `search_terms` datasets.
- **Browser DevTools Inspection Steps:**
  1. Inspect the `PowerQueryDrawer` categorized error banner (`DuckDB Query Timeout`).
  2. Click **Explain** (`EXPLAIN <sql>`) in `PowerQueryDrawer` to inspect operators (`CROSS_PRODUCT`, full `SEQ_SCAN`) and verify `durationMs >= VITE_DUCKDB_TIMEOUT_MS`.
- **User Recovery Path:** Restrict result cardinality with `WHERE` predicates and `LIMIT` (or select a built-in diagnostic preset), then re-run; the underlying DuckDB connection remains reusable without re-ingesting the CSV.
- **Deterministic Mitigation:** Verify `raceWithTimeout` clears its timeout timer in `finally` and throws typed `DuckDbExecutionError` (`QUERY_TIMEOUT`), adjust `VITE_DUCKDB_TIMEOUT_MS` via environment config if legitimate analytical workloads require a higher ceiling, and verify post-timeout recovery via `tests/chaos/worker_duckdb.chaos.test.ts`.

### `SIEVE_AIRGAP_BLOCK_ERR`
- **Root Cause:** Unauthorized outbound `fetch`, `XMLHttpRequest`, `navigator.sendBeacon`, `WebSocket`, or `RTCPeerConnection` dispatch to an external origin blocked by `PrivacyMonitor` (`src/crypto/network_interceptor.ts`) or `AirGapAuditor` (`src/crypto/attestation.ts`), or blocked by `index.html` Content Security Policy (`connect-src 'self' blob: data:;`).
- **Browser DevTools Inspection Steps:**
  1. Open **Network** tab and confirm `0 B` transferred to any external origin (only `'self'`, `blob:`, and `data:` local assets allowed).
  2. Open **Console** to inspect `Zero-Telemetry policy blocked` / `Air-Gap Zero-Telemetry policy blocked` exceptions and CSP violation messages.
  3. Inspect the **Privacy & Cryptographic Audit Proof** modal (`PrivacyBadgeModal`) to verify `bytesTransmitted === 0` and view `blockedAttempts`.
- **User Recovery Path:** Local data remains safe (`0 B` egressed). Disable third-party browser extensions injecting outbound trackers/beacons or reload SIEVE inside a clean private/incognito profile.
- **Deterministic Mitigation:** Treat any `SIEVE_AIRGAP_BLOCK_ERR` originating from SIEVE application bundles as a **Sev-1 Privacy Incident**. Immediately halt rollout and revert static origin routing per `docs/RELEASE_RUNBOOK.md`, audit offending code via `tests/e2e/release_hardening.test.ts` and `tests/chaos/worker_duckdb.chaos.test.ts`, and verify `verifyZeroLeakAttestation` returns `{ isValid: true }`.

---

## 5. Dynamic Browser DevTools & DuckDB Exploration Queries

### Local Ring-Buffer Inspection (Browser DevTools Console)
When debugging locally in a non-production or debug-exposed session, summarize ring-buffer health without emitting raw dataset strings:
```js
// Inspect error counts by SieveErrorCode and buffer utilization (all messages already PII-scrubbed)
const snap = sieveTelemetry.getSnapshot();
console.table(snap.errorCounts);
console.table(snap.entries.slice(-20).map(({ seq, kind, stage, errorCode, durationMs, message }) => ({
  seq, kind, stage, errorCode, durationMs, message,
})));
```

### Safe DuckDB-Wasm Diagnostic Queries (`PowerQueryDrawer`)
Run bounded analytical checks (`LIMIT` enforced) against registered virtual tables (`search_terms`, `token_matrix`, `safe_list`):
```sql
-- 1. Verify virtual table row counts and spend conservation
SELECT COUNT(*) AS row_count, SUM(clicks) AS total_clicks, ROUND(SUM(spend_micros) / 1000000.0, 2) AS total_spend
FROM search_terms;

-- 2. Inspect EXPLAIN plan before running complex aggregations
EXPLAIN SELECT campaign, COUNT(*) AS rows, SUM(clicks) AS clicks
FROM search_terms GROUP BY campaign ORDER BY clicks DESC LIMIT 25;

-- 3. Verify Conversion Shield safe-list coverage
SELECT COUNT(*) AS safe_terms_count, SUM(conversions) AS protected_conversions
FROM safe_list;
```

---

## 6. Verification & Rollback Escalation

Before promoting any hotfix or closing an on-call incident, all offline verification gates must exit `0`:
1. `pnpm tsc --noEmit && pnpm run lint && cargo check --offline -p sieve_core`
2. `cargo test --offline -p sieve_core && pnpm test`
3. `npx tsx --import ./tests/setup.ts --test tests/chaos/worker_duckdb.chaos.test.ts`
4. `pnpm run build`

If static origin headers, WASM checksums, or zero-egress invariants regress in production, execute the **Deterministic Artifact Rollback Procedure** in [RELEASE_RUNBOOK.md](file:///media/shadowz/Data/AI%20Forge/AI%20Workshop/sieve/docs/RELEASE_RUNBOOK.md#L103-L111) immediately.
