/**
 * Power Query Drawer Component (Analytics SQL Workspace)
 * Zero-server in-browser DuckDB-Wasm SQL workbench with Apache Arrow IPC.
 * Line ceiling: <= 150 lines.
 */
import React, { useId } from 'react';
import { X, Terminal, Play, RotateCcw, Copy, Check, ShieldCheck, Download, AlertTriangle, Clock, GitBranch, PlusCircle } from 'lucide-react';
import { useSieveStore } from '../../state/useSieveStore.ts';
import type { SieveWorkerPool } from '../../workers/worker_pool.ts';
import { DuckDbAdapter } from '../../analytics/duckdb_adapter.ts';
import { SCHEMA_TABLES, formatDuckDBError } from './powerQueryConstants.ts';
import { PowerQueryResultsTable } from './PowerQueryResultsTable.tsx';
import { PowerQuerySchemaBar } from './PowerQuerySchemaBar.tsx';
import { usePowerQueryController } from './usePowerQueryController.ts';

export { SCHEMA_TABLES, formatDuckDBError };

export interface PowerQueryDrawerProps {
  isOpen?: boolean; onClose?: () => void; workerPool?: SieveWorkerPool; adapter?: DuckDbAdapter;
  onExecuteQuery?: (sql: string) => Promise<{ columns: string[]; rows: Array<Record<string, unknown>>; rowCount: number; executionTimeMs: number }>;
  onExplainQuery?: (sql: string) => Promise<{ plan: string; operators?: readonly string[] } | string>;
}

