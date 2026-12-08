//! Marginal CPA drag metrics and spend efficiency analysis.
//!
//! Architectural Guarantees:
//! - Pure numerical primitives without dynamic standard library heap allocations.
//! - Non-negative drag clamping and bounded waste ratios.
//! - Strict mathematical invariants: Zero division-by-zero, Zero NaN, Zero Infinity.

/// Calculates CPA efficiency metrics and marginal waste drag in integer micro-units.
///
/// Returns `(realized_cpa_micros, marginal_drag_micros, waste_ratio)`.
#[inline]
pub fn calculate_cpa_drag_micros(
    cost_micros: i64,
    conversions: f64,
    target_cpa_micros: i64,
) -> (i64, i64, f64) {
    let safe_cost = cost_micros.max(0);
    let safe_convs = if conversions.is_finite() {
        conversions.max(0.0)
    } else {
        0.0
    };
    let safe_target = target_cpa_micros.max(0);

    let realized_cpa_micros = if safe_convs > 0.0 {
        let val = (safe_cost as f64) / safe_convs;
        if val.is_finite() {
            val.round() as i64
        } else {
            safe_cost
        }
    } else {
        safe_cost
    };

    let marginal_drag_micros = if safe_convs <= 0.0 {
        safe_cost
    } else {
        let allowable = (safe_convs * (safe_target as f64)).round();
        let allowable_i64 = if allowable.is_finite() && allowable >= 0.0 {
            allowable as i64
        } else {
            0
        };
        (safe_cost - allowable_i64).max(0)
    };

    let waste_ratio = if safe_cost > 0 {
        ((marginal_drag_micros as f64) / (safe_cost as f64)).clamp(0.0, 1.0)
    } else {
        0.0
    };

    (realized_cpa_micros, marginal_drag_micros, waste_ratio)
}

/// Computes Cobb-Douglas reallocation conversion yield:
/// `delta_conversions = (waste_micros / marginal_cpa_micros).powf(gamma)`.
/// Guards against `<= 0` denominators, non-positive waste, and non-finite `NaN`/`Inf` inputs.
#[inline]
pub fn calculate_reallocation_yield(
    waste_micros: i64,
    marginal_cpa_micros: i64,
    gamma: f64,
) -> f64 {
    if waste_micros <= 0 || marginal_cpa_micros <= 0 || !gamma.is_finite() || gamma <= 0.0 {
        return 0.0;
    }
    let ratio = (waste_micros as f64) / (marginal_cpa_micros as f64);
    if !ratio.is_finite() || ratio <= 0.0 {
        return 0.0;
    }
    let yield_val = ratio.powf(gamma);
    if yield_val.is_finite() {
        yield_val
    } else {
        0.0
    }
}

/// Calculates projected CPA (in micros) after recovering recoverable waste:
/// `(total_spend_micros - recovered_waste_micros) / (base_conversions + yield_convs)`.
/// Guards against zero conversions and negative net spend without NaN or Inf.
#[inline]
pub fn calculate_projected_cpa_micros(
    total_spend_micros: i64,
    recovered_waste_micros: i64,
    base_conversions_micros: i64,
    yield_convs: f64,
) -> i64 {
    let base_convs = if base_conversions_micros > 0 {
        (base_conversions_micros as f64) / 1_000_000.0
    } else {
        0.0
    };
    let safe_yield = if yield_convs.is_finite() && yield_convs > 0.0 {
        yield_convs
    } else {
        0.0
    };
    let projected_convs = base_convs + safe_yield;
    if projected_convs <= 0.0 {
        return 0;
    }
    let net_spend_micros = total_spend_micros
        .max(0)
        .saturating_sub(recovered_waste_micros.max(0));
    let projected_micros = (net_spend_micros as f64) / projected_convs;
    if projected_micros.is_finite() && projected_micros > 0.0 {
        projected_micros.round() as i64
    } else {
        0
    }
}

