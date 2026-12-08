/**
 * Headless Hook for AnalyticalDrawer
 * Manages diagnostic computations, search filtering, clipboard copy, and Escape shortcut.
 */
import { useState, useMemo, useEffect, useCallback } from 'react';
import { useSieveStore } from '../../../state/useSieveStore.ts';
import {
  computeFragmentedLongTail,
  computeMatchTypeDilution,
} from '../../../utils/executiveAnalytics.ts';
import { copyToClipboard } from '../../../formatters/clipboard.ts';

export interface UseAnalyticalDrawerOptions {
  propIsOpen?: boolean;
  propOnClose?: () => void;
  initialTab?: 'long-tail' | 'dilution';
}

export function useAnalyticalDrawer({
  propIsOpen,
  propOnClose,
  initialTab,
}: UseAnalyticalDrawerOptions) {
  const {
    keywords,
    filteredKeywords,
    thresholds,
    currency,
    longTailResult,
    dilutionResult,
    isAnalyticalDrawerOpen,
    activeAnalyticalTab,
    setAnalyticalDrawerOpen,
    setActiveAnalyticalTab,
  } = useSieveStore();

  const isOpen = propIsOpen !== undefined ? propIsOpen : isAnalyticalDrawerOpen;
  const activeTab = initialTab || activeAnalyticalTab || 'long-tail';
  const [searchTerm, setSearchTerm] = useState('');
  const [copiedToken, setCopiedToken] = useState<string | null>(null);

  const handleClose = useCallback(() => {
    if (propOnClose) propOnClose();
    else setAnalyticalDrawerOpen(false);
  }, [propOnClose, setAnalyticalDrawerOpen]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen) handleClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, handleClose]);

  const activeKeywords = useMemo(
    () => (filteredKeywords.length > 0 ? filteredKeywords : keywords),
    [filteredKeywords, keywords]
  );

  const longTail = useMemo(() => {
    if (longTailResult && longTailResult.total_long_tail_queries > 0) return longTailResult;
    return computeFragmentedLongTail(activeKeywords, thresholds.targetCPA, currency);
  }, [longTailResult, activeKeywords, thresholds.targetCPA, currency]);

  const dilution = useMemo(() => {
    if (dilutionResult && dilutionResult.diluted_queries_count > 0) return dilutionResult;
    return computeMatchTypeDilution(activeKeywords, currency);
  }, [dilutionResult, activeKeywords, currency]);

  const filteredRootTokens = useMemo(() => {
    if (!searchTerm.trim()) return longTail.root_tokens;
    const term = searchTerm.toLowerCase();
    return longTail.root_tokens.filter((t) => t.token.toLowerCase().includes(term));
  }, [longTail.root_tokens, searchTerm]);

  const filteredDilutedItems = useMemo(() => {
    if (!searchTerm.trim()) return dilution.items;
    const term = searchTerm.toLowerCase();
    return dilution.items.filter((i) => i.query.toLowerCase().includes(term));
  }, [dilution.items, searchTerm]);

  const handleCopy = async (text: string) => {
    await copyToClipboard(text);
    setCopiedToken(text);
    setTimeout(() => setCopiedToken(null), 1500);
  };

  return {
    isOpen,
    activeTab,
    currency,
    searchTerm,
    setSearchTerm,
    copiedToken,
    longTail,
    dilution,
    filteredRootTokens,
    filteredDilutedItems,
    setActiveAnalyticalTab,
    handleClose,
    handleCopy,
  };
}
