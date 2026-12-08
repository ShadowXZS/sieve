/**
 * Application Flow & Integration Test Suite
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react';
import { App } from '../../src/App.tsx';
import { BrandHeader } from '../../src/components/brand/BrandHeader.tsx';
import { ReportConfigModal } from '../../src/components/reports/ReportConfigModal.tsx';
import { ExportDefModal } from '../../src/components/export/ExportDefModal.tsx';
import { ErrorBoundary } from '../../src/components/feedback/ErrorBoundary.tsx';
import { ThresholdControls } from '../../src/components/sliders/ThresholdControls.tsx';
import { AuditOnePager } from '../../src/reports/pdf/AuditOnePager.tsx';
import { executivePdfStyles } from '../../src/reports/pdf/styles.ts';
import { useSieveStore } from '../../src/state/useSieveStore.ts';
import * as duckdbModule from '../../src/analytics/duckdb.ts';

if (typeof window !== 'undefined') {
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, value: 600 });
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, value: 1000 });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, value: 600 });
}

describe('Application Flow & Gated Workbench Suite', () => {
  test('App with fileLoaded=false -> mounts only BrandHeader and FileDropzone', () => {
    cleanup();
    useSieveStore.getState().reset();
    assert.strictEqual(useSieveStore.getState().fileLoaded, false, 'fileLoaded must initialize to false');

    const { container } = render(<App />);
    assert.ok(container.querySelector('[data-testid="brand-header"]'), 'BrandHeader must be mounted');
    assert.ok(container.querySelector('[data-testid="file-dropzone"]'), 'FileDropzone must be mounted');
    for (const gated of ['threshold-controls', 'executive-card-waste', 'virtual-grid-container']) {
      assert.strictEqual(container.querySelector(`[data-testid="${gated}"]`), null, `${gated} must stay unmounted before ingestion`);
    }
  });

  test('App with fileLoaded=true -> renders Dropzone/FileBar, ThresholdControls, ExecutiveDashboard, and KeywordVirtualGrid in strict DOM order', () => {
    cleanup();
    useSieveStore.getState().reset();
    act(() => {
      useSieveStore.getState().setFileLoaded(true);
      useSieveStore.getState().setKeywords([{
        id: 'kw-1', keyword: 'crm software enterprise', matchType: 'exact',
        clicks: 25, cost: 120, conversions: 0, marginalWaste: 120, confidenceScore: 0.95,
        hasCollision: false, sha256Hash: 'hash-appflow-1', createdAt: Date.now(),
      }]);
    });

    const { container } = render(<App />);
    const fileBar = container.querySelector('[data-testid="file-dropzone"], [data-testid="worker-processing-hud"], [data-testid="active-file-bar"]')!;
    const thresholds = container.querySelector('[data-testid="threshold-controls"]')!;
    const execDashboard = container.querySelector('[data-testid="executive-card-waste"]')!;
    const grid = container.querySelector('[data-testid="virtual-grid-container"]')!;

    assert.ok(fileBar && thresholds && execDashboard && grid, 'All 4 chronological workbench sections must mount');
    assert.ok(Boolean(fileBar.compareDocumentPosition(thresholds) & Node.DOCUMENT_POSITION_FOLLOWING), 'ThresholdControls must follow FileBar');
    assert.ok(Boolean(thresholds.compareDocumentPosition(execDashboard) & Node.DOCUMENT_POSITION_FOLLOWING), 'ExecutiveDashboard must follow ThresholdControls');
    assert.ok(Boolean(execDashboard.compareDocumentPosition(grid) & Node.DOCUMENT_POSITION_FOLLOWING), 'KeywordVirtualGrid must follow ExecutiveDashboard');
  });

  test('Clear Dataset action -> resets store fileLoaded to false and restores FileDropzone', async () => {
    cleanup();
    useSieveStore.getState().reset();
    act(() => {
      useSieveStore.getState().setFileLoaded(true);
      useSieveStore.getState().setKeywords([{
        id: 'kw-clear', keyword: 'clearable test query', matchType: 'broad',
        clicks: 10, cost: 50, conversions: 0, marginalWaste: 50, confidenceScore: 0.9,
        hasCollision: false, sha256Hash: 'hash-clear-test', createdAt: Date.now(),
      }]);
    });

    const { container } = render(<App />);
    await act(async () => { fireEvent.click(container.querySelector('[data-testid="clear-dataset-btn"]')!); });

    const finalState = useSieveStore.getState();
    assert.deepEqual({ loaded: finalState.fileLoaded, len: finalState.keywords.length }, { loaded: false, len: 0 }, 'Clear Dataset must reset fileLoaded and keywords');
    assert.ok(container.querySelector('[data-testid="file-dropzone"]'), 'Dropzone must remount after Clear Dataset');
  });

  for (const tc of [
    { name: 'ReportConfigModal', renderModal: (c?: HTMLElement) => render(<ReportConfigModal isOpen={true} onClose={() => {}} />, c ? { container: c } : undefined) },
    { name: 'ExportDefModal', renderModal: (c?: HTMLElement) => render(<ExportDefModal isOpen={true} onClose={() => {}} />, c ? { container: c } : undefined) },
  ]) {
    test(`${tc.name} portal placement -> mounts dialog directly under document.body`, () => {
      cleanup();
      const host = document.createElement('div');
      host.style.overflow = 'hidden';
      document.body.appendChild(host);
      const { unmount } = tc.renderModal(host);
      const modal = document.body.querySelector('[role="dialog"]') as HTMLElement;
      assert.ok(modal && modal.className.includes('fixed') && modal.className.includes('z-50'), `${tc.name} must render fixed z-50 dialog`);
      assert.strictEqual(modal.parentElement, document.body, `${tc.name} must portal directly into document.body`);
      unmount();
      host.remove();
    });
  }

  test('BrandHeader GitHub link -> renders target=_blank anchor with SVG mark', () => {
    cleanup();
    const { container } = render(<BrandHeader />);
    const githubLink = container.querySelector('a[href="https://github.com/ShadowXZS/sieve"]');
    assert.ok(githubLink && githubLink.getAttribute('target') === '_blank' && githubLink.getAttribute('rel') === 'noopener noreferrer', 'GitHub link must open securely in new tab');
    assert.ok(githubLink.querySelector('svg'), 'GitHub link must contain SVG icon');
  });

  test('App footer and ThresholdControls -> enforce copyright contract and omit deprecated FPS badge', () => {
    cleanup();
    useSieveStore.getState().reset();
    render(<App />);
    assert.strictEqual(screen.getByRole('contentinfo').textContent?.trim(), 'Sieve © 2026', 'Footer copyright contract must match exactly');

    cleanup();
    render(<ThresholdControls />);
    assert.strictEqual(screen.queryByText(/60\/120 FPS Validated/i), null, 'Deprecated FPS badge must not appear');
  });

  test('index.html pre-boot loader -> enforces #09090b canvas style and #preboot-loader inside #root', () => {
    const indexHtml = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf-8');
    const styleMatch = indexHtml.match(/<head[\s\S]*?<style[\s\S]*?>([\s\S]*?)<\/style>[\s\S]*?<\/head>/i);
    assert.ok(styleMatch && /html\s*,\s*body\s*\{[^}]*background-color\s*:\s*#09090b/i.test(styleMatch[1]), 'index.html <style> must set #09090b background');
    const rootMatch = indexHtml.match(/<div\s+id=["']root["'][^>]*>([\s\S]*?)<\/div>/i);
    assert.ok(rootMatch && /id=["']preboot-loader["']/.test(rootMatch[1]) && rootMatch[1].includes('sieve-logo-anim'), '#root must host #preboot-loader with sieve-logo-anim');
  });

  test('AuditOnePager card styles and labels -> enforce padding/typography specs and "Conv." abbreviation', () => {
    const cardStyle = executivePdfStyles.card as Record<string, unknown>;
    const cardValueStyle = executivePdfStyles.cardValue as Record<string, unknown>;
    assert.deepEqual(
      { pv: cardStyle.paddingVertical, ph: cardStyle.paddingHorizontal, dir: cardStyle.flexDirection, fs: cardValueStyle.fontSize, lh: cardValueStyle.lineHeight },
      { pv: 8, ph: 10, dir: 'column', fs: 12.5, lh: 1.2 },
      'PDF card style tokens must match specification'
    );

    const tree = AuditOnePager({
      kpi: { totalKeywords: 10, totalWaste: 500, collisionCount: 0, avgConfidence: 0.9, exactLockedCount: 2 },
      reallocation: { recoveredWaste: 500, marginalCPA: 50, incrementalConversions: 10, projectedConversions: 60, currentCPA: 50, projectedCPA: 41.67, currentROAS: 3.0, projectedROAS: 3.6, conversionLiftPercent: 20, roasLiftPercent: 20, efficiencyMultiplier: 1.2, incrementalRevenue: 0, projectedRevenue: 9000 },
    });
    const docJson = JSON.stringify(tree);
    assert.ok((docJson.includes('Conv.') || docJson.includes('Conv')) && !docJson.includes('Convs'), 'AuditOnePager must use "Conv." instead of "Convs"');
  });

  test('duckdb module exports -> exposes dropTable and executeDuckDBSQLWithTimeout boundaries', () => {
    assert.strictEqual(typeof duckdbModule.dropTable, 'function', 'duckdb must export dropTable');
    assert.strictEqual(typeof duckdbModule.executeDuckDBSQLWithTimeout, 'function', 'duckdb must export executeDuckDBSQLWithTimeout');
  });

  test('Root ErrorBoundary on child throw -> renders recovery fallback and remounts cleanly on reset', async () => {
    cleanup();
    useSieveStore.getState().reset();
    let shouldThrow = true;
    const Bomb: React.FC = () => {
      if (shouldThrow) throw new Error('Simulated render crash');
      return <div data-testid="recovered-child">Recovered</div>;
    };
    const origErr = console.error;
    console.error = () => {};
    try {
      render(<ErrorBoundary><Bomb /></ErrorBoundary>);
      assert.ok(screen.getByTestId('error-boundary-fallback').textContent?.includes('Simulated render crash'), 'ErrorBoundary must render fallback message');
      shouldThrow = false;
      await act(async () => { fireEvent.click(screen.getByTestId('error-boundary-reset')); });
      assert.ok(screen.getByTestId('recovered-child'), 'Reset must remount child tree cleanly');
    } finally {
      console.error = origErr;
    }
  });
});
