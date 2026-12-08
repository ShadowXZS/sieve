/**
 * Power Query Schema Inspector & Diagnostic Presets Sub-component.
 * Line ceiling: <= 150 lines.
 */
import React from 'react';
import { Database, Layers } from 'lucide-react';
import { SCHEMA_TABLES, PRESETS } from './powerQueryConstants.ts';

export interface PowerQuerySchemaBarProps {
  activeTable: 'search_terms' | 'token_matrix' | 'safe_list';
  onSelectTable: (table: 'search_terms' | 'token_matrix' | 'safe_list') => void;
  onSelectPresetSql: (sql: string) => void;
}

const VIRTUAL_TABLES: ReadonlyArray<'search_terms' | 'token_matrix' | 'safe_list'> = [
  'search_terms',
  'token_matrix',
  'safe_list',
];

export const PowerQuerySchemaBar: React.FC<PowerQuerySchemaBarProps> = ({
  activeTable,
  onSelectTable,
  onSelectPresetSql,
}) => (
  <>
    <div className="bg-zinc-900/40 border border-zinc-800/80 rounded-lg p-3 text-xs font-mono space-y-2">
      <div className="flex items-center justify-between text-zinc-400">
        <span className="flex items-center gap-1.5 font-semibold text-zinc-300">
          <Database className="w-3.5 h-3.5 text-indigo-400" />
          Virtual Tables:
        </span>
        <div className="flex items-center gap-1.5">
          {VIRTUAL_TABLES.map((t) => (
            <button
              key={t}
              type="button"
              data-testid={`schema-tab-${t}`}
              onClick={() => onSelectTable(t)}
              className={`px-2 py-0.5 rounded text-xs font-mono transition-colors ${
                activeTable === t
                  ? 'bg-emerald-950 text-emerald-400 border border-emerald-800'
                  : 'bg-zinc-900 text-zinc-400 border border-zinc-800 hover:text-zinc-200'
              }`}
            >
              {t}
            </button>
          ))}
        </div>
      </div>
      <div data-testid="schema-viewer" className="flex flex-wrap gap-1.5 pt-1 text-xs">
        {SCHEMA_TABLES[activeTable]?.map((col) => (
          <span key={col.name} className="px-1.5 py-0.5 rounded bg-zinc-900 text-zinc-300 border border-zinc-800">
            {col.name} <span className="text-zinc-500">{col.type}</span>
          </span>
        ))}
      </div>
    </div>

    <div className="flex items-center justify-between gap-2 flex-wrap">
      <div className="flex items-center gap-1.5 text-xs text-zinc-400 font-mono">
        <Layers className="w-3.5 h-3.5 text-emerald-400" />
        <span>Diagnostic Presets:</span>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {PRESETS.map((p) => (
          <button
            key={p.name}
            type="button"
            onClick={() => onSelectPresetSql(p.sql())}
            className="px-2.5 py-1 rounded-md text-xs font-mono bg-zinc-900 hover:bg-zinc-800 text-zinc-300 hover:text-emerald-300 border border-zinc-800 transition-colors"
          >
            {p.name}
          </button>
        ))}
      </div>
    </div>
  </>
);
