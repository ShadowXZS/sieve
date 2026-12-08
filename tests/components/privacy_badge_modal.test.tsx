/**
 * Privacy Badge Modal & Zero-Leak Attestation UI Component Test Suite
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react';
import { BrandHeader } from '../../src/components/brand/BrandHeader.tsx';
import { ExportDefModal } from '../../src/components/export/ExportDefModal.tsx';
import { ReportConfigModal } from '../../src/components/reports/ReportConfigModal.tsx';
import { ReportSettingsForm } from '../../src/components/reports/ReportSettingsForm.tsx';
import { LongTailTabContent } from '../../src/components/dashboard/drawer/LongTailTabContent.tsx';
import { PrivacyBadgeModal } from '../../src/components/privacy/PrivacyBadgeModal.tsx';
import { AuditOnePager } from '../../src/reports/pdf/AuditOnePager.tsx';
import { calculateReallocationModel } from '../../src/reports/reallocation.ts';
import { useSieveStore } from '../../src/state/useSieveStore.ts';
import { generateZeroLeakAttestation } from '../../src/crypto/privacy_monitor.ts';
import type { PersistedNegativeKeyword } from '../../src/workers/protocol.ts';

const SAMPLE_KEYWORDS_WITH_PII: PersistedNegativeKeyword[] = [
  { id: 'kw-pii-1', keyword: 'order receipt john.smith@company.com urgent', formattedRule: '[order receipt john.smith@company.com urgent]', matchType: 'exact', clicks: 15, cost: 45.0, conversions: 0, marginalWaste: 45.0, confidenceScore: 0.95, hasCollision: false, clusterId: 'cluster-1', sha256Hash: 'hash-pii-1', createdAt: Date.now(), campaignId: 'camp-1', adGroupId: 'ag-1' },
  { id: 'kw-pii-2', keyword: 'customer care call 555-123-4567 direct', formattedRule: '"customer care call 555-123-4567 direct"', matchType: 'phrase', clicks: 28, cost: 95.0, conversions: 0, marginalWaste: 95.0, confidenceScore: 0.92, hasCollision: false, clusterId: 'cluster-2', sha256Hash: 'hash-pii-2', createdAt: Date.now(), campaignId: 'camp-2', adGroupId: 'ag-2' },
  { id: 'kw-clean-3', keyword: 'cheap running shoes online', formattedRule: '[cheap running shoes online]', matchType: 'exact', clicks: 50, cost: 120.0, conversions: 0, marginalWaste: 120.0, confidenceScore: 0.98, hasCollision: false, clusterId: 'cluster-3', sha256Hash: 'hash-clean-3', createdAt: Date.now(), campaignId: 'camp-3', adGroupId: 'ag-3' },
];

describe('Privacy Attestation & Release Hardening UI', () => {
  test('BrandHeader Zero-Leak Attestation badge -> displays 0 B readout and invokes onOpenPrivacyModal', () => {
    cleanup();
    let modalOpened = false;
    render(<BrandHeader onOpenPrivacyModal={() => { modalOpened = true; }} />);
    const badge = screen.getByTestId('header-zero-leak-badge');
    assert.ok(badge.textContent?.includes('Zero-Leak Attestation') && badge.textContent?.includes('0 B'), 'Badge must render 0 B attestation label');
    fireEvent.click(badge);
    assert.strictEqual(modalOpened, true, 'Badge click must invoke onOpenPrivacyModal');
  });

  test('ExportDefModal PII Scrubber toggle -> defaults to Redacted and reveals raw PII only when toggled off', () => {
    cleanup();
    render(<ExportDefModal isOpen={true} onClose={() => {}} keywords={SAMPLE_KEYWORDS_WITH_PII} />);
    const toggle = screen.getByTestId('export-pii-toggle');
    assert.ok(toggle.textContent?.includes('PII Scrubber: Redacted'), 'PII scrubber must default to Redacted');
    assert.ok(screen.getByText(/\[REDACTED_EMAIL\]/) && screen.getByText(/\[REDACTED_PHONE\]/), 'Preview must mask email and phone tokens');
    assert.strictEqual(screen.queryByText(/john\.smith@company\.com/), null, 'Raw email must stay hidden while scrubbed');

    fireEvent.click(toggle);
    assert.ok(toggle.textContent?.includes('PII Scrubber: Raw') && screen.getByText(/john\.smith@company\.com/), 'Toggling scrubber off must display raw preview');
  });

  test('ReportConfigModal PII scrubbing toggle -> defaults checked and updates state on click', () => {
    cleanup();
    render(<ReportConfigModal isOpen={true} onClose={() => {}} />);
    const piiToggle = screen.getByTestId('report-pii-scrub-toggle') as HTMLInputElement;
    assert.strictEqual(piiToggle.checked, true, 'Report PII scrub toggle must default to checked');
    fireEvent.click(piiToggle);
    assert.strictEqual(piiToggle.checked, false, 'Report PII scrub toggle must uncheck on click');
  });

  test('PrivacyBadgeModal certificate & vault controls -> verifies 0 bytes egress, validates passphrase inline, and closes on Escape', async () => {
    cleanup();
    const attestation = await generateZeroLeakAttestation({
      sessionId: 'session_ui_test', datasetRecordCount: 15000,
      totalWasteRecovered: 4200.0, exclusionsCount: 120, piiTokensRedacted: 3,
    });
    let closed = false;
    render(<PrivacyBadgeModal isOpen={true} onClose={() => { closed = true; }} sessionAuditHash={attestation.sessionHash} attestation={attestation} />);

    for (const copy of [/Zero-Leak Attestation Certificate/i, /0 Bytes Transmitted/i, /0 Bytes Egress/i]) {
      assert.ok(screen.getByText(copy), `Modal must display ${copy}`);
    }
    await act(async () => { fireEvent.click(screen.getByTestId('verify-attestation-btn')); });
    assert.ok(await screen.findByText(/Cryptographically Verified: 0 Bytes Egressed/i), 'Verify action must confirm 0 bytes egressed');
    assert.ok(screen.getByTestId('download-attestation-btn'), 'Download attestation button must mount');

    await act(async () => { fireEvent.click(screen.getByTestId('save-vault-btn')); });
    assert.ok(screen.getByTestId('vault-status-banner').textContent?.includes('at least 8 characters'), 'Short vault passphrase must show inline validation banner');

    await act(async () => { fireEvent.keyDown(window, { key: 'Escape', code: 'Escape' }); });
    assert.strictEqual(closed, true, 'Escape key must invoke onClose');
  });

  test('AuditOnePager with redactPii=true -> scrubs emails and phones from PDF element tree', () => {
    cleanup();
    const doc = AuditOnePager({
      kpi: { totalWaste: 260.0, totalKeywords: 3, avgConfidence: 0.95, collisionCount: 0, exactLockedCount: 0 },
      reallocation: { recoveredWaste: 260.0, currentCPA: 50.0, projectedCPA: 45.0, marginalCPA: 40.0, currentROAS: 2.5, projectedROAS: 2.8, roasLiftPercent: 12.0, incrementalConversions: 6.5, projectedConversions: 0, efficiencyMultiplier: 1.12, conversionLiftPercent: 8.5, incrementalRevenue: 0, projectedRevenue: 0 },
      topKeywords: SAMPLE_KEYWORDS_WITH_PII,
      redactPii: true,
    });
    const jsonTree = JSON.stringify(doc);
    assert.ok(jsonTree.includes('[REDACTED_EMAIL]') && jsonTree.includes('[REDACTED_PHONE]'), 'PDF tree must contain redacted PII placeholders');
    assert.strictEqual(jsonTree.includes('john.smith@company.com'), false, 'PDF tree must never leak raw email');
  });

  test('Polish Item 1: ReportSettingsForm & ReportConfigModal -> render live +0.9% lift, 1.19x multiplier, and +0.0% / 1.00x zero-conversion fallbacks', () => {
    cleanup();
    const liveRealloc = {
      ...calculateReallocationModel({
        recoveredWaste: 797439.07,
        marginalCPA: 50,
        baselineSpend: 5335509.90,
        baselineConversions: 126461.70,
        baselineRevenue: 17238801.23,
      }),
      incrementalConversions: 1138.1553,
      projectedConversions: 127599.8553,
      conversionLiftPercent: (1138.1553 / 126461.70) * 100,
    };
    const liveKpi = {
      totalWaste: 797439.07,
      totalKeywords: 92942,
      collisionCount: 6,
      avgConfidence: 0.94,
      exactLockedCount: 6,
      reallocationYieldConvs: 1138.1553,
      accountBaseline: { totalSpend: 5335509.90, totalConversions: 126461.70, totalConvValue: 17238801.23 },
    };

    render(
      <ReportSettingsForm
        reportType="one_pager"
        setReportType={() => {}}
        organizationTitle="Audit Org"
        setOrganizationTitle={() => {}}
        accentColor="#10b981"
        setAccentColor={() => {}}
        marginalCPA={50}
        setMarginalCPA={() => {}}
        notes=""
        setNotes={() => {}}
        redactPii={true}
        setRedactPii={() => {}}
        reallocation={liveRealloc}
        kpi={liveKpi}
        currency="$"
        errorMessage={null}
      />
    );
    assert.ok(screen.getByText('+0.9%'), 'ReportSettingsForm must render live +0.9% conversion lift');
    assert.ok(screen.getByText('1.19x'), 'ReportSettingsForm must render live 1.19x efficiency multiplier');

    cleanup();
    const zeroRealloc = calculateReallocationModel({ recoveredWaste: 1000, marginalCPA: 50, baselineSpend: 5000, baselineConversions: 0, baselineRevenue: 0 });
    render(
      <ReportSettingsForm
        reportType="one_pager"
        setReportType={() => {}}
        organizationTitle="Zero Conv Org"
        setOrganizationTitle={() => {}}
        accentColor="#10b981"
        setAccentColor={() => {}}
        marginalCPA={50}
        setMarginalCPA={() => {}}
        notes=""
        setNotes={() => {}}
        redactPii={true}
        setRedactPii={() => {}}
        reallocation={zeroRealloc}
        kpi={{ totalWaste: 1000, totalKeywords: 10, collisionCount: 0, avgConfidence: 0.9, exactLockedCount: 0 }}
        currency="$"
        errorMessage={null}
      />
    );
    assert.ok(screen.getByText('+0.0%'), 'Zero-conversion fallback must render +0.0% instead of +0%');
    assert.ok(screen.getByText('1.00x'), 'Zero-conversion fallback must render 1.00x instead of 1x');
    assert.strictEqual(document.body.textContent?.includes('NaN'), false, 'Preview must never display NaN');
    assert.strictEqual(document.body.textContent?.includes('Infinity'), false, 'Preview must never display Infinity');

    cleanup();
    useSieveStore.getState().reset();
    useSieveStore.getState().handleParseSuccess({
      records: [
        { id: 'r1', sha256Hash: 'r1', keyword: 'free software download', matchType: 'broad', clicks: 200, cost: 797439.07, conversions: 0, marginalWaste: 797439.07, confidenceScore: 0.96, hasCollision: false, createdAt: 1 },
      ],
      summary: {
        totalWaste: 797439.07,
        totalKeywords: 92942,
        reallocationYieldConvs: 1138.1553,
        accountBaseline: { totalSpend: 5335509.90, totalConversions: 126461.70, totalConvValue: 17238801.23 },
      },
      currency: '$',
    });
    render(<ReportConfigModal isOpen={true} onClose={() => {}} />);
    assert.ok(screen.getByText('1.19x'), 'ReportConfigModal must hydrate live 1.19x efficiency multiplier from store baseline');
    assert.strictEqual(screen.queryByText('+0%'), null, 'ReportConfigModal must not display static +0%');
    assert.strictEqual(screen.queryByText('1x'), null, 'ReportConfigModal must not display static 1x');
    useSieveStore.getState().reset();
  });

  test('Polish Item 4b: LongTailTabContent -> applies pr-4 right padding to WASTE header and cells', () => {
    cleanup();
    render(
      <LongTailTabContent
        longTail={{
          total_long_tail_queries: 1200,
          total_long_tail_cost: 125432.89,
          total_long_tail_waste: 125432.89,
          total_long_tail_clicks: 1850,
          identified_root_tokens_count: 1,
          root_tokens: [{ token: 'free', query_count: 420, total_clicks: 650, total_cost: 125432.89, total_conversions: 0, waste: 125432.89 }],
          stopwords_excluded: true,
          max_sub_click_threshold: 2,
        }}
        filteredRootTokens={[{ token: 'free', query_count: 420, total_clicks: 650, total_cost: 125432.89, total_conversions: 0, waste: 125432.89 }]}
        currency="$"
        copiedToken={null}
        onCopy={() => {}}
      />
    );
    const wasteHeader = screen.getByText('Waste');
    const wasteCell = screen.getAllByText('$125,432.89').find((el) => el.className.includes('col-span-2'));
    assert.ok(wasteHeader.className.includes('pr-4'), 'WASTE column header must include pr-4 padding');
    assert.ok(wasteCell?.className.includes('pr-4'), 'WASTE column data cell must include pr-4 padding');
  });

  test('Polish Item 3: ExportDefModal -> uniformly wraps EXACT rules including trailing-digit terms in [brackets] in 4-column TSV', () => {
    cleanup();
    const edgeKeywords: PersistedNegativeKeyword[] = [
      { id: 'ex-1', sha256Hash: 'ex-1', keyword: 'wireless mechanical keyboard assembly instructions', matchType: 'exact', clicks: 20, cost: 80, conversions: 0, marginalWaste: 80, confidenceScore: 0.96, hasCollision: false, createdAt: 1, firstSeenCampaign: 'Camp_Keyboards', scope: { campaign: 'Camp_Keyboards', adGroup: 'Exact_Group' } },
      { id: 'ex-2', sha256Hash: 'ex-2', keyword: 'adjustable dumbbells series 80', matchType: 'EXACT' as unknown as 'exact', clicks: 15, cost: 65, conversions: 0, marginalWaste: 65, confidenceScore: 0.95, hasCollision: false, createdAt: 2, firstSeenCampaign: 'Camp_Fitness', scope: { campaign: 'Camp_Fitness', adGroup: 'Exact_Group' } },
    ];
    render(<ExportDefModal isOpen={true} onClose={() => {}} keywords={edgeKeywords} />);
    const txt = document.body.textContent ?? '';
    assert.ok(txt.includes('Campaign\tAd Group\tKeyword Text\tCriterion Type'), 'Primary preview must use 4-column Google Ads Editor TSV header');
    assert.ok(txt.includes('[wireless mechanical keyboard assembly instructions]\tExact'), 'Long EXACT rule must be wrapped in [brackets]');
    assert.ok(txt.includes('[adjustable dumbbells series 80]\tExact'), 'Trailing-digit EXACT rule must be wrapped in [brackets]');
    assert.ok(screen.getByText(/sieve-google-ads-editor\.tsv/i), 'Primary download must be sieve-google-ads-editor.tsv');
  });
});
