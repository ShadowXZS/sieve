//! Inverted index safe list for O(1) converting n-gram membership checks.
//!
//! Architectural Guarantees:
//! - Inverted index mapping token -> posting list of safe term IDs.
//! - Sub-microsecond O(1) average lookup per token.
//! - Direct &[u8] tokenization without dynamic intermediate strings.

use hashbrown::HashMap;

pub struct SafeTerm {
    pub raw: Box<[u8]>,
    pub normalized: Box<[u8]>,
    pub tokens: Box<[Box<[u8]>]>,
    pub conversions_micros: i64,
    pub conversions: f64,
    pub token_count: usize,
}

pub struct SafeListIndex {
    pub terms: Vec<SafeTerm>,
    pub inverted_index: HashMap<Box<[u8]>, Vec<u32>>,
    pub exact_lookup: HashMap<Box<[u8]>, u32>,
}

impl Default for SafeListIndex {
    fn default() -> Self {
        Self::new()
    }
}

impl SafeListIndex {
    pub fn new() -> Self {
        Self {
            terms: Vec::with_capacity(1024),
            inverted_index: HashMap::with_capacity(4096),
            exact_lookup: HashMap::with_capacity(1024),
        }
    }

    pub fn reset(&mut self) {
        self.terms.clear();
        self.inverted_index.clear();
        self.exact_lookup.clear();
    }

    /// Adds a converting query/n-gram to the safe list and updates the inverted index.
    pub fn add_safe_term(&mut self, term: &[u8], conversions: f64) {
        if !conversions.is_finite() || conversions <= 0.0 {
            return;
        }
        let conv_micros = (conversions * 1_000_000.0).round() as i64;
        self.add_safe_term_micros(term, conv_micros);
    }

    /// Adds a converting query/n-gram with integer micro-unit conversions (`1_000_000` per conversion).
    pub fn add_safe_term_micros(&mut self, term: &[u8], conversions_micros: i64) {
        if term.is_empty() || conversions_micros <= 0 {
            return;
        }

        let mut ordered_tokens: Vec<Box<[u8]>> = Vec::with_capacity(8);
        let mut unique_tokens: Vec<Box<[u8]>> = Vec::with_capacity(8);
        let mut norm_bytes: Vec<u8> = Vec::with_capacity(term.len());

        split_words(term, |w| {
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

        if ordered_tokens.is_empty() {
            return;
        }

        let normalized: Box<[u8]> = norm_bytes.into_boxed_slice();
        if let Some(&existing_idx) = self.exact_lookup.get(&normalized) {
            if let Some(existing) = self.terms.get_mut(existing_idx as usize) {
                existing.conversions_micros = existing.conversions_micros.saturating_add(conversions_micros);
                existing.conversions = existing.conversions_micros as f64 / 1_000_000.0;
            }
            return;
        }

        let term_idx = self.terms.len() as u32;
        let token_count = unique_tokens.len();

        for w in unique_tokens {
            self.inverted_index.entry(w).or_default().push(term_idx);
        }

        self.exact_lookup.insert(normalized.clone(), term_idx);
        self.terms.push(SafeTerm {
            raw: Box::from(term),
            normalized,
            tokens: ordered_tokens.into_boxed_slice(),
            conversions_micros,
            conversions: conversions_micros as f64 / 1_000_000.0,
            token_count,
        });
    }
}

/// Helper to extract normalized lowercase words from &[u8].
#[inline]
pub fn split_words<F>(input: &[u8], mut callback: F)
where
    F: FnMut(&[u8]),
{
    let mut scratch = [0u8; 128];
    let mut in_word = false;
    let mut word_start = 0;

    for (i, &b) in input.iter().enumerate() {
        let is_word = b.is_ascii_alphanumeric() || b == b'_' || b >= 0x80;
        if is_word {
            if !in_word {
                in_word = true;
                word_start = i;
            }
        } else if in_word {
            in_word = false;
            let slice = &input[word_start..i];
            let len = slice.len().min(scratch.len());
            for j in 0..len {
                scratch[j] = slice[j].to_ascii_lowercase();
            }
            callback(&scratch[..len]);
        }
    }

    if in_word {
        let slice = &input[word_start..input.len()];
        let len = slice.len().min(scratch.len());
        for j in 0..len {
            scratch[j] = slice[j].to_ascii_lowercase();
        }
        callback(&scratch[..len]);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_inverted_index() {
        let mut index = SafeListIndex::new();
        index.add_safe_term(b"buy cheap shoes online", 12.0);

        assert_eq!(index.terms.len(), 1);
        assert!(index.inverted_index.contains_key(&b"cheap"[..]));
        assert!(index.inverted_index.contains_key(&b"shoes"[..]));
    }
}

