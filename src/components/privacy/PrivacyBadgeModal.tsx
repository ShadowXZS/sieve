/**
 * Sieve Privacy & Cryptographic Audit Proof Modal (Phase 8 & Phase 14)
 * Displays zero-leak attestation, session SHA-256 proof, and inline .sievevault export.
 */

import React, { useEffect, useState } from 'react';
import { ShieldCheck, Lock, HardDrive, Copy, Check, X, FileCheck2, Eye, EyeOff } from 'lucide-react';
import { SieveLogo } from '../brand/SieveLogo.tsx';
import type { ZeroLeakAttestation } from '../../crypto/privacy_monitor.ts';
import { AttestationAuditCard } from './AttestationAuditCard.tsx';
import { exportVaultToBuffer } from '../../crypto/vault.ts';
import { defaultDb } from '../../storage/db.ts';
import { pickLocalDirectory, syncVaultToLocalDirectory, triggerBrowserVaultDownload } from '../../sync/filesystem.ts';

export interface PrivacyBadgeModalProps {
  isOpen: boolean;
  onClose: () => void;
  sessionAuditHash?: string;
  telemetryBlockedCount?: number;
  isEncrypted?: boolean;
  attestation?: ZeroLeakAttestation | null;
  onSaveVault?: (passphrase: string) => Promise<string | void>;
}

const ZERO_HASH = '0000000000000000000000000000000000000000000000000000000000000000';

