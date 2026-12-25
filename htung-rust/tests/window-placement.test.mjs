// REAL Unit Tests directly importing production src/core/window/windowPlacement.ts (P0-01, P0-02, P1-11)
// Run: node --test tests/window-placement.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeFitViewport,
  computeFocusWindowViewport,
  createStableWindowId,
  DEFAULT_SAFE_INSETS,
  isWindowOffscreen,
  normalizeAndValidateUrl,
  placeNewWindow,
  windowToScreenRect,
} from '../src/core/window/windowPlacement.ts';

test('P0-01: Opening 8 windows at 42%, 55%, 100% never produces exact overlapping x/y or mutates existing windows', () => {
  const screenSize = { width: 1363, height: 936 };
  const baseGroup = [
    { id: '1', x: 9140, y: 9470, width: 840, height: 520, zIndex: 1 },
    { id: '2', x: 9996, y: 9470, width: 840, height: 520, zIndex: 2 },
    { id: '3', x: 10852, y: 9470, width: 840, height: 520, zIndex: 3 },
    { id: '4', x: 9140, y: 10006, width: 840, height: 520, zIndex: 4 },
    { id: '5', x: 9996, y: 10006, width: 840, height: 520, zIndex: 5 },
    { id: '6', x: 10852, y: 10006, width: 840, height: 520, zIndex: 6 },
  ];

  for (const zoom of [0.42, 0.55, 1.0]) {
    const fitted = computeFitViewport({
      targetWindows: baseGroup,
      screenSize,
      safeInsets: DEFAULT_SAFE_INSETS,
      bubbleHeaderAllowance: 42,
    });
    const viewport = { zoom, pan: fitted.pan };
    const existing = baseGroup.map((w) => ({ ...w }));
    const snapshotBefore = JSON.stringify(existing);

    const added = [];
    for (let i = 0; i < 8; i++) {
      const placed = placeNewWindow({
        existingWindows: existing,
        defaultWidth: 500,
        defaultHeight: 400,
        viewport,
        screenSize,
        safeInsets: DEFAULT_SAFE_INSETS,
      });
      // Verify no exact (x, y) collision with ANY existing window (grouped or independent)
      for (const prev of existing) {
        assert.notEqual(
          `${placed.x},${placed.y}`,
          `${prev.x},${prev.y}`,
          `Exact x/y overlap at zoom=${zoom}, step=${i}`
        );
      }
      const nextWin = {
        id: createStableWindowId(),
        x: placed.x,
        y: placed.y,
        width: 500,
        height: 400,
        zIndex: 7 + i,
      };
      existing.push(nextWin);
      added.push(nextWin);
    }

    // Existing 6 windows were NEVER mutated
    assert.equal(JSON.stringify(existing.slice(0, 6)), snapshotBefore);
    // All IDs are unique
    assert.equal(new Set(existing.map((w) => w.id)).size, existing.length);
    // Every newly placed window has its header visible inside the viewport
    for (const w of added) {
      const screen = windowToScreenRect(w, viewport);
      assert.ok(
        screen.y >= DEFAULT_SAFE_INSETS.top - 2 && screen.y < screenSize.height - 20,
        `Header must be reachable inside viewport at zoom=${zoom}, got y=${screen.y}`
      );
    }
  }
});

