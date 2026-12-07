# SIEVE Architecture Rules & Dependency Boundary Contracts

## 1. Architectural Foundations

SIEVE is engineered under the strict principles of **Clean Architecture** (Robert C. Martin), **Domain-Driven Design** (Eric Evans), and **Designing Data-Intensive Applications** (Martin Kleppmann):
- **Strict Inward Dependency Rule**: Source code dependencies point inward exclusively toward high-level domain policies.
- **Zero-Dependency Domain Core**: The domain core (`src/domain/*`) has zero external framework, UI, or I/O runtime dependencies.
- **Air-Gapped & Local-First Execution**: 100% of analytical computation, cryptographic attestation, and reporting runs client-side in-browser (`0 B` network egress). Zero telemetry, external font/WASM CDNs, or data exfiltration.
- **Strict Type Purity**: Zero `any`, `Object`, untyped `Record<string, any>`, or un-narrowed type escapes. Discriminated unions and nominal branded types guarantee compile-time soundness.
- **LOC Ceilings**: Max **250 LOC** per domain/contract/protocol module; max **150 LOC** per UI component.

---

## 2. Layer Topology & Rust-WASM-in-Worker Boundary

```
[Presentation Shell] (src/components/, src/styles/)
  │ React 19 pure views + props/events; ZERO math/financial formulas
  ▼
[Application Layer] (src/workers/, src/state/, src/reports/)
  │ Worker Pool orchestration, sessionId-pinned IPC, Zustand reactive state
  ▼
[Adapters & Computation Engines] (src/analytics/, src/storage/, src/crypto/, src/adapters/)
  │ DuckDB-Wasm, Apache Arrow IPC, Rust-WASM linear memory, Dexie IndexedDB
  ▼
[Domain Core (Enterprise Business Rules)]
  ├── Engines (Pure Policy): src/domain/engines/*
  ├── Ports (Contracts): src/domain/ports/* (ITokenizerPort / INgramTokenizerPort, IMatchDilutionPort, IConversionShieldPort, IEconometricEnginePort, IAnalyticalDatabasePort)
  └── Types (Entities/Value Objects): src/domain/types/*
```

### Rust-WASM-in-Worker & Canonical Artifact Contract
- **`Public/sieve_core_bg.wasm`** is the single canonical compiled Rust WebAssembly artifact produced by `pnpm run build:wasm` (copied from `crates/sieve_core/pkg/sieve_core_bg.wasm`). Runtime loaders resolve it deterministically offline.
- Heavy CSV chunk parsing, linear-memory streaming (`SieveEngine`), and Arrow IPC serialization execute exclusively inside Web Workers (`src/workers/*`)—never unshielded on the main UI thread.
- Cross-thread tabular payloads (`ArrayBuffer` / `Uint8Array` / Arrow IPC streams) MUST transfer via `postMessage(msg, transferList)` zero-copy ownership transfer.
- Multi-chunk streaming commands and responses pin to an explicit `sessionId` so stale or interleaved sessions cannot corrupt state.

### Exact Import Constraints
- `src/domain/types/*`: Zero external dependencies; types, interfaces, branded primitives, and discriminated unions only.
- `src/domain/ports/*`: Depends ONLY on `src/domain/types/*`.
- `src/domain/engines/*`: Depends ONLY on `src/domain/ports/*`, `src/domain/types/*`, and sibling domain modules.
- **FORBIDDEN in Domain**: `react`, `react-dom`, `zustand`, `dexie`, `@duckdb/*`, `apache-arrow`, DOM globals (`window`, `document`, `indexedDB`, `localStorage`, `sessionStorage`), and outer layers (`src/components/**`, `src/workers/**`, `src/analytics/**`, `src/storage/**`, `src/state/**`). Enforced statically via `eslint.config.js`.

---

## 3. Permanent Architectural & Forensic Audit Invariants

