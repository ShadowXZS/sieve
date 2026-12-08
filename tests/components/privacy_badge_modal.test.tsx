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
import { PrivacyBadgeModal } from '../../src/components/privacy/PrivacyBadgeModal.tsx';
import { AuditOnePager } from '../../src/reports/pdf/AuditOnePager.tsx';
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
});
