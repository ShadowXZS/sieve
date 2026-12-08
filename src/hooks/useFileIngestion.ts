/**
 * File Ingestion Hook & Main Thread Ingestion Coordinator
 * Enforces payload ceiling (config.maxIngestMb) before slicing, pins sessionId
 * chunks to the WASM worker pool, and drives deterministic lifecycle transitions.
 * Line ceiling: <= 250 lines.
 */

import { useState, useCallback, useRef } from 'react';
import { config } from '../config/env.ts';
import type { SessionId } from '../domain/types/index.ts';
import { useSieveStore } from '../state/useSieveStore.ts';
import { IngestionWorkerPool, type WorkerIngestMessage, type IngestOptions } from '../workers/worker_pool.ts';
import { WorkerExecutionError, type PersistedNegativeKeyword, type MatchTypeDilutionResult } from '../workers/protocol.ts';
import { parseCsvTextToRecords } from '../utils/csvParser.ts';
import { computeFragmentedLongTail } from '../utils/executiveAnalytics.ts';

export interface UseFileIngestionOptions {
  workerPool?: {
    executeIngestion?: (
      taskId: string,
      chunkBuffer: ArrayBuffer,
      isFinal: boolean,
      workerId?: number,
      targetCPA?: number,
      onProgress?: (msg: WorkerIngestMessage) => void,
      sessionId?: string
    ) => Promise<{ keywords?: PersistedNegativeKeyword[]; rawRowsEvaluated?: number; workerId?: number }>;
    executeChunk?: (
      taskId: string,
      chunkBuffer: ArrayBuffer,
      isFinal: boolean,
      options?: IngestOptions
    ) => Promise<{ keywords?: PersistedNegativeKeyword[]; rawRowsEvaluated?: number; workerId?: number }>;
    execute?: <T = Record<string, unknown>>(command: Record<string, unknown>, targetWorkerId?: number) => Promise<T>;
    terminate?: () => Promise<void>;
  };
  onIngestComplete?: (files: File[]) => void;
}

function formatIngestionError(err: unknown): { code: string; message: string } {
  const code = err instanceof WorkerExecutionError ? err.code : 'INGESTION_ERROR';
  const raw = err instanceof Error ? err.message : String(err);
  const cause = err instanceof Error && 'cause' in err ? (err as { cause?: unknown }).cause : undefined;
  const causeMsg = cause instanceof Error ? cause.message : typeof cause === 'string' ? cause : '';
  const detail = causeMsg && !raw.includes(causeMsg) ? `${raw}: ${causeMsg}` : raw;
  const message = detail.includes('Click to retry') ? detail : `Worker initialization failed: ${detail}. Click to retry.`;
  return { code, message };
}

function isSupportedCsvFile(f: File): boolean {
  const name = f.name.toLowerCase();
  return (
    name.endsWith('.csv') ||
    name.endsWith('.tsv') ||
    name.endsWith('.txt') ||
    f.type === 'text/csv' ||
    f.type === 'text/tab-separated-values' ||
    f.type === 'application/vnd.ms-excel' ||
    f.type === ''
  );
}

