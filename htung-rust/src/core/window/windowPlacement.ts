/**
 * Pure Window Placement, Safe Viewport Fitting, URL Validation & Occlusion Geometry
 * Zero DOM/React dependencies — directly testable in Node and browser environments.
 */

import { CanvasEngine, type Point, type Rect, type ViewportState } from '../canvas/CanvasEngine.ts';

export interface SafeInsets {
  top: number;
  left: number;
  right: number;
  bottom: number;
}

export const DEFAULT_SAFE_INSETS: SafeInsets = {
  top: 56,
  left: 56,
  right: 16,
  bottom: 16,
};

export interface WindowGeometryItem {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  zIndex: number;
  isLocked?: boolean;
  isFrozen?: boolean;
  url?: string;
}

export interface ScreenSize {
  width: number;
  height: number;
}

let idCounter = 0;

/**
 * Generate a collision-free unique window ID (never bare Date.now()).
 */
export function createStableWindowId(): string {
  idCounter += 1;
  if (typeof globalThis !== 'undefined' && globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
    return `win-${globalThis.crypto.randomUUID()}`;
  }
  return `win-${Date.now().toString(36)}-${idCounter.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export type UrlValidationResult =
  | { ok: true; url: string; isInternalApp: boolean }
  | { ok: false; error: string };

export function isBlockedNoiseUrl(url: string): boolean {
  const lower = url.toLowerCase();
  return (
    (lower.includes('auth.privy.io') && lower.includes('embedded-wallets')) ||
    lower.includes('signin/rejected') ||
    lower.includes('contacts.google.com/widget')
  );
}

/**
 * Unified URL normalizer & validator used by Top Dock, Paste button, and Omnibox.
 * Rejects empty strings, dangerous schemes (file:, javascript:, data:, vbscript:),
 * and blocked hidden widget URLs.
 */
export function normalizeAndValidateUrl(raw: string): UrlValidationResult {
  const trimmed = (raw || '').trim();
  if (!trimmed) {
    return { ok: false, error: 'Vui lòng nhập địa chỉ URL hoặc từ khóa tìm kiếm.' };
  }

  if (trimmed === 'app://forex-calendar') {
    return { ok: true, url: trimmed, isInternalApp: true };
  }

  if (/^app:\/\//i.test(trimmed)) {
    return { ok: false, error: `Ứng dụng nội bộ không được hỗ trợ: ${trimmed}` };
  }

  // Explicitly block dangerous schemes, while allowing valid host:port forms like example.com:8080 or localhost:3000
  const isLikelyHostPort =
    /^(?:localhost|127\.0\.0\.1|\[::1\]|(?:\d{1,3}\.){3}\d{1,3}|[a-zA-Z0-9][-a-zA-Z0-9]*(?:\.[a-zA-Z0-9][-a-zA-Z0-9]*)+):\d{1,5}(?:[/?#].*)?$/i.test(
      trimmed
    );
  const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(trimmed);
  if (schemeMatch && !isLikelyHostPort) {
    const scheme = schemeMatch[1].toLowerCase();
    if (scheme !== 'http' && scheme !== 'https') {
      return { ok: false, error: `Giao thức không an toàn bị chặn: ${scheme}:` };
    }
  }

  let candidate = trimmed;
  const hasHttpProtocol = /^https?:\/\//i.test(candidate);
  const isLocalhostOrIp = /^(localhost|127\.0\.0\.1|\[::1\]|\d{1,3}(?:\.\d{1,3}){3})(:\d+)?(\/.*)?$/i.test(candidate);
  const domainRegex = /^[a-zA-Z0-9][-a-zA-Z0-9]*(\.[a-zA-Z0-9][-a-zA-Z0-9]*)+(:[0-9]+)?(\/.*)?$/;

  if (hasHttpProtocol) {
    // Keep as-is
  } else if (isLocalhostOrIp && !candidate.includes(' ')) {
    candidate = `http://${candidate}`;
  } else if (domainRegex.test(candidate) && !candidate.includes(' ')) {
    candidate = `https://${candidate}`;
  } else if (candidate.includes(' ') || !candidate.includes('.')) {
    candidate = `https://www.google.com/search?q=${encodeURIComponent(candidate)}`;
  } else {
    candidate = `https://${candidate}`;
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, error: `Chỉ hỗ trợ địa chỉ HTTP/HTTPS (nhận: ${parsed.protocol})` };
    }
    if (!parsed.hostname) {
      return { ok: false, error: 'Địa chỉ URL thiếu tên miền hợp lệ.' };
    }
    if (isBlockedNoiseUrl(parsed.href)) {
      return { ok: false, error: 'URL widget/xác thực ẩn bị chặn để bảo vệ cửa sổ.' };
    }
    return { ok: true, url: parsed.href, isInternalApp: false };
  } catch {
    return { ok: false, error: `Địa chỉ URL không hợp lệ: "${trimmed}"` };
  }
}

