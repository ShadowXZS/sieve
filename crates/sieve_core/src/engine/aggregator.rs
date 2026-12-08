//! High-density N-Gram metric aggregator and high-throughput streaming CSV engine.
//!
//! Architectural Guarantees:
//! - hashbrown::HashMap for high-density metric accumulation.
//! - Direct &[u8] lookup with zero dynamic string allocations in hot paths.
//! - Exact integer micro-unit (`1_000_000` per unit) storage and arithmetic for currency/spend/CPC.
//! - Lossless header/preamble retention and partial-line remainder buffering across chunks.

use core::fmt::Write;
use hashbrown::HashMap;

use crate::engine::long_tail::FragmentedLongTailAggregator;
use crate::guard::collision::{CollisionGuard, NegativeMatchMode};
use crate::schema::detector::{
    contains_ignore_case, detect_platform_schema, parse_clicks_u64, parse_localized_micros,
    resolve_schema_mapping, starts_with_ignore_case, PlatformSchema, SchemaMapping,
    MICROS_PER_UNIT,
};
use crate::stats::bayesian::calculate_wilson_score;
use crate::stats::cpa_drag::{
    calculate_cpa_drag_micros, calculate_projected_cpa_micros, calculate_reallocation_yield,
};
use crate::tokenizer::ngram::tokenize_ngrams;

pub use crate::engine::radix_trie::MetricAggregate;

struct BufCursor<'a> {
    buf: &'a mut [u8],
    pos: usize,
}

impl<'a> Write for BufCursor<'a> {
    fn write_str(&mut self, s: &str) -> core::fmt::Result {
        let bytes = s.as_bytes();
        let remaining = self.buf.len().saturating_sub(self.pos);
        let to_copy = bytes.len().min(remaining);
        self.buf[self.pos..self.pos + to_copy].copy_from_slice(&bytes[..to_copy]);
        self.pos += to_copy;
        Ok(())
    }
}

pub struct NGramAggregator {
    pub unigrams: HashMap<Box<[u8]>, MetricAggregate>,
    pub bigrams: HashMap<Box<[u8]>, MetricAggregate>,
    pub trigrams: HashMap<Box<[u8]>, MetricAggregate>,
    pub summary_clicks: u64,
    pub summary_cost_micros: i64,
    pub summary_conversions_micros: i64,
    pub summary_revenue_micros: i64,
    pub aggregated_clicks: u64,
    pub aggregated_cost_micros: i64,
    pub aggregated_conversions_micros: i64,
    pub aggregated_revenue_micros: i64,
}

impl Default for NGramAggregator {
    fn default() -> Self {
        Self::new()
    }
}

impl NGramAggregator {
    pub fn new() -> Self {
        Self {
            unigrams: HashMap::with_capacity(4096),
            bigrams: HashMap::with_capacity(4096),
            trigrams: HashMap::with_capacity(4096),
            summary_clicks: 0,
            summary_cost_micros: 0,
            summary_conversions_micros: 0,
            summary_revenue_micros: 0,
            aggregated_clicks: 0,
            aggregated_cost_micros: 0,
            aggregated_conversions_micros: 0,
            aggregated_revenue_micros: 0,
        }
    }

    pub fn reset(&mut self) {
        self.unigrams.clear();
        self.bigrams.clear();
        self.trigrams.clear();
        self.summary_clicks = 0;
        self.summary_cost_micros = 0;
        self.summary_conversions_micros = 0;
        self.summary_revenue_micros = 0;
        self.aggregated_clicks = 0;
        self.aggregated_cost_micros = 0;
        self.aggregated_conversions_micros = 0;
        self.aggregated_revenue_micros = 0;
    }

    #[inline(always)]
    pub fn accumulate_ngram(
        &mut self,
        n: usize,
        token: &[u8],
        clicks: u64,
        cost_micros: i64,
        conversions_micros: i64,
    ) -> *mut MetricAggregate {
        let map = match n {
            1 => &mut self.unigrams,
            2 => &mut self.bigrams,
            3 => &mut self.trigrams,
            _ => return core::ptr::null_mut(),
        };

        if let Some(agg) = map.get_mut(token) {
            agg.accumulate(clicks, cost_micros, conversions_micros);
            agg as *mut MetricAggregate
        } else {
            let entry = map.entry(Box::from(token)).or_insert(MetricAggregate {
                clicks,
                cost_micros,
                conversions_micros,
            });
            entry as *mut MetricAggregate
        }
    }

    #[inline(always)]
    pub fn record_summary(&mut self, clicks: u64, cost_micros: i64, conversions_micros: i64) {
        self.record_summary_with_revenue(clicks, cost_micros, conversions_micros, 0);
    }

    #[inline(always)]
    pub fn record_summary_with_revenue(
        &mut self,
        clicks: u64,
        cost_micros: i64,
        conversions_micros: i64,
        revenue_micros: i64,
    ) {
        self.summary_clicks = self.summary_clicks.saturating_add(clicks);
        self.summary_cost_micros = self.summary_cost_micros.saturating_add(cost_micros);
        self.summary_conversions_micros = self
            .summary_conversions_micros
            .saturating_add(conversions_micros);
        self.summary_revenue_micros = self.summary_revenue_micros.saturating_add(revenue_micros);
    }

    #[inline(always)]
    pub fn record_query_row(&mut self, clicks: u64, cost_micros: i64, conversions_micros: i64) {
        self.record_query_row_with_revenue(clicks, cost_micros, conversions_micros, 0);
    }

    #[inline(always)]
    pub fn record_query_row_with_revenue(
        &mut self,
        clicks: u64,
        cost_micros: i64,
        conversions_micros: i64,
        revenue_micros: i64,
    ) {
        self.aggregated_clicks = self.aggregated_clicks.saturating_add(clicks);
        self.aggregated_cost_micros = self.aggregated_cost_micros.saturating_add(cost_micros);
        self.aggregated_conversions_micros = self
            .aggregated_conversions_micros
            .saturating_add(conversions_micros);
        self.aggregated_revenue_micros = self
            .aggregated_revenue_micros
            .saturating_add(revenue_micros);
    }
}

#[repr(u8)]
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum QueryMatchType {
    Broad = 0,
    Phrase = 1,
    Exact = 2,
}

#[derive(Clone, Debug)]
pub struct ExactBenchmark {
    pub query: Box<[u8]>,
    pub clicks: u64,
    pub cost_micros: i64,
    pub conversions_micros: i64,
}

#[derive(Clone, Debug)]
pub struct QueryAuctionRecord {
    pub campaign: Box<[u8]>,
    pub adgroup: Box<[u8]>,
    pub row_count: u64,
    pub clicks: u64,
    pub cost_micros: i64,
    pub conversions_micros: i64,
    pub revenue_micros: i64,
    pub is_pmax: bool,
    pub match_type: QueryMatchType,
}

pub struct SieveEngine {
    pub schema_mapping: SchemaMapping,
    pub delimiter: u8,
    pub aggregator: NGramAggregator,
    pub long_tail: FragmentedLongTailAggregator,
    pub header_parsed: bool,
    pub raw_rows_evaluated: u64,
    pub query_auction_map: HashMap<Box<[u8]>, Vec<QueryAuctionRecord>>,
    pub exact_benchmarks: HashMap<u64, ExactBenchmark>,
    pub remainder_buf: Vec<u8>,
    preamble_buf: Vec<u8>,
    bom_resolved: bool,
    is_utf16le: bool,
    utf16_pending: Option<u8>,
    last_query_buf: [u8; 128],
    last_query_len: usize,
    cached_entry_ptrs: [*mut MetricAggregate; 32],
    cached_entries_count: usize,
}

impl Default for SieveEngine {
    fn default() -> Self {
        Self::new()
    }
}

impl SieveEngine {
    pub fn new() -> Self {
        Self {
            schema_mapping: SchemaMapping::default(),
            delimiter: b',',
            aggregator: NGramAggregator::new(),
            long_tail: FragmentedLongTailAggregator::default(),
            header_parsed: false,
            raw_rows_evaluated: 0,
            query_auction_map: HashMap::new(),
            exact_benchmarks: HashMap::new(),
            remainder_buf: Vec::with_capacity(1024),
            preamble_buf: Vec::with_capacity(512),
            bom_resolved: false,
            is_utf16le: false,
            utf16_pending: None,
            last_query_buf: [0u8; 128],
            last_query_len: 0,
            cached_entry_ptrs: [core::ptr::null_mut(); 32],
            cached_entries_count: 0,
        }
    }

    pub fn reset(&mut self) {
        self.schema_mapping = SchemaMapping::default();
        self.delimiter = b',';
        self.aggregator.reset();
        self.long_tail.reset();
        self.header_parsed = false;
        self.raw_rows_evaluated = 0;
        self.query_auction_map.clear();
        self.exact_benchmarks.clear();
        self.remainder_buf.clear();
        self.preamble_buf.clear();
        self.bom_resolved = false;
        self.is_utf16le = false;
        self.utf16_pending = None;
        self.last_query_len = 0;
        self.cached_entries_count = 0;
    }

    pub fn raw_rows_evaluated(&self) -> u64 {
        self.raw_rows_evaluated
    }

    pub fn unique_query_count(&self) -> usize {
        self.query_auction_map.len()
    }

