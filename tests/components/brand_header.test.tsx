/**
 * BrandHeader & Brand Integration Test Suite
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { render, screen, cleanup } from '@testing-library/react';
import { BrandHeader } from '../../src/components/brand/BrandHeader.tsx';
import { SieveLogo } from '../../src/components/brand/SieveLogo.tsx';
import { App } from '../../src/App.tsx';
import { WorkerProcessingHUD } from '../../src/components/hud/WorkerProcessingHUD.tsx';
import { ExportDefModal } from '../../src/components/export/ExportDefModal.tsx';
import { ReportConfigModal } from '../../src/components/reports/ReportConfigModal.tsx';
import type { PersistedNegativeKeyword } from '../../src/workers/protocol.ts';

test('BrandHeader wordmark -> renders "SIEVE" with enlarged bold/black typography and omits legacy sprint badges', () => {
  cleanup();
  const { container } = render(<BrandHeader />);
  const wordmark = screen.getByText('SIEVE');
  assert.ok(/text-(2xl|3xl|4xl)/.test(wordmark.className), `Expected text-2xl+ on wordmark, got "${wordmark.className}"`);
  assert.ok(/font-(black|extrabold|bold)/.test(wordmark.className), `Expected bold/black weight, got "${wordmark.className}"`);

  for (const legacyText of ['Phase 7', 'WASM Analytical Pipeline', 'Bayesian Posteriori', 'Load 10k Demo']) {
    assert.strictEqual(container.textContent?.includes(legacyText), false, `Header must omit legacy text "${legacyText}"`);
  }
  assert.strictEqual(screen.queryByRole('button', { name: /10k demo/i }), null, 'Header must not expose 10k demo button');
});

for (const size of ['xs', 'sm', 'md', 'lg', 'xl', 'hero'] as const) {
  test(`SieveLogo size="${size}" -> mounts /sieve.svg with role="img" and accessible aria-label`, () => {
    cleanup();
    const { container } = render(<SieveLogo size={size} />);
    const img = container.querySelector('img[role="img"]') as HTMLImageElement;
    assert.ok(img && img.getAttribute('src') === '/sieve.svg', `Size ${size} must render /sieve.svg`);
    assert.ok(Boolean(img.getAttribute('aria-label')), `Size ${size} must define aria-label`);
    assert.ok(img.dataset.size === size || img.className.includes(size), `Size ${size} must bind size attribute/class`);
  });
}

for (const contrast of ['dark', 'light'] as const) {
  test(`SieveLogo contrast="${contrast}" -> applies ${contrast} contrast variant`, () => {
    cleanup();
    const { container } = render(<SieveLogo contrast={contrast} />);
    const img = container.querySelector('img[role="img"]') as HTMLImageElement;
    assert.ok(img.className.includes(`contrast-${contrast}`) || img.getAttribute('data-contrast') === contrast, `Must apply ${contrast} contrast variant`);
  });
}

test('App BrandHeader and WorkerProcessingHUD -> mount /sieve.svg brand asset with concurrency metrics', () => {
  cleanup();
  const { container: appContainer } = render(<App />);
  const headerLogo = appContainer.querySelector('[data-testid="header-sieve-logo"]') as HTMLImageElement;
  assert.ok(headerLogo && headerLogo.getAttribute('src') === '/sieve.svg', 'App header must render /sieve.svg');

  cleanup();
  const mockPool = { concurrency: 8, busyWorkersCount: 2, queueDepth: 0, activeWorkersCount: 8 };
  const { container: hudContainer } = render(<WorkerProcessingHUD workerPool={mockPool as never} />);
  const hudLogo = hudContainer.querySelector('[data-testid="hud-sieve-logo"]') as HTMLImageElement;
  assert.ok(hudLogo && hudLogo.getAttribute('src') === '/sieve.svg', 'HUD must render /sieve.svg');
  assert.ok(hudContainer.textContent?.includes('Threads: 8') && hudContainer.textContent?.includes('Busy: 2') && hudContainer.textContent?.includes('SIMD Pointers'), 'HUD must display thread concurrency and SIMD architecture');
});

test('ExportDefModal and ReportConfigModal -> embed /sieve.svg vector asset in dialog headers', () => {
  cleanup();
  const mockKeywords: PersistedNegativeKeyword[] = [{
    sha256Hash: 'hash_modal_1', keyword: 'test brand modal term', matchType: 'exact',
    formattedRule: '[test brand modal term]', platform: 1, confidenceScore: 0.95,
    marginalWaste: 75, hasCollision: false, createdAt: Date.now(),
  }];

  const modalCases = [
    { name: 'ExportDefModal', testId: 'export-modal-logo', el: <ExportDefModal isOpen={true} onClose={() => {}} keywords={mockKeywords} /> },
    { name: 'ReportConfigModal', testId: 'report-modal-logo', el: <ReportConfigModal isOpen={true} onClose={() => {}} /> },
  ];

  for (const tc of modalCases) {
    const { container, unmount } = render(tc.el);
    const logo = (container.querySelector(`[data-testid="${tc.testId}"]`) || document.body.querySelector(`[data-testid="${tc.testId}"]`)) as HTMLImageElement;
    assert.ok(logo && logo.getAttribute('src') === '/sieve.svg', `${tc.name} must embed /sieve.svg`);
    unmount();
  }
});
