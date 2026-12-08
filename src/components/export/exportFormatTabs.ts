/**
 * Export Format Tab Definitions for ExportPreviewSection.
 */
import React from 'react';
import { FileCode, FileSpreadsheet, FileText } from 'lucide-react';

export type ExportFormat = 'google_editor' | 'amazon_csv' | 'google_script' | 'plain_text';

export interface FormatTabSpec {
  id: ExportFormat;
  title: string;
  subtitle: string;
  icon: React.ComponentType<{ className?: string }>;
  iconClass: string;
  activeClass: string;
  ringClass: string;
}

export const FORMAT_TABS: readonly FormatTabSpec[] = [
  {
    id: 'google_editor',
    title: 'Google Ads Editor',
    subtitle: 'TSV Direct Paste',
    icon: FileSpreadsheet,
    iconClass: 'text-emerald-400',
    activeClass: 'bg-emerald-500/10 border-emerald-500/40 text-emerald-300',
    ringClass: 'focus-visible:ring-emerald-500',
  },
  {
    id: 'amazon_csv',
    title: 'Amazon PPC',
    subtitle: 'Bulk Upload CSV',
    icon: FileSpreadsheet,
    iconClass: 'text-amber-400',
    activeClass: 'bg-amber-500/10 border-amber-500/40 text-amber-300',
    ringClass: 'focus-visible:ring-amber-500',
  },
  {
    id: 'google_script',
    title: 'Google Script',
    subtitle: 'Automation JS',
    icon: FileCode,
    iconClass: 'text-indigo-400',
    activeClass: 'bg-indigo-500/10 border-indigo-500/40 text-indigo-300',
    ringClass: 'focus-visible:ring-indigo-500',
  },
  {
    id: 'plain_text',
    title: 'Plain Text',
    subtitle: 'Formatted Rules',
    icon: FileText,
    iconClass: 'text-zinc-400',
    activeClass: 'bg-zinc-700/30 border-zinc-600 text-zinc-200',
    ringClass: 'focus-visible:ring-zinc-400',
  },
];