    /// Fast streaming chunk ingestion with BOM detection, header retention, and line reconstruction.
    pub fn ingest_chunk(&mut self, chunk: &[u8], is_final: bool) -> i32 {
        if !self.bom_resolved {
            if chunk.is_empty() {
                if is_final && !self.remainder_buf.is_empty() {
                    let rem = core::mem::take(&mut self.remainder_buf);
                    return self.ingest_chunk(&rem, true);
                }
                return 0;
            }

            if !self.remainder_buf.is_empty() || (chunk.len() < 3 && !is_final) {
                self.remainder_buf.extend_from_slice(chunk);
                if self.remainder_buf.len() < 3 && !is_final {
                    return 0;
                }
                let buffered = core::mem::take(&mut self.remainder_buf);
                return self.resolve_bom_and_process(&buffered, is_final);
            }

            return self.resolve_bom_and_process(chunk, is_final);
        }

        if self.is_utf16le {
            let decoded = self.decode_utf16le_chunk(chunk);
            return self.process_streaming_bytes(&decoded, is_final);
        }

        if chunk.is_empty() {
            if is_final && !self.remainder_buf.is_empty() {
                let remainder = core::mem::take(&mut self.remainder_buf);
                return self.ingest_slice(&remainder, true);
            }
            if is_final && !self.header_parsed && !self.preamble_buf.is_empty() {
                let pre = core::mem::take(&mut self.preamble_buf);
                return self.ingest_slice(&pre, true);
            }
            return 0;
        }

        self.process_streaming_bytes(chunk, is_final)
    }

    fn resolve_bom_and_process(&mut self, bytes: &[u8], is_final: bool) -> i32 {
        self.bom_resolved = true;
        if bytes.len() >= 2 && bytes[0] == 0xFF && bytes[1] == 0xFE {
            self.is_utf16le = true;
            let decoded = self.decode_utf16le_chunk(&bytes[2..]);
            return self.process_streaming_bytes(&decoded, is_final);
        }
        let slice = if bytes.len() >= 3 && bytes[0] == 0xEF && bytes[1] == 0xBB && bytes[2] == 0xBF {
            &bytes[3..]
        } else {
            bytes
        };
        self.process_streaming_bytes(slice, is_final)
    }

    fn decode_utf16le_chunk(&mut self, chunk: &[u8]) -> Vec<u8> {
        let mut out = Vec::with_capacity(chunk.len() / 2 + 1);
        let mut idx = 0;
        if let Some(low) = self.utf16_pending.take() {
            if let Some(&high) = chunk.first() {
                out.push(if high == 0 { low } else { b'?' });
                idx = 1;
            } else {
                self.utf16_pending = Some(low);
                return out;
            }
        }
        while idx + 1 < chunk.len() {
            let low = chunk[idx];
            let high = chunk[idx + 1];
            out.push(if high == 0 { low } else { b'?' });
            idx += 2;
        }
        if idx < chunk.len() {
            self.utf16_pending = Some(chunk[idx]);
        }
        out
    }

    fn process_streaming_bytes(&mut self, chunk: &[u8], is_final: bool) -> i32 {
        if chunk.is_empty() {
            if is_final {
                if !self.remainder_buf.is_empty() {
                    let rem = core::mem::take(&mut self.remainder_buf);
                    return self.ingest_slice(&rem, true);
                }
                if !self.header_parsed && !self.preamble_buf.is_empty() {
                    let pre = core::mem::take(&mut self.preamble_buf);
                    return self.ingest_slice(&pre, true);
                }
            }
            return 0;
        }

        let mut rest_of_chunk = chunk;
        if !self.remainder_buf.is_empty() {
            if let Some(pos) = memchr::memchr(b'\n', chunk) {
                self.remainder_buf.extend_from_slice(&chunk[..=pos]);
                let complete_line = core::mem::take(&mut self.remainder_buf);
                rest_of_chunk = &chunk[pos + 1..];
                self.ingest_slice(&complete_line, is_final && rest_of_chunk.is_empty());
            } else {
                self.remainder_buf.extend_from_slice(chunk);
                if is_final {
                    let complete_line = core::mem::take(&mut self.remainder_buf);
                    return self.ingest_slice(&complete_line, true);
                }
                return 0;
            }
        }

        if rest_of_chunk.is_empty() {
            if is_final && !self.header_parsed && !self.preamble_buf.is_empty() {
                let pre = core::mem::take(&mut self.preamble_buf);
                return self.ingest_slice(&pre, true);
            }
            return 0;
        }

        if !is_final {
            if let Some(last_nl) = memchr::memrchr(b'\n', rest_of_chunk) {
                let complete_part = &rest_of_chunk[..=last_nl];
                let trailing_incomplete = &rest_of_chunk[last_nl + 1..];
                self.remainder_buf.extend_from_slice(trailing_incomplete);
                self.ingest_slice(complete_part, false)
            } else {
                self.remainder_buf.extend_from_slice(rest_of_chunk);
                0
            }
        } else {
            self.ingest_slice(rest_of_chunk, true)
        }
    }

    fn ingest_slice(&mut self, mut chunk: &[u8], is_final: bool) -> i32 {
        if chunk.len() >= 3 && chunk[0] == 0xEF && chunk[1] == 0xBB && chunk[2] == 0xBF {
            chunk = &chunk[3..];
        }

        // Wait for explicit column header across preamble lines/chunks before parsing data rows.
        if !self.header_parsed {
            let mut remaining = chunk;
            while !self.header_parsed && !remaining.is_empty() {
                let line_end = memchr::memchr(b'\n', remaining).unwrap_or(remaining.len());
                let mut line = &remaining[..line_end];
                if line.ends_with(b"\r") {
                    line = &line[..line.len() - 1];
                }
                let next_chunk = if line_end < remaining.len() {
                    &remaining[line_end + 1..]
                } else {
                    &[]
                };

                let delim = if line.contains(&b'\t') { b'\t' } else { b',' };
                if is_column_header_line(line, delim) {
                    let schema = if !self.preamble_buf.is_empty() {
                        let s = detect_platform_schema(&self.preamble_buf);
                        if s != PlatformSchema::Unknown {
                            s
                        } else {
                            detect_platform_schema(line)
                        }
                    } else {
                        detect_platform_schema(remaining)
                    };
                    self.delimiter = delim;
                    let mut header_fields: [&[u8]; 32] = [&[]; 32];
                    let field_count = split_fields(line, delim, &mut header_fields);
                    self.schema_mapping = resolve_schema_mapping(&header_fields[..field_count]);
                    self.schema_mapping.schema = if schema != PlatformSchema::Unknown {
                        schema
                    } else {
                        PlatformSchema::GoogleAds
                    };
                    self.header_parsed = true;
                    self.preamble_buf.clear();
                    chunk = next_chunk;
                    break;
                }

                if self.preamble_buf.len() + line.len() < 65_536 {
                    self.preamble_buf.extend_from_slice(line);
                    self.preamble_buf.push(b'\n');
                }
                remaining = next_chunk;
            }

            if !self.header_parsed {
                if !is_final {
                    return 0;
                }
                // Final fallback when no recognized header matched
                let buffered = core::mem::take(&mut self.preamble_buf);
                let src = if !buffered.is_empty() {
                    buffered.as_slice()
                } else {
                    chunk
                };
                if src.is_empty() {
                    return 0;
                }
                let line_end = memchr::memchr(b'\n', src).unwrap_or(src.len());
                let header_line = &src[..line_end];
                let schema = detect_platform_schema(src);
                self.delimiter = if header_line.contains(&b'\t') { b'\t' } else { b',' };
                let mut header_fields: [&[u8]; 32] = [&[]; 32];
                let field_count = split_fields(header_line, self.delimiter, &mut header_fields);
                self.schema_mapping = resolve_schema_mapping(&header_fields[..field_count]);
                self.schema_mapping.schema = if schema != PlatformSchema::Unknown {
                    schema
                } else {
                    PlatformSchema::GoogleAds
                };
                self.header_parsed = true;
                let rest = if line_end < src.len() { &src[line_end + 1..] } else { &[] };
                if !rest.is_empty() {
                    return self.ingest_data_lines(rest);
                }
                return 0;
            }
        }

        self.ingest_data_lines(chunk)
    }

