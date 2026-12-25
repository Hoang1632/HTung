// OWNED BY: @qa
// Phase 1B & Phase 2 Frontend Migration Verification Suite
// Run: node --test tests/frontend-migration.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SRC_DIR = path.join(ROOT, 'src');

function walkFiles(dir, exts = ['.ts', '.tsx']) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full, exts));
    else if (exts.some((ext) => entry.name.endsWith(ext))) out.push(full);
  }
  return out;
}

test('PHASE 1B: src/core/bridge/tauriBridge.ts exists and wraps all 12 Tauri IPC commands + 2 events', () => {
  const bridgePath = path.join(SRC_DIR, 'core', 'bridge', 'tauriBridge.ts');
  assert.ok(fs.existsSync(bridgePath), 'Missing src/core/bridge/tauriBridge.ts (Phase 1B)');

  const content = fs.readFileSync(bridgePath, 'utf8');
  assert.match(content, /@tauri-apps\/api\/core/, 'tauriBridge.ts must import from @tauri-apps/api/core');
  assert.match(content, /@tauri-apps\/api\/event/, 'tauriBridge.ts must import from @tauri-apps/api/event');
  assert.match(content, /fallbackUrl\?:/, 'WebviewUnfreezeArgs must declare optional fallbackUrl');

  const requiredCommands = [
    'load_workspace',
    'save_workspace',
    'fetch_forex_calendar',
    'clean_memory',
    'open_external',
    'webview_spawn',
    'webview_set_bounds',
    'webview_navigate',
    'webview_action',
    'webview_freeze',
    'webview_unfreeze',
    'webview_close',
  ];

  for (const cmd of requiredCommands) {
    assert.match(content, new RegExp(`['"]${cmd}['"]`), `tauriBridge.ts missing invoke("${cmd}")`);
  }

  assert.match(content, /['"]webview:navigated['"]/);
  assert.match(content, /['"]webview:loading['"]/);
});

test('PHASE 1B: Zero remaining window.ipcRenderer references in htung-rust/src/**', () => {
  const offenders = [];
  for (const file of walkFiles(SRC_DIR)) {
    const content = fs.readFileSync(file, 'utf8');
    if (content.includes('ipcRenderer')) {
      offenders.push(path.relative(ROOT, file));
    }
  }
  assert.deepEqual(offenders, [], `Found leftover Electron ipcRenderer in: ${offenders.join(', ')}`);
});

test('PHASE 1B: ForexCalendar.tsx uses fetchForexCalendar bridge and handles { error } payloads', () => {
  const forexPath = path.join(SRC_DIR, 'ForexCalendar.tsx');
  const content = fs.readFileSync(forexPath, 'utf8');
  assert.match(content, /from\s+["']\.\/core\/bridge\/tauriBridge["']/);
  assert.match(content, /fetchForexCalendar\(\)/);
  assert.match(content, /['"]error['"]\s+in\s+result/);
});

test('PHASE 2: WorkspaceWindowView.tsx replaces Electron <webview> with Native WebView2 host', () => {
  const wvPath = path.join(SRC_DIR, 'components', 'window', 'WorkspaceWindowView.tsx');
  assert.ok(fs.existsSync(wvPath), 'Missing WorkspaceWindowView.tsx');
  const content = fs.readFileSync(wvPath, 'utf8');

  assert.equal(/<webview\b/i.test(content), false, 'Electron <webview> tag still present in WorkspaceWindowView.tsx');
  assert.match(content, /getBoundingClientRect/, 'WorkspaceWindowView.tsx must sync DOMRect bounds to Native WebView2');
  assert.match(content, /webviewSpawn/);
  assert.match(content, /webviewSetBounds/);
  assert.match(content, /webviewFreeze/);
  assert.match(content, /webviewUnfreeze/);
  assert.match(content, /webviewClose/);
  // QA-FE-03 & QA-FE-04 regression checks
  assert.match(content, /fallbackUrl:\s*winUrlRef\.current/);
  assert.match(content, /function\s+isBlockedNoiseUrl[\s\S]{0,120}\.toLowerCase\(\)/);
});

test('PHASE 2 REGRESSION (QA-FE-01/02/04): App.tsx hides native WebView2 during drag/hold/eject/inject/swap and removes Electron webview tag check', () => {
  const appPath = path.join(SRC_DIR, 'App.tsx');
  const content = fs.readFileSync(appPath, 'utf8');

  assert.match(content, /isOverlayHidden=\{[\s\S]*draggingWinId === win\.id/);
  assert.match(content, /isOverlayHidden=\{[\s\S]*ejectReadyWinId === win\.id/);
  assert.match(content, /isOverlayHidden=\{[\s\S]*injectReadyWinId === win\.id/);
  assert.match(content, /isOverlayHidden=\{[\s\S]*swapTargetId === win\.id/);
  assert.equal(/tagName\.toLowerCase\(\)\s*===\s*['"]webview['"]/.test(content), false, 'Leftover Electron webview tagName check found in App.tsx');
});
