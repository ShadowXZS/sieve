/**
 * SIEVE Domain Core: Econometric, Live Baseline & Cobb-Douglas Reallocation Engine
 *
 * Implements IEconometricEnginePort adhering strictly to Clean Architecture:
 * - True Cobb-Douglas diminishing returns: `deltaConversions = (recoveredWaste / marginalCpa) ^ gamma`
 * - Live `BaselineAccountMetrics` derived exclusively from ingested search terms
 * - Break-even bid ceilings, elasticity spectrums, and four-tier spend waterfall
 */

import type { IEconometricEnginePort, ReallocationOptions } from '../ports/econometric_port.ts';
import type {
  BaselineAccountMetrics,
  BidElasticitySpectrum,
  ConvexReallocationYield,
  SpendWaterfallSpectrum,
  ElasticityZone,
  CurrencyMicros,
  SearchTermRecord,
} from '../types/index.ts';

/** Pure Cobb-Douglas diminishing returns yield: `(recoveredWaste / marginalCpa) ^ gamma`. */
export function computeCobbDouglasYield(
  recoveredWaste: number,
  marginalCpa: number,
  gamma: number = 0.75
): number {
  if (
    !Number.isFinite(recoveredWaste) ||
    !Number.isFinite(marginalCpa) ||
    !Number.isFinite(gamma) ||
    recoveredWaste <= 0 ||
    marginalCpa <= 0 ||
    gamma <= 0
  ) {
    return 0;
  }
  const ratio = recoveredWaste / marginalCpa;
  if (!Number.isFinite(ratio) || ratio <= 0) return 0;
  const raw = Math.pow(ratio, gamma);
  return Number.isFinite(raw) ? Math.round(raw * 100) / 100 : 0;
}

