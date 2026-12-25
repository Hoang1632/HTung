// OWNED BY: @qa
// Contract, Security Fixes (QA-01..QA-09) & Release Config Verification Suite
// Run: node --test tests/contract-ipc.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const TAURI_DIR = path.join(ROOT, 'src-tauri');
const SRC_TAURI = path.join(TAURI_DIR, 'src');

const read = (p) => fs.readFileSync(p, 'utf8');

const commandsRs = read(path.join(SRC_TAURI, 'commands.rs'));
const libRs = read(path.join(SRC_TAURI, 'lib.rs'));
const webviewMgrRs = read(path.join(SRC_TAURI, 'webview_mgr.rs'));
const storageRs = read(path.join(SRC_TAURI, 'storage.rs'));
const forexRs = read(path.join(SRC_TAURI, 'forex.rs'));
const memoryRs = read(path.join(SRC_TAURI, 'memory.rs'));
const cargoToml = read(path.join(TAURI_DIR, 'Cargo.toml'));
const tauriConf = JSON.parse(read(path.join(TAURI_DIR, 'tauri.conf.json')));
const capabilityConf = JSON.parse(read(path.join(TAURI_DIR, 'capabilities', 'default.json')));

const CONTRACT_COMMANDS = [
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

test('CONTRACT 3.x: All 12 Tauri IPC commands exist with #[tauri::command] in commands.rs', () => {
  for (const cmd of CONTRACT_COMMANDS) {
    const fnPattern = new RegExp(`#\\[tauri::command\\][\\s\\S]{0,120}pub\\s+(?:async\\s+)?fn\\s+${cmd}\\b`);
    assert.match(commandsRs, fnPattern, `Missing #[tauri::command] definition for "${cmd}" in commands.rs`);
  }
});

test('CONTRACT 3.x: All 12 Tauri IPC commands are registered in lib.rs generate_handler!', () => {
  const handlerMatch = libRs.match(/tauri::generate_handler!\[([\s\S]*?)\]/);
  assert.ok(handlerMatch, 'generate_handler![...] macro not found in lib.rs');
  const handlerBody = handlerMatch[1];

  for (const cmd of CONTRACT_COMMANDS) {
    const regPattern = new RegExp(`commands::${cmd}\\b`);
    assert.match(handlerBody, regPattern, `Command "${cmd}" is not registered in lib.rs generate_handler!`);
  }
});

test('CONTRACT 3.x: Parameter names follow Tauri camelCase <-> snake_case mapping (incl. fallbackUrl)', () => {
  const expectedSignatures = [
    ['load_workspace', ['account_id']],
    ['save_workspace', ['account_id', 'data']],
    ['open_external', ['target_url']],
    ['webview_spawn', ['id', 'url', 'x', 'y', 'width', 'height', 'zoom_factor']],
    ['webview_set_bounds', ['id', 'x', 'y', 'width', 'height', 'visible', 'zoom_factor']],
    ['webview_navigate', ['id', 'url']],
    ['webview_action', ['id', 'action']],
    ['webview_freeze', ['id']],
    ['webview_unfreeze', ['id', 'x', 'y', 'width', 'height', 'zoom_factor', 'fallback_url']],
    ['webview_close', ['id']],
  ];

  for (const [cmd, params] of expectedSignatures) {
    const fnSig = commandsRs.match(new RegExp(`pub\\s+(?:async\\s+)?fn\\s+${cmd}\\s*\\(([\\s\\S]*?)\\)\\s*->`));
    assert.ok(fnSig, `Could not parse signature of ${cmd}`);
    for (const param of params) {
      assert.match(fnSig[1], new RegExp(`\\b${param}\\s*:`), `Command ${cmd} missing parameter "${param}"`);
    }
  }
});

test('CONTRACT 3.x & 4: CamelCase serialization on multi-word response/event structs', () => {
  assert.match(
    commandsRs,
    /#\[serde\(rename_all\s*=\s*"camelCase"\)\][\s\S]{0,80}pub\s+struct\s+FreezeResponse/,
    'FreezeResponse must serialize last_url as lastUrl'
  );
  assert.match(
    memoryRs,
    /#\[serde\(rename_all\s*=\s*"camelCase"\)\][\s\S]{0,80}pub\s+struct\s+CleanMemoryResult/,
    'CleanMemoryResult must serialize freed_webviews as freedWebviews'
  );
  assert.match(
    webviewMgrRs,
    /#\[serde\(rename_all\s*=\s*"camelCase"\)\][\s\S]{0,80}pub\s+struct\s+WebviewLoadingEvent/,
    'WebviewLoadingEvent must serialize is_loading as isLoading'
  );
  assert.match(webviewMgrRs, /emit\(\s*"webview:navigated"/, 'Must emit webview:navigated event');
  assert.match(webviewMgrRs, /emit\(\s*"webview:loading"/, 'Must emit webview:loading event');
});

test('QA-01..QA-09 REGRESSION: Backend security, hibernation, cache & validation fixes present', () => {
  // QA-01 & QA-04: http/https scheme allowlist + case-insensitive URL/UA matching
  assert.match(webviewMgrRs, /pub fn parse_safe_http_url/);
  assert.match(webviewMgrRs, /to_ascii_lowercase\(\)/);
  assert.match(webviewMgrRs, /target_url\.scheme\(\)\s*!=\s*"http"\s*&&\s*target_url\.scheme\(\)\s*!=\s*"https"/);

  // QA-02: reuse branch navigates & on_navigation updates last_url
  assert.match(webviewMgrRs, /existing\s*\.\s*navigate\(/);
  assert.match(webviewMgrRs, /record_navigated_url/);

  // QA-03: webview_unfreeze returns ok: url.is_some() and supports fallback_url
  assert.match(commandsRs, /ok:\s*url\.is_some\(\)/);
  assert.match(webviewMgrRs, /else if let Some\(fb\) = fallback_url/);

  // P1-09: memory.rs reaps dormant frozen webviews safely without deleting live disk caches or auth stores
  assert.equal(/clear_webview2_disk_caches/.test(memoryRs), false, 'Must NOT delete live WebView2 disk caches while running');
  assert.match(memoryRs, /reap_frozen_webviews/);
  assert.match(memoryRs, /PROTECTED_AUTH_SUBPATHS/);
  assert.equal(/remove_.*Cookies/i.test(memoryRs), false, 'Must NEVER delete Cookies');

  // P2-13: forex.rs validates array payload with sanitize_raw_events, single-flight lock & stale metadata
  assert.match(forexRs, /pub fn sanitize_raw_events/);
  assert.match(forexRs, /fetch_lock:\s*Mutex/);
  assert.match(forexRs, /"stale"/);
  assert.match(forexRs, /"cachedAt"/);

  // QA-07 & QA-08: finite bounds check, zoom clamp, delta epsilon & meta.zoom_factor update
  assert.match(webviewMgrRs, /fn validate_bounds/);
  assert.match(webviewMgrRs, /pub fn sanitize_zoom/);
  assert.match(webviewMgrRs, /meta\.zoom_factor\s*=\s*z/);

  // QA-09: action match runs before app.get_webview lookup
  const actionFn = webviewMgrRs.match(/pub fn action\([\s\S]*?\n    \}/);
  assert.ok(actionFn, 'Could not find action() in webview_mgr.rs');
  const matchIdx = actionFn[0].indexOf('match action');
  const lookupIdx = actionFn[0].search(/app\s*\.\s*get_webview/);
  assert.ok(
    matchIdx >= 0 && lookupIdx >= 0 && matchIdx < lookupIdx,
    'action() must validate action string BEFORE webview lookup'
  );
});

test('CONTRACT 3.2: Forex calendar uses faireconomy URL, 60s TTL cache, and 10s timeout', () => {
  assert.match(forexRs, /https:\/\/nfs\.faireconomy\.media\/ff_calendar_thisweek\.json/);
  assert.match(forexRs, /CACHE_TTL\s*:\s*Duration\s*=\s*Duration::from_secs\(60\)/);
  assert.match(forexRs, /REQUEST_TIMEOUT\s*:\s*Duration\s*=\s*Duration::from_secs\(10\)/);
});

test('CONTRACT 3.3: open_external enforces http/https scheme allowlist', () => {
  assert.match(commandsRs, /parsed\.scheme\(\)\s*!=\s*"http"\s*&&\s*parsed\.scheme\(\)\s*!=\s*"https"/);
});

test('SECURITY (P1-10): capabilities/default.json scopes permissions strictly to main webview only & tauri.conf.json sets strict CSP', () => {
  assert.deepEqual(capabilityConf.webviews, ['main']);
  assert.equal(capabilityConf.windows, undefined, 'Must scope by webviews:["main"], not windows:["main"]');
  assert.ok(capabilityConf.permissions.includes('core:default'));
  assert.ok(capabilityConf.permissions.includes('core:window:allow-close'));
  assert.ok(capabilityConf.permissions.includes('opener:default'));

  const csp = tauriConf.app?.security?.csp;
  assert.equal(typeof csp, 'string', 'CSP must be a strict policy string, never null');
  assert.ok(csp.includes("default-src 'self'"), 'CSP must restrict default-src to self');
  assert.equal(csp.includes('unsafe-eval'), false, 'CSP must never allow unsafe-eval');

  // All 12 commands must verify trusted main webview caller in Rust
  const callerCheckCount = (commandsRs.match(/ensure_trusted_caller\(&webview\)\?/g) || []).length;
  assert.equal(callerCheckCount, CONTRACT_COMMANDS.length, 'Every IPC command must call ensure_trusted_caller(&webview)?');
});

test('PHASE 4 BUILD: Cargo.toml has release size-optimization flags (opt-level=z, lto, strip, codegen-units=1, panic=abort)', () => {
  assert.match(cargoToml, /\[profile\.release\]/);
  assert.match(cargoToml, /opt-level\s*=\s*"z"/);
  assert.match(cargoToml, /lto\s*=\s*true/);
  assert.match(cargoToml, /codegen-units\s*=\s*1/);
  assert.match(cargoToml, /panic\s*=\s*"abort"/);
  assert.match(cargoToml, /strip\s*=\s*true/);
  assert.match(cargoToml, /tauri\s*=\s*\{[^}]*features\s*=\s*\[[^\]]*"unstable"/);
});

test('PHASE 4 BUNDLE: tauri.conf.json configures NSIS target and valid existing icons', () => {
  assert.equal(tauriConf.productName, 'HTUNG');
  assert.equal(tauriConf.identifier, 'com.htung.app');
  assert.equal(tauriConf.build.frontendDist, '../dist');
  assert.ok(Array.isArray(tauriConf.bundle.targets) && tauriConf.bundle.targets.includes('nsis'));

  for (const relIcon of tauriConf.bundle.icon) {
    const absIcon = path.resolve(TAURI_DIR, relIcon);
    assert.ok(fs.existsSync(absIcon), `Bundled icon missing on disk: ${relIcon}`);
  }
});

test('STORAGE (P1-07): storage.rs implements collision-free hashed profile IDs, per-profile mutex, atomic ReplaceFileW & crash.log', () => {
  assert.match(storageRs, /fnv1a_64/);
  assert.match(storageRs, /lock_for_profile/);
  assert.match(storageRs, /ReplaceFileW/);
  assert.match(storageRs, /workspace-database-\{safe_id\}\.json/);
  assert.match(storageRs, /workspace-database-\{safe_id\}\.bak/);
  assert.match(storageRs, /crash\.log/);
});

test('GEOMETRY REGRESSION (P0-03): App.css never animates transform on .workspace-window-rnd', () => {
  const appCss = read(path.join(ROOT, 'src', 'App.css'));
  const rndRule = appCss.match(/\.workspace-window-rnd\.(eject-ready|inject-ready)[^{]*\{[^}]*\}/g) || [];
  for (const block of rndRule) {
    assert.equal(/animation\s*:/.test(block), false, 'Must NOT attach transform animation directly to .workspace-window-rnd');
  }
});
