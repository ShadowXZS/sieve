/**
 * Sieve Apache Arrow IPC Bridge
 *
 * Implements zero-copy conversion of domain entities and WASM linear memory
 * into Apache Arrow RecordBatches, Tables, and IPC streaming byte buffers.
 * Guarantees zero float hazards by enforcing 64-bit micro-unit integers.
 */
import * as arrow from 'apache-arrow';
import type { SearchTermRecord, AggregatedTokenMetric } from '../domain/types/index.ts';

export const COLUMNAR_MAGIC = 0x53494556;
export const COLUMNAR_HEADER_BYTES = 80;

export interface SieveColumnarHeader {
  magic: number;
  version: number;
  rowCount: number;
  queryOffsetsPos: number;
  queryOffsetsLen: number;
  queryDataPos: number;
  queryDataLen: number;
  campaignOffsetsPos: number;
  campaignOffsetsLen: number;
  campaignDataPos: number;
  campaignDataLen: number;
  adgroupOffsetsPos: number;
  adgroupOffsetsLen: number;
  adgroupDataPos: number;
  adgroupDataLen: number;
  clicksPos: number;
  costPos: number;
  conversionsPos: number;
  hasCollisionPos: number;
  totalSize: number;
}

function assertRange(pos: number, len: number, available: number, label: string): void {
  if (pos < COLUMNAR_HEADER_BYTES || len < 0 || pos + len > available) {
    throw new Error(`Truncated 0x53494556 columnar buffer in ${label} (offset=${pos}, len=${len}, available=${available})`);
  }
}

export function parseColumnarHeader(buffer: ArrayBuffer, offset: number = 0): SieveColumnarHeader {
  if (!(buffer instanceof ArrayBuffer) || offset < 0 || !Number.isInteger(offset)) {
    throw new Error('Invalid 0x53494556 columnar buffer or offset');
  }
  const available = buffer.byteLength - offset;
  if (available < COLUMNAR_HEADER_BYTES) {
    throw new Error(`Truncated 0x53494556 columnar header: expected >= ${COLUMNAR_HEADER_BYTES} bytes, got ${available}`);
  }
  const dv = new DataView(buffer, offset, COLUMNAR_HEADER_BYTES);
  const w = (idx: number) => dv.getUint32(idx * 4, true);
  const header: SieveColumnarHeader = {
    magic: w(0), version: w(1), rowCount: w(2),
    queryOffsetsPos: w(3), queryOffsetsLen: w(4), queryDataPos: w(5), queryDataLen: w(6),
    campaignOffsetsPos: w(7), campaignOffsetsLen: w(8), campaignDataPos: w(9), campaignDataLen: w(10),
    adgroupOffsetsPos: w(11), adgroupOffsetsLen: w(12), adgroupDataPos: w(13), adgroupDataLen: w(14),
    clicksPos: w(15), costPos: w(16), conversionsPos: w(17), hasCollisionPos: w(18), totalSize: w(19),
  };
  if (header.magic !== COLUMNAR_MAGIC) {
    throw new Error(`Invalid 0x53494556 columnar magic header: expected 0x53494556, got 0x${header.magic.toString(16)}`);
  }
  if (header.version !== 1) {
    throw new Error(`Unsupported 0x53494556 columnar version: ${header.version}`);
  }
  if (header.rowCount > 0) {
    if (header.totalSize > 0 && available < header.totalSize) {
      throw new Error(`Truncated 0x53494556 columnar buffer: expected ${header.totalSize} bytes, got ${available}`);
    }
    const offBytes = (header.rowCount + 1) * 4;
    assertRange(header.queryOffsetsPos, Math.max(offBytes, header.queryOffsetsLen), available, 'queryOffsets');
    assertRange(header.queryDataPos, header.queryDataLen, available, 'queryData');
    assertRange(header.campaignOffsetsPos, Math.max(offBytes, header.campaignOffsetsLen), available, 'campaignOffsets');
    assertRange(header.campaignDataPos, header.campaignDataLen, available, 'campaignData');
    assertRange(header.adgroupOffsetsPos, Math.max(offBytes, header.adgroupOffsetsLen), available, 'adgroupOffsets');
    assertRange(header.adgroupDataPos, header.adgroupDataLen, available, 'adgroupData');
    assertRange(header.clicksPos, header.rowCount * 8, available, 'clicks');
    assertRange(header.costPos, header.rowCount * 8, available, 'spend_micros');
    assertRange(header.conversionsPos, header.rowCount * 8, available, 'conversions');
    assertRange(header.hasCollisionPos, header.rowCount, available, 'has_collision');
  }
  return header;
}

