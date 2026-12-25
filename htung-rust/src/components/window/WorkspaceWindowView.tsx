import { useState, useEffect, useRef, useCallback } from 'react';
import { ForexCalendar } from '../../ForexCalendar';
import {
  isTauriRuntime,
  openExternal,
  webviewSpawn,
  webviewSetBounds,
  webviewNavigate,
  webviewAction,
  webviewFreeze,
  webviewUnfreeze,
  webviewClose,
  onWebviewNavigated,
  onWebviewLoading,
  type WorkspaceWindow,
} from '../../core/bridge/tauriBridge';
import {
  DEFAULT_SAFE_INSETS,
  isBlockedNoiseUrl,
  normalizeAndValidateUrl,
} from '../../core/window/windowPlacement';

export type { WorkspaceWindow };

export const CHROME_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function formatDisplayUrl(url: string): string {
  if (!url) return '';
  if (url.startsWith('app://')) return url;
  try {
    const parsed = new URL(url);
    let display = parsed.host + parsed.pathname + parsed.search + parsed.hash;
    if (display.endsWith('/') && parsed.pathname === '/') {
      display = display.slice(0, -1);
    }
    return display;
  } catch {
    return url.replace(/^https?:\/\//, '');
  }
}

function isHttpsUrl(url: string): boolean {
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

function computeZoomFactor(width: number, autoScale: boolean): number {
  if (!autoScale) return 1;
  if (width > 1200) {
    return Number((width / 1200).toFixed(3));
  }
  if (width < 1050) {
    return Number(Math.min(1, Math.max(0.55, width / 1050)).toFixed(3));
  }
  return 1;
}

export interface WorkspaceWindowViewProps {
  win: WorkspaceWindow;
  isDragging: boolean;
  ecoMode: boolean;
  canvasZoom?: number;
  canvasPan?: { x: number; y: number };
  isOverlayHidden?: boolean;
  occlusionReason?: string | null;
  spawnDelayMs?: number;
  onHeaderPointerDown?: (e: React.PointerEvent<HTMLDivElement>) => void;
  onStatusChange?: (status: 'active' | 'loading' | 'frozen' | 'hidden' | 'error', errorMessage?: string) => void;
  onNativeGenChange?: (generation: number | null) => void;
  onNativeCloseError?: (generation: number | undefined, errorMessage: string) => void;
  onToggleAutoScale: () => void;
  onToggleFreeze: () => void;
  onToggleLock: () => void;
  onClose: () => void;
  onUpdateUrl: (url: string) => void;
  onResetWindowSize?: () => void;
}

interface LastBoundsSnapshot {
  x: number;
  y: number;
  width: number;
  height: number;
  visible: boolean;
  zoomFactor: number;
  zOrder: number;
  suspendWhenHidden: boolean;
}

export function WorkspaceWindowView({
  win,
  isDragging,
  ecoMode,
  canvasZoom = 1,
  canvasPan,
  isOverlayHidden = false,
  occlusionReason = null,
  spawnDelayMs = 0,
  onHeaderPointerDown,
  onStatusChange,
  onNativeGenChange,
  onNativeCloseError,
  onToggleAutoScale,
  onToggleFreeze,
  onToggleLock,
  onClose,
  onUpdateUrl,
  onResetWindowSize,
}: WorkspaceWindowViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const isInternalNavRef = useRef(false);
  const winUrlRef = useRef(win.url);
  const winZIndexRef = useRef(win.zIndex);
  const onUpdateUrlRef = useRef(onUpdateUrl);
  const onStatusChangeRef = useRef(onStatusChange);
  const onNativeGenChangeRef = useRef(onNativeGenChange);
  const onNativeCloseErrorRef = useRef(onNativeCloseError);
  const isEditingUrlRef = useRef(false);

  // Per-window lifecycle state machine, generation token & single-in-flight coalesced bounds (P0-04, R2-4)
  const mountedRef = useRef(true);
  const lifecycleGenRef = useRef(0);
  const activeBackendGenRef = useRef<number | null>(null);
  const opChainRef = useRef<Promise<void>>(Promise.resolve());
  const spawnedRef = useRef(false);
  const prevFrozenRef = useRef<boolean>(Boolean(win.isFrozen));
  const lastBoundsRef = useRef<LastBoundsSnapshot | null>(null);
  const boundsInFlightRef = useRef(false);
  const pendingBoundsRef = useRef<{ snapshot: LastBoundsSnapshot; force: boolean; seq: number } | null>(null);
  const boundsSeqRef = useRef(0);
  const boundsRetryTimerRef = useRef<number | null>(null);
  const boundsRetryCountRef = useRef(0);
  const rafSyncRef = useRef<number | null>(null);
  const retryTimersRef = useRef<number[]>([]);

  const [activeSrc, setActiveSrc] = useState(win.url);
  const [iframeReloadKey, setIframeReloadKey] = useState(0);
  const [canGoBack, setCanGoBack] = useState(false);
  const [canGoForward, setCanGoForward] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [navError, setNavError] = useState<string | null>(null);
  const [currentUrl, setCurrentUrl] = useState(win.url);
  const [urlInput, setUrlInput] = useState(win.url);
  const [isEditingUrl, setIsEditingUrl] = useState(false);

  const isForexApp = win.url === 'app://forex-calendar';
  const isNative = isTauriRuntime();

  const enqueueOp = useCallback((task: () => Promise<void>) => {
    opChainRef.current = opChainRef.current
      .then(task)
      .catch((err) => {
        console.warn(`[WebView2] queued op error for ${win.id}:`, err);
      });
    return opChainRef.current;
  }, [win.id]);

  const [prevWinUrl, setPrevWinUrl] = useState(win.url);
  if (win.url !== prevWinUrl) {
    setPrevWinUrl(win.url);
    setCurrentUrl(win.url);
    if (!isEditingUrl) {
      setUrlInput(win.url);
    }
    if (!isInternalNavRef.current && !win.isFrozen) {
      setActiveSrc(win.url);
    }
    isInternalNavRef.current = false;
  }

  useEffect(() => {
    winUrlRef.current = win.url;
  }, [win.url]);

  useEffect(() => {
    winZIndexRef.current = win.zIndex;
  }, [win.zIndex]);

  useEffect(() => {
    onUpdateUrlRef.current = onUpdateUrl;
  }, [onUpdateUrl]);

  useEffect(() => {
    onStatusChangeRef.current = onStatusChange;
  }, [onStatusChange]);

  useEffect(() => {
    onNativeGenChangeRef.current = onNativeGenChange;
  }, [onNativeGenChange]);

  useEffect(() => {
    onNativeCloseErrorRef.current = onNativeCloseError;
  }, [onNativeCloseError]);

  const setActiveBackendGen = useCallback((gen: number | null) => {
    activeBackendGenRef.current = gen;
    onNativeGenChangeRef.current?.(gen);
  }, []);

  useEffect(() => {
    isEditingUrlRef.current = isEditingUrl;
  }, [isEditingUrl]);

  // Report live status back to Window Manager menu
  useEffect(() => {
    if (win.isFrozen) {
      onStatusChangeRef.current?.('frozen');
    } else if (navError) {
      onStatusChangeRef.current?.('error', navError);
    } else if (isOverlayHidden) {
      onStatusChangeRef.current?.('hidden');
    } else if (isLoading) {
      onStatusChangeRef.current?.('loading');
    } else {
      onStatusChangeRef.current?.('active');
    }
  }, [win.isFrozen, navError, isOverlayHidden, isLoading]);

  const measureHostBounds = useCallback((): LastBoundsSnapshot | null => {
    const el = containerRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const width = Math.max(0, Math.round(rect.width));
    const height = Math.max(0, Math.round(rect.height));
    const x = Math.round(rect.left);
    const y = Math.round(rect.top);

    // P0-05: Keep native WebView2 strictly clear of fixed Top Dock & Left Sidebar Dock
    const overlapsTopDock =
      rect.top < DEFAULT_SAFE_INSETS.top - 4 &&
      rect.right > window.innerWidth * 0.15 &&
      rect.left < window.innerWidth * 0.85;
    const overlapsLeftDock =
      rect.left < DEFAULT_SAFE_INSETS.left - 4 &&
      rect.bottom > window.innerHeight * 0.2 &&
      rect.top < window.innerHeight * 0.8;

    const inViewport =
      width > 4 &&
      height > 4 &&
      rect.bottom > DEFAULT_SAFE_INSETS.top &&
      rect.right > DEFAULT_SAFE_INSETS.left &&
      rect.top < window.innerHeight &&
      rect.left < window.innerWidth;

    const visible =
      !win.isFrozen &&
      !isOverlayHidden &&
      !navError &&
      inViewport &&
      !overlapsTopDock &&
      !overlapsLeftDock;

    const zoomFactor = computeZoomFactor(width || el.clientWidth, win.autoScale);
    return {
      x,
      y,
      width,
      height,
      visible,
      zoomFactor,
      zOrder: winZIndexRef.current,
      suspendWhenHidden: ecoMode && !visible,
    };
  }, [win.isFrozen, win.autoScale, isOverlayHidden, navError, ecoMode]);

  // [R2-4] Single-in-flight coalesced bounds pump with ACK-gated cache & bounded retries.
  // - Never writes `lastBoundsRef` BEFORE backend ACK.
  // - Priority `visible: false` (e.g. popup/modal) immediately supersedes older queued `visible: true`.
  const drainBoundsQueue = useCallback(() => {
    if (boundsInFlightRef.current) return;
    const item = pendingBoundsRef.current;
    if (!item) return;
    pendingBoundsRef.current = null;

    if (!isNative || isForexApp || !spawnedRef.current || win.isFrozen) return;
    const targetGen = activeBackendGenRef.current;
    if (targetGen === null) return;

    const { snapshot, force, seq } = item;
    const prev = lastBoundsRef.current;
    if (
      !force &&
      prev &&
      prev.x === snapshot.x &&
      prev.y === snapshot.y &&
      prev.width === snapshot.width &&
      prev.height === snapshot.height &&
      prev.visible === snapshot.visible &&
      prev.zOrder === snapshot.zOrder &&
      prev.suspendWhenHidden === snapshot.suspendWhenHidden &&
      Math.abs(prev.zoomFactor - snapshot.zoomFactor) <= 0.02
    ) {
      return;
    }

    boundsInFlightRef.current = true;
    webviewSetBounds({
      id: win.id,
      x: snapshot.x,
      y: snapshot.y,
      width: Math.max(1, snapshot.width),
      height: Math.max(1, snapshot.height),
      visible: snapshot.visible,
      zoomFactor: snapshot.zoomFactor,
      zOrder: snapshot.zOrder,
      suspendWhenHidden: snapshot.suspendWhenHidden,
      generation: targetGen,
    })
      .then((res) => {
        boundsInFlightRef.current = false;
        if (!mountedRef.current || activeBackendGenRef.current !== targetGen) return;
        if (res?.ok && seq === boundsSeqRef.current) {
          // Only cache AFTER real backend ACK matching both generation AND latest sequence!
          lastBoundsRef.current = snapshot;
          boundsRetryCountRef.current = 0;
        }
        if (pendingBoundsRef.current) {
          drainBoundsQueue();
        }
      })
      .catch((err) => {
        boundsInFlightRef.current = false;
        if (!mountedRef.current || !spawnedRef.current || activeBackendGenRef.current !== targetGen) {
          return;
        }
        // Do NOT cache failed bounds — allow immediate retry!
        lastBoundsRef.current = null;
        console.warn(`[WebView2] set_bounds failed for ${win.id} (gen=${targetGen}):`, err);

        if (pendingBoundsRef.current) {
          drainBoundsQueue();
          return;
        }
        if (boundsRetryCountRef.current < 3) {
          boundsRetryCountRef.current += 1;
          const retrySeq = ++boundsSeqRef.current;
          if (boundsRetryTimerRef.current !== null) {
            window.clearTimeout(boundsRetryTimerRef.current);
          }
          boundsRetryTimerRef.current = window.setTimeout(() => {
            boundsRetryTimerRef.current = null;
            if (!mountedRef.current || activeBackendGenRef.current !== targetGen) return;
            const fresh = measureHostBounds();
            if (fresh) {
              pendingBoundsRef.current = { snapshot: fresh, force: true, seq: retrySeq };
              drainBoundsQueue();
            }
          }, 150 * boundsRetryCountRef.current);
        }
      });
  }, [isNative, isForexApp, win.id, win.isFrozen, measureHostBounds]);

  const syncBoundsNow = useCallback(
    (force = false) => {
      if (!isNative || isForexApp || !spawnedRef.current || win.isFrozen) return;
      if (activeBackendGenRef.current === null) return;
      const next = measureHostBounds();
      if (!next) return;

      const seq = ++boundsSeqRef.current;
      // Priority hide: if overlay/popup is open (`visible: false`), force immediate supersede!
      const forceEffective = force || !next.visible;
      pendingBoundsRef.current = { snapshot: next, force: forceEffective, seq };
      drainBoundsQueue();
    },
    [isNative, isForexApp, win.isFrozen, measureHostBounds, drainBoundsQueue]
  );

  const scheduleBoundsSync = useCallback(
    (force = false) => {
      if (rafSyncRef.current !== null) {
        cancelAnimationFrame(rafSyncRef.current);
      }
      rafSyncRef.current = requestAnimationFrame(() => {
        rafSyncRef.current = null;
        syncBoundsNow(force);
      });
    },
    [syncBoundsNow]
  );

  const clearRetryTimers = useCallback(() => {
    for (const id of retryTimersRef.current) {
      window.clearTimeout(id);
    }
    retryTimersRef.current = [];
    if (boundsRetryTimerRef.current !== null) {
      window.clearTimeout(boundsRetryTimerRef.current);
      boundsRetryTimerRef.current = null;
    }
    pendingBoundsRef.current = null;
    boundsRetryCountRef.current = 0;
  }, []);

  const supervisedNativeClose = useCallback(
    async (genToken: number | undefined) => {
      let lastErr: unknown = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          await webviewClose(win.id, genToken);
          return;
        } catch (err) {
          lastErr = err;
        }
      }
      const msg = lastErr instanceof Error ? lastErr.message : String(lastErr);
      console.error(`[WebView2] Supervised close failed for ${win.id} (gen=${genToken}):`, msg);
      onNativeCloseErrorRef.current?.(genToken, msg);
    },
    [win.id]
  );

  const performSpawn = useCallback(
    (gen: number, targetUrl: string) => {
      return enqueueOp(async () => {
        if (!mountedRef.current || lifecycleGenRef.current !== gen) return;
        const bounds = measureHostBounds() || {
          x: Math.round(win.x),
          y: Math.round(win.y),
          width: Math.max(1, Math.round(win.width)),
          height: Math.max(1, Math.round(win.height)),
          visible: !isOverlayHidden,
          zoomFactor: computeZoomFactor(win.width, win.autoScale),
          zOrder: winZIndexRef.current,
          suspendWhenHidden: false,
        };

        setIsLoading(true);
        setNavError(null);

        try {
          const res = await webviewSpawn({
            id: win.id,
            url: targetUrl,
            x: bounds.x,
            y: bounds.y,
            width: Math.max(1, bounds.width),
            height: Math.max(1, bounds.height),
            zoomFactor: bounds.zoomFactor,
            zOrder: bounds.zOrder,
          });

          // Late ack after unmount or newer generation -> immediately destroy exact orphan generation! (P0-04, R2-4)
          if (!mountedRef.current || lifecycleGenRef.current !== gen) {
            await supervisedNativeClose(res.generation);
            return;
          }

          if (res.ok) {
            spawnedRef.current = true;
            setActiveBackendGen(res.generation ?? null);
            lastBoundsRef.current = null;
            scheduleBoundsSync(true);
            clearRetryTimers();
            retryTimersRef.current.push(
              window.setTimeout(() => {
                if (mountedRef.current && lifecycleGenRef.current === gen) scheduleBoundsSync(true);
              }, 180),
              window.setTimeout(() => {
                if (mountedRef.current && lifecycleGenRef.current === gen) scheduleBoundsSync(true);
              }, 550)
            );
          } else {
            setIsLoading(false);
            setNavError('Không thể khởi tạo WebView2 cho trang này.');
          }
        } catch (err) {
          if (!mountedRef.current || lifecycleGenRef.current !== gen) return;
          setIsLoading(false);
          setNavError(err instanceof Error ? err.message : String(err));
        }
      });
    },
    [
      enqueueOp,
      measureHostBounds,
      win.id,
      win.x,
      win.y,
      win.width,
      win.height,
      win.autoScale,
      isOverlayHidden,
      scheduleBoundsSync,
      clearRetryTimers,
    ]
  );

  // 1. Mount / Unmount lifecycle: serialized spawn + guaranteed orphan cleanup (P0-04, P1-09 staggered spawn)
  useEffect(() => {
    mountedRef.current = true;
    if (!isNative || isForexApp) {
      return () => {
        mountedRef.current = false;
      };
    }

    const gen = ++lifecycleGenRef.current;
    let delayTimer: number | null = null;

    if (!win.isFrozen) {
      if (spawnDelayMs > 0) {
        delayTimer = window.setTimeout(() => {
          if (mountedRef.current && lifecycleGenRef.current === gen) {
            performSpawn(gen, winUrlRef.current);
          }
        }, spawnDelayMs);
      } else {
        performSpawn(gen, winUrlRef.current);
      }
    }

    return () => {
      mountedRef.current = false;
      lifecycleGenRef.current += 1;
      if (delayTimer !== null) {
        window.clearTimeout(delayTimer);
      }
      clearRetryTimers();
      if (rafSyncRef.current !== null) {
        cancelAnimationFrame(rafSyncRef.current);
        rafSyncRef.current = null;
      }
      const closingGen = activeBackendGenRef.current ?? undefined;
      spawnedRef.current = false;
      setActiveBackendGen(null);
      lastBoundsRef.current = null;
      // Serialize generation-pinned close AFTER any in-flight spawn so StrictMode/profile switch never touches a newer handle!
      enqueueOp(async () => {
        if (closingGen !== undefined) {
          await supervisedNativeClose(closingGen);
        }
      });
    };
    // Only run on mount/unmount or switching between forex app & web URL
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isNative, isForexApp, win.id]);

  // 2. Smart RAM Hibernation: serialized freeze / unfreeze with generation guard (P0-04)
  useEffect(() => {
    if (!isNative || isForexApp) return;

    const nowFrozen = Boolean(win.isFrozen);
    const wasFrozen = prevFrozenRef.current;
    prevFrozenRef.current = nowFrozen;

    if (nowFrozen === wasFrozen) return;

    const gen = ++lifecycleGenRef.current;

    if (nowFrozen) {
      clearRetryTimers();
      lastBoundsRef.current = null;
      setIsLoading(false);
      setNavError(null);
      enqueueOp(async () => {
        try {
          const curGen = activeBackendGenRef.current ?? undefined;
          const res = await webviewFreeze(win.id, curGen);
          if (!mountedRef.current || lifecycleGenRef.current !== gen) return;
          spawnedRef.current = false;
          setActiveBackendGen(null);
          if (res.lastUrl && !isBlockedNoiseUrl(res.lastUrl)) {
            setCurrentUrl(res.lastUrl);
          }
        } catch (err) {
          if (mountedRef.current && lifecycleGenRef.current === gen) {
            setNavError(`Đóng băng thất bại: ${err instanceof Error ? err.message : String(err)}`);
          }
        }
      });
    } else {
      enqueueOp(async () => {
        if (!mountedRef.current || lifecycleGenRef.current !== gen) return;
        const bounds = measureHostBounds() || {
          x: Math.round(win.x),
          y: Math.round(win.y),
          width: Math.max(1, Math.round(win.width)),
          height: Math.max(1, Math.round(win.height)),
          visible: !isOverlayHidden,
          zoomFactor: computeZoomFactor(win.width, win.autoScale),
          zOrder: winZIndexRef.current,
          suspendWhenHidden: false,
        };
        setIsLoading(true);
        setNavError(null);

        try {
          const unfreezeRes = await webviewUnfreeze({
            id: win.id,
            x: bounds.x,
            y: bounds.y,
            width: Math.max(1, bounds.width),
            height: Math.max(1, bounds.height),
            zoomFactor: bounds.zoomFactor,
            fallbackUrl: winUrlRef.current,
            zOrder: bounds.zOrder,
          });

          if (!mountedRef.current || lifecycleGenRef.current !== gen) {
            await supervisedNativeClose(unfreezeRes.generation);
            return;
          }

          if (unfreezeRes.ok) {
            spawnedRef.current = true;
            setActiveBackendGen(unfreezeRes.generation ?? null);
            lastBoundsRef.current = null;
            scheduleBoundsSync(true);
            return;
          }

          const spawnRes = await webviewSpawn({
            id: win.id,
            url: winUrlRef.current,
            x: bounds.x,
            y: bounds.y,
            width: Math.max(1, bounds.width),
            height: Math.max(1, bounds.height),
            zoomFactor: bounds.zoomFactor,
            zOrder: bounds.zOrder,
          });

          if (!mountedRef.current || lifecycleGenRef.current !== gen) {
            await supervisedNativeClose(spawnRes.generation);
            return;
          }

          if (spawnRes.ok) {
            spawnedRef.current = true;
            setActiveBackendGen(spawnRes.generation ?? null);
            lastBoundsRef.current = null;
            scheduleBoundsSync(true);
          } else {
            setIsLoading(false);
            setNavError('Không thể khôi phục cửa sổ từ trạng thái đóng băng.');
          }
        } catch (err) {
          if (mountedRef.current && lifecycleGenRef.current === gen) {
            setIsLoading(false);
            setNavError(err instanceof Error ? err.message : String(err));
          }
        }
      });
    }
  }, [
    isNative,
    isForexApp,
    win.id,
    win.isFrozen,
    win.x,
    win.y,
    win.width,
    win.height,
    win.autoScale,
    isOverlayHidden,
    measureHostBounds,
    scheduleBoundsSync,
    clearRetryTimers,
    enqueueOp,
  ]);

  // 3. Sync WebView2 bounds + zOrder on Pan / Zoom / Drag / Resize / Overlay / AutoScale changes
  useEffect(() => {
    if (!isNative || isForexApp || win.isFrozen) return;
    scheduleBoundsSync();
  }, [
    isNative,
    isForexApp,
    win.isFrozen,
    win.x,
    win.y,
    win.width,
    win.height,
    win.zIndex,
    win.autoScale,
    canvasZoom,
    canvasPan?.x,
    canvasPan?.y,
    isDragging,
    isOverlayHidden,
    navError,
    ecoMode,
    scheduleBoundsSync,
  ]);

  useEffect(() => {
    if (!isNative || isForexApp || win.isFrozen) return;
    const container = containerRef.current;
    if (!container) return;

    const observer = new ResizeObserver(() => {
      scheduleBoundsSync();
    });
    observer.observe(container);

    const handleWinResize = () => scheduleBoundsSync(true);
    window.addEventListener('resize', handleWinResize);

    return () => {
      observer.disconnect();
      window.removeEventListener('resize', handleWinResize);
    };
  }, [isNative, isForexApp, win.isFrozen, scheduleBoundsSync]);

  // 4. Listen to Backend -> Frontend WebView2 events (stable subscription — never depends on inline callbacks!)
  useEffect(() => {
    if (!isNative || isForexApp) return;

    let unlistenNav: (() => void) | null = null;
    let unlistenLoad: (() => void) | null = null;
    let disposed = false;

    onWebviewNavigated((payload) => {
      if (disposed || payload.id !== win.id) return;
      if (
        payload.generation !== undefined &&
        activeBackendGenRef.current !== null &&
        payload.generation < activeBackendGenRef.current
      ) {
        return; // Ignore stale generation event
      }
      if (typeof payload.canGoBack === 'boolean') setCanGoBack(payload.canGoBack);
      if (typeof payload.canGoForward === 'boolean') setCanGoForward(payload.canGoForward);

      const navUrl = payload.url;
      if (
        navUrl &&
        !navUrl.startsWith('about:blank') &&
        !navUrl.startsWith('chrome-extension:')
      ) {
        if (isBlockedNoiseUrl(navUrl)) {
          return;
        }
        setNavError(null);
        setCurrentUrl(navUrl);
        if (!isEditingUrlRef.current) {
          setUrlInput(navUrl);
        }
        // Only persist clean non-transient URLs (avoid saving intermediate OAuth callback tokens)
        const isTransientOAuth =
          navUrl.includes('/google_auth/callback') || navUrl.includes('accounts.google.com/o/oauth2');
        if (
          !isTransientOAuth &&
          navUrl !== winUrlRef.current &&
          !winUrlRef.current.startsWith('app://')
        ) {
          isInternalNavRef.current = true;
          onUpdateUrlRef.current(navUrl);
        }
      }
    }).then((fn) => {
      if (disposed) fn();
      else unlistenNav = fn;
    });

    onWebviewLoading((payload) => {
      if (disposed || payload.id !== win.id) return;
      if (
        payload.generation !== undefined &&
        activeBackendGenRef.current !== null &&
        payload.generation < activeBackendGenRef.current
      ) {
        return;
      }
      setIsLoading(payload.isLoading);
    }).then((fn) => {
      if (disposed) fn();
      else unlistenLoad = fn;
    });

    return () => {
      disposed = true;
      unlistenNav?.();
      unlistenLoad?.();
    };
  }, [isNative, isForexApp, win.id]);

  const handleGoBack = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!isNative || win.isFrozen || !canGoBack) return;
    webviewAction(win.id, 'back', activeBackendGenRef.current ?? undefined).catch((err) => {
      setNavError(err instanceof Error ? err.message : String(err));
    });
  };

  const handleGoForward = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!isNative || win.isFrozen || !canGoForward) return;
    webviewAction(win.id, 'forward', activeBackendGenRef.current ?? undefined).catch((err) => {
      setNavError(err instanceof Error ? err.message : String(err));
    });
  };

  const handleReload = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (win.isFrozen) return;
    if (!isNative) {
      // Browser fallback: real iframe reload
      setIframeReloadKey((k) => k + 1);
      return;
    }
    if (navError || !spawnedRef.current) {
      const gen = ++lifecycleGenRef.current;
      performSpawn(gen, currentUrl || winUrlRef.current);
      return;
    }
    const actionType = isLoading ? 'stop' : 'reload';
    webviewAction(win.id, actionType, activeBackendGenRef.current ?? undefined)
      .then(() => {
        if (actionType === 'stop') {
          setIsLoading(false);
        }
      })
      .catch((err) => {
        setIsLoading(false);
        setNavError(err instanceof Error ? err.message : String(err));
      });
  };

  const handleNavigate = (val: string) => {
    const validated = normalizeAndValidateUrl(val);
    if (!validated.ok) {
      setNavError(validated.error);
      setIsEditingUrl(false);
      setUrlInput(currentUrl);
      return;
    }

    const target = validated.url;
    setNavError(null);
    setUrlInput(target);
    setIsEditingUrl(false);

    if (isNative && !win.isFrozen) {
      if (!spawnedRef.current) {
        const gen = ++lifecycleGenRef.current;
        performSpawn(gen, target);
        return;
      }
      setIsLoading(true);
      webviewNavigate(win.id, target, activeBackendGenRef.current ?? undefined)
        .then(() => {
          isInternalNavRef.current = false;
          setActiveSrc(target);
          setCurrentUrl(target);
          if (target !== win.url && !win.url.startsWith('app://')) {
            onUpdateUrlRef.current(target);
          }
        })
        .catch((err) => {
          setIsLoading(false);
          setNavError(`Không thể điều hướng: ${err instanceof Error ? err.message : String(err)}`);
        });
    } else {
      isInternalNavRef.current = false;
      setActiveSrc(target);
      setCurrentUrl(target);
      if (target !== win.url && !win.url.startsWith('app://')) {
        onUpdateUrlRef.current(target);
      }
    }
  };

  const isNarrow = win.width < 380;
  const secureHttps = isHttpsUrl(currentUrl);

  return (
    <div className={`window-box ${win.isLocked ? 'locked' : ''}`}>
      <div
        className="window-header"
        onPointerDown={(e) => {
          // Only start hold-to-eject/inject when pressing on the draggable header surface (not buttons/inputs)
          const target = e.target as HTMLElement | null;
          if (target && target.closest('button, input, a, .macos-dots, .window-nav-group')) {
            return;
          }
          onHeaderPointerDown?.(e);
        }}
      >
        <div className="macos-dots" onMouseDown={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
          <button
            type="button"
            className="mac-dot dot-close"
            onClick={(e) => {
              e.stopPropagation();
              onClose();
            }}
            aria-label="Đóng cửa sổ"
            title="Đóng cửa sổ"
          />
          <button
            type="button"
            className="mac-dot dot-freeze"
            onClick={(e) => {
              e.stopPropagation();
              onToggleFreeze();
            }}
            aria-label={win.isFrozen ? 'Rã đông cửa sổ' : 'Đóng băng cửa sổ để giảm RAM'}
            aria-pressed={Boolean(win.isFrozen)}
            title={
              win.isFrozen
                ? 'Bấm để tải lại trang (Rã đông)'
                : 'Đóng băng tạm thời (Giải phóng tiến trình WebView2; trạng thái trang chưa lưu sẽ tải lại)'
            }
          />
          <button
            type="button"
            className="mac-dot dot-lock"
            onClick={(e) => {
              e.stopPropagation();
              onToggleLock();
            }}
            aria-label={win.isLocked ? 'Mở khóa cửa sổ' : 'Khóa vị trí cửa sổ'}
            aria-pressed={Boolean(win.isLocked)}
            title={win.isLocked ? 'Mở khoá cửa sổ' : 'Khoá cửa sổ (Không bị kéo/hoán đổi/di chuyển)'}
          />
        </div>

        {/* NÚT TAY CẦM KÉO THẢ CHUYÊN BIỆT (DRAG GRIP) */}
        <div className="window-drag-grip" title="Nắm giữ để di chuyển, hoặc giữ yên 2s để vứt/quăng Bong bóng">
          <svg width="6" height="12" viewBox="0 0 6 12" fill="currentColor" aria-hidden="true">
            <circle cx="1.5" cy="2" r="1.2" opacity="0.45" />
            <circle cx="4.5" cy="2" r="1.2" opacity="0.45" />
            <circle cx="1.5" cy="6" r="1.2" opacity="0.45" />
            <circle cx="4.5" cy="6" r="1.2" opacity="0.45" />
            <circle cx="1.5" cy="10" r="1.2" opacity="0.45" />
            <circle cx="4.5" cy="10" r="1.2" opacity="0.45" />
          </svg>
        </div>

        {!isForexApp && (
          <div className="window-nav-group" onMouseDown={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="nav-back-btn"
              onClick={handleGoBack}
              disabled={!isNative || win.isFrozen || !canGoBack}
              aria-label="Quay lại"
              title="Quay lại (Back)"
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="15 18 9 12 15 6" />
              </svg>
            </button>
            {!isNarrow && (
              <>
                <button
                  type="button"
                  className="nav-forward-btn"
                  onClick={handleGoForward}
                  disabled={!isNative || win.isFrozen || !canGoForward}
                  aria-label="Tiến tới"
                  title="Tiến tới (Forward)"
                >
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="9 18 15 12 9 6" />
                  </svg>
                </button>
                <button
                  type="button"
                  className={`nav-reload-btn ${isLoading ? 'nav-spinning' : ''}`}
                  onClick={handleReload}
                  disabled={Boolean(win.isFrozen)}
                  aria-label={isLoading ? 'Dừng tải trang' : 'Tải lại trang'}
                  title={isLoading ? 'Dừng tải trang (Stop)' : 'Tải lại trang (Reload)'}
                >
                  {isLoading ? (
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round">
                      <line x1="6" y1="6" x2="18" y2="18" />
                      <line x1="18" y1="6" x2="6" y2="18" />
                    </svg>
                  ) : (
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                      <polyline points="23 4 23 10 17 10"></polyline>
                      <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"></path>
                    </svg>
                  )}
                </button>
              </>
            )}
          </div>
        )}

        {isForexApp ? (
          <div className="window-title">📅 Lịch Kinh Tế Forex Factory</div>
        ) : (
          <div className="window-omnibox-wrapper">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleNavigate(urlInput);
              }}
              style={{ width: '100%' }}
            >
              <div className={`window-omnibox ${isEditingUrl ? 'editing' : ''}`}>
                <span
                  className="omnibox-lock-icon"
                  title={secureHttps ? 'Kết nối HTTPS' : 'Kết nối HTTP (không mã hóa HTTPS)'}
                >
                  {secureHttps ? (
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#10b981" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="3" y="11" width="18" height="11" rx="2" ry="2" fill="#10b981" fillOpacity="0.2"></rect>
                      <path d="M7 11V7a5 5 0 0 1 10 0v4"></path>
                    </svg>
                  ) : (
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#f59e0b" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                      <circle cx="12" cy="12" r="9" />
                      <line x1="12" y1="8" x2="12" y2="12" />
                      <circle cx="12" cy="16" r="0.8" fill="#f59e0b" />
                    </svg>
                  )}
                </span>
                {isEditingUrl ? (
                  <input
                    type="text"
                    className="omnibox-input"
                    value={urlInput}
                    autoFocus
                    onMouseDown={(e) => e.stopPropagation()}
                    onPointerDown={(e) => e.stopPropagation()}
                    onFocus={(e) => e.currentTarget.select()}
                    onBlur={() => {
                      setIsEditingUrl(false);
                      setUrlInput(currentUrl);
                    }}
                    onChange={(e) => setUrlInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        setIsEditingUrl(false);
                        setUrlInput(currentUrl);
                      }
                    }}
                    placeholder="Tìm kiếm Google hoặc nhập URL..."
                    aria-label="Thanh địa chỉ trang web"
                    title="Nhấp để nhập URL hoặc tìm kiếm Google"
                  />
                ) : (
                  <div
                    className="omnibox-display"
                    onClick={() => {
                      setIsEditingUrl(true);
                      setUrlInput(currentUrl);
                    }}
                    title="Bấm để sửa URL hoặc nắm giữ để kéo hoán đổi vị trí"
                  >
                    {formatDisplayUrl(currentUrl)}
                  </div>
                )}
              </div>
            </form>
          </div>
        )}

        <div style={{ flex: 1, minWidth: 4 }} />

        <button
          type="button"
          className={`scale-toggle-btn ${win.autoScale ? 'active' : ''}`}
          onMouseDown={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onToggleAutoScale();
          }}
          aria-label={win.autoScale ? 'Tắt ép khung nội dung' : 'Bật ép khung nội dung'}
          aria-pressed={Boolean(win.autoScale)}
          title={
            win.autoScale
              ? 'Đang bật ép khung nội dung (Tắt để xem mượt các trang responsive như YouTube)'
              : 'Bật ép khung (Dùng cho các trang tĩnh như Binance, Coinglass)'
          }
        >
          {win.autoScale ? '🔍' : '🌐'}
        </button>

        {!isForexApp && (
          <button
            type="button"
            className="scale-toggle-btn"
            style={{
              marginLeft: 6,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
            }}
            onMouseDown={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              const target = currentUrl || win.url;
              if (target && !target.startsWith('app://')) {
                openExternal(target).catch((err) => {
                  setNavError(`Không thể mở trình duyệt ngoài: ${err instanceof Error ? err.message : String(err)}`);
                });
              }
            }}
            aria-label="Mở trang trên trình duyệt ngoài"
            title="Mở trang này trên trình duyệt máy tính (Chrome / Edge / Firefox)"
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path>
              <polyline points="15 3 21 3 21 9"></polyline>
              <line x1="10" y1="14" x2="21" y2="3"></line>
            </svg>
          </button>
        )}
      </div>

      {isForexApp ? (
        <div
          className="window-content"
          style={{
            width: '100%',
            height: 'calc(100% - 32px)',
            display: 'flex',
            flexDirection: 'column',
          }}
          onWheel={(e) => e.stopPropagation()}
        >
          <ForexCalendar onResetWindowSize={onResetWindowSize} />
        </div>
      ) : win.isFrozen ? (
        <div
          className={`window-content ${isDragging ? 'dragging' : ''}`}
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'rgba(10,12,18,0.92)',
            color: '#fff',
            gap: 8,
            padding: 16,
            textAlign: 'center',
          }}
        >
          <div style={{ fontSize: 34 }}>❄️</div>
          <div style={{ fontSize: 14, fontWeight: 600 }}>Đã đóng băng tiến trình WebView2</div>
          <div style={{ fontSize: 11.5, opacity: 0.65 }}>
            {formatDisplayUrl(currentUrl)} · Bấm rã đông để tải lại trang
          </div>
          <button type="button" className="window-inline-btn" onClick={onToggleFreeze}>
            Rã đông & tải lại
          </button>
        </div>
      ) : navError ? (
        <div className="window-content window-error-card">
          <div className="window-error-icon">⚠️</div>
          <div className="window-error-title">Không thể tải trang web</div>
          <div className="window-error-msg">{navError}</div>
          <div className="window-error-actions">
            <button type="button" className="window-inline-btn primary" onClick={handleReload}>
              Thử lại
            </button>
            <button
              type="button"
              className="window-inline-btn"
              onClick={() => openExternal(currentUrl || win.url).catch(() => {})}
            >
              Mở trình duyệt ngoài
            </button>
            <button type="button" className="window-inline-btn danger" onClick={onClose}>
              Đóng cửa sổ
            </button>
          </div>
        </div>
      ) : isNative ? (
        <div
          ref={containerRef}
          data-webview-host={win.id}
          className={`window-content native-webview-host ${isDragging ? 'dragging' : ''}`}
          style={{
            background: '#0b0d12',
            position: 'relative',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 6,
            color: 'rgba(255,255,255,0.55)',
            fontSize: 12,
          }}
        >
          {isOverlayHidden ? (
            <>
              <span style={{ fontWeight: 600, color: 'rgba(255,255,255,0.82)' }}>
                {formatDisplayUrl(currentUrl)}
              </span>
              <span style={{ fontSize: 11, opacity: 0.65 }}>
                {occlusionReason || 'Tạm ẩn WebView để hiển thị bảng điều khiển'}
              </span>
            </>
          ) : isLoading ? (
            <span>Đang kết nối {formatDisplayUrl(currentUrl)}...</span>
          ) : null}
        </div>
      ) : (
        <div ref={containerRef} className={`window-content ${isDragging ? 'dragging' : ''}`} style={{ position: 'relative' }}>
          <iframe
            key={`${activeSrc}-${iframeReloadKey}`}
            ref={iframeRef}
            src={activeSrc}
            title={`window-${win.id}`}
            style={{ width: '100%', height: '100%', border: 'none', background: '#fff' }}
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
          />
          <div className="browser-iframe-hint">
            Chế độ trình duyệt (iframe) — một số trang chặn nhúng; hãy mở bằng ứng dụng Desktop HTUNG để chạy WebView2.
          </div>
        </div>
      )}
    </div>
  );
}