/**
 * Returns the usable desktop canvas rect in screen CSS pixels after excluding top/left docks.
 */
export function getUsableViewportRect(
  screenSize: ScreenSize,
  insets: SafeInsets = DEFAULT_SAFE_INSETS
): Rect {
  const width = Math.max(240, screenSize.width - insets.left - insets.right);
  const height = Math.max(180, screenSize.height - insets.top - insets.bottom);
  return {
    x: insets.left,
    y: insets.top,
    width,
    height,
  };
}

export function rectsOverlap(a: Rect, b: Rect, padding = 0): boolean {
  return (
    a.x < b.x + b.width + padding &&
    a.x + a.width + padding > b.x &&
    a.y < b.y + b.height + padding &&
    a.y + a.height + padding > b.y
  );
}

export function windowToScreenRect(win: Rect, viewport: ViewportState): Rect {
  const topLeft = CanvasEngine.worldToScreen({ x: win.x, y: win.y }, viewport);
  return {
    x: topLeft.x,
    y: topLeft.y,
    width: win.width * viewport.zoom,
    height: win.height * viewport.zoom,
  };
}

/**
 * Checks whether a window's header OR close-button control zone is unreachable/offscreen.
 * Ensures the top-left close button region (not just any 48px of the header) is strictly inside usable viewport.
 */
export function isWindowOffscreen(
  win: Rect,
  viewport: ViewportState,
  screenSize: ScreenSize,
  insets: SafeInsets = DEFAULT_SAFE_INSETS
): boolean {
  const screenRect = windowToScreenRect(win, viewport);
  const usable = getUsableViewportRect(screenSize, insets);
  const headerH = Math.max(16, 32 * viewport.zoom);
  const headerRect: Rect = {
    x: screenRect.x,
    y: screenRect.y,
    width: screenRect.width,
    height: headerH,
  };
  const overlapX =
    Math.min(headerRect.x + headerRect.width, usable.x + usable.width) -
    Math.max(headerRect.x, usable.x);
  const overlapY =
    Math.min(headerRect.y + headerRect.height, usable.y + usable.height) -
    Math.max(headerRect.y, usable.y);
  if (overlapX < 48 || overlapY < 10) {
    return true;
  }

  // Close-button control zone sits at the top-left of the header (`.dot.red`)
  const closeZoneW = Math.min(screenRect.width, Math.max(20, 34 * viewport.zoom));
  const closeOverlapX =
    Math.min(screenRect.x + closeZoneW, usable.x + usable.width) -
    Math.max(screenRect.x, usable.x);
  return closeOverlapX < 10 || screenRect.y < usable.y - 2;
}

export interface PlaceNewWindowInput {
  existingWindows: WindowGeometryItem[];
  defaultWidth: number;
  defaultHeight: number;
  viewport: ViewportState;
  screenSize: ScreenSize;
  safeInsets?: SafeInsets;
}

