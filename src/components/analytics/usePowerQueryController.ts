/**
 * Headless Controller Hook for PowerQueryDrawer
 * Manages SQL execution, EXPLAIN plan retrieval, staging, CSV/JSON export, and keyboard shortcuts.
 */
import { useState, useEffect, useCallback } from 'react';
import { useSieveStore } from '../../state/useSieveStore.ts';
import type { SieveWorkerPool } from '../../workers/worker_pool.ts';
import type { PersistedNegativeKeyword } from '../../workers/protocol.ts';
import { copyToClipboard } from '../../formatters/clipboard.ts';
import { DuckDbAdapter, duckDbAdapter } from '../../analytics/duckdb_adapter.ts';
import {
  sessionActiveTab,
  sessionQueryHistory,
  setSessionActiveTab,
  pushSessionHistory,
} from './powerQueryConstants.ts';

export interface UsePowerQueryControllerOptions {
  isOpen: boolean;
  onClose?: () => void;
  workerPool?: SieveWorkerPool;
  adapter?: DuckDbAdapter;
  onExecuteQuery?: (sql: string) => Promise<{
    columns: string[];
    rows: Array<Record<string, unknown>>;
    rowCount: number;
    executionTimeMs: number;
  }>;
  onExplainQuery?: (sql: string) => Promise<{ plan: string; operators?: readonly string[] } | string>;
}

