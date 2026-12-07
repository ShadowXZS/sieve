# SIEVE UI Behavioral & Interaction Specification

**Role & Standards:** Interaction & State Specification enforcing [DESIGN_SYSTEM.md](file:///media/shadowz/Data/AI%20Forge/AI%20Workshop/sieve/docs/DESIGN_SYSTEM.md), [06-ui-invariants.md](file:///media/shadowz/Data/AI%20Forge/AI%20Workshop/sieve/.antigravity/rules/06-ui-invariants.md), and Alan Cooper's *About Face* 5 Core UI States (**Blank, Loading, Partial, Error, Ideal**).

---

## 1. Shell Architecture & Progressive Disclosure Flow

The application shell ([AppShell.tsx](file:///media/shadowz/Data/AI%20Forge/AI%20Workshop/sieve/src/components/layout/AppShell.tsx), [App.tsx](file:///media/shadowz/Data/AI%20Forge/AI%20Workshop/sieve/src/App.tsx)) gates analytical surfaces behind `useSieveStore.fileLoaded`:

1. **Persistent Chrome:**
   - **Header (`BrandHeader`, `role="banner"`):** Sticky top bar displaying `SIEVE` wordmark, `CurrencySelector` (`$`, `₹`, `€`, `£`, `¥`), worker thread count badge, `Dexie Tier` storage badge, `Power Query` (`SQL`) drawer trigger, `Zero-Leak Attestation` (`0 B`) modal trigger, conditional `Clear Dataset` button (visible only when `fileLoaded === true`), and GitHub repository link.
   - **Footer (`role="contentinfo"`):** Bilaterally centered copyright contract reading strictly `Sieve © 2026`.
2. **Pre-Ingestion State (`fileLoaded === false`):**
   - Main workbench renders **only** `ArchivalNoticeBanner` + `FileDropzone`. All downstream HUDs, sliders, analytics cards, and virtual grids remain unmounted.
   - Global header triggers (`PowerQueryDrawer`, `PrivacyBadgeModal`, `CurrencySelector`) remain operational.
3. **Post-Ingestion Chronological Workbench (`fileLoaded === true`):**
   - **Slot 1 — Ingestion Status Bar:** `WorkerProcessingHUD` (`data-testid="active-file-bar"`).
   - **Slot 2 — Live Threshold Controls:** `ThresholdControls`.
   - **Slot 3 — Executive Analytics Stack:** `ExecutiveDashboard` -> `SpendWaterfallBar` -> `BidElasticityProbe` -> 2-column Secondary Diagnostic Grid (`LongTailBleedCard` + `DilutionAuditCard`).
   - **Slot 4 — Virtualized Rule Staging Grid:** `KeywordVirtualGrid` (hosting `ExportDefModal` and `ReportConfigModal` portals).
4. **Global Overlays & Boundaries:**
   - `ProcessingOverlay` (`isIngesting === true`), `AnalyticalDrawer`, `PowerQueryDrawer`, `PrivacyBadgeModal`, and root `ErrorBoundary` wrapping `<App />` in `src/main.tsx`.

---

## 2. Raw-First Post-Ingestion Hydration & Filtering Invariant

Post-ingestion hydration MUST preserve the complete raw dataset before any user threshold interaction:

1. **Ingestion Entry (`useFileIngestion` -> `useSieveStore.handleParseSuccess`):**
   - Multi-file CSV/TSV/TXT ingestion slices files in `16` MB `ArrayBuffer` chunks (`CHUNK_SIZE`), runs currency auto-detection (`autoDetectCurrency`) on the initial `32` KB header sample unless `isCurrencyManual === true`, and dispatches zero-copy buffers to `IngestionWorkerPool` / `SieveWorkerPool`.
   - On parse completion, `handleParseSuccess(payload)` stores `records = raw` and `keywords = raw`, and initializes **`filteredRecords = raw` and `filteredKeywords = raw`** (raw-first hydration). Downstream views MUST display 100% of ingested records until the user explicitly adjusts `ThresholdControls` or triggers a programmatic re-filter.
   - Simultaneously, `deriveDomainMetrics` computes `kpi` and `CurrencyMicros` domain metrics, and `ensureTablesRegistered(raw)` asynchronously populates DuckDB-Wasm Arrow IPC tables (`search_terms`, `token_matrix`, and `safe_list` view) without blocking first paint.
2. **Reactive Slider Recalculation (`ThresholdControls`):**
   - Adjusting `Confidence Threshold` (`0.50`–`0.99`, step `0.01`), `Max Marginal Waste` (`50`–`10000`, step `50`), `Target Account CPA` (`10`–`300`, step `5`), or `Min Non-Converting Clicks` (`1`–`50`, step `1`) updates local input state immediately for 60/120 FPS thumb responsiveness and commits via a `5ms` debounced batch to `updateThresholds` + `workerPool.execute({ type: 'REFILTER_THRESHOLDS', ... })`.
   - Only after `updateThresholds` or `setCurrency` executes do `filteredKeywords` and `filteredRecords` narrow to rows satisfying `(confidenceScore >= minConf) && (marginalWaste <= maxWaste)`.
3. **Rule Qualification & Safe Fallbacks:**
   - `KeywordVirtualGrid` evaluates `selectQualifiedNegativeRules` (`waste > 0`, `clicks >= minClicks`, `confidenceScore >= minConf`, `marginalWaste <= maxWaste`) independently of raw hydration.
   - `ExecutiveDashboard`, `BidElasticityProbe`, `LongTailBleedCard`, `DilutionAuditCard`, and `AnalyticalDrawer` read `filteredKeywords.length > 0 ? filteredKeywords : keywords` so zero-match threshold adjustments never blank out baseline telemetry unexpectedly unless the dataset itself is empty.
4. **Dataset Teardown (`handleClearDataset`):**
   - Sequentially invokes `store.reset()`, `workerPool.resetAll()`, `dropTable('search_terms')`, `resetDuckDB()`, `defaultDb.exclusions.clear()`, and `defaultDb.hashChunks.clear()`, returning the application cleanly to the Pre-Ingestion `Blank` state.

---

## 3. Non-Blocking Dialog Policy & Canonical Consolidation

1. **Ban on `window.prompt` and `window.alert`:**
   - Blocking native browser dialogs (`window.prompt`, `window.alert`, `window.confirm`) are strictly forbidden across the entire UI.
   - Specifically, `handleSyncFileSystem` in [App.tsx](file:///media/shadowz/Data/AI%20Forge/AI%20Workshop/sieve/src/App.tsx) MUST NOT call `window.prompt` for `.sievevault` encryption passphrases or `window.alert` for save/error notifications. Instead, `PrivacyBadgeModal` MUST render an inline, non-blocking **Encrypted Vault Backup Panel** containing a masked passphrase input (`type="password"` with reveal toggle), inline validation, a submit trigger (`Encrypt & Save`), and inline Emerald success / Rose error status banners.
2. **Single Canonical Surfaces:**
   - All duplicate/unmounted components (`SummaryDashboard`, `LongTailDilutionProbe`, `ExportModal`, `PrivacyModal`, `ExecutiveReportPdf`, `AuditPdfPage`) are deprecated per [DESIGN_SYSTEM.md Section 5.2](file:///media/shadowz/Data/AI%20Forge/AI%20Workshop/sieve/docs/DESIGN_SYSTEM.md). All behavioral contracts from those duplicates live exclusively in their canonical counterparts.

---

## 4. Cooper's 5 UI States Specification Matrix

Every active view MUST implement deterministic rendering for all five Cooper interaction states (**Blank, Loading, Partial, Error, Ideal**) with zero uncaught exceptions and zero layout collapse.

### 4.1 `FileDropzone` (+ `ArchivalNoticeBanner`)

| Cooper State | Trigger Condition | Observable UI & Recovery Contract |
| :--- | :--- | :--- |
| **Blank** | `fileLoaded === false`, `!isIngesting`, `!errorMessage` | Renders `ArchivalNoticeBanner` (Amber caution region) above dashed dropzone (`data-testid="file-dropzone"`) with watermark logo, `UploadCloud` icon, supported-format copy, and `Select CSV Files` button. Drag-over transitions border/tint to Emerald. |
| **Loading** | `isIngesting === true` | Dropzone remains mounted and renders inline Emerald progress bar (`0%`–`100%` tabular-nums) with `"Streaming into WebAssembly Pipeline..."` status while `ProcessingOverlay` displays global feedback. |
| **Partial** | Multi-file batch contains mixed valid/empty rows or partial chunk progress (`0 < ingestionProgress < 100`) | Displays incremental per-file/per-chunk progress percentage without resetting `ingestedFiles`; auto-detects currency from first `32` KB header chunk. |
| **Error** | Non-CSV MIME/extension, file exceeds `VITE_MAX_INGEST_MB` (default `600` MB), `0`-byte file, corrupt CSV headers, or WASM worker init failure | Pre-worker size/type checks abort immediately before chunk allocation. Renders Rose alert banner below dropzone (`bg-rose-950/40 border-rose-800/60`) with explicit error reason (e.g., `"Only CSV files are supported"`, file size limit exceeded, or `"Worker initialization failed: ... Click to retry."`) and exposes `retry()` action using retained `lastFiles`. |
| **Ideal** | Valid CSV/TSV/TXT parsed with `records.length > 0` | Calls `handleParseSuccess`, sets `fileLoaded = true`, clears errors, and transitions workbench to Slot 1–4 analytical layout. |

### 4.2 `WorkerProcessingHUD`

| Cooper State | Trigger Condition | Observable UI & Recovery Contract |
| :--- | :--- | :--- |
| **Blank** | Mounted when `fileLoaded === true` and `kpi.totalKeywords === 0` | Bilateral 2-column HUD displays active worker concurrency (`Threads`), `Busy: 0`, `Queue: 0`, `0 active rules evaluated`, and full muted progress bar (`Dexie Storage Tier Active`). |
| **Loading** | `isIngesting === true` | Animates `SieveLogo` (`animate={true}`), switches status pip to pulsing Emerald, shows bouncing `Zap` icon with `"Ingesting Stream into Linear Memory..."`, live `busyWorkers`, and `{ingestionProgress}%` Emerald progress bar. |
| **Partial** | `queueDepth > 0` or `busyWorkers > 0` during background re-filtering | Displays live `Busy` and `Queue` tabular counters while keeping `Clear Dataset` interactive. |
| **Error** | `workerPool` throws during `resetAll()` or execution (`errorMessage !== null`) | Retains HUD stability without crashing; `Clear Dataset` button (`data-testid="clear-dataset-btn"`) remains active to flush workers, DuckDB, and IndexedDB. |
| **Ideal** | `fileLoaded === true`, `!isIngesting` | Displays `"Engine Ready"`, `{kpi.totalKeywords.toLocaleString()} active rules evaluated`, `"< 10ms live"` latency readout, and `Clear Dataset` trigger. |

### 4.3 `ThresholdControls`

| Cooper State | Trigger Condition | Observable UI & Recovery Contract |
| :--- | :--- | :--- |
| **Blank** | Default initial thresholds (`confidenceScore: 0.8`, `maxMarginalWaste: 100000`, `targetCPA: 50`, `minClicks: 5`) before dataset load | All 4 range sliders render with accessible labels, min/max ticks, and active currency symbol (`--sieve-bg-subtle` sub-panels). |
| **Loading** | `isIngesting === true` | Sliders remain mounted inside `.contain-content` container with zero layout shift; pending debounce timers clean up safely on unmount. |
| **Partial** | Thresholds set aggressively such that `filteredKeywords.length === 0` while `keywords.length > 0` | Slider readouts update immediately via local state; downstream cards fall back gracefully to baseline context while `KeywordVirtualGrid` reports 0 qualifying rules. |
| **Error** | Worker `REFILTER_THRESHOLDS` rejection or invalid `NaN` slider input | Worker error is caught without crashing UI; store recalculates synchronously via `deriveDomainMetrics` with finite numeric guards (`Number.isFinite`). |
| **Ideal** | User drags any of the 4 sliders on a loaded dataset | Local state updates at 60/120 FPS; `5ms` debounced commit updates store + dispatches `REFILTER_THRESHOLDS` to worker pool, updating all KPIs and virtual grid rows in `< 10ms`. |

### 4.4 `ExecutiveDashboard`

| Cooper State | Trigger Condition | Observable UI & Recovery Contract |
| :--- | :--- | :--- |
| **Blank** | `keywords.length === 0` & `filteredKeywords.length === 0` | Renders all 4 equal-height semantic tier cards (`executive-card-waste`, `executive-card-safe`, `executive-card-risk`, `executive-card-yield`) with zeroed baseline metrics (`$0.00`, `0.0%`, `0 Convs`, `0 Clicks`, `+0.0 Convs`) and zero `NaN`/`Infinity`. |
| **Loading** | `isLoading === true` or `isIngesting === true` | Cards remain stably mounted (`contain: content`) displaying inline progress indicator/state without unmounting or shifting grid columns (`grid-cols-2 lg:grid-cols-4`). |
| **Partial** | Zero total spend (`spend <= 0`) or partial converting/non-converting cohorts (`filteredKeywords.length < 5`) | Division-by-zero guard forces `wastePercentage = 0.0%`; renders partial-cohort badge/exact percentages without overflow. |
| **Error** | `errorMessage !== null` in store | Renders resilient non-blocking Rose alert banner (`role="alert"`) above/within dashboard while preserving 4-card layout integrity and zeroed/last-valid fallbacks. |
| **Ideal** | Multi-tier dataset loaded | Displays Rose Identified Waste + CPA Drag + waste % badge, Emerald Safe-List Protected + secured spend + exact locked count, Amber High-Risk Clicks + bid ceiling + delta, and Indigo Reallocation Yield + annualized recovery + ROAS lift. |

### 4.5 `SpendWaterfallBar`

| Cooper State | Trigger Condition | Observable UI & Recovery Contract |
| :--- | :--- | :--- |
| **Blank** | `totalSpendMicros === 0n` | Renders fallback balanced visual bar (`50.0%` / `25.0%` / `25.0%` segments) and zeroed currency readouts across all 4 tier tiles with zero division-by-zero errors. |
| **Loading** | `isIngesting === true` | Retains structural header, `role="progressbar"` bar, and 4-column breakdown tiles without reflow. |
| **Partial** | One or two spend tiers equal `0n` (e.g., `0%` exploratory or `0%` waste) | Remaining segments normalize so `securedWidth + exploratoryWidth + wasteWidth === 100.0%`; non-zero exploratory spend floors at `0.1%` for visual visibility. |
| **Error** | `errorMessage !== null` or missing `kpi` fields | Safe `BigInt` micro-unit fallback (`total = secured + exploratory + waste`) prevents negative widths or `NaN`. |
| **Ideal** | Distributed spend across Secured, Exploratory, and Waste cohorts | Renders proportional Emerald / Amber / Rose stacked bar (`100%` total) with hover tooltips and 4 reconciled micro-unit tiles plus Recovery Yield lift. |

### 4.6 `BidElasticityProbe`

| Cooper State | Trigger Condition | Observable UI & Recovery Contract |
| :--- | :--- | :--- |
| **Blank** | Empty dataset (`keywords.length === 0`) | Displays zeroed Optimal Bid Ceiling, Converting/Non-Converting Median CPCs, and Boundary Delta (`$0.00`) in current currency with default zone badge. |
| **Loading** | `isIngesting === true` | Preserves 12-column probe grid (`lg:col-span-5` + `lg:col-span-7`) and 3-tier gradient spectrum bar (`45%` / `30%` / `25%`) without collapse. |
| **Partial** | Dataset lacks either converting terms or non-converting terms | Safely reports `0.00` for the missing cohort median CPC and computes valid non-inverted boundary spread and zone (`Optimal Efficiency`, `Diminishing Returns`, or `Negative Elasticity`). |
| **Error** | Target CPA `<= 0` or store error state | Guards `cautionThreshold` (`1.5x` ceiling) and `baselineCVR` against division by zero; renders finite formatted currency values. |
| **Ideal** | Both converting and non-converting cohorts present | Displays Optimal Bid Ceiling (`text-3xl sm:text-4xl`), modeled CVR, Converting vs. Non-Converting median CPCs, Boundary Delta, Max Observed CPC, and 3-zone spectrum legend. |

### 4.7 `LongTailBleedCard`

| Cooper State | Trigger Condition | Observable UI & Recovery Contract |
| :--- | :--- | :--- |
| **Blank** | `!fileLoaded && activeKeywords.length === 0 && !topBleedRoots?.length` | Displays `"Upload Search Term CSV to inspect long-tail bleed and dilution."` with `Inspect Root Tokens (0)` button disabled. |
| **Loading** | `isLoading || isIngesting` | Renders `data-testid="longtail-skeleton"` animated placeholder bars and disables drawer trigger. |
| **Partial** | `isPartial` flag or dataset mixes `<= 2` click bleed queries with `> 2` click queries (`isPartialDetected === true`) | Renders `Partial: Ad group subset` Rose badge (`data-testid="longtail-partial-badge"`) alongside query count badge. |
| **Error** | `errorMessage !== null` or empty/malformed token list | Falls back safely to zero-bleed or error-tolerant rendering without invoking stopwords (`SYNTACTIC_STOPWORDS` strictly suppressed). |
| **Ideal** | Non-stopword bleed roots detected (`topBleedRoots.length > 0`) or zero-bleed verified (`isStateEmpty`) | Shows total long-tail waste, root token count, top 4 root pills (`token (spend)`), and active `Inspect Root Tokens` button; when zero bleed exists, shows Emerald `CheckCircle2` confirmation (`"Zero long-tail bleed detected; search queries are fully consolidated."`). |

### 4.8 `DilutionAuditCard`

| Cooper State | Trigger Condition | Observable UI & Recovery Contract |
| :--- | :--- | :--- |
| **Blank** | `!fileLoaded && activeKeywords.length === 0 && !dilutionSummary` | Displays `"Upload Search Term CSV to inspect long-tail bleed and dilution."` with `Inspect Dilution Bleed (0)` button disabled. |
| **Loading** | `isLoading || isIngesting` | Renders `data-testid="dilution-skeleton"` animated placeholder and disables drawer trigger. |
| **Partial** | `isPartial` flag or dilution affects a subset of ad groups (`dilutedAdGroups.size < adGroups.size`) | Renders `Partial: Ad group subset` Amber badge (`data-testid="dilution-partial-badge"`). |
| **Error** | Zero-click rows or store error | Guards `averageCpcMicros` against `clicks === 0` (`0n`) and maintains card integrity. |
| **Ideal** | Diluted pairs detected (`dilutedQueryCount > 0`) or zero-dilution verified (`isStateEmpty`) | Displays Amber budget lost, CPC inflation ratio, hijacked click count, dilution `%` badge, top 3 diluted query pills (`max-w-32` truncated), and active `Inspect Dilution Bleed` button; when zero dilution exists, shows Emerald `CheckCircle2` confirmation (`"Zero match dilution detected; broad and exact clearing CPCs are fully isolated."`). |

### 4.9 `KeywordVirtualGrid`

| Cooper State | Trigger Condition | Observable UI & Recovery Contract |
| :--- | :--- | :--- |
| **Blank** | `displayedItems.length === 0` with no active error/loading | Renders `data-testid="grid-empty-state"`: `"No keywords match the current threshold or search criteria."` (also covers zero-conflict / zero-qualifying empty states). |
| **Loading** | `isLoading || isIngesting` | Renders `data-testid="grid-loading-state"` with spinning `Loader2` icon and `"Analyzing and filtering exclusion candidates..."`. |
| **Partial** | `0 < displayedItems.length < 5` | Renders `data-testid="grid-partial-badge"` (`Partial Sample (N)`) in header toolbar while rendering available virtualized rows. |
| **Error** | `errorMessage !== null` | Renders `data-testid="grid-error-banner"` Rose alert banner directly below toolbar while preserving grid header and export/report triggers. |
| **Ideal** | `displayedItems.length >= 5` | Renders `useVirtualizer` 12-column rows (`ROW_HEIGHT = 48` scale units, `overscan = 10`, `contain: strict`), search filter, scope `<select>`, match-type cycler, Indigo confidence bar, Rose marginal waste, `CollisionBadge` (`Safe` vs. `Exact Match Locked` with hover/focus tooltip), and sticky `staging-actions-bar` when checkboxes are selected. |

### 4.10 `AnalyticalDrawer`

| Cooper State | Trigger Condition | Observable UI & Recovery Contract |
| :--- | :--- | :--- |
| **Blank** | `!isOpen` returns `null`; if open with `keywords.length === 0` | Tab body renders empty-table message (`"No shared root tokens match current criteria."` / `"No match dilution detected in active traffic."`). |
| **Loading** | Store `isIngesting` while drawer open | Reads active memoized fallback gracefully without blocking drawer close (`Escape` or `Close Workbench`). |
| **Partial** | Search filter (`searchTerm`) narrows `filteredRootTokens` or `filteredDilutedItems` to 0 or subset | Tab header badges retain full counts while table body updates live or shows empty-filter message. |
| **Error** | Invalid `longTailResult` / `dilutionResult` or clipboard failure | Falls back to `computeFragmentedLongTail` / `computeMatchTypeDilution`; safe copy wrapper prevents uncaught promise rejections. |
| **Ideal** | `isOpen === true` on `long-tail` or `dilution` tab | Slide-over `max-w-2xl` dialog (`role="dialog"`, `aria-modal="true"`) with 4-metric summary banner, searchable table, and one-click `[token]` rule copy with `"Copied"` feedback. |

### 4.11 `PowerQueryDrawer`

| Cooper State | Trigger Condition | Observable UI & Recovery Contract |
| :--- | :--- | :--- |
| **Blank** | `isOpen === true`, `sqlQueryResult === null`, `!isQueryRunning`, `!sqlQueryError` | Renders `data-testid="power-query-blank"` (`"Run a query above to inspect search terms in DuckDB"`), virtual table schema viewer (`search_terms`, `token_matrix`, `safe_list`), and 5 diagnostic preset chips. |
| **Loading** | `isQueryRunning === true` | Disables `Run Query` / `Explain Plan` / `Reset`, spins `Play` icon (`"Executing..."`), and renders `data-testid="power-query-loading"` (`"Executing SQL in DuckDB-Wasm..."`). |
| **Partial** | `sqlQueryResult.rows.length === 0` (valid SQL with empty result set) | Renders `data-testid="power-query-partial"` (`"Query returned 0 rows (Partial / Empty Result)."`) while displaying execution time (`ms`) and `0 rows`. |
| **Error** | DuckDB SQL syntax/catalog/binder error or query timeout (`> VITE_DUCKDB_TIMEOUT_MS`, default `5000` ms in `executeDuckDBSQL`) | `formatDuckDBError` categorizes into `SQL Syntax / Parser Error`, `Database Catalog Error`, `Query Binder Error`, or `DuckDB Execution Error` (including `"DuckDB query timed out after 5000ms"`) inside `data-testid="power-query-error"` Rose alert banner. |
| **Ideal** | `sqlQueryResult.rows.length > 0` | Displays `PowerQueryResultsTable` (`tabular-nums`, right-aligned numeric columns), optional `EXPLAIN` plan tree (`query-plan-inspector`), `CSV`/`JSON`/`Download` export triggers, and `Stage Results as Negative Candidates` (when `query` column is present). |

### 4.12 `ExportDefModal`

| Cooper State | Trigger Condition | Observable UI & Recovery Contract |
| :--- | :--- | :--- |
| **Blank** | `isOpen === true` with `keywords.length === 0` (or presets filter out all rules) | Header displays `Target 0 rules across multi-platform formats`; preview box shows empty/header-only output without errors. |
| **Loading** | Clipboard copy in progress / large payload formatting | Memoized payload generation updates synchronously; `Copy to Clipboard` transitions cleanly to `Copied Payload` (`2000ms` reset). |
| **Partial** | `exportPayload` exceeds `500` lines or `15,000` characters, or platform constraints trip | Preview truncates cleanly with explicit notice (`... [Showing preview of first 500 of N rules. Full dataset included in Copy and Download]` / `15,000` char cap) while Copy/Download emit 100% of rules; shows Amber constraint badges (`LENGTH_EXCEEDED: >80 characters`, `LIST_CAPACITY_EXCEEDED`). |
| **Error** | Clipboard permission denied or zero eligible keywords | `copyToClipboard` returns `false` cleanly without false `"Copied"` feedback; `Blob` URLs are always revoked via `URL.revokeObjectURL`. |
| **Ideal** | `eligibleKeywords.length > 0` across 4 formats (`google_editor`, `amazon_csv`, `google_script`, `plain_text`) | Displays format tabs, intent preset toggles, `PII Scrubber: Redacted / Raw` toggle with redacted token count, character/line counters, and Copy / Download actions. |

### 4.13 `ReportConfigModal`

| Cooper State | Trigger Condition | Observable UI & Recovery Contract |
| :--- | :--- | :--- |
| **Blank** | `isOpen === true` with `filteredKeywords.length === 0` | Modal initializes with default org title (`Acme Corp PPC Audit`), `targetCPA` marginal CPA, `redactPii = true`, and zeroed reallocation metrics without `NaN`. |
| **Loading** | `isGenerating === true` during in-memory `@react-pdf/renderer` compilation | Primary button shows `Loader2` spinner + `"Compiling PDF..."`; `Cancel`, close (`X`), and `Escape` key dismissal are disabled to prevent orphaned Blob generation. |
| **Partial** | Partial/empty `longTailResult` or `dilutionResult`, or `marginalCPA` edited below `1` | `marginalCPA` clamps to `>= 1`; `ForensicDeck` chapters fall back safely (`[OK] Zero Safe-List Conflicts Detected` when collisions = 0). |
| **Error** | `generatePdfBlob` or font registration throws | Catches exception and renders Rose alert (`errorMessage`) inside `ReportSettingsForm` while restoring interactive controls (`isGenerating = false`). |
| **Ideal** | `isSuccess === true` after `generatePdfBlob` + `downloadPdfBlob` | Button transitions to `CheckCircle2` + `"PDF Downloaded!"` and auto-closes after `1200ms`. |

### 4.14 `PrivacyBadgeModal`

| Cooper State | Trigger Condition | Observable UI & Recovery Contract |
| :--- | :--- | :--- |
| **Blank** | `isOpen === true` before dataset load (`attestation === null`, zeroed `sessionAuditHash`) | Renders `64`-char zero digest, `0` outbound requests blocked, and local-sandbox fallback attestation verification (`"Verified: 0 Bytes Transmitted (Local Sandbox Enforced)"`). |
| **Loading** | Async `verifyZeroLeakAttestation` or `.sievevault` PBKDF2/AES-GCM encryption running | Non-blocking inline spinner/disabled state on Verify and Save Encrypted Vault triggers (replacing banned `window.prompt` / `window.alert`). |
| **Partial** | Browser lacks File System Access API (`pickLocalDirectory` returns `null`) | Seamlessly falls back to `triggerBrowserVaultDownload` without failing backup export. |
| **Error** | Attestation digest mismatch (`!result.isValid`), empty passphrase, or vault export error | `AttestationAuditCard` displays `"Verification Failed: <reason>"`; vault backup panel displays inline Rose error banner with zero `window.alert`. |
| **Ideal** | Valid `ZeroLeakAttestation` present (`telemetryBlockedCount === 0`, `isEncrypted === true`) | Displays 3 cryptographic status tiles (`100% Client-Side`, `0 Bytes Egress`, `AES-GCM-256`), `AttestationAuditCard` (`Verify Proof`, `Download JSON`, `Copy JSON`), copyable SHA-256 session proof, and inline encrypted vault backup controls. |

### 4.15 Root `ErrorBoundary` (Canonical Root Safety Boundary)

| Cooper State | Trigger Condition | Observable UI & Recovery Contract |
| :--- | :--- | :--- |
| **Blank** | Normal mounted tree (`hasError === false`) | Transparently renders `<App />` children with zero DOM wrapper overhead. |
| **Loading** | Recovery reset in progress | Triggers store `reset()` and worker pool termination cleanly before remounting `<App />`. |
| **Partial** | Non-fatal child panel failure (isolated feature boundary) | Preserves `BrandHeader` and `AppShell` chrome while isolating faulty subtree when nested boundaries are used. |
| **Error** | Uncaught React render/lifecycle exception in `<App />` | Catches error via `getDerivedStateFromError` / `componentDidCatch`, renders dark `--sieve-bg-canvas` recovery panel (`role="alert"`) with Rose border, sanitized diagnostic summary (no raw stack leakage in production), `Reset Workspace & Clear Memory` button, and `Reload Application` fallback. |
| **Ideal** | User invokes `Reset Workspace & Clear Memory` | Purges Zustand store, resets/terminates workers, clears IndexedDB tables, resets `hasError = false`, and returns user to clean `FileDropzone` Blank state. |

---

## 5. Virtual Grid Row Budgets & Performance Contracts

- **Row Height & Overscan:** `KeywordVirtualGrid` uses fixed `ROW_HEIGHT = 48` scale units (`h-12` = `3rem`) with `overscan: 10` and `initialRect` (`1000 x 600` units) via `@tanstack/react-virtual`.
- **Containment Budget:** Virtual viewport enforces `contain: content` + GPU layer promotion (`will-change: transform; transform: translateZ(0)`); every rendered row enforces `contain: strict` (`[data-testid="virtual-grid-row"]`) to guarantee 60/120 FPS scrolling across 100k+ candidate rows.
- **Sticky Staging Bar:** Selecting `>= 1` row checkbox mounts `data-testid="staging-actions-bar"` at the bottom of the grid container with `Clear`, `Toggle Match Type`, `Dismiss Selected`, and `Export Selected`.
- **Preview & Table Row Caps:** `ExportDefModal` caps visible preview at `500` lines / `15,000` characters; PDF `TopExclusionsTable` caps `AuditOnePager` at `6` rows (`5` or `8` rows in `ForensicDeck` Chapter 3); Hijacked Query table caps at `5` rows.

---

## 6. Keyboard Ergonomics & Accessibility Matrix

| Component / Surface | Key / Shortcut | Required Behavior & ARIA Contract |
| :--- | :--- | :--- |
| `FileDropzone` | `Enter` / `Space` | Triggers hidden `<input type="file" multiple accept=".csv,text/csv">` picker (`role="button"`, `tabIndex={0}`). |
| `CurrencySelector` | `Tab`, `Enter` / `Space` | Segmented buttons expose `aria-label="Select <symbol> currency"` and `aria-pressed={isSelected}`; `.sr-only` quick cycle button supports screen-reader cycling. |
| `ThresholdControls` | `ArrowLeft` / `ArrowRight` / `ArrowUp` / `ArrowDown` / `Home` / `End` | Native `<input type="range">` controls with `<label htmlFor>` + `aria-label` and tier-colored `focus-visible` ring. |
| `KeywordVirtualGrid` | `Tab`, `Enter` / `Space` | Scroll viewport (`role="region"`, `tabIndex={0}`) and rows (`role="row"`, `tabIndex={0}`) allow keyboard row selection; checkboxes, copy buttons, scope `<select>`, and match-type buttons are independently tabbable. |
| `CollisionBadge` | `Tab` (`onFocus` / `onBlur`) | Focusing `Exact Match Locked` button (`aria-label="Collision Guard: Exact Match Locked"`) opens `role="tooltip"` list of impacted converting queries; blurring dismisses it. |
| `AnalyticalDrawer` | `Escape` | Closes drawer when `isOpen === true` (`role="dialog"`, `aria-modal="true"`, `aria-label="Analytical Diagnostic Drawer"`). |
| `PowerQueryDrawer` | `Escape`, `Cmd/Ctrl + Enter` | `Escape` closes drawer; `Cmd/Ctrl + Enter` executes SQL query (`e.preventDefault()`, calls `handleExecute(false)`); schema tabs switch virtual table inspector. |
| `ExportDefModal` | `Escape` | Closes portal modal (`role="dialog"`, `aria-modal="true"`, `aria-labelledby="export-modal-title"`). |
| `ReportConfigModal` | `Escape` | Closes portal modal (`role="dialog"`, `aria-modal="true"`, `aria-labelledby="report-modal-title"`) **only when `!isGenerating`**. |
| `PrivacyBadgeModal` | `Escape` | Closes modal (`role="dialog"`, `aria-modal="true"`, `aria-labelledby="privacy-modal-title"`). |

All modal and drawer backdrops MUST also dismiss on backdrop click (except `ReportConfigModal` while `isGenerating === true` and `ProcessingOverlay` during active ingestion) and maintain `.focus-ring` visibility on all interactive descendants.
