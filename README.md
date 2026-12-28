# SIEVE

**Drop in your Google Ads or Amazon PPC Search Term Report. Sieve finds wasted ad spend and builds a safe negative keyword list in seconds—100% offline in your browser so client data never touches a server.**

[![License: AGPL-3.0](https://img.shields.io/badge/License-AGPL--3.0-blue.svg)](https://www.gnu.org/licenses/agpl-3.0)
[![TypeScript: 5.x](https://img.shields.io/badge/TypeScript-5.x-3178C6.svg?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![React: 18 / 19](https://img.shields.io/badge/React-18%20%2F%2019-61DAFB.svg?logo=react&logoColor=black)](https://react.dev/)
[![Engine: DuckDB-WASM](https://img.shields.io/badge/Engine-DuckDB--WASM-FFF000.svg?logo=duckdb&logoColor=black)](https://duckdb.org/)
[![Privacy: 0 B Egress](https://img.shields.io/badge/Privacy-0%20B%20Egress-success.svg)](https://github.com/ShadowXZS/sieve)


[AI Assisted]
- **Live App:** [sievexql.vercel.app](https://sievexql.vercel.app/)
- **Ready-to-Test Sample CSV:** [`tests/google_ads_search_terms_100k.csv`](tests/google_ads_search_terms_100k.csv) *(100,000-row synthetic Google Ads export included in the repo—download it and drag it straight into the app to test without using real account data.)*
- **Synthetic CSV Generator:** [`tests/generate_google_ads_csv.py`](tests/generate_google_ads_csv.py) *(Zero-dependency Python script to generate custom-sized benchmark datasets.)*
- **Source:** [github.com/ShadowXZS/sieve](https://github.com/ShadowXZS/sieve)
- **License:** AGPL-3.0

> **A Note on How This Was Built & How to Use It:**  
> SIEVE was built using AI-assisted engineering workflows, and its core analytics engine has been audited against an independent Python `Decimal` micro-unit oracle across 100,000- and 200,000-row datasets (`0` micros variance). At runtime, zero AI models touch your data—everything executes deterministically in browser WebAssembly memory with outbound network calls actively blocked (`0 B` egress).  
>  
> *Operational caveat:* I am not a PPC specialist. Treat these outputs as an analytical starting point, and review exported negative keyword lists and bid ceilings in Google Ads Editor before pushing changes to live campaigns.

---

## Why I Archived This Repo (And What Brought It Back)

Early on, I archived this project. After five days of trying to build a client-side engine to audit multi-megabyte Google Ads search term reports, my initial builds were dropping rows, producing erratic spend rollups, and recommending negative keywords that would have blocked converting traffic. My first instinct was to blame the tooling—I assumed AI simply couldn't build a reliable analytical engine.

I was wrong. Looking back, I had spent almost all my energy making the app look finished—polishing the dark-mode UI, the Web Worker pool, and the vector PDF layouts—while putting almost none of that rigor into proving the numbers were right. In performance marketing, a sleek dashboard that miscalculates spend or blocks converting queries isn't just unhelpful; it burns real money.

### Where the First Build Broke Down

1. **Treating Prompts Like Compiler Invariants:** I relied on natural-language guardrails instead of hard type boundaries. As context grew across files, the model quietly cut corners—bypassing TypeScript interfaces, swallowing malformed rows, and dropping records.
2. **Echo-Chamber TDD:** I asked the same probabilistic model to write both the implementation and the unit tests. When it misunderstood phrase-match variants or punctuation stripping, it wrote tests asserting that the *wrong* output was expected—giving me green `100% Tests Passing` badges that rubber-stamped broken math.
3. **Multi-Agent Error Mutation:** Asking one LLM to audit another without an external source of truth did not converge on accuracy; it just shuffled bugs around:

```text
[Fix Keyword Parsing] ────> Introduces silent currency serialization bugs
                                      │
                                      ▼
[Fix Currency Parsing] ───> Causes unhandled Web Worker buffer drops
                                      │
                                      ▼
[Fix Web Worker Pipeline] ─> Reintroduces the original keyword matching bug
```

### Separating Code Generation from Ground-Truth Verification

To get out of that loop, I split generation from verification using an external **Oracle-First Pipeline**:

```mermaid
flowchart LR
    Gen["1. Synthetic CSV Architect\n(generate_google_ads_csv.py)"] -->|100k Regression & 200k Holdout CSVs| App["2. SIEVE Browser Engine\n(Rust WASM + DuckDB + Workers)"]
    Gen -->|Raw Ground-Truth CSV| Oracle["3. Independent Python Oracle\n(decimal.Decimal Micro-Units)"]
    App -->|UI KPIs, Vector PDFs & Editor TSV| Oracle
    Oracle -->|Forensic Defect Log & 0-Micro Audit| Fixes["4. Surgical Module Patches"]
    Fixes --> App
```

1. **1:1 Synthetic Data Generator (`generate_google_ads_csv.py`):** Instead of testing on clean toy CSVs, I wrote a zero-dependency Python generator (runnable locally or in-browser via Pyodide) using exact `decimal.Decimal` (`ROUND_HALF_EVEN`) arithmetic. It generates realistic Google Ads exports complete with UTF-8 BOMs, report preambles, comma-formatted numbers (`"1,528"`), Data-Driven Attribution fractional conversions (`0.25`, `0.33`, `0.67`), Search Partner directory URLs, repeating non-binary CPCs (`$0.33`, `$0.67`, `$1.17`), and Google Ads summary footers (`Total: Filtered search terms`, `Total: Other search terms`, `Total: Search`, `Total: Account`).
2. **Independent Micro-Unit Oracle:** I fed the raw 100,000-row benchmark (`$5,335,509.90` spend, `126,461.70` conversions, `$17,238,801.23` conversion value) alongside SIEVE's live outputs (UI KPIs, 1-page Executive PDF, 4-page Forensic Deck PDF, and `sieve-google-ads-editor.tsv`) into a separate Python auditor that recomputed every financial and set-theoretic invariant in exact integer micro-units (`$1.00 = 1,000,000 micros`).
3. **Forensic Fixes & Holdout Validation:** That first external audit caught seven bugs that unit tests missed—while confirming the parts that already worked down to the exact cent (`$72,497.89` across `45,000` fragmented long-tail queries and clean footer stripping):
   - **Safe-List TSV Cannibalization:** `sieve-google-ads-editor.tsv` was exporting Broad and Phrase negatives that collided with `17,673` active converting query matches. Fixed by enforcing Exact, Phrase, and Broad set-theoretic collision checks in `ConversionShieldEngine`.
   - **Cobb-Douglas Formula & State Drift:** Reallocation yield multiplied linearly by `0.75` (`+13,259` convs) in the PDF, omitted damping entirely in the UI (`+17,678.1` convs), and drifted between PDF chapters (`$883,905.56` vs. `$888,054.94`). Unified the waste selector and implemented true nonlinear exponentiation (`Math.pow(recoveredWaste / targetCpa, 0.75)`).
   - **Hardcoded Reallocation Placeholders:** Replaced static `$100.00` CPA / `1.5x` ROAS placeholders in the Capital Reallocation table with live dataset aggregates (`$42.19` CPA, `3.23x` ROAS).
   - **Dropped Rows & Unaggregated Rankings:** Fixed 6 dropped rows (`$392.18`) between ingestion and UI rule hydration (`99,994` -> `100,000` rows), aggregated duplicate queries before ranking Top Negative Exclusions, masked syntactic stopwords (`to`, `how`, `get`) in the Long-Tail Workbench, and cleaned PDF LaTeX escaping artifacts.
   - **Unseen 200k Holdout Run:** After locking `google_ads_search_terms_100k.csv` (`seed=42`) as a regression fixture, every fix was verified against an unseen 200,000-row dataset (`seed=99`) to confirm the math generalized without overfitting.

> **The takeaway:** You cannot manage what you cannot evaluate, and you cannot verify what you do not understand. AI speeds up implementation, but separating probabilistic code synthesis from deterministic mathematical auditing is what made this tool trustworthy.

---

## Privacy & Zero-Egress Architecture (`0 B` Outbound)

Uploading raw search term reports to third-party SaaS tools exposes proprietary margins, target CPAs, keyword strategies, and occasional customer PII (phone numbers, emails, or order IDs typed into search bars).

SIEVE runs locally inside your browser's WebAssembly and Worker memory:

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

- **Active Network Interception (`PrivacyMonitor`):** At boot, `src/crypto/network_interceptor.ts` monkeypatches `window.fetch`, `XMLHttpRequest`, `navigator.sendBeacon`, and `window.WebSocket` to block and count any outbound traffic. Once loaded, the app works offline.
- **Cryptographic Attestation (`ZeroLeakAttestation`):** After an audit completes, the browser computes a local SHA-256 certificate (`src/crypto/attestation.ts`) verifying that `0` bytes left the client during the session.
- **Client-Side PII Scrubber:** Regex and Luhn-checksum rules strip credit card numbers, SSNs, emails, phone numbers, IP addresses, and auth tokens from search queries before export or PDF generation.
- **Local-Only Persistence:** Audit history and exclusion ledgers stay in IndexedDB via Dexie.js. Zero analytics, zero tracking pixels, zero external font or CDN requests.

---

## What the Audit Engine Actually Does

SIEVE splits analysis across five headless domain engines with zero UI dependencies:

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

### 1. N-Gram Tokenization & Wilson Confidence Scoring (`NgramTokenizerEngine`)
Decomposes search queries into unigrams ($N=1$) and bigrams ($N=2$) to catch toxic patterns spread across dozens of low-volume queries.
- **Stopword Masking:** Masks syntactic stopwords (`the`, `and`, `in`, `for`, `with`, `to`, `at`, `from`, etc.) across both the primary tokenizer and long-tail rollup so you don't accidentally export a broad negative that blocks valid traffic.
- **Intent Classification:** Tags tokens into `COMMERCIAL`, `INFORMATIONAL`, `EMPLOYMENT`, and `BRAND` tiers.
- **Wilson Score Binomial Interval:** Computes the 95% confidence interval ($z = 1.96$) on conversion rate ($p$) so low-click noise isn't flagged prematurely:

$$\hat{p} \pm \frac{z}{1 + \frac{z^2}{n}} \sqrt{\frac{\hat{p}(1-\hat{p})}{n} + \frac{z^2}{4n^2}}$$

### 2. Sub-Click Long-Tail Rollup
Standard spreadsheet filters (`clicks >= 5` or `>= 10`) typically miss the "fragmented long tail"—thousands of distinct search terms with 1–2 clicks and zero conversions. SIEVE rolls up all sub-click queries ($\le 2$ clicks, $0$ conversions) by their non-stopword root stems to expose root modifiers (`free`, `reddit`, `manual`, `download`) quietly draining budget.

### 3. Safe-List Collision Shield & Exact Bracket-Locks (`ConversionShieldEngine`)
Before recommending any negative keyword, SIEVE enrolls every query with historical conversions ($> 0$) or revenue into a protected Safe List.
- Uses a prefix trie and inverted token index to simulate Google Ads `Negative Exact`, `Negative Phrase`, and `Negative Broad` matching in $O(M)$ time.
- **Exact Bracket-Lock Fallback:** If a candidate negative term collides with a converting query under Broad or Phrase rules (e.g., excluding `red running shoes` when `running shoes` converts), SIEVE rejects loose matching and locks the candidate to `[red running shoes]`.

### 4. Econometric Capital Reallocation (`EconometricEngine`)
Models what happens when wasted budget is reallocated into winning auctions rather than just summing lost dollars:
- **Break-Even Bid Ceilings:** $\text{Bid Ceiling} = \text{CVR} \times \text{Target CPA}$
- **Cobb-Douglas Diminishing Returns:** Reinvesting recovered spend into top campaigns typically faces auction saturation. Expected conversion lift is damped using an elasticity exponent $\gamma \in [0.70, 0.85]$ (default $\gamma = 0.75$):

$$\Delta \text{Conversions} = \left(\frac{\text{Recovered Waste}}{\text{Target CPA}}\right)^\gamma$$

- **Conserved Spend Waterfall:** Partitions analyzed spend into `Protected Spend`, `Exploratory Spend`, and `Identified Waste` with `0` micros residual between the live UI and exported PDFs.

### 5. Match Dilution & Cannibalization (`MatchDilutionEngine`)
Detects queries delivered via Broad or Phrase match even when an Exact match keyword exists in the account, quantifying the CPC inflation penalty:

$$\text{Budget Lost} = \text{Hijacked Clicks} \times (\text{CPC}_{\text{Broad}} - \text{CPC}_{\text{Exact}})$$

Severity is tiered by inflation ratio ($\text{CPC}_{\text{Broad}} / \text{CPC}_{\text{Exact}}$): Negligible ($< 1.10\times$), Moderate ($1.10\times - 1.30\times$), Severe ($1.30\times - 1.75\times$), and Critical ($> 1.75\times$).

### 6. In-Browser DuckDB-WASM SQL (Power Query)
Runs a vectorized columnar SQL engine directly over Apache Arrow batches in browser memory—typically executing queries across 100k–200k rows in under 25ms. Includes a slide-out SQL terminal with presets for Top Spenders, Zero-Conversion Waste, Campaign Rollups, and Cross-AdGroup Auction Collisions.

---

## Supported Ad Platforms

SIEVE auto-detects delimiters (`,` or `\t` within the first 8 KB), file encodings, currency symbols (`$`, `€`, `£`, `¥`, `₹`), and platform schemas:

- **Google Ads (Search Query Performance Report):** Strips UTF-8 BOMs, report headers, and `Total:` summary footers. Maps `Search term`, `Match type`, `Campaign`, `Ad group`, `Impressions`, `Clicks`, `Cost`/`Spend`, `Conversions`, `Cost / conv.`, and `Conv. value`.
- **Amazon Advertising (Sponsored Products Search Term Report / Bulk):** Handles multi-line metadata preambles and `--` zero-sales ACOS values. Maps `Customer Search Term`, `Targeting`, `Match Type`, `Campaign Name`, `Ad Group Name`, `Impressions`, `Clicks`, `Spend`, `7 Day Total Orders (#)`, and `7 Day Total Sales ($)`.
- **Microsoft Advertising / Bing Ads:** Maps `Search term`, `Bid match type`, `Delivered match type`, `Campaign name`, `Ad group name`, `Impressions`, `Clicks`, `Spend`/`Amount spent`, `Conversions`, and `Revenue`.

---

## DuckDB Relational Schema

When a file is loaded, SIEVE exposes three queryable tables in DuckDB-WASM:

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

**Example Diagnostic Queries:**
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

## System Architecture & Stack

SIEVE enforces strict inward dependencies—the domain core (`src/domain/*` and `crates/sieve_core`) has zero imports from React, the DOM, or DuckDB:

```text
[Presentation Shell]
  │ (React 18/19: KPI Cards, Virtual Grid, Dropzone, Power Query Drawer)
  ▼
[Application Layer]
  │ (SieveWorkerPool: 2-16 Threads, Transferable ArrayBuffers, Zustand Store, PDF Gen)
  ▼
[Adapters & Engines]
  │ (DuckDB-WASM, Apache Arrow IPC, Dexie.js IndexedDB, Network Interceptor, PII Scrubber)
  ▼
[Domain Core]
  ├── Ports: INgramTokenizerPort, IMatchDilutionPort, IConversionShieldPort
  └── Types: CurrencyMicros (bigint), SearchTermRecord, SafeListTerm
```

- **No Floating-Point Money:** IEEE-754 floats are banned for currency. All monetary values use branded integer micro-units (`CurrencyMicros` as `bigint` / `i64`, where `$1.00 = 1,000,000 micros`).
- **Zero-Copy Worker Pool:** Scales across 2–16 Web Workers (`navigator.hardwareConcurrency`), passing CSV chunks and Arrow IPC buffers via `Transferable` ownership (`postMessage(msg, [buffer])`) so slider threshold changes generally recompute across 100k+ rows in `< 10ms`.
- **Virtual Grid:** Uses `@tanstack/react-virtual` to cap rendered DOM nodes at $\le 120$ elements for 60 FPS scrolling on massive exports.
- **Client-Side Exports:** Synthesizes multi-page forensic PDF decks, 1-page executive summaries (`@react-pdf/renderer`), and 4-column Google Ads Editor TSV files (`Campaign`, `Ad Group`, `Keyword Text`, `Criterion Type`) directly in memory, revoking object URLs immediately after download.

| Layer | Tech | Purpose |
| :--- | :--- | :--- |
| **Compute Core** | Rust WASM (`sieve_core`) | Deterministic micro-unit aggregation, n-gram & safe-list math |
| **Language** | TypeScript 5 (Strict) | Branded nominal types, zero `any` |
| **UI & Styling** | React 18/19 + Tailwind CSS 4 | Reactive shell and dark-mode token system |
| **In-Browser SQL** | DuckDB-WASM + Apache Arrow v21 | Vectorized columnar SQL and zero-copy IPC |
| **Concurrency & Storage** | Web Workers + Dexie.js | Multi-threaded parsing and local IndexedDB persistence |
| **Exports & Security** | `@react-pdf/renderer` + Web Crypto | Vector PDF decks and SHA-256 zero-egress attestation |

---

## Local Setup & Benchmarks

### Prerequisites
- **Node.js** `v20.x+` and **pnpm** `v9+` (or `npm`)
- **Python 3.10+** *(optional)* — only needed to generate fresh synthetic CSV benchmarks
- **Rust & `wasm-pack`** *(optional)* — pre-built WASM binaries are already committed in `Public/`, so you only need Rust if modifying `crates/sieve_core`

### Install & Run
```bash
git clone [https://github.com/ShadowXZS/sieve.git](https://github.com/ShadowXZS/sieve.git)
cd sieve
pnpm install
pnpm run dev
```
Open `http://localhost:5173`.

### Generate Ground-Truth CSV Benchmarks
```bash
# 100,000-row regression fixture (seed=42)
python3 generate_google_ads_csv.py --rows 100000 --seed 42 --output google_ads_search_terms_100k.csv

# 200,000-row unseen holdout dataset (seed=99)
python3 generate_google_ads_csv.py --rows 200000 --seed 99 --output google_ads_search_terms_200k.csv
```

### Typecheck, Test & Build
```bash
npx tsc --noEmit           # Strict type verification
pnpm run lint              # Architectural boundary & lint checks
pnpm run test:unit         # Domain engines, Arrow bridge, PII scrubber, attestation
pnpm run test:components   # Dropzone, virtual grid, dashboard integration tests
pnpm test                  # Full test suite
pnpm run build             # Compile WASM + production bundle
pnpm run preview           # Preview production build locally
```

---

## Contribution Invariants

If you open a PR, please keep these rules intact (full details in `docs/ARCH_RULES.md`):
1. **Inward Dependencies Only:** Domain and worker modules must not import React or UI components.
2. **Branded Types:** Use `CurrencyMicros`, `QueryString`, and `TokenString` instead of raw `number` or `string` primitives.
3. **Integer Micro-Units Only:** Avoid floating-point arithmetic in spend, CPC, CPA, or revenue paths.
4. **Zero-Cannibalization:** Any exported negative rule must pass `0`-collision checks against the active Safe List (`Conversions > 0`) across Exact, Phrase, and Broad semantics.
5. **250-Line File Ceiling:** Keep individual source files under 250 LOC.

---

## Disclaimer

Provided **"as is"** without warranty of any kind. The authors and copyright holders are not liable for ad spend losses, account suspensions, or damages resulting from using this tool. Review generated negative keyword lists in Google Ads Editor before applying changes to live campaigns.
