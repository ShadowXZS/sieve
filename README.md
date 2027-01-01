<div align="center">

<img src="Public/sieve.svg" alt="SIEVE Logo" width="120" />

<h1>SIEVE</h1>

<p><strong>Drop in your Google Ads or Amazon PPC Search Term Report...</strong></p>

[![AI Orchestrated](https://img.shields.io/badge/AI%20Orchestrated-prompt--driven-purple)](https://github.com/ShadowXZS/sieve)
...

[Live App](https://sievexql.vercel.app/) · [Sample 100k CSV](https://www.google.com/search?q=tests/google_ads_search_terms_100k.csv) · [Synthetic CSV Generator](https://www.google.com/search?q=tests/generate_google_ads_csv.py) · [Source](https://github.com/ShadowXZS/sieve)

> [!TIP]
> **Try it in 10 seconds with zero account risk:** Download [`tests/google_ads_search_terms_100k.csv`](https://www.google.com/search?q=tests/google_ads_search_terms_100k.csv) (a 100,000-row synthetic Google Ads export) and drag it straight into [sievexql.vercel.app](https://sievexql.vercel.app/).

> [!NOTE]
> **How This Was Built & How to Use It:**
> SIEVE was built using AI-assisted engineering workflows, and its core analytics engine has been audited against an independent Python `Decimal` micro-unit oracle across 100,000- and 200,000-row datasets (`0` micros variance). At runtime, zero AI models touch your data—everything executes deterministically in browser WebAssembly memory with outbound network calls actively blocked (`0 B` egress).
> *Operational caveat:* Treat these outputs as an analytical starting point, and review exported negative keyword lists and bid ceilings in Google Ads Editor before pushing changes to live campaigns.

---

## 💡 Why I Archived This Repo (And What Brought It Back)

Early on, I archived this project. After five days of trying to build a client-side engine to audit multi-megabyte Google Ads search term reports, my initial builds were dropping rows, producing erratic spend rollups, and recommending negative keywords that would have blocked converting traffic. My first instinct was to blame the tooling—I assumed AI simply couldn't build a reliable analytical engine.

I was wrong. Looking back, I had spent almost all my energy polishing the dark-mode UI, Web Worker pool, and vector PDF layouts while putting almost none of that rigor into proving the numbers were right. In performance marketing, a sleek dashboard that miscalculates spend or blocks converting queries doesn't just look bad—it burns real money.

### What SIEVE Delivers Now

* **🛡️ Zero-Egress Privacy (`0 B` Outbound):** Runs locally in WebAssembly and Web Worker memory with `fetch`, `XMLHttpRequest`, `sendBeacon`, and `WebSocket` actively intercepted and blocked at boot.
* **🎯 Zero-Cannibalization Negative Lists:** Enrolls every converting query (`Conversions > 0`) into a protected Safe List and enforces Exact, Phrase, and Broad set-theoretic collision checks before export.
* **🧮 Exact Integer Micro-Unit Math:** Bans IEEE-754 floats for currency (`CurrencyMicros` as `bigint` / `i64`, where `$1.00 = 1,000,000 micros`) so spend, CPC, CPA, and revenue match down to the exact cent.
* **⚡ Sub-Second 100k–200k Row Analysis:** Splits CSV parsing and DuckDB-WASM columnar SQL across a zero-copy Web Worker pool (`Transferable` `ArrayBuffer`s) and a virtualized grid capped at `≤ 120` DOM nodes.
* **📄 Audit-Ready Exports:** Generates 1-page executive PDFs, 4-page forensic decks (`@react-pdf/renderer`), and 4-column Google Ads Editor TSV files directly in browser memory.

1. **Treating Prompts Like Compiler Invariants:** Relying on natural-language guardrails instead of hard type boundaries allowed malformed rows to be swallowed and records to be dropped.
2. **Echo-Chamber TDD:** Asking the same model to write both implementation and unit tests produced green `100% Tests Passing` badges that rubber-stamped broken math.
3. **Multi-Agent Error Mutation:** Asking one LLM to audit another without an external source of truth just shuffled bugs around:

```text
[Fix Keyword Parsing] ────> Introduces silent currency serialization bugs
                                      │
                                      ▼
[Fix Currency Parsing] ───> Causes unhandled Web Worker buffer drops
                                      │
                                      ▼
[Fix Web Worker Pipeline] ─> Reintroduces the original keyword matching bug

```

#### Separating Code Generation from Ground-Truth Verification

```mermaid
flowchart LR
    Gen["1. Synthetic CSV Architect\n(generate_google_ads_csv.py)"] -->|"100k Regression & 200k Holdout"| App["2. SIEVE Browser Engine\n(Rust WASM + DuckDB + Workers)"]
    Gen -->|Raw Ground-Truth CSV| Oracle["3. Independent Python Oracle\n(decimal.Decimal Micro-Units)"]
    App -->|"UI KPIs, PDFs & Editor TSV"| Oracle
    Oracle -->|"Forensic Defect Log & 0-Micro Audit"| Fixes["4. Surgical Module Patches"]
    Fixes --> App

```

* **1:1 Synthetic Data Generator (`generate_google_ads_csv.py`):** Zero-dependency Python script using `decimal.Decimal` (`ROUND_HALF_EVEN`) to generate realistic exports with UTF-8 BOMs, report preambles, comma-formatted numbers (`"1,528"`), fractional conversions (`0.25`, `0.33`, `0.67`), repeating CPCs (`$0.33`, `$0.67`, `$1.17`), and Google Ads summary footers.
* **Independent Micro-Unit Oracle:** Recomputed every financial and set-theoretic invariant on the 100k benchmark (`$5,335,509.90` spend, `126,461.70` conversions, `$17,238,801.23` conversion value) in exact integer micro-units.
* **7 Forensic Fixes Caught & Verified on Unseen 200k Holdout (`seed=99`):** Eliminated Broad/Phrase cannibalization across `17,673` active converting matches, unified the Cobb-Douglas elasticity formula (`Math.pow(recoveredWaste / targetCpa, 0.75)`), replaced static reallocation placeholders with live aggregates (`$42.19` CPA, `3.23x` ROAS), recovered 6 dropped rows (`$392.18`), aggregated duplicate queries before ranking, masked syntactic stopwords, and cleaned PDF LaTeX escaping.

> **The takeaway:** AI speeds up implementation, but separating probabilistic code synthesis from deterministic mathematical auditing is what made this tool trustworthy.

---

## 🏗️ Architecture ("How It Works")

SIEVE enforces strict inward dependencies—the domain core (`src/domain/*` and `crates/sieve_core`) has zero imports from React, the DOM, or DuckDB. All monetary values flow as integer micro-units inside zero-copy Web Workers and never leave the browser.

```mermaid
flowchart TD
    RawCSV["Raw PPC Export (CSV/TSV)"] --> Ingestion["Streaming Worker Parser"]
    Ingestion --> Normalization["Micro-Currency Normalization (CurrencyMicros)"]
    Normalization --> Engine1["N-Gram Tokenizer Engine"]
    Normalization --> Engine2["Conversion Shield Engine"]
    Normalization --> Engine3["Econometric Reallocation Engine"]
    Normalization --> Engine4["Match Dilution Engine"]
    Normalization --> Engine5["DuckDB-WASM SQL Engine"]

    Engine1 --> SubClick["Sub-Click Waste Rollup & Wilson Scoring"]
    Engine2 --> Collision["Inverted Index Trie & Exact Bracket-Locks"]
    Engine3 --> Elasticity["Convex Reallocation & Bid Ceilings"]
    Engine4 --> Dilution["Hijacked Clicks & Inflation Ratios"]
    Engine5 --> PowerQuery["Vectorized Columnar SQL (Power Query)"]

    SubClick --> Output["Clean Exclusions, Dashboards & Vector PDF Reports"]
    Collision --> Output
    Elasticity --> Output
    Dilution --> Output
    PowerQuery --> Output

```

### Privacy & Zero-Egress Boundary (`0 B` Outbound)

```text
┌────────────────────────────────────────────────────────┐
│                   YOUR WEB BROWSER                     │
│                                                        │
│  ┌───────────────┐     Zero-Copy      ┌─────────────┐  │
│  │ CSV Ingestion │ ─────────────────► │ WebAssembly │  │
│  └───────────────┘   ArrayBuffers     │ Linear Mem  │  │
│                                       └──────┬──────┘  │
│  ┌───────────────┐     Arrow IPC             │         │
│  │ DuckDB-WASM   │ ◄─────────────────────────┘         │
│  └───────┬───────┘                                     │
│          ▼                                             │
│  ┌───────────────┐     In-Memory      ┌─────────────┐  │
│  │  Vector PDF   │ ◄───────────────── │ Scrubber &  │  │
│  │  Synthesis    │                    │ Attestation │  │
│  └───────────────┘                    └─────────────┘  │
└────────────────────────────────────────────────────────┘
                           │
                    ❌ NO NETWORK ❌
                           │
                           ▼
                  [The Public Internet]
                  (0 Bytes Transferred)

```

* **Active Network Interception (`src/crypto/network_interceptor.ts`):** Monkeypatches `window.fetch`, `XMLHttpRequest`, `navigator.sendBeacon`, and `window.WebSocket` at boot to block and count any outbound traffic.
* **Cryptographic Attestation (`src/crypto/attestation.ts`):** Computes a local SHA-256 certificate verifying that `0` bytes left the client during the session.
* **Client-Side PII Scrubber:** Regex and Luhn-checksum rules strip credit cards, SSNs, emails, phone numbers, IP addresses, and auth tokens before export or PDF generation.
* **Local-Only Persistence:** Audit history and exclusion ledgers remain in IndexedDB via Dexie.js—zero analytics, zero tracking pixels, zero external font/CDN requests.

### Core Tech Stack

| Layer | Tech | Purpose |
| --- | --- | --- |
| **Compute Core** | Rust WASM (`sieve_core`) | Deterministic micro-unit aggregation, n-gram & safe-list math |
| **Language** | TypeScript 5 (Strict) | Branded nominal types, zero `any` |
| **UI & Styling** | React 18/19 + Tailwind CSS 4 | Reactive shell and dark-mode token system |
| **In-Browser SQL** | DuckDB-WASM + Apache Arrow v21 | Vectorized columnar SQL and zero-copy IPC |
| **Concurrency & Storage** | Web Workers + Dexie.js | Multi-threaded parsing (`2–16` threads) and local IndexedDB |
| **Exports & Security** | `@react-pdf/renderer` + Web Crypto | Vector PDF decks and SHA-256 zero-egress attestation |

1. **N-Gram Tokenization & Wilson Scoring (`NgramTokenizerEngine`):** Splits queries into unigrams/bigrams, masks syntactic stopwords (`the`, `and`, `in`, `for`, `with`, `to`, `at`, `from`), tags intent (`COMMERCIAL`, `INFORMATIONAL`, `EMPLOYMENT`, `BRAND`), and computes the 95% Wilson score binomial interval ($z = 1.96$):

$$\hat{p} \pm \frac{z}{1 + \frac{z^2}{n}} \sqrt{\frac{\hat{p}(1-\hat{p})}{n} + \frac{z^2}{4n^2}}$$


2. **Sub-Click Long-Tail Rollup:** Rolls up sub-click queries ($\le 2$ clicks, $0$ conversions) by non-stopword root stems to expose modifiers (`free`, `reddit`, `manual`, `download`) draining budget below standard spreadsheet filters.
3. **Safe-List Collision Shield (`ConversionShieldEngine`):** Uses a prefix trie and inverted token index to simulate `Negative Exact`, `Negative Phrase`, and `Negative Broad` matching in $O(M)$ time, falling back to `[exact bracket-locks]` on any collision.
4. **Econometric Capital Reallocation (`EconometricEngine`):** Models break-even bid ceilings ($\text{CVR} \times \text{Target CPA}$) and damped Cobb-Douglas conversion lift ($\gamma \in [0.70, 0.85]$, default `0.75`):

$$\Delta \text{Conversions} = \left(\frac{\text{Recovered Waste}}{\text{Target CPA}}\right)^\gamma$$


5. **Match Dilution (`MatchDilutionEngine`):** Quantifies CPC inflation when Broad/Phrase queries hijack Exact-match keywords ($\text{Hijacked Clicks} \times (\text{CPC}_{\text{Broad}} - \text{CPC}_{\text{Exact}})$), tiered as Negligible (`< 1.10×`), Moderate (`1.10×–1.30×`), Severe (`1.30×–1.75×`), or Critical (`> 1.75×`).

**Supported Platforms** (auto-detects `,` or `\t` within the first 8 KB, encodings, and `$`/`€`/`£`/`¥`/`₹`):

* **Google Ads** (Search Query Performance Report — strips UTF-8 BOMs, preambles, and `Total:` footers)
* **Amazon Advertising** (Sponsored Products Search Term Report / Bulk — handles metadata preambles and `--` zero-sales ACOS)
* **Microsoft Advertising / Bing Ads** (maps `Bid match type`, `Delivered match type`, `Spend`/`Amount spent`, and `Revenue`)

---

## 🚀 Getting Started (Build & Run)

### Prerequisites

* **Node.js** `v20.x+` and **pnpm** `v9+` (or `npm`)
* **Python 3.10+** *(optional)* — only needed to generate fresh synthetic CSV benchmarks
* **Rust & `wasm-pack`** *(optional)* — pre-built WASM binaries are already committed in `Public/`, so you only need Rust if modifying `crates/sieve_core`

### 1. Clone, Install & Run Locally

```bash
git clone https://github.com/ShadowXZS/sieve.git
cd sieve
pnpm install
pnpm run dev

```

Open `http://localhost:5173` in your browser.

### 2. Generate Ground-Truth CSV Benchmarks (Optional)

```bash
# 100,000-row regression fixture (seed=42)
python3 generate_google_ads_csv.py --rows 100000 --seed 42 --output google_ads_search_terms_100k.csv

# 200,000-row unseen holdout dataset (seed=99)
python3 generate_google_ads_csv.py --rows 200000 --seed 99 --output google_ads_search_terms_200k.csv

```

> [!WARNING]
> Always double-check generated negative keyword lists (`sieve-google-ads-editor.tsv`) and bid ceilings in **Google Ads Editor** before pushing changes to live campaigns.

---

## 🛠️ Helpful Commands & Usage

| Command | Purpose |
| --- | --- |
| `pnpm run dev` | Start the local Vite development server (`http://localhost:5173`) |
| `npx tsc --noEmit` | Run strict TypeScript verification (zero `any` allowed) |
| `pnpm run lint` | Check architectural boundary and lint rules |
| `pnpm run test:unit` | Run unit tests (domain engines, Arrow bridge, PII scrubber, attestation) |
| `pnpm run test:components` | Run component tests (dropzone, virtual grid, dashboard integration) |
| `pnpm test` | Execute the full test suite |
| `pnpm run build` | Compile WASM and build the production bundle |
| `pnpm run preview` | Preview the production build locally |

When a file is loaded, SIEVE exposes three queryable tables in DuckDB-WASM (typically executing across 100k–200k rows in `< 25ms`):

```sql
CREATE TABLE search_terms (
  query VARCHAR,             -- Raw customer search query
  campaign VARCHAR,          -- Campaign name
  adgroup VARCHAR,           -- Ad group name
  match_type VARCHAR,        -- Delivered match type (EXACT, PHRASE, BROAD)
  impressions UBIGINT,       -- Total impression volume
  clicks UBIGINT,            -- Total click count
  spend_micros UBIGINT,      -- Total cost in integer micros ($1.00 = 1,000,000)
  conversions DOUBLE,        -- Attributed conversion count
  revenue_micros UBIGINT,    -- Conversion revenue in integer micros
  cpc_micros UBIGINT,        -- Average cost per click in integer micros
  is_safe BOOLEAN            -- Whether term is protected by Conversion Shield
);

CREATE TABLE token_matrix (
  token_text VARCHAR,            -- Extracted n-gram token string
  occurrences UBIGINT,           -- Number of unique search terms containing token
  total_clicks UBIGINT,          -- Cumulative click volume
  total_spend_micros UBIGINT,    -- Cumulative spend in integer micros
  conversions DOUBLE,            -- Cumulative conversions
  wilson_upper_bound DOUBLE      -- 95% Wilson score binomial upper bound
);

CREATE TABLE safe_list (
  term VARCHAR,              -- Converting query text
  conversions DOUBLE,        -- Total conversion volume
  revenue_micros UBIGINT,    -- Total secured revenue in integer micros
  created_at UBIGINT         -- Ingestion timestamp in epoch milliseconds
);

```

```sql
-- Top Spenders
SELECT query, campaign, clicks, spend_micros, conversions, cpc_micros
FROM search_terms ORDER BY spend_micros DESC LIMIT 50;

-- Zero-Conversion Waste
SELECT query, clicks, spend_micros, cpc_micros
FROM search_terms WHERE conversions = 0 AND clicks >= 5 ORDER BY spend_micros DESC;

-- Campaign Rollup
SELECT campaign, count(distinct query) AS queries, sum(spend_micros) AS spend, sum(conversions) AS convs
FROM search_terms GROUP BY campaign ORDER BY spend DESC;

```

---

## 🤝 Community & Contributing

Contributions, bug reports, and forensic edge cases are welcome—open an issue or pull request on [GitHub](https://github.com/ShadowXZS/sieve). If you submit a PR, please keep these invariants intact (full details in `docs/ARCH_RULES.md`):

1. **Inward Dependencies Only:** Domain and worker modules must not import React or UI components.
2. **Branded Types:** Use `CurrencyMicros`, `QueryString`, and `TokenString` instead of raw `number` or `string` primitives.
3. **Integer Micro-Units Only:** Avoid floating-point arithmetic in spend, CPC, CPA, or revenue paths.
4. **Zero-Cannibalization:** Any exported negative rule must pass `0`-collision checks against the active Safe List (`Conversions > 0`) across Exact, Phrase, and Broad semantics.
5. **250-Line File Ceiling:** Keep individual source files under 250 LOC.

### Roadmap
- [x] Core analytics engine, zero-egress privacy boundary, and DuckDB-WASM SQL terminal
- [x] 100k regression & 200k holdout Oracle audit (`0` micros variance)
- [x] Google Ads, Amazon Advertising, and Microsoft Advertising auto-detection
- [x] Client-side vector PDF exports & Google Ads Editor TSV generation
- [ ] **Maintenance & Community-Driven:** The roadmap is complete. New features will only be added based on user [feature requests](https://github.com/ShadowXZS/sieve/issues).

### License & Disclaimer

Licensed under **[AGPL-3.0](https://www.gnu.org/licenses/agpl-3.0)**.

Provided **"as is"** without warranty of any kind. The authors and copyright holders are not liable for ad spend losses, account suspensions, or damages resulting from using this tool. Review generated negative keyword lists in Google Ads Editor before applying changes to live campaigns.
