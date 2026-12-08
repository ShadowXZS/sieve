/**
 * Headless Configuration & PDF Generation Hook for ReportConfigModal.
 * Encapsulates reallocation modeling, executive analytics derivation, and async PDF compilation.
 */
import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useSieveStore } from '../../state/useSieveStore.ts';
import { calculateReallocationModel } from '../../reports/reallocation.ts';
import { computeExecutiveAnalytics } from '../../utils/executiveAnalytics.ts';
import { AuditOnePager } from '../../reports/pdf/AuditOnePager.tsx';
import { ForensicDeck } from '../../reports/pdf/ForensicDeck.tsx';
import { generatePdfBlob, downloadPdfBlob } from '../../reports/pdf/renderer.ts';
import { ACCENT_PRESETS, type ReportType } from './ReportSettingsForm.tsx';

export function useReportConfig(isOpen: boolean, onClose: () => void) {
  const { filteredKeywords, kpi, thresholds, currency, longTailResult, dilutionResult } = useSieveStore();

  const [reportType, setReportType] = useState<ReportType>('one_pager');
  const [organizationTitle, setOrganizationTitle] = useState('Acme Corp PPC Audit');
  const [accentColor, setAccentColor] = useState<string>(ACCENT_PRESETS[0].hex);
  const [marginalCPA, setMarginalCPA] = useState<number>(thresholds.targetCPA || 50);
  const [redactPii, setRedactPii] = useState<boolean>(true);
  const [notes, setNotes] = useState(
    'Audit recommendations: Apply exact negative match exclusions to prevent margin erosion without cannibalizing high-intent converting terms.'
  );

  const [isGenerating, setIsGenerating] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (thresholds.targetCPA) setMarginalCPA(thresholds.targetCPA);
  }, [thresholds.targetCPA]);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isGenerating) onClose();
    },
    [onClose, isGenerating]
  );

  useEffect(() => {
    if (!isOpen) return;
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, handleKeyDown]);

  const reallocation = useMemo(
    () =>
      calculateReallocationModel({
        recoveredWaste: kpi.totalWaste,
        marginalCPA: marginalCPA > 0 ? marginalCPA : 50,
        baselineSpend: kpi.totalWaste > 0 ? kpi.totalWaste * 5 : 50000,
      }),
    [kpi.totalWaste, marginalCPA]
  );

  const analytics = useMemo(
    () => computeExecutiveAnalytics(filteredKeywords, thresholds, kpi, currency),
    [filteredKeywords, thresholds, kpi, currency]
  );

  const handleGenerate = async () => {
    try {
      setIsGenerating(true);
      setErrorMessage(null);
      const topKeywords = [...filteredKeywords].sort((a, b) => (b.marginalWaste || 0) - (a.marginalWaste || 0));
      const reportDate = new Date().toISOString().split('T')[0];
      const baseSlug = organizationTitle.toLowerCase().replace(/\s+/g, '-');

      const docElement =
        reportType === 'one_pager'
          ? React.createElement(AuditOnePager, {
              organizationTitle, accentColor, notes, currencySymbol: currency,
              kpi, reallocation, topKeywords, reportDate, analytics, thresholds, redactPii,
            })
          : React.createElement(ForensicDeck, {
              organizationTitle, accentColor, notes, currencySymbol: currency,
              kpi, reallocation, keywords: topKeywords, reportDate, analytics, thresholds,
              longTailResult: longTailResult ?? undefined,
              dilutionResult: dilutionResult ?? undefined,
              redactPii,
            });

      const filename = `${baseSlug}-${reportType === 'one_pager' ? 'executive-audit' : 'forensic-deck'}.pdf`;
      const blob = await generatePdfBlob(docElement);
      downloadPdfBlob(blob, filename);

      setIsSuccess(true);
      setTimeout(() => {
        setIsSuccess(false);
        onClose();
      }, 1200);
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to generate vector PDF report.');
    } finally {
      setIsGenerating(false);
    }
  };

  return {
    reportType, setReportType,
    organizationTitle, setOrganizationTitle,
    accentColor, setAccentColor,
    marginalCPA, setMarginalCPA,
    redactPii, setRedactPii,
    notes, setNotes,
    isGenerating, isSuccess, errorMessage,
    reallocation, kpi, currency,
    handleGenerate,
  };
}