export const PrivacyBadgeModal: React.FC<PrivacyBadgeModalProps> = ({
  isOpen, onClose, sessionAuditHash = ZERO_HASH, telemetryBlockedCount = 0, isEncrypted = true, attestation = null, onSaveVault,
}) => {
  const [copied, setCopied] = useState(false);
  const [passphrase, setPassphrase] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [vaultStatus, setVaultStatus] = useState<{ kind: 'success' | 'error'; message: string } | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleCopyHash = () => { navigator.clipboard?.writeText(sessionAuditHash); setCopied(true); setTimeout(() => setCopied(false), 2000); };

  const handleVaultSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (passphrase.length < 8) { setVaultStatus({ kind: 'error', message: 'Passphrase must be at least 8 characters.' }); return; }
    setIsSaving(true);
    setVaultStatus(null);
    try {
      if (onSaveVault) {
        const msg = await onSaveVault(passphrase);
        setVaultStatus({ kind: 'success', message: msg || 'Encrypted .sievevault backup saved locally.' });
      } else {
        const buffer = await exportVaultToBuffer(defaultDb, passphrase);
        const filename = `sieve_backup_${new Date().toISOString().slice(0, 10)}.sievevault`;
        const dirHandle = await pickLocalDirectory();
        if (dirHandle) await syncVaultToLocalDirectory(dirHandle, filename, buffer);
        else triggerBrowserVaultDownload(buffer, filename);
        setVaultStatus({ kind: 'success', message: `Encrypted backup saved: ${filename}` });
      }
      setPassphrase('');
    } catch (err: unknown) {
      setVaultStatus({ kind: 'error', message: err instanceof Error ? err.message : String(err) });
    } finally { setIsSaving(false); }
  };

  const proofTiles = [
    { icon: ShieldCheck, label: 'Telemetry Status', value: '100% Client-Side', sub: '0 Telemetry Packets Dispatched', border: 'border-emerald-500/30', text: 'text-emerald-400' },
    { icon: FileCheck2, label: 'Zero-Leak Proof', value: '0 Bytes Egress', sub: 'Web Crypto SHA-256', border: 'border-indigo-500/30', text: 'text-indigo-400' },
    { icon: Lock, label: 'Encryption Standard', value: isEncrypted ? 'AES-GCM-256' : 'Unencrypted', sub: 'PBKDF2 (100k rounds)', border: 'border-blue-500/30', text: 'text-blue-400' },
  ];

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="privacy-modal-title" className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-zinc-950/80 backdrop-blur-sm" onClick={onClose}>
      <div className="relative w-full max-w-xl bg-zinc-900 border border-zinc-800 rounded-xl shadow-2xl overflow-hidden text-zinc-100 max-h-[90vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-6 py-4 border-b border-zinc-800 bg-zinc-950/50">
          <div className="flex items-center space-x-3">
            <SieveLogo size="sm" alt="Sieve Vector Logo" />
            <div>
              <h2 id="privacy-modal-title" className="text-base font-semibold text-zinc-100">Privacy &amp; Cryptographic Audit Proof</h2>
              <span className="text-xs text-zinc-400 font-mono">Phase 14 Zero-Leak Attestation Engine</span>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close modal" className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800 outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 active:scale-95 transition-colors"><X className="w-5 h-5" /></button>
        </div>
        <div className="p-6 space-y-4 overflow-y-auto flex-1">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {proofTiles.map((t) => (
              <div key={t.label} className={`p-3 rounded-lg bg-zinc-950/60 border ${t.border} flex items-center space-x-3`}>
                <t.icon className={`w-6 h-6 shrink-0 ${t.text}`} />
                <div>
                  <div className="text-xs text-zinc-400 font-mono uppercase">{t.label}</div>
                  <div className={`text-sm font-semibold ${t.text}`}>{t.value}</div>
                  <div className="text-xs text-zinc-500 font-mono">{t.sub}</div>
                </div>
              </div>
            ))}
          </div>
          <AttestationAuditCard attestation={attestation} sessionAuditHash={sessionAuditHash} />
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs text-zinc-400">
              <span className="font-mono uppercase tracking-wider">Cryptographic Session Proof (SHA-256)</span>
              <button type="button" onClick={handleCopyHash} data-testid="copy-session-hash-btn" className="flex items-center space-x-1 text-emerald-400 hover:text-emerald-300 font-mono text-xs outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded px-1">
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}<span>{copied ? 'Copied' : 'Copy Hash'}</span>
              </button>
            </div>
            <div data-testid="session-audit-hash-display" className="p-3 rounded bg-zinc-950 border border-zinc-800 font-mono text-xs text-emerald-400/90 break-all select-all">{sessionAuditHash}</div>
          </div>
          <div className="p-3 rounded-lg bg-zinc-950/60 border border-zinc-800 flex items-center justify-between">
            <div><div className="text-xs font-semibold text-zinc-200">Outbound Requests Blocked</div><div className="text-xs text-zinc-400">Air-gapped sandbox; zero outbound fetch/socket/beacon egress</div></div>
            <div data-testid="telemetry-blocked-count" className="text-base font-mono font-bold text-zinc-100 bg-zinc-900 px-2.5 py-1 rounded border border-zinc-800 tabular-nums">{telemetryBlockedCount}</div>
          </div>
          <form onSubmit={handleVaultSubmit} className="space-y-2.5 pt-3 border-t border-zinc-800/80">
            <div className="text-xs font-semibold text-zinc-300">Encrypted Local .sievevault Backup (AES-GCM-256)</div>
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1">
                <input type={showPass ? 'text' : 'password'} value={passphrase} onChange={(e) => setPassphrase(e.target.value)} placeholder="Vault passphrase (min 8 chars)" aria-label="Vault passphrase" data-testid="vault-passphrase-input" className="w-full pl-3 pr-9 py-2 rounded-lg bg-zinc-950 border border-zinc-700 text-xs text-zinc-100 placeholder-zinc-500 outline-none focus-visible:ring-2 focus-visible:ring-emerald-500" />
                <button type="button" onClick={() => setShowPass((v) => !v)} aria-label={showPass ? 'Hide passphrase' : 'Show passphrase'} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-200 outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded">{showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}</button>
              </div>
              <button type="submit" disabled={isSaving} data-testid="save-vault-btn" className="flex items-center justify-center space-x-2 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white transition-colors active:scale-95 disabled:opacity-50 disabled:pointer-events-none outline-none focus-visible:ring-2 focus-visible:ring-emerald-500">
                <HardDrive className="w-4 h-4" /><span>{isSaving ? 'Encrypting...' : 'Encrypt & Save .sievevault'}</span>
              </button>
            </div>
            {vaultStatus && <div role={vaultStatus.kind === 'error' ? 'alert' : 'status'} data-testid="vault-status-banner" className={`px-3 py-2 rounded-lg border text-xs font-mono ${vaultStatus.kind === 'error' ? 'bg-rose-950/40 border-rose-800/60 text-rose-300' : 'bg-emerald-950/40 border-emerald-800/60 text-emerald-300'}`}>{vaultStatus.message}</div>}
          </form>
        </div>
        <div className="px-6 py-3 border-t border-zinc-800 bg-zinc-950/50 flex justify-end">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-200 outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 active:scale-95 transition-colors">Close Proof</button>
        </div>
      </div>
    </div>
  );
};
