/**
 * Mathematical Cobb-Douglas Reallocation Formula Callout Box
 * Renders clean UTF-8 power notation without raw LaTeX or unspaced delimiters.
 * Line ceiling: <= 150 lines.
 */

import React from 'react';
import { View, Text } from '@react-pdf/renderer';
import { executivePdfStyles as styles, CERTIFIED_PDF_FONT } from '../styles.ts';
import { formatYieldConversions, type ReallocationModel } from '../../reallocation.ts';
import type { ExecutiveAnalytics } from '../../../utils/executiveAnalytics.ts';
import { formatCurrency, type SupportedCurrency } from '../../../utils/currency.ts';

export interface FormulaCalloutProps {
  reallocation: ReallocationModel;
  analytics: ExecutiveAnalytics;
  currency: SupportedCurrency;
}

export const FormulaCallout: React.FC<FormulaCalloutProps> = ({
  reallocation,
  analytics,
  currency,
}) => {
  const formattedCpa = formatCurrency(reallocation.marginalCPA, currency);
  const incrementalConversions = formatYieldConversions(
    analytics.reallocationYield.incrementalConversions || reallocation.incrementalConversions
  );

  return (
    <View style={styles.formulaCallout}>
      <View style={styles.formulaHeader}>
        <Text style={styles.formulaTitle}>
          Deterministic Capital Reallocation Model
        </Text>
        <Text style={[styles.formulaBadge, { fontFamily: CERTIFIED_PDF_FONT, textTransform: 'none' }]}>
          Cobb-Douglas (γ = 0.75)
        </Text>
      </View>

      <Text style={[styles.formulaEquation, { fontFamily: CERTIFIED_PDF_FONT }]}>
        Δ Conversions = (Recovered Waste / Marginal CPA) ^ 0.75
      </Text>

      <Text style={[styles.formulaSubstitutions, { fontFamily: CERTIFIED_PDF_FONT }]}>
        {`(Recovered Waste (${analytics.wasteBleed.formatted}) / Marginal CPA (${formattedCpa})) ^ 0.75  [γ = 0.75 Cobb-Douglas Damping]`}
      </Text>

      <Text style={[styles.formulaOutcome, { fontFamily: CERTIFIED_PDF_FONT }]}>
        = +{incrementalConversions} incremental acquisitions ({analytics.reallocationYield.formattedAnnualizedRecovery} annualized) with zero net budget expansion
      </Text>
    </View>
  );
};