    fn ingest_data_lines(&mut self, mut chunk: &[u8]) -> i32 {
        let mapping = self.schema_mapping;
        let delim = self.delimiter;
        let mut fields: [&[u8]; 32] = [&[]; 32];
        let mut norm_buf = [0u8; 512];

        while !chunk.is_empty() {
            let line_end = memchr::memchr(b'\n', chunk).unwrap_or(chunk.len());
            let mut line = &chunk[..line_end];
            if line.ends_with(b"\r") {
                line = &line[..line.len() - 1];
            }

            if !line.is_empty() && !line.iter().all(|&b| b == 0 || b == b' ' || b == b'\t') {
                let count = split_fields(line, delim, &mut fields);
                if count > 0 {
                    let query_field = if mapping.query_col < count {
                        trim_quotes(fields[mapping.query_col])
                    } else {
                        &[]
                    };

                    if !query_field.is_empty() {
                        let clicks = if mapping.clicks_col < count {
                            parse_clicks_u64(fields[mapping.clicks_col])
                        } else {
                            0
                        };

                        let cost_micros = if mapping.cost_col < count {
                            parse_localized_micros(fields[mapping.cost_col])
                        } else {
                            0
                        };

                        let conversions_micros = if mapping.conversions_col < count {
                            parse_localized_micros(fields[mapping.conversions_col])
                        } else {
                            0
                        };

                        let revenue_micros = if mapping.has_revenue && mapping.revenue_col < count {
                            parse_localized_micros(fields[mapping.revenue_col])
                        } else {
                            0
                        };

                        let is_summary = starts_with_ignore_case(query_field, b"total")
                            || starts_with_ignore_case(query_field, b"summary");

                        if is_summary {
                            self.aggregator.record_summary_with_revenue(
                                clicks,
                                cost_micros,
                                conversions_micros,
                                revenue_micros,
                            );
                        } else {
                            self.raw_rows_evaluated += 1;
                            self.aggregator.record_query_row_with_revenue(
                                clicks,
                                cost_micros,
                                conversions_micros,
                                revenue_micros,
                            );

                            let match_type = resolve_match_type(query_field, &fields[..count], &mapping);
                            let clean_raw = strip_match_syntax(query_field);
                            let norm_len = normalize_query_bytes(clean_raw, &mut norm_buf);
                            let norm_query = if norm_len > 0 {
                                &norm_buf[..norm_len]
                            } else {
                                clean_raw
                            };

                            self.long_tail.ingest_query_exact(
                                norm_query,
                                clicks,
                                cost_micros,
                                conversions_micros,
                            );

                            if match_type == QueryMatchType::Exact {
                                let hash = compute_normalized_token_hash(norm_query);
                                let benchmark = self.exact_benchmarks.entry(hash).or_insert_with(|| {
                                    ExactBenchmark {
                                        query: Box::from(norm_query),
                                        clicks: 0,
                                        cost_micros: 0,
                                        conversions_micros: 0,
                                    }
                                });
                                benchmark.clicks = benchmark.clicks.saturating_add(clicks);
                                benchmark.cost_micros = benchmark.cost_micros.saturating_add(cost_micros);
                                benchmark.conversions_micros =
                                    benchmark.conversions_micros.saturating_add(conversions_micros);
                            }

                            let campaign_field = if mapping.has_campaign && mapping.campaign_col < count {
                                trim_quotes(fields[mapping.campaign_col])
                            } else {
                                &[]
                            };

                            let adgroup_field = if mapping.has_adgroup && mapping.adgroup_col < count {
                                trim_quotes(fields[mapping.adgroup_col])
                            } else {
                                &[]
                            };

                            let is_pmax = contains_ignore_case(campaign_field, b"pmax")
                                || contains_ignore_case(campaign_field, b"performance max");

                            let records = self
                                .query_auction_map
                                .entry(Box::from(norm_query))
                                .or_default();

                            if let Some(existing) = records.iter_mut().find(|r| {
                                r.campaign.as_ref() == campaign_field
                                    && r.adgroup.as_ref() == adgroup_field
                                    && r.match_type == match_type
                            }) {
                                existing.row_count += 1;
                                existing.clicks = existing.clicks.saturating_add(clicks);
                                existing.cost_micros = existing.cost_micros.saturating_add(cost_micros);
                                existing.conversions_micros =
                                    existing.conversions_micros.saturating_add(conversions_micros);
                                existing.revenue_micros =
                                    existing.revenue_micros.saturating_add(revenue_micros);
                            } else {
                                records.push(QueryAuctionRecord {
                                    campaign: Box::from(campaign_field),
                                    adgroup: Box::from(adgroup_field),
                                    row_count: 1,
                                    clicks,
                                    cost_micros,
                                    conversions_micros,
                                    revenue_micros,
                                    is_pmax,
                                    match_type,
                                });
                            }

                            let is_same_query = self.last_query_len > 0
                                && self.last_query_len == norm_query.len()
                                && &self.last_query_buf[..self.last_query_len] == norm_query
                                && self.cached_entries_count > 0;

                            if is_same_query {
                                for &ptr in &self.cached_entry_ptrs[..self.cached_entries_count] {
                                    unsafe {
                                        (*ptr).accumulate(clicks, cost_micros, conversions_micros);
                                    }
                                }
                            } else {
                                let copy_len = norm_query.len().min(self.last_query_buf.len());
                                self.last_query_buf[..copy_len].copy_from_slice(&norm_query[..copy_len]);
                                self.last_query_len = copy_len;
                                self.cached_entries_count = 0;

                                let agg = &mut self.aggregator;
                                let entry_ptrs = &mut self.cached_entry_ptrs;
                                let count_ref = &mut self.cached_entries_count;

                                tokenize_ngrams(norm_query, |n, token| {
                                    let ptr = agg.accumulate_ngram(
                                        n,
                                        token,
                                        clicks,
                                        cost_micros,
                                        conversions_micros,
                                    );
                                    if !ptr.is_null() && *count_ref < entry_ptrs.len() {
                                        entry_ptrs[*count_ref] = ptr;
                                        *count_ref += 1;
                                    }
                                });
                            }
                        }
                    }
                }
            }

            chunk = if line_end < chunk.len() {
                &chunk[line_end + 1..]
            } else {
                &[]
            };
        }

        0
    }

    /// Exports n-gram metrics formatted as a deterministic JSON array sorted by cost descending.
    pub fn export_ngram_metrics(&self, n: usize, output: &mut [u8]) -> usize {
        let map = match n {
            1 => &self.aggregator.unigrams,
            2 => &self.aggregator.bigrams,
            3 => &self.aggregator.trigrams,
            _ => return 0,
        };

        let mut items: Vec<(&[u8], &MetricAggregate)> =
            map.iter().map(|(k, v)| (k.as_ref(), v)).collect();
        items.sort_by(|a, b| b.1.cost_micros.cmp(&a.1.cost_micros).then_with(|| a.0.cmp(b.0)));

        let mut cursor = BufCursor { buf: output, pos: 0 };
        let _ = cursor.write_str("[");

        for (i, (token, metrics)) in items.iter().enumerate() {
            if i > 0 {
                let _ = cursor.write_str(",");
            }
            let token_str = core::str::from_utf8(token).unwrap_or("");
            let _ = write!(
                cursor,
                r#"{{"token":"{}","clicks":{},"cost":{:.2},"cost_micros":{},"conversions":{:.0}}}"#,
                token_str,
                metrics.clicks,
                metrics.cost_micros as f64 / MICROS_PER_UNIT as f64,
                metrics.cost_micros,
                metrics.conversions_micros as f64 / MICROS_PER_UNIT as f64
            );
        }

        let _ = cursor.write_str("]");
        cursor.pos
    }

    /// Writes reporting gap metrics into a 6-element `f64` buffer.
    pub fn write_reporting_gap(&self, out: &mut [f64; 6]) {
        let mut micros = [0i64; 6];
        self.write_reporting_gap_micros(&mut micros);
        out[0] = micros[0] as f64;
        out[1] = micros[1] as f64;
        out[2] = micros[2] as f64;
        out[3] = micros[3] as f64 / MICROS_PER_UNIT as f64;
        out[4] = micros[4] as f64 / MICROS_PER_UNIT as f64;
        out[5] = micros[5] as f64 / MICROS_PER_UNIT as f64;
    }

    /// Writes exact integer reporting gap metrics (`clicks` and `cost_micros`).
    pub fn write_reporting_gap_micros(&self, out: &mut [i64; 6]) {
        let summary_clicks = self.aggregator.summary_clicks as i64;
        let aggregated_clicks = self.aggregator.aggregated_clicks as i64;
        out[0] = summary_clicks;
        out[1] = aggregated_clicks;
        out[2] = summary_clicks - aggregated_clicks;
        out[3] = self.aggregator.summary_cost_micros;
        out[4] = self.aggregator.aggregated_cost_micros;
        out[5] = self.aggregator.summary_cost_micros - self.aggregator.aggregated_cost_micros;
    }

    /// Isolates identical queries mapped across competing AdGroup and Campaign IDs.
    pub fn detect_auction_collisions(&self, output: &mut [u8]) -> usize {
        struct CollisionEntry<'a> {
            query: &'a [u8],
            campaigns: Vec<&'a [u8]>,
            total_clicks: u64,
            total_cost_micros: i64,
        }

        let mut entries: Vec<CollisionEntry<'_>> = Vec::new();
        for (query, records) in &self.query_auction_map {
            let mut unique_campaigns: Vec<&[u8]> = Vec::with_capacity(records.len());
            let mut total_clicks = 0u64;
            let mut total_cost_micros = 0i64;

            for r in records {
                total_clicks = total_clicks.saturating_add(r.clicks);
                total_cost_micros = total_cost_micros.saturating_add(r.cost_micros);
                if !unique_campaigns.contains(&r.campaign.as_ref()) {
                    unique_campaigns.push(&r.campaign);
                }
            }

            if unique_campaigns.len() > 1 {
                entries.push(CollisionEntry {
                    query: query.as_ref(),
                    campaigns: unique_campaigns,
                    total_clicks,
                    total_cost_micros,
                });
            }
        }

        entries.sort_by(|a, b| {
            b.total_cost_micros
                .cmp(&a.total_cost_micros)
                .then_with(|| a.query.cmp(b.query))
        });

        let mut cursor = BufCursor { buf: output, pos: 0 };
        let _ = cursor.write_str("[");

        for (i, entry) in entries.iter().enumerate() {
            if i > 0 {
                let _ = cursor.write_str(",");
            }
            let query_str = core::str::from_utf8(entry.query).unwrap_or("");
            let _ = write!(
                cursor,
                r#"{{"query":"{}","competing_campaigns_count":{},"campaigns":["#,
                query_str,
                entry.campaigns.len()
            );

            for (idx, &c) in entry.campaigns.iter().enumerate() {
                if idx > 0 {
                    let _ = cursor.write_str(",");
                }
                let c_str = core::str::from_utf8(c).unwrap_or("");
                let _ = write!(cursor, r#""{}""#, c_str);
            }

            let _ = write!(
                cursor,
                r#"],"total_clicks":{},"total_cost":{:.2},"total_cost_micros":{}}}"#,
                entry.total_clicks,
                entry.total_cost_micros as f64 / MICROS_PER_UNIT as f64,
                entry.total_cost_micros
            );
        }

        let _ = cursor.write_str("]");
        cursor.pos
    }

    /// Isolates queries with higher CPC and lower conversions under PMax compared to Search.
    pub fn detect_pmax_cannibalization(&self, output: &mut [u8]) -> usize {
        struct PmaxEntry<'a> {
            query: &'a [u8],
            search_cpc_micros: i64,
            pmax_cpc_micros: i64,
            search_conv_micros: i64,
            pmax_conv_micros: i64,
            cpc_inflation: f64,
        }

