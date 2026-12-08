/**
 * IndexedDB Storage & Cross-Session Deduplication Tests
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import { createSieveDatabase } from '../../src/storage/db.ts';
import { HistoryRepository, computeKeywordHash, type CandidateNegativeRule } from '../../src/storage/repositories/history.repo.ts';
import { PlatformSchema } from '../../src/workers/protocol.ts';

test('computeKeywordHash -> produces 64-char SHA-256 invariant to case/whitespace and distinct across match types & scopes', async () => {
  const hash1 = await computeKeywordHash('cheap running shoes', 'exact', 'camp-alpha');
  const hash2 = await computeKeywordHash('  CHEAP RUNNING SHOES  ', 'exact', 'camp-alpha');
  const hashDiffMatch = await computeKeywordHash('cheap running shoes', 'broad', 'camp-alpha');
  const hashDiffScope = await computeKeywordHash('cheap running shoes', 'exact', 'camp-beta');

  assert.strictEqual(hash1.length, 64, 'SHA-256 hex digest must be 64 characters');
  assert.strictEqual(hash1, hash2, 'Trimming and casing must normalize to identical SHA-256');
  assert.notStrictEqual(hash1, hashDiffMatch, 'Match type change must alter SHA-256');
  assert.notStrictEqual(hash1, hashDiffScope, 'Campaign scope change must alter SHA-256');
});

test('HistoryRepository session and exclusion persistence -> stores and queries records by session, hash, and campaign', async () => {
  const db = createSieveDatabase(`test-db-${Date.now()}`);
  const repo = new HistoryRepository(db);
  try {
    const sessionId = `session-${Date.now()}`;
    const campaignId = 'Campaign_Generic_Search_US';
    await repo.createSession({ sessionId, timestamp: Date.now(), platform: PlatformSchema.GoogleAds, totalSpend: 1542.5, recordsProcessed: 12500, campaignIds: [campaignId, 'Campaign_Brand_Exact'] });

    const retrieved = await repo.getSession(sessionId);
    assert.deepEqual({ id: retrieved?.sessionId, rec: retrieved?.recordsProcessed, camps: retrieved?.campaignIds }, { id: sessionId, rec: 12500, camps: [campaignId, 'Campaign_Brand_Exact'] }, 'Retrieved session must match persisted metadata');

    const saved = await repo.saveExclusions(sessionId, [
      { keyword: 'free download', matchType: 'broad', formattedRule: 'free download', confidenceScore: 0.98, marginalWaste: 145.2, campaignId },
      { keyword: 'cheap sneakers', matchType: 'exact', formattedRule: '[cheap sneakers]', confidenceScore: 0.95, marginalWaste: 82.5, campaignId },
    ]);
    assert.strictEqual(saved.length, 2, 'Must persist 2 exclusions');
    assert.strictEqual((await repo.getExclusionByHash(saved[0].sha256Hash))?.keyword, 'free download', 'Must look up exclusion by SHA-256 hash');
    assert.strictEqual((await repo.getExclusionsByCampaign(campaignId)).length, 2, 'Must retrieve both exclusions for campaign');
  } finally {
    await db.delete();
  }
});

test('HistoryRepository computeDelta against historical session -> separates previously excluded vs newly discovered rules', async () => {
  const db = createSieveDatabase(`test-delta-db-${Date.now()}`);
  const repo = new HistoryRepository(db);
  try {
    const campaignId = 'Campaign_Apparel_Search';
    await repo.createSession({ sessionId: 'session-historical-001', timestamp: Date.now() - 86400000, platform: PlatformSchema.GoogleAds, totalSpend: 5000, recordsProcessed: 50000, campaignIds: [campaignId] });
    await repo.saveExclusions('session-historical-001', [
      { keyword: 'free shipping coupon', matchType: 'exact', formattedRule: '[free shipping coupon]', confidenceScore: 0.99, marginalWaste: 210, campaignId },
      { keyword: 'job application', matchType: 'broad', formattedRule: 'job application', confidenceScore: 0.97, marginalWaste: 95, campaignId },
      { keyword: 'torrent download', matchType: 'broad', formattedRule: 'torrent download', confidenceScore: 0.99, marginalWaste: 320, campaignId },
      { keyword: 'wholesale suppliers', matchType: 'phrase', formattedRule: '"wholesale suppliers"', confidenceScore: 0.91, marginalWaste: 110, campaignId },
      { keyword: 'counterfeit replicas', matchType: 'exact', formattedRule: '[counterfeit replicas]', confidenceScore: 0.99, marginalWaste: 450, campaignId },
    ]);

    const delta = await repo.computeDelta([
      { keyword: 'free shipping coupon', matchType: 'exact', formattedRule: '[free shipping coupon]', confidenceScore: 0.99, marginalWaste: 210, campaignId },
      { keyword: 'torrent download', matchType: 'broad', formattedRule: 'torrent download', confidenceScore: 0.99, marginalWaste: 320, campaignId },
      { keyword: 'counterfeit replicas', matchType: 'exact', formattedRule: '[counterfeit replicas]', confidenceScore: 0.99, marginalWaste: 450, campaignId },
      { keyword: 'broken zipper repair', matchType: 'broad', formattedRule: 'broken zipper repair', confidenceScore: 0.94, marginalWaste: 65, campaignId },
      { keyword: 'used second hand garments', matchType: 'exact', formattedRule: '[used second hand garments]', confidenceScore: 0.92, marginalWaste: 78, campaignId },
    ], campaignId);

    assert.deepEqual(
      delta.previouslyExcluded.map((e) => e.rule.keyword),
      ['free shipping coupon', 'torrent download', 'counterfeit replicas'],
      'Previously excluded list must match historical exclusions'
    );
    assert.deepEqual(
      delta.newlyDiscovered.map((e) => e.rule.keyword),
      ['broken zipper repair', 'used second hand garments'],
      'Newly discovered list must isolate net-new candidates'
    );
  } finally {
    await db.delete();
  }
});

test('HistoryRepository serializeAndCommitHashes for 100,000 hashes -> packs exact 3.2MB binary buffer', async () => {
  const db = createSieveDatabase(`bench-100k-db-${Date.now()}`);
  const repo = new HistoryRepository(db);
  try {
    const count = 100_000;
    const sampleHash = '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08';
    const hashes = new Array<string>(count).fill(sampleHash);
    await repo.serializeAndCommitHashes('session-warmup', [sampleHash]);
    const { durationMs, bytesWritten } = await repo.serializeAndCommitHashes('session-bench-100k', hashes);
    assert.strictEqual(bytesWritten, count * 32, 'Must pack 100,000 * 32 = 3,200,000 bytes');
    assert.ok(durationMs > 0, 'Serialization duration must be recorded');
  } finally {
    await db.delete();
  }
});

test('HistoryRepository cross-session computeDelta -> resolves scope.campaign, deduplicates intra-batch, and handles empty input', async () => {
  const db = createSieveDatabase(`test-cross-session-dedup-${Date.now()}`);
  const repo1 = new HistoryRepository(db);
  try {
    await repo1.createSession({ sessionId: 'session-1', timestamp: Date.now() - 60000, platform: PlatformSchema.GoogleAds, totalSpend: 1200, recordsProcessed: 500, campaignIds: ['camp-scoped-1'] });
    await repo1.saveExclusions('session-1', [{ keyword: 'free trial crack', matchType: 'exact', formattedRule: '[free trial crack]', confidenceScore: 0.99, marginalWaste: 300, scope: { campaign: 'camp-scoped-1' } }]);

    const repo2 = new HistoryRepository(db);
    const delta = await repo2.computeDelta([
      { keyword: '  FREE TRIAL CRACK  ', matchType: 'exact', formattedRule: '[FREE TRIAL CRACK]', confidenceScore: 0.99, marginalWaste: 300, scope: { campaign: 'camp-scoped-1' } },
      { keyword: 'cheap knockoff boots', matchType: 'broad', formattedRule: 'cheap knockoff boots', confidenceScore: 0.92, marginalWaste: 85, scope: { campaign: 'camp-scoped-1' } },
      { keyword: '  CHEAP KNOCKOFF BOOTS ', matchType: 'broad', formattedRule: 'cheap knockoff boots', confidenceScore: 0.92, marginalWaste: 85, scope: { campaign: 'camp-scoped-1' } },
    ] as CandidateNegativeRule[]);

    assert.strictEqual(delta.previouslyExcluded[0]?.stored.sessionId, 'session-1', 'Must match Session 1 rule via scope.campaign');
    assert.strictEqual(delta.newlyDiscovered.length, 1, 'Must deduplicate intra-batch normalized clones');
    assert.strictEqual(delta.newlyDiscovered[0]?.rule.keyword, 'cheap knockoff boots', 'Deduplicated rule must retain first candidate');

    const empty = await repo2.computeDelta([]);
    assert.deepEqual({ prev: empty.previouslyExcluded.length, next: empty.newlyDiscovered.length }, { prev: 0, next: 0 }, 'Empty candidates must return empty delta');
  } finally {
    await db.delete();
  }
});
