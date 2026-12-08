/**
 * Forensic Deck Chapter 3: Search Term Diagnostics, Bid Elasticity & Dilution
 * Enforces normalized query aggregation and live zero-fallback elasticity bounds.
 * Line ceiling: <= 150 lines.
 */

import React from 'react';
import { Page, View, Text } from '@react-pdf/renderer';
import { executivePdfStyles as styles, EXECUTIVE_COLOR_TOKENS, CERTIFIED_PDF_FONT } from '../styles.ts';
import type { PersistedNegativeKeyword, FragmentedLongTailResult, MatchTypeDilutionResult } from '../../../workers/protocol.ts';
import type { ExecutiveAnalytics } from '../../../utils/executiveAnalytics.ts';
import type { DilutionSummary } from '../../../domain/types/dilution.ts';
import type { BidElasticitySpectrum } from '../../../domain/types/econometric.ts';
import { formatCurrency, normalizeCurrencySymbol, type SupportedCurrency } from '../../../utils/currency.ts';
import { formatCurrencyMicros } from '../../../state/useSieveStore.ts';
import { TopExclusionsTable, truncateRuleSafely } from './TableComponents.tsx';
import { PdfFooter } from './PdfFooter.tsx';

export interface Chapter3Props {
  keywords?: PersistedNegativeKeyword[];
  analytics?: ExecutiveAnalytics;
  currency?: SupportedCurrency;
  longTail?: FragmentedLongTailResult;
  dilution?: MatchTypeDilutionResult;
  dilutionSummary?: DilutionSummary;
  bidElasticity?: BidElasticitySpectrum;
}