### Rule A: Integer `CurrencyMicros` Precision (`i64`/`u64` in Rust, `bigint` in TS)
- All monetary values (spend, CPC, CPA, revenue, waste, reallocation yield) MUST use integer micro-units: **1,000,000 micros = 1.00 currency unit**.
- TypeScript represents currency exclusively as branded `CurrencyMicros` (`bigint`); Rust `sieve_core` uses `i64`/`u64` integer micros for exact currency arithmetic to eliminate IEEE-754 drift.
- Floating-point numbers must never be passed directly to `BigInt(...)` without `Math.round(...)` scaling.

### Rule B: Ingestion & Engine Lifecycle Determinism (7-State Sealed Union)
- Competing boolean flags (`isLoading`, `isIngesting`, `isSuccess`, `isError`) are BANNED for pipeline control flow.
- Ingestion & Engine execution MUST be modeled as the single discriminated union `IngestionLifecycleState`:
  `IDLE | VALIDATING | STREAMING_CHUNKS | AGGREGATING_WASM | REGISTERING_DUCKDB | SUCCESS | FAILURE`.

### Rule C: Broad/Phrase Collision Shield (DEFECT-01)
- `CollisionMatchMode = 'EXACT' | 'PHRASE_SUBSTRING' | 'BROAD_TOKEN_SUBSET'`.
- `IConversionShieldPort` MUST evaluate every candidate negative rule (at `BROAD`, `PHRASE`, or `EXACT`) against all converting `SafeListTerm` (`conversions > 0`) using Google Ads negative matching semantics:
  - `EXACT` (`[term]`): blocks a converting query iff normalized query equals normalized rule term.
  - `PHRASE_SUBSTRING` (`"term"`): blocks a converting query iff the ordered contiguous token sequence of the rule appears within the normalized query.
  - `BROAD_TOKEN_SUBSET` (`term`): blocks a converting query iff every non-empty token of the rule appears in the normalized query (in any order).
- Any colliding `BROAD` or `PHRASE` rule MUST escalate/lock to `EXACT` (`[term]`, `verdict: 'EXACT_BRACKET_LOCK'`)—or be suppressed (`SAFE_LIST_CONVERSION`) if it is itself a converting query—guaranteeing **`convertingQueriesBlockedCount === 0`**.

### Rule D: True Cobb-Douglas Diminishing Returns & Live Baselines (DEFECT-02 & DEFECT-03)
- `ConvexReallocationYield` MUST compute incremental conversions using true Cobb-Douglas diminishing returns:
  $$\Delta\text{Conversions} = \left(\frac{\text{recoveredWaste}}{\text{marginalCpa}}\right)^{\gamma}, \quad \gamma \in [0.70, 0.85]$$
  Example verification: $(883905.56 / 50.00)^{0.75} = 1533.12$ (linear scaling $\text{waste} / \text{cpa} \times \gamma$ is FORBIDDEN).
- `BaselineAccountMetrics` (`totalSpendMicros`, `totalConversions`, `totalRevenueMicros`, `baselineCpaMicros`, `baselineRoas`) MUST be derived exclusively from live ingested data (`source: 'LIVE_INGESTED_DATA'`).
- Hardcoded baseline fallbacks (`$100.00` CPA, `1.5x` ROAS, `44,195` or `100,000` conversions) are STRICTLY FORBIDDEN.

### Rule E: Lossless Ingestion & Normalized Query Aggregation (DEFECT-04 & DEFECT-05)
- `SearchTermMetricsSummary` MUST explicitly distinguish:
  - `rawRowsEvaluated`: exact count of ingested CSV data rows (e.g., `100,000` for `google_ads_search_terms_100k.csv`—never truncated or sampled).
  - `aggregatedUniqueQueries`: `readonly AggregatedSearchQueryMetric[]` grouped by `normalizedQuery`, summing `clicks`, `impressions`, `spendMicros`, `conversions`, `revenueMicros`, and `occurrenceCount` so top-waste ranking reflects full cross-row query spend rather than a single CSV row.