function computeMedian(values: CurrencyMicros[]): CurrencyMicros {
  if (values.length === 0) return 0n as CurrencyMicros;
  const sorted = [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return ((sorted[mid - 1] + sorted[mid]) / 2n) as CurrencyMicros;
}

export class EconometricEngine implements IEconometricEnginePort {
  computeBreakEvenBidCeiling(conversionRate: number, targetCpaMicros: CurrencyMicros): CurrencyMicros {
    if (!Number.isFinite(conversionRate) || conversionRate <= 0 || targetCpaMicros <= 0n) {
      return 0n as CurrencyMicros;
    }
    return BigInt(Math.round(conversionRate * Number(targetCpaMicros))) as CurrencyMicros;
  }

  classifyElasticityZone(
    cpcMicros: CurrencyMicros,
    optimalCeilingMicros: CurrencyMicros,
    breakEvenBoundaryMicros?: CurrencyMicros
  ): ElasticityZone {
    if (cpcMicros <= optimalCeilingMicros) return 'PROFITABLE';
    const boundary = breakEvenBoundaryMicros ?? ((optimalCeilingMicros * 150n) / 100n);
    return cpcMicros <= boundary ? 'DIMINISHING' : 'DEAD_ZONE';
  }

  computeLiveBaselineMetrics(searchTerms: readonly SearchTermRecord[]): BaselineAccountMetrics {
    let totalSpendMicros = 0n;
    let totalConversions = 0;
    let totalRevenueMicros = 0n;

    for (const term of searchTerms) {
      if (term.spendMicros > 0n) totalSpendMicros += term.spendMicros;
      if (Number.isFinite(term.conversions) && term.conversions > 0) totalConversions += term.conversions;
      if (term.revenueMicros > 0n) totalRevenueMicros += term.revenueMicros;
    }

    const baselineCpaMicros = totalConversions > 0
      ? (BigInt(Math.round(Number(totalSpendMicros) / totalConversions)) as CurrencyMicros)
      : (0n as CurrencyMicros);
    const baselineRoas = totalSpendMicros > 0n ? Number(totalRevenueMicros) / Number(totalSpendMicros) : 0;

    return {
      totalSpendMicros: totalSpendMicros as CurrencyMicros,
      totalConversions,
      totalRevenueMicros: totalRevenueMicros as CurrencyMicros,
      baselineCpaMicros,
      baselineRoas: Number.isFinite(baselineRoas) ? baselineRoas : 0,
      source: 'LIVE_INGESTED_DATA',
    };
  }

  mapElasticitySpectrum(
    searchTerms: readonly SearchTermRecord[],
    targetCpaMicros?: CurrencyMicros
  ): BidElasticitySpectrum {
    const convertingCpcs: CurrencyMicros[] = [];
    const nonConvertingCpcs: CurrencyMicros[] = [];
    let maxObservedCpc = 0n as CurrencyMicros;
    let totalClicks = 0;
    let totalConversions = 0;

    for (const term of searchTerms) {
      if (term.clicks > 0) {
        totalClicks += term.clicks;
        totalConversions += term.conversions;
        const cpc = term.averageCpcMicros > 0n
          ? term.averageCpcMicros
          : term.spendMicros > 0n
            ? ((term.spendMicros / BigInt(Math.round(term.clicks))) as CurrencyMicros)
            : (0n as CurrencyMicros);

        if (cpc > maxObservedCpc) maxObservedCpc = cpc;
        if (term.conversions > 0) convertingCpcs.push(cpc);
        else nonConvertingCpcs.push(cpc);
      }
    }

    const convertingMedianCpcMicros = computeMedian(convertingCpcs);
    const nonConvertingMedianCpcMicros = computeMedian(nonConvertingCpcs);
    const cpcBoundaryDeltaMicros = convertingMedianCpcMicros > nonConvertingMedianCpcMicros
      ? ((convertingMedianCpcMicros - nonConvertingMedianCpcMicros) as CurrencyMicros)
      : (0n as CurrencyMicros);

    const cvr = totalClicks > 0 ? totalConversions / totalClicks : 0;
    const optimalBidCeilingMicros = targetCpaMicros && targetCpaMicros > 0n
      ? this.computeBreakEvenBidCeiling(cvr, targetCpaMicros)
      : (0n as CurrencyMicros);

    return {
      convertingMedianCpcMicros,
      nonConvertingMedianCpcMicros,
      cpcBoundaryDeltaMicros,
      optimalBidCeilingMicros,
      elasticityZone: this.classifyElasticityZone(maxObservedCpc, optimalBidCeilingMicros),
      maxObservedCpcMicros: maxObservedCpc,
    };
  }

  computeConvexReallocationYield(
    recoveredWasteMicros: CurrencyMicros,
    _baselineSpendMicros: CurrencyMicros,
    baselineConversions: number,
    targetCpaMicros: CurrencyMicros,
    options?: ReallocationOptions
  ): ConvexReallocationYield {
    const rawGamma = options?.gammaDamping ?? 0.75;
    const elasticityCoefficient = Number.isFinite(rawGamma) && rawGamma > 0
      ? Math.min(0.85, Math.max(0.70, rawGamma))
      : 0.75;
    const annualMult = BigInt(Math.round(options?.annualizationMultiplier ?? 12));

    const safeRecovered = recoveredWasteMicros > 0n ? recoveredWasteMicros : 0n;
    const rawCpa = options?.marginalCpaMicros !== undefined ? options.marginalCpaMicros : targetCpaMicros;
    const safeTargetCpa = rawCpa > 0n ? rawCpa : 0n;
    const safeBaselineConvs = Number.isFinite(baselineConversions) && baselineConversions > 0 ? baselineConversions : 0;

    const deltaConversions = safeRecovered > 0n && safeTargetCpa > 0n
      ? computeCobbDouglasYield(Number(safeRecovered), Number(safeTargetCpa), elasticityCoefficient)
      : 0;
    const projectedConversions = Math.round((safeBaselineConvs + deltaConversions) * 100) / 100;
    const projectedRoasLift = safeBaselineConvs > 0 ? deltaConversions / safeBaselineConvs : 0;
    const efficiencyMultiplier = safeBaselineConvs > 0 ? projectedConversions / safeBaselineConvs : 1.0;

    return {
      baselineConversions: safeBaselineConvs,
      projectedConversions,
      elasticityCoefficient,
      targetCpaMicros: safeTargetCpa as CurrencyMicros,
      projectedRoasLift,
      deltaConversions,
      incrementalConversions: deltaConversions,
      recoveredWasteMicros: safeRecovered as CurrencyMicros,
      marginalCpaMicros: safeTargetCpa as CurrencyMicros,
      baselineMetrics: options?.baselineMetrics,
      reallocationFormula: 'COBB_DOUGLAS_POWER',
      annualizedRecoveryMicros: (safeRecovered * annualMult) as CurrencyMicros,
      efficiencyMultiplier,
    };
  }

  computeSpendWaterfall(
    searchTerms: readonly SearchTermRecord[],
    targetCpaMicros: CurrencyMicros,
    options?: { optimalBidCeilingMicros?: CurrencyMicros; minClicks?: number }
  ): SpendWaterfallSpectrum {
    let securedSpendMicros = 0n as CurrencyMicros;
    let exploratorySpendMicros = 0n as CurrencyMicros;
    let wasteSpendMicros = 0n as CurrencyMicros;
    const safeTargetCpa = targetCpaMicros > 0n ? targetCpaMicros : 0n;
    const ceiling = options?.optimalBidCeilingMicros ?? 0n;
    const minClicks = options?.minClicks ?? 5;

    for (const term of searchTerms) {
      const spend = term.spendMicros > 0n ? term.spendMicros : 0n;
      if (spend === 0n) continue;

      if (term.conversions > 0) {
        if (safeTargetCpa > 0n) {
          const allowableCost = BigInt(Math.round(term.conversions * Number(safeTargetCpa))) as CurrencyMicros;
          if (spend <= allowableCost) {
            securedSpendMicros = (securedSpendMicros + spend) as CurrencyMicros;
          } else {
            securedSpendMicros = (securedSpendMicros + allowableCost) as CurrencyMicros;
            wasteSpendMicros = (wasteSpendMicros + (spend - allowableCost)) as CurrencyMicros;
          }
        } else {
          securedSpendMicros = (securedSpendMicros + spend) as CurrencyMicros;
        }
      } else {
        const isLowSample = (safeTargetCpa > 0n && spend < safeTargetCpa) || (term.clicks > 0 && term.clicks < Math.max(10, minClicks * 2));
        const isHighCpc = ceiling > 0n && term.averageCpcMicros >= ceiling;
        if (isLowSample && (isHighCpc || term.conversions <= 0)) {
          exploratorySpendMicros = (exploratorySpendMicros + spend) as CurrencyMicros;
        } else if (term.hasCollision) {
          securedSpendMicros = (securedSpendMicros + spend) as CurrencyMicros;
        } else {
          wasteSpendMicros = (wasteSpendMicros + spend) as CurrencyMicros;
        }
      }
    }

    const totalSpendMicros = (securedSpendMicros + exploratorySpendMicros + wasteSpendMicros) as CurrencyMicros;
    const protectedSpendMicros = (totalSpendMicros >= (wasteSpendMicros + exploratorySpendMicros)
      ? (totalSpendMicros - wasteSpendMicros - exploratorySpendMicros)
      : 0n) as CurrencyMicros;

    return { totalSpendMicros, wasteSpendMicros, securedSpendMicros: protectedSpendMicros, exploratorySpendMicros };
  }
}
