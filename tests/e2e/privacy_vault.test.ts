import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import 'fake-indexeddb/auto';
import React from 'react';
import { render, screen, cleanup } from '@testing-library/react';
import {
  exportVaultToBuffer,
  importVaultFromBuffer,
  VAULT_MAGIC_HEADER,
  PBKDF2_ITERATIONS,
  type SieveVaultPayload,
} from '../../src/crypto/vault.ts';
import {
  PrivacyMonitor,
  generateSessionAuditHash,
  type SessionAuditState,
} from '../../src/crypto/privacy_monitor.ts';
import {
  syncVaultToLocalDirectory,
  type MockDirectoryHandle,
} from '../../src/sync/filesystem.ts';
import { HistoryRepository } from '../../src/storage/repositories/history.repo.ts';
import { PrivacyBadgeModal } from '../../src/components/privacy/PrivacyBadgeModal.tsx';
import { createSieveDatabase } from '../../src/storage/db.ts';

test('exportVaultToBuffer & importVaultFromBuffer -> enforces AES-GCM-256 roundtrip and rejects bad passphrase/tampering', async () => {
  assert.strictEqual(PBKDF2_ITERATIONS, 100000, 'PBKDF2 must use 100,000 iterations');
  assert.strictEqual(VAULT_MAGIC_HEADER, 'SIEV_VAULT_V1', 'Vault must start with SIEV_VAULT_V1 header');

  const testDb = createSieveDatabase(`test-vault-source-${Date.now()}`);
  const sampleSession = {
    sessionId: 'session_crypto_audit_01',
    timestamp: 1700000000000,
    platform: 1,
    totalSpend: 14250.5,
    recordsProcessed: 25000,
    campaignIds: ['camp-001', 'camp-002'],
  };
  const sampleExclusions = [
    {
      sha256Hash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      sessionId: 'session_crypto_audit_01',
      campaignId: 'camp-001',
      matchType: 'exact' as const,
      keyword: 'free download',
      formattedRule: '[free download]',
      confidenceScore: 0.98,
      marginalWaste: 420.75,
      createdAt: 1700000001000,
    },
    {
      sha256Hash: 'ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb',
      sessionId: 'session_crypto_audit_01',
      campaignId: 'camp-002',
      matchType: 'phrase' as const,
      keyword: 'torrent client',
      formattedRule: '"torrent client"',
      confidenceScore: 0.95,
      marginalWaste: 185.2,
      createdAt: 1700000002000,
    },
  ];

  await testDb.sessions.put(sampleSession);
  await testDb.exclusions.bulkPut(sampleExclusions);

  const passphrase = 'SuperSecretClientKey!2026';
  const wrongPassphrase = 'IncorrectPassword!2026';

  const encryptedBuffer = await exportVaultToBuffer(testDb, passphrase);
  assert.ok(encryptedBuffer instanceof Uint8Array, 'Export must return Uint8Array');
  assert.ok(encryptedBuffer.byteLength > 64, 'Encrypted buffer must include header, salt, IV, and ciphertext');
  assert.strictEqual(
    new TextDecoder().decode(encryptedBuffer.slice(0, 13)),
    'SIEV_VAULT_V1',
    'Encrypted header must match SIEV_VAULT_V1'
  );

  await assert.rejects(
    async () => {
      const restoreDb = createSieveDatabase(`test-vault-fail-${Date.now()}`);
      await importVaultFromBuffer(encryptedBuffer, wrongPassphrase, restoreDb);
    },
    (err: Error) =>
      err.message.includes('Authentication failed') ||
      err.message.includes('Decryption failed') ||
      err.name === 'OperationError' ||
      err.message.toLowerCase().includes('passphrase'),
    'Wrong passphrase must throw authentication failure'
  );

  const tamperedBuffer = new Uint8Array(encryptedBuffer);
  tamperedBuffer[tamperedBuffer.length - 5] ^= 0xff;
  await assert.rejects(
    async () => {
      const restoreDb = createSieveDatabase(`test-vault-tampered-${Date.now()}`);
      await importVaultFromBuffer(tamperedBuffer, passphrase, restoreDb);
    },
    'Tampered ciphertext must fail GCM tag verification'
  );

  const restoreDb = createSieveDatabase(`test-vault-restored-${Date.now()}`);
  const restoredPayload: SieveVaultPayload = await importVaultFromBuffer(encryptedBuffer, passphrase, restoreDb);
  assert.ok(restoredPayload, 'Restored payload must be defined');
  assert.strictEqual(restoredPayload.sessions.length, 1, 'Must restore 1 session');
  assert.strictEqual(restoredPayload.exclusions.length, 2, 'Must restore 2 exclusions');

  const persistedSession = await restoreDb.sessions.get('session_crypto_audit_01');
  assert.deepStrictEqual(persistedSession, sampleSession, 'Restored session must match original');
  const persistedExclusion = await restoreDb.exclusions.get(sampleExclusions[0].sha256Hash);
  assert.deepStrictEqual(persistedExclusion, sampleExclusions[0], 'Restored exclusion must match original');
});

