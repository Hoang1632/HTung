// REAL Unit Tests directly importing production src/core/storage/workspaceSchema.ts (P1-06)
// Run: node --test tests/workspace-schema.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeWorkspacePayload,
  pickNewestValidWorkspace,
  WORKSPACE_SCHEMA_VERSION,
} from '../src/core/storage/workspaceSchema.ts';

const DEFAULTS = {
  bgUrl: 'bg-default.jpg',
  screenWidth: 1366,
  screenHeight: 768,
};

test('P1-06: Empty workspace (windows: []) is preserved as a valid state and NEVER resets to preset or leaks Profile A', () => {
  const profileA = normalizeWorkspacePayload(
    {
      schemaVersion: WORKSPACE_SCHEMA_VERSION,
      revision: 5,
      updatedAt: 1000,
      windows: [
        { id: 'a-only', url: 'https://example.com', x: 100, y: 100, width: 600, height: 400, zIndex: 1, autoScale: true },
      ],
      zoom: 0.75,
      pan: { x: -200, y: -100 },
      bgUrl: 'bg-profile-a.jpg',
      bubbleGroup: { isActive: true, layout: 'studio', windowIds: ['a-only'] },
    },
    DEFAULTS
  );
  assert.equal(profileA.status, 'ok');
  if (profileA.status === 'ok') {
    assert.equal(profileA.data.windows.length, 1);
  }

  // Switch to Profile B with empty windows: []
  const profileB = normalizeWorkspacePayload(
    {
      schemaVersion: WORKSPACE_SCHEMA_VERSION,
      revision: 2,
      updatedAt: 2000,
      windows: [],
      zoom: 0.8,
    },
    DEFAULTS
  );
  assert.equal(profileB.status, 'ok');
  if (profileB.status === 'ok') {
    assert.deepEqual(profileB.data.windows, [], 'Empty windows array MUST remain empty');
    assert.equal(profileB.data.zoom, 0.8);
    assert.equal(profileB.data.bgUrl, 'bg-default.jpg', 'Must NOT inherit Profile A wallpaper');
    assert.equal(profileB.data.bubbleGroup?.isActive, false, 'Must NOT inherit Profile A bubble group');
    assert.deepEqual(profileB.data.bubbleGroup?.windowIds, []);
  }
});

test('P1-06: Missing data is empty while non-object JSON (array/string/number) is classified as corrupt', () => {
  assert.equal(pickNewestValidWorkspace(null, null, DEFAULTS).status, 'empty');
  assert.equal(pickNewestValidWorkspace(undefined, undefined, DEFAULTS).status, 'empty');
  assert.equal(normalizeWorkspacePayload([], DEFAULTS).status, 'corrupt');
  assert.equal(normalizeWorkspacePayload('corrupt string', DEFAULTS).status, 'corrupt');
  assert.equal(normalizeWorkspacePayload(12345, DEFAULTS).status, 'corrupt');
  assert.equal(pickNewestValidWorkspace([], null, DEFAULTS).status, 'corrupt');
});

test('P1-06: Malformed zoom/coords, invalid URLs, duplicate window IDs & dangling bubbleGroup IDs are safely sanitized without crash', () => {
  const res = normalizeWorkspacePayload(
    {
      zoom: 0,
      pan: { x: Number.NaN, y: 'bad' },
      windows: [
        { id: 'dup', url: 'https://example.com', x: 100, y: 200, width: 500, height: 400, zIndex: 1, autoScale: true },
        { id: 'dup', url: 'https://example.org', x: 300, y: 200, width: 500, height: 400, zIndex: 2, autoScale: true },
        { id: 'evil', url: 'javascript:alert(1)', x: 0, y: 0, width: 500, height: 400, zIndex: 3, autoScale: true },
        null,
        { id: 'broken-dims', url: 'https://tradingview.com', x: 'NaN', y: null, width: -50, height: 10, zIndex: 4 },
      ],
      bubbleGroup: {
        isActive: true,
        layout: 'invalid-layout',
        windowIds: ['dup', 'nonexistent-id'],
      },
    },
    DEFAULTS
  );

  assert.equal(res.status, 'ok');
  if (res.status === 'ok') {
    assert.equal(res.data.windows.length, 3);
    assert.equal(new Set(res.data.windows.map((w) => w.id)).size, 3);
    assert.ok(res.data.zoom >= 0.15 && res.data.zoom <= 3.0);
    assert.equal(Number.isFinite(res.data.pan.x), true);
    assert.equal(Number.isFinite(res.data.pan.y), true);
    const repaired = res.data.windows.find((w) => w.id === 'broken-dims');
    assert.ok(repaired && repaired.width >= 260 && repaired.height >= 180);
    assert.deepEqual(res.data.bubbleGroup?.windowIds, ['dup']);
    assert.equal(res.data.bubbleGroup?.layout, '3x2');
  }
});