/**
 * Places a new window cleanly inside the currently visible usable viewport while
 * checking against ALL existing windows (both grouped and ungrouped).
 * Never mutates existing windows and guarantees no exact x/y stacking.
 */
export function placeNewWindow({
  existingWindows,
  defaultWidth,
  defaultHeight,
  viewport,
  screenSize,
  safeInsets = DEFAULT_SAFE_INSETS,
}: PlaceNewWindowInput): Point {
  const zoom = Number.isFinite(viewport.zoom) && viewport.zoom > 0 ? viewport.zoom : 1;
  const usableScreen = getUsableViewportRect(screenSize, safeInsets);

  const worldTopLeft = CanvasEngine.screenToWorld({ x: usableScreen.x, y: usableScreen.y }, viewport);
  const worldBottomRight = CanvasEngine.screenToWorld(
    { x: usableScreen.x + usableScreen.width, y: usableScreen.y + usableScreen.height },
    viewport
  );

  const usableWorldW = Math.max(defaultWidth, worldBottomRight.x - worldTopLeft.x);
  const usableWorldH = Math.max(defaultHeight, worldBottomRight.y - worldTopLeft.y);
  const marginWorld = Math.round(16 / zoom);
  const cascadeStep = Math.round(Math.max(36, 42 / zoom));

  const minWorldX = Math.round(worldTopLeft.x + marginWorld);
  const minWorldY = Math.round(worldTopLeft.y + marginWorld);
  const maxWorldX = Math.round(Math.max(minWorldX, worldTopLeft.x + usableWorldW - defaultWidth - marginWorld));
  const maxWorldY = Math.round(Math.max(minWorldY, worldTopLeft.y + usableWorldH - defaultHeight - marginWorld));

  const hasExactOrNearPosition = (x: number, y: number): boolean =>
    existingWindows.some((w) => Math.abs(w.x - x) < 20 && Math.abs(w.y - y) < 20);

  const hasAnyOverlap = (x: number, y: number): boolean => {
    const cand: Rect = { x, y, width: defaultWidth, height: defaultHeight };
    return existingWindows.some((w) => rectsOverlap(cand, w, 12));
  };

  // Pass 1: Search grid of candidate slots strictly inside usable viewport with ZERO overlap against ALL windows
  const stepX = Math.max(40, Math.round(defaultWidth / 3));
  const stepY = Math.max(40, Math.round(defaultHeight / 3));

  for (let y = minWorldY; y <= maxWorldY; y += stepY) {
    for (let x = minWorldX; x <= maxWorldX; x += stepX) {
      if (!hasAnyOverlap(x, y)) {
        return { x: Math.round(x), y: Math.round(y) };
      }
    }
  }

  // Pass 2: Try centered inside usable viewport if not colliding with exact position
  const centerX = Math.round(worldTopLeft.x + (usableWorldW - defaultWidth) / 2);
  const centerY = Math.round(worldTopLeft.y + (usableWorldH - defaultHeight) / 2);
  const clampedCenterX = Math.min(maxWorldX, Math.max(minWorldX, centerX));
  const clampedCenterY = Math.min(maxWorldY, Math.max(minWorldY, centerY));

  if (!hasExactOrNearPosition(clampedCenterX, clampedCenterY)) {
    return { x: clampedCenterX, y: clampedCenterY };
  }

  // Pass 3: Guaranteed non-stacking visible cascade strictly inside usable viewport bounds
  const spanX = Math.max(1, maxWorldX - minWorldX);
  const spanY = Math.max(1, maxWorldY - minWorldY);

  for (let i = 0; i < 32; i++) {
    const cx = minWorldX + ((i * cascadeStep) % (spanX + cascadeStep));
    const cy = minWorldY + ((i * cascadeStep) % (spanY + cascadeStep));
    const clampedX = Math.round(Math.min(maxWorldX, Math.max(minWorldX, cx)));
    const clampedY = Math.round(Math.min(maxWorldY, Math.max(minWorldY, cy)));
    if (!hasExactOrNearPosition(clampedX, clampedY)) {
      return { x: clampedX, y: clampedY };
    }
  }

  // Final deterministic offset fallback (always inside visible viewport)
  const fallbackOffset = ((existingWindows.length + 1) * 28) % Math.max(60, Math.min(spanX, spanY));
  return {
    x: Math.round(minWorldX + fallbackOffset),
    y: Math.round(minWorldY + fallbackOffset),
  };
}