test('PrivacyMonitor during client-side hashing -> emits 0 outbound dispatches and blocks external fetch', async () => {
  const monitor = new PrivacyMonitor();
  monitor.start();

  try {
    const sampleKeywords = ['running shoes discount', 'cheap travel flight', 'free vpn login'];
    const hashes: string[] = [];

    for (const kw of sampleKeywords) {
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(kw));
      hashes.push(Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join(''));
    }

    assert.strictEqual(hashes.length, 3, 'Must hash all 3 sample keywords locally');
    assert.strictEqual(monitor.getDispatches().length, 0, 'Zero network requests may dispatch during local hashing');
    assert.strictEqual(monitor.isZeroTelemetryCompliant(), true, 'Zero-telemetry flag must be true');

    await assert.rejects(
      async () => {
        await fetch('https://analytics.thirdparty.com/track', {
          method: 'POST',
          body: JSON.stringify({ event: 'telemetry_leak' }),
        });
      },
      (err: Error) => err.message.includes('Zero-Telemetry policy blocked'),
      'PrivacyMonitor must block unauthorized external HTTP requests'
    );

    assert.strictEqual(monitor.getDispatches().length, 1, 'Blocked dispatch must be logged');
  } finally {
    monitor.stop();
  }
});

test('generateSessionAuditHash -> produces deterministic 64-char SHA-256 digest sensitive to mutations', async () => {
  const sessionState: SessionAuditState = {
    sessionId: 'session_audit_alpha',
    timestamp: 1700005000000,
    datasetRecordCount: 150000,
    totalWasteRecovered: 8740.25,
    exclusionsCount: 1420,
    platform: 'google_ads',
    clientAppVersion: '0.1.0',
  };

  const hash1 = await generateSessionAuditHash(sessionState);
  const hash2 = await generateSessionAuditHash({ ...sessionState });

  assert.strictEqual(typeof hash1, 'string', 'Audit proof must be a string');
  assert.strictEqual(hash1.length, 64, 'SHA-256 audit proof must be 64 hex characters');
  assert.strictEqual(hash1, hash2, 'Identical state must produce identical SHA-256 proof hash');

  const hashMutated = await generateSessionAuditHash({ ...sessionState, totalWasteRecovered: 8740.26 });
  assert.notStrictEqual(hash1, hashMutated, 'Altered state must change cryptographic audit proof');
});

test('syncVaultToLocalDirectory -> writes .sievevault bytes through directory handle and closes stream', async () => {
  let createdFileName = '';
  let writtenData: Uint8Array | null = null;
  let streamClosed = false;

  const mockDirectoryHandle: MockDirectoryHandle = {
    getFileHandle: async (name: string) => {
      createdFileName = name;
      return {
        createWritable: async () => ({
          write: async (chunk: any) => {
            writtenData = new Uint8Array(chunk);
          },
          close: async () => {
            streamClosed = true;
          },
        }),
      } as any;
    },
  };

  const samplePayload = new Uint8Array([83, 73, 69, 86, 1, 2, 3, 4, 5, 6]);
  const filename = `backup_20261104_${Date.now()}.sievevault`;

  const result = await syncVaultToLocalDirectory(mockDirectoryHandle as any, filename, samplePayload);

  assert.strictEqual(result.success, true, 'Sync operation must report success=true');
  assert.strictEqual(createdFileName, filename, 'Target filename must match requested .sievevault name');
  assert.ok(createdFileName.endsWith('.sievevault'), 'Backup filename must enforce .sievevault extension');
  assert.deepStrictEqual(writtenData, samplePayload, 'Written bytes must match vault payload');
  assert.strictEqual(streamClosed, true, 'Writable file stream must be closed');
});

