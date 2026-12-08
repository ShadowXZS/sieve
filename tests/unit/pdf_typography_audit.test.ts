/**
 * Behavioral & Structural Typography and Layout Audit for Vector PDF Engine
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { AuditOnePager } from '../../src/reports/pdf/AuditOnePager.tsx';
import { ForensicDeck } from '../../src/reports/pdf/ForensicDeck.tsx';
import { Chapter1Summary } from '../../src/reports/pdf/components/Chapter1Summary.tsx';
import { Chapter2Reallocation } from '../../src/reports/pdf/components/Chapter2Reallocation.tsx';
import { FormulaCallout } from '../../src/reports/pdf/components/FormulaCallout.tsx';
import { Chapter3SearchTerms } from '../../src/reports/pdf/components/Chapter3SearchTerms.tsx';
import { TopExclusionsTable, truncateRuleSafely } from '../../src/reports/pdf/components/TableComponents.tsx';
import { generatePdfBlob, verifyPdfSignature } from '../../src/reports/pdf/renderer.ts';
import { calculateReallocationModel, type ReallocationModel } from '../../src/reports/reallocation.ts';
import { computeExecutiveAnalytics } from '../../src/utils/executiveAnalytics.ts';
import type { KPISummary, SieveThresholds } from '../../src/state/useSieveStore.ts';
import type { PersistedNegativeKeyword } from '../../src/workers/protocol.ts';

const BASE_MOCK_KPI: KPISummary = { totalWaste: 18450.5, totalKeywords: 142, avgConfidence: 0.94, collisionCount: 7, exactLockedCount: 7, processedRows: 5000 };
const BASE_MOCK_THRESHOLDS: SieveThresholds = { targetCPA: 45, minClicks: 10, minSpend: 50, minConfidence: 0.85 };
const BASE_MOCK_KEYWORDS: PersistedNegativeKeyword[] = [
  { id: 'kw-1', keyword: 'free download crack software', matchType: 'broad', clicks: 120, cost: 420.5, conversions: 0, marginalWaste: 420.5, confidenceScore: 0.98, hasCollision: false, sha256Hash: 'hash-1', createdAt: 1 },
  { id: 'kw-2', keyword: 'enterprise erp license', matchType: 'exact', clicks: 80, cost: 240.0, conversions: 8, marginalWaste: 0, confidenceScore: 0.92, hasCollision: true, collidingTerm: 'official erp sales portal', sha256Hash: 'hash-2', createdAt: 2 },
];

type PdfNode = { type?: unknown; props?: { children?: unknown; style?: unknown } };

function flattenTree(element: unknown): PdfNode[] {
  if (!element || typeof element !== 'object') return [];
  const el = element as PdfNode;
  if (typeof el.type === 'function') {
    try { return flattenTree((el.type as (p: unknown) => unknown)(el.props)); } catch { return [el]; }
  }
  const nodes: PdfNode[] = [el];
  const children = el.props?.children;
  if (Array.isArray(children)) for (const child of children) nodes.push(...flattenTree(child));
  else if (children && typeof children === 'object') nodes.push(...flattenTree(children));
  return nodes;
}

function getNodeText(node: unknown): string {
  if (!node) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  const children = (node as PdfNode).props?.children;
  if (Array.isArray(children)) return children.map(getNodeText).join('');
  return children ? getNodeText(children) : '';
}

function isLeafTextNode(node: unknown): boolean {
  const children = (node as PdfNode)?.props?.children;
  if (typeof children === 'string' || typeof children === 'number') return true;
  return Array.isArray(children) && children.every((c) => typeof c === 'string' || typeof c === 'number');
}

function getFlattenedStyle(node: PdfNode | undefined): Record<string, unknown> {
  const style = node?.props?.style;
  if (!style) return {};
  if (Array.isArray(style)) return Object.assign({}, ...style.filter(Boolean));
  return typeof style === 'object' ? (style as Record<string, unknown>) : {};
}

function reallocWithJpy(waste: number): ReallocationModel {
  return calculateReallocationModel({ recoveredWaste: waste, marginalCPA: 5000, baselineSpend: 10000000, baselineConversions: 2000, baselineRevenue: 30000000 });
}

describe('PDF Typography & Responsive Container Layout Specification', () => {
  test('MetricCardsGrid dynamic font scaling -> uses 14-16pt for standard figures and <= 12pt for $150M+ figures', async () => {
    const stdRealloc = calculateReallocationModel({ recoveredWaste: BASE_MOCK_KPI.totalWaste, marginalCPA: 45, baselineSpend: 85000, baselineConversions: 850, baselineRevenue: 255000 });
    const stdAnalytics = computeExecutiveAnalytics(BASE_MOCK_KEYWORDS, BASE_MOCK_THRESHOLDS, BASE_MOCK_KPI, '$');
    const stdNode = flattenTree(AuditOnePager({ kpi: BASE_MOCK_KPI, reallocation: stdRealloc, topKeywords: BASE_MOCK_KEYWORDS, analytics: stdAnalytics }))
      .find((n) => isLeafTextNode(n) && getNodeText(n).trim() === stdAnalytics.wasteBleed.formatted);
    const stdSize = Number(getFlattenedStyle(stdNode).fontSize);
    assert.ok(stdSize >= 14 && stdSize <= 16, `Standard card number size (${stdSize}pt) must be in [14, 16]`);

    const entWaste = 150_000_000;
    const entKpi: KPISummary = { ...BASE_MOCK_KPI, totalWaste: entWaste };
    const entRealloc = calculateReallocationModel({ recoveredWaste: entWaste, marginalCPA: 50, baselineSpend: 300_000_000, baselineConversions: 5_000_000, baselineRevenue: 900_000_000 });
    const entAnalytics = computeExecutiveAnalytics(BASE_MOCK_KEYWORDS, BASE_MOCK_THRESHOLDS, entKpi, '$');
    const entNode = flattenTree(AuditOnePager({ organizationTitle: 'MegaCorp', kpi: entKpi, reallocation: entRealloc, topKeywords: BASE_MOCK_KEYWORDS, analytics: entAnalytics }))
      .find((n) => isLeafTextNode(n) && getNodeText(n).trim().includes('$150,000,000'));
    const entSize = Number(getFlattenedStyle(entNode).fontSize);
    assert.ok(entSize <= 12, `$150M+ figure font size (${entSize}pt) must scale down to <= 12pt`);

    const blob = await generatePdfBlob(React.createElement(AuditOnePager, { kpi: entKpi, reallocation: entRealloc, topKeywords: BASE_MOCK_KEYWORDS, analytics: entAnalytics }));
    assert.ok(await verifyPdfSignature(blob), 'Enterprise scale PDF must compile cleanly');
  });

  test('MetricCardsGrid title and badge isolation -> prevents "REALLOCATION YIELD" truncation and unrounded ROAS decimals', () => {
    const realloc = calculateReallocationModel({ recoveredWaste: BASE_MOCK_KPI.totalWaste, marginalCPA: 45, baselineSpend: 85000, baselineConversions: 850, baselineRevenue: 255000 });
    const analytics = computeExecutiveAnalytics(BASE_MOCK_KEYWORDS, BASE_MOCK_THRESHOLDS, BASE_MOCK_KPI, '$');
    const nodes = flattenTree(AuditOnePager({ kpi: BASE_MOCK_KPI, reallocation: realloc, topKeywords: BASE_MOCK_KEYWORDS, analytics }));

    const reallocContainer = nodes.find((n) => {
      const ch = Array.isArray(n.props?.children) ? n.props!.children : [n.props?.children];
      return ch.length === 1 && isLeafTextNode(ch[0]) && getNodeText(ch[0]).trim().toUpperCase() === 'REALLOCATION YIELD';
    });
    assert.ok(reallocContainer, 'Title "REALLOCATION YIELD" must sit in an isolated container node');

    const badgeContainers = nodes.filter((n) => ['Efficiency', 'Secured', 'Elasticity'].includes(getNodeText(n).trim()) && getFlattenedStyle(n).borderRadius !== undefined);
    assert.ok(badgeContainers.length >= 3, 'Status pills must sit in isolated rounded badge containers');

    for (const tree of [
      nodes,
      flattenTree(ForensicDeck({ kpi: BASE_MOCK_KPI, reallocation: realloc, keywords: BASE_MOCK_KEYWORDS, analytics })),
    ]) {
      const roasText = getNodeText(tree.find((n) => isLeafTextNode(n) && getNodeText(n).includes('ROAS Lift'))).trim();
      assert.ok(/\+[0-9]+(\.[0-9])?% ROAS Lift/.test(roasText) && !/\.[0-9]{3,}%/.test(roasText), `ROAS Lift "${roasText}" must round to <= 1 decimal`);
    }
  });

  test('TopExclusionsTable headers -> allocate explicit percentage widths summing to 100% with >= 6pt/8pt cell padding', () => {
    const realloc = calculateReallocationModel({ recoveredWaste: BASE_MOCK_KPI.totalWaste, marginalCPA: 45, baselineSpend: 85000, baselineConversions: 850, baselineRevenue: 255000 });
    const analytics = computeExecutiveAnalytics(BASE_MOCK_KEYWORDS, BASE_MOCK_THRESHOLDS, BASE_MOCK_KPI, '$');
    const nodes = flattenTree(AuditOnePager({ kpi: BASE_MOCK_KPI, reallocation: realloc, topKeywords: BASE_MOCK_KEYWORDS, analytics }));
    const headerRow = nodes.find((n) => Array.isArray(n.props?.children) && n.props!.children.length >= 4 && n.props!.children.map(getNodeText).some((t) => t.includes('Search Term Query') || t.includes('Query Term')))!;
    assert.ok(headerRow, 'Table header row must exist');

    const cells = headerRow.props!.children as PdfNode[];
    let totalPct = 0;
    for (const c of cells) {
      assert.ok(!/%[A-Z]/.test(getNodeText(c)), 'Header must not contain fused %[A-Z] artifact');
      const w = getFlattenedStyle(c).width;
      if (typeof w === 'string' && w.endsWith('%')) totalPct += parseFloat(w);
    }
    assert.ok(Math.abs(totalPct - 100) < 0.5, `Header widths must sum to 100% (got ${totalPct}%)`);

    const rowStyle = getFlattenedStyle(headerRow);
    const hasPad = (Number(rowStyle.paddingVertical) >= 6 || Number(rowStyle.paddingTop) >= 6) && (Number(rowStyle.paddingHorizontal) >= 8 || Number(rowStyle.paddingLeft) >= 8);
    assert.ok(hasPad || cells.every((c) => Number(getFlattenedStyle(c).paddingVertical) >= 6 && Number(getFlattenedStyle(c).paddingHorizontal) >= 8), 'Table headers must have >= 6pt vertical and >= 8pt horizontal padding');
  });

  test('FormulaCallout across AuditOnePager and ForensicDeck -> renders bordered callout with >= 3 distinct sub-elements', () => {
    const realloc = calculateReallocationModel({ recoveredWaste: BASE_MOCK_KPI.totalWaste, marginalCPA: 45, baselineSpend: 85000, baselineConversions: 850, baselineRevenue: 255000 });
    const analytics = computeExecutiveAnalytics(BASE_MOCK_KEYWORDS, BASE_MOCK_THRESHOLDS, BASE_MOCK_KPI, '$');
    for (const tree of [
      AuditOnePager({ kpi: BASE_MOCK_KPI, reallocation: realloc, topKeywords: BASE_MOCK_KEYWORDS, analytics }),
      ForensicDeck({ kpi: BASE_MOCK_KPI, reallocation: realloc, keywords: BASE_MOCK_KEYWORDS, analytics }),
    ]) {
      const box = flattenTree(tree).find((n) => {
        const st = getFlattenedStyle(n);
        const txt = getNodeText(n);
        return (txt.includes('Δ Conversions') || txt.includes('Recovered Waste')) && (st.borderLeftWidth !== undefined || st.borderWidth !== undefined);
      });
      assert.ok(box, 'Bordered formula callout must render');
      assert.ok(flattenTree(box).filter(isLeafTextNode).length >= 3, 'Formula callout must separate label, equation, and substitution nodes');
      assert.ok(!/\$=/.test(getNodeText(box)), 'Formula callout must not contain $= artifact');
    }
  });

  test('AuditOnePager across Blank, 0% Waste, and JPY states -> renders cleanly without NaN or layout collapse', async () => {
    const blankKpi: KPISummary = { totalWaste: 0, totalKeywords: 0, avgConfidence: 0, collisionCount: 0, exactLockedCount: 0, processedRows: 0 };
    const blankRealloc = calculateReallocationModel({ recoveredWaste: 0, marginalCPA: 50 });
    const blankAnalytics = computeExecutiveAnalytics([], BASE_MOCK_THRESHOLDS, blankKpi, '$');
    const blankBlob = await generatePdfBlob(React.createElement(AuditOnePager, { kpi: blankKpi, reallocation: blankRealloc, topKeywords: [], analytics: blankAnalytics }));
    assert.ok(await verifyPdfSignature(blankBlob), 'Blank state must compile to valid %PDF-');

    const zeroWasteText = flattenTree(AuditOnePager({ kpi: { ...BASE_MOCK_KPI, totalWaste: 0 }, reallocation: blankRealloc, topKeywords: [BASE_MOCK_KEYWORDS[1]], analytics: computeExecutiveAnalytics([BASE_MOCK_KEYWORDS[1]], BASE_MOCK_THRESHOLDS, { ...BASE_MOCK_KPI, totalWaste: 0 }, '$') })).map(getNodeText).join(' ');
    assert.ok(zeroWasteText.includes('0.0%'), 'Zero-waste state must display 0.0%');

    const jpyText = flattenTree(AuditOnePager({ currencySymbol: '¥', kpi: BASE_MOCK_KPI, reallocation: reallocWithJpy(BASE_MOCK_KPI.totalWaste), topKeywords: BASE_MOCK_KEYWORDS, analytics: computeExecutiveAnalytics(BASE_MOCK_KEYWORDS, BASE_MOCK_THRESHOLDS, BASE_MOCK_KPI, '¥') })).map(getNodeText).join(' ');
    assert.ok(jpyText.includes('¥'), 'JPY PDF must render clean ¥ symbol');
  });

  test('DEFECT-07 Cobb-Douglas equations and TopExclusionsTable truncation -> emit clean notation and balanced brackets', () => {
    const realloc = calculateReallocationModel({ recoveredWaste: 883905.56, marginalCPA: 50, baselineSpend: 5335509.90, baselineConversions: 126461.70, baselineRevenue: 17238801.23 });
    const analytics = computeExecutiveAnalytics(BASE_MOCK_KEYWORDS, { ...BASE_MOCK_THRESHOLDS, targetCPA: 50 }, { ...BASE_MOCK_KPI, totalWaste: 883905.56 }, '$');

    for (const rendered of [
      flattenTree(AuditOnePager({ kpi: { ...BASE_MOCK_KPI, totalWaste: 883905.56 }, reallocation: realloc, topKeywords: BASE_MOCK_KEYWORDS, analytics })).map(getNodeText).join(' '),
      flattenTree(ForensicDeck({ kpi: { ...BASE_MOCK_KPI, totalWaste: 883905.56 }, reallocation: realloc, keywords: BASE_MOCK_KEYWORDS, analytics })).map(getNodeText).join(' '),
      flattenTree(FormulaCallout({ reallocation: realloc, analytics, currency: '$' })).map(getNodeText).join(' '),
    ]) {
      assert.ok(rendered.includes('Δ Conversions = (Recovered Waste / Marginal CPA) ^ 0.75'), 'Must render Cobb-Douglas power notation');
      assert.ok(!rendered.includes('I_Y') && !rendered.includes('\\approx') && !/\$=/.test(rendered) && !rendered.includes('× 0.75'), 'Must omit legacy LaTeX or linear × 0.75 artifacts');
    }

    const tableText = flattenTree(TopExclusionsTable({
      keywords: [{ id: 'exact-long-1', sha256Hash: 'hash-exact-long', keyword: '[can email marketing platform handle schools and colleges enterprise program]', matchType: 'exact', confidenceScore: 0.95, marginalWaste: 420.5, cost: 420.5, clicks: 30, conversions: 0, hasCollision: true, createdAt: 1 }],
      currency: '$', limit: 6,
    })).map(getNodeText).join(' ');
    assert.strictEqual((tableText.match(/\[/g) || []).length, (tableText.match(/\]/g) || []).length, 'Truncated [exact] terms must keep balanced square brackets');
  });

  test('Issue 6 -> Compiled PDF preserves explicit "/" division operator, lowercase "γ = 0.75", and "Δ" glyphs in pdftotext', async () => {
    const { execFileSync } = await import('node:child_process');
    const realloc = calculateReallocationModel({
      recoveredWaste: 797439.07,
      marginalCPA: 50,
      baselineSpend: 5335509.90,
      baselineConversions: 126461.70,
      baselineRevenue: 17238801.23,
    });
    const kpi = { ...BASE_MOCK_KPI, totalWaste: 797439.07 };
    const analytics = computeExecutiveAnalytics(BASE_MOCK_KEYWORDS, { ...BASE_MOCK_THRESHOLDS, targetCPA: 50 }, kpi, '$');

    const calloutNodes = flattenTree(FormulaCallout({ reallocation: realloc, analytics, currency: '$' }));
    const calloutText = calloutNodes.map(getNodeText).join(' ');
    assert.ok(
      calloutText.includes('/ Marginal CPA'),
      `FormulaCallout must render "/" division operator in substitution line, got: ${calloutText}`
    );
    assert.ok(
      !calloutText.includes('÷'),
      'FormulaCallout must replace fragile "÷" with explicit "/" operator'
    );
    const hasUppercaseBadge = calloutNodes.some((node) => {
      const text = getNodeText(node);
      return text.includes('γ') && getFlattenedStyle(node).textTransform === 'uppercase';
    });
    assert.strictEqual(hasUppercaseBadge, false, 'Badge containing "γ" must not apply textTransform: uppercase (turns γ into Γ)');

    const deckBlob = await generatePdfBlob(
      React.createElement(ForensicDeck, {
        organizationTitle: 'Typography Audit Deck',
        currencySymbol: '$',
        kpi,
        reallocation: realloc,
        keywords: BASE_MOCK_KEYWORDS,
        analytics,
      })
    );
    const pdfText = execFileSync('pdftotext', ['-', '-'], {
      input: Buffer.from(await deckBlob.arrayBuffer()),
      encoding: 'utf8',
    });
    assert.ok(pdfText.includes('γ = 0.75'), 'Compiled PDF text must preserve lowercase γ = 0.75 (not Γ)');
    assert.ok(pdfText.includes('Δ'), 'Compiled PDF text must preserve Δ glyph');
    assert.ok(pdfText.includes('Marginal CPA ($50.00)') && !pdfText.includes('÷'), 'Compiled PDF must render clean "/" substitution formula without ÷');
  });

  test('Round 2 Defects 4 & 6 -> PDF table widens SEARCH TERM QUERY to 50%, truncates <= 34 chars, renders EXACT, keeps columns unswapped, and emits zero stray $ delimiters', async () => {
    const { execFileSync } = await import('node:child_process');
    const urlKeywords: PersistedNegativeKeyword[] = [
      { id: 'u1', sha256Hash: 'u1', keyword: 'www.techbuyerforum.org/threads/desk-setup-2026?page=26', matchType: 'broad', clicks: 2077, cost: 6585.95, conversions: 0, marginalWaste: 6585.95, confidenceScore: 0.99, hasCollision: true, createdAt: 1 },
      { id: 'u2', sha256Hash: 'u2', keyword: 'www.coffeebrewershub.com/tutorials/dial-in-shots?page=6', matchType: 'broad', clicks: 1782, cost: 5911.99, conversions: 0, marginalWaste: 5911.99, confidenceScore: 0.99, hasCollision: true, createdAt: 2 },
      { id: 'u3', sha256Hash: 'u3', keyword: 'www.officegearlab.com/reviews/best-chairs?page=7', matchType: 'broad', clicks: 1608, cost: 5531.45, conversions: 0, marginalWaste: 5531.45, confidenceScore: 0.99, hasCollision: true, createdAt: 3 },
    ];
    for (const kw of urlKeywords) {
      const truncated = truncateRuleSafely(kw.keyword, 34);
      assert.ok(truncated.length <= 34 && truncated.endsWith('...'), `Truncated URL "${truncated}" must be <= 34 chars ending with ...`);
    }

    const tableNodes = flattenTree(TopExclusionsTable({ keywords: urlKeywords, currency: '$', limit: 6, showConfidence: false }));
    const headerRow = tableNodes.find((n) => Array.isArray(n.props?.children) && n.props!.children.length >= 4 && n.props!.children.map(getNodeText).some((t) => t.includes('Search Term Query')))!;
    const headerCells = headerRow.props!.children as PdfNode[];
    assert.strictEqual(getFlattenedStyle(headerCells[0]).width, '50%', 'SEARCH TERM QUERY header must allocate 50% width');

    const kpi: KPISummary = {
      ...BASE_MOCK_KPI,
      totalWaste: 797439.07,
      exactLockedCount: 6,
      accountBaseline: { totalSpendMicros: 5_335_509_900_000n, totalConvValueMicros: 17_238_801_230_000n, totalConversionsMicros: 126_461_700_000n },
    };
    const realloc = calculateReallocationModel({ recoveredWaste: 797439.07, marginalCPA: 50, baselineSpend: 5335509.90, baselineConversions: 126461.70, baselineRevenue: 17238801.23 });
    const analytics = computeExecutiveAnalytics(urlKeywords, { ...BASE_MOCK_THRESHOLDS, targetCPA: 50 }, kpi, '$');

    const onePagerBlob = await generatePdfBlob(React.createElement(AuditOnePager, { kpi, reallocation: realloc, topKeywords: urlKeywords, analytics }));
    const onePagerPdfText = execFileSync('pdftotext', ['-', '-'], { input: Buffer.from(await onePagerBlob.arrayBuffer()), encoding: 'utf8' });
    assert.ok(!onePagerPdfText.includes('$[') && !onePagerPdfText.includes('$='), 'AuditOnePager PDF must contain zero stray LaTeX $ delimiters');
    assert.ok(!onePagerPdfText.includes('BROAD'), 'Colliding rows in AuditOnePager must render EXACT rather than BROAD');
    assert.ok(onePagerPdfText.includes('EXACT'), 'AuditOnePager table must render EXACT');
    assert.ok(!/desko-SD|tutoria\s*SAIAD|besBROAD/.test(onePagerPdfText), 'Truncated URLs must never collide into Column 2');
    const footerIdx = onePagerPdfText.indexOf('Generated via Sieve');
    const safetyIdx = onePagerPdfText.indexOf('SAFETY');
    assert.ok(safetyIdx > 0 && safetyIdx < footerIdx, 'SAFETY header must stay in table header before footer, not displaced to page bottom');

    const ch3Tree = Chapter3SearchTerms({ keywords: urlKeywords, analytics, currency: '$' });
    const ch3Text = flattenTree(ch3Tree).map(getNodeText).join(' ');
    assert.ok(ch3Text.includes('Boundary Spread Delta (Δ):'), 'Chapter 3 must render clean Boundary Spread Delta (Δ)');
    assert.ok(!ch3Text.includes('$['), 'Chapter 3 must contain zero $[ artifacts');
  });

  test('Polish Items 2 & 4a -> PDFs emit clean Unicode glyphs without raw LaTeX delimiters and show unique search terms evaluated', async () => {
    const { execFileSync } = await import('node:child_process');
    const kpi: KPISummary & { totalUniqueQueries?: number } = {
      ...BASE_MOCK_KPI,
      totalKeywords: 92942,
      totalUniqueQueries: 92942,
      totalWaste: 797439.07,
      accountBaseline: { totalSpendMicros: 5_335_509_900_000n, totalConvValueMicros: 17_238_801_230_000n, totalConversionsMicros: 126_461_700_000n },
    };
    const realloc = calculateReallocationModel({ recoveredWaste: 797439.07, marginalCPA: 50, baselineSpend: 5335509.90, baselineConversions: 126461.70, baselineRevenue: 17238801.23 });
    const rawAnalytics = computeExecutiveAnalytics(BASE_MOCK_KEYWORDS, { ...BASE_MOCK_THRESHOLDS, targetCPA: 50 }, kpi, '$');
    const analytics = { ...rawAnalytics, exploratoryRisk: { ...rawAnalytics.exploratoryRisk, boundaryDelta: 0.19, formattedBoundaryDelta: '$0.19' } };

    const onePagerText = flattenTree(AuditOnePager({ kpi, reallocation: realloc, topKeywords: BASE_MOCK_KEYWORDS, analytics })).map(getNodeText).join(' ');
    const ch1Text = flattenTree(Chapter1Summary({ organizationTitle: 'Audit', accentColor: '#10b981', kpi, reallocation: realloc, analytics, wastePercentage: 14.9 })).map(getNodeText).join(' ');
    const ch2Text = flattenTree(Chapter2Reallocation({ kpi, reallocation: realloc, analytics, currency: '$' })).map(getNodeText).join(' ');
    const ch3Text = flattenTree(Chapter3SearchTerms({ keywords: BASE_MOCK_KEYWORDS, analytics, currency: '$' })).map(getNodeText).join(' ');
    const formulaText = flattenTree(FormulaCallout({ reallocation: realloc, analytics, currency: '$' })).map(getNodeText).join(' ');

    assert.ok(formulaText.includes('[γ = 0.75 Cobb-Douglas Damping]'), 'FormulaCallout must render [γ = 0.75 Cobb-Douglas Damping]');
    assert.ok(/\+[0-9,]+\.[0-9]{2} incremental acquisitions/.test(formulaText) && !formulaText.trim().startsWith('=') && !formulaText.includes('= +'), 'FormulaCallout outcome must render clean +X.XX incremental acquisitions without $= or = +');
    for (const txt of [onePagerText, ch2Text, ch3Text, formulaText]) {
      assert.ok(!txt.includes('$I_') && !txt.includes('$='), 'Vector PDF text must contain zero raw $I_Y or $= LaTeX delimiters');
    }
    assert.ok(ch3Text.includes('Boundary Spread Delta (\u0394): $0.19'), 'Chapter 3 must render Boundary Spread Delta (Δ): $0.19');

    for (const cardText of [onePagerText, ch1Text]) {
      assert.ok(cardText.includes('92,942 unique search terms evaluated'), `KPI card sub-label must read "92,942 unique search terms evaluated", got: ${cardText}`);
      assert.ok(!cardText.includes('non-converting tokens'), 'KPI card sub-label must not say "non-converting tokens"');
    }

    const blob = await generatePdfBlob(React.createElement(AuditOnePager, { kpi, reallocation: realloc, topKeywords: BASE_MOCK_KEYWORDS, analytics }));
    const extracted = execFileSync('pdftotext', ['-', '-'], { input: Buffer.from(await blob.arrayBuffer()), encoding: 'utf8' }).replace(/\s+/g, ' ');
    assert.ok(extracted.includes('92,942 unique search terms evaluated'), `Compiled PDF must contain 92,942 unique search terms evaluated, got: ${extracted}`);
    assert.ok(extracted.includes('γ = 0.75 Cobb-Douglas Damping'), 'Compiled PDF must contain γ = 0.75 Cobb-Douglas Damping');
    assert.ok(!extracted.includes('$I_') && !extracted.includes('$='), 'Compiled PDF must contain zero raw $I_Y or $= LaTeX delimiters');
  });
});