export const PowerQueryDrawer: React.FC<PowerQueryDrawerProps> = ({ isOpen: propIsOpen, onClose, workerPool, adapter, onExecuteQuery, onExplainQuery }) => {
  const isPowerQueryOpen = useSieveStore((s) => s.isPowerQueryOpen);
  const isOpen = propIsOpen !== undefined ? propIsOpen : isPowerQueryOpen;
  const titleId = useId();
  const ctrl = usePowerQueryController({ isOpen, onClose, workerPool, adapter, onExecuteQuery, onExplainQuery });

  if (!isOpen) return null;
  const err = ctrl.sqlQueryError && !ctrl.isQueryRunning ? formatDuckDBError(ctrl.sqlQueryError) : null;

  return (
    <div role="dialog" aria-modal="true" aria-labelledby={titleId} data-testid="power-query-drawer" className="fixed inset-0 z-50 overflow-hidden flex justify-end">
      <div data-testid="power-query-backdrop" onClick={ctrl.handleClose} className="fixed inset-0 bg-black/70 backdrop-blur-sm" />
      <div className="relative w-full max-w-4xl bg-zinc-950 border-l border-zinc-800 shadow-2xl flex flex-col h-full z-10">
        <div className="p-4 border-b border-zinc-800 bg-zinc-900/60 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-zinc-900 border border-zinc-700/80 flex items-center justify-center text-emerald-400"><Terminal className="w-5 h-5" /></div>
            <div>
              <div className="flex items-center gap-2">
                <h2 id={titleId} className="text-base font-bold text-zinc-100">Power Query</h2>
                <span className="px-2 py-0.5 rounded text-xs font-mono bg-emerald-950/70 text-emerald-400 border border-emerald-800/70">DuckDB-Wasm</span>
                <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-mono text-zinc-400 bg-zinc-900 border border-zinc-800"><ShieldCheck className="w-3 h-3 text-emerald-400" />Zero Server Compute</span>
              </div>
              <p className="text-xs text-zinc-400 font-mono mt-0.5">In-browser SQL workspace with Arrow IPC vectors</p>
            </div>
          </div>
          <button type="button" onClick={ctrl.handleClose} aria-label="Close Power Query drawer" className="p-2 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800"><X className="w-5 h-5" /></button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4">
          <PowerQuerySchemaBar activeTable={ctrl.activeTable} onSelectTable={ctrl.selectTableTab} onSelectPresetSql={ctrl.setPowerQuerySql} />

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-mono text-zinc-400">SQL Input:</span>
              {ctrl.history.length > 0 && (
                <select data-testid="power-query-history-select" aria-label="Recent Queries" value="" onChange={(e) => e.target.value && ctrl.setPowerQuerySql(e.target.value)} className="bg-zinc-900 border border-zinc-800 text-zinc-400 text-xs font-mono rounded px-2 py-1 outline-none">
                  <option value="" disabled>Recent Queries ({ctrl.history.length})</option>
                  {ctrl.history.map((h, i) => (<option key={i} value={h}>{h.slice(0, 36)}...</option>))}
                </select>
              )}
            </div>
            <textarea data-testid="power-query-sql-input" value={ctrl.powerQuerySql} onChange={(e) => ctrl.setPowerQuerySql(e.target.value)} placeholder="Enter SQL query against virtual tables..." rows={4} className="w-full bg-zinc-950 font-mono text-xs sm:text-sm text-zinc-100 border border-zinc-800 rounded-lg p-3 focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 outline-none resize-y" />
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-2">
                <button type="button" data-testid="power-query-run-btn" onClick={() => ctrl.handleExecute(false)} disabled={ctrl.isQueryRunning || !ctrl.powerQuerySql.trim()} className="flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium text-xs font-mono transition-colors disabled:opacity-50"><Play className={`w-3.5 h-3.5 ${ctrl.isQueryRunning ? 'animate-spin' : 'fill-current'}`} /><span>{ctrl.isQueryRunning ? 'Executing...' : 'Run Query'}</span></button>
                <button type="button" data-testid="power-query-explain-btn" onClick={() => ctrl.handleExecute(true)} disabled={ctrl.isQueryRunning || !ctrl.powerQuerySql.trim()} className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-300 hover:text-emerald-300 text-xs font-mono border border-zinc-800 transition-colors disabled:opacity-50"><GitBranch className="w-3.5 h-3.5 text-indigo-400" /><span>Explain Plan</span></button>
                <button type="button" onClick={() => { ctrl.resetPowerQuery(); ctrl.setExplainPlan(null); }} disabled={ctrl.isQueryRunning} className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-400 text-xs font-mono border border-zinc-800"><RotateCcw className="w-3.5 h-3.5" /><span>Reset</span></button>
              </div>
              {ctrl.sqlQueryResult && (
                <div className="flex items-center gap-3 text-xs font-mono tabular-nums text-zinc-400">
                  <span className="flex items-center gap-1 text-emerald-400 bg-emerald-950/40 px-2 py-0.5 rounded border border-emerald-900/60"><Clock className="w-3 h-3" />{ctrl.sqlQueryResult.executionTimeMs} ms</span>
                  <span>{ctrl.sqlQueryResult.rowCount} rows</span>
                </div>
              )}
            </div>
          </div>

          {ctrl.explainPlan && (
            <div data-testid="query-plan-inspector" className="p-3 bg-zinc-900/60 rounded-lg border border-zinc-800 space-y-1.5 font-mono text-xs">
              <div className="flex items-center justify-between text-zinc-400"><span className="font-semibold text-emerald-400 flex items-center gap-1.5"><GitBranch className="w-3.5 h-3.5" />Execution Plan Inspector</span><button type="button" onClick={() => ctrl.setExplainPlan(null)} className="text-zinc-500 hover:text-zinc-300">Dismiss</button></div>
              <pre data-testid="explain-plan-tree" className="text-zinc-300 whitespace-pre overflow-x-auto text-xs p-2 bg-zinc-950 rounded border border-zinc-800/80 max-h-48">{ctrl.explainPlan}</pre>
            </div>
          )}

          {err && (
            <div data-testid="power-query-error" className="p-3 rounded-lg bg-rose-950/40 border border-rose-800/60 text-rose-300 text-xs font-mono space-y-1">
              <div className="flex items-center gap-2 text-rose-400 font-semibold"><AlertTriangle className="w-4 h-4 shrink-0" /><span>{err.title}</span></div>
              <div className="text-rose-200/90 whitespace-pre-wrap font-mono text-xs bg-zinc-950/50 p-2 rounded border border-rose-900/40">{err.message}</div>
            </div>
          )}

          <div className="space-y-2 pt-1">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-mono font-semibold text-zinc-300 uppercase tracking-wider">Results</span>
                {ctrl.sqlQueryResult?.columns.includes('query') && ctrl.sqlQueryResult.rows.length > 0 && (
                  <button type="button" data-testid="stage-negatives-btn" onClick={ctrl.handleStageResults} className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-amber-950/60 hover:bg-amber-900/80 text-amber-300 border border-amber-800/70 text-xs font-mono transition-colors">
                    <PlusCircle className="w-3.5 h-3.5" /><span>{ctrl.stagedCount ? `Staged ${ctrl.stagedCount} Candidates!` : 'Stage Results as Negative Candidates'}</span>
                  </button>
                )}
              </div>
              {ctrl.sqlQueryResult && ctrl.sqlQueryResult.rows.length > 0 && (
                <div className="flex items-center gap-1.5 text-xs font-mono">
                  <button type="button" onClick={() => ctrl.handleCopy('csv')} className="flex items-center gap-1 px-2.5 py-1 rounded bg-zinc-900 hover:bg-zinc-800 text-zinc-300 border border-zinc-800">{ctrl.copiedFormat === 'csv' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}<span>{ctrl.copiedFormat === 'csv' ? 'Copied' : 'CSV'}</span></button>
                  <button type="button" onClick={() => ctrl.handleCopy('json')} className="flex items-center gap-1 px-2.5 py-1 rounded bg-zinc-900 hover:bg-zinc-800 text-zinc-300 border border-zinc-800">{ctrl.copiedFormat === 'json' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}<span>{ctrl.copiedFormat === 'json' ? 'Copied' : 'JSON'}</span></button>
                  <button type="button" onClick={ctrl.handleDownloadCsv} className="flex items-center gap-1 px-2.5 py-1 rounded bg-zinc-900 hover:bg-zinc-800 text-zinc-300 border border-zinc-800"><Download className="w-3 h-3 text-indigo-400" /><span>Download</span></button>
                </div>
              )}
            </div>

            <div className="border border-zinc-800 rounded-lg overflow-hidden bg-zinc-950">
              {ctrl.isQueryRunning ? (
                <div data-testid="power-query-loading" className="py-16 text-center space-y-2"><div className="w-7 h-7 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin mx-auto" /><p className="text-xs font-mono text-zinc-400">Executing SQL in DuckDB-Wasm...</p></div>
              ) : ctrl.sqlQueryResult ? (
                ctrl.sqlQueryResult.rows.length === 0 ? (
                  <div data-testid="power-query-partial" className="py-12 text-center text-xs font-mono text-zinc-500">Query returned 0 rows (Partial / Empty Result).</div>
                ) : (
                  <PowerQueryResultsTable columns={ctrl.sqlQueryResult.columns} rows={ctrl.sqlQueryResult.rows} />
                )
              ) : (
                <div data-testid="power-query-blank" className="py-16 text-center space-y-2">
                  <div className="w-10 h-10 rounded-full bg-zinc-900 flex items-center justify-center mx-auto text-zinc-600"><Terminal className="w-5 h-5" /></div>
                  <p className="text-xs font-mono text-zinc-400">Run a query above to inspect search terms in DuckDB</p>
                  <p className="text-xs font-mono text-zinc-600">Zero latency • Local in-memory DuckDB-Wasm compute</p>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