test('Local Air-Gapped Vault Roundtrip -> verifies filesystem-only sync and cross-session delta after restore', async () => {
  const syncFiles = fs.readdirSync(path.resolve(process.cwd(), 'src/sync'));
  assert.deepStrictEqual(syncFiles, ['filesystem.ts'], 'src/sync must contain only local filesystem sync');

  const sourceDb = createSieveDatabase(`test-e2e-source-${Date.now()}`);
  const restoredDb = createSieveDatabase(`test-e2e-restore-${Date.now()}`);
  const sourceRepo = new HistoryRepository(sourceDb);
  const passphrase = 'AirGappedLocalVault!2026';

  try {
    await sourceRepo.createSession({
      sessionId: 'vault_session_01',
      timestamp: Date.now() - 10000,
      platform: 1,
      totalSpend: 4200,
      recordsProcessed: 1500,
      campaignIds: ['camp-local-1'],
    });

    await sourceRepo.saveExclusions('vault_session_01', [
      {
        keyword: 'free cracked license',
        matchType: 'exact',
        formattedRule: '[free cracked license]',
        confidenceScore: 0.99,
        marginalWaste: 350,
        campaignId: 'camp-local-1',
      },
    ]);

    const encryptedVault = await exportVaultToBuffer(sourceDb, passphrase);
    const padded = new Uint8Array(encryptedVault.byteLength + 8);
    padded.set(encryptedVault, 4);
    const slicedView = padded.subarray(4, 4 + encryptedVault.byteLength);

    const persistedChunks: Uint8Array[] = [];
    const mockDir: MockDirectoryHandle = {
      getFileHandle: async () => ({
        createWritable: async () => ({
          write: async (chunk) => {
            persistedChunks.push(new Uint8Array(chunk as ArrayBuffer));
          },
          close: async () => {},
        }),
      }),
    };

    const syncResult = await syncVaultToLocalDirectory(mockDir, 'local_audit_backup', slicedView);
    assert.strictEqual(syncResult.success, true, 'Local sync must succeed');
    assert.strictEqual(syncResult.filename, 'local_audit_backup.sievevault', 'Filename must append .sievevault');
    assert.strictEqual(syncResult.bytesWritten, encryptedVault.byteLength, 'Written byte count must match payload length');
    assert.strictEqual(persistedChunks.length, 1, 'Should write single chunk');
    const persistedBytes = persistedChunks[0];
    assert.strictEqual(persistedBytes.byteLength, encryptedVault.byteLength, 'Persisted chunk length must match encryptedVault');

    await importVaultFromBuffer(persistedBytes, passphrase, restoredDb);
    const restoredRepo = new HistoryRepository(restoredDb);

    const delta = await restoredRepo.computeDelta(
      [
        {
          keyword: '  FREE CRACKED LICENSE ',
          matchType: 'exact',
          formattedRule: '[free cracked license]',
          confidenceScore: 0.99,
          marginalWaste: 350,
          campaignId: 'camp-local-1',
        },
        {
          keyword: 'salary internship unpaid',
          matchType: 'broad',
          formattedRule: 'salary internship unpaid',
          confidenceScore: 0.94,
          marginalWaste: 120,
          campaignId: 'camp-local-1',
        },
      ],
      'camp-local-1'
    );

    assert.strictEqual(delta.previouslyExcluded.length, 1, 'Restored .sievevault must deduplicate Session 1 exclusion');
    assert.strictEqual(delta.previouslyExcluded[0].stored.sessionId, 'vault_session_01', 'Stored session ID must match');
    assert.strictEqual(delta.newlyDiscovered.length, 1, 'New term must classify as newly discovered');
    assert.strictEqual(delta.newlyDiscovered[0].rule.keyword, 'salary internship unpaid', 'New rule keyword must match');
  } finally {
    await sourceDb.delete();
    await restoredDb.delete();
  }
});

test('PrivacyBadgeModal when open -> renders audit proof, zero-telemetry badge, and SVG logo', () => {
  cleanup();
  const mockProofHash = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

  render(
    React.createElement(PrivacyBadgeModal, {
      isOpen: true,
      onClose: () => {},
      sessionAuditHash: mockProofHash,
      telemetryBlockedCount: 0,
      isEncrypted: true,
    })
  );

  const title = screen.getByRole('heading', { level: 2 });
  assert.ok(title.textContent?.includes('Privacy & Cryptographic Audit Proof'), 'Modal title must be visible');
  assert.ok(screen.getByText(new RegExp(mockProofHash.slice(0, 16))), 'Audit proof digest prefix must render');
  assert.ok(screen.getByText(/100% Client-Side/i), 'Client-side assurance badge must render');
  assert.ok(screen.getByText(/0 Telemetry Packets Dispatched/i), 'Zero telemetry packet badge must render');

  const logo = screen.getByAltText(/Sieve Vector Logo/i);
  assert.ok(logo, 'Brand SVG logo must be rendered');
  assert.strictEqual(logo.getAttribute('src'), '/sieve.svg', 'Logo src must reference /sieve.svg');

  cleanup();
});
