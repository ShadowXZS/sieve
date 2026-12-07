/**
 * Legacy Import Compatibility Barrel -> `./worker_pool.ts`
 *
 * Retained until Phase 4.1/5.1 migrates UI & test imports directly to `./worker_pool.ts`.
 * Zero main-thread simulation or orchestration logic belongs here.
 */

export {
  SieveWorkerPool,
  IngestionWorkerPool,
  WorkerPool,
  clampConcurrency,
  extractTransferables,
} from './worker_pool.ts';

export type {
  WorkerPoolOptions,
  IngestChunkResult,
  IngestOptions,
  WorkerIngestMessage,
  IngestCommand,
  WorkerCandidate,
  SqlResult,
} from './worker_pool.ts';
