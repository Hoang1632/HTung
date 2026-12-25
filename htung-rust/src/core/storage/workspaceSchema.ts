/**
 * Workspace Persistence Schema Validation, Profile Normalization & Revision Reconciliation (P1-06)
 * Pure TypeScript module — directly unit-tested without React/DOM dependencies.
 */

import type { WorkspaceData, WorkspaceWindow } from '../bridge/tauriBridge.ts';
import { CanvasEngine } from '../canvas/CanvasEngine.ts';
import { isBlockedNoiseUrl } from '../window/windowPlacement.ts';

export const WORKSPACE_SCHEMA_VERSION = 2;

export interface VersionedWorkspaceData extends WorkspaceData {
  schemaVersion?: number;
  revision?: number;
  updatedAt?: number;
}

export interface WorkspaceDefaults {
  bgUrl: string;
  screenWidth: number;
  screenHeight: number;
}

export type NormalizeResult =
  | { status: 'ok'; data: VersionedWorkspaceData; hadRepairs: boolean }
  | { status: 'corrupt'; error: string };

export type ReconcileResult =
  | {
      status: 'ok';
      source: 'db' | 'local';
      data: VersionedWorkspaceData;
      hadRepairs: boolean;
      /** True when backend primary file was corrupt/ioError — caller must NOT silently overwrite disk. */
      protectDisk: boolean;
      warning?: string;
    }
  | { status: 'empty' }
  | { status: 'corrupt'; error: string; protectDisk: true }
  | { status: 'ioError'; error: string; protectDisk: true };

