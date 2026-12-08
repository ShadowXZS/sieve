/**
 * Behavioral Unit Tests: Econometric & Bid Elasticity Engine
 * File line ceiling: <= 200 lines.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { EconometricEngine } from './econometric_engine.ts';
import type { SearchTermRecord, CurrencyMicros, ClickCount, ImpressionCount, QueryString } from '../types/index.ts';

function createTerm(overrides: Partial<SearchTermRecord>): SearchTermRecord {
  const rawQuery = overrides.rawQuery ?? ('sample query' as QueryString);
  return {
    rawQuery, normalizedQuery: overrides.normalizedQuery ?? rawQuery,
    campaignName: 'Campaign Alpha', adGroupName: 'AdGroup 1', matchType: 'BROAD',
    impressions: 100 as ImpressionCount, clicks: 10 as ClickCount, spendMicros: 20_000_000n as CurrencyMicros,
    conversions: 0, revenueMicros: 0n as CurrencyMicros, averageCpcMicros: 2_000_000n as CurrencyMicros,
    ...overrides,
  };
}

test('computeBreakEvenBidCeiling and mapElasticitySpectrum -> compute break-even ceiling and median CPC spread', () => {
  const engine = new EconometricEngine();
  const targetCpa = 50_000_000n as CurrencyMicros;
  assert.equal(engine.computeBreakEvenBidCeiling(0.10, targetCpa), 5_000_000n, '10% CVR * $50 CPA must yield $5.00 ceiling');

  const spectrum = engine.mapElasticitySpectrum([
    createTerm({ clicks: 10 as ClickCount, spendMicros: 49_600_000n as CurrencyMicros, averageCpcMicros: 4_960_000n as CurrencyMicros, conversions: 2 }),
    createTerm({ clicks: 10 as ClickCount, spendMicros: 21_300_000n as CurrencyMicros, averageCpcMicros: 2_130_000n as CurrencyMicros, conversions: 0 }),
  ], targetCpa);

  assert.deepEqual(
    { conv: spectrum.convertingMedianCpcMicros, nonConv: spectrum.nonConvertingMedianCpcMicros, delta: spectrum.cpcBoundaryDeltaMicros, ceiling: spectrum.optimalBidCeilingMicros },
    { conv: 4_960_000n, nonConv: 2_130_000n, delta: 2_830_000n, ceiling: 5_000_000n },
    'Spectrum must keep converting median CPC below break-even ceiling'
  );
});

const ELASTICITY_ZONE_CASES: ReadonlyArray<{ cpc: CurrencyMicros; breakEven?: CurrencyMicros; expected: 'PROFITABLE' | 'DIMINISHING' | 'DEAD_ZONE' }> = [
  { cpc: 4_000_000n as CurrencyMicros, expected: 'PROFITABLE' },
  { cpc: 5_000_000n as CurrencyMicros, expected: 'PROFITABLE' },
  { cpc: 6_000_000n as CurrencyMicros, breakEven: 7_500_000n as CurrencyMicros, expected: 'DIMINISHING' },
  { cpc: 7_500_000n as CurrencyMicros, breakEven: 7_500_000n as CurrencyMicros, expected: 'DIMINISHING' },
  { cpc: 8_000_000n as CurrencyMicros, breakEven: 7_500_000n as CurrencyMicros, expected: 'DEAD_ZONE' },
  { cpc: 10_000_000n as CurrencyMicros, expected: 'DEAD_ZONE' },
];

for (const tc of ELASTICITY_ZONE_CASES) {
  test(`classifyElasticityZone at ${Number(tc.cpc) / 1_000_000} -> classifies as ${tc.expected}`, () => {
    const zone = new EconometricEngine().classifyElasticityZone(tc.cpc, 5_000_000n as CurrencyMicros, tc.breakEven);
    assert.equal(zone, tc.expected, `CPC ${tc.cpc} must classify into ${tc.expected}`);
  });
}

test('computeConvexReallocationYield on benchmark waste -> enforces Cobb-Douglas (883905.56/50)^0.75 = 1533.12', () => {
  const yieldModel = new EconometricEngine().computeConvexReallocationYield(
    883_905_560_000n as CurrencyMicros,
    5_335_509_900_000n as CurrencyMicros,
    126_461.7,
    50_000_000n as CurrencyMicros,
    { gammaDamping: 0.75 }
  );

  assert.deepEqual(
    { delta: yieldModel.deltaConversions, inc: yieldModel.incrementalConversions, proj: yieldModel.projectedConversions, gamma: yieldModel.elasticityCoefficient, formula: yieldModel.reallocationFormula },
    { delta: 1533.12, inc: 1533.12, proj: 127994.82, gamma: 0.75, formula: 'COBB_DOUGLAS_POWER' },
    'Reallocation yield must apply non-linear Cobb-Douglas damping'
  );
  assert.notEqual(yieldModel.incrementalConversions, 13259, 'Linear scaling fallback must never be used');
});

test('computeConvexReallocationYield with annualization -> computes ROAS lift, efficiency multiplier, and annualized recovery', () => {
  const result = new EconometricEngine().computeConvexReallocationYield(
    10_000_000_000n as CurrencyMicros,
    100_000_000_000n as CurrencyMicros,
    1000,
    50_000_000n as CurrencyMicros,
    { gammaDamping: 0.75, annualizationMultiplier: 12 }
  );

  assert.equal(result.incrementalConversions, 53.18, 'Incremental conversions must equal (10000/50)^0.75 = 53.18');
  assert.equal(result.projectedConversions, 1053.18, 'Projected conversions must sum baseline + incremental');
  assert.equal(Math.round(result.projectedRoasLift * 10000) / 10000, 0.0532, 'Projected ROAS lift must reflect 5.32% gain');
  assert.equal(result.annualizedRecoveryMicros, 120_000_000_000n, 'Annualized recovery must scale monthly waste by 12x');
});

test('computeLiveBaselineMetrics -> derives $42.19 CPA and 3.23x ROAS from live data and zeroes empty input', () => {
  const engine = new EconometricEngine();
  const baseline = engine.computeLiveBaselineMetrics([
    createTerm({ spendMicros: 5_335_509_900_000n as CurrencyMicros, conversions: 126461.7, revenueMicros: 17_238_801_230_000n as CurrencyMicros }),
  ]);

  assert.equal(baseline.source, 'LIVE_INGESTED_DATA', 'Baseline must report LIVE_INGESTED_DATA source');
  assert.equal((Number(baseline.baselineCpaMicros) / 1_000_000).toFixed(2), '42.19', 'Live baseline CPA must equal $42.19');
  assert.equal(baseline.baselineRoas.toFixed(2), '3.23', 'Live baseline ROAS must equal 3.23x');

  const empty = engine.computeLiveBaselineMetrics([]);
  assert.deepEqual(
    { cpa: empty.baselineCpaMicros, roas: empty.baselineRoas, conv: empty.totalConversions },
    { cpa: 0n, roas: 0, conv: 0 },
    'Empty input must produce zeroed baseline without fallback constants'
  );
});

test('EconometricEngine zero-value edge cases -> return safe zero metrics without NaN or panic', () => {
  const engine = new EconometricEngine();
  const z = 0n as CurrencyMicros;
  assert.equal(engine.computeBreakEvenBidCeiling(0, z), 0n, 'Zero CVR/CPA ceiling must be 0n');
  assert.equal(engine.computeBreakEvenBidCeiling(0.15, z), 0n, 'Zero target CPA ceiling must be 0n');
  assert.equal(engine.mapElasticitySpectrum([]).elasticityZone, 'PROFITABLE', 'Empty spectrum must default to PROFITABLE');

  const zeroYield = engine.computeConvexReallocationYield(z, z, 0, z);
  assert.deepEqual(
    { inc: zeroYield.incrementalConversions, roas: zeroYield.projectedRoasLift, mult: zeroYield.efficiencyMultiplier, ann: zeroYield.annualizedRecoveryMicros },
    { inc: 0, roas: 0, mult: 1.0, ann: 0n },
    'Zero waste yield must remain finite with 1.0 multiplier'
  );

  const wf = engine.computeSpendWaterfall([], z);
  assert.deepEqual({ tot: wf.totalSpendMicros, wst: wf.wasteSpendMicros, sec: wf.securedSpendMicros, exp: wf.exploratorySpendMicros }, { tot: 0n, wst: 0n, sec: 0n, exp: 0n }, 'Empty waterfall must zero all tiers');
});

test('computeSpendWaterfall across mixed cohorts -> decomposes spend into secured, exploratory, and waste tiers', () => {
  const waterfall = new EconometricEngine().computeSpendWaterfall([
    createTerm({ conversions: 1, spendMicros: 40_000_000n as CurrencyMicros }),
    createTerm({ conversions: 1, spendMicros: 70_000_000n as CurrencyMicros }),
    createTerm({ conversions: 0, spendMicros: 20_000_000n as CurrencyMicros }),
    createTerm({ conversions: 0, spendMicros: 80_000_000n as CurrencyMicros }),
  ], 50_000_000n as CurrencyMicros);

  assert.deepEqual(
    { sec: waterfall.securedSpendMicros, wst: waterfall.wasteSpendMicros, exp: waterfall.exploratorySpendMicros, tot: waterfall.totalSpendMicros },
    { sec: 90_000_000n, wst: 100_000_000n, exp: 20_000_000n, tot: 210_000_000n },
    'Spend waterfall must reconcile secured, exploratory, and waste micro-units'
  );
});