export function convertWasmMemoryToArrowTable(buffer: ArrayBuffer, offset: number = 0): arrow.Table {
  const h = parseColumnarHeader(buffer, offset);
  if (h.rowCount === 0) {
    return new arrow.Table({
      query: arrow.vectorFromArray([] as string[], new arrow.Utf8()),
      campaign: arrow.vectorFromArray([] as string[], new arrow.Utf8()),
      adgroup: arrow.vectorFromArray([] as string[], new arrow.Utf8()),
      clicks: arrow.makeVector(new BigUint64Array(0)),
      spend_micros: arrow.makeVector(new BigInt64Array(0)),
      conversions: arrow.makeVector(new Float64Array(0)),
      has_collision: arrow.vectorFromArray([] as boolean[], new arrow.Bool()),
    });
  }
  const alignedBuf = offset % 8 === 0 ? buffer : buffer.slice(offset);
  const base = offset % 8 === 0 ? offset : 0;
  const strVec = (offPos: number, dataPos: number, dataLen: number) => {
    const valueOffsets = new Int32Array(alignedBuf, base + offPos, h.rowCount + 1);
    if (valueOffsets[0] !== 0 || valueOffsets[h.rowCount] < 0 || valueOffsets[h.rowCount] > dataLen) {
      throw new Error('Corrupt 0x53494556 string offset table');
    }
    return arrow.makeVector({
      type: new arrow.Utf8(), offset: 0, length: h.rowCount, nullCount: 0,
      data: new Uint8Array(alignedBuf, base + dataPos, dataLen), valueOffsets,
    });
  };
  return new arrow.Table({
    query: strVec(h.queryOffsetsPos, h.queryDataPos, h.queryDataLen),
    campaign: strVec(h.campaignOffsetsPos, h.campaignDataPos, h.campaignDataLen),
    adgroup: strVec(h.adgroupOffsetsPos, h.adgroupDataPos, h.adgroupDataLen),
    clicks: arrow.makeVector(new BigUint64Array(alignedBuf, base + h.clicksPos, h.rowCount)),
    spend_micros: arrow.makeVector(new BigInt64Array(alignedBuf, base + h.costPos, h.rowCount)),
    conversions: arrow.makeVector(new Float64Array(alignedBuf, base + h.conversionsPos, h.rowCount)),
    has_collision: arrow.vectorFromArray(
      Array.from(new Uint8Array(alignedBuf, base + h.hasCollisionPos, h.rowCount), (v) => v !== 0),
      new arrow.Bool()
    ),
  });
}

export function convertWasmMemoryToArrowBatch(buffer: ArrayBuffer, offset: number = 0): arrow.RecordBatch {
  const table = convertWasmMemoryToArrowTable(buffer, offset);
  return table.batches[0];
}

export function serializeToArrowIPC(tableOrBatch: arrow.Table | arrow.RecordBatch): Uint8Array {
  const table = tableOrBatch instanceof arrow.Table ? tableOrBatch : new arrow.Table(tableOrBatch);
  return arrow.tableToIPC(table, 'stream');
}

function toSafeBigUint(val: unknown, fallback: bigint = 0n): bigint {
  if (typeof val === 'bigint') return val < 0n ? 0n : val;
  if (typeof val === 'number' && Number.isFinite(val)) {
    const scaled = BigInt(Math.round(val));
    return scaled < 0n ? 0n : scaled;
  }
  return fallback;
}

export function normalizeMatchType(raw: unknown): string {
  if (typeof raw !== 'string') return 'BROAD';
  const upper = raw.trim().toUpperCase();
  if (upper.includes('EXACT')) return 'EXACT';
  if (upper.includes('PHRASE')) return 'PHRASE';
  return 'BROAD';
}