export function createFreshProfileDefaults(defaults: WorkspaceDefaults): VersionedWorkspaceData {
  return {
    schemaVersion: WORKSPACE_SCHEMA_VERSION,
    revision: 0,
    updatedAt: 0,
    windows: [],
    zoom: 1,
    pan: {
      x: Math.round(defaults.screenWidth / 2 - 10400),
      y: Math.round(defaults.screenHeight / 2 - 10200),
    },
    bgUrl: defaults.bgUrl,
    toolbarColor: '#ffffff',
    bgDim: 0,
    bgSize: 'cover',
    ecoMode: true,
    zoomInKey: '=',
    zoomOutKey: '-',
    panUpKey: 'ArrowUp',
    panDownKey: 'ArrowDown',
    panLeftKey: 'ArrowLeft',
    panRightKey: 'ArrowRight',
    musicPos: { x: 9700, y: 10050 },
    musicSize: { width: 300, height: 380 },
    isMusicWindowOpen: false,
    bubbleGroup: {
      isActive: false,
      layout: '3x2',
      windowIds: [],
    },
  };
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function finiteNumber(v: unknown, fallback: number, min?: number, max?: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  let n = v;
  if (min !== undefined && n < min) n = min;
  if (max !== undefined && n > max) n = max;
  return n;
}

function sanitizeStoredUrl(url: unknown): string | null {
  if (typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (trimmed === 'app://forex-calendar') return trimmed;
  if (trimmed.includes('auth.privy.io') && trimmed.includes('embedded-wallets')) {
    return 'https://velo.xyz/chart';
  }
  if (trimmed.includes('accounts.google.com/v3/signin/rejected')) {
    return 'https://www.coinglass.com';
  }
  if (trimmed.includes('contacts.google.com/widget')) {
    return 'https://docs.google.com/spreadsheets';
  }
  if (isBlockedNoiseUrl(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

/**
 * Validates and normalizes raw persisted workspace JSON against fresh per-profile defaults.
 * - `windows: []` is explicitly valid (never restored to INITIAL_WINDOWS!).
 * - Rejects malformed non-object payloads as `corrupt`.
 * - Deduplicates window IDs, clamps finite zoom/coords/dimensions, and strips dangling bubbleGroup IDs.
 */
export function normalizeWorkspacePayload(
  raw: unknown,
  defaults: WorkspaceDefaults
): NormalizeResult {
  if (!isPlainObject(raw)) {
    return { status: 'corrupt', error: 'Dữ liệu workspace không phải JSON object hợp lệ.' };
  }

  const base = createFreshProfileDefaults(defaults);
  let hadRepairs = false;

  // Windows MUST be an array if present; empty array [] is 100% valid!
  const cleanedWindows: WorkspaceWindow[] = [];
  const seenIds = new Set<string>();

  if ('windows' in raw) {
    if (!Array.isArray(raw.windows)) {
      return { status: 'corrupt', error: 'Trường windows bị hỏng (không phải mảng).' };
    }
    for (let i = 0; i < raw.windows.length; i++) {
      const item = raw.windows[i];
      if (!isPlainObject(item)) {
        hadRepairs = true;
        continue;
      }
      const url = sanitizeStoredUrl(item.url);
      if (!url) {
        hadRepairs = true;
        continue;
      }
      let id = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : `win-restored-${i + 1}`;
      if (seenIds.has(id)) {
        id = `${id}-${i + 1}`;
        hadRepairs = true;
      }
      seenIds.add(id);

      const x = finiteNumber(item.x, 9600 + i * 40, -100000, 100000);
      const y = finiteNumber(item.y, 9600 + i * 40, -100000, 100000);
      const width = finiteNumber(item.width, url === 'app://forex-calendar' ? 880 : 520, 260, 4000);
      const height = finiteNumber(item.height, url === 'app://forex-calendar' ? 620 : 400, 180, 3000);
      const zIndex = Math.round(finiteNumber(item.zIndex, i + 1, 1, 100000));

      if (x !== item.x || y !== item.y || width !== item.width || height !== item.height) {
        hadRepairs = true;
      }

      cleanedWindows.push({
        id,
        url,
        x,
        y,
        width,
        height,
        zIndex,
        autoScale: Boolean(item.autoScale),
        isFrozen: Boolean(item.isFrozen),
        isLocked: Boolean(item.isLocked),
      });
    }
  }

  const zoom = finiteNumber(raw.zoom, base.zoom, CanvasEngine.MIN_ZOOM, CanvasEngine.MAX_ZOOM);
  if (raw.zoom !== undefined && zoom !== raw.zoom) hadRepairs = true;

  const rawPan = isPlainObject(raw.pan) ? raw.pan : null;
  const pan = {
    x: finiteNumber(rawPan?.x, base.pan.x, -500000, 500000),
    y: finiteNumber(rawPan?.y, base.pan.y, -500000, 500000),
  };

  const rawMusicPos = isPlainObject(raw.musicPos) ? raw.musicPos : null;
  const musicPos = {
    x: finiteNumber(rawMusicPos?.x, base.musicPos.x, -100000, 100000),
    y: finiteNumber(rawMusicPos?.y, base.musicPos.y, -100000, 100000),
  };

  const rawMusicSize = isPlainObject(raw.musicSize) ? raw.musicSize : null;
  const musicSize = {
    width: finiteNumber(rawMusicSize?.width, base.musicSize.width, 240, 1200),
    height: finiteNumber(rawMusicSize?.height, base.musicSize.height, 220, 1000),
  };

  const validLayouts = new Set(['square', 'studio', '3x2', '2x3']);
  const rawBubble = isPlainObject(raw.bubbleGroup) ? raw.bubbleGroup : null;
  const rawLayout =
    typeof rawBubble?.layout === 'string' && validLayouts.has(rawBubble.layout)
      ? (rawBubble.layout as 'square' | 'studio' | '3x2' | '2x3')
      : '3x2';
  const rawIds = Array.isArray(rawBubble?.windowIds) ? rawBubble.windowIds : [];
  const validIds: string[] = [];
  const seenGroupIds = new Set<string>();
  for (const id of rawIds) {
    if (typeof id === 'string' && seenIds.has(id) && !seenGroupIds.has(id)) {
      seenGroupIds.add(id);
      validIds.push(id);
    } else {
      hadRepairs = true;
    }
  }
  const bubbleActive = Boolean(rawBubble?.isActive) && validIds.length > 0;

  const revision = Math.max(0, Math.floor(finiteNumber(raw.revision, 0, 0)));
  const updatedAt = Math.max(0, Math.floor(finiteNumber(raw.updatedAt, 0, 0)));

  return {
    status: 'ok',
    hadRepairs,
    data: {
      schemaVersion: WORKSPACE_SCHEMA_VERSION,
      revision,
      updatedAt,
      windows: cleanedWindows,
      zoom,
      pan,
      bgUrl: typeof raw.bgUrl === 'string' && raw.bgUrl.trim() ? raw.bgUrl : base.bgUrl,
      toolbarColor:
        typeof raw.toolbarColor === 'string' && raw.toolbarColor.trim()
          ? raw.toolbarColor
          : base.toolbarColor,
      bgDim: finiteNumber(raw.bgDim, base.bgDim, 0, 0.95),
      bgSize: typeof raw.bgSize === 'string' && raw.bgSize.trim() ? raw.bgSize : base.bgSize,
      ecoMode: typeof raw.ecoMode === 'boolean' ? raw.ecoMode : base.ecoMode,
      zoomInKey: typeof raw.zoomInKey === 'string' && raw.zoomInKey ? raw.zoomInKey : base.zoomInKey,
      zoomOutKey: typeof raw.zoomOutKey === 'string' && raw.zoomOutKey ? raw.zoomOutKey : base.zoomOutKey,
      panUpKey: typeof raw.panUpKey === 'string' && raw.panUpKey ? raw.panUpKey : base.panUpKey,
      panDownKey: typeof raw.panDownKey === 'string' && raw.panDownKey ? raw.panDownKey : base.panDownKey,
      panLeftKey: typeof raw.panLeftKey === 'string' && raw.panLeftKey ? raw.panLeftKey : base.panLeftKey,
      panRightKey: typeof raw.panRightKey === 'string' && raw.panRightKey ? raw.panRightKey : base.panRightKey,
      musicPos,
      musicSize,
      isMusicWindowOpen: Boolean(raw.isMusicWindowOpen),
      bubbleGroup: {
        isActive: bubbleActive,
        layout: rawLayout,
        windowIds: validIds,
      },
    },
  };
}

function unwrapBackendLoad(dbInput: unknown): {
  kind: 'valid' | 'missing' | 'corrupt' | 'ioError';
  rawData?: unknown;
  warning?: string;
  error?: string;
} {
  if (dbInput === null || dbInput === undefined) {
    return { kind: 'missing' };
  }
  if (isPlainObject(dbInput) && typeof dbInput.status === 'string') {
    if (dbInput.status === 'missing') {
      return { kind: 'missing' };
    }
    if (dbInput.status === 'corrupt') {
      return {
        kind: 'corrupt',
        error:
          typeof dbInput.error === 'string' && dbInput.error
            ? dbInput.error
            : 'Tệp hồ sơ trên đĩa bị hỏng (corrupt JSON).',
      };
    }
    if (dbInput.status === 'ioError') {
      return {
        kind: 'ioError',
        error:
          typeof dbInput.error === 'string' && dbInput.error
            ? dbInput.error
            : 'Lỗi I/O khi đọc tệp hồ sơ trên đĩa.',
      };
    }
    if (dbInput.status === 'valid') {
      return {
        kind: 'valid',
        rawData: dbInput.data,
        warning: typeof dbInput.warning === 'string' ? dbInput.warning : undefined,
      };
    }
  }
  // Direct legacy/plain object or malformed non-object passed in tests
  return { kind: 'valid', rawData: dbInput };
}

/**
 * Reconciles backend DB load result (`valid` | `missing` | `corrupt` | `ioError`) vs LocalStorage fallback
 * by selecting the newest valid revision.
 * Strictly distinguishes `empty` (genuinely missing everywhere) from `corrupt` / `ioError` so
 * backend read/corruption failures NEVER turn into preset defaults or overwrite original disk bytes.
 */
export function pickNewestValidWorkspace(
  dbInput: unknown,
  localRaw: unknown,
  defaults: WorkspaceDefaults
): ReconcileResult {
  const db = unwrapBackendLoad(dbInput);
  const hasLocal = localRaw !== null && localRaw !== undefined;

  if (db.kind === 'missing' && !hasLocal) {
    return { status: 'empty' };
  }

  const dbNorm =
    db.kind === 'valid' ? normalizeWorkspacePayload(db.rawData, defaults) : null;
  const localNorm = hasLocal ? normalizeWorkspacePayload(localRaw, defaults) : null;

  const dbOk = dbNorm && dbNorm.status === 'ok' ? dbNorm : null;
  const localOk = localNorm && localNorm.status === 'ok' ? localNorm : null;

  // Backend reported explicit Corrupt or IoError:
  if (db.kind === 'corrupt' || db.kind === 'ioError') {
    if (localOk) {
      return {
        status: 'ok',
        source: 'local',
        data: localOk.data,
        hadRepairs: localOk.hadRepairs,
        protectDisk: true,
        warning: db.error,
      };
    }
    return db.kind === 'ioError'
      ? { status: 'ioError', error: db.error || 'Lỗi đọc đĩa.', protectDisk: true }
      : { status: 'corrupt', error: db.error || 'Dữ liệu hồ sơ bị hỏng.', protectDisk: true };
  }

  if (dbOk && localOk) {
    const dbRev = dbOk.data.revision ?? 0;
    const localRev = localOk.data.revision ?? 0;
    if (localRev > dbRev) {
      return {
        status: 'ok',
        source: 'local',
        data: localOk.data,
        hadRepairs: localOk.hadRepairs,
        protectDisk: false,
        warning: db.warning,
      };
    }
    if (dbRev > localRev) {
      return {
        status: 'ok',
        source: 'db',
        data: dbOk.data,
        hadRepairs: dbOk.hadRepairs,
        protectDisk: false,
        warning: db.warning,
      };
    }
    const dbTs = dbOk.data.updatedAt ?? 0;
    const localTs = localOk.data.updatedAt ?? 0;
    if (localTs > dbTs) {
      return {
        status: 'ok',
        source: 'local',
        data: localOk.data,
        hadRepairs: localOk.hadRepairs,
        protectDisk: false,
        warning: db.warning,
      };
    }
    return {
      status: 'ok',
      source: 'db',
      data: dbOk.data,
      hadRepairs: dbOk.hadRepairs,
      protectDisk: false,
      warning: db.warning,
    };
  }

  if (dbOk) {
    return {
      status: 'ok',
      source: 'db',
      data: dbOk.data,
      hadRepairs: dbOk.hadRepairs,
      protectDisk: false,
      warning: db.warning,
    };
  }

  if (localOk) {
    return {
      status: 'ok',
      source: 'local',
      data: localOk.data,
      hadRepairs: localOk.hadRepairs,
      protectDisk: dbNorm?.status === 'corrupt',
      warning: dbNorm?.status === 'corrupt' ? dbNorm.error : undefined,
    };
  }

  const errMsg =
    (dbNorm?.status === 'corrupt' ? dbNorm.error : '') ||
    (localNorm?.status === 'corrupt' ? localNorm.error : 'Dữ liệu hồ sơ bị hỏng.');
  return { status: 'corrupt', error: errMsg, protectDisk: true };
}
