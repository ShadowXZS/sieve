/**
 * Sieve Application Root Component
 * Coordinates WebAssembly worker pool, Dexie persistence, thresholds, and virtualized grid.
 */

import React, { useEffect, useState } from 'react';
import { SieveWorkerPool } from './workers/worker_pool.ts';
import { FileDropzone } from './components/dropzone/FileDropzone.tsx';
import { ExecutiveDashboard } from './components/dashboard/ExecutiveDashboard.tsx';
import { SpendWaterfallBar } from './components/kpi/SpendWaterfallBar.tsx';
import { BidElasticityProbe } from './components/kpi/BidElasticityProbe.tsx';
import { LongTailBleedCard } from './components/analytics/LongTailBleedCard.tsx';
import { DilutionAuditCard } from './components/analytics/DilutionAuditCard.tsx';
import { AnalyticalDrawer } from './components/dashboard/AnalyticalDrawer.tsx';
import { PowerQueryDrawer } from './components/analytics/PowerQueryDrawer.tsx';
import { ThresholdControls } from './components/sliders/ThresholdControls.tsx';
import { KeywordVirtualGrid } from './components/grid/KeywordVirtualGrid.tsx';
import { WorkerProcessingHUD } from './components/hud/WorkerProcessingHUD.tsx';
import { BrandHeader } from './components/brand/BrandHeader.tsx';
import { AppShell } from './components/layout/AppShell.tsx';
import { ProcessingOverlay } from './components/feedback/ProcessingOverlay.tsx';
import { PrivacyBadgeModal } from './components/privacy/PrivacyBadgeModal.tsx';
import { PrivacyMonitor, generateZeroLeakAttestation, type ZeroLeakAttestation } from './crypto/privacy_monitor.ts';
import { defaultDb } from './storage/db.ts';
import { resetDuckDB, dropTable } from './analytics/duckdb.ts';
import { useSieveStore } from './state/useSieveStore.ts';
import { logger } from './utils/logger.ts';

const ZERO_HASH = '0000000000000000000000000000000000000000000000000000000000000000';

export const App: React.FC = () => {
  const [workerPool, setWorkerPool] = useState<SieveWorkerPool | null>(null);
  const [isPrivacyModalOpen, setPrivacyModalOpen] = useState(false);
  const [sessionAuditHash, setSessionAuditHash] = useState(ZERO_HASH);
  const [attestation, setAttestation] = useState<ZeroLeakAttestation | null>(null);

  const { keywords, filteredKeywords, kpi, isIngesting, ingestionProgress, fileLoaded, reset } = useSieveStore();

  const handleClearDataset = async () => {
    reset();
    if (workerPool) {
      try { await workerPool.resetAll(); } catch (err) { logger.warn('Worker pool reset warning:', err); }
    }
    try { await dropTable('search_terms'); await resetDuckDB(); } catch (err) { logger.warn('DuckDB cleanup warning:', err); }
    try { await defaultDb.exclusions.clear(); await defaultDb.hashChunks.clear(); } catch (err) { logger.warn('IndexedDB clear warning:', err); }
  };

  useEffect(() => {
    let active = true;
    generateZeroLeakAttestation({
      sessionId: 'session_active',
      datasetRecordCount: keywords.length,
      totalWasteRecovered: kpi.totalWaste,
      exclusionsCount: filteredKeywords.length,
      platform: 'sieve_unified',
      clientAppVersion: '0.1.0',
    })
      .then((att) => {
        if (active) {
          setAttestation(att);
          setSessionAuditHash(att.sessionHash);
        }
      })
      .catch((err) => logger.error('Failed to generate zero-leak attestation:', err));
    return () => { active = false; };
  }, [keywords.length, kpi.totalWaste, filteredKeywords.length]);

  useEffect(() => {
    const pool = new SieveWorkerPool();
    setWorkerPool(pool);
    return () => { pool.terminate(); };
  }, []);

  const blockedCount = PrivacyMonitor.getInstance().getBlockedCount();

  return (
    <AppShell
      header={
        <BrandHeader
          workerConcurrency={workerPool?.concurrency || 4}
          onOpenPrivacyModal={() => setPrivacyModalOpen(true)}
          onClearDataset={handleClearDataset}
        />
      }
      footer={<footer className="text-center py-4 text-xs text-zinc-500 font-mono">Sieve © 2026</footer>}
    >
      {!fileLoaded ? (
        <section aria-label="File Ingestion"><FileDropzone workerPool={workerPool || undefined} /></section>
      ) : (
        <>
          <section aria-label="Ingestion Status Bar" data-testid="active-file-bar">
            <WorkerProcessingHUD workerPool={workerPool || undefined} onClearDataset={handleClearDataset} />
          </section>
          <section aria-label="Threshold Controls"><ThresholdControls workerPool={workerPool || undefined} /></section>
          <section aria-label="Executive Analytics Dashboard" className="space-y-6">
            <ExecutiveDashboard />
            <SpendWaterfallBar />
            <BidElasticityProbe />
            <div aria-label="Secondary Diagnostic Analysis" className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <LongTailBleedCard />
              <DilutionAuditCard />
            </div>
          </section>
          <section aria-label="Negative Keyword Rules" className="flex-1 min-h-96 max-h-[70vh] flex flex-col">
            <KeywordVirtualGrid />
          </section>
        </>
      )}
      <ProcessingOverlay isProcessing={isIngesting} progress={ingestionProgress} />
      <AnalyticalDrawer />
      <PowerQueryDrawer workerPool={workerPool || undefined} />
      <PrivacyBadgeModal
        isOpen={isPrivacyModalOpen}
        onClose={() => setPrivacyModalOpen(false)}
        sessionAuditHash={sessionAuditHash}
        telemetryBlockedCount={blockedCount}
        isEncrypted={true}
        attestation={attestation}
      />
    </AppShell>
  );
};
