# SIEVE Release & Deployment Runbook

## 1. Zero-Server Air-Gap Boundary & Telemetry Status

SIEVE executes 100% client-side in-browser (`0 B` outbound network egress) per [ARCH_RULES.md](file:///media/shadowz/Data/AI%20Forge/AI%20Workshop/sieve/docs/ARCH_RULES.md) and the strict Content Security Policy in [index.html](file:///media/shadowz/Data/AI%20Forge/AI%20Workshop/sieve/index.html).

> [!IMPORTANT]
> **External Cloud / CDN Canary Telemetry Status: `BLOCKED` (By Design)**
> Live RUM beacons, cloud error-tracking endpoints, and client-side canary telemetry streams are **strictly forbidden and `BLOCKED`** under SIEVE's Zero-Server Air-Gap invariant (`connect-src 'self' blob: data:;` and `default-src 'self'`).
> Do not attach external analytics SDKs, remote feature-flag polling endpoints, or third-party CDNs to `dist/`. Progressive rollout verification is performed via offline pre-release gates and static origin HTTP header checks only.

---

## 2. Offline Build & Pre-Release Verification Gates

Every release candidate MUST pass all static checks, Rust/WASM/TS test suites, release verification gates, and production bundling **offline** before artifact promotion.

### 2.1 Static Analysis & Rust Offline Check
```bash
pnpm tsc --noEmit && pnpm run lint && cargo check --offline -p sieve_core
```
- `pnpm tsc --noEmit`: Enforces strict TypeScript soundness across `src/` and `tests/`.
- `pnpm run lint`: Enforces ESLint Clean Architecture boundary rules and file LOC ceilings (`<= 250` LOC modules, `<= 150` LOC UI components) defined in [eslint.config.js](file:///media/shadowz/Data/AI%20Forge/AI%20Workshop/sieve/eslint.config.js).
- `cargo check --offline -p sieve_core`: Validates the Rust core crate offline without network access.

### 2.2 Canonical WASM Build & Core Test Suites
```bash
pnpm run build:wasm
cargo test --offline -p sieve_core
pnpm test
```
- `pnpm run build:wasm` compiles `crates/sieve_core` with `wasm-pack build --target web crates/sieve_core -- --offline` and copies the single canonical WASM artifact to `Public/sieve_core_bg.wasm`.
- `pnpm test` executes `build:wasm`, `cargo test --offline -p sieve_core`, and `scripts/test-runner.mjs` (`tests/wasm/*.test.ts`, `tests/unit/*.test.ts`, `tests/components/*.test.tsx`, `tests/e2e/*.test.ts`).

### 2.3 Release Verification Gates (Integration, Tap-Compare, 600 MB Load)
```bash
npx tsx --import ./tests/setup.ts --test tests/integration/sieve_pipeline.int.test.ts tests/shadow/wasm_ts_parity.tap-compare.test.ts
npx tsx --import ./tests/setup.ts tests/perf/ingest_600mb.load.ts
```

| Gate | File | Verified Invariants |
|---|---|---|
| **E2E Ground-Truth Integration** | [sieve_pipeline.int.test.ts](file:///media/shadowz/Data/AI%20Forge/AI%20Workshop/sieve/tests/integration/sieve_pipeline.int.test.ts) | `100,000` rows / `47,967` unique queries (`200,000` / `92,942` when `200k` fixture present); exact `$5,335,509.90` spend waterfall conservation; `$42.19` CPA / `3.23x` ROAS / `126,461.70` convs; Cobb-Douglas `(waste / 50)^0.75` & `$35.49` projected CPA; `44,767` long-tail queries / `$72,225.62` bleed; `0` converting-query blocks across all `2,654` converting queries in 4-column Google Ads Editor `.tsv` with `[brackets]` on `Exact` rules; valid `%PDF-` blobs with zero network egress. |
| **WASM-vs-TS Tap-Compare** | [wasm_ts_parity.tap-compare.test.ts](file:///media/shadowz/Data/AI%20Forge/AI%20Workshop/sieve/tests/shadow/wasm_ts_parity.tap-compare.test.ts) | Micro-unit equality (`bigint` `CurrencyMicros`) between Rust WASM `SieveEngine` and TS fallback engines across spend, revenue, conversions, Cobb-Douglas yield, stopword-masked long-tail root aggregation, and Broad/Phrase/Exact collision shield decisions. |
| **600 MB Throughput & Memory Load** | [ingest_600mb.load.ts](file:///media/shadowz/Data/AI%20Forge/AI%20Workshop/sieve/tests/perf/ingest_600mb.load.ts) | Streams 16 MB newline-aligned chunks up to `VITE_MAX_INGEST_MB` (`600 MB`); verifies bounded WASM linear memory (`< 512 MB`) and JS heap growth (`< 128 MB`), plus deterministic memory reuse across consecutive runs via `engine_free`. |

### 2.4 Production Bundle Build
```bash
pnpm run build
```
Generates hashed static assets in `dist/` (`assets/[name]-[hash].js`, `sieve_core_bg.wasm`, and DuckDB-Wasm assets) with `debugger` stripped.

---

## 3. Environment Configuration & Static Hosting Security Headers

### 3.1 Validated Environment Schema ([src/config/env.ts](file:///media/shadowz/Data/AI%20Forge/AI%20Workshop/sieve/src/config/env.ts))
| Variable | Default | Purpose & Kill-Switch Behavior |
|---|---|---|
| `VITE_APP_TITLE` | `Sieve` | Application display title |
| `VITE_LOG_LEVEL` | `info` | Runtime logger verbosity (`debug \| info \| warn \| error \| none`) |
| `VITE_MAX_INGEST_MB` | `600` | Hard ingestion byte ceiling enforced prior to worker dispatch (`FAILURE` state on exceed) |
| `VITE_DUCKDB_TIMEOUT_MS` | `5000` | Analytical SQL execution timeout guard |
| `VITE_S3_REGION` / `VITE_S3_BUCKET` / `VITE_S3_CUSTOM_ENDPOINT` | `us-east-1` / `""` / `undefined` | Optional air-gapped private endpoint config; zero embedded credentials |

### 3.2 Mandatory HTTP Response Headers (COOP / COEP / CSP)
SharedArrayBuffer, multi-threaded Web Workers, and DuckDB-Wasm require cross-origin isolation. Any static host (Nginx, Caddy, Cloudflare Pages, S3 + CloudFront, or `vite preview`) MUST serve identical isolation headers to [vite.config.ts](file:///media/shadowz/Data/AI%20Forge/AI%20Workshop/sieve/vite.config.ts) and [index.html](file:///media/shadowz/Data/AI%20Forge/AI%20Workshop/sieve/index.html):

```http
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
Content-Security-Policy: default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; worker-src 'self' blob:; connect-src 'self' blob: data:;
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
```

- Serve `index.html` with `Cache-Control: no-cache, no-store, must-revalidate` so rollbacks take effect immediately on reload.
- Serve `dist/assets/*` with `Cache-Control: public, max-age=31536000, immutable` (content-hashed filenames).
- Ensure `.wasm` files are served with `Content-Type: application/wasm`.

### 3.3 Post-Deploy Header Smoke Verification
Run locally against `pnpm run preview` (port `3000`) or against the deployed static origin:
```bash
curl -sI http://localhost:3000/ | grep -iE "cross-origin-(opener|embedder)-policy|content-security-policy"
curl -sI http://localhost:3000/sieve_core_bg.wasm | grep -iE "content-type|cross-origin"
```
Expected: `cross-origin-opener-policy: same-origin`, `cross-origin-embedder-policy: require-corp`, and `content-type: application/wasm`.

---

## 4. Progressive Rollout, Deterministic Kill-Switches & Rollback

### 4.1 Static Origin Traffic Shaping (Air-Gapped)
Because client telemetry is `BLOCKED`, any progressive rollout (`1% -> 10% -> 50% -> 100%`) is performed strictly at the **static HTTP reverse proxy / load balancer** by routing a weighted slice of requests to immutable release directories (`releases/<commit-sha>/dist/`).
- **Advance Gate:** Only advance stage after verifying HTTP `200` on `index.html` and `sieve_core_bg.wasm`, zero `5xx` static asset responses at the edge proxy, and matching `sha256sum` on `Public/sieve_core_bg.wasm` and `dist/index.html`.
- **External Canary Telemetry:** `BLOCKED` (requires external RUM/metrics collector which violates SIEVE air-gap policy; do not enable).

### 4.2 Deterministic Runtime Kill-Switches & Memory Safety
- **Ingestion Ceiling Kill-Switch (`VITE_MAX_INGEST_MB`):** Lowering `VITE_MAX_INGEST_MB` (e.g., `600` -> `200`) and rebuilding immediately caps maximum file ingest size before file slicing or worker allocation.
- **WASM Session Reclamation (`engine_free` / `guard_free`):** `SieveStreamingSession.destroy()` and `SieveWorkerCore.cleanup()` deterministically free linear-memory handles on completion, reset, or `FAILURE` transition.
- **Analytical SQL Guard (`VITE_DUCKDB_TIMEOUT_MS`):** Prevents runaway DuckDB-Wasm queries from blocking worker slots.

### 4.3 Deterministic Artifact Rollback Procedure
If any header regression, asset hash mismatch, or client-reported parsing/export defect is detected:
1. **Halt Stage Promotion:** Pin edge routing weight for the candidate release to `0%` (or repoint the `current` static root symlink to the previous verified `releases/<prev-sha>/dist` directory).
2. **Verify Artifact Integrity:**
   ```bash
   sha256sum releases/<prev-sha>/dist/sieve_core_bg.wasm releases/<prev-sha>/dist/index.html
   ```
3. **Re-Verify Isolation Headers:** Confirm `COOP: same-origin`, `COEP: require-corp`, and `Cache-Control: no-store` on `index.html` via `curl -sI`.
4. **Confirm Air-Gap Parity:** Re-run the local verification exit gate on `<prev-sha>` before authoring a forward fix.