export const Chapter3SearchTerms: React.FC<Chapter3Props> = ({
  keywords = [],
  analytics,
  currency,
  longTail,
  dilution,
  dilutionSummary,
  bidElasticity,
}) => {
  const activeCurrency: SupportedCurrency = normalizeCurrencySymbol(currency || '$');
  const zeroFmt = formatCurrency(0, activeCurrency);
  const optimalCeiling = bidElasticity ? formatCurrencyMicros(bidElasticity.optimalBidCeilingMicros, activeCurrency) : (analytics?.exploratoryRisk?.formattedOptimalBidCeiling || zeroFmt);
  const convertingMedian = bidElasticity ? formatCurrencyMicros(bidElasticity.convertingMedianCpcMicros, activeCurrency) : (analytics?.exploratoryRisk?.formattedConvertingMedianCPC || zeroFmt);
  const nonConvertingMedian = bidElasticity ? formatCurrencyMicros(bidElasticity.nonConvertingMedianCpcMicros, activeCurrency) : (analytics?.exploratoryRisk?.formattedNonConvertingMedianCPC || zeroFmt);
  const boundaryDelta = bidElasticity ? formatCurrencyMicros(bidElasticity.cpcBoundaryDeltaMicros, activeCurrency) : (analytics?.exploratoryRisk?.formattedBoundaryDelta || zeroFmt);
  const zone = (bidElasticity ? bidElasticity.elasticityZone : (analytics?.exploratoryRisk?.elasticityZone || 'PROFITABLE')).toUpperCase();
  const exploratoryClicks = analytics?.exploratoryRisk?.highRiskClicks ?? 0;
  const negativeExclusionKeywords = keywords.filter((k) => (k.conversions ?? 0) <= 0);

  let dilutionIndexText = '0.0%', budgetLostText = zeroFmt, dilutedQueriesCount = 0, avgInflationText = '1.00x';
  let hijackedRows: Array<{ query: string; exactCpc: string; broadCpc: string; inflationRatio: string; budgetLost: string }> = [];

  if (dilutionSummary?.pairs?.length) {
    dilutionIndexText = `${dilutionSummary.dilutionIndexPercent.toFixed(1)}%`;
    budgetLostText = formatCurrencyMicros(dilutionSummary.totalBudgetLostMicros, activeCurrency);
    dilutedQueriesCount = dilutionSummary.dilutedQueryCount;
    avgInflationText = `${dilutionSummary.averageInflationRatio.toFixed(2)}x`;
    hijackedRows = dilutionSummary.pairs.map((p) => ({
      query: truncateRuleSafely(String(p.broadQuery || p.exactQuery), 34),
      exactCpc: formatCurrencyMicros(p.exactCpcMicros, activeCurrency),
      broadCpc: formatCurrencyMicros(p.broadCpcMicros, activeCurrency),
      inflationRatio: `${p.cpcInflationRatio.toFixed(2)}x`,
      budgetLost: formatCurrencyMicros(p.budgetLostMicros, activeCurrency),
    }));
  } else if (dilution?.items?.length) {
    const rawIdx = dilution.dilution_index > 1 ? dilution.dilution_index : dilution.dilution_index * 100;
    dilutionIndexText = `${rawIdx.toFixed(1)}%`;
    budgetLostText = formatCurrency(dilution.budget_lost, activeCurrency);
    dilutedQueriesCount = dilution.diluted_queries_count;
    avgInflationText = `${dilution.average_cpc_inflation.toFixed(2)}x`;
    hijackedRows = dilution.items.map((i) => ({
      query: truncateRuleSafely(i.query, 34),
      exactCpc: formatCurrency(i.exact_cpc, activeCurrency),
      broadCpc: formatCurrency(i.broad_cpc, activeCurrency),
      inflationRatio: `${i.cpc_inflation_ratio.toFixed(2)}x`,
      budgetLost: formatCurrency(i.budget_lost, activeCurrency),
    }));
  }

  return (
    <Page size="A4" style={styles.deckPage}>
      <View style={styles.headerDeck}>
        <View>
          <Text style={styles.headerCategory}>Forensic Diagnostic Series • Chapter 3</Text>
          <Text style={styles.headerTitleDeck}>Search Term Forensic Targets & Dilution</Text>
        </View>
        <Text style={styles.pageNumber}>Page 3 / 4</Text>
      </View>

      <View style={[styles.chapterBanner, { borderLeftColor: EXECUTIVE_COLOR_TOKENS.highRisk.border }]}>
        <Text style={styles.chapterTitle}>High-Waste Search Query Dispersion & Dilution Metrics</Text>
        <Text style={styles.chapterSubtitle}>
          Specific search terms with high clicks and zero conversion velocity, paired with bid elasticity boundaries and match-type dilution loss analysis.
        </Text>
      </View>

      <View style={[styles.calloutBox, { borderLeftWidth: 3, borderLeftColor: EXECUTIVE_COLOR_TOKENS.highRisk.border }]}>
        <Text style={[styles.cardLabel, { color: EXECUTIVE_COLOR_TOKENS.highRisk.text }]}>Bid Elasticity Diagnostics</Text>
        <Text style={[styles.calloutText, { marginTop: 3 }]}>• Optimal Bid Ceiling: {optimalCeiling} (Zone: {zone})</Text>
        <Text style={[styles.calloutText, { marginTop: 2 }]}>• Converting Median CPC: {convertingMedian} vs Non-Converting Median CPC: {nonConvertingMedian}</Text>
        <Text style={[styles.calloutText, { marginTop: 2, fontFamily: CERTIFIED_PDF_FONT }]}>• Boundary Spread Delta (Δ): {boundaryDelta} across {exploratoryClicks.toLocaleString()} exploratory clicks.</Text>
      </View>

      <View style={[styles.calloutBox, { borderLeftWidth: 3, borderLeftColor: EXECUTIVE_COLOR_TOKENS.reallocation.border }]}>
        <Text style={[styles.cardLabel, { color: EXECUTIVE_COLOR_TOKENS.reallocation.text }]}>Match-Type Dilution & Fragmented Long-Tail</Text>
        <Text style={[styles.calloutText, { marginTop: 3 }]}>
          • Match-Type Dilution Index: {dilutionIndexText} (Budget Lost: {budgetLostText} across {dilutedQueriesCount} diluted queries, Avg Inflation: {avgInflationText}).
        </Text>
        <Text style={[styles.calloutText, { marginTop: 2, fontFamily: CERTIFIED_PDF_FONT }]}>
          • Fragmented Long-Tail Aggregator: {longTail?.identified_root_tokens_count ?? 0} root tokens causing {formatCurrency(longTail?.total_long_tail_waste ?? 0, activeCurrency)} collective waste across {longTail?.total_long_tail_queries ?? 0} queries (≤ 2 clicks).
        </Text>
      </View>

      {hijackedRows.length > 0 && (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Top Hijacked Search Terms (Match-Type Dilution)</Text>
          <View style={styles.table}>
            <View style={[styles.tableHeader, { alignItems: 'center' }]} wrap={false}>
              <Text style={[styles.tableHeaderCell, { width: '44%', paddingRight: 4 }]}>Hijacked Search Query</Text>
              <Text style={[styles.tableHeaderCell, { width: '14%', textAlign: 'right' }]}>Exact CPC</Text>
              <Text style={[styles.tableHeaderCell, { width: '14%', textAlign: 'right' }]}>Broad CPC</Text>
              <Text style={[styles.tableHeaderCell, { width: '12%', textAlign: 'right' }]}>Inflation</Text>
              <Text style={[styles.tableHeaderCell, { width: '16%', textAlign: 'right' }]}>Budget Lost</Text>
            </View>
            {hijackedRows.slice(0, 5).map((row, idx) => (
              <View key={idx} wrap={false} style={[styles.tableRow, { alignItems: 'center' }, idx % 2 === 0 ? styles.tableRowEven : styles.tableRowOdd]}>
                <View style={{ width: '44%', paddingRight: 4, overflow: 'hidden' }}><Text style={styles.tableCellBold}>{row.query}</Text></View>
                <View style={{ width: '14%', overflow: 'hidden' }}><Text style={[styles.tableCell, { textAlign: 'right' }]}>{row.exactCpc}</Text></View>
                <View style={{ width: '14%', overflow: 'hidden' }}><Text style={[styles.tableCell, { textAlign: 'right', color: EXECUTIVE_COLOR_TOKENS.highRisk.primary }]}>{row.broadCpc}</Text></View>
                <View style={{ width: '12%', overflow: 'hidden' }}><Text style={[styles.tableCellBold, { textAlign: 'right', color: EXECUTIVE_COLOR_TOKENS.wasteBleed.primary }]}>{row.inflationRatio}</Text></View>
                <View style={{ width: '16%', overflow: 'hidden' }}><Text style={[styles.tableCellBold, { textAlign: 'right', color: EXECUTIVE_COLOR_TOKENS.wasteBleed.primary }]}>{row.budgetLost}</Text></View>
              </View>
            ))}
          </View>
        </View>
      )}

      {negativeExclusionKeywords.length > 0 && (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Top Negative Exclusion Targets by Waste</Text>
          <TopExclusionsTable keywords={negativeExclusionKeywords} currency={activeCurrency} limit={hijackedRows.length > 0 ? 5 : 8} showConfidence={true} />
        </View>
      )}

      <PdfFooter pageText="3 / 4" isDeck />
    </Page>
  );
};
