/**
 * FileDropzone & Ingestion Component Test Suite
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { render, screen, fireEvent, act, cleanup, waitFor } from '@testing-library/react';
import { App } from '../../src/App.tsx';
import { FileDropzone } from '../../src/components/dropzone/FileDropzone.tsx';
import { ExecutiveDashboard } from '../../src/components/dashboard/ExecutiveDashboard.tsx';
import { useSieveStore } from '../../src/state/useSieveStore.ts';
import type { PersistedNegativeKeyword } from '../../src/workers/protocol.ts';

if (typeof window !== 'undefined') {
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, value: 600 });
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, value: 1000 });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, value: 600 });
}

describe('FileDropzone & CSV Ingestion Flow', () => {
  test('App pre-upload state -> renders BrandHeader and FileDropzone while withholding downstream analytical widgets', () => {
    cleanup();
    useSieveStore.getState().reset();
    const { container } = render(<App />);

    assert.ok(container.querySelector('[data-testid="brand-header"]'), 'BrandHeader must mount');
    assert.ok(container.querySelector('[data-testid="file-dropzone"]'), 'FileDropzone must mount');
    for (const hidden of ['threshold-controls', 'executive-card-waste', 'virtual-grid-container']) {
      assert.strictEqual(container.querySelector(`[data-testid="${hidden}"]`), null, `${hidden} must stay unmounted prior to upload`);
    }
  });

  test('FileDropzone watermark and worker copy -> enforces pointer-events-none /sieve.svg and worker guarantee', () => {
    cleanup();
    const { container } = render(<FileDropzone />);
    const watermark = container.querySelector('[data-testid="dropzone-watermark"]') as HTMLElement;
    assert.ok(watermark && watermark.className.includes('pointer-events-none'), 'Watermark must enforce pointer-events-none');
    const img = watermark.tagName === 'IMG' ? watermark : watermark.querySelector('img');
    assert.strictEqual(img?.getAttribute('src'), '/sieve.svg', 'Watermark must source /sieve.svg');
    assert.ok(screen.getByText(/Completely processed in background workers in browser/i), 'Dropzone must show worker guarantee');
    assert.strictEqual(screen.queryByText(/Up to 500MB/i), null, 'Legacy 500MB limit copy must be absent');
  });

  test('App CSV file upload -> parses Amazon headers losslessly into store and mounts analytical workbench', async () => {
    cleanup();
    useSieveStore.getState().reset();
    const { container } = render(<App />);

    const csvContent = `Customer Search Term,Clicks,Spend,7 Day Total Orders (#),Campaign Name
"enterprise cloud erp software",150,"$2,500.00",0,"US_Search_Enterprise"
"cloud crm solution",80,"$1,200.00",2,"US_Search_CRM"
"free accounting app",45,"$350.00",0,"US_Search_Free"`;
    const file = new File([csvContent], 'amazon_search_terms.csv', { type: 'text/csv' });
    const dropzoneInput = container.querySelector('input[type="file"]') as HTMLInputElement;

    await act(async () => {
      fireEvent.change(dropzoneInput, { target: { files: [file] } });
      await new Promise((r) => setTimeout(r, 600));
    });

    const state = useSieveStore.getState();
    assert.deepEqual(
      { loaded: state.fileLoaded, loading: state.isLoading, rec: state.records.length, filtered: state.filteredRecords.length },
      { loaded: true, loading: false, rec: 3, filtered: 3 },
      'Raw-first hydration must retain all 3 records without threshold zeroing'
    );
    for (const mounted of ['active-file-bar', 'threshold-controls', 'executive-card-waste', 'virtual-grid-container']) {
      assert.ok(container.querySelector(`[data-testid="${mounted}"]`), `${mounted} must mount post-ingestion`);
    }
  });

  test('FileDropzone multi-file drop and non-CSV drop -> dispatches CSV handles and rejects executable files', async () => {
    cleanup();
    useSieveStore.getState().reset();
    let workerDispatched = false;
    let ingestedFileNames: string[] = [];
    const mockWorkerPool = {
      executeIngestion: async (_id: string, chunkBuffer: ArrayBuffer) => {
        workerDispatched = true;
        return { statusCode: 0, workerId: 1, bytesConsumed: chunkBuffer.byteLength };
      },
    };

    const { container } = render(
      <FileDropzone workerPool={mockWorkerPool as never} onIngestComplete={(files) => { ingestedFileNames = files.map((f) => f.name); }} />
    );
    const dropArea = container.querySelector('[data-testid="file-dropzone"]')!;

    await act(async () => {
      fireEvent.drop(dropArea, {
        dataTransfer: {
          files: [
            new File(['Query,Clicks,Cost\nshoes,10,5.0'], 'search_terms_1.csv', { type: 'text/csv' }),
            new File(['Query,Clicks,Cost\nboots,20,15.0'], 'search_terms_2.csv', { type: 'text/csv' }),
          ],
        },
      });
    });

    await waitFor(() => {
      assert.strictEqual(workerDispatched, true, 'Worker pool ingestion must be dispatched');
      assert.strictEqual(ingestedFileNames.length, 2, 'Both CSV files must complete ingestion');
    });

    await act(async () => {
      fireEvent.drop(dropArea, { dataTransfer: { files: [new File(['bad data'], 'malicious.exe', { type: 'application/x-msdownload' })] } });
    });
    assert.ok(screen.queryByText(/only csv files are supported/i), 'Non-CSV file must render validation warning');
  });

  test('FileDropzone ingestion completion -> populates store keywords and computes ExecutiveDashboard KPIs', async () => {
    cleanup();
    useSieveStore.getState().reset();
    const mockExtractedKeywords: PersistedNegativeKeyword[] = [
      { sha256Hash: 'hash_csv_upload_1', keyword: 'cheap running shoes', matchType: 'phrase', formattedRule: '"cheap running shoes"', platform: 1, confidenceScore: 0.95, marginalWaste: 150.0, hasCollision: false, clicks: 40, cost: 150.0, conversions: 0, createdAt: Date.now() },
      { sha256Hash: 'hash_csv_upload_2', keyword: 'free download shoes', matchType: 'exact', formattedRule: '[free download shoes]', platform: 1, confidenceScore: 0.99, marginalWaste: 250.0, hasCollision: true, collidingSafeTerms: ['converting shoes'], clicks: 80, cost: 250.0, conversions: 0, createdAt: Date.now() },
    ];
    const mockWorkerPool = { executeIngestion: async () => ({ statusCode: 0, workerId: 0, bytesConsumed: 1024, keywords: mockExtractedKeywords }) };

    const { container } = render(<div><FileDropzone workerPool={mockWorkerPool as never} /><ExecutiveDashboard /></div>);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    await act(async () => {
      fireEvent.change(input, { target: { files: [new File(['Search keyword,Clicks,Cost,Conversions\n"cheap running shoes",40,150.00,0\n'], 'google_search_terms.csv', { type: 'text/csv' })] } });
    });

    const state = useSieveStore.getState();
    assert.deepEqual(
      { len: state.keywords.length, kpiCount: state.kpi.totalKeywords, waste: state.kpi.totalWaste, collisions: state.kpi.collisionCount, locked: state.kpi.exactLockedCount },
      { len: 2, kpiCount: 2, waste: 150.0, collisions: 1, locked: 1 },
      'Store keywords and KPI summary must reflect ingested worker payload'
    );
  });

  test('ArchivalNoticeBanner -> renders un-dismissible transparency banner with exact copy and accessibility attributes directly above FileDropzone', () => {
    cleanup();
    const { container } = render(<FileDropzone />);
    const banner = container.querySelector('[data-testid="archival-notice-banner"]') as HTMLElement;
    const dropzone = container.querySelector('[data-testid="file-dropzone"]')!;

    assert.ok(Boolean(banner.compareDocumentPosition(dropzone) & Node.DOCUMENT_POSITION_FOLLOWING), 'Dropzone must follow banner in DOM order');
    assert.strictEqual(banner.getAttribute('role'), 'region', 'Banner must expose region landmark role');

    const heading = banner.querySelector('h2') as HTMLElement;
    assert.ok(heading && heading.id, 'Banner must render an <h2> with a non-empty id');
    assert.strictEqual(banner.getAttribute('aria-labelledby'), heading.id, 'Banner aria-labelledby must reference the <h2> id');
    assert.strictEqual(heading.textContent?.trim(), 'Development Transparency & Local-Compute Notice', 'Heading copy must match verbatim');

    const pill = screen.getByText('0 B EGRESS • WASM LOCAL');
    for (const cls of ['border-emerald-500/30', 'bg-emerald-500/10', 'text-emerald-300']) {
      assert.ok(pill.className.includes(cls), `Status pill must apply ${cls}`);
    }

    const paragraphs = Array.from(banner.querySelectorAll('p')).map((p) => p.textContent?.replace(/\s+/g, ' ').trim());
    assert.deepEqual(paragraphs, [
      'This project was built using AI-assisted engineering workflows, and its core analytics engine has been audited against independent Python Decimal micro-unit benchmarks across 100,000- and 200,000-row datasets. At runtime, the application executes deterministically inside your browser with no AI models processing your data.',
      'Operational Advisory: Use these audit findings as an analytical reference and always review exported negative keyword lists and bid recommendations in Google Ads Editor before applying changes to live campaigns.',
      'Local-First Privacy (0 B Outbound Transfer): Because SIEVE runs locally in browser WebAssembly memory with active outbound network interception, your raw search term reports, spend metrics, and queries remain on your device with zero data egress or external telemetry.',
    ], 'All three verbatim disclosure paragraphs must render');

    for (const cls of ['max-w-3xl', 'mx-auto', 'mb-6', 'bg-zinc-900/85', 'border-amber-500/35', 'border-l-4', 'border-l-amber-400']) {
      assert.ok(banner.className.includes(cls), `Banner must apply ${cls}`);
    }
    assert.strictEqual(banner.querySelectorAll('button').length, 0, 'Banner must remain un-dismissible with zero buttons');
  });
});
