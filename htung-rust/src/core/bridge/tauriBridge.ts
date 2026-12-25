import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';

// ============================================================================
// Shared Types (synced with .crewcode/collab/CONTRACT.md)
// ============================================================================

export interface WorkspaceWindow {
  id: string;
  url: string;
  x: number;
  y: number;
  width: number;
  height: number;
  zIndex: number;
  autoScale: boolean;
  isFrozen?: boolean;
  isLocked?: boolean;
}

export interface WorkspaceData {
  schemaVersion?: number;
  revision?: number;
  updatedAt?: number;
  windows: WorkspaceWindow[];
  zoom: number;
  pan: { x: number; y: number };
  bgUrl: string;
  toolbarColor: string;
  bgDim: number;
  bgSize: string;
  ecoMode: boolean;
  zoomInKey: string;
  zoomOutKey: string;
  panUpKey: string;
  panDownKey: string;
  panLeftKey: string;
  panRightKey: string;
  musicPos: { x: number; y: number };
  musicSize: { width: number; height: number };
  isMusicWindowOpen: boolean;
  bubbleGroup?: {
    isActive: boolean;
    layout: '3x2' | '2x3' | 'square' | 'studio';
    windowIds: string[];
  };
}

export interface CalendarEvent {
  title: string;
  country: string;
  date: string;
  impact: string;
  forecast: string;
  previous: string;
  allDay?: boolean;
}

export interface ForexCalendarResponse {
  events: CalendarEvent[];
  fetchedAt: number | null;
  cachedAt: number | null;
  stale: boolean;
  source: string;
  droppedCount?: number;
  error?: string;
}

export interface CleanMemoryResult {
  success: boolean;
  freedWebviews: number;
  note?: string;
  error?: string;
}

export type WebviewActionType = 'back' | 'forward' | 'reload' | 'stop';

export interface WebviewSpawnArgs {
  id: string;
  url: string;
  x: number;
  y: number;
  width: number;
  height: number;
  zoomFactor?: number;
  zOrder?: number;
}

export interface WebviewSetBoundsArgs {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  visible: boolean;
  zoomFactor?: number;
  zOrder?: number;
  suspendWhenHidden?: boolean;
  generation?: number;
}

export interface WebviewUnfreezeArgs {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  zoomFactor?: number;
  fallbackUrl?: string;
  zOrder?: number;
}

export interface WebviewNavigatedPayload {
  id: string;
  url: string;
  canGoBack?: boolean;
  canGoForward?: boolean;
  generation?: number;
}

export interface WebviewLoadingPayload {
  id: string;
  isLoading: boolean;
  generation?: number;
}

// ============================================================================
// Runtime Detection
// ============================================================================

export function isTauriRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  return '__TAURI_INTERNALS__' in window || '__TAURI__' in window;
}

// ============================================================================
// 1. Storage & Persistence Commands
// ============================================================================

export type LoadWorkspaceResult =
  | {
      status: 'valid';
      data: WorkspaceData;
      recoveredFromBackup: boolean;
      warning?: string;
    }
  | { status: 'missing' }
  | { status: 'corrupt'; error: string }
  | { status: 'ioError'; error: string };

export async function loadWorkspace(accountId: string): Promise<LoadWorkspaceResult> {
  if (!isTauriRuntime()) return { status: 'missing' };
  return invoke<LoadWorkspaceResult>('load_workspace', { accountId });
}

export async function saveWorkspace(
  accountId: string,
  data: WorkspaceData
): Promise<{ ok: boolean }> {
  if (!isTauriRuntime()) return { ok: false };
  return invoke<{ ok: boolean }>('save_workspace', { accountId, data });
}

// ============================================================================
// 2. Forex Calendar Command
// ============================================================================

export async function fetchForexCalendar(
  forceRefresh = false
): Promise<ForexCalendarResponse | CalendarEvent[] | { error: string }> {
  if (isTauriRuntime()) {
    return invoke<ForexCalendarResponse | CalendarEvent[] | { error: string }>(
      'fetch_forex_calendar',
      { forceRefresh }
    );
  }
  // Browser fallback when running Vite dev outside Tauri
  const res = await fetch('https://nfs.faireconomy.media/ff_calendar_thisweek.json');
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return res.json();
}

// ============================================================================
// 3. System & Memory Commands
// ============================================================================

export async function cleanMemory(): Promise<CleanMemoryResult> {
  if (!isTauriRuntime()) {
    return { success: false, freedWebviews: 0, error: 'Not running in Tauri runtime' };
  }
  return invoke<CleanMemoryResult>('clean_memory');
}

export async function openExternal(targetUrl: string): Promise<{ ok: boolean }> {
  if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) {
    return { ok: false };
  }
  if (isTauriRuntime()) {
    return invoke<{ ok: boolean }>('open_external', { targetUrl });
  }
  window.open(targetUrl, '_blank', 'noopener,noreferrer');
  return { ok: true };
}

// ============================================================================
// 4. Multi-WebView2 & Smart Hibernation Commands
// ============================================================================

export async function webviewSpawn(
  args: WebviewSpawnArgs
): Promise<{ ok: boolean; id: string; generation?: number }> {
  if (!isTauriRuntime()) return { ok: false, id: args.id };
  return invoke<{ ok: boolean; id: string; generation?: number }>('webview_spawn', { ...args });
}

export async function webviewSetBounds(
  args: WebviewSetBoundsArgs
): Promise<{ ok: boolean }> {
  if (!isTauriRuntime()) return { ok: false };
  return invoke<{ ok: boolean }>('webview_set_bounds', { ...args });
}

export async function webviewNavigate(
  id: string,
  url: string,
  generation?: number
): Promise<{ ok: boolean }> {
  if (!isTauriRuntime()) return { ok: false };
  return invoke<{ ok: boolean }>('webview_navigate', { id, url, generation });
}

export async function webviewAction(
  id: string,
  action: WebviewActionType,
  generation?: number
): Promise<{ ok: boolean }> {
  if (!isTauriRuntime()) return { ok: false };
  return invoke<{ ok: boolean }>('webview_action', { id, action, generation });
}

export async function webviewFreeze(
  id: string,
  generation?: number
): Promise<{ ok: boolean; lastUrl?: string }> {
  if (!isTauriRuntime()) return { ok: false };
  return invoke<{ ok: boolean; lastUrl?: string }>('webview_freeze', { id, generation });
}

export async function webviewUnfreeze(
  args: WebviewUnfreezeArgs
): Promise<{ ok: boolean; url?: string; generation?: number }> {
  if (!isTauriRuntime()) return { ok: false };
  return invoke<{ ok: boolean; url?: string; generation?: number }>('webview_unfreeze', { ...args });
}

export async function webviewClose(
  id: string,
  generation?: number
): Promise<{ ok: boolean }> {
  if (!isTauriRuntime()) return { ok: false };
  return invoke<{ ok: boolean }>('webview_close', { id, generation });
}

// ============================================================================
// 5. Backend -> Frontend Events
// ============================================================================

export async function onWebviewNavigated(
  handler: (payload: WebviewNavigatedPayload) => void
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<WebviewNavigatedPayload>('webview:navigated', (event) => {
    handler(event.payload);
  });
}

export async function onWebviewLoading(
  handler: (payload: WebviewLoadingPayload) => void
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<WebviewLoadingPayload>('webview:loading', (event) => {
    handler(event.payload);
  });
}