### Rule F: Mandatory Syntactic Stopword Masking (DEFECT-06)
- `ITokenizerPort` (`INgramTokenizerPort`) and `FragmentedLongTail` contracts MUST enforce syntactic stopword filtering (`isSyntacticStopword`, e.g., `"the"`, `"and"`, `"in"`, `"for"`, `"with"`, `"to"`) across both main n-gram aggregations and sub-click (`<= 2` clicks) root token aggregations.

### Rule G: UI-Layer Financial Calculations Forbidden
- Presentation components (`src/components/**`) must never compute financial KPIs, CVR, CPA drag, elasticity zones, or dilution yields.

---

## 4. Domain Port Specifications (`src/domain/ports/*`)

| Port Interface | File Location | Core Contract & Responsibilities |
|---|---|---|
| `ITokenizerPort` / `INgramTokenizerPort` | `src/domain/ports/tokenizer_port.ts` | Decomposes queries into n-grams, classifies semantic intent, enforces `isSyntacticStopword` masking across main n-grams & `FragmentedLongTail` (`<= 2` clicks), and computes Wilson bounds. |
| `IMatchDilutionPort` | `src/domain/ports/dilution_port.ts` | Compares Exact vs. Broad/Phrase match types, detects hijacked clicks, computes CPC inflation ratios, and estimates lost budget. |
| `IConversionShieldPort` | `src/domain/ports/shield_port.ts` | Registers `SafeListTerm` conversions, evaluates `CollisionMatchMode` (`EXACT`, `PHRASE_SUBSTRING`, `BROAD_TOKEN_SUBSET`), enforces Exact Bracket-Lock (`[term]`), guarantees `0` converting queries blocked. |
| `IEconometricEnginePort` | `src/domain/ports/econometric_port.ts` | Computes live `BaselineAccountMetrics`, break-even bid ceilings (`CVR * Target CPA`), elasticity spectrums, and true Cobb-Douglas `ConvexReallocationYield`. |
| `IAnalyticalDatabasePort` | `src/domain/ports/database_port.ts` | In-browser DuckDB-Wasm SQL execution, virtual table registration (`search_terms`, `token_matrix`, `safe_list`), and diagnostic presets. |

---

## 5. Worker IPC Protocol (`src/workers/protocol.ts`)

- **Discriminated Unions**: `WorkerCommand` and `WorkerResponse` are sealed discriminated unions keyed by `type`, carrying zero `any` types.
- **Session & Chunk Pinning**: Streaming ingestion commands/responses propagate `sessionId` and lossless row-count telemetry (`rawRowsEvaluated`, `uniqueQueriesAggregated`).
- **Zero-Copy Transferables**: `getTransferables` and `getResponseTransferables` extract every backing `ArrayBuffer` for `postMessage(msg, transferList)`.

---

## 6. Error Handling Taxonomy

| Error Category | Domain / Source | Typical Cause | Handling & Fallback Strategy |
|---|---|---|---|
| `SchemaValidationError` | `src/adapters/parsers/`, `src/utils/` | Missing headers or corrupted CSV | Transition lifecycle to `FAILURE`; display non-destructive upload error banner |
| `WorkerExecutionError` | `src/workers/protocol.ts` | Thread panic or WASM memory allocation failure | Transition lifecycle to `FAILURE`; reset worker slot without crashing main thread |
| `DuckDBExecutionError` | `src/analytics/` | SQL syntax/catalog/binder error or timeout | Surface categorized alert in diagnostic drawer |
| `PersistenceError` | `src/storage/` | IndexedDB quota exceeded | Degrade gracefully to in-memory session state |
| `AttestationFailure` | `src/crypto/` | SHA-256 digest mismatch or tampered audit report | Invalidate attestation badge; flag verification failure |