export interface FitViewportInput {
  targetWindows: WindowGeometryItem[];
  screenSize: ScreenSize;
  safeInsets?: SafeInsets;
  bubbleHeaderAllowance?: number;
  minZoom?: number;
  maxZoom?: number;
}

export interface FitViewportResult extends ViewportState {
  /** True when all target windows fit inside usable viewport; false when spread exceeds minZoom and fallback focused 1 window. */
  fitComplete: boolean;
  /** Window ID focused when `fitComplete === false`. */
  focusedWindowId?: string;
  /** Number of target windows still offscreen after fitting. */
  offscreenCount: number;
}

/**
 * Computes zoom & pan so the bounding box of `targetWindows` fits cleanly inside
 * the usable viewport (respecting top/left docks) WITHOUT modifying any window's world coordinates.
 * When windows are too far apart to fit at `minZoom`, honestly reports `fitComplete: false` and
 * focuses the top-most window so at least one window is guaranteed reachable instead of leaving all offscreen.
 */
export function computeFitViewport({
  targetWindows,
  screenSize,
  safeInsets = DEFAULT_SAFE_INSETS,
  bubbleHeaderAllowance = 42,
  minZoom = CanvasEngine.MIN_ZOOM,
  maxZoom = 1.0,
}: FitViewportInput): FitViewportResult {
  const usable = getUsableViewportRect(screenSize, safeInsets);

  if (targetWindows.length === 0) {
    return {
      zoom: 1,
      pan: {
        x: Math.round(usable.x + usable.width / 2 - 10400),
        y: Math.round(usable.y + usable.height / 2 - 10200),
      },
      fitComplete: true,
      offscreenCount: 0,
    };
  }

  const minX = Math.min(...targetWindows.map((w) => w.x)) - 12;
  const minY = Math.min(...targetWindows.map((w) => w.y)) - bubbleHeaderAllowance;
  const maxX = Math.max(...targetWindows.map((w) => w.x + w.width)) + 12;
  const maxY = Math.max(...targetWindows.map((w) => w.y + w.height)) + 16;

  const boxW = Math.max(100, maxX - minX);
  const boxH = Math.max(100, maxY - minY);

  const pad = 16;
  const availW = Math.max(120, usable.width - pad * 2);
  const availH = Math.max(120, usable.height - pad * 2);

  const rawZoom = Math.min(availW / boxW, availH / boxH);
  const zoom = Number(Math.min(maxZoom, Math.max(minZoom, rawZoom)).toFixed(3));

  const boxCenterX = minX + boxW / 2;
  const boxCenterY = minY + boxH / 2;
  const usableCenterX = usable.x + usable.width / 2;
  const usableCenterY = usable.y + usable.height / 2;

  const candidateViewport: ViewportState = {
    zoom,
    pan: {
      x: Math.round(usableCenterX - boxCenterX * zoom),
      y: Math.round(usableCenterY - boxCenterY * zoom),
    },
  };

  const offscreenAtCandidate = targetWindows.filter((w) =>
    isWindowOffscreen(w, candidateViewport, screenSize, safeInsets)
  );

  // If windows fit cleanly (every header + close button reachable), return full fit
  if (rawZoom >= minZoom && offscreenAtCandidate.length === 0) {
    return {
      ...candidateViewport,
      fitComplete: true,
      offscreenCount: 0,
    };
  }

  // Spread exceeds minZoom (or some windows would be clipped offscreen):
  // NEVER silently leave all windows offscreen and NEVER mutate world coordinates.
  // Focus the highest-zIndex (most recently active) window and honestly report fitComplete: false.
  const primary = [...targetWindows].sort((a, b) => b.zIndex - a.zIndex)[0];
  const focused = computeFocusWindowViewport(primary, screenSize, minZoom, safeInsets);
  const remainingOffscreen = targetWindows.filter((w) =>
    isWindowOffscreen(w, focused, screenSize, safeInsets)
  ).length;

  return {
    ...focused,
    fitComplete: remainingOffscreen === 0,
    focusedWindowId: primary.id,
    offscreenCount: remainingOffscreen,
  };
}

