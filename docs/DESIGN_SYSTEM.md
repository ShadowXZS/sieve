# SIEVE Design System Specification

**Role & Standards:** Product & UX Systems Specification enforcing [06-ui-invariants.md](file:///media/shadowz/Data/AI%20Forge/AI%20Workshop/sieve/.antigravity/rules/06-ui-invariants.md), *Refactoring UI* (Adam Wathan & Steve Schoger), *About Face* (Alan Cooper), *Atomic Design* (Brad Frost), and Steve Souders CSS containment invariants.

**Scope:** Presentation tokens, spacing/typography scales, motion & focus contracts, atomic hierarchy, canonical component consolidation, and PDF vector layout & glyph safety (`DEFECT-07`).

---

## 1. Core Design Invariants

1. **Zero Raw Literals:** Component specifications and presentation modules MUST reference semantic CSS custom properties (`--sieve-*`) or standardized Tailwind palette/scale tokens. Raw hex color literals, raw pixel (`px`) literals, raw density-independent pixel (`dp`) literals, and arbitrary bracketed dimension overrides are strictly prohibited.
2. **Dark-First Institutional Contrast:** The web workbench operates on a `color-scheme: dark` Zinc canvas (`--sieve-bg-canvas`) with subtle translucent elevated surfaces (`--sieve-bg-surface`) and hairline borders (`--sieve-border-subtle`). Vector PDF exports operate on an institutional Slate-on-White print surface (`EXECUTIVE_COLOR_TOKENS`).
3. **Tabular Numeric Stability:** Every monetary figure, percentage, click count, score, and timer MUST apply `.tabular-nums` with `--sieve-font-mono` so live `< 10ms` threshold slider recalculations and currency switches cause zero horizontal layout jitter.
4. **Component Complexity Budget:** Every UI component file MUST remain strictly `<= 150` lines of code (decompose into presentation sub-components and headless hooks above `120` LOC).
5. **Explicit Interactive State Completeness:** All interactive controls MUST declare explicit Default, Hover, Active/Pressed, Focus-Visible (`.focus-ring` or tier-matched ring), and Disabled (`opacity-50 pointer-events-none`) states.

---

## 2. Semantic Color Token System

### 2.1 Web Workbench Theme Tokens (`src/styles/theme.css`)

| Token Identifier | CSS / Tailwind Binding | Semantic Role |
| :--- | :--- | :--- |
| `--sieve-bg-canvas` | `bg-zinc-950` | Root application viewport canvas (`AppShell`), drawer backdrops, inset code/SQL editors |
| `--sieve-bg-surface` | `bg-zinc-900/60` | Primary translucent card, HUD, dashboard tier, and header surface with backdrop blur |
| `--sieve-bg-surface-elevated` | `bg-zinc-800/80` | Elevated controls, hover fills, secondary buttons, badge containers, progress tracks |
| `--sieve-bg-subtle` | `bg-zinc-950/40` | Recessed sub-panels inside `ThresholdControls`, `SpendWaterfallBar`, and `BidElasticityProbe` |
| `--sieve-border-subtle` | `border-zinc-800` | Structural card hairlines, table dividers, header/footer separators |
| `--sieve-border-default` | `border-zinc-700` | Interactive button, select, and input rest borders; scrollbar thumb hover state |
| `--sieve-border-focus` | `border-emerald-500` | Keyboard `:focus-visible` outline (`outline-offset: 2` scale steps) via `.focus-ring` |
| Foreground Primary | `text-zinc-100` | Primary headings, hero metric numerals, active inputs |
| Foreground Secondary | `text-zinc-300` / `text-zinc-400` | Control labels, table body values, metadata captions |
| Foreground Muted | `text-zinc-500` / `text-zinc-600` | Empty guidance, scale ticks, copyright footer, subtle separators |

### 2.2 Four-Tier Institutional Semantic Palette

| Semantic Role | Primary & Text Tokens | Surface & Border Tints | Domain Assignment |
| :--- | :--- | :--- | :--- |
| **Rose (Waste & Error)** | `text-rose-400`, `text-rose-300`, `bg-rose-500`, `accent-rose-500` | `bg-rose-500/10`, `bg-rose-950/40`, `border-rose-500/30`, `border-rose-800/60` | Identified Waste Bleed, CPA Drag, Long-Tail Bleed, Dead Elasticity Zone, `Max Marginal Waste` slider, error banners, destructive actions (`Clear Dataset`, `Dismiss Selected`) |
| **Emerald (Safe & Primary Action)** | `text-emerald-400`, `text-emerald-300`, `bg-emerald-500`, `bg-emerald-600`, `accent-emerald-500` | `bg-emerald-500/10`, `bg-emerald-950/40`, `border-emerald-500/30`, `border-emerald-800/50` | Safe-List Protected conversions, Secured Spend, Profitable Elasticity Zone, `Target Account CPA` slider, Zero-Leak Attestation, primary CTAs (`Export`, `Run Query`, `Download PDF`), `.focus-ring` |
| **Amber (Exploratory Risk & Lock)** | `text-amber-400`, `text-amber-300`, `bg-amber-500`, `accent-amber-500` | `bg-amber-500/10`, `bg-amber-950/20`, `border-amber-500/40`, `border-amber-800/70` | High-Risk Clicks, Diminishing Yield Zone, Match-Type Dilution Index, `Min Non-Converting Clicks` slider, `Exact Match Locked` `CollisionBadge`, `ArchivalNoticeBanner`, platform constraint warnings |
| **Indigo (Reallocation & Compute)** | `text-indigo-400`, `text-indigo-300`, `bg-indigo-500`, `accent-indigo-500` | `bg-indigo-500/10`, `bg-indigo-950/40`, `border-indigo-500/30` | Capital Reallocation Yield, annualized recovery, `Confidence Threshold` slider, confidence score bars, worker thread & DuckDB virtual table badges |

### 2.3 Match-Type & Cryptographic Pill Accents

- **Exact Match (`exact`):** `bg-purple-950/60 text-purple-300 border-purple-800/50`
- **Phrase Match (`phrase`):** `bg-blue-950/60 text-blue-300 border-blue-800/50`
- **Broad Match (`broad`):** `bg-zinc-800/80 text-zinc-300 border-zinc-700/60`
- **AES-GCM Encryption Pill (`PrivacyBadgeModal`):** `border-blue-500/30 text-blue-400`

### 2.4 PDF Institutional Token Palette (`src/reports/pdf/tokens.ts`)

Vector PDF documents (`AuditOnePager`, `ForensicDeck`) bind exclusively to `EXECUTIVE_COLOR_TOKENS`:
- `wasteBleed`: Rose primary/dark/border/soft-bg/badgeBg/text
- `safeList`: Emerald primary/dark/border/soft-bg/badgeBg/text
- `highRisk`: Amber primary/dark/border/soft-bg/badgeBg/text
- `reallocation`: Indigo primary/dark/border/soft-bg/badgeBg/text
- `neutral`: Institutional Slate/Zinc (`darkSlate`, `slate700`, `slate600`, `text`, `textSecondary`, `textMuted`, `border`, `bg`, `tableHeaderBg`, `white`)

### 2.5 Off-Token Remediation Targets

Existing legacy style exceptions identified during the audit MUST be normalized to the canonical token system:
- Replace `slate-*` and `red-*` surface/error classes in [ExportModal.tsx](file:///media/shadowz/Data/AI%20Forge/AI%20Workshop/sieve/src/components/export/ExportModal.tsx) and [ReportSettingsForm.tsx](file:///media/shadowz/Data/AI%20Forge/AI%20Workshop/sieve/src/components/reports/ReportSettingsForm.tsx) with canonical `zinc-*` and `rose-*` tokens.
- Replace inline `style` background overrides on accent swatches in `ReportSettingsForm.tsx` with mapped semantic accent token classes (`bg-emerald-500`, `bg-indigo-500`, `bg-amber-500`, `bg-rose-500`, `bg-cyan-500`) and omit raw hex literals from `ACCENT_PRESETS` in UI components (pass semantic token keys to the PDF layer).

---

## 3. Spacing, Layout, Elevation & Containment Scale

### 3.1 Base-4 / Base-8 Spacing Scale

All margins, padding, gaps, and control heights use standard Tailwind base-4/base-8 scale steps (`1` step = `0.25rem`):

| Scale Token | Rem Equivalent | Canonical Usage |
| :--- | :--- | :--- |
| `0.5` / `1` | `0.125rem` / `0.25rem` | Micro-badge vertical padding, segmented toggle inset, status dot spacing |
| `1.5` / `2` | `0.375rem` / `0.5rem` | Button icon gaps, compact pill padding, grid cell gaps, progress track thickness (`h-1.5`, `h-2`) |
| `3` / `3.5` | `0.75rem` / `0.875rem` | Sub-panel padding (`p-3`), header/drawer stack gaps, `ArchivalNoticeBanner` gap |
| `4` / `5` | `1rem` / `1.25rem` | Standard card padding (`p-4 sm:p-5`), 4-column dashboard grid gap (`gap-4`), section vertical padding |
| `6` | `1.5rem` | Vertical section rhythm (`space-y-6`), modal body padding (`p-6`), `ArchivalNoticeBanner` bottom margin |
| `8` | `2rem` | Dropzone interior padding (`p-8`), `ProcessingOverlay` card padding, desktop `.bilateral-container` gutter (`lg:px-8`) |
| `12` / `16` | `3rem` / `4rem` | `KeywordVirtualGrid` fixed row height (`h-12`, matching `ROW_HEIGHT = 48` scale units); sticky `BrandHeader` height (`h-16`) |

### 3.2 Container Widths & Arbitrary Dimension Remediations

- **Bilateral Page Container (`.bilateral-container` / `AppShell`):** `max-w-7xl` (`80rem`), `mx-auto`, `px-4 sm:px-6 lg:px-8`.
- **Modal & Drawer Widths:**
  - `ProcessingOverlay`: `max-w-sm`
  - `PrivacyBadgeModal`: `max-w-xl`, `max-h-[90vh]`
  - `AnalyticalDrawer` & `ReportConfigModal`: `max-w-2xl`
  - `PowerQueryDrawer` & `ExportDefModal`: `max-w-4xl`, `max-h-[85vh]`
- **Icon & Logo Scale (`SieveLogo` `SIZE_MAP`):** `xs` (`w-4 h-4`), `sm` (`w-5 h-5`), `md` (`w-8 h-8`), `lg` (`w-10 h-10`), `xl` (`w-12 h-12`), `hero` (`w-20 h-20`).
- **Remediations for Arbitrary Pixel Overrides (`.antigravity/rules/06-ui-invariants.md`):**
  - Replace the hardcoded arbitrary pixel height class on the `Negative Keyword Rules` section in [App.tsx](file:///media/shadowz/Data/AI%20Forge/AI%20Workshop/sieve/src/App.tsx) and [AppShell.tsx](file:///media/shadowz/Data/AI%20Forge/AI%20Workshop/sieve/src/components/layout/AppShell.tsx) with a scale-backed flex/min-height token (`flex-1 min-h-96 max-h-[70vh]`).
  - Replace the arbitrary pixel max-width override on diluted query pills in [DilutionAuditCard.tsx](file:///media/shadowz/Data/AI%20Forge/AI%20Workshop/sieve/src/components/analytics/DilutionAuditCard.tsx) with scale token `max-w-32`.
  - Replace arbitrary pixel `minHeight` inline style on the `KeywordVirtualGrid` viewport with scale class `min-h-96` (`24rem`), and replace the arbitrary pixel `max-h` class on `PowerQueryResultsTable` with `max-h-96`.
  - Standardize `src/index.css` scrollbar dimensions (`w-2`, `rounded`) onto CSS variables backed by `--sieve-bg-canvas`, `--sieve-border-subtle`, and `--sieve-border-default`.

### 3.3 Radii, Elevation & Backdrop Discipline

| Radius Token | Application |
| :--- | :--- |
| `rounded` | Micro-badges, inline code chips, checkboxes, SQL schema tags |
| `rounded-md` | Segmented buttons, drawer tab triggers, preset chips |
| `rounded-lg` | Action buttons, slider sub-panels, SQL input, tooltip cards, nested metric tiles |
| `rounded-xl` | Primary analytical cards, `FileDropzone`, `WorkerProcessingHUD`, `ThresholdControls`, `KeywordVirtualGrid`, dialog shells |
| `rounded-2xl` | `ProcessingOverlay` focal modal |
| `rounded-full` | Status indicators, waterfall & elasticity spectrum bars, `CollisionBadge` lock pill |

Elevation uses dark backdrop dimming (`bg-black/60` to `bg-black/80` with `backdrop-blur-sm` / `backdrop-blur-md`) paired with crisp `1` hairline borders (`border-zinc-800`) and `shadow-xl` / `shadow-2xl` on portals and drawers (`z-40` sticky header, `z-50` portals/drawers/overlays).

### 3.4 CSS Containment & GPU Acceleration (Steve Souders Invariants)

Defined in [theme.css](file:///media/shadowz/Data/AI%20Forge/AI%20Workshop/sieve/src/styles/theme.css):
- **`.contain-strict` (`contain: strict`):** Applied to `[data-testid="virtual-grid-row"]` so scrolling 100k+ virtualized rows never triggers ancestor layout/paint invalidation.
- **`.contain-content` (`contain: content`):** Applied to `.virtual-grid-viewport`, `[data-testid="virtual-grid-container"]`, `[data-testid="threshold-controls"]`, and `[data-testid^="executive-card-"]`.
- **`.hardware-accelerated` (`will-change: transform; transform: translateZ(0)`):** Applied to `.virtual-grid-viewport` and slide-over `.drawer-panel` containers (`AnalyticalDrawer`, `PowerQueryDrawer`).

---

## 4. Typography, Motion & Interaction Tokens

### 4.1 Web Typographic Hierarchy

- **Font Stacks:** System sans-serif (`body` in `src/index.css`) for UI prose, section headings, and labels; `--sieve-font-mono` for all numeric KPIs, currency amounts, percentages, SQL statements, SHA-256 digests, and rule syntax (`[exact]`, `"phrase"`).
- **Scale Roles:**
  - **Hero Metric (`text-3xl sm:text-4xl font-bold font-mono tabular-nums`):** `BidElasticityProbe` Optimal Bid Ceiling.
  - **Card Primary KPI (`text-2xl font-bold font-mono tabular-nums`):** `ExecutiveDashboard` 4 tier totals, `LongTailBleedCard` waste, `DilutionAuditCard` budget lost.
  - **Brand Wordmark (`text-2xl font-black tracking-wider`):** `SIEVE` in `BrandHeader`.
  - **Sub-Card Metric (`text-lg font-bold font-mono tabular-nums`):** `SpendWaterfallBar` segment values, `AnalyticalDrawer` summary banner stats.
  - **Modal / Drawer Heading (`text-base font-bold` / `text-base font-semibold`):** All dialog headers.
  - **Section Heading (`text-sm font-semibold`):** `ThresholdControls`, `FileDropzone`, `SpendWaterfallBar`, `BidElasticityProbe`.
  - **Body / Control / Table Row (`text-xs`):** `0.75rem` — primary button labels, virtual grid rows, SQL cells, card subtitles, error banners.
  - **Micro-Label / Caption (`text-2xs` / `0.625rem`–`0.6875rem`):** Currently authored as bracketed arbitrary pixel text sizes in components; MUST standardize to `text-xs` or named semantic utility tokens (`--sieve-text-micro`, `--sieve-text-caption`) with zero raw pixel literals.

### 4.2 Motion & Interactive Focus Standards

- **Spring Timing (`--sieve-transition-spring` / `.transition-spring`):** `150ms cubic-bezier(0.16, 1, 0.3, 1)` for card hover lifts (`hover:-translate-y-0.5`), drawer/modal transitions, button presses (`active:scale-95` / `active:scale-[0.98]`), and slider thumb updates.
- **Focus Ring (`.focus-ring`):** `2`-step `--sieve-border-focus` outline with `2`-step offset (`outline-offset`) on `:focus-visible`. Tier sliders (`ThresholdControls`) and format tabs (`ExportPreviewSection`) inherit tier-matched `focus-visible:ring-2` + `focus-visible:ring-offset-2` tokens.

---

## 5. Atomic Design Hierarchy & Canonical Consolidation

### 5.1 Atomic Classification

- **Atoms:** `SieveLogo`, `CollisionBadge`, semantic status pips, match-type & constraint badges, `.focus-ring` form controls and buttons.
- **Molecules:** `CurrencySelector`, `ArchivalNoticeBanner`, `AttestationAuditCard`, `ExportPreviewSection`, `ReportSettingsForm`, `PowerQueryResultsTable`, `LongTailTabContent`, `DilutionTabContent`.
- **Organisms:** `BrandHeader`, `FileDropzone` (+ `useFileIngestion`), `ProcessingOverlay`, `WorkerProcessingHUD`, `ThresholdControls`, `ExecutiveDashboard`, `SpendWaterfallBar`, `BidElasticityProbe`, `LongTailBleedCard`, `DilutionAuditCard`, `KeywordVirtualGrid`, `AnalyticalDrawer`, `PowerQueryDrawer`, `ExportDefModal`, `ReportConfigModal`, `PrivacyBadgeModal`, Root `ErrorBoundary`.
- **Templates & Pages:** `AppShell`, `App`, `AuditOnePager`, `ForensicDeck`.

### 5.2 Canonical Single-Path Consolidation Matrix

Duplicate and unmounted UI surfaces MUST be deprecated and consolidated into single canonical paths:

| Deprecated / Duplicate Surface | Status | Canonical Replacement | Consolidation Action |
| :--- | :--- | :--- | :--- |
| `SummaryDashboard` (`src/components/kpi/SummaryDashboard.tsx`) | Deprecated Duplicate | `ExecutiveDashboard` (`src/components/dashboard/ExecutiveDashboard.tsx`) | Migrate Cooper Blank/Loading/Error banner hooks into `ExecutiveDashboard` and remove `SummaryDashboard` export from `src/main.tsx`. |
| `LongTailDilutionProbe` (`src/components/dashboard/LongTailDilutionProbe.tsx`) | Deprecated Unmounted | `LongTailBleedCard` + `DilutionAuditCard` + `AnalyticalDrawer` | Remove standalone duplicate probe; preserve inline diagnostic summary & drawer trigger parity across the two canonical cards. |
| `ExportModal` (`src/components/export/ExportModal.tsx`) | Deprecated Duplicate | `ExportDefModal` (`src/components/export/ExportDefModal.tsx`) | Port platform constraint validation badges (`LENGTH_EXCEEDED`, `LIST_CAPACITY_EXCEEDED`) and 500-line preview capping into `ExportDefModal` / `ExportPreviewSection`; keep `ExportModal` only as a re-export alias during transition, then delete. |
| `PrivacyModal` (`src/components/privacy/PrivacyModal.tsx`) | Deprecated Duplicate | `PrivacyBadgeModal` (`src/components/privacy/PrivacyBadgeModal.tsx`) + `AttestationAuditCard` | Remove `PrivacyModal` and its `src/main.tsx` export; unify air-gap verification inside `PrivacyBadgeModal`. |
| `ExecutiveReportPdf` / `AuditPdfPage` (`src/components/pdf/*`) | Deprecated Legacy | `AuditOnePager` & `ForensicDeck` (`src/reports/pdf/*`) | Route all PDF synthesis exclusively through `ReportConfigModal` -> `AuditOnePager` / `ForensicDeck`. |
| `window.prompt` / `window.alert` (`src/App.tsx` `handleSyncFileSystem`) | **Banned** | Inline Vault Passphrase & Status Panel inside `PrivacyBadgeModal` | Replace blocking browser dialogs with non-blocking accessible form controls and inline Rose/Emerald feedback banners. |

---

## 6. PDF Layout & Glyph Safety Specification (`DEFECT-07`)

All vector PDF reports (`AuditOnePager`, `ForensicDeck`, `Chapter1Summary`–`Chapter4ConflictGuard`, `MetricCardsGrid`, `FormulaCallout`, `TableComponents`, `DeckTables`, `PdfFooter`) MUST obey:

1. **Page Geometry & Margin Invariant:** Standardized `14mm` (`39.69pt`) margins (`PDF_PAGE_MARGIN`) on all four edges; isolated `PdfFooter` (`PDF_TYPOGRAPHY.fontSize.footer` = `6.5pt`) anchored in the bottom margin with zero table overlap.
2. **Dynamic Hero Numeral Scaling:** `MetricCardsGrid` scales primary numbers by string length (`15pt` default, `13pt` for `> 12` chars, `11pt` for `> 14` chars) inside isolated `cardTitleBox` and `pillBadge` nodes to prevent title/badge collisions (e.g., `"REALLOCATION YIELD"` clipping).
3. **ASCII / UTF-8 Safe Operator Rule (`DEFECT-07`):**
   - Embedded `CERTIFIED_PDF_FONT` (`DejaVuSans`) guarantees UTF-8 rendering for all 5 supported currencies (`$`, `₹`, `€`, `£`, `¥`) with zero-decimal `¥` rounding (`formatCurrencyMicros`).
   - Mathematical, comparison, and status operators in PDF text nodes MUST use ASCII-safe equivalents so subsetted TrueType glyph tables never emit missing-glyph boxes ("tofu"):
     - Damping constant: `gamma = 0.75` (NEVER `γ ≈ 0.75`)
     - Differential label: `Delta Conversions` / `Boundary Delta:` (NEVER bare `Δ`)
     - Relational operators: `>=` and `<=` (NEVER `≥` or `≤`)
     - Arithmetic operators: `/` and `*` (NEVER `÷` or `×`)
     - Status / list delimiters: `[OK]` or text label and `-` / `|` (NEVER `✓` or `•` where font subsetting may omit symbol blocks)
     - Formula spacing: explicit whitespace around `=`; unspaced `$=` delimiters are forbidden.
4. **Strict `100%` Column Width Summation:** Every PDF table header and body row MUST assign explicit percentage widths totaling exactly `100%` with minimum cell padding of `6pt` vertical and `8pt` horizontal:
   - `TopExclusionsTable`: `34% + 14% + 16% + 20% + 16% = 100%`
   - `SpendWaterfallTable`: `35% + 20% + 15% + 30% = 100%`
   - `ReinvestmentTable`: `40% + 20% + 20% + 20% = 100%`
   - `SafeListConflictsTable`: `38% + 42% + 20% = 100%`
   - `Top Hijacked Search Terms` (`Chapter3SearchTerms`): `36% + 16% + 16% + 14% + 18% = 100%`
5. **Safe Bracket Truncation (`DEFECT-07`):** Row-level search term tokens formatted with match brackets (`[exact]` or `"phrase"`) MUST truncate the inner query string at valid UTF-8 code-point boundaries (preserving grapheme/surrogate integrity) *before* appending ellipsis (`...`) and closing delimiters (`]` or `"`). Raw substring slicing that severs surrogate pairs or orphans opening `[` / `"` delimiters is strictly forbidden.
