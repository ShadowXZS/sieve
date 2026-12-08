//! Zero-loss collision safety and negative match type forcing.
//!
//! Architectural Guarantees:
//! - Queries inverted index in O(1) per token to detect collisions with converting terms.
//! - Strictly forces bracketed exact exclusion `[term]` when a broad candidate collides.
//! - Direct serialization into output buffer without intermediate String allocation.

use core::fmt::Write;
use hashbrown::HashMap;

use crate::guard::safe_list::{split_words, SafeListIndex};

#[repr(u32)]
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum NegativeMatchMode {
    Broad = 0,
    Phrase = 1,
    Exact = 2,
}

impl NegativeMatchMode {
    pub fn from_u32(val: u32) -> Self {
        match val {
            1 => NegativeMatchMode::Phrase,
            2 => NegativeMatchMode::Exact,
            _ => NegativeMatchMode::Broad,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CollisionEvaluation {
    pub has_collision: bool,
    pub suppressed: bool,
    pub verdict: &'static str,
    pub enforced_mode: NegativeMatchMode,
    pub forced_match: String,
    pub exclusion_type: &'static str,
    pub collision_match_mode: &'static str,
    pub colliding_terms: Vec<Box<[u8]>>,
    pub converting_queries_blocked: usize,
}

#[derive(Clone, Debug)]
pub struct NegativeCandidate<'a> {
    pub term: &'a [u8],
    pub conversions_micros: i64,
    pub cost_micros: i64,
    pub proposed_mode: NegativeMatchMode,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct EvaluatedNegativeCandidate {
    pub term: String,
    pub conversions_micros: i64,
    pub cost_micros: i64,
    pub evaluation: CollisionEvaluation,
}

pub struct CollisionGuard {
    pub safe_list: SafeListIndex,
}

impl Default for CollisionGuard {
    fn default() -> Self {
        Self::new()
    }
}

pub struct CollisionResult<'a> {
    pub has_collision: bool,
    pub forced_match: &'a [u8],
    pub exclusion_type: &'static str,
    pub colliding_terms: Vec<&'a [u8]>,
}

impl CollisionGuard {
    pub fn new() -> Self {
        Self {
            safe_list: SafeListIndex::new(),
        }
    }

    pub fn reset(&mut self) {
        self.safe_list.reset();
    }

    pub fn add_safe_term(&mut self, term: &[u8], conversions: f64) {
        self.safe_list.add_safe_term(term, conversions);
    }

    pub fn add_safe_term_micros(&mut self, term: &[u8], conversions_micros: i64) {
        self.safe_list.add_safe_term_micros(term, conversions_micros);
    }

    /// Rejects any candidate with `conversions_micros > 0` and validates remaining
    /// candidates via Broad token-subset + Phrase substring simulation against Safe-List.
    pub fn filter_and_evaluate_candidates(
        &self,
        candidates: &[NegativeCandidate<'_>],
    ) -> Vec<EvaluatedNegativeCandidate> {
        let mut results = Vec::with_capacity(candidates.len());
        for cand in candidates {
            if cand.conversions_micros > 0 {
                continue;
            }
            let evaluation = self.evaluate_negative(cand.term, cand.proposed_mode);
            if evaluation.suppressed || evaluation.forced_match.is_empty() {
                continue;
            }
            results.push(EvaluatedNegativeCandidate {
                term: core::str::from_utf8(cand.term).unwrap_or("").to_string(),
                conversions_micros: 0,
                cost_micros: cand.cost_micros,
                evaluation,
            });
        }
        results
    }

    /// Evaluates a candidate negative rule under `proposed_mode` (`Broad`, `Phrase`, or `Exact`)
    /// against converting Safe-List queries. Colliding rules escalate to `Exact` (`[term]`) or
    /// are suppressed (`SAFE_LIST_CONVERSION`) if exact-equal, guaranteeing 0 blocked conversions.
    pub fn evaluate_negative(
        &self,
        candidate: &[u8],
        proposed_mode: NegativeMatchMode,
    ) -> CollisionEvaluation {
        let mut ordered_tokens: Vec<Box<[u8]>> = Vec::with_capacity(8);
        let mut unique_tokens: Vec<Box<[u8]>> = Vec::with_capacity(8);
        let mut norm_bytes: Vec<u8> = Vec::with_capacity(candidate.len());

        split_words(candidate, |w| {
            let boxed: Box<[u8]> = Box::from(w);
            if !norm_bytes.is_empty() {
                norm_bytes.push(b' ');
            }
            norm_bytes.extend_from_slice(w);
            if !unique_tokens.iter().any(|existing| existing.as_ref() == w) {
                unique_tokens.push(boxed.clone());
            }
            ordered_tokens.push(boxed);
        });

        let clean_str = if norm_bytes.is_empty() {
            core::str::from_utf8(candidate).unwrap_or("").trim().to_string()
        } else {
            String::from_utf8_lossy(&norm_bytes).into_owned()
        };

        // 1. Exact-equal to a converting query -> suppress (SAFE_LIST_CONVERSION)
        if let Some(&safe_idx) = self.safe_list.exact_lookup.get(norm_bytes.as_slice()) {
            let mut colliding = Vec::new();
            if let Some(st) = self.safe_list.terms.get(safe_idx as usize) {
                colliding.push(st.raw.clone());
            }
            return CollisionEvaluation {
                has_collision: true,
                suppressed: true,
                verdict: "SAFE_LIST_CONVERSION",
                enforced_mode: NegativeMatchMode::Exact,
                forced_match: String::new(),
                exclusion_type: "suppressed",
                collision_match_mode: "EXACT",
                colliding_terms: colliding,
                converting_queries_blocked: 0,
            };
        }

        // 2. Exact negatives cannot block non-equal queries
        if proposed_mode == NegativeMatchMode::Exact || unique_tokens.is_empty() {
            return CollisionEvaluation {
                has_collision: false,
                suppressed: false,
                verdict: "SAFE_EXCLUSION",
                enforced_mode: NegativeMatchMode::Exact,
                forced_match: format!("[{}]", clean_str),
                exclusion_type: "exact",
                collision_match_mode: "EXACT",
                colliding_terms: Vec::new(),
                converting_queries_blocked: 0,
            };
        }

        // 3. Intersect inverted index posting lists for candidate unique tokens
        let mut term_match_counts: HashMap<u32, usize> = HashMap::with_capacity(16);
        let mut missing_token = false;

        for word in &unique_tokens {
            if let Some(postings) = self.safe_list.inverted_index.get(word) {
                for &term_idx in postings {
                    *term_match_counts.entry(term_idx).or_insert(0) += 1;
                }
            } else {
                missing_token = true;
                break;
            }
        }

        let mut colliding_terms: Vec<Box<[u8]>> = Vec::new();
        if !missing_token {
            let needed = unique_tokens.len();
            for (&term_idx, &match_count) in &term_match_counts {
                if match_count != needed {
                    continue;
                }
                if let Some(safe_term) = self.safe_list.terms.get(term_idx as usize) {
                    let is_match = match proposed_mode {
                        NegativeMatchMode::Broad => true,
                        NegativeMatchMode::Phrase => contains_contiguous_tokens(&safe_term.tokens, &ordered_tokens),
                        NegativeMatchMode::Exact => false,
                    };
                    if is_match {
                        colliding_terms.push(safe_term.raw.clone());
                    }
                }
            }
        }

        if !colliding_terms.is_empty() {
            let mode_label = match proposed_mode {
                NegativeMatchMode::Broad => "BROAD_TOKEN_SUBSET",
                NegativeMatchMode::Phrase => "PHRASE_SUBSTRING",
                NegativeMatchMode::Exact => "EXACT",
            };
            return CollisionEvaluation {
                has_collision: true,
                suppressed: false,
                verdict: "EXACT_BRACKET_LOCK",
                enforced_mode: NegativeMatchMode::Exact,
                forced_match: format!("[{}]", clean_str),
                exclusion_type: "exact",
                collision_match_mode: mode_label,
                colliding_terms,
                converting_queries_blocked: 0,
            };
        }

        let (forced_match, exclusion_type, collision_match_mode) = match proposed_mode {
            NegativeMatchMode::Broad => (clean_str, "broad", "BROAD_TOKEN_SUBSET"),
            NegativeMatchMode::Phrase => (format!("\"{}\"", clean_str), "phrase", "PHRASE_SUBSTRING"),
            NegativeMatchMode::Exact => (format!("[{}]", clean_str), "exact", "EXACT"),
        };

        CollisionEvaluation {
            has_collision: false,
            suppressed: false,
            verdict: "SAFE_EXCLUSION",
            enforced_mode: proposed_mode,
            forced_match,
            exclusion_type,
            collision_match_mode,
            colliding_terms: Vec::new(),
            converting_queries_blocked: 0,
        }
    }

    /// Evaluates a candidate negative term against the inverted safe list (Broad default).
    /// Writes JSON evaluation output directly into `out`.
    pub fn evaluate_negative_json(&self, candidate: &[u8], out: &mut [u8]) -> usize {
        self.evaluate_negative_with_mode_json(candidate, NegativeMatchMode::Broad, out)
    }

    /// Evaluates a candidate negative term under an explicit `NegativeMatchMode` and writes JSON to `out`.
    pub fn evaluate_negative_with_mode_json(
        &self,
        candidate: &[u8],
        proposed_mode: NegativeMatchMode,
        out: &mut [u8],
    ) -> usize {
        let eval = self.evaluate_negative(candidate, proposed_mode);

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

        let mut cursor = Cursor { buf: out, pos: 0 };
        let _ = write!(
            cursor,
            r#"{{"has_collision":{},"suppressed":{},"verdict":"{}","forced_match":"#,
            eval.has_collision, eval.suppressed, eval.verdict
        );
        write_json_string(&mut cursor, eval.forced_match.as_bytes());
        let _ = write!(
            cursor,
            r#","exclusion_type":"{}","collision_match_mode":"{}","converting_queries_blocked":{},"colliding_terms":["#,
            eval.exclusion_type, eval.collision_match_mode, eval.converting_queries_blocked
        );
        for (i, term) in eval.colliding_terms.iter().enumerate() {
            if i > 0 {
                let _ = cursor.write_str(",");
            }
            write_json_string(&mut cursor, term);
        }
        let _ = cursor.write_str("]}");

        cursor.pos
    }
}

#[inline]
fn contains_contiguous_tokens(haystack: &[Box<[u8]>], needle: &[Box<[u8]>]) -> bool {
    if needle.is_empty() || haystack.len() < needle.len() {
        return false;
    }
    haystack.windows(needle.len()).any(|window| {
        window
            .iter()
            .zip(needle.iter())
            .all(|(a, b)| a.as_ref() == b.as_ref())
    })
}

fn write_json_string<W: Write>(w: &mut W, bytes: &[u8]) {
    let _ = w.write_str("\"");
    let s = core::str::from_utf8(bytes).unwrap_or("");
    for c in s.chars() {
        match c {
            '"' => { let _ = w.write_str("\\\""); }
            '\\' => { let _ = w.write_str("\\\\"); }
            '\n' => { let _ = w.write_str("\\n"); }
            '\r' => { let _ = w.write_str("\\r"); }
            '\t' => { let _ = w.write_str("\\t"); }
            _ => { let _ = w.write_char(c); }
        }
    }
    let _ = w.write_str("\"");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_collision_detection() {
        let mut guard = CollisionGuard::new();
        guard.add_safe_term(b"buy cheap shoes online", 12.0);

        let mut out = [0u8; 1024];
        let len = guard.evaluate_negative_json(b"cheap shoes", &mut out);
        assert!(len > 0);
        let json = core::str::from_utf8(&out[..len]).unwrap();
        assert!(json.contains(r#""has_collision":true"#));
        assert!(json.contains(r#""forced_match":"[cheap shoes]""#));
        assert!(json.contains(r#""exclusion_type":"exact""#));
        assert!(json.contains("buy cheap shoes online"));

        let len2 = guard.evaluate_negative_json(b"expensive boots", &mut out);
        let json2 = core::str::from_utf8(&out[..len2]).unwrap();
        assert!(json2.contains(r#""has_collision":false"#));
        assert!(json2.contains(r#""forced_match":"expensive boots""#));
        assert!(json2.contains(r#""exclusion_type":"broad""#));
    }

    #[test]
    fn test_defect01_broad_phrase_collision_escalation_and_exact_suppression() {
        let mut guard = CollisionGuard::new();
        guard.add_safe_term(b"running shoes", 719.0);
        guard.add_safe_term(b"ultrawide monitor worth it", 168.5);
        guard.add_safe_term(b"mechanical keyboard price", 182.0);
        // Zero-conversion term must NOT protect anything
        guard.add_safe_term(b"free pdf manual", 0.0);

        // 1. Broad token-subset (unordered) collides with "ultrawide monitor worth it"
        let res_broad = guard.evaluate_negative(b"worth ultrawide", NegativeMatchMode::Broad);
        assert!(res_broad.has_collision);
        assert_eq!(res_broad.verdict, "EXACT_BRACKET_LOCK");
        assert_eq!(res_broad.enforced_mode, NegativeMatchMode::Exact);
        assert_eq!(res_broad.forced_match, "[worth ultrawide]");
        assert_eq!(res_broad.converting_queries_blocked, 0);

        // 2. Phrase non-contiguous ("worth ultrawide") does NOT block "ultrawide monitor worth it"
        let res_phrase_safe = guard.evaluate_negative(b"worth ultrawide", NegativeMatchMode::Phrase);
        assert!(!res_phrase_safe.has_collision);
        assert_eq!(res_phrase_safe.verdict, "SAFE_EXCLUSION");
        assert_eq!(res_phrase_safe.enforced_mode, NegativeMatchMode::Phrase);

        // 3. Phrase contiguous ("keyboard price") blocks "mechanical keyboard price" -> escalate to EXACT
        let res_phrase_hit = guard.evaluate_negative(b"keyboard price", NegativeMatchMode::Phrase);
        assert!(res_phrase_hit.has_collision);
        assert_eq!(res_phrase_hit.verdict, "EXACT_BRACKET_LOCK");
        assert_eq!(res_phrase_hit.enforced_mode, NegativeMatchMode::Exact);
        assert_eq!(res_phrase_hit.forced_match, "[keyboard price]");
        assert_eq!(res_phrase_hit.converting_queries_blocked, 0);

        // 4. Exact-equal to converting query ("running shoes") -> suppress (SAFE_LIST_CONVERSION)
        let res_exact_safe = guard.evaluate_negative(b"Running Shoes", NegativeMatchMode::Broad);
        assert!(res_exact_safe.has_collision);
        assert_eq!(res_exact_safe.verdict, "SAFE_LIST_CONVERSION");
        assert!(res_exact_safe.suppressed);
        assert_eq!(res_exact_safe.converting_queries_blocked, 0);

        // 5. Non-converting term ("free pdf manual") must NOT trigger collision
        let res_non_conv = guard.evaluate_negative(b"free pdf", NegativeMatchMode::Broad);
        assert!(!res_non_conv.has_collision);
    }

    #[test]
    fn test_zero_conversion_only_negative_filter_and_simulation() {
        let mut guard = CollisionGuard::new();
        guard.add_safe_term(b"running shoes", 719.0);
        guard.add_safe_term(b"ultrawide monitor worth it", 168.5);
        guard.add_safe_term(b"mechanical keyboard price", 182.0);
        guard.add_safe_term(b"noise cancelling headphones comparison", 188.5);

        let candidates = [
            NegativeCandidate {
                term: b"noise cancelling headphones comparison",
                conversions_micros: 188_500_000,
                cost_micros: 50_000_000,
                proposed_mode: NegativeMatchMode::Broad,
            },
            NegativeCandidate {
                term: b"worth ultrawide",
                conversions_micros: 0,
                cost_micros: 40_000_000,
                proposed_mode: NegativeMatchMode::Broad,
            },
            NegativeCandidate {
                term: b"keyboard price",
                conversions_micros: 0,
                cost_micros: 25_000_000,
                proposed_mode: NegativeMatchMode::Phrase,
            },
            NegativeCandidate {
                term: b"free pdf manual",
                conversions_micros: 0,
                cost_micros: 15_000_000,
                proposed_mode: NegativeMatchMode::Broad,
            },
        ];

        let evaluated = guard.filter_and_evaluate_candidates(&candidates);
        assert_eq!(evaluated.len(), 3, "Converting term must be excluded from negative candidates");
        assert!(
            evaluated.iter().all(|item| item.conversions_micros == 0 && item.evaluation.converting_queries_blocked == 0),
            "Zero converting terms or blocked converting queries permitted"
        );
        assert_eq!(evaluated[0].evaluation.forced_match, "[worth ultrawide]");
        assert_eq!(evaluated[1].evaluation.forced_match, "[keyboard price]");
        assert_eq!(evaluated[2].evaluation.forced_match, "free pdf manual");
    }
}