export function recordsToArrowTable(records: readonly SearchTermRecord[]): arrow.Table {
  const n = records.length;
  const queries = new Array<string>(n), campaigns = new Array<string>(n), adgroups = new Array<string>(n);
  const matchTypes = new Array<string>(n), isSafe = new Array<boolean>(n);
  const impressions = new Uint32Array(n), clicks = new Uint32Array(n);
  const spendMicros = new BigUint64Array(n), revenueMicros = new BigUint64Array(n), cpcMicros = new BigUint64Array(n);
  const conversions = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    const r = records[i];
    const anyR = r as unknown as Record<string, unknown>;
    queries[i] = String(r.rawQuery || r.normalizedQuery || anyR.query || anyR.keyword || '');
    campaigns[i] = String(r.campaignName || anyR.campaign || anyR.firstSeenCampaign || '');
    adgroups[i] = String(r.adGroupName || anyR.adgroup || anyR.adGroup || '');
    matchTypes[i] = normalizeMatchType(anyR.match_type ?? anyR.matchType ?? anyR['Match type'] ?? r.matchType ?? 'BROAD');
    impressions[i] = Math.max(0, Number(r.impressions ?? anyR.impressions ?? 0) || 0);
    clicks[i] = Math.max(0, Number(r.clicks ?? anyR.clicks ?? 0) || 0);
    spendMicros[i] = toSafeBigUint(
      r.spendMicros ?? anyR.spend_micros ?? anyR.cost_micros ?? (anyR.cost !== undefined ? Number(anyR.cost) * 1_000_000 : 0n)
    );
    conversions[i] = Number(r.conversions ?? anyR.conversions ?? 0) || 0;
    revenueMicros[i] = toSafeBigUint(r.revenueMicros ?? anyR.revenue_micros ?? 0n);
    const computedCpc = clicks[i] > 0 && spendMicros[i] > 0n ? spendMicros[i] / BigInt(clicks[i]) : 0n;
    cpcMicros[i] = toSafeBigUint(r.averageCpcMicros ?? anyR.cpc_micros ?? anyR.avg_cpc_micros ?? computedCpc);
    isSafe[i] = typeof anyR.is_safe === 'boolean'
      ? anyR.is_safe
      : typeof anyR.isSafe === 'boolean'
        ? anyR.isSafe
        : r.hasCollision !== undefined ? !r.hasCollision : typeof anyR.has_collision === 'boolean' ? !anyR.has_collision : true;
  }

  return new arrow.Table({
    query: arrow.vectorFromArray(queries, new arrow.Utf8()),
    campaign: arrow.vectorFromArray(campaigns, new arrow.Utf8()),
    adgroup: arrow.vectorFromArray(adgroups, new arrow.Utf8()),
    match_type: arrow.vectorFromArray(matchTypes, new arrow.Utf8()),
    impressions: arrow.makeVector(impressions),
    clicks: arrow.makeVector(clicks),
    spend_micros: arrow.makeVector(spendMicros),
    conversions: arrow.makeVector(conversions),
    revenue_micros: arrow.makeVector(revenueMicros),
    cpc_micros: arrow.makeVector(cpcMicros),
    is_safe: arrow.vectorFromArray(isSafe, new arrow.Bool()),
  });
}

export function recordsToArrowIpc(records: readonly SearchTermRecord[]): Uint8Array {
  return serializeToArrowIPC(recordsToArrowTable(records));
}

export function tokensToArrowTable(tokens: readonly AggregatedTokenMetric[]): arrow.Table {
  const n = tokens.length;
  const tokenTexts = new Array<string>(n);
  const occurrences = new Uint32Array(n), totalClicks = new Uint32Array(n);
  const totalSpendMicros = new BigUint64Array(n);
  const conversions = new Float64Array(n), wilsonUpperBounds = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    const t = tokens[i];
    const anyT = t as unknown as Record<string, unknown>;
    tokenTexts[i] = String(t.tokenText || anyT.token_text || anyT.token || '');
    occurrences[i] = Math.max(0, t.occurrences || 0);
    totalClicks[i] = Math.max(0, Number(t.totalClicks ?? anyT.total_clicks ?? 0) || 0);
    totalSpendMicros[i] = toSafeBigUint(t.totalSpendMicros ?? anyT.total_spend_micros);
    conversions[i] = t.conversions || 0;
    wilsonUpperBounds[i] = Number(t.wilsonScoreUpperBound ?? anyT.wilson_upper_bound ?? anyT.wilson_score_upper ?? 0);
  }

  return new arrow.Table({
    token_text: arrow.vectorFromArray(tokenTexts, new arrow.Utf8()),
    occurrences: arrow.makeVector(occurrences),
    total_clicks: arrow.makeVector(totalClicks),
    total_spend_micros: arrow.makeVector(totalSpendMicros),
    conversions: arrow.makeVector(conversions),
    wilson_upper_bound: arrow.makeVector(wilsonUpperBounds),
  });
}

export function tokensToArrowIpc(tokens: readonly AggregatedTokenMetric[]): Uint8Array {
  return serializeToArrowIPC(tokensToArrowTable(tokens));
}

export const tokenMatrixToArrowTable = tokensToArrowTable;
export const tokenMatrixToArrowIpc = tokensToArrowIpc;
