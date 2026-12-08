/**
 * Forensic Deck Chapter 1: Executive Summary & Performance Matrix
 * Uses live reconciled micro-unit metrics and Cobb-Douglas reallocation yield.
 * Line ceiling: <= 150 lines.
 */

import React from 'react';
import { Page, View, Text } from '@react-pdf/renderer';
import { executivePdfStyles as styles, EXECUTIVE_COLOR_TOKENS } from '../styles.ts';
import type { KPISummary, SieveMetricsMicros } from '../../../state/useSieveStore.ts';
import { reconcilePdfSnapshot, type AccountBaseline, type ReallocationModel } from '../../reallocation.ts';
import type { ExecutiveAnalytics } from '../../../utils/executiveAnalytics.ts';
import { MetricCardsGrid } from './MetricCardsGrid.tsx';
import { PdfFooter } from './PdfFooter.tsx';
import { normalizeCurrencySymbol, type SupportedCurrency } from '../../../utils/currency.ts';

export interface Chapter1Props {
  organizationTitle: string;
  accentColor: string;
  notes?: string;
  kpi: KPISummary;
  reallocation: ReallocationModel;
  analytics: ExecutiveAnalytics;
  wastePercentage: number;
  metrics?: SieveMetricsMicros;
  currency?: SupportedCurrency;
  accountBaseline?: AccountBaseline;
  protectedConflictsCount?: number;
}

export const Chapter1Summary: React.FC<Chapter1Props> = ({
  organizationTitle,
  accentColor,
  notes,
  kpi,
  reallocation,
  analytics,
  wastePercentage,
  metrics,
  currency,
  accountBaseline,
  protectedConflictsCount,
}) => {
  const activeCurrency: SupportedCurrency = normalizeCurrencySymbol(currency || '$');
  const reconciled = reconcilePdfSnapshot({
    analytics,
    reallocation,
    currency: activeCurrency,
    kpi,
    metrics,
    accountBaseline,
    wastePercentageFallback: wastePercentage,
  });

  const bayesianConfidence = Math.round((kpi.avgConfidence || 0) * 100);
  const protectedConversions = reconciled.analytics.safeListProtection.protectedConversions;
  const lockCount = protectedConflictsCount ?? reconciled.protectedConflictsCount;

  return (
    <Page size="A4" style={styles.deckPage}>
      <View style={styles.headerDeck}>
        <View>
          <Text style={styles.headerCategory}>Forensic Diagnostic Series • Chapter 1</Text>
          <Text style={styles.headerTitleDeck}>{organizationTitle}</Text>
        </View>
        <Text style={styles.pageNumber}>Page 1 / 4</Text>
      </View>

      <View style={[styles.chapterBanner, { borderLeftColor: accentColor }]}>
        <Text style={styles.chapterTitle}>Executive Summary & Capital Recovery Matrix</Text>
        <Text style={styles.chapterSubtitle}>
          High-precision negative keyword synthesis identifying non-converting search queries,
          preventing margin drag, and synchronizing with live Executive Dashboard performance tiers.
        </Text>
      </View>

      <MetricCardsGrid
        analytics={reconciled.analytics}
        reallocation={reconciled.reallocation}
        wastePercentage={reconciled.wastePct}
      />

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Account Health & Quality Diagnostics</Text>
        <View style={styles.calloutBox}>
          <Text style={styles.calloutText}>
            • Average Bayesian Confidence Score: {bayesianConfidence}% statistical significance across identified exclusion candidates.
          </Text>
          <Text style={[styles.calloutText, { marginTop: 3 }]}>
            • Secured Safe-List Conversions: {protectedConversions.toLocaleString()} conversions protected from negative cannibalization across {kpi.collisionCount.toLocaleString()} collision safeguards ({lockCount} Exact Locks).
          </Text>
          <Text style={[styles.calloutText, { marginTop: 3 }]}>
            • Exact Match Bracket Isolation: {lockCount} high-intent search terms locked to exact brackets to prevent broad match query interception.
          </Text>
          <Text style={[styles.calloutText, { marginTop: 3 }]}>
            • Account Spend Waterfall: {reconciled.analytics.spendWaterfall.formattedTotalSpend} Total Spend ({reconciled.securedPct}% Secured, {reconciled.exploratoryPct}% Exploratory, {reconciled.wastePct}% Waste Bleed).
          </Text>
        </View>
      </View>

      {notes && (
        <View style={[styles.calloutBox, { borderLeftWidth: 3, borderLeftColor: accentColor }]}>
          <Text style={[styles.cardLabel, { color: EXECUTIVE_COLOR_TOKENS.neutral.slate700 }]}>Audit Scope & Directives</Text>
          <Text style={[styles.calloutText, { marginTop: 3 }]}>{notes}</Text>
        </View>
      )}

      <PdfFooter pageText="1 / 4" isDeck />
    </Page>
  );
};
