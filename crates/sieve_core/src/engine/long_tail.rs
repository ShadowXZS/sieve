//! Fragmented Long-Tail Query Aggregator
//!
//! Architectural Guarantees:
//! - Aggregates search queries with <= 2 clicks across the account.
//! - Extracts shared root tokens without creating intermediate dynamic string arrays.
//! - Identifies root tokens appearing across >= 2 queries that collectively cause significant waste.
//! - Streams structured JSON directly into linear memory output buffers.

use core::fmt::Write;
use hashbrown::HashMap;
use crate::guard::safe_list::split_words;

const DEFAULT_TARGET_CPA_MICROS: i64 = 50_000_000;

/// Returns `true` if `token` (already lowercased ASCII) is a syntactic stopword
/// (articles, prepositions, conjunctions, auxiliaries, pronouns, wh-glue) that
/// must be masked from long-tail root token candidates.
#[inline]
pub fn is_syntactic_stopword(token: &[u8]) -> bool {
    matches!(
        token,
        b"a" | b"an" | b"the"
            | b"and" | b"or" | b"but" | b"nor" | b"so" | b"yet" | b"for"
            | b"both" | b"either" | b"neither" | b"although" | b"because"
            | b"since" | b"unless" | b"while" | b"whereas" | b"as" | b"if"
            | b"than" | b"whether" | b"though" | b"even"
            | b"about" | b"above" | b"across" | b"after" | b"against"
            | b"along" | b"among" | b"around" | b"at" | b"before" | b"behind"
            | b"below" | b"beneath" | b"beside" | b"between" | b"beyond"
            | b"by" | b"despite" | b"down" | b"during" | b"except" | b"from"
            | b"in" | b"inside" | b"into" | b"near" | b"of" | b"off" | b"on"
            | b"onto" | b"out" | b"outside" | b"over" | b"past" | b"round"
            | b"through" | b"throughout" | b"till" | b"to" | b"toward"
            | b"towards" | b"under" | b"underneath" | b"until" | b"unto"
            | b"up" | b"upon" | b"with" | b"within" | b"without" | b"via"
            | b"how" | b"get" | b"is" | b"are" | b"was" | b"were" | b"be"
            | b"been" | b"being" | b"am" | b"do" | b"does" | b"did"
            | b"can" | b"could" | b"would" | b"should" | b"will" | b"shall"
            | b"may" | b"might" | b"must" | b"have" | b"has" | b"had"
            | b"this" | b"that" | b"these" | b"those" | b"it" | b"its"
            | b"you" | b"your" | b"my" | b"we" | b"our" | b"they" | b"their"
            | b"me" | b"he" | b"she" | b"him" | b"her"
            | b"what" | b"when" | b"where" | b"who" | b"whom" | b"which" | b"why"
    )
}

#[derive(Clone, Debug, Default)]
pub struct LongTailRootAggregate {
    pub query_count: u64,
    pub clicks: u64,
    pub cost_micros: i64,
    pub conversions_micros: i64,
    pub waste_micros: i64,
}

#[derive(Clone, Debug)]
struct ConvertingLongTailRow {
    query: Box<[u8]>,
    cost_micros: i64,
    conversions_micros: i64,
}

pub struct FragmentedLongTailAggregator {
    pub target_cpa_micros: i64,
    pub root_tokens: HashMap<Box<[u8]>, LongTailRootAggregate>,
    pub total_long_tail_queries: u64,
    pub total_long_tail_clicks: u64,
    pub total_long_tail_cost_micros: i64,
    pub total_long_tail_waste_micros: i64,
    converting_rows: Vec<ConvertingLongTailRow>,
}

impl Default for FragmentedLongTailAggregator {
    fn default() -> Self {
        Self::new_micros(DEFAULT_TARGET_CPA_MICROS)
    }
}

impl FragmentedLongTailAggregator {
    pub fn new(target_cpa: f64) -> Self {
        let target_micros = if target_cpa.is_finite() && target_cpa > 0.0 {
            (target_cpa * 1_000_000.0).round() as i64
        } else {
            DEFAULT_TARGET_CPA_MICROS
        };
        Self::new_micros(target_micros)
    }

    pub fn new_micros(target_cpa_micros: i64) -> Self {
        Self {
            target_cpa_micros: if target_cpa_micros > 0 {
                target_cpa_micros
            } else {
                DEFAULT_TARGET_CPA_MICROS
            },
            root_tokens: HashMap::with_capacity(1024),
            total_long_tail_queries: 0,
            total_long_tail_clicks: 0,
            total_long_tail_cost_micros: 0,
            total_long_tail_waste_micros: 0,
            converting_rows: Vec::new(),
        }
    }

    pub fn reset(&mut self) {
        self.root_tokens.clear();
        self.total_long_tail_queries = 0;
        self.total_long_tail_clicks = 0;
        self.total_long_tail_cost_micros = 0;
        self.total_long_tail_waste_micros = 0;
        self.converting_rows.clear();
    }