export function usePowerQueryController({
  isOpen,
  onClose,
  workerPool,
  adapter,
  onExecuteQuery,
  onExplainQuery,
}: UsePowerQueryControllerOptions) {
  const {
    powerQuerySql,
    sqlQueryResult,
    isQueryRunning,
    sqlQueryError,
    keywords,
    setPowerQueryOpen,
    setPowerQuerySql,
    setSqlQueryResult,
    setIsQueryRunning,
    setSqlQueryError,
    resetPowerQuery,
    setKeywords,
  } = useSieveStore();

  const [activeTable, setActiveTable] = useState<'search_terms' | 'token_matrix' | 'safe_list'>(() => sessionActiveTab);
  const [history, setHistory] = useState<string[]>(() => [...sessionQueryHistory]);
  const [explainPlan, setExplainPlan] = useState<string | null>(null);
  const [copiedFormat, setCopiedFormat] = useState<'csv' | 'json' | null>(null);
  const [stagedCount, setStagedCount] = useState<number | null>(null);

  const handleClose = useCallback(() => (onClose ? onClose() : setPowerQueryOpen(false)), [onClose, setPowerQueryOpen]);

  const selectTableTab = useCallback((t: 'search_terms' | 'token_matrix' | 'safe_list') => {
    setSessionActiveTab(t);
    setActiveTable(t);
  }, []);

  const handleExecute = useCallback(async (isExplain = false) => {
    const trimmed = powerQuerySql.trim();
    if (!trimmed || isQueryRunning) return;
    setIsQueryRunning(true);
    setSqlQueryError(null);
    try {
      const activeAdapter = adapter ?? duckDbAdapter;
      const storeState = useSieveStore.getState();
      const currentDataset = storeState.records.length > 0 ? storeState.records : storeState.keywords;
      if (currentDataset.length > 0) {
        await activeAdapter.ensureTablesRegistered(currentDataset as unknown as Parameters<typeof activeAdapter.ensureTablesRegistered>[0]);
      }

      const poolWithSql = workerPool as unknown as { executeSQL?: (s: string) => Promise<{ columns: string[]; rows: Array<Record<string, unknown>>; rowCount: number; executionTimeMs: number }>; parseAndIngest?: unknown } | undefined;
      const isMockPool = Boolean(poolWithSql && typeof poolWithSql.executeSQL === 'function' && typeof poolWithSql.parseAndIngest !== 'function');

      if (isExplain) {
        const res = onExplainQuery ? await onExplainQuery(trimmed) : adapter ? await adapter.explainQuery(trimmed) : null;
        if (res) {
          setExplainPlan(typeof res === 'string' ? res : res.plan || res.operators?.join(' -> ') || '');
        } else {
          const run = onExecuteQuery || (isMockPool && poolWithSql?.executeSQL ? (s: string) => poolWithSql.executeSQL!(s) : null);
          const raw = run ? await run(`EXPLAIN ${trimmed}`) : await activeAdapter.explainQuery(trimmed);
          const typedRaw = raw as { plan?: string; rows?: Array<{ explain_value?: string; plan?: string }> };
          setExplainPlan(typeof raw === 'string' ? raw : typedRaw.plan || String(typedRaw.rows?.[0]?.explain_value ?? typedRaw.rows?.[0]?.plan ?? JSON.stringify(raw)));
        }
      } else {
        setExplainPlan(null);
        const res = onExecuteQuery
          ? await onExecuteQuery(trimmed)
          : adapter
            ? await adapter.executeQuery(trimmed)
            : isMockPool && poolWithSql?.executeSQL
              ? await poolWithSql.executeSQL(trimmed)
              : await activeAdapter.executeQuery(trimmed);
        setSqlQueryResult({ columns: [...res.columns], rows: [...res.rows], rowCount: res.rowCount, executionTimeMs: res.executionTimeMs, query: trimmed });
        setHistory(pushSessionHistory(trimmed));
      }
    } catch (err: unknown) {
      setSqlQueryError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsQueryRunning(false);
    }
  }, [powerQuerySql, isQueryRunning, onExplainQuery, adapter, onExecuteQuery, workerPool, setIsQueryRunning, setSqlQueryError, setSqlQueryResult]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isOpen) return;
      if (e.key === 'Escape') handleClose();
      else if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); void handleExecute(false); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, handleClose, handleExecute]);

  const handleStageResults = () => {
    if (!sqlQueryResult) return;
    const items: PersistedNegativeKeyword[] = sqlQueryResult.rows.filter((r) => r.query).map((r, i) => ({
      id: `sql_${Date.now()}_${i}`, sha256Hash: `hash_${String(r.query)}_${i}`, keyword: String(r.query).trim(), matchType: 'exact',
      formattedRule: `[${String(r.query).trim()}]`, confidenceScore: 0.95,
      marginalWaste: r.spend_micros !== undefined ? Number(r.spend_micros) / 1_000_000 : (Number(r.cost) || 0),
      cost: r.spend_micros !== undefined ? Number(r.spend_micros) / 1_000_000 : (Number(r.cost) || 0),
      clicks: Number(r.clicks) || 5, conversions: Number(r.conversions) || 0, hasCollision: Boolean(r.is_safe === false || r.has_collision),
      firstSeenCampaign: r.campaign ? String(r.campaign) : 'Power Query', createdAt: Date.now(),
    }));
    setKeywords([...keywords, ...items]);
    setStagedCount(items.length);
    setTimeout(() => setStagedCount(null), 2000);
  };

  const toCsv = () => [sqlQueryResult!.columns.join(','), ...sqlQueryResult!.rows.map((r) => sqlQueryResult!.columns.map((c) => JSON.stringify((r as Record<string, unknown>)[c] ?? '')).join(','))].join('\n');
  const handleCopy = async (fmt: 'csv' | 'json') => { if (!sqlQueryResult?.rows.length) return; await copyToClipboard(fmt === 'json' ? JSON.stringify(sqlQueryResult.rows, null, 2) : toCsv()); setCopiedFormat(fmt); setTimeout(() => setCopiedFormat(null), 1500); };
  const handleDownloadCsv = () => { if (!sqlQueryResult?.rows.length) return; const url = URL.createObjectURL(new Blob([toCsv()], { type: 'text/csv' })); const a = Object.assign(document.createElement('a'), { href: url, download: `power_query_${Date.now()}.csv` }); a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); };

  return {
    powerQuerySql, sqlQueryResult, isQueryRunning, sqlQueryError, activeTable, history,
    explainPlan, setExplainPlan, copiedFormat, stagedCount,
    setPowerQuerySql, resetPowerQuery, selectTableTab, handleClose, handleExecute,
    handleStageResults, handleCopy, handleDownloadCsv,
  };
}