/**
 * Computes a viewport that centers and reveals a single window (and its header + close button)
 * inside the usable viewport without altering the window's world coordinates.
 * Guarantees `zoom <= fitZoom` so focusing NEVER blows a large window up past the viewport.
 */
export function computeFocusWindowViewport(
  win: WindowGeometryItem,
  screenSize: ScreenSize,
  currentZoom: number,
  safeInsets: SafeInsets = DEFAULT_SAFE_INSETS
): ViewportState {
  const usable = getUsableViewportRect(screenSize, safeInsets);
  const pad = 20;
  const availW = Math.max(120, usable.width - pad * 2);
  const availH = Math.max(120, usable.height - pad * 2);

  const fitZoom = Math.min(availW / Math.max(1, win.width), availH / Math.max(1, win.height));
  const safeCurZoom = Number.isFinite(currentZoom) && currentZoom > 0 ? currentZoom : 1;

  // Never exceed fitZoom! Only lift very small zoom up to min(0.55, fitZoom) so window always fits inside usable rect.
  const desiredMinZoom = Math.min(0.55, fitZoom);
  const targetZoom = Math.min(fitZoom, Math.max(safeCurZoom, desiredMinZoom));
  const zoom = Number(
    Math.min(CanvasEngine.MAX_ZOOM, Math.max(CanvasEngine.MIN_ZOOM, targetZoom)).toFixed(3)
  );

  const scaledW = win.width * zoom;
  const scaledH = win.height * zoom;

  // If the window still exceeds usable rect even at MIN_ZOOM, anchor top-left (header + close button) inside usable rect
  let targetScreenX: number;
  let targetScreenY: number;
  if (scaledW > usable.width - 16) {
    targetScreenX = usable.x + 8;
  } else {
    targetScreenX = usable.x + (usable.width - scaledW) / 2;
  }

  if (scaledH > usable.height - 16) {
    targetScreenY = usable.y + 8;
  } else {
    targetScreenY = usable.y + (usable.height - scaledH) / 2;
  }

  return {
    zoom,
    pan: {
      x: Math.round(targetScreenX - win.x * zoom),
      y: Math.round(targetScreenY - win.y * zoom),
    },
  };
}

/**
 * Explicit user-triggered helper to gently separate windows that share exact/near-identical coordinates
 * (e.g. legacy workspaces saved with stacked windows). NEVER runs automatically.
 */
export function separateExactOverlappingWindows<T extends WindowGeometryItem>(
  windows: T[],
  offsetStep = 44
): { windows: T[]; movedCount: number } {
  const placed: Array<{ x: number; y: number }> = [];
  let movedCount = 0;

  const next = windows.map((w) => {
    let x = w.x;
    let y = w.y;
    let shifted = false;
    let guard = 0;
    while (placed.some((p) => Math.abs(p.x - x) < 16 && Math.abs(p.y - y) < 16) && guard < 32) {
      x += offsetStep;
      y += offsetStep;
      shifted = true;
      guard += 1;
    }
    if (shifted) movedCount += 1;
    placed.push({ x, y });
    return shifted ? { ...w, x, y } : w;
  });

  return { windows: next, movedCount };
}
