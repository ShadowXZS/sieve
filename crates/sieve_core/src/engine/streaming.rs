//! Stateful CSV chunk streaming engine.
//!
//! Architectural Guarantees:
//! - Stateful chunk feeding with csv-core zero-allocation parser.
//! - Preserves unparsed line fragments across chunk boundaries.
//! - Bounded linear memory usage without monolithic allocations.

use csv_core::{Reader, ReaderBuilder, ReadRecordResult};

pub struct StreamingChunkFeeder {
    reader: Reader,
    remainder: Vec<u8>,
    record_buf: Vec<u8>,
    ends_buf: Vec<usize>,
    record_out_pos: usize,
    ends_out_pos: usize,
    total_records: u64,
}

impl Default for StreamingChunkFeeder {
    fn default() -> Self {
        Self::new()
    }
}

impl StreamingChunkFeeder {
    pub fn new() -> Self {
        Self {
            reader: ReaderBuilder::new().build(),
            remainder: Vec::with_capacity(4096),
            record_buf: vec![0u8; 64 * 1024],
            ends_buf: vec![0usize; 128],
            record_out_pos: 0,
            ends_out_pos: 0,
            total_records: 0,
        }
    }

    pub fn reset(&mut self) {
        self.reader = ReaderBuilder::new().build();
        self.remainder.clear();
        self.record_out_pos = 0;
        self.ends_out_pos = 0;
        self.total_records = 0;
    }

    pub fn remainder(&self) -> &[u8] {
        &self.remainder
    }

    pub fn total_records(&self) -> u64 {
        self.total_records
    }

    /// Feeds a chunk into the streaming feeder. Preserves incomplete lines across chunk boundaries.
    /// Calls `on_record` for each complete parsed record `(record_bytes, field_ends)`.
    pub fn feed_chunk<F>(&mut self, chunk: &[u8], is_final: bool, mut on_record: F) -> usize
    where
        F: FnMut(&[u8], &[usize]),
    {
        if chunk.is_empty() {
            if is_final {
                let mut count = 0;
                if !self.remainder.is_empty() {
                    let remainder_copy = core::mem::take(&mut self.remainder);
                    count += self.process_slice(&remainder_copy, true, &mut on_record);
                } else {
                    count += self.flush_final(&mut on_record);
                }
                return count;
            }
            return 0;
        }

        let mut processed = 0;
        let mut rest_of_chunk = chunk;

        if !self.remainder.is_empty() {
            if let Some(pos) = memchr::memchr(b'\n', chunk) {
                self.remainder.extend_from_slice(&chunk[..=pos]);
                let complete_line = core::mem::take(&mut self.remainder);
                rest_of_chunk = &chunk[pos + 1..];
                let flush_now = is_final && rest_of_chunk.is_empty();
                processed += self.process_slice(&complete_line, flush_now, &mut on_record);
            } else {
                self.remainder.extend_from_slice(chunk);
                if is_final {
                    let complete_line = core::mem::take(&mut self.remainder);
                    processed += self.process_slice(&complete_line, true, &mut on_record);
                }
                return processed;
            }
        }

        if rest_of_chunk.is_empty() {
            return processed;
        }

        if !is_final {
            if let Some(last_nl) = memchr::memrchr(b'\n', rest_of_chunk) {
                let complete_part = &rest_of_chunk[..=last_nl];
                let trailing = &rest_of_chunk[last_nl + 1..];
                self.remainder.extend_from_slice(trailing);
                processed += self.process_slice(complete_part, false, &mut on_record);
            } else {
                self.remainder.extend_from_slice(rest_of_chunk);
            }
            processed
        } else {
            processed + self.process_slice(rest_of_chunk, true, &mut on_record)
        }
    }

    fn process_slice<F>(&mut self, mut slice: &[u8], is_final_slice: bool, on_record: &mut F) -> usize
    where
        F: FnMut(&[u8], &[usize]),
    {
        let mut processed_records = 0;
        loop {
            let (result, bytes_in, bytes_out, ends_out) = self.reader.read_record(
                slice,
                &mut self.record_buf[self.record_out_pos..],
                &mut self.ends_buf[self.ends_out_pos..],
            );

            self.record_out_pos += bytes_out;
            self.ends_out_pos += ends_out;
            slice = &slice[bytes_in..];

            match result {
                ReadRecordResult::Record => {
                    let end_pos = if self.ends_out_pos > 0 {
                        self.ends_buf[self.ends_out_pos - 1]
                    } else {
                        0
                    };
                    on_record(
                        &self.record_buf[..end_pos],
                        &self.ends_buf[..self.ends_out_pos],
                    );
                    self.record_out_pos = 0;
                    self.ends_out_pos = 0;
                    self.total_records += 1;
                    processed_records += 1;
                    if slice.is_empty() && !is_final_slice {
                        break;
                    }
                }
                ReadRecordResult::InputEmpty => {
                    if !is_final_slice {
                        break;
                    }
                    // On final slice with empty input remaining, one more pass with `&[]` flushes
                    // any trailing record lacking a newline.
                }
                ReadRecordResult::OutputFull | ReadRecordResult::OutputEndsFull => {
                    self.record_buf.resize(self.record_buf.len() * 2, 0);
                    self.ends_buf.resize(self.ends_buf.len() * 2, 0);
                }
                ReadRecordResult::End => {
                    self.record_out_pos = 0;
                    self.ends_out_pos = 0;
                    break;
                }
            }
        }
        processed_records
    }

    fn flush_final<F>(&mut self, on_record: &mut F) -> usize
    where
        F: FnMut(&[u8], &[usize]),
    {
        self.process_slice(&[], true, on_record)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_streaming_chunk_boundary_preservation() {
        let mut feeder = StreamingChunkFeeder::new();
        let mut record_count = 0;

        // Feed chunk 1: ends in middle of second row
        let chunk1 = b"term,clicks,cost\n\"running shoes\",10,20.00\n\"ski ";
        feeder.feed_chunk(chunk1, false, |_rec, _ends| {
            record_count += 1;
        });

        assert_eq!(record_count, 2); // header and first record
        assert_eq!(feeder.remainder(), b"\"ski ");

        // Feed chunk 2: finishes second row and gives third row
        let chunk2 = b"boots\",5,15.00\n\"jackets\",3,30.00\n";
        feeder.feed_chunk(chunk2, true, |_rec, _ends| {
            record_count += 1;
        });

        assert_eq!(record_count, 4);
        assert_eq!(feeder.remainder(), b"");
    }

    #[test]
    fn test_streaming_no_trailing_newline_final_flush() {
        let mut feeder = StreamingChunkFeeder::new();
        let mut records: Vec<String> = Vec::new();
        feeder.feed_chunk(b"a,b\n1,2\n3,", false, |rec, _ends| {
            records.push(String::from_utf8_lossy(rec).into_owned());
        });
        assert_eq!(records, vec!["ab", "12"]);
        feeder.feed_chunk(b"4", true, |rec, _ends| {
            records.push(String::from_utf8_lossy(rec).into_owned());
        });
        assert_eq!(records, vec!["ab", "12", "34"]);
    }
}