        let mut entries: Vec<PmaxEntry<'_>> = Vec::new();
        for (query, records) in &self.query_auction_map {
            let mut search_clicks = 0u64;
            let mut search_cost_micros = 0i64;
            let mut search_conv_micros = 0i64;
            let mut pmax_clicks = 0u64;
            let mut pmax_cost_micros = 0i64;
            let mut pmax_conv_micros = 0i64;

            for r in records {
                if r.is_pmax {
                    pmax_clicks += r.clicks;
                    pmax_cost_micros += r.cost_micros;
                    pmax_conv_micros += r.conversions_micros;
                } else {
                    search_clicks += r.clicks;
                    search_cost_micros += r.cost_micros;
                    search_conv_micros += r.conversions_micros;
                }
            }

            if search_clicks > 0 && pmax_clicks > 0 {
                let search_cpc_micros = search_cost_micros / search_clicks as i64;
                let pmax_cpc_micros = pmax_cost_micros / pmax_clicks as i64;

                if pmax_cpc_micros > search_cpc_micros && pmax_conv_micros < search_conv_micros {
                    let cpc_inflation = if search_cpc_micros > 0 {
                        pmax_cpc_micros as f64 / search_cpc_micros as f64
                    } else {
                        0.0
                    };
                    entries.push(PmaxEntry {
                        query: query.as_ref(),
                        search_cpc_micros,
                        pmax_cpc_micros,
                        search_conv_micros,
                        pmax_conv_micros,
                        cpc_inflation,
                    });
                }
            }
        }

        entries.sort_by(|a, b| {
            b.pmax_cpc_micros
                .cmp(&a.pmax_cpc_micros)
                .then_with(|| a.query.cmp(b.query))
        });

        let mut cursor = BufCursor { buf: output, pos: 0 };
        let _ = cursor.write_str("[");

        for (i, e) in entries.iter().enumerate() {
            if i > 0 {
                let _ = cursor.write_str(",");
            }
            let query_str = core::str::from_utf8(e.query).unwrap_or("");
            let _ = write!(
                cursor,
                r#"{{"query":"{}","search_cpc":{:.2},"search_cpc_micros":{},"pmax_cpc":{:.2},"pmax_cpc_micros":{},"search_conversions":{:.0},"pmax_conversions":{:.0},"cpc_inflation_ratio":{:.2}}}"#,
                query_str,
                e.search_cpc_micros as f64 / MICROS_PER_UNIT as f64,
                e.search_cpc_micros,
                e.pmax_cpc_micros as f64 / MICROS_PER_UNIT as f64,
                e.pmax_cpc_micros,
                e.search_conv_micros as f64 / MICROS_PER_UNIT as f64,
                e.pmax_conv_micros as f64 / MICROS_PER_UNIT as f64,
                e.cpc_inflation
            );
        }

