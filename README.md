
# SIEVE: Client-Side PPC Search Term Leakage Hunter & Econometric Audit Engine

[![License: AGPL-3.0](https://img.shields.io/badge/License-AGPL--3.0-blue.svg)](https://www.gnu.org/licenses/agpl-3.0)
[![TypeScript: 5.x](https://img.shields.io/badge/TypeScript-5.x-3178C6.svg?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![React: 18 / 19 Shell](<https://img.shields.io/badge/React-18%20%2F%2019-61DAFB.svg?logo=react&logoColor=black>)](https://react.dev/)
[![Engine: DuckDB-WASM](https://img.shields.io/badge/Engine-DuckDB--WASM-FFF000.svg?logo=duckdb&logoColor=black)](https://duckdb.org/)
[![Privacy: 0 B Egress](<https://img.shields.io/badge/Privacy-0%20B%20Egress-success.svg>)](https://github.com/ShadowXZS/sieve)

> ### ⚠️ Development Transparency & Local-Compute Notice
>
> **This project was built using AI-assisted engineering workflows, and its core analytics engine has been audited against independent Python `Decimal` micro-unit benchmarks across 100,000- and 200,000-row datasets. At runtime, the application executes deterministically inside your browser with no AI models processing your data.**
>
> **Operational Advisory:** Use these audit findings as an analytical reference and always review exported negative keyword lists and bid recommendations in Google Ads Editor before applying changes to live campaigns.
>
> **Local-First Privacy (`0 B` Outbound Transfer):** Because SIEVE runs locally in browser WebAssembly memory with active outbound network interception, your raw search term reports, spend metrics, and queries remain on your device with zero data egress, zero external telemetry, and zero cloud tracking.

---

- **Live Demo:** [sievexql.vercel.app](https://https://sievexql.vercel.app/)
- **Repository:** [github.com/ShadowXZS/sieve](https://github.com/ShadowXZS/sieve)
- **License:** GNU Affero General Public License v3.0 (AGPL-3.0)

---

# Sieve — From Archived Post-Mortem to Ground-Truth Verification

> **Project Status:** Active / Ground-Truth Verified Build
> **Core Focus:** Client-side multi-platform PPC audit engine, econometric capital reallocation, and zero-cannibalization negative keyword synthesis
> **Verification Standard:** External `decimal.Decimal` integer micro-unit oracle (`0` micros variance across 100,000-row regression and 200,000-row holdout benchmarks)

Early on, I archived this repository. After five days of attempting to build **Sieve**—a client-side tool designed to analyze multi-megabyte Google Ads search query reports—my initial builds produced erratic calculations, dropped search terms, and recommended dangerous negative keywords. My initial reaction was to assume AI simply wasn't capable of building a reliable analytical engine—and that there was nothing wrong with my workflow.

I was wrong. Looking back, I realized I had poured almost all of my energy into making the application look and feel like a finished product—polishing the dark-mode interface, the multi-threaded worker architecture, and the vector PDF layouts—while forgetting to put the same rigor into proving that the underlying numbers were clean and accurate. In a performance marketing tool, a sleek dashboard that miscalculates ad spend or blocks converting keywords isn't just unhelpful; it can cost real money.

---

## Why My First Approach Broke Down (And How I Re-Engineered the Workflow)

### 1. Eliminating the Three Prompt-Driven Failure Modes

During my initial build, I fell into three classic traps of AI-assisted software development:

- **The Rule-Setting Trap (Prompts $\ne$ Invariants):** I treated natural-language prompt guardrails as compiler invariants. As context windows expanded across files, the model quietly made compromises—bypassing TypeScript interfaces, swallowing malformed rows, and dropping tokens to fit token budgets.
- **The Verification Blind Spot (Echo-Chamber TDD):** I asked the same probabilistic model to write both the feature code and the unit tests. When the model misunderstood phrase-match near-variants or punctuation stripping, it authored tests asserting that the *wrong* output was expected—producing `100% Tests Passing` badges that rubber-stamped flawed arithmetic.
- **Multi-Agent Error Mutation:** Asking one LLM to audit another LLM without a deterministic external ground truth did not converge on mathematical truth; it merely shuffled bugs across the codebase:

```text
[Fix Keyword Parsing] ────> Introduces silent currency serialization bugs
                                      │
                                      ▼
[Fix Currency Parsing] ───> Causes unhandled Web Worker buffer drops
                                      │
                                      ▼
[Fix Web Worker Pipeline] ─> Reintroduces the original keyword matching bug
```

### 2. Separating Generation from External Ground-Truth Verification

To break out of that loop, I replaced self-grading prompts with an **Oracle-First Engineering Pipeline** split into two strictly isolated roles:

```mermaid
flowchart LR
    Gen["1. Synthetic CSV Architect\n(generate_google_ads_csv.py)"] -->|100k Regression & 200k Holdout CSVs| App["2. SIEVE Browser Engine\n(Rust WASM + DuckDB + Workers)"]
    Gen -->|Raw Ground-Truth CSV| Oracle["3. Independent Python Oracle\n(decimal.Decimal Micro-Units)"]
    App -->|UI KPIs, Vector PDFs & Editor TSV| Oracle
    Oracle -->|Forensic Defect Log & 0-Micro Audit| Fixes["4. Surgical Module Patches"]
    Fixes --> App
```

1. **Deterministic 1:1 Synthetic Data Generator (`ppc-synthetic-csv-architect`):**Instead of testing on sanitized toy spreadsheets, I built a zero-dependency Python generator (`generate_google_ads_csv.py`, runnable locally or in browser WebAssembly via Pyodide) using exact `decimal.Decimal` (`ROUND_HALF_EVEN`) math. It produces 1:1 authentic Google Ads Search Terms Reports complete with UTF-8 BOMs, report preambles, comma-formatted numbers (`"1,528"`), Data-Driven Attribution fractional conversions (`0.25`, `0.33`, `0.67`), Search Partner directory URLs, repeating non-binary CPCs (`$0.33`, `$0.67`, `$1.17`), and Google Ads summary footers (`Total: Filtered search terms`, `Total: Other search terms`, `Total: Search`, `Total: Account`).
2. **Independent Micro-Unit Mathematical Oracle (`sieve-econometric-auditor`):**Rather than trusting UI badges or LLM summaries, I fed the raw 100,000-row CSV (`$5,335,509.90` spend, `126,461.70` conversions, `$17,238,801.23` conversion value) and SIEVE's live outputs (dashboard KPIs, 1-page Executive Audit PDF, 4-page Forensic Deck PDF, and `sieve-google-ads-editor.tsv`) into an independent Python auditor that recomputed every financial and set-theoretic invariant in exact integer micro-units ($\$1.00 = 1{,}000{,}000\text{ micros}$).
3. **Forensic Defect Isolation & Two-Stage Regression/Holdout Validation:**That first external audit exposed seven concrete defects that a green unit-test runner never caught—and verified what already worked down to the exact cent (`$72,497.89` across `45,000` fragmented long-tail queries and clean footer exclusion):
   - **Safe-List TSV Cannibalization:** `sieve-google-ads-editor.tsv` exported Broad and Phrase negative rules that collided with `17,673` active converting query matches. Fixed by enforcing Exact, Phrase, and Broad set-theoretic collision simulation in `ConversionShieldEngine`.
   - **Cobb-Douglas Formula & State Drift:** Reallocation yield multiplied linearly by `0.75` (`+13,259` convs) in the PDF while omitting damping in the UI (`+17,678.1` convs) and drifting between PDF chapters (`$883,905.56` vs. `$888,054.94`). Fixed by unifying the waste selector and implementing true nonlinear exponentiation (`Math.pow(recoveredWaste / targetCpa, 0.75)`).
   - **Hardcoded Reallocation Placeholders:** Replaced static `$100.00` CPA / `1.5x` ROAS placeholders in the Capital Reallocation table with live dataset aggregates (`$42.19` CPA, `3.23x` ROAS).
   - **Dropped Rows & Unaggregated Rankings:** Resolved the 6 dropped rows (`$392.18`) between ingestion and UI rule hydration (`99,994` $\rightarrow$ `100,000` rows), aggregated duplicate queries before ranking Top Negative Exclusions, masked syntactic stopwords (`to`, `how`, `get`) in the Long-Tail Workbench, and cleaned PDF LaTeX escaping artifacts.
   - **Unseen 200,000-Row Holdout Verification:** After locking `google_ads_search_terms_100k.csv` (`seed=42`) as a regression fixture, every fix was validated against an unseen 200,000-row dataset (`seed=99`) to prove the underlying invariants generalized without overfitting.

---

## Personal Takeaway & Honest Caveat

The core lesson from building and recovering SIEVE remains unchanged:

> **You cannot manage what you cannot evaluate. You cannot verify what you do not understand.**

AI can accelerate implementation dramatically, but it cannot substitute for deterministic verification. Separating **probabilistic code synthesis** from **independent mathematical auditing** closed the verification gap that nearly killed this project.

**An Honest Caveat:** I am not a PPC specialist, and I relied heavily on AI both to build this codebase and to audit its outputs. The difference in this version is that verification is no longer based on blind trust or self-grading test suites—every number the engine outputs can be independently proven with deterministic math against the raw input file. Even so, you should always review exported negative keyword lists in Google Ads Editor before applying changes to live campaigns.

---

## 1. Executive Summary & Zero-Egress Privacy Model

### The PPC Auditing Dilemma

Modern enterprise search engine advertising (Google Ads, Amazon PPC, Microsoft Advertising) generates massive search term reports containing tens to hundreds of thousands of customer queries. Within these datasets lie critical inefficiencies: broad-match query bleed, high-frequency zero-conversion queries, and subtle match-type cannibalization.

Traditional audit tools require uploading raw search term reports, financial cost figures, average CPCs, and revenue metrics to third-party cloud servers. For corporate advertisers, agencies, and enterprise brands, this introduces severe compliance, legal, and confidentiality risks:

- **Exfiltration of proprietary business economics:** Margins, target CPA thresholds, conversion rates, and revenue.
- **Competitor exposure:** Strategic keyword targets and brand positioning intelligence.
- **PII leakage:** Unintended customer personal data (phone numbers, addresses, transaction IDs) entered by users into search boxes and captured in query strings.

### The Zero-Egress Privacy Model (`0 B` Outbound Data Transfer)

**SIEVE** solves this dilemma through an air-gapped, zero-server architecture. All ingestion, normalization, token matrix computations, relational SQL querying, and vector PDF report synthesis execute **100% client-side** inside the user's web browser:

- **`0 B` Outbound Data Transfer:** Under no circumstances does search term data, financial figures, or analytical metadata leave your device.
- **Active Network Interception (`PrivacyMonitor`):** At application startup, the runtime actively monitors and traps outbound network interfaces (`window.fetch`, `XMLHttpRequest.prototype.open`, `XMLHttpRequest.prototype.send`, `navigator.sendBeacon`, and `window.WebSocket`). Any attempted unauthorized egress is immediately blocked.
- **Deterministic Cryptographic Attestation:** Upon completing an audit, the client engine computes an in-memory SHA-256 certificate (`ZeroLeakAttestation`). The certificate attests with a cryptographic signature that exactly `0` bytes were transmitted over the network during the entire session.
- **Client-Side PII Scrubber:** Includes a deterministic regex and Luhn-checksum-verified PII scrubber that redacts credit card numbers, Social Security Numbers, emails, phone numbers, IP addresses, and authorization credentials before export or vector PDF rendering.
- **Local-First Persistence:** Historical audit sessions and exclusion fingerprint ledgers are persisted strictly within the browser's local sandbox via Dexie.js (IndexedDB).

---

## 2. Core Capabilities & Analytical Engines

SIEVE features five domain engines designed according to Clean Architecture principles, running in headless isolation with zero UI or framework dependencies:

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

### 1. N-Gram Tokenization & Stopword Filtering (`NgramTokenizerEngine`)

Search terms are decomposed into unigrams ($N=1$) and bigrams ($N=2$) to expose aggregate token-level underperformance across multiple queries.

- **Stopword Masking:** Standard syntactic stopwords (`the`, `and`, `in`, `for`, `with`, `to`, `at`, `from`, etc.) are actively masked across both the primary tokenizer and the long-tail root aggregator. Deploying unmasked stopwords as broad negative keywords causes catastrophic traffic collapse across valid converting campaigns.
- **Intent Classification:** Classifies extracted tokens into four distinct semantic tiers: `COMMERCIAL`, `INFORMATIONAL`, `EMPLOYMENT`, and `BRAND`.
- **Wilson Score Binomial Confidence Interval:** Calculates lower and upper binomial confidence bounds on conversion rates ($p$) at confidence level $z = 1.96$ ($95\%$ confidence):

  $$
  \hat{p} \pm \frac{z}{1 + \frac{z^2}{n}} \sqrt{\frac{\hat{p}(1-\hat{p})}{n} + \frac{z^2}{4n^2}}
  $$

  Tokens with statistically confirmed upper bounds of zero conversion rate are prioritized for exclusion, eliminating false positives from low-sample query volume.

### 2. Sub-Click Waste Rollup (Long-Tail Workbench)

A chronic vulnerability in enterprise paid search is the "fragmented long tail": hundreds or thousands of distinct search queries that each receive only 1 or 2 clicks and zero conversions.

- Standard spreadsheet filters often filter for terms with $\ge 5$ or $\ge 10$ clicks, completely missing this dispersed spend.
- SIEVE aggregates all sub-click queries ($\le 2$ clicks, $0$ conversions) by their non-stopword root n-gram stems, revealing that a single irrelevant root token (e.g., `free`, `reddit`, `manual`, `download`) is quietly bleeding thousands of dollars across fragmented variations.

### 3. Safe-List Collision Shielding & Exact Bracket-Lock (`ConversionShieldEngine`)

Negative keyword expansion carries a catastrophic risk: accidentally blocking terms that drive revenue.

- **Safe-List Ingestion:** Any search query with historical conversions ($> 0$) or verified revenue is immutably enrolled into the active Safe List before candidate evaluation.
- **Prefix Trie & Inverted Token Index:** Collision detection executes in $O(M)$ time across Google Ads `Negative Exact` (exact equality), `Negative Phrase` (contiguous token sequence), and `Negative Broad` (unordered token subset) semantics.
- **Exact Bracket-Lock Fallback:** If a candidate negative term conflicts with a converting query under Broad or Phrase matching (e.g., blocking `red running shoes` when `running shoes` is a top converter), SIEVE rejects broad or phrase exclusions and enforces an **Exact Match Bracket-Lock** (`[red running shoes]`). Converting traffic pools remain fully shielded.

### 4. Econometric Capital Reallocation (`EconometricEngine`)

Rather than simply displaying wasted spend, SIEVE models how recovered capital can be reinvested into profitable segments using micro-economic principles:

- **Break-Even Bid Ceilings:** Calculates optimal maximum CPC ceilings per AdGroup based on historical Conversion Rate (CVR) and Target Cost-Per-Acquisition (Target CPA):
  $$
  \text{Bid Ceiling} = \text{CVR} \times \text{Target CPA}
  $$
- **Convex Capital Reallocation (Cobb-Douglas Damping):** Reallocating recovered waste into top-performing auctions does not yield linear returns due to auction saturation and diminishing marginal efficiency. Yield is damped using an elasticity exponent $\gamma \in [0.70, 0.85]$ (default $\gamma = 0.75$):
  $$
  \Delta \text{Conversions} = \left(\frac{\text{Recovered Waste}}{\text{Target CPA}}\right)^\gamma
  $$
- **Conserved Spend Waterfall:** Dynamically partitions total analyzed spend into mutually exclusive tiers (`Protected Spend`, `Exploratory Spend`, and `Identified Waste`) with `0` micros residual across both the live UI and vector PDF reports.

### 5. Match Dilution & Cannibalization Analysis (`MatchDilutionEngine`)

Google Ads and Microsoft Advertising broad/phrase match expansion often forces search queries into high-cost loose match types even when the exact keyword exists in the account.

- **Hijacked Click Detection:** Matches queries delivered under Broad or Phrase match against existing Exact match benchmarks.
- **CPC Inflation Calculation:** Computes the exact monetary premium paid to ad networks due to match-type dilution:
  $$
  \text{Budget Lost} = \text{Hijacked Clicks} \times (\text{CPC}_{\text{Broad}} - \text{CPC}_{\text{Exact}})
  $$
- **Severity Tiers:** Categorized by inflation ratio ($\text{CPC}_{\text{Broad}} / \text{CPC}_{\text{Exact}}$): Negligible ($< 1.10\times$), Moderate ($1.10\times - 1.30\times$), Severe ($1.30\times - 1.75\times$), and Critical ($> 1.75\times$).

### 6. Native In-Browser DuckDB-WASM SQL (Power Query)

SIEVE packages a full vectorized analytical SQL database directly into browser memory via DuckDB-WASM:

- **Vectorized Columnar Execution:** Queries execute directly against Apache Arrow record batches with sub-25ms latency on datasets exceeding 100,000–200,000 rows.
- **Interactive SQL Terminal:** The slide-out Power Query drawer allows media buyers and analysts to write arbitrary SQL queries against their dataset in real time.
- **Built-In Diagnostic Presets:** Pre-parameterized queries for instant forensic insights:
  - *Top Spenders:* High-spend search terms ranked with calculated CPCs.
  - *Zero-Conversion Waste:* High-click non-converting terms meeting custom spend thresholds.
  - *Campaign Rollups:* Aggregated impressions, clicks, spend, conversions, CPC, and CPA by campaign.
  - *Auction Collisions:* Cross-adgroup query cannibalization where multiple ad groups compete for the same query.

---

## 3. Inside-Out Technical Architecture (Clean Architecture)

SIEVE follows **Clean Architecture** (Robert C. Martin), **Domain-Driven Design** (Eric Evans), and **Designing Data-Intensive Applications** (Martin Kleppmann).

```text
[Presentation Shell]
  │ (React 18/19 Components: KPI, Analytics, Virtual Grid, Dropzone, Power Query)
  ▼
[Application Layer]
  │ (SieveWorkerPool: 2-16 Threads, IPC Protocol, Transferables, useSieveStore, PDF Synthesis)
  ▼
[Adapters & Engines]
  │ (DuckDB-Wasm Engine, Apache Arrow Bridge, Dexie.js Storage, Network Interceptor, PII Scrubber)
  ▼
[Domain Core (Enterprise Business Rules)]
  ├── Ports (Contracts): INgramTokenizerPort, IMatchDilutionPort, IConversionShieldPort, etc.
  └── Types (Entities/Value Objects): CurrencyMicros (bigint), SearchTermRecord, SafeListTerm, etc.
```

### The Inward Dependency Rule & Invariants

1. **Zero-Dependency Domain Core (`src/domain/*`):** The domain logic has zero external dependencies—no React, no DOM, no DuckDB, and no external libraries. Pure, deterministic TypeScript and Rust WASM (`crates/sieve_core`).
2. **Integer Micro-Currency Invariant (`CurrencyMicros`):** Floating-point numbers (`0.1 + 0.2 = 0.30000000000000004`) are strictly forbidden for monetary amounts. Spend, revenue, CPC, and CPA are stored and computed as branded integer micro-units (`CurrencyMicros` typed as `bigint` / `i64`), where:

   $$
   \$1.00 = 1{,}000{,}000 \text{ micros}
   $$

   This completely prevents IEEE-754 precision drift across complex multi-stage rollups.
3. **Full-Dataset Ingestion & Query-Level Rollup:** Platform preambles and summary footers (`Total: Filtered search terms`, `Total: Other search terms`, `Total: Search`, `Total: Account`) are stripped cleanly without dropping low-click tail records, and duplicate queries are aggregated by normalized text before ranking Top Negative Exclusions.
4. **Multi-Threaded Worker Pool (`SieveWorkerPool`):**

   - Hardware-concurrency aware: scales dynamically from 2 to 16 Web Workers (`navigator.hardwareConcurrency`).
   - Zero-copy transfer list serialization: CSV chunks, Arrow IPC streams, and ArrayBuffers are dispatched using Transferable ArrayBuffer semantics (`postMessage(msg, [buffer])`), eliminating structured clone overhead.
   - Background reactive filtering: Slider threshold adjustments recompute across 100,000+ records in under 10ms.
5. **Virtual Viewport Grid:** Table rendering uses `@tanstack/react-virtual` to enforce a strict DOM node ceiling ($\le 120$ elements), ensuring silky-smooth 60 FPS scrolling regardless of file row count.
6. **Client-Side Vector PDF & TSV Export (`@react-pdf/renderer`):**

   - Synthesizes multi-page corporate forensic audit decks, executive one-pagers, and 4-column Google Ads Editor TSV files (`Campaign`, `Ad Group`, `Keyword Text`, `Criterion Type`) directly in browser memory.
   - Auto-releases object URLs upon download to prevent memory leaks.

### Core Technology Stack

| Component                           | Technology                  | Role & Purpose                                                |
| ----------------------------------- | --------------------------- | ------------------------------------------------------------- |
| **Compute Core**              | Rust WASM (`sieve_core`)  | Deterministic micro-unit aggregation, n-gram & safe-list math |
| **Language & Typing**         | TypeScript 5 (Strict)       | Compile-time type purity, branded nominal types, zero `any` |
| **Presentation Framework**    | React 18 / 19               | Reactive UI, state reconciliation, headless accessibility     |
| **Styling & Design Tokens**   | Tailwind CSS 4              | Zero runtime CSS overhead, accessible dark mode palette       |
| **Relational Analytics**      | DuckDB-WASM                 | In-browser vectorized SQL query execution                     |
| **In-Memory Tabular IPC**     | Apache Arrow (v21)          | Zero-copy columnar data interchange across workers            |
| **Concurrency Orchestration** | Web Workers (2–16 cores)   | Multi-threaded CPU parallelization with Transferables         |
| **Local Persistence**         | Dexie.js (IndexedDB)        | Air-gapped local session storage and audit history            |
| **Document Synthesis**        | `@react-pdf/renderer`     | Client-side vector PDF generation (Executive Decks)           |
| **Cryptographic Security**    | Web Crypto API (SHA-256)    | Zero-egress attestation certificates and rule hashing         |
| **Data Grid Virtualization**  | `@tanstack/react-virtual` | High-frequency windowing with bounded DOM node count          |

---

## 4. Supported Ad Platforms & Ingestion

SIEVE includes a multi-platform ingestion parser (`platform_detector.ts` and `search_term_parser.ts`) that auto-detects advertising platform formats, file encodings, and delimiters:

```mermaid
flowchart LR
    File[Uploaded Report] --> Sniff[Delimiter Sniffer]
    Sniff --> Header[Header Detector]
    Header -->|Google Headers| GAds[Google Ads Parser]
    Header -->|Amazon Headers| APPC[Amazon PPC Parser]
    Header -->|Microsoft Headers| MSAds[Microsoft Ads Parser]
    GAds --> Norm[Normalized SearchTermRecord]
    APPC --> Norm
    MSAds --> Norm
```

### Supported Formats & Recognized Schemas

- **Google Ads (Search Query Performance Report):**
  - Auto-detects standard CSV and tab-delimited exports, stripping UTF-8 BOMs, report headers, and `Total:` summary footers.
  - Maps fields: `Search term`, `Match type`, `Campaign`, `Ad group`, `Impressions`, `Clicks`, `Cost` / `Spend`, `Conversions`, `Cost / conv.` (CPA), `Conv. value` (Revenue).
- **Amazon Advertising (Sponsored Products Search Term Report / Bulk):**
  - Handles multi-line metadata headers before table data and `--` zero-sales ACOS values.
  - Maps fields: `Customer Search Term`, `Targeting`, `Match Type`, `Campaign Name`, `Ad Group Name`, `Impressions`, `Clicks`, `Spend`, `7 Day Total Orders (#)` (Conversions), `7 Day Total Sales ($)` (Revenue), `Total Advertising Cost of Sales (ACOS)`, `Total Return on Advertising Spend (ROAS)`.
- **Microsoft Advertising / Bing Ads (Search Term Performance Report):**
  - Maps fields: `Search term`, `Bid match type`, `Delivered match type`, `Campaign name`, `Ad group name`, `Impressions`, `Clicks`, `Spend` / `Amount spent`, `Conversions`, `Revenue`.
- **Delimiter & Currency Auto-Detection:** Automatically detects comma (`,`) or tab (`\t`) delimiters within the first 8 KB sample, and sniffs currency symbols (`$`, `€`, `£`, `¥`, `₹`) to standardize on micro-currency integers.

---

## 5. DuckDB Analytical Relational Schema

When a report is ingested, SIEVE populates virtual columnar relational tables inside DuckDB-WASM:

### 1. `search_terms` Table

The granular performance record for every unique search term auction:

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
```

### 2. `token_matrix` Table

Aggregated n-gram tokens with statistical confidence metrics:

```sql
CREATE TABLE token_matrix (
  token_text VARCHAR,            -- Extracted n-gram token string
  occurrences UBIGINT,           -- Number of unique search terms containing token
  total_clicks UBIGINT,          -- Cumulative click volume
  total_spend_micros UBIGINT,    -- Cumulative spend in integer micros
  conversions DOUBLE,            -- Cumulative conversions
  wilson_upper_bound DOUBLE      -- 95% Wilson score binomial upper bound
);
```

### 3. `safe_list` Table

High-converting queries permanently shielded from negative exclusions:

```sql
CREATE TABLE safe_list (
  term VARCHAR,              -- Converting query text
  conversions DOUBLE,        -- Total conversion volume
  revenue_micros UBIGINT,    -- Total secured revenue in integer micros
  created_at UBIGINT         -- Ingestion timestamp in epoch milliseconds
);
```

### Parameterized Diagnostic Presets

Users can execute pre-configured forensic queries via the Power Query drawer:

- **Top Spenders:** `SELECT query, campaign, clicks, spend_micros, conversions, cpc_micros FROM search_terms ORDER BY spend_micros DESC LIMIT 50;`
- **Zero-Conversion Waste:** `SELECT query, clicks, spend_micros, cpc_micros FROM search_terms WHERE conversions = 0 AND clicks >= 5 ORDER BY spend_micros DESC;`
- **Campaign Rollup:** `SELECT campaign, count(distinct query) AS queries, sum(spend_micros) AS spend, sum(conversions) AS convs FROM search_terms GROUP BY campaign ORDER BY spend DESC;`
- **Auction Collisions:** Highlights search terms triggered across multiple campaigns or ad groups simultaneously.

---

## 6. Local Compute & Privacy Guarantees

SIEVE was constructed around non-negotiable data isolation principles:

```text
┌────────────────────────────────────────────────────────┐
│                   YOUR WEB BROWSER                     │
│                                                        │
│  ┌───────────────┐     Zero-Copy      ┌─────────────┐  │
│  │ CSV Ingestion │ ──────────────────► │ WebAssembly │  │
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

1. **Air-Gapped Operation:** All computations run locally in linear WebAssembly memory and JavaScript worker threads. The app functions completely without internet connectivity once loaded.
2. **Deterministic Network Interceptor (`src/crypto/network_interceptor.ts`):** Monkeypatches all outbound networking APIs at boot time. Outbound transfer counter remains strictly `0 B`.
3. **Cryptographic Attestation (`src/crypto/attestation.ts`):** Produces a verifiable JSON attestation certificate hashable via Web Crypto API SHA-256. Any mock or data leak invalidates the attestation.
4. **Client-Side PII Masking:** All exported negative keyword rules, CSV files, and PDF forensic audits pass through the in-browser PII scrubber, sanitizing sensitive user entries.
5. **No Third-Party Telemetry:** Zero Google Analytics, zero tracking pixels, zero CDN scripts, and zero remote font queries.

---

## 7. Getting Started & Local Development

### Prerequisites

- **Node.js:** `v20.x` or higher
- **Package Manager:** `pnpm` (v9+) or `npm`
- *(Optional)* **Python 3.10+:** Required only if generating fresh synthetic Google Ads CSV benchmarks (`generate_google_ads_csv.py`)
- *(Optional)* **Rust Toolchain & wasm-pack:** Required only if recompiling the core Rust WASM pipeline in `crates/sieve_core`. Pre-built WASM binaries are included in `Public/`.

### Installation

Clone the repository and install dependencies using `pnpm`:

```bash
# Clone the repository
git clone https://github.com/ShadowXZS/sieve.git
cd sieve

# Install exact dependencies
pnpm install
```

### Local Development Server

Start the Vite local development server with Hot Module Replacement (HMR):

```bash
pnpm run dev
```

The application will be accessible at `http://localhost:5173`.

### Synthetic Ground-Truth Benchmarks

Generate deterministic 1:1 Google Ads search term CSVs for regression (`seed=42`) or unseen holdout (`seed=99`) testing:

```bash
# 100,000-row regression dataset
python3 generate_google_ads_csv.py --rows 100000 --seed 42 --output google_ads_search_terms_100k.csv

# 200,000-row unseen holdout dataset
python3 generate_google_ads_csv.py --rows 200000 --seed 99 --output google_ads_search_terms_200k.csv
```

### Type Checking & Boundary Verification

Run TypeScript strict type checking without emitting build artifacts:

```bash
npx tsc --noEmit
```

Run architectural boundary and code linting:

```bash
pnpm run lint
```

### Running Test Suites

Execute the automated test suites covering Rust WASM, Node domain logic, and React components:

```bash
# Run all unit tests (Domain engines, DuckDB Arrow bridge, PII scrubber, Attestation)
pnpm run test:unit

# Run all UI component integration tests (File dropzone, Virtual grid, Dashboard)
pnpm run test:components

# Run complete test harness
pnpm test
```

### Production Build

Compile the WebAssembly module, typecheck, and build the production bundle:

```bash
pnpm run build
```

Preview the production build locally:

```bash
pnpm run preview
```

---

## 8. Architectural Rules & Contribution Guidelines

All changes must adhere to the system invariants documented in `docs/ARCH_RULES.md` and `.antigravity/rules/antigravityrules.md`:

- **Strict Inward Dependency Rule:** Presentation components must never be imported by application state, workers, adapters, or domain modules.
- **Domain Port Immutability:** Contracts in `src/domain/ports/*` and `src/domain/types/*` are strictly governed.
- **No Primitive Obsession:** Use branded types (`CurrencyMicros`, `QueryString`, `TokenString`) rather than loose numbers or strings.
- **Zero Floating-Point Currency:** All monetary logic must execute using integer micro-units (`bigint`).
- **Zero-Cannibalization Invariant:** Exported negative rules must verify `0` collisions against the active Safe List (`Conversions > 0`) across Exact, Phrase, and Broad semantics.
- **Clean Architecture File Ceiling:** Source files must not exceed 250 lines of code.

---

## 9. Legal & Disclaimer

This software is provided **"as is"**, without warranty of any kind, express or implied, including but not limited to the warranties of merchantability, fitness for a particular purpose, and non-infringement. In no event shall the authors or copyright holders be liable for any ad spend losses, account suspensions, or financial damages arising from the use of this software. Always review generated negative keyword candidates prior to applying them in live advertising accounts.