    #[inline]
    fn compute_row_waste_micros(cost_micros: i64, conversions_micros: i64, target_cpa_micros: i64) -> i64 {
        let safe_cost = cost_micros.max(0);
        if conversions_micros <= 0 {
            safe_cost
        } else {
            let allowable = ((conversions_micros as i128 * target_cpa_micros as i128) / 1_000_000) as i64;
            (safe_cost - allowable).max(0)
        }
    }

    /// Evaluates a single search query record using `f64` dollar cost (converts to micros).
    #[inline]
    pub fn ingest_query(&mut self, query: &[u8], clicks: u64, cost: f64, conversions: f64) {
        let cost_micros = if cost.is_finite() {
            (cost * 1_000_000.0).round() as i64
        } else {
            0
        };
        self.ingest_query_micros(query, clicks, cost_micros, conversions);
    }

    /// Evaluates a single search query record in integer micro-units.
    /// If `clicks <= 2`, updates exact macro totals and aggregates non-stopword root tokens.
    #[inline]
    pub fn ingest_query_micros(
        &mut self,
        query: &[u8],
        clicks: u64,
        cost_micros: i64,
        conversions: f64,
    ) {
        let conv_micros = if conversions.is_finite() && conversions > 0.0 {
            (conversions * 1_000_000.0).round() as i64
        } else {
            0
        };
        self.ingest_query_exact(query, clicks, cost_micros, conv_micros);
    }

    /// Exact integer micro-unit ingestion for both cost and conversions.
    #[inline]
    pub fn ingest_query_exact(
        &mut self,
        query: &[u8],
        clicks: u64,
        cost_micros: i64,
        conversions_micros: i64,
    ) {
        if clicks > 2 {
            return;
        }

        let safe_cost = cost_micros.max(0);
        let safe_convs = conversions_micros.max(0);

        self.total_long_tail_queries += 1;
        self.total_long_tail_clicks += clicks;
        self.total_long_tail_cost_micros += safe_cost;

        let waste_micros =
            Self::compute_row_waste_micros(safe_cost, safe_convs, self.target_cpa_micros);
        self.total_long_tail_waste_micros += waste_micros;

        if safe_convs > 0 {
            self.converting_rows.push(ConvertingLongTailRow {
                query: Box::from(query),
                cost_micros: safe_cost,
                conversions_micros: safe_convs,
            });
        }

        let mut seen_tokens: Vec<Box<[u8]>> = Vec::with_capacity(8);
        split_words(query, |w| {
            if w.len() >= 2
                && !is_syntactic_stopword(w)
                && !seen_tokens.iter().any(|existing| existing.as_ref() == w)
            {
                seen_tokens.push(Box::from(w));
            }
        });

        for token in seen_tokens {
            let entry = self.root_tokens.entry(token).or_default();
            entry.query_count += 1;
            entry.clicks += clicks;
            entry.cost_micros += safe_cost;
            entry.conversions_micros += safe_convs;
            entry.waste_micros += waste_micros;
        }
    }

    /// Exports shared root tokens (query_count >= 2 with waste > 0) formatted as JSON.
    pub fn export_json(&self, output: &mut [u8]) -> usize {
        self.export_json_with_target_cpa(self.target_cpa_micros, output)
    }

    /// Exports shared root tokens recomputed against an explicit `target_cpa_micros`.
    pub fn export_json_with_target_cpa(&self, target_cpa_micros: i64, output: &mut [u8]) -> usize {
        let safe_target = if target_cpa_micros > 0 {
            target_cpa_micros
        } else {
            DEFAULT_TARGET_CPA_MICROS
        };

        let mut total_waste = self.total_long_tail_waste_micros;
        let mut waste_deltas: HashMap<Box<[u8]>, i64> = HashMap::new();

        if safe_target != self.target_cpa_micros && !self.converting_rows.is_empty() {
            for row in &self.converting_rows {
                let old_w = Self::compute_row_waste_micros(
                    row.cost_micros,
                    row.conversions_micros,
                    self.target_cpa_micros,
                );
                let new_w = Self::compute_row_waste_micros(
                    row.cost_micros,
                    row.conversions_micros,
                    safe_target,
                );
                let delta = new_w - old_w;
                if delta != 0 {
                    total_waste += delta;
                    let mut seen_tokens: Vec<Box<[u8]>> = Vec::with_capacity(8);
                    split_words(&row.query, |w| {
                        if w.len() >= 2
                            && !is_syntactic_stopword(w)
                            && !seen_tokens.iter().any(|existing| existing.as_ref() == w)
                        {
                            seen_tokens.push(Box::from(w));
                        }
                    });
                    for t in seen_tokens {
                        *waste_deltas.entry(t).or_insert(0) += delta;
                    }
                }
            }
        }

        let mut shared_roots: Vec<(&[u8], &LongTailRootAggregate, i64)> = self
            .root_tokens
            .iter()
            .filter_map(|(t, agg)| {
                let eff_waste = agg.waste_micros + waste_deltas.get(t).copied().unwrap_or(0);
                if agg.query_count >= 2 && eff_waste > 0 {
                    Some((t.as_ref(), agg, eff_waste))
                } else {
                    None
                }
            })
            .collect();

        // Sort deterministically by waste descending, then token ascending
        shared_roots.sort_by(|a, b| b.2.cmp(&a.2).then_with(|| a.0.cmp(b.0)));

        struct Cursor<'a> {
            buf: &'a mut [u8],
            pos: usize,
        }