test('P1-06: Reconciliation picks newest valid revision between localStorage and Rust DB (survives kill < 400ms)', () => {
  const olderDb = {
    schemaVersion: WORKSPACE_SCHEMA_VERSION,
    revision: 3,
    updatedAt: 10000,
    windows: [{ id: 'w1', url: 'https://example.com', x: 10, y: 10, width: 500, height: 400, zIndex: 1, autoScale: true }],
    zoom: 1.0,
  };
  const newerLocal = {
    schemaVersion: WORKSPACE_SCHEMA_VERSION,
    revision: 4,
    updatedAt: 10250,
    windows: [],
    zoom: 0.65,
  };

  const picked = pickNewestValidWorkspace(olderDb, newerLocal, DEFAULTS);
  assert.equal(picked.status, 'ok');
  if (picked.status === 'ok') {
    assert.equal(picked.source, 'local');
    assert.equal(picked.data.revision, 4);
    assert.deepEqual(picked.data.windows, []);
  }

  const pickedReverse = pickNewestValidWorkspace(newerLocal, olderDb, DEFAULTS);
  assert.equal(pickedReverse.status, 'ok');
  if (pickedReverse.status === 'ok') {
    assert.equal(pickedReverse.source, 'db');
    assert.equal(pickedReverse.data.revision, 4);
  }
});

test('R2-3: Backend Missing vs Corrupt vs IoError are strictly distinguished so read errors NEVER become empty preset', () => {
  // Missing everywhere -> empty
  assert.equal(pickNewestValidWorkspace({ status: 'missing' }, null, DEFAULTS).status, 'empty');

  // Backend corrupt + local missing -> corrupt with protectDisk=true (NEVER empty!)
  const corruptRes = pickNewestValidWorkspace(
    { status: 'corrupt', error: 'JSON parse error' },
    null,
    DEFAULTS
  );
  assert.equal(corruptRes.status, 'corrupt');
  if (corruptRes.status === 'corrupt') {
    assert.equal(corruptRes.protectDisk, true);
  }

  // Backend ioError + local missing -> ioError with protectDisk=true (NEVER empty!)
  const ioRes = pickNewestValidWorkspace(
    { status: 'ioError', error: 'Permission denied' },
    null,
    DEFAULTS
  );
  assert.equal(ioRes.status, 'ioError');
  if (ioRes.status === 'ioError') {
    assert.equal(ioRes.protectDisk, true);
  }

  // Backend corrupt + valid local recovery -> returns local data WITH protectDisk=true so corrupt disk file stays untouched!
  const localRecovery = pickNewestValidWorkspace(
    { status: 'corrupt', error: 'Primary & backup corrupt' },
    {
      schemaVersion: WORKSPACE_SCHEMA_VERSION,
      revision: 7,
      updatedAt: 50000,
      windows: [{ id: 'w-rec', url: 'https://example.com', x: 50, y: 60, width: 500, height: 400, zIndex: 1, autoScale: true }],
      zoom: 0.9,
    },
    DEFAULTS
  );
  assert.equal(localRecovery.status, 'ok');
  if (localRecovery.status === 'ok') {
    assert.equal(localRecovery.source, 'local');
    assert.equal(localRecovery.protectDisk, true);
    assert.equal(localRecovery.data.windows.length, 1);
  }

  // Backend valid envelope recovered from .bak vs newer local revision
  const wrappedValid = pickNewestValidWorkspace(
    {
      status: 'valid',
      recoveredFromBackup: true,
      warning: 'Recovered from .bak',
      data: {
        schemaVersion: WORKSPACE_SCHEMA_VERSION,
        revision: 2,
        updatedAt: 1000,
        windows: [],
        zoom: 1,
      },
    },
    {
      schemaVersion: WORKSPACE_SCHEMA_VERSION,
      revision: 5,
      updatedAt: 2000,
      windows: [],
      zoom: 0.8,
    },
    DEFAULTS
  );
  assert.equal(wrappedValid.status, 'ok');
  if (wrappedValid.status === 'ok') {
    assert.equal(wrappedValid.source, 'local');
    assert.equal(wrappedValid.protectDisk, false);
    assert.equal(wrappedValid.data.revision, 5);
  }
});
