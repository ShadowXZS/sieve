/**
 * Single-Page Executive Client Audit PDF
 * Synchronizes strictly with live micro-unit metrics, Cobb-Douglas power scaling,
 * and normalized query aggregation. Line ceiling: <= 150 lines.
 */

import React from 'react';
import { Document, Page, Text, View } from '@react-pdf/renderer';
import type { KPISummary, SieveThresholds, SieveMetricsMicros } from '../../state/useSieveStore.ts';
import { reconcilePdfSnapshot, type AccountBaseline, type ReallocationModel } from '../reallocation.ts';
import type { PersistedNegativeKeyword } from '../../workers/protocol.ts';
import { formatCurrency, normalizeCurrencySymbol, type SupportedCurrency } from '../../utils/currency.ts';
import { computeExecutiveAnalytics, type ExecutiveAnalytics } from '../../utils/executiveAnalytics.ts';
import { registerPdfFonts } from './fonts/index.ts';
import { executivePdfStyles as styles, EXECUTIVE_COLOR_TOKENS } from './styles.ts';
import { scrubKeywordList, scrubPiiText } from '../../crypto/pii_scrubber.ts';
import { renderMetricCardsWithUniqueLabel } from './components/Chapter1Summary.tsx';
import { FormulaCallout } from './components/FormulaCallout.tsx';
import { TopExclusionsTable } from './components/TableComponents.tsx';
import { PdfFooter } from './components/PdfFooter.tsx';

registerPdfFonts();

export interface AuditOnePagerProps {
  organizationTitle?: string;
  accentColor?: string;
  currencySymbol?: string;
  notes?: string;
  kpi: KPISummary;
  reallocation: ReallocationModel;
  topKeywords?: PersistedNegativeKeyword[];
  reportDate?: string;
  analytics?: ExecutiveAnalytics;
  thresholds?: SieveThresholds;
  redactPii?: boolean;
  zeroLeakAttestationHash?: string;
  metrics?: SieveMetricsMicros;
  accountBaseline?: AccountBaseline;
}

export const AuditOnePager: React.FC<AuditOnePagerProps> = ({
  organizationTitle = 'Sieve PPC Forensic Audit',
  accentColor = EXECUTIVE_COLOR_TOKENS.safeList.border,
  currencySymbol = '$',
  notes,
  kpi,
  reallocation,
  topKeywords = [],
  reportDate = new Date().toISOString().split('T')[0],
  analytics,
  thresholds,
  redactPii = true,
  metrics,
  accountBaseline,
}) => {
  const activeCurrency: SupportedCurrency = normalizeCurrencySymbol(currencySymbol);
  const effectiveTopKeywords = redactPii ? scrubKeywordList(topKeywords).scrubbed : topKeywords;
  const exclusionKeywords = effectiveTopKeywords.filter((k) => (k.conversions ?? 0) <= 0);
  const effectiveNotes = notes && redactPii ? scrubPiiText(notes).scrubbedText : notes;
  const effectiveOrgTitle = organizationTitle && redactPii ? scrubPiiText(organizationTitle).scrubbedText : organizationTitle;

  const effectiveKpi = accountBaseline ? { ...kpi, accountBaseline } : kpi;
  const rawAnalytics = analytics ?? computeExecutiveAnalytics(
    effectiveTopKeywords,
    thresholds || { targetCPA: reallocation.marginalCPA || 50, minClicks: 10, maxMarginalWaste: 100000, confidenceScore: 0.9 },
    effectiveKpi,
    activeCurrency
  );

  const reconciled = reconcilePdfSnapshot({ analytics: rawAnalytics, reallocation, currency: activeCurrency, kpi: effectiveKpi, metrics, accountBaseline });

  return (
    <Document title={`${effectiveOrgTitle} - Executive Audit`} author="Sieve Zero-Server Core">
      <Page size="A4" style={styles.page}>
        <View style={styles.header}>
          <View>
            <Text style={styles.headerTitle}>{effectiveOrgTitle}</Text>
            <Text style={styles.headerSubtitle}>Executive PPC Forensic Audit • Multi-Currency Vector Report</Text>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <View style={[styles.badge, { backgroundColor: accentColor }]}><Text>Validated Audit</Text></View>
            <Text style={styles.dateText}>{reportDate}</Text>
          </View>
        </View>

        {renderMetricCardsWithUniqueLabel(reconciled.analytics, reconciled.reallocation, reconciled.wastePct, effectiveKpi)}

        <FormulaCallout reallocation={reconciled.reallocation} analytics={reconciled.analytics} currency={activeCurrency} />

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Deterministic Capital Reallocation Model</Text>
          <View style={styles.reallocBox}>
            <View style={[styles.reallocCol, { borderRightWidth: 1, borderRightColor: EXECUTIVE_COLOR_TOKENS.neutral.border }]}>
              <View style={styles.reallocRow}>
                <Text style={styles.reallocLabel}>Current Account CPA:</Text>
                <Text style={styles.reallocValue}>{formatCurrency(reconciled.reallocation.currentCPA, activeCurrency)}</Text>
              </View>
              <View style={styles.reallocRow}>
                <Text style={styles.reallocLabel}>Target Marginal CPA:</Text>
                <Text style={styles.reallocValue}>{formatCurrency(reconciled.reallocation.marginalCPA, activeCurrency)}</Text>
              </View>
              <View style={styles.reallocRow}>
                <Text style={styles.reallocLabel}>Projected Account CPA:</Text>
                <Text style={[styles.reallocValue, { color: EXECUTIVE_COLOR_TOKENS.safeList.primary }]}>
                  {formatCurrency(reconciled.reallocation.projectedCPA, activeCurrency)}
                </Text>
              </View>
            </View>
            <View style={styles.reallocCol}>
              <View style={styles.reallocRow}>
                <Text style={styles.reallocLabel}>Current ROAS:</Text>
                <Text style={styles.reallocValue}>{`${reconciled.reallocation.currentROAS.toFixed(2)}x`}</Text>
              </View>
              <View style={styles.reallocRow}>
                <Text style={styles.reallocLabel}>Projected ROAS:</Text>
                <Text style={[styles.reallocValue, { color: EXECUTIVE_COLOR_TOKENS.reallocation.primary }]}>
                  {`${reconciled.reallocation.projectedROAS.toFixed(2)}x`}
                </Text>
              </View>
              <View style={styles.reallocRow}>
                <Text style={styles.reallocLabel}>Projected ROAS Lift:</Text>
                <Text style={[styles.reallocValue, { color: EXECUTIVE_COLOR_TOKENS.reallocation.primary }]}>
                  {`+${Math.round(reconciled.reallocation.roasLiftPercent * 10) / 10}%`}
                </Text>
              </View>
            </View>
          </View>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Top Negative Exclusion Targets by Waste</Text>
          <TopExclusionsTable keywords={exclusionKeywords} currency={activeCurrency} limit={6} showConfidence={false} />
        </View>

        {effectiveNotes && (
          <View style={[styles.notesBox, { borderLeftColor: accentColor }]}>
            <Text style={[styles.cardLabel, { marginBottom: 2, color: EXECUTIVE_COLOR_TOKENS.neutral.slate700 }]}>Executive Directives & Strategic Scope</Text>
            <Text style={styles.notesText}>{effectiveNotes}</Text>
          </View>
        )}

        <PdfFooter pageText="Page 1 of 1" />
      </Page>
    </Document>
  );
};