export function useFileIngestion({ workerPool, onIngestComplete }: UseFileIngestionOptions = {}) {
  const [isDragOver, setIsDragOver] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [lastFiles, setLastFiles] = useState<File[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const {
    isIngesting,
    ingestionProgress,
    setIngesting,
    setLifecycle,
    addIngestedFiles,
    errorMessage: storeError,
    setErrorMessage: setStoreErrorMessage,
    handleParseSuccess,
  } = useSieveStore();

  const processFiles = useCallback(
    async (files: File[]) => {
      setErrorMessage(null);
      setStoreErrorMessage(null);
      setLastFiles(files);
      if (files.length === 0) return;

      const nonCsv = files.find((f) => !isSupportedCsvFile(f));
      if (nonCsv) {
        const msg = 'Only CSV files are supported';
        setErrorMessage(msg);
        setStoreErrorMessage(msg, 'VALIDATING');
        return;
      }

      const maxBytes = config.maxIngestMb * 1024 * 1024;
      const oversized = files.find((f) => f.size > maxBytes);
      if (oversized) {
        const msg = `File "${oversized.name}" exceeds maximum ingest limit of ${config.maxIngestMb} MB`;
        setErrorMessage(msg);
        setLifecycle({ status: 'FAILURE', failedAtStatus: 'VALIDATING', code: 'PAYLOAD_TOO_LARGE', message: msg, recoverable: true });
        return;
      }

      const emptyFile = files.find((f) => f.size === 0);
      if (emptyFile) {
        const msg = 'Worker initialization failed: PARSE_ERROR: Cannot ingest empty CSV file (0 bytes). Click to retry.';
        setErrorMessage(msg);
        setLifecycle({ status: 'FAILURE', failedAtStatus: 'VALIDATING', code: 'EMPTY_FILE', message: msg, recoverable: true });
        return;
      }

      const sessionId = `ingest_${Date.now()}_${Math.random().toString(36).slice(2, 8)}` as SessionId;
      const totalBytes = files.reduce((s, f) => s + f.size, 0);
      setLifecycle({ status: 'VALIDATING', sessionId, fileNames: files.map((f) => f.name), totalBytes });
      setIngesting(true, 0);
      addIngestedFiles(files);

      const ownedPool = !workerPool;
      const wasmUrl = typeof window !== 'undefined' && window.location?.origin && window.location.origin !== 'null'
        ? new URL('/sieve_core_bg.wasm', window.location.origin).href
        : undefined;
      const pool = workerPool || new IngestionWorkerPool({ concurrency: 2, wasmUrl });

      try {
        const totalFiles = files.length;
        const allKeywords: PersistedNegativeKeyword[] = [];
        const CHUNK_SIZE = 16 * 1024 * 1024;
        let bytesProcessedGlobal = 0;

        for (let i = 0; i < totalFiles; i++) {
          const file = files[i];
          const fileSize = file.size;
          const totalChunks = Math.max(1, Math.ceil(fileSize / CHUNK_SIZE));
          const targetCPA = useSieveStore.getState().thresholds.targetCPA;
          const fileSessionId = `${sessionId}_f${i}` as SessionId;

          for (let chunkIdx = 0; chunkIdx < totalChunks; chunkIdx++) {
            const startByte = chunkIdx * CHUNK_SIZE;
            const endByte = Math.min(startByte + CHUNK_SIZE, fileSize);
            const isFinal = chunkIdx === totalChunks - 1;
            const chunkBuffer = await file.slice(startByte, endByte).arrayBuffer();

            if (chunkIdx === 0) {
              const headerSample = chunkBuffer.slice(0, Math.min(32768, chunkBuffer.byteLength));
              useSieveStore.getState().autoDetectCurrency(headerSample);
            }

            setLifecycle({
              status: 'STREAMING_CHUNKS', sessionId: fileSessionId,
              chunksDispatched: chunkIdx + 1, totalChunks,
              bytesProcessed: bytesProcessedGlobal + endByte, totalBytes, rawRowsEvaluated: allKeywords.length,
            });

            const taskId = `task_${Date.now()}_${i}_${chunkIdx}`;
            const onWorkerProgress = (msg: WorkerIngestMessage) => {
              if (msg.type === 'PROGRESS') {
                const computed = Math.min(99, Math.round(((i + (msg.percent / 100) / totalChunks) / totalFiles) * 100));
                setIngesting(true, Math.max(useSieveStore.getState().ingestionProgress, computed));
              }
            };

            let resKeywords: PersistedNegativeKeyword[] = [];
            let resWorkerId: number | undefined;
            if ('executeChunk' in pool && typeof pool.executeChunk === 'function') {
              const res = await pool.executeChunk(taskId, chunkBuffer, isFinal, {
                sessionId: fileSessionId, chunkIndex: chunkIdx, totalChunks,
                totalBytes: fileSize, bytesProcessed: startByte, targetCPA, onProgress: onWorkerProgress,
              });
              resKeywords = res.keywords || [];
              resWorkerId = res.workerId;
            } else if ('executeIngestion' in pool && typeof pool.executeIngestion === 'function') {
              const res = await pool.executeIngestion(taskId, chunkBuffer, isFinal, undefined, targetCPA, onWorkerProgress, fileSessionId);
              resKeywords = res.keywords || [];
              resWorkerId = res.workerId;
            } else {
              const parsed = parseCsvTextToRecords(await file.text(), targetCPA);
              resKeywords = parsed.records || [];
            }

            if (isFinal && 'execute' in pool && typeof pool.execute === 'function') {
              try {
                const dil = await pool.execute<{ result?: MatchTypeDilutionResult }>({ type: 'DETECT_MATCH_TYPE_DILUTION', requestId: `dil_${taskId}`, sessionId: fileSessionId }, resWorkerId);
                if (dil?.result) useSieveStore.getState().setDilutionResult(dil.result);
              } catch { /* fallback computed in analytics if worker lacks diagnostics */ }
            }

            if (resKeywords.length > 0) allKeywords.push(...resKeywords);
            const overallProgress = Math.min(99, Math.round(((i + (chunkIdx + 1) / totalChunks) / totalFiles) * 100));
            setIngesting(true, overallProgress);
          }
          bytesProcessedGlobal += fileSize;
        }

        setLifecycle({ status: 'AGGREGATING_WASM', sessionId, rawRowsEvaluated: allKeywords.length, uniqueQueriesAggregated: allKeywords.length });

        if (allKeywords.length === 0) {
          for (const f of files) {
            const parsed = parseCsvTextToRecords(await f.text(), useSieveStore.getState().thresholds.targetCPA);
            if (parsed.records?.length) allKeywords.push(...parsed.records);
          }
        }

        if (allKeywords.length > 0) {
          let totalSpendMicros = 0, totalConvValueMicros = 0, totalConversionsMicros = 0;
          for (const k of allKeywords) {
            const kExt = k as PersistedNegativeKeyword & { revenue?: number; revenueMicros?: number };
            totalSpendMicros += Math.round((k.cost ?? k.marginalWaste ?? 0) * 1_000_000);
            totalConversionsMicros += Math.round((k.conversions ?? 0) * 1_000_000);
            totalConvValueMicros += typeof kExt.revenueMicros === 'number' ? kExt.revenueMicros : Math.round((kExt.revenue ?? 0) * 1_000_000);
          }
          const st = useSieveStore.getState();
          st.setLongTailResult(computeFragmentedLongTail(allKeywords, st.thresholds.targetCPA, st.currency));
          handleParseSuccess({
            records: allKeywords,
            summary: { accountBaseline: { totalSpendMicros, totalConvValueMicros, totalConversionsMicros } },
            sessionId,
          });
        }
        setIngesting(false, 100);
        onIngestComplete?.(files);
      } catch (err: unknown) {
        const { code, message } = formatIngestionError(err);
        setErrorMessage(message);
        setLifecycle({ status: 'FAILURE', sessionId, failedAtStatus: 'STREAMING_CHUNKS', code, message, recoverable: true });
      } finally {
        if (ownedPool && 'terminate' in pool && typeof pool.terminate === 'function') {
          await pool.terminate().catch(() => {});
        }
      }
    },
    [workerPool, onIngestComplete, setIngesting, setLifecycle, addIngestedFiles, setStoreErrorMessage, handleParseSuccess]
  );

  const retry = useCallback(() => {
    if (lastFiles.length > 0) void processFiles(lastFiles);
  }, [lastFiles, processFiles]);

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => { e.preventDefault(); e.stopPropagation(); setIsDragOver(true); };
  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => { e.preventDefault(); e.stopPropagation(); setIsDragOver(false); };
  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => { e.preventDefault(); e.stopPropagation(); setIsDragOver(false); void processFiles(Array.from(e.dataTransfer.files)); };
  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) void processFiles(Array.from(e.target.files));
  };

  return {
    isDragOver, errorMessage, storeError, isIngesting, ingestionProgress, fileInputRef,
    retry, handleDragOver, handleDragLeave, handleDrop, handleFileInputChange,
  };
}