/// Calculates CPA efficiency metrics and marginal waste drag.
///
/// Strict Marginal Waste Definition:
/// - Non-converting terms (conversions <= 0.0): Marginal Waste = Total Spend (`cost.max(0.0)`).
/// - Converting terms (conversions > 0.0): Marginal Waste = `(cost - (conversions * target_cpa)).max(0.0)`.
///
/// Mathematical Invariants:
/// - Any NaN, Infinite, or negative input is sanitized to safe finite bounds.
/// - When conversions <= 0.0, realized CPA safely defaults to cost.
/// - Waste ratio is strictly clamped to [0.0, 1.0].
///
/// Returns `(realized_cpa, marginal_drag, waste_ratio)`.
#[inline]
pub fn calculate_cpa_drag(cost: f64, conversions: f64, target_cpa: f64) -> (f64, f64, f64) {
    let cost = if cost.is_finite() { cost.max(0.0) } else { 0.0 };
    let conversions = if conversions.is_finite() { conversions.max(0.0) } else { 0.0 };
    let target_cpa = if target_cpa.is_finite() { target_cpa.max(0.0) } else { 0.0 };

    let realized_cpa = if conversions > 0.0 {
        cost / conversions
    } else {
        cost
    };

    let marginal_drag = if conversions <= 0.0 {
        cost
    } else {
        (cost - (conversions * target_cpa)).max(0.0)
    };

    let waste_ratio = if cost > 0.0 {
        (marginal_drag / cost).clamp(0.0, 1.0)
    } else {
        0.0
    };

    (realized_cpa, marginal_drag, waste_ratio)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_cpa_drag_calculation() {
        // Converting term exceeding target CPA
        let (cpa, drag, ratio) = calculate_cpa_drag(500.0, 5.0, 50.0);
        assert_eq!(cpa, 100.0);
        assert_eq!(drag, 250.0);
        assert_eq!(ratio, 0.5);

        // Non-converting term (Conversions == 0): Marginal Waste = Total Spend
        let (cpa_zero, drag_zero, ratio_zero) = calculate_cpa_drag(150.0, 0.0, 50.0);
        assert_eq!(cpa_zero, 150.0);
        assert_eq!(drag_zero, 150.0);
        assert_eq!(ratio_zero, 1.0);

        // Converting term below target CPA (no waste)
        let (cpa_low, drag_low, ratio_low) = calculate_cpa_drag(80.0, 2.0, 50.0);
        assert_eq!(cpa_low, 40.0);
        assert_eq!(drag_low, 0.0);
        assert_eq!(ratio_low, 0.0);
    }

    #[test]
    fn test_cpa_drag_invariants_and_nan_safety() {
        // NaN inputs must produce finite 0.0 or safe results, never NaN
        let (cpa_nan, drag_nan, ratio_nan) = calculate_cpa_drag(f64::NAN, f64::NAN, f64::NAN);
        assert!(!cpa_nan.is_nan(), "realized CPA must not be NaN");
        assert!(!drag_nan.is_nan(), "marginal drag must not be NaN");
        assert!(!ratio_nan.is_nan(), "waste ratio must not be NaN");
        assert_eq!(cpa_nan, 0.0);
        assert_eq!(drag_nan, 0.0);
        assert_eq!(ratio_nan, 0.0);

        // Infinity inputs
        let (cpa_inf, drag_inf, ratio_inf) = calculate_cpa_drag(f64::INFINITY, 0.0, 50.0);
        assert!(cpa_inf.is_finite());
        assert!(drag_inf.is_finite());
        assert!(ratio_inf.is_finite());

        // Negative spend and conversions
        let (cpa_neg, drag_neg, ratio_neg) = calculate_cpa_drag(-100.0, -5.0, -20.0);
        assert_eq!(cpa_neg, 0.0);
        assert_eq!(drag_neg, 0.0);
        assert_eq!(ratio_neg, 0.0);

        // Division by zero with 0 conversions
        let (cpa_div0, drag_div0, ratio_div0) = calculate_cpa_drag(0.0, 0.0, 50.0);
        assert!(!cpa_div0.is_nan());
        assert!(!drag_div0.is_nan());
        assert!(!ratio_div0.is_nan());
        assert_eq!(cpa_div0, 0.0);
        assert_eq!(drag_div0, 0.0);
        assert_eq!(ratio_div0, 0.0);
    }

    #[test]
    fn test_defect02_cobb_douglas_reallocation_yield() {
        // (883905.56 / 50.00) ^ 0.75 ≈ 1533.12
        let yield_val = calculate_reallocation_yield(883_905_560_000, 50_000_000, 0.75);
        assert!((yield_val - 1533.12).abs() < 0.01, "expected ~1533.12, got {}", yield_val);

        // Edge cases: zero/negative/NaN/Inf
        assert_eq!(calculate_reallocation_yield(0, 50_000_000, 0.75), 0.0);
        assert_eq!(calculate_reallocation_yield(-100, 50_000_000, 0.75), 0.0);
        assert_eq!(calculate_reallocation_yield(100_000_000, 0, 0.75), 0.0);
        assert_eq!(calculate_reallocation_yield(100_000_000, -50_000_000, 0.75), 0.0);
        assert_eq!(calculate_reallocation_yield(100_000_000, 50_000_000, f64::NAN), 0.0);
        assert_eq!(calculate_reallocation_yield(100_000_000, 50_000_000, f64::INFINITY), 0.0);
    }

    #[test]
    fn test_projected_cpa_after_waste_recovery() {
        // Issue 1: Projected CPA = ($5,335,509.90 - $797,439.07) / (126,461.70 + 1,419.21) = $35.49
        let yield_convs = calculate_reallocation_yield(797_439_070_000, 50_000_000, 0.75);
        assert!((yield_convs - 1419.21).abs() < 0.01);

        let projected_cpa_micros = calculate_projected_cpa_micros(
            5_335_509_900_000,
            797_439_070_000,
            126_461_700_000,
            yield_convs,
        );
        let projected_cpa = projected_cpa_micros as f64 / 1_000_000.0;
        assert!(
            (projected_cpa - 35.49).abs() < 0.01,
            "Projected CPA must be ~$35.49, got {}",
            projected_cpa
        );

        // Zero conversion safety
        assert_eq!(calculate_projected_cpa_micros(100_000_000, 0, 0, 0.0), 0);
        assert_eq!(calculate_projected_cpa_micros(0, 0, 0, 0.0), 0);
    }
}