        impl<'a> Write for Cursor<'a> {
            fn write_str(&mut self, s: &str) -> core::fmt::Result {
                let bytes = s.as_bytes();
                let remaining = self.buf.len().saturating_sub(self.pos);
                let to_copy = bytes.len().min(remaining);
                self.buf[self.pos..self.pos + to_copy].copy_from_slice(&bytes[..to_copy]);
                self.pos += to_copy;
                Ok(())
            }
        }

        let mut cursor = Cursor { buf: output, pos: 0 };
        let _ = write!(
            cursor,
            r#"{{"total_long_tail_queries":{},"total_long_tail_clicks":{},"total_long_tail_cost":{:.2},"total_long_tail_cost_micros":{},"total_long_tail_waste":{:.2},"total_long_tail_waste_micros":{},"identified_root_tokens_count":{},"root_tokens":["#,
            self.total_long_tail_queries,
            self.total_long_tail_clicks,
            self.total_long_tail_cost_micros as f64 / 1_000_000.0,
            self.total_long_tail_cost_micros,
            total_waste as f64 / 1_000_000.0,
            total_waste,
            shared_roots.len()
        );

        for (i, (token, agg, eff_waste)) in shared_roots.iter().enumerate() {
            if i > 0 {
                let _ = cursor.write_str(",");
            }
            let token_str = core::str::from_utf8(token).unwrap_or("");
            let _ = write!(
                cursor,
                r#"{{"token":"{}","query_count":{},"total_clicks":{},"total_cost":{:.2},"total_cost_micros":{},"total_conversions":{:.0},"waste":{:.2},"waste_micros":{}}}"#,
                token_str,
                agg.query_count,
                agg.clicks,
                agg.cost_micros as f64 / 1_000_000.0,
                agg.cost_micros,
                agg.conversions_micros as f64 / 1_000_000.0,
                *eff_waste as f64 / 1_000_000.0,
                eff_waste
            );
        }

        let _ = cursor.write_str("]}");
        cursor.pos
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_long_tail_1000_queries_root_token() {
        let mut agg = FragmentedLongTailAggregator::new(50.0);

        // Ingest 1,000 queries each with 1 click and $3 spend sharing "free"
        for i in 0..1000 {
            let q = format!("free trial query variation {}", i);
            agg.ingest_query(q.as_bytes(), 1, 3.0, 0.0);
        }

        // Add 1 high volume query (50 clicks) -> must be excluded
        agg.ingest_query(b"enterprise license download", 50, 150.0, 5.0);

        let mut out = [0u8; 8192];
        let len = agg.export_json(&mut out);
        assert!(len > 0);

        let json = core::str::from_utf8(&out[..len]).unwrap();
        assert!(json.contains(r#""total_long_tail_queries":1000"#));
        assert!(json.contains(r#""total_long_tail_clicks":1000"#));
        assert!(json.contains(r#""total_long_tail_waste":3000.00"#));
        assert!(json.contains(r#""token":"free""#));
        assert!(json.contains(r#""query_count":1000"#));
        assert!(json.contains(r#""waste":3000.00"#));
    }

    #[test]
    fn test_defect06_stopword_masking_preserves_macro_totals() {
        let mut agg = FragmentedLongTailAggregator::new_micros(50_000_000);
        agg.ingest_query_micros(b"how to get free manual", 1, 1_500_000, 0.0);
        agg.ingest_query_micros(b"how to get free pdf for the desk", 2, 2_500_000, 0.0);
        agg.ingest_query_micros(b"to the", 1, 1_000_000, 0.0);

        assert_eq!(agg.total_long_tail_queries, 3);
        assert_eq!(agg.total_long_tail_clicks, 4);
        assert_eq!(agg.total_long_tail_cost_micros, 5_000_000);
        assert_eq!(agg.total_long_tail_waste_micros, 5_000_000);

        for stopword in [b"to".as_slice(), b"how", b"get", b"for", b"the"] {
            assert!(
                !agg.root_tokens.contains_key(stopword),
                "Stopword {:?} must be excluded from root_tokens",
                core::str::from_utf8(stopword)
            );
        }
        assert!(agg.root_tokens.contains_key(b"free".as_slice()));
    }
}