test('P0-02: Home Fit keeps all headers inside safe viewport across 1024x768, 1280x800, 1366x768, 1920x1080 without mutating world coords', () => {
  const group = [
    { id: '1', x: 9140, y: 9470, width: 840, height: 520, zIndex: 1 },
    { id: '2', x: 9996, y: 9470, width: 840, height: 520, zIndex: 2 },
    { id: '3', x: 10852, y: 9470, width: 840, height: 520, zIndex: 3 },
    { id: '4', x: 9140, y: 10006, width: 840, height: 520, zIndex: 4 },
    { id: '5', x: 9996, y: 10006, width: 840, height: 520, zIndex: 5 },
    { id: '6', x: 10852, y: 10006, width: 840, height: 520, zIndex: 6 },
  ];
  const before = JSON.stringify(group);

  for (const screenSize of [
    { width: 1024, height: 768 },
    { width: 1280, height: 800 },
    { width: 1366, height: 768 },
    { width: 1920, height: 1080 },
  ]) {
    const cam = computeFitViewport({
      targetWindows: group,
      screenSize,
      safeInsets: DEFAULT_SAFE_INSETS,
      bubbleHeaderAllowance: 42,
    });
    assert.ok(Number.isFinite(cam.zoom) && cam.zoom >= 0.15 && cam.zoom <= 3.0);

    for (const w of group) {
      const rect = windowToScreenRect(w, cam);
      assert.ok(
        rect.x >= DEFAULT_SAFE_INSETS.left - 2,
        `Window ${w.id} clipped on left at ${screenSize.width}x${screenSize.height}: x=${rect.x}`
      );
      assert.ok(
        rect.y >= DEFAULT_SAFE_INSETS.top - 2,
        `Window ${w.id} header clipped under top dock at ${screenSize.width}x${screenSize.height}: y=${rect.y}`
      );
      assert.ok(
        rect.x + rect.width <= screenSize.width - DEFAULT_SAFE_INSETS.right + 2,
        `Window ${w.id} clipped on right at ${screenSize.width}x${screenSize.height}`
      );
      assert.ok(
        rect.y + rect.height <= screenSize.height - DEFAULT_SAFE_INSETS.bottom + 2,
        `Window ${w.id} clipped on bottom at ${screenSize.width}x${screenSize.height}`
      );
    }
  }

  assert.equal(JSON.stringify(group), before, 'Home Fit must NEVER overwrite world coordinates');
});

test('P0-01/P0-02: Offscreen window detection & Focus brings lost window back inside safe viewport', () => {
  const screenSize = { width: 1363, height: 936 };
  const cam = { zoom: 1.0, pan: { x: -10000, y: -10000 } };
  const lostWin = { id: 'lost', x: 8500, y: 10500, width: 500, height: 400, zIndex: 9 };

  assert.equal(isWindowOffscreen(lostWin, cam, screenSize, DEFAULT_SAFE_INSETS), true);

  const focusedCam = computeFocusWindowViewport(lostWin, screenSize, cam.zoom, DEFAULT_SAFE_INSETS);
  assert.equal(isWindowOffscreen(lostWin, focusedCam, screenSize, DEFAULT_SAFE_INSETS), false);
});

test('P1-11: Unified URL validator normalizes safe URLs and rejects javascript:, file:, data:, and blocked widgets', () => {
  const ex = normalizeAndValidateUrl('example.com');
  assert.equal(ex.ok, true);
  if (ex.ok) assert.equal(ex.url, 'https://example.com/');

  const lh = normalizeAndValidateUrl('http://localhost:3000/test');
  assert.equal(lh.ok, true);
  if (lh.ok) assert.equal(lh.url, 'http://localhost:3000/test');

  const fx = normalizeAndValidateUrl('app://forex-calendar');
  assert.equal(fx.ok, true);
  if (fx.ok) {
    assert.equal(fx.url, 'app://forex-calendar');
    assert.equal(fx.isInternalApp, true);
  }

  assert.equal(normalizeAndValidateUrl('javascript:alert(1)').ok, false);
  assert.equal(normalizeAndValidateUrl('file:///C:/Windows/win.ini').ok, false);
  assert.equal(normalizeAndValidateUrl('data:text/html,<h1>x</h1>').ok, false);
  assert.equal(normalizeAndValidateUrl('https://AUTH.PRIVY.IO/api/EMBEDDED-WALLETS').ok, false);
  assert.equal(normalizeAndValidateUrl('   ').ok, false);
});
