/**
 * Multi-Platform Negative Keyword Export Definition Modal
 * Applies ConversionShieldEngine collision locking and platform constraint validation.
 */

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { X, Copy, Check, Download, AlertTriangle, ShieldCheck } from 'lucide-react';
import type { PersistedNegativeKeyword } from '../../workers/protocol.ts';
import type { CurrencyMicros, QueryString, SafeListTerm } from '../../domain/types/index.ts';
import { ConversionShieldEngine } from '../../domain/engines/shield_engine.ts';
import {
  generateAmazonBulkCsv, generatePlainTextRules, validatePlatformConstraints,
  createGoogleAdsBlob, createAmazonBulkBlob, downloadPlatformExport,
} from '../../formatters/platform_exporters.ts';
import { copyToClipboard } from '../../formatters/clipboard.ts';
import { generateGoogleAdsScript } from '../../formatters/scripts.ts';
import { filterKeywordsByPresets } from '../../presets/dictionaries.ts';
import { scrubKeywordList } from '../../crypto/pii_scrubber.ts';
import { useSieveStore } from '../../state/useSieveStore.ts';
import { SieveLogo } from '../brand/SieveLogo.tsx';
import { ExportPreviewSection, type ExportFormat } from './ExportPreviewSection.tsx';

export type { ExportFormat };

export interface ExportDefModalProps {
  isOpen: boolean;
  onClose: () => void;
  keywords?: PersistedNegativeKeyword[];
  safeListKeywords?: PersistedNegativeKeyword[];
  children?: React.ReactNode;
}

const stripDelims = (s: string): string => s.replace(/^\[(.*)\]$/, '$1').replace(/^"(.*)"$/, '$1').trim();
const cleanField = (v: string): string => v.replace(/[\r\n\t]+/g, ' ').trim();
const formatGoogleEditorTsv = (list: PersistedNegativeKeyword[]): string =>
  ['Campaign\tAd Group\tKeyword Text\tCriterion Type', ...list.map((kw) => {
    const t = cleanField(stripDelims(kw.keyword)), isEx = kw.hasCollision || kw.matchType === 'exact', isPh = !isEx && kw.matchType === 'phrase';
    return `${cleanField(kw.scope?.campaign || kw.firstSeenCampaign || '')}\t${cleanField(kw.scope?.adGroup || kw.adGroupId || '')}\t${isEx ? `[${t}]` : isPh ? `"${t}"` : t}\t${isEx ? 'Exact' : isPh ? 'Phrase' : 'Broad'}`;
  })].join('\n');

