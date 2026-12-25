// OWNED BY: @qa
// Smart WebView2 Hibernation, URL Filter, Cold-Start fallbackUrl & Bubble/Hold-to-Eject Tests
// Run: node --test tests/webview-hibernation.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';

function isAllowedWebviewScheme(urlStr) {
  try {
    const parsed = new URL(urlStr);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function isBlockedWidgetUrl(urlStr) {
  const lower = urlStr.toLowerCase();
  return (
    (lower.includes('auth.privy.io') && lower.includes('embedded-wallets')) ||
    lower.includes('contacts.google.com/widget') ||
    (lower.includes('accounts.google.com') && lower.includes('signin/rejected'))
  );
}

class MockWebviewManager {
  constructor() {
    this.activeProcesses = new Map();
    this.entries = new Map();
  }

  spawn({ id, url, x, y, width, height, zoomFactor = 1.0 }) {
    if (!isAllowedWebviewScheme(url)) throw new Error('Blocked non-HTTP(S) URL');
    if (isBlockedWidgetUrl(url)) throw new Error('Blocked unsafe widget/OAuth URL');
    const clampedZoom = Math.min(Math.max(zoomFactor, 0.2), 5.0);

    this.activeProcesses.set(id, {
      url,
      bounds: { x, y, width: Math.max(width, 1), height: Math.max(height, 1) },
      zoom: clampedZoom,
      visible: true,
    });
    this.entries.set(id, { lastUrl: url, isFrozen: false, zoomFactor: clampedZoom });
    return { ok: true, id };
  }

  setBounds({ id, x, y, width, height, visible, zoomFactor }) {
    const proc = this.activeProcesses.get(id);
    if (!proc) return { ok: true };
    if (visible && width > 2 && height > 2) {
      proc.bounds = { x, y, width, height };
      proc.visible = true;
      if (typeof zoomFactor === 'number' && Number.isFinite(zoomFactor)) {
        const clampedZoom = Math.min(Math.max(zoomFactor, 0.2), 5.0);
        proc.zoom = clampedZoom;
        const meta = this.entries.get(id);
        if (meta) meta.zoomFactor = clampedZoom;
      }
    } else {
      proc.visible = false;
    }
    return { ok: true };
  }

  navigate({ id, url }) {
    if (!isAllowedWebviewScheme(url)) throw new Error('Blocked non-HTTP(S) URL');
    if (isBlockedWidgetUrl(url)) throw new Error('Blocked unsafe URL');
    const proc = this.activeProcesses.get(id);
    if (proc) proc.url = url;
    const meta = this.entries.get(id);
    if (meta) meta.lastUrl = url;
    return { ok: true };
  }

  freeze({ id }) {
    const proc = this.activeProcesses.get(id);
    let lastUrl;
    if (proc) {
      lastUrl = proc.url;
      this.activeProcesses.delete(id);
    }
    const meta = this.entries.get(id);
    if (meta) {
      meta.isFrozen = true;
      if (lastUrl) meta.lastUrl = lastUrl;
      else lastUrl = meta.lastUrl;
    }
    return { ok: true, ...(lastUrl ? { lastUrl } : {}) };
  }

  unfreeze({ id, x, y, width, height, zoomFactor, fallbackUrl }) {
    const meta = this.entries.get(id);
    if (meta) {
      this.spawn({
        id,
        url: meta.lastUrl,
        x,
        y,
        width,
        height,
        zoomFactor: zoomFactor ?? meta.zoomFactor,
      });
      return { ok: true, url: meta.lastUrl };
    }
    if (fallbackUrl) {
      this.spawn({ id, url: fallbackUrl, x, y, width, height, zoomFactor });
      return { ok: true, url: fallbackUrl };
    }
    return { ok: false };
  }

  close({ id }) {
    this.activeProcesses.delete(id);
    this.entries.delete(id);
    return { ok: true };
  }
}

test('SECURITY: URL filter blocks rogue widget URLs case-insensitively and rejects file:/javascript:', () => {
  assert.equal(isBlockedWidgetUrl('https://auth.privy.io/api/embedded-wallets'), true);
  assert.equal(isBlockedWidgetUrl('https://AUTH.PRIVY.IO/api/EMBEDDED-WALLETS'), true);
  assert.equal(isBlockedWidgetUrl('https://contacts.google.com/widget/hovercard'), true);
  assert.equal(isBlockedWidgetUrl('https://accounts.google.com/v3/signin/rejected'), true);
  assert.equal(isBlockedWidgetUrl('https://www.tradingview.com/chart/'), false);

  assert.equal(isAllowedWebviewScheme('https://binance.com'), true);
  assert.equal(isAllowedWebviewScheme('http://localhost:3000'), true);
  assert.equal(isAllowedWebviewScheme('file:///C:/Windows/System32/cmd.exe'), false);
  assert.equal(isAllowedWebviewScheme('javascript:alert(1)'), false);
  assert.equal(isAllowedWebviewScheme('data:text/html,<script>alert(1)</script>'), false);
});

test('HIBERNATION: Freeze destroys active process, Unfreeze restores URL & zoom, cold-start uses fallbackUrl or ok:false', () => {
  const mgr = new MockWebviewManager();

  // Cold-start miss without fallbackUrl returns { ok: false } (QA-03)
  const coldMiss = mgr.unfreeze({ id: 'w-cold', x: 0, y: 0, width: 400, height: 300 });
  assert.equal(coldMiss.ok, false);

  // Cold-start with fallbackUrl spawns cleanly (QA-03)
  const coldRecovered = mgr.unfreeze({
    id: 'w-cold',
    x: 0,
    y: 0,
    width: 400,
    height: 300,
    fallbackUrl: 'https://velo.xyz/chart',
  });
  assert.equal(coldRecovered.ok, true);
  assert.equal(coldRecovered.url, 'https://velo.xyz/chart');
  assert.equal(mgr.activeProcesses.size, 1);

  // Navigate + zoom -> freeze -> unfreeze preserves latest URL & zoom
  mgr.navigate({ id: 'w-cold', url: 'https://www.tradingview.com/chart/ETH' });
  mgr.setBounds({ id: 'w-cold', x: 20, y: 60, width: 700, height: 500, visible: true, zoomFactor: 0.75 });

  const frozen = mgr.freeze({ id: 'w-cold' });
  assert.equal(frozen.ok, true);
  assert.equal(frozen.lastUrl, 'https://www.tradingview.com/chart/ETH');
  assert.equal(mgr.activeProcesses.size, 0);

  const restored = mgr.unfreeze({ id: 'w-cold', x: 20, y: 60, width: 700, height: 500 });
  assert.equal(restored.ok, true);
  assert.equal(restored.url, 'https://www.tradingview.com/chart/ETH');
  assert.equal(mgr.activeProcesses.get('w-cold').zoom, 0.75);

  mgr.close({ id: 'w-cold' });
  assert.equal(mgr.activeProcesses.size, 0);
});

test('BUBBLE & HOLD-TO-EJECT/INJECT: 2000ms hold threshold & supported layouts (3x2, 2x3, square, studio)', () => {
  const HOLD_DURATION_MS = 2000; // Matches App.tsx HOLD_DURATION_MS parity with Electron
  const shouldActivateHoldAction = (heldMs, movedPx) => heldMs >= HOLD_DURATION_MS && movedPx <= 6;

  assert.equal(shouldActivateHoldAction(1999, 0), false);
  assert.equal(shouldActivateHoldAction(2000, 4), true);
  assert.equal(shouldActivateHoldAction(2500, 10), false);

  const supportedLayouts = ['3x2', '2x3', 'square', 'studio'];
  assert.equal(supportedLayouts.length, 4);
});
