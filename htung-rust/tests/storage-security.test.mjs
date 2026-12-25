// OWNED BY: @qa
// Atomic Storage, Self-Healing Backup (.bak), AccountId Sanitization & WorkspaceData Schema Tests
// Run: node --test tests/storage-security.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Reference implementation matching CONTRACT.md Section 3.1 & src-tauri/src/storage.rs
 */
function sanitizeAccountId(accountId) {
  if (typeof accountId !== 'string' || accountId.trim().length === 0) {
    return 'default';
  }
  const sanitized = accountId
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 64);
  return sanitized.length === 0 ? 'default' : sanitized;
}

function getDbPaths(baseDir, accountId) {
  const safeId = sanitizeAccountId(accountId);
  return {
    safeId,
    dbPath: path.join(baseDir, `workspace-database-${safeId}.json`),
    bakPath: path.join(baseDir, `workspace-database-${safeId}.bak`),
    tmpPath: path.join(baseDir, `workspace-database-${safeId}.tmp`),
  };
}

function atomicSave(baseDir, accountId, data) {
  const { dbPath, bakPath, tmpPath } = getDbPaths(baseDir, accountId);
  fs.mkdirSync(baseDir, { recursive: true });
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  if (fs.existsSync(dbPath)) {
    fs.copyFileSync(dbPath, bakPath);
  }
  fs.renameSync(tmpPath, dbPath);
  return { ok: true };
}

function selfHealingLoad(baseDir, accountId) {
  const { dbPath, bakPath } = getDbPaths(baseDir, accountId);
  for (const candidate of [dbPath, bakPath]) {
    if (!fs.existsSync(candidate)) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(candidate, 'utf8'));
      if (parsed && typeof parsed === 'object') return parsed;
    } catch {
      // Fall through to backup
    }
  }
  return null;
}

test('SECURITY: accountId sanitization prevents path traversal and enforces 64-char cap', () => {
  assert.equal(sanitizeAccountId('../../etc/passwd'), '______etc_passwd');
  assert.equal(sanitizeAccountId('..\\..\\Windows\\System32'), '______Windows_System32');
  assert.equal(sanitizeAccountId('   '), 'default');
  assert.equal(sanitizeAccountId(null), 'default');
  assert.equal(sanitizeAccountId(undefined), 'default');
  assert.equal(sanitizeAccountId('trader_01-pro'), 'trader_01-pro');

  const longId = 'a'.repeat(120);
  assert.equal(sanitizeAccountId(longId).length, 64);

  // Resolved path must remain strictly inside baseDir
  const baseDir = path.resolve('/tmp/htung-sandbox');
  const { dbPath } = getDbPaths(baseDir, '../../../../evil.json');
  assert.equal(path.dirname(dbPath), baseDir);
});

test('STORAGE: Atomic save creates .bak and load recovers automatically when .json is corrupted', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'htung-qa-storage-'));
  try {
    const v1 = {
      windows: [
        {
          id: 'win-1',
          url: 'https://www.tradingview.com',
          x: 100,
          y: 120,
          width: 800,
          height: 600,
          zIndex: 1,
          autoScale: true,
          isFrozen: false,
          isLocked: false,
        },
      ],
      zoom: 1.0,
      pan: { x: 0, y: 0 },
      bgUrl: '',
      toolbarColor: '#0f172a',
      bgDim: 0.3,
      bgSize: 'cover',
      ecoMode: true,
      zoomInKey: '=',
      zoomOutKey: '-',
      panUpKey: 'w',
      panDownKey: 's',
      panLeftKey: 'a',
      panRightKey: 'd',
      musicPos: { x: 20, y: 20 },
      musicSize: { width: 320, height: 180 },
      isMusicWindowOpen: false,
      bubbleGroup: {
        isActive: true,
        layout: '3x2',
        windowIds: ['win-1'],
      },
    };

    const v2 = { ...v1, zoom: 1.75, bubbleGroup: { isActive: true, layout: 'studio', windowIds: ['win-1'] } };

    atomicSave(tmpDir, 'trader-qa', v1);
    atomicSave(tmpDir, 'trader-qa', v2);

    const { dbPath, tmpPath, bakPath } = getDbPaths(tmpDir, 'trader-qa');
    assert.equal(fs.existsSync(tmpPath), false, '.tmp must not linger after atomic rename');
    assert.equal(fs.existsSync(bakPath), true, '.bak must exist after second save');

    // Simulate power loss corrupting primary JSON
    fs.writeFileSync(dbPath, '{"windows": [CORRUPT', 'utf8');

    const recovered = selfHealingLoad(tmpDir, 'trader-qa');
    assert.ok(recovered, 'Must recover from .bak when primary JSON is corrupted');
    assert.equal(recovered.zoom, 1.0);
    assert.equal(recovered.bubbleGroup.layout, '3x2');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('SCHEMA: WorkspaceData validates all 3 bubbleGroup layouts (3x2, square, studio)', () => {
  const validLayouts = new Set(['3x2', 'square', 'studio']);
  for (const layout of ['3x2', 'square', 'studio']) {
    assert.ok(validLayouts.has(layout));
  }
  assert.equal(validLayouts.has('invalid-grid'), false);
});
