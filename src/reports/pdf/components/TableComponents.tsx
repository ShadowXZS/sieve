/**
 * Vector PDF Table Layout Components
 *
 * Enforces normalized query aggregation prior to descending waste sort,
 * safe bracket-preserving string truncation, and 100% column width sum.
 * Line ceiling: <= 150 lines.
 */

import React from 'react';
import { View, Text } from '@react-pdf/renderer';
import { executivePdfStyles as styles, EXECUTIVE_COLOR_TOKENS } from '../styles.ts';
import type { PersistedNegativeKeyword } from '../../../workers/protocol.ts';
import { formatCurrency, type SupportedCurrency } from '../../../utils/currency.ts';
import { aggregateKeywordsByNormalizedQuery } from '../../../utils/executiveAnalytics.ts';

function truncateInnerWords(inner: string, maxInnerLen: number): string {
  if (inner.length <= maxInnerLen) return inner;
  const slice = inner.slice(0, Math.max(1, maxInnerLen));
  const lastSpace = slice.lastIndexOf(' ');
  return lastSpace > 0 ? slice.slice(0, lastSpace) : slice;
}

/**
 * Truncates search terms and match-type rules safely without splitting `[...]`
 * brackets mid-token or emitting unclosed delimiters.
 */
export function truncateRuleSafely(raw: string, maxLength: number = 34): string {
  const trimmed = raw.trim();
  if (trimmed.length <= maxLength) return trimmed;
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    const inner = trimmed.slice(1, -1).trim();
    const maxInner = Math.max(4, maxLength - 5);
    return `[${truncateInnerWords(inner, maxInner)}...]`;
  }
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    const inner = trimmed.slice(1, -1).trim();
    const maxInner = Math.max(4, maxLength - 5);
    return `"${truncateInnerWords(inner, maxInner)}..."`;
  }
  return `${truncateInnerWords(trimmed, Math.max(4, maxLength - 3))}...`;
}

export interface TopExclusionsTableProps {
  keywords: PersistedNegativeKeyword[];
  currency: SupportedCurrency;
  limit?: number;
  showConfidence?: boolean;
}

export const TopExclusionsTable: React.FC<TopExclusionsTableProps> = ({
  keywords,
  currency,
  limit = 6,
  showConfidence = false,
}) => {
  const nonConverting = keywords.filter((k) => (k.conversions ?? 0) <= 0);
  const displayList = aggregateKeywordsByNormalizedQuery(nonConverting)
    .filter((k) => (k.conversions ?? 0) <= 0)
    .slice(0, limit);

  return (
    <View style={styles.table}>
      <View style={styles.tableHeader} wrap={false}>
        <Text style={[styles.tableHeaderCell, { width: '50%', paddingRight: 4 }]}>Search Term Query</Text>
        <Text style={[styles.tableHeaderCell, { width: '12%' }]}>Match Type</Text>
        <Text style={[styles.tableHeaderCell, { width: '9%', textAlign: 'right', paddingRight: 4 }]}>Clicks</Text>
        <Text style={[styles.tableHeaderCell, { width: '15%', textAlign: 'right', paddingRight: 6 }]}>Marginal Waste</Text>
        <Text style={[styles.tableHeaderCell, { width: '14%', textAlign: 'center' }]}>
          {showConfidence ? 'Confidence' : 'Safety'}
        </Text>
      </View>

      {displayList.map((kw, idx) => {
        const displayMatchType = (kw.hasCollision ? 'exact' : (kw.matchType || 'broad')).toUpperCase();
        return (
          <View
            key={kw.sha256Hash || kw.id || idx}
            wrap={false}
            style={[styles.tableRow, idx % 2 === 0 ? styles.tableRowEven : styles.tableRowOdd]}
          >
            <View style={{ width: '50%', paddingRight: 4, overflow: 'hidden' }}>
              <Text style={styles.tableCellBold}>{truncateRuleSafely(kw.keyword, 34)}</Text>
            </View>
            <View style={{ width: '12%', overflow: 'hidden' }}>
              <Text style={styles.tableCell}>{displayMatchType}</Text>
            </View>
            <View style={{ width: '9%', paddingRight: 4, overflow: 'hidden' }}>
              <Text style={[styles.tableCell, { textAlign: 'right' }]}>{(kw.clicks || 0).toLocaleString()}</Text>
            </View>
            <View style={{ width: '15%', paddingRight: 6, overflow: 'hidden' }}>
              <Text style={[styles.tableCellBold, { textAlign: 'right', color: EXECUTIVE_COLOR_TOKENS.wasteBleed.primary }]}>
                {formatCurrency(kw.marginalWaste || 0, currency)}
              </Text>
            </View>
            <View style={{ width: '14%', overflow: 'hidden' }}>
              <Text
                style={[
                  styles.tableCellBold,
                  {
                    textAlign: 'center',
                    color: showConfidence
                      ? EXECUTIVE_COLOR_TOKENS.neutral.slate700
                      : kw.hasCollision
                      ? EXECUTIVE_COLOR_TOKENS.neutral.pink600
                      : EXECUTIVE_COLOR_TOKENS.safeList.primary,
                  },
                ]}
              >
                {showConfidence ? `${Math.round((kw.confidenceScore || 0) * 100)}%` : kw.hasCollision ? 'Locked Exact' : 'Safe'}
              </Text>
            </View>
          </View>
        );
      })}
    </View>
  );
};