export const ExportDefModal: React.FC<ExportDefModalProps> = ({ isOpen, onClose, keywords, safeListKeywords, children }) => {
  const storeKeywords = useSieveStore((s) => s.keywords);
  const inputKeywords = keywords ?? storeKeywords;
  const [selectedFormat, setSelectedFormat] = useState<ExportFormat>('google_editor');
  const [activePresets, setActivePresets] = useState<string[]>([]);
  const [isPiiScrubbed, setIsPiiScrubbed] = useState(true);
  const [isCopied, setIsCopied] = useState(false);
  const [copyFeedback, setCopyFeedback] = useState('');

  const handleKeyDown = useCallback((e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }, [onClose]);
  useEffect(() => { if (!isOpen) return; window.addEventListener('keydown', handleKeyDown); return () => window.removeEventListener('keydown', handleKeyDown); }, [isOpen, handleKeyDown]);
  const eligibleKeywords = useMemo(() => (activePresets.length === 0 ? inputKeywords : filterKeywordsByPresets(inputKeywords, activePresets)), [inputKeywords, activePresets]);

  const { shieldedKeywords, exactLockedCount, suppressedCount } = useMemo(() => {
    const engine = new ConversionShieldEngine(), safeTerms: SafeListTerm[] = [];
    for (const k of safeListKeywords ?? (keywords ? [...storeKeywords, ...keywords] : storeKeywords)) {
      if ((k.conversions ?? 0) > 0) safeTerms.push({ query: stripDelims(k.keyword) as QueryString, conversions: k.conversions!, securedRevenueMicros: 0n as CurrencyMicros, createdAtMs: k.createdAt || 0 });
    }
    for (const k of eligibleKeywords) {
      for (const term of k.collidingSafeTerms ?? []) safeTerms.push({ query: term as QueryString, conversions: 1, securedRevenueMicros: 0n as CurrencyMicros, createdAtMs: 0 });
    }
    if (safeTerms.length > 0) engine.registerSafeListTerms(safeTerms);
    let locked = 0, suppressed = 0;
    const out: PersistedNegativeKeyword[] = [];
    for (const kw of eligibleKeywords) {
      if ((kw.conversions ?? 0) > 0) { suppressed++; continue; }
      const clean = stripDelims(kw.keyword), proposed = kw.matchType === 'exact' ? 'EXACT' : kw.matchType === 'phrase' ? 'PHRASE' : 'BROAD';
      const ev = engine.evaluateCollision(clean as QueryString, proposed);
      if (ev.verdict === 'SAFE_LIST_CONVERSION') { suppressed++; continue; }
      const isLocked = ev.verdict === 'EXACT_BRACKET_LOCK' || Boolean(kw.hasCollision);
      if (isLocked) locked++;
      const scope = kw.scope ?? { campaign: kw.firstSeenCampaign || '', adGroup: kw.adGroupId };
      out.push(isLocked ? { ...kw, scope, matchType: 'exact', formattedRule: `[${clean}]`, hasCollision: true, collidingSafeTerms: ev.conflictingSafeTerms.length > 0 ? [...ev.conflictingSafeTerms] : kw.collidingSafeTerms } : { ...kw, scope });
    }
    return { shieldedKeywords: out, exactLockedCount: locked, suppressedCount: suppressed };
  }, [eligibleKeywords, safeListKeywords, storeKeywords, keywords]);

  const { scrubbedKeywords, piiStats } = useMemo(() => {
    if (!isPiiScrubbed) return { scrubbedKeywords: shieldedKeywords, piiStats: null };
    const { scrubbed, stats } = scrubKeywordList(shieldedKeywords);
    return { scrubbedKeywords: scrubbed, piiStats: stats };
  }, [shieldedKeywords, isPiiScrubbed]);

  const validation = useMemo(() => validatePlatformConstraints(scrubbedKeywords), [scrubbedKeywords]);
  const exportPayload = useMemo(() => {
    if (selectedFormat === 'google_editor') return formatGoogleEditorTsv(scrubbedKeywords);
    if (selectedFormat === 'amazon_csv') return generateAmazonBulkCsv(scrubbedKeywords);
    if (selectedFormat === 'google_script') return generateGoogleAdsScript(scrubbedKeywords);
    return generatePlainTextRules(scrubbedKeywords);
  }, [selectedFormat, scrubbedKeywords]);
  const previewPayload = useMemo(() => {
    const lines = exportPayload ? exportPayload.split('\n') : [];
    return lines.length > 500 ? `${lines.slice(0, 500).join('\n')}\n... [Showing preview of first 500 of ${scrubbedKeywords.length} rules. Full dataset included in Copy and Download]` : exportPayload;
  }, [exportPayload, scrubbedKeywords.length]);

  const activeFileName = selectedFormat === 'google_editor' ? 'sieve-google-ads-editor.tsv' : selectedFormat === 'amazon_csv' ? 'sieve-amazon-ppc-negatives.csv' : selectedFormat === 'google_script' ? 'sieve-google-ads-script.js' : 'sieve-negative-keywords.txt';
  const handleCopy = async () => { if (await copyToClipboard(exportPayload)) { setIsCopied(true); setCopyFeedback(`Copied ${scrubbedKeywords.length} rules!`); setTimeout(() => { setIsCopied(false); setCopyFeedback(''); }, 2000); } };
  const handleQuickTxtCopy = async () => { if (await copyToClipboard(generatePlainTextRules(scrubbedKeywords))) { setCopyFeedback('Copied .txt rules!'); setTimeout(() => setCopyFeedback(''), 2000); } };
  const handleDownload = () => {
    const targets: Record<ExportFormat, { blob: () => Blob; name: string }> = {
      google_editor: { blob: () => createGoogleAdsBlob(exportPayload), name: 'sieve-google-ads-editor.tsv' },
      amazon_csv: { blob: () => createAmazonBulkBlob(exportPayload), name: 'sieve-amazon-ppc-negatives.csv' },
      google_script: { blob: () => new Blob([exportPayload], { type: 'application/javascript;charset=utf-8' }), name: 'sieve-google-ads-script.js' },
      plain_text: { blob: () => new Blob([exportPayload], { type: 'text/plain;charset=utf-8' }), name: 'sieve-negative-keywords.txt' },
    };
    const t = targets[selectedFormat] || targets.plain_text;
    downloadPlatformExport(t.blob(), t.name);
  };

  if (!isOpen) return null;
  const modal = (
    <div role="dialog" aria-modal="true" aria-labelledby="export-modal-title" className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm" onClick={onClose}>
      <div className="relative z-10 w-full max-w-4xl max-h-[85vh] bg-zinc-900 border border-zinc-800 rounded-xl shadow-2xl flex flex-col overflow-hidden" onClick={(e) => e.stopPropagation()}>
        {children ?? (
          <>
            <div className="flex items-center justify-between px-6 py-4 border-b border-zinc-800 bg-zinc-950/60 shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-lg bg-zinc-900 border border-zinc-800 flex items-center justify-center p-1.5 shrink-0"><SieveLogo size="sm" alt="Sieve" data-testid="export-modal-logo" className="w-full h-full object-contain" /></div>
                <div><h2 id="export-modal-title" className="text-base font-semibold text-zinc-100">Export Negative Keyword Rules</h2><p className="text-xs text-zinc-400 font-mono tabular-nums mt-0.5">Target {scrubbedKeywords.length.toLocaleString()} rules across multi-platform formats</p></div>
              </div>
              <button type="button" onClick={onClose} aria-label="Close export modal" className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 active:scale-95 transition-colors"><X className="w-5 h-5" /></button>
            </div>
            {(exactLockedCount > 0 || suppressedCount > 0) && (
              <div data-testid="collision-shield-badge" className="px-6 py-2 bg-emerald-950/40 border-b border-emerald-800/50 flex items-center gap-2 text-xs text-emerald-300 font-mono shrink-0"><ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" /><span>Conversion Shield Active: {exactLockedCount} [exact]-locked • {suppressedCount} safe-list suppressed • 0 converting queries blocked</span></div>
            )}
            {(validation.hasLengthExceeded || validation.hasCapacityExceeded) && (
              <div className="px-6 py-2 bg-amber-950/50 border-b border-amber-800/60 flex flex-wrap items-center gap-3 text-xs text-amber-200 shrink-0">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" /><span className="font-semibold">Platform Constraint Warnings:</span>
                {validation.hasLengthExceeded && <span data-testid="constraint-badge-length" className="px-2 py-0.5 rounded bg-rose-950/80 text-rose-200 border border-rose-700/60 font-mono text-xs">LENGTH_EXCEEDED: &gt;80 characters</span>}
                {validation.hasCapacityExceeded && <span data-testid="constraint-badge-capacity" className="px-2 py-0.5 rounded bg-amber-950/80 text-amber-200 border border-amber-700/60 font-mono text-xs">LIST_CAPACITY_EXCEEDED: Exceeds platform ceiling</span>}
              </div>
            )}
            <ExportPreviewSection selectedFormat={selectedFormat} onSelectFormat={setSelectedFormat} activePresets={activePresets} onTogglePreset={(id) => setActivePresets((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))} onClearPresets={() => setActivePresets([])} isPiiScrubbed={isPiiScrubbed} onTogglePii={() => setIsPiiScrubbed((v) => !v)} piiStats={piiStats} exportPayload={previewPayload} />
            <div className="flex items-center justify-between px-6 py-4 border-t border-zinc-800 bg-zinc-950/60 shrink-0">
              <div className="text-xs text-emerald-400 font-mono">{copyFeedback}</div>
              <div className="flex items-center gap-3">
                <button type="button" onClick={handleQuickTxtCopy} className="px-3 py-2 rounded-lg text-xs font-medium text-zinc-400 hover:text-zinc-200 border border-zinc-800 hover:border-zinc-700 transition-colors">Quick Copy .txt</button>
                <button type="button" onClick={handleCopy} className="flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white active:scale-[0.98] outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 transition-colors">{isCopied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}{isCopied ? 'Copied Payload' : 'Copy to Clipboard'}</button>
                <button type="button" onClick={handleDownload} className="flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-zinc-800 hover:bg-zinc-700 text-zinc-200 border border-zinc-700 active:scale-[0.98] outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 transition-colors"><Download className="w-4 h-4" />Download {activeFileName}</button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
  return typeof document !== 'undefined' ? createPortal(modal, document.body) : modal;
};