        let _ = cursor.write_str("]");
        cursor.pos
    }

    fn sorted_query_aggregates(&self) -> Vec<AggregatedQueryView<'_>> {
        let mut out: Vec<AggregatedQueryView<'_>> =
            Vec::with_capacity(self.query_auction_map.len());
        for (query, records) in &self.query_auction_map {
            let mut occurrence_count = 0u64;
            let mut total_clicks = 0u64;
            let mut total_cost_micros = 0i64;
            let mut total_conversions_micros = 0i64;
            let mut total_revenue_micros = 0i64;
            let mut first_campaign: &[u8] = &[];
            let mut first_adgroup: &[u8] = &[];
            let mut unique_campaigns: Vec<&[u8]> = Vec::new();

            for r in records {
                occurrence_count += r.row_count;
                total_clicks = total_clicks.saturating_add(r.clicks);
                total_cost_micros = total_cost_micros.saturating_add(r.cost_micros);
                total_conversions_micros =
                    total_conversions_micros.saturating_add(r.conversions_micros);
                total_revenue_micros = total_revenue_micros.saturating_add(r.revenue_micros);
                if first_campaign.is_empty() && !r.campaign.is_empty() {
                    first_campaign = &r.campaign;
                }
                if first_adgroup.is_empty() && !r.adgroup.is_empty() {
                    first_adgroup = &r.adgroup;
                }
                if !unique_campaigns.contains(&r.campaign.as_ref()) {
                    unique_campaigns.push(&r.campaign);
                }
            }

            out.push(AggregatedQueryView {
                query: query.as_ref(),
                first_campaign,
                first_adgroup,
                occurrence_count,
                total_clicks,
                total_cost_micros,
                total_conversions_micros,
                total_revenue_micros,
                has_collision: unique_campaigns.len() > 1,
            });
        }

        out.sort_by(|a, b| {
            b.total_cost_micros
                .cmp(&a.total_cost_micros)
                .then_with(|| a.query.cmp(b.query))
        });
        out
    }

    /// Exports all unique normalized queries sorted deterministically by aggregated spend descending.
    pub fn export_query_records(&self, output: &mut [u8]) -> usize {
        let sorted = self.sorted_query_aggregates();
        let mut cursor = BufCursor { buf: output, pos: 0 };
        let _ = cursor.write_str("[");

        for (i, item) in sorted.iter().enumerate() {
            if i > 0 {
                let _ = cursor.write_str(",");
            }
            let _ = cursor.write_str(r#"{"query":""#);
            write_escaped_json_str(&mut cursor, item.query);
            let _ = cursor.write_str(r#"","campaign":""#);
            write_escaped_json_str(&mut cursor, item.first_campaign);
            let _ = cursor.write_str(r#"","adgroup":""#);
            write_escaped_json_str(&mut cursor, item.first_adgroup);
            let _ = write!(
                cursor,
                r#"","occurrence_count":{},"clicks":{},"cost":{:.2},"cost_micros":{},"conversions":{:.2},"revenue_micros":{},"has_collision":{}}}"#,
                item.occurrence_count,
                item.total_clicks,
                item.total_cost_micros as f64 / MICROS_PER_UNIT as f64,
                item.total_cost_micros,
                item.total_conversions_micros as f64 / MICROS_PER_UNIT as f64,
                item.total_revenue_micros,
                item.has_collision
            );
        }

        let _ = cursor.write_str("]");
        cursor.pos
    }

    /// Exports search term records in `0x53494556` binary columnar layout with integer `u64` clicks
    /// and integer `i64` micro-unit `cost_micros` (`$1.00 = 1_000_000`).
    pub fn export_columnar_records(&self, output: &mut [u8]) -> usize {
        let sorted = self.sorted_query_aggregates();
        let n = sorted.len();
        if n == 0 {
            return 0;
        }

        let mut query_bytes_len = 0usize;
        let mut campaign_bytes_len = 0usize;
        let mut adgroup_bytes_len = 0usize;
        for item in &sorted {
            query_bytes_len += item.query.len();
            campaign_bytes_len += item.first_campaign.len();
            adgroup_bytes_len += item.first_adgroup.len();
        }

        #[inline(always)]
        fn align8(pos: usize) -> usize {
            (pos + 7) & !7
        }

        let header_len = 80usize;
        let query_offsets_pos = align8(header_len);
        let query_offsets_len = (n + 1) * 4;
        let query_data_pos = align8(query_offsets_pos + query_offsets_len);
        let query_data_len = query_bytes_len;

        let campaign_offsets_pos = align8(query_data_pos + query_data_len);
        let campaign_offsets_len = (n + 1) * 4;
        let campaign_data_pos = align8(campaign_offsets_pos + campaign_offsets_len);
        let campaign_data_len = campaign_bytes_len;

        let adgroup_offsets_pos = align8(campaign_data_pos + campaign_data_len);
        let adgroup_offsets_len = (n + 1) * 4;
        let adgroup_data_pos = align8(adgroup_offsets_pos + adgroup_offsets_len);
        let adgroup_data_len = adgroup_bytes_len;

        let clicks_pos = align8(adgroup_data_pos + adgroup_data_len);
        let cost_pos = align8(clicks_pos + n * 8);
        let conversions_pos = align8(cost_pos + n * 8);
        let has_collision_pos = align8(conversions_pos + n * 8);
        let total_size = align8(has_collision_pos + n);

        if output.len() < total_size {
            return 0;
        }

        let header_u32 = [
            0x53494556u32,
            1u32,
            n as u32,
            query_offsets_pos as u32,
            query_offsets_len as u32,
            query_data_pos as u32,
            query_data_len as u32,
            campaign_offsets_pos as u32,
            campaign_offsets_len as u32,
            campaign_data_pos as u32,
            campaign_data_len as u32,
            adgroup_offsets_pos as u32,
            adgroup_offsets_len as u32,
            adgroup_data_pos as u32,
            adgroup_data_len as u32,
            clicks_pos as u32,
            cost_pos as u32,
            conversions_pos as u32,
            has_collision_pos as u32,
            total_size as u32,
        ];

        for (i, &val) in header_u32.iter().enumerate() {
            output[i * 4..(i + 1) * 4].copy_from_slice(&val.to_le_bytes());
        }

        let mut cur_query_offset = 0i32;
        let mut cur_campaign_offset = 0i32;
        let mut cur_adgroup_offset = 0i32;
        let mut q_data_cursor = query_data_pos;
        let mut c_data_cursor = campaign_data_pos;
        let mut a_data_cursor = adgroup_data_pos;

        for (row_idx, item) in sorted.iter().enumerate() {
            output[query_offsets_pos + row_idx * 4..query_offsets_pos + (row_idx + 1) * 4]
                .copy_from_slice(&cur_query_offset.to_le_bytes());
            output[campaign_offsets_pos + row_idx * 4..campaign_offsets_pos + (row_idx + 1) * 4]
                .copy_from_slice(&cur_campaign_offset.to_le_bytes());
            output[adgroup_offsets_pos + row_idx * 4..adgroup_offsets_pos + (row_idx + 1) * 4]
                .copy_from_slice(&cur_adgroup_offset.to_le_bytes());

            output[q_data_cursor..q_data_cursor + item.query.len()].copy_from_slice(item.query);
            q_data_cursor += item.query.len();
            cur_query_offset += item.query.len() as i32;

            output[c_data_cursor..c_data_cursor + item.first_campaign.len()]
                .copy_from_slice(item.first_campaign);
            c_data_cursor += item.first_campaign.len();
            cur_campaign_offset += item.first_campaign.len() as i32;

            output[a_data_cursor..a_data_cursor + item.first_adgroup.len()]
                .copy_from_slice(item.first_adgroup);
            a_data_cursor += item.first_adgroup.len();
            cur_adgroup_offset += item.first_adgroup.len() as i32;

            output[clicks_pos + row_idx * 8..clicks_pos + (row_idx + 1) * 8]
                .copy_from_slice(&item.total_clicks.to_le_bytes());
            output[cost_pos + row_idx * 8..cost_pos + (row_idx + 1) * 8]
                .copy_from_slice(&item.total_cost_micros.to_le_bytes());
            let conv_f64 = item.total_conversions_micros as f64 / MICROS_PER_UNIT as f64;
            output[conversions_pos + row_idx * 8..conversions_pos + (row_idx + 1) * 8]
                .copy_from_slice(&conv_f64.to_le_bytes());
            output[has_collision_pos + row_idx] = if item.has_collision { 1u8 } else { 0u8 };
        }

        output[query_offsets_pos + n * 4..query_offsets_pos + (n + 1) * 4]
            .copy_from_slice(&cur_query_offset.to_le_bytes());
        output[campaign_offsets_pos + n * 4..campaign_offsets_pos + (n + 1) * 4]
            .copy_from_slice(&cur_campaign_offset.to_le_bytes());
        output[adgroup_offsets_pos + n * 4..adgroup_offsets_pos + (n + 1) * 4]
            .copy_from_slice(&cur_adgroup_offset.to_le_bytes());

        total_size
    }

    /// Explicitly registers or overrides an exact match keyword benchmark CPC in micro-units.
    pub fn add_exact_benchmark(&mut self, query: &[u8], benchmark_cpc: f64) {
        let micros = if benchmark_cpc.is_finite() {
            (benchmark_cpc * MICROS_PER_UNIT as f64).round() as i64
        } else {
            0
        };
        self.add_exact_benchmark_micros(query, micros);
    }

    /// Explicitly registers or overrides an exact match keyword benchmark CPC in `i64` micro-units.
    pub fn add_exact_benchmark_micros(&mut self, query: &[u8], benchmark_cpc_micros: i64) {
        let clean = strip_match_syntax(query);
        let hash = compute_normalized_token_hash(clean);
        self.exact_benchmarks.insert(
            hash,
            ExactBenchmark {
                query: Box::from(clean),
                clicks: 1,
                cost_micros: benchmark_cpc_micros,
                conversions_micros: 0,
            },
        );
    }

    /// Exports fragmented long-tail root tokens (`<= 2` clicks) via `FragmentedLongTailAggregator`.
    pub fn aggregate_fragmented_long_tail(&self, target_cpa: f64, output: &mut [u8]) -> usize {
        let target_micros = if target_cpa.is_finite() && target_cpa > 0.0 {
            (target_cpa * MICROS_PER_UNIT as f64).round() as i64
        } else {
            50_000_000
        };
        self.aggregate_fragmented_long_tail_micros(target_micros, output)
    }

    /// Exports fragmented long-tail root tokens (`<= 2` clicks) using `target_cpa_micros`.
    pub fn aggregate_fragmented_long_tail_micros(
        &self,
        target_cpa_micros: i64,
        output: &mut [u8],
    ) -> usize {
        self.long_tail
            .export_json_with_target_cpa(target_cpa_micros, output)
    }

    /// Calculates budget lost when broad/phrase queries capture searches matching exact keywords
    /// at higher CPCs, using integer micro-unit arithmetic.
    pub fn detect_match_type_dilution(&self, output: &mut [u8]) -> usize {
        let mut diluted_items: Vec<DilutedQueryItem<'_>> = Vec::with_capacity(64);
        let mut total_budget_lost_micros: i64 = 0;
        let mut total_diluted_clicks: u64 = 0;
        let mut total_diluted_spend_micros: i64 = 0;
        let mut total_benchmark_spend_micros: i64 = 0;

        for (query, records) in &self.query_auction_map {
            let mut broad_clicks = 0u64;
            let mut broad_cost_micros = 0i64;

            for r in records {
                if r.match_type != QueryMatchType::Exact {
                    broad_clicks += r.clicks;
                    broad_cost_micros += r.cost_micros;
                }
            }

            if broad_clicks == 0 || broad_cost_micros <= 0 {
                continue;
            }

            let broad_cpc_micros = broad_cost_micros / broad_clicks as i64;
            let hash = compute_normalized_token_hash(query);

            if let Some(exact) = self.exact_benchmarks.get(&hash) {
                let exact_cpc_micros = if exact.clicks > 0 && exact.cost_micros > 0 {
                    exact.cost_micros / exact.clicks as i64
                } else {
                    exact.cost_micros
                };

                if exact_cpc_micros > 0 && broad_cpc_micros > exact_cpc_micros {
                    let budget_lost_micros =
                        (broad_cpc_micros - exact_cpc_micros) * broad_clicks as i64;
                    let cpc_inflation = broad_cpc_micros as f64 / exact_cpc_micros as f64;

                    total_budget_lost_micros += budget_lost_micros;
                    total_diluted_clicks += broad_clicks;
                    total_diluted_spend_micros += broad_cost_micros;
                    total_benchmark_spend_micros += exact_cpc_micros * broad_clicks as i64;

                    diluted_items.push(DilutedQueryItem {
                        query: query.as_ref(),
                        broad_cpc_micros,
                        exact_cpc_micros,
                        clicks: broad_clicks,
                        budget_lost_micros,
                        cpc_inflation_ratio: cpc_inflation,
                    });
                }
            }
        }

        diluted_items.sort_by(|a, b| {
            b.budget_lost_micros
                .cmp(&a.budget_lost_micros)
                .then_with(|| a.query.cmp(b.query))
        });

        let dilution_index = if self.aggregator.aggregated_cost_micros > 0 {
            (total_budget_lost_micros as f64 / self.aggregator.aggregated_cost_micros as f64)
                .min(1.0)
        } else if total_diluted_spend_micros > 0 {
            (total_budget_lost_micros as f64 / total_diluted_spend_micros as f64).min(1.0)
        } else {
            0.0
        };

        let avg_cpc_inflation = if total_benchmark_spend_micros > 0 {
            total_diluted_spend_micros as f64 / total_benchmark_spend_micros as f64
        } else if !diluted_items.is_empty() {
            diluted_items
                .iter()
                .map(|d| d.cpc_inflation_ratio)
                .sum::<f64>()
                / diluted_items.len() as f64
        } else {
            1.0
        };

        let mut cursor = BufCursor { buf: output, pos: 0 };
        let _ = write!(
            cursor,
            r#"{{"dilution_index":{:.4},"budget_lost":{:.2},"budget_lost_micros":{},"diluted_queries_count":{},"total_diluted_clicks":{},"diluted_spend":{:.2},"diluted_spend_micros":{},"exact_benchmark_spend":{:.2},"exact_benchmark_spend_micros":{},"average_cpc_inflation":{:.2},"items":["#,
            dilution_index,
            total_budget_lost_micros as f64 / MICROS_PER_UNIT as f64,
            total_budget_lost_micros,
            diluted_items.len(),
            total_diluted_clicks,
            total_diluted_spend_micros as f64 / MICROS_PER_UNIT as f64,
            total_diluted_spend_micros,
            total_benchmark_spend_micros as f64 / MICROS_PER_UNIT as f64,
            total_benchmark_spend_micros,
            avg_cpc_inflation
        );

        for (i, item) in diluted_items.iter().enumerate() {
            if i > 0 {
                let _ = cursor.write_str(",");
            }
            let q_str = core::str::from_utf8(item.query).unwrap_or("");
            let _ = write!(
                cursor,
                r#"{{"query":"{}","broad_cpc":{:.2},"broad_cpc_micros":{},"exact_cpc":{:.2},"exact_cpc_micros":{},"clicks":{},"budget_lost":{:.2},"budget_lost_micros":{},"cpc_inflation_ratio":{:.2}}}"#,
                q_str,
                item.broad_cpc_micros as f64 / MICROS_PER_UNIT as f64,
                item.broad_cpc_micros,
                item.exact_cpc_micros as f64 / MICROS_PER_UNIT as f64,
                item.exact_cpc_micros,
                item.clicks,
                item.budget_lost_micros as f64 / MICROS_PER_UNIT as f64,
                item.budget_lost_micros,
                item.cpc_inflation_ratio
            );
        }

        let _ = cursor.write_str("]}");
        cursor.pos
    }

    /// Returns the canonical integer-micro account baseline across evaluated query rows.
    pub fn account_baseline(&self) -> AccountBaseline {
        if self.raw_rows_evaluated > 0 {
            AccountBaseline {
                total_spend_micros: self.aggregator.aggregated_cost_micros,
                total_conv_value_micros: self.aggregator.aggregated_revenue_micros,
                total_conversions_micros: self.aggregator.aggregated_conversions_micros,
            }
        } else {
            AccountBaseline {
                total_spend_micros: self.aggregator.summary_cost_micros,
                total_conv_value_micros: self.aggregator.summary_revenue_micros,
                total_conversions_micros: self.aggregator.summary_conversions_micros,
            }
        }
    }

    /// Writes `[total_spend_micros, total_conv_value_micros, total_conversions_micros]` into `out`.
    pub fn write_account_baseline_micros(&self, out: &mut [i64; 3]) {
        let base = self.account_baseline();
        out[0] = base.total_spend_micros;
        out[1] = base.total_conv_value_micros;
        out[2] = base.total_conversions_micros;
    }

    /// Exports `AccountBaseline` JSON (`total_spend_micros`, `total_conv_value_micros`, `total_conversions_micros`, `baseline_cpa_micros`, `baseline_roas`).
    pub fn export_account_baseline_json(&self, output: &mut [u8]) -> usize {
        let base = self.account_baseline();
        let mut cursor = BufCursor { buf: output, pos: 0 };
        let _ = write!(
            cursor,
            r#"{{"total_spend_micros":{},"total_conv_value_micros":{},"total_conversions_micros":{},"baseline_cpa_micros":{},"baseline_roas":{:.6}}}"#,
            base.total_spend_micros,
            base.total_conv_value_micros,
            base.total_conversions_micros,
            base.baseline_cpa_micros(),
            base.baseline_roas()
        );
        cursor.pos
    }

    /// Computes a single canonical econometric audit snapshot with exact integer spend waterfall conservation,
    /// `conversions_micros == 0`-only negative candidates checked against `CollisionGuard`,
    /// and separate bid-throttling diagnostics for high-CPA converting queries.
    pub fn compute_audit_snapshot(&self, target_cpa_micros: i64, min_clicks: u64) -> AuditSnapshot {
        let baseline = self.account_baseline();
        let sorted = self.sorted_query_aggregates();
        let sample_floor = min_clicks.max(1);
        let safe_target = target_cpa_micros.max(0);

        let mut total_clicks: u64 = 0;
        let mut guard = CollisionGuard::new();

        for item in &sorted {
            total_clicks = total_clicks.saturating_add(item.total_clicks);
            if item.total_conversions_micros > 0 {
                guard.add_safe_term_micros(item.query, item.total_conversions_micros);
            }
        }

        let ceiling_micros = if total_clicks > 0 && safe_target > 0 && baseline.total_conversions_micros > 0 {
            let cvr = (baseline.total_conversions_micros as f64 / MICROS_PER_UNIT as f64)
                / (total_clicks as f64);
            (cvr * (safe_target as f64)).round() as i64
        } else {
            0
        };

        let mut secured_micros: i64 = 0;
        let mut exploratory_micros: i64 = 0;
        let mut waste_micros: i64 = 0;
        let mut exploratory_clicks: u64 = 0;
        let mut negative_exclusions: Vec<NegativeExclusionAuditItem> = Vec::new();
        let mut bid_throttling_diagnostics: Vec<BidThrottlingDiagnostic> = Vec::new();

        for item in &sorted {
            let cost = item.total_cost_micros.max(0);
            let convs_micros = item.total_conversions_micros.max(0);
            let clicks = item.total_clicks;
            let cpc_micros = if clicks > 0 {
                cost / (clicks as i64)
            } else {
                0
            };

            if convs_micros > 0 {
                let convs = convs_micros as f64 / MICROS_PER_UNIT as f64;
                let (actual_cpa_micros, drag_micros, _) =
                    calculate_cpa_drag_micros(cost, convs, safe_target);
                waste_micros = waste_micros.saturating_add(drag_micros);
                secured_micros = secured_micros.saturating_add(cost.saturating_sub(drag_micros));
                if drag_micros > 0 {
                    bid_throttling_diagnostics.push(BidThrottlingDiagnostic {
                        term: core::str::from_utf8(item.query).unwrap_or("").to_string(),
                        clicks,
                        cost_micros: cost,
                        conversions_micros: convs_micros,
                        actual_cpa_micros,
                        excess_drag_micros: drag_micros,
                    });
                }
                continue;
            }

            if clicks > 0 && clicks < sample_floor {
                exploratory_clicks = exploratory_clicks.saturating_add(clicks);
            }

            let (_lower, upper) = calculate_wilson_score(clicks, 0, 1.96);
            let conf = 1.0 - upper;
            let is_confirmed_waste = conf >= 0.90 && cost >= safe_target;
            let is_low_sample =
                (clicks > 0 && clicks < sample_floor) || (safe_target > 0 && cost < safe_target);
            let is_exploratory = !is_confirmed_waste
                && (is_low_sample
                    || conf <= 0.85
                    || (ceiling_micros > 0 && cpc_micros >= ceiling_micros));

            if is_exploratory {
                exploratory_micros = exploratory_micros.saturating_add(cost);
            } else if !item.has_collision {
                waste_micros = waste_micros.saturating_add(cost);
                let eval = guard.evaluate_negative(item.query, NegativeMatchMode::Broad);
                if !eval.suppressed && !eval.forced_match.is_empty() {
                    negative_exclusions.push(NegativeExclusionAuditItem {
                        term: core::str::from_utf8(item.query).unwrap_or("").to_string(),
                        forced_match: eval.forced_match,
                        match_type: eval.exclusion_type,
                        clicks,
                        cost_micros: cost,
                        conversions_micros: 0,
                        has_collision: eval.has_collision || item.has_collision,
                        converting_queries_blocked: eval.converting_queries_blocked,
                    });
                }
            } else {
                secured_micros = secured_micros.saturating_add(cost);
            }
        }

        debug_assert_eq!(
            secured_micros + exploratory_micros + waste_micros,
            baseline.total_spend_micros,
            "Spend waterfall conservation invariant violated"
        );

        let reallocation_yield_convs =
            calculate_reallocation_yield(waste_micros, safe_target, 0.75);
        let projected_cpa_micros = calculate_projected_cpa_micros(
            baseline.total_spend_micros,
            waste_micros,
            baseline.total_conversions_micros,
            reallocation_yield_convs,
        );

        AuditSnapshot {
            baseline,
            secured_micros,
            exploratory_micros,
            waste_micros,
            exploratory_clicks,
            reallocation_yield_convs,
            projected_cpa_micros,
            negative_exclusions,
            bid_throttling_diagnostics,
        }
    }

    /// Exports the canonical `AuditSnapshot` summary and top diagnostics as compact JSON.
    pub fn export_audit_snapshot_json(
        &self,
        target_cpa_micros: i64,
        min_clicks: u64,
        output: &mut [u8],
    ) -> usize {
        let snap = self.compute_audit_snapshot(target_cpa_micros, min_clicks);
        let mut cursor = BufCursor { buf: output, pos: 0 };
        let _ = write!(
            cursor,
            r#"{{"account_baseline":{{"total_spend_micros":{},"total_conv_value_micros":{},"total_conversions_micros":{},"baseline_cpa_micros":{},"baseline_roas":{:.6}}},"secured_micros":{},"exploratory_micros":{},"waste_micros":{},"exploratory_clicks":{},"reallocation_yield_convs":{:.2},"projected_cpa_micros":{},"negative_exclusions_count":{},"bid_throttling_count":{}}}"#,
            snap.baseline.total_spend_micros,
            snap.baseline.total_conv_value_micros,
            snap.baseline.total_conversions_micros,
            snap.baseline.baseline_cpa_micros(),
            snap.baseline.baseline_roas(),
            snap.secured_micros,
            snap.exploratory_micros,
            snap.waste_micros,
            snap.exploratory_clicks,
            snap.reallocation_yield_convs,
            snap.projected_cpa_micros,
            snap.negative_exclusions.len(),
            snap.bid_throttling_diagnostics.len()
        );
        cursor.pos
    }
}

#[derive(Copy, Clone, Debug, Default, PartialEq, Eq)]
pub struct AccountBaseline {
    pub total_spend_micros: i64,
    pub total_conv_value_micros: i64,
    pub total_conversions_micros: i64,
}

impl AccountBaseline {
    #[inline]
    pub fn baseline_cpa_micros(&self) -> i64 {
        if self.total_conversions_micros <= 0 || self.total_spend_micros <= 0 {
            return 0;
        }
        let convs = (self.total_conversions_micros as f64) / (MICROS_PER_UNIT as f64);
        let cpa = (self.total_spend_micros as f64) / convs;
        if cpa.is_finite() && cpa > 0.0 {
            cpa.round() as i64
        } else {
            0
        }
    }

    #[inline]
    pub fn baseline_roas(&self) -> f64 {
        if self.total_spend_micros <= 0 || self.total_conversions_micros <= 0 {
            return 0.0;
        }
        let roas = (self.total_conv_value_micros as f64) / (self.total_spend_micros as f64);
        if roas.is_finite() && roas > 0.0 {
            roas
        } else {
            0.0
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NegativeExclusionAuditItem {
    pub term: String,
    pub forced_match: String,
    pub match_type: &'static str,
    pub clicks: u64,
    pub cost_micros: i64,
    pub conversions_micros: i64,
    pub has_collision: bool,
    pub converting_queries_blocked: usize,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BidThrottlingDiagnostic {
    pub term: String,
    pub clicks: u64,
    pub cost_micros: i64,
    pub conversions_micros: i64,
    pub actual_cpa_micros: i64,
    pub excess_drag_micros: i64,
}

#[derive(Clone, Debug)]
pub struct AuditSnapshot {
    pub baseline: AccountBaseline,
    pub secured_micros: i64,
    pub exploratory_micros: i64,
    pub waste_micros: i64,
    pub exploratory_clicks: u64,
    pub reallocation_yield_convs: f64,
    pub projected_cpa_micros: i64,
    pub negative_exclusions: Vec<NegativeExclusionAuditItem>,
    pub bid_throttling_diagnostics: Vec<BidThrottlingDiagnostic>,
}

struct AggregatedQueryView<'a> {
    query: &'a [u8],
    first_campaign: &'a [u8],
    first_adgroup: &'a [u8],
    occurrence_count: u64,
    total_clicks: u64,
    total_cost_micros: i64,
    total_conversions_micros: i64,
    total_revenue_micros: i64,
    has_collision: bool,
}

#[derive(Clone, Debug)]
pub struct DilutedQueryItem<'a> {
    pub query: &'a [u8],
    pub broad_cpc_micros: i64,
    pub exact_cpc_micros: i64,
    pub clicks: u64,
    pub budget_lost_micros: i64,
    pub cpc_inflation_ratio: f64,
}

#[inline(always)]
fn resolve_match_type(
    query_field: &[u8],
    fields: &[&[u8]],
    mapping: &SchemaMapping,
) -> QueryMatchType {
    if mapping.has_match_type && mapping.match_type_col < fields.len() {
        let m = trim_quotes(fields[mapping.match_type_col]);
        if contains_ignore_case(m, b"exact") {
            return QueryMatchType::Exact;
        } else if contains_ignore_case(m, b"phrase") {
            return QueryMatchType::Phrase;
        } else if contains_ignore_case(m, b"broad") {
            return QueryMatchType::Broad;
        }
    }
    if query_field.starts_with(b"[") && query_field.ends_with(b"]") {
        QueryMatchType::Exact
    } else if query_field.starts_with(b"\"") && query_field.ends_with(b"\"") {
        QueryMatchType::Phrase
    } else {
        QueryMatchType::Broad
    }
}

#[inline]
fn normalize_query_bytes(raw: &[u8], out: &mut [u8]) -> usize {
    let mut pos = 0usize;
    let mut prev_space = true;
    for &b in raw {
        let is_ws = b == b' ' || b == b'\t' || b == b'\r' || b == b'\n';
        if is_ws {
            if !prev_space && pos < out.len() {
                out[pos] = b' ';
                pos += 1;
                prev_space = true;
            }
        } else if pos < out.len() {
            out[pos] = b.to_ascii_lowercase();
            pos += 1;
            prev_space = false;
        }
    }
    while pos > 0 && out[pos - 1] == b' ' {
        pos -= 1;
    }
    pos
}

fn write_escaped_json_str<W: Write>(w: &mut W, bytes: &[u8]) {
    let s = core::str::from_utf8(bytes).unwrap_or("");
    for c in s.chars() {
        match c {
            '"' => { let _ = w.write_str("\\\""); }
            '\\' => { let _ = w.write_str("\\\\"); }
            '\n' => { let _ = w.write_str("\\n"); }
            '\r' => { let _ = w.write_str("\\r"); }
            '\t' => { let _ = w.write_str("\\t"); }
            c if (c as u32) < 0x20 => { let _ = write!(w, "\\u{:04x}", c as u32); }
            _ => { let _ = w.write_char(c); }
        }
    }
}

#[inline(always)]
fn is_column_header_line(line: &[u8], delim: u8) -> bool {
    let mut fields: [&[u8]; 32] = [&[]; 32];
    let field_count = split_fields(line, delim, &mut fields);
    if field_count < 2 {
        return false;
    }

    let mut has_query = false;
    let mut has_metric_or_campaign = false;

    for &field in &fields[..field_count] {
        let f = trim_quotes(field);
        if contains_ignore_case(f, b"customer search term")
            || contains_ignore_case(f, b"search query")
            || contains_ignore_case(f, b"search term")
            || contains_ignore_case(f, b"search keyword")
            || contains_ignore_case(f, b"keyword")
            || contains_ignore_case(f, b"query")
        {
            has_query = true;
        }
        if contains_ignore_case(f, b"clicks")
            || contains_ignore_case(f, b"cost")
            || contains_ignore_case(f, b"spend")
            || contains_ignore_case(f, b"amount spent")
            || contains_ignore_case(f, b"impressions")
            || contains_ignore_case(f, b"conversions")
            || contains_ignore_case(f, b"orders")
            || contains_ignore_case(f, b"7 day total orders")
            || contains_ignore_case(f, b"all conv.")
            || contains_ignore_case(f, b"campaign")
            || contains_ignore_case(f, b"ad group")
            || contains_ignore_case(f, b"adgroup")
        {
            has_metric_or_campaign = true;
        }
    }

    has_query && has_metric_or_campaign
}

/// Splits a CSV/TSV row into field byte slices using `memchr`, supporting escaped `""` quotes.
#[inline(always)]
fn split_fields<'a>(mut line: &'a [u8], delim: u8, fields: &mut [&'a [u8]; 32]) -> usize {
    let mut count = 0;
    while !line.is_empty() && count < fields.len() {
        if line[0] == b'"' {
            line = &line[1..];
            let mut search_pos = 0;
            let end = loop {
                match memchr::memchr(b'"', &line[search_pos..]) {
                    Some(rel) => {
                        let abs = search_pos + rel;
                        if abs + 1 < line.len() && line[abs + 1] == b'"' {
                            search_pos = abs + 2;
                        } else {
                            break abs;
                        }
                    }
                    None => break line.len(),
                }
            };
            fields[count] = &line[..end];
            count += 1;
            line = if end < line.len() { &line[end + 1..] } else { &[] };
            if line.starts_with(&[delim]) {
                line = &line[1..];
            }
        } else {
            let end = memchr::memchr(delim, line).unwrap_or(line.len());
            fields[count] = &line[..end];
            count += 1;
            line = if end < line.len() { &line[end + 1..] } else { &[] };
        }
    }
    count
}

#[inline(always)]
fn trim_quotes(field: &[u8]) -> &[u8] {
    let mut slice = field;
    while slice.starts_with(b" ") || slice.starts_with(b"\t") {
        slice = &slice[1..];
    }
    while slice.ends_with(b" ") || slice.ends_with(b"\t") {
        slice = &slice[..slice.len() - 1];
    }
    if slice.len() >= 2 && slice[0] == b'"' && slice[slice.len() - 1] == b'"' {
        slice = &slice[1..slice.len() - 1];
    }
    slice
}

/// Computes a 64-bit deterministic hash over normalized tokens.
#[inline(always)]
pub fn compute_normalized_token_hash(raw: &[u8]) -> u64 {
    let mut hash = 0xcbf29ce484222325u64;
    crate::guard::safe_list::split_words(raw, |w| {
        for &b in w {
            hash ^= b as u64;
            hash = hash.wrapping_mul(0x100000001b3);
        }
        hash ^= 0x20;
        hash = hash.wrapping_mul(0x100000001b3);
    });
    hash
}

/// Strips bracketed exact [term] or quoted phrase "term" match type syntax.
#[inline(always)]
pub fn strip_match_syntax(field: &[u8]) -> &[u8] {
    let mut s = field;
    while s.starts_with(b" ") || s.starts_with(b"\t") {
        s = &s[1..];
    }
    while s.ends_with(b" ") || s.ends_with(b"\t") {
        s = &s[..s.len() - 1];
    }
    if s.len() >= 2
        && ((s[0] == b'[' && s[s.len() - 1] == b']') || (s[0] == b'"' && s[s.len() - 1] == b'"'))
    {
        s = &s[1..s.len() - 1];
    }
    trim_quotes(s)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_normalized_token_hash_invariance() {
        let h1 = compute_normalized_token_hash(b"[running shoes]");
        let h2 = compute_normalized_token_hash(b"\"running shoes\"");
        let h3 = compute_normalized_token_hash(b"running shoes");
        let h4 = compute_normalized_token_hash(b"Running   Shoes");
        let h5 = compute_normalized_token_hash(b"[Running Shoes]");

        assert_eq!(h1, h2);
        assert_eq!(h2, h3);
        assert_eq!(h3, h4);
        assert_eq!(h4, h5);

        let h_diff = compute_normalized_token_hash(b"hiking boots");
        assert_ne!(h1, h_diff);
    }

    #[test]
    fn test_fragmented_long_tail_aggregator() {
        let mut engine = SieveEngine::new();
        let csv = [
            "Search term,Clicks,Cost,Conversions",
            "free manual download,1,5.00,0",
            "free pdf guide,2,7.50,0",
            "pdf software sample,1,4.00,0",
            "best converting query,50,150.00,10",
        ]
        .join("\n");

        let status = engine.ingest_chunk(csv.as_bytes(), true);
        assert_eq!(status, 0);

        let mut out = [0u8; 4096];
        let len = engine.aggregate_fragmented_long_tail(50.0, &mut out);
        assert!(len > 0);

        let json = core::str::from_utf8(&out[..len]).unwrap();
        assert!(json.contains(r#""total_long_tail_queries":3"#));
        assert!(json.contains(r#""total_long_tail_clicks":4"#));
        assert!(json.contains(r#""token":"free""#));
        assert!(json.contains(r#""query_count":2"#));
        assert!(json.contains(r#""token":"pdf""#));
        assert!(!json.contains("converting"));
    }

    #[test]
    fn test_match_type_dilution_index() {
        let mut engine = SieveEngine::new();
        let csv = [
            "Search term,Match type,Campaign,Ad group,Clicks,Cost,Conversions",
            "\"running shoes\",Exact,Exact_Campaign,Exact_Adgroup,50,\"60.00\",5",
            "\"running shoes\",Broad,Broad_Campaign,Broad_Adgroup,80,\"200.00\",2",
            "\"unrelated search\",Broad,Broad_Campaign,Broad_Adgroup,20,\"40.00\",1",
        ]
        .join("\n");

        let status = engine.ingest_chunk(csv.as_bytes(), true);
        assert_eq!(status, 0);

        let mut out = [0u8; 4096];
        let len = engine.detect_match_type_dilution(&mut out);
        assert!(len > 0);

        let json = core::str::from_utf8(&out[..len]).unwrap();
        assert!(json.contains(r#""budget_lost":104.00"#));
        assert!(json.contains(r#""diluted_queries_count":1"#));
        assert!(json.contains(r#""total_diluted_clicks":80"#));
        assert!(json.contains(r#""broad_cpc":2.50"#));
        assert!(json.contains(r#""exact_cpc":1.20"#));
        assert!(json.contains(r#""cpc_inflation_ratio":2.08"#));
    }

    #[test]
    fn test_export_columnar_records() {
        let mut engine = SieveEngine::new();
        let csv = [
            "Search term,Campaign,Ad group,Clicks,Cost,Conversions",
            "cheap running shoes,US_Search,Shoes_AG,15,45.50,2",
            "luxury boots,UK_Search,Boots_AG,5,25.00,0",
        ]
        .join("\n");

        let status = engine.ingest_chunk(csv.as_bytes(), true);
        assert_eq!(status, 0);

        let mut out = [0u8; 8192];
        let bytes_written = engine.export_columnar_records(&mut out);
        assert!(bytes_written > 80);

        let magic = u32::from_le_bytes(out[0..4].try_into().unwrap());
        let version = u32::from_le_bytes(out[4..8].try_into().unwrap());
        let row_count = u32::from_le_bytes(out[8..12].try_into().unwrap());

        assert_eq!(magic, 0x53494556);
        assert_eq!(version, 1);
        assert_eq!(row_count, 2);

        let clicks_pos = u32::from_le_bytes(out[60..64].try_into().unwrap()) as usize;
        let cost_pos = u32::from_le_bytes(out[64..68].try_into().unwrap()) as usize;
        let c0_clicks = u64::from_le_bytes(out[clicks_pos..clicks_pos + 8].try_into().unwrap());
        let c0_cost_micros = i64::from_le_bytes(out[cost_pos..cost_pos + 8].try_into().unwrap());
        assert_eq!(c0_clicks, 15);
        assert_eq!(c0_cost_micros, 45_500_000);
    }

    #[test]
    fn test_defect04_05_06_multichunk_and_100k_forensic_audit() {
        let sample = concat!(
            "Search terms report\n",
            "\"December 1, 2026 - December 30, 2026\"\n",
            "Search term,Match type,Campaign,Ad group,Impressions,Clicks,Cost,Conversions\n",
            "running shoes consumer reports,Broad,C1,AG1,100,10,12.34,0\n",
            "running shoes consumer reports,Phrase,C2,AG2,50,5,7.66,0\n"
        );
        let bytes = sample.as_bytes();
        let mut single = SieveEngine::new();
        assert_eq!(single.ingest_chunk(bytes, true), 0);

        let mut chunked = SieveEngine::new();
        assert_eq!(chunked.ingest_chunk(&bytes[..25], false), 0);
        assert_eq!(chunked.ingest_chunk(&bytes[25..95], false), 0);
        assert_eq!(chunked.ingest_chunk(&bytes[95..160], false), 0);
        assert_eq!(chunked.ingest_chunk(&bytes[160..], true), 0);

        assert_eq!(single.raw_rows_evaluated, 2);
        assert_eq!(chunked.raw_rows_evaluated, 2);
        assert_eq!(chunked.aggregator.aggregated_cost_micros, 20_000_000);
        assert_eq!(
            single.aggregator.aggregated_cost_micros,
            chunked.aggregator.aggregated_cost_micros
        );

        let mut out_single = vec![0u8; 4096];
        let mut out_chunked = vec![0u8; 4096];
        let len_s = single.export_query_records(&mut out_single);
        let len_c = chunked.export_query_records(&mut out_chunked);
        assert_eq!(&out_single[..len_s], &out_chunked[..len_c]);

        let csv_path = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../tests/google_ads_search_terms_100k.csv"
        );
        let csv_bytes = std::fs::read(csv_path).expect("100k csv fixture must exist");

        let mut eng_single = SieveEngine::new();
        assert_eq!(eng_single.ingest_chunk(&csv_bytes, true), 0);

        let mut eng_multi = SieveEngine::new();
        let chunk_size = 16 * 1024;
        let total = csv_bytes.len();
        let mut offset = 0;
        while offset < total {
            let end = (offset + chunk_size).min(total);
            let is_final = end == total;
            assert_eq!(eng_multi.ingest_chunk(&csv_bytes[offset..end], is_final), 0);
            offset = end;
        }

        assert_eq!(eng_single.raw_rows_evaluated, 100_000);
        assert_eq!(eng_multi.raw_rows_evaluated, 100_000);
        assert_eq!(eng_single.aggregator.aggregated_clicks, 2_724_625);
        assert_eq!(eng_multi.aggregator.aggregated_clicks, 2_724_625);
        assert_eq!(eng_single.aggregator.aggregated_cost_micros, 5_335_509_900_000);
        assert_eq!(eng_multi.aggregator.aggregated_cost_micros, 5_335_509_900_000);
        assert_eq!(
            eng_single.aggregator.aggregated_conversions_micros,
            126_461_700_000
        );
        assert_eq!(
            eng_multi.aggregator.aggregated_conversions_micros,
            126_461_700_000
        );

        let rscr = eng_multi
            .query_auction_map
            .get(b"running shoes consumer reports".as_slice())
            .expect("running shoes consumer reports must exist");
        let rscr_rows: u64 = rscr.iter().map(|r| r.row_count).sum();
        let rscr_clicks: u64 = rscr.iter().map(|r| r.clicks).sum();
        let rscr_cost_micros: i64 = rscr.iter().map(|r| r.cost_micros).sum();
        assert_eq!(rscr_rows, 47);
        assert_eq!(rscr_clicks, 1_309);
        assert_eq!(rscr_cost_micros, 4_369_010_000);

        let mut lt_single = vec![0u8; 64 * 1024];
        let mut lt_multi = vec![0u8; 64 * 1024];
        let lt_len_s = eng_single.aggregate_fragmented_long_tail_micros(50_000_000, &mut lt_single);
        let lt_len_m = eng_multi.aggregate_fragmented_long_tail_micros(50_000_000, &mut lt_multi);
        assert_eq!(&lt_single[..lt_len_s], &lt_multi[..lt_len_m]);
        let lt_json = core::str::from_utf8(&lt_multi[..lt_len_m]).unwrap();
        assert_eq!(eng_multi.unique_query_count(), 47_967);
        assert!(lt_json.contains(r#""total_long_tail_queries":45000"#));
        assert!(lt_json.contains(r#""total_long_tail_clicks":53982"#));
        assert!(lt_json.contains(r#""total_long_tail_cost_micros":72497890000"#));
        assert!(!lt_json.contains(r#""token":"to""#));
        assert!(!lt_json.contains(r#""token":"how""#));
        assert!(!lt_json.contains(r#""token":"get""#));
        assert!(lt_json.contains(r#""token":"free""#));
    }

    #[test]
    fn test_edge_cases_utf16le_bom_multichunk_and_zero_spend_rows() {
        // UTF-16LE BOM + multi-line Google Ads data split mid-code-unit
        let csv_str = "Search term,Campaign,Ad group,Clicks,Cost,Conversions\nzero spend query,C1,AG1,0,0.00,0.00\nzero conv query,C1,AG1,5,12.50,0.00\n";
        let mut utf16 = Vec::with_capacity(2 + csv_str.len() * 2);
        utf16.extend_from_slice(&[0xFF, 0xFE]);
        for b in csv_str.bytes() {
            utf16.push(b);
            utf16.push(0);
        }

        let mut engine = SieveEngine::new();
        // Split at odd byte index (mid UTF-16LE code unit) and mid-line
        assert_eq!(engine.ingest_chunk(&utf16[..15], false), 0);
        assert_eq!(engine.ingest_chunk(&utf16[15..63], false), 0);
        assert_eq!(engine.ingest_chunk(&utf16[63..], true), 0);

        assert_eq!(engine.raw_rows_evaluated, 2);
        assert_eq!(engine.aggregator.aggregated_clicks, 5);
        assert_eq!(engine.aggregator.aggregated_cost_micros, 12_500_000);
        assert_eq!(engine.aggregator.aggregated_conversions_micros, 0);
    }

    #[test]
    fn test_forensic_audit_snapshot_100k_invariants() {
        let csv_path = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../tests/google_ads_search_terms_100k.csv"
        );
        let csv_bytes = std::fs::read(csv_path).expect("100k csv fixture must exist");
        let mut engine = SieveEngine::new();
        assert_eq!(engine.ingest_chunk(&csv_bytes, true), 0);

        let baseline = engine.account_baseline();
        assert_eq!(baseline.total_spend_micros, 5_335_509_900_000);
        assert_eq!(baseline.total_conv_value_micros, 17_238_801_230_000);
        assert_eq!(baseline.total_conversions_micros, 126_461_700_000);

        let snapshot = engine.compute_audit_snapshot(50_000_000, 10);
        assert_eq!(
            snapshot.secured_micros + snapshot.exploratory_micros + snapshot.waste_micros,
            baseline.total_spend_micros,
            "Spend waterfall must conserve total spend to the exact micro"
        );
        assert_eq!(snapshot.waste_micros, 797_439_070_000);
        assert!((snapshot.reallocation_yield_convs - 1419.21).abs() < 0.01);
        assert_eq!(snapshot.exploratory_clicks, 54_050);

        // Slider invariant across multiple target CPA and min_clicks settings (including min_clicks=9)
        for (cpa, clicks) in [(25_000_000, 5), (50_000_000, 9), (50_000_000, 10), (100_000_000, 20)] {
            let s = engine.compute_audit_snapshot(cpa, clicks);
            assert_eq!(
                s.secured_micros + s.exploratory_micros + s.waste_micros,
                baseline.total_spend_micros,
                "Waterfall conservation must hold for slider ({}, {})",
                cpa,
                clicks
            );
        }

        // Issue 2: zero converting terms in negative exclusions; high-CPA converting term in bid diagnostics
        assert!(
            snapshot
                .negative_exclusions
                .iter()
                .all(|n| n.conversions_micros == 0 && n.converting_queries_blocked == 0),
            "Negative exclusions must never include conversions > 0 or block converting queries"
        );
        assert!(
            !snapshot
                .negative_exclusions
                .iter()
                .any(|n| n.term == "noise cancelling headphones comparison"),
            "Converting query 'noise cancelling headphones comparison' must never appear in negative exclusions"
        );
        assert!(
            snapshot
                .bid_throttling_diagnostics
                .iter()
                .any(|d| d.term == "noise cancelling headphones comparison" && d.conversions_micros > 0),
            "High-CPA converting query must route to bid_throttling_diagnostics"
        );

        // Zero conversion edge case: baseline_roas == 0 without NaN
        let mut zero_eng = SieveEngine::new();
        let zero_csv = "Search term,Campaign,Ad group,Clicks,Cost,Conversions,Conv. value\nzero conv term,C1,AG1,12,100.00,0,0.00\n";
        assert_eq!(zero_eng.ingest_chunk(zero_csv.as_bytes(), true), 0);
        let zero_base = zero_eng.account_baseline();
        assert_eq!(zero_base.total_conversions_micros, 0);
        assert_eq!(zero_base.baseline_roas(), 0.0);
        assert!(!zero_base.baseline_roas().is_nan());
    }
}
