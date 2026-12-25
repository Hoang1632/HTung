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

function isBlockedNoiseUrl(url: string): boolean {
  const lower = url.toLowerCase();
  return (
    (lower.includes('auth.privy.io') && lower.includes('embedded-wallets')) ||
    lower.includes('signin/rejected') ||
    lower.includes('contacts.google.com/widget')
  );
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
}

export function WorkspaceWindowView({
  win,
  isDragging,
  ecoMode,
  canvasZoom = 1,
  canvasPan,
  isOverlayHidden = false,
  onToggleAutoScale,
  onToggleFreeze,
  onToggleLock,
  onClose,
  onUpdateUrl,
  onResetWindowSize,
}: WorkspaceWindowViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const isInternalNavRef = useRef(false);
  const winUrlRef = useRef(win.url);
  const isEditingUrlRef = useRef(false);
  const spawnedRef = useRef(false);
  const prevFrozenRef = useRef<boolean>(Boolean(win.isFrozen));
  const lastBoundsRef = useRef<LastBoundsSnapshot | null>(null);
  const rafSyncRef = useRef<number | null>(null);

  const [activeSrc, setActiveSrc] = useState(win.url);
  const [canGoBack, setCanGoBack] = useState(false);
  const [canGoForward, setCanGoForward] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [currentUrl, setCurrentUrl] = useState(win.url);
  const [urlInput, setUrlInput] = useState(win.url);
  const [isEditingUrl, setIsEditingUrl] = useState(false);

  const isForexApp = win.url === 'app://forex-calendar';
  const isNative = isTauriRuntime();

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
    isEditingUrlRef.current = isEditingUrl;
  }, [isEditingUrl]);

  const measureHostBounds = useCallback((): LastBoundsSnapshot | null => {
    const el = containerRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const width = Math.max(0, Math.round(rect.width));
    const height = Math.max(0, Math.round(rect.height));
    const x = Math.round(rect.left);
    const y = Math.round(rect.top);
    const inViewport =
      width > 4 &&
      height > 4 &&
      rect.bottom > 0 &&
      rect.right > 0 &&
      rect.top < window.innerHeight &&
      rect.left < window.innerWidth;
    const visible = !win.isFrozen && !isOverlayHidden && inViewport;
    const zoomFactor = computeZoomFactor(width || el.clientWidth, win.autoScale);
    return { x, y, width, height, visible, zoomFactor };
  }, [win.isFrozen, win.autoScale, isOverlayHidden]);

  const syncBoundsNow = useCallback(
    (force = false) => {
      if (!isNative || isForexApp || !spawnedRef.current || win.isFrozen) return;
      const next = measureHostBounds();
      if (!next) return;

      const prev = lastBoundsRef.current;
      if (
        !force &&
        prev &&
        prev.x === next.x &&
        prev.y === next.y &&
        prev.width === next.width &&
        prev.height === next.height &&
        prev.visible === next.visible &&
        Math.abs(prev.zoomFactor - next.zoomFactor) <= 0.02
      ) {
        return;
      }

      lastBoundsRef.current = next;
      webviewSetBounds({
        id: win.id,
        x: next.x,
        y: next.y,
        width: Math.max(1, next.width),
        height: Math.max(1, next.height),
        visible: next.visible,
        zoomFactor: next.zoomFactor,
      }).catch((err) => {
        console.warn(`[WebView2] set_bounds failed for ${win.id}:`, err);
      });
    },
    [isNative, isForexApp, win.id, win.isFrozen, measureHostBounds]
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

  // 1. Mount / Unmount lifecycle: spawn Native WebView2 & cleanup on close
  useEffect(() => {
    if (!isNative || isForexApp) return;

    let cancelled = false;

    if (!win.isFrozen) {
      const bounds = measureHostBounds() || {
        x: Math.round(win.x),
        y: Math.round(win.y),
        width: Math.max(1, Math.round(win.width)),
        height: Math.max(1, Math.round(win.height)),
        visible: !isOverlayHidden,
        zoomFactor: computeZoomFactor(win.width, win.autoScale),
      };

      webviewSpawn({
        id: win.id,
        url: winUrlRef.current,
        x: bounds.x,
        y: bounds.y,
        width: Math.max(1, bounds.width),
        height: Math.max(1, bounds.height),
        zoomFactor: bounds.zoomFactor,
      })
        .then((res) => {
          if (cancelled) return;
          if (res.ok) {
            spawnedRef.current = true;
            lastBoundsRef.current = null;
            scheduleBoundsSync(true);
            setTimeout(() => {
              if (!cancelled) scheduleBoundsSync(true);
            }, 180);
            setTimeout(() => {
              if (!cancelled) scheduleBoundsSync(true);
            }, 550);
          }
        })
        .catch((err) => {
          console.warn(`[WebView2] spawn failed for ${win.id}:`, err);
        });
    }

    return () => {
      cancelled = true;
      if (rafSyncRef.current !== null) {
        cancelAnimationFrame(rafSyncRef.current);
        rafSyncRef.current = null;
      }
      spawnedRef.current = false;
      lastBoundsRef.current = null;
      webviewClose(win.id).catch(() => {});
    };
    // Only run on mount/unmount or if switching between forex app & web URL
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isNative, isForexApp, win.id]);

  // 2. Smart RAM Hibernation: freeze / unfreeze child WebView2 process
  useEffect(() => {
    if (!isNative || isForexApp) return;

    const nowFrozen = Boolean(win.isFrozen);
    const wasFrozen = prevFrozenRef.current;
    prevFrozenRef.current = nowFrozen;

    if (nowFrozen === wasFrozen) return;

    if (nowFrozen) {
      if (spawnedRef.current) {
        webviewFreeze(win.id)
          .then((res) => {
            if (res.lastUrl && !isBlockedNoiseUrl(res.lastUrl)) {
              setCurrentUrl(res.lastUrl);
            }
          })
          .catch((err) => {
            console.warn(`[WebView2] freeze failed for ${win.id}:`, err);
          });
      }
      lastBoundsRef.current = null;
      setIsLoading(false);
    } else {
      const bounds = measureHostBounds() || {
        x: Math.round(win.x),
        y: Math.round(win.y),
        width: Math.max(1, Math.round(win.width)),
        height: Math.max(1, Math.round(win.height)),
        visible: !isOverlayHidden,
        zoomFactor: computeZoomFactor(win.width, win.autoScale),
      };

      const spawnFallback = () =>
        webviewSpawn({
          id: win.id,
          url: winUrlRef.current,
          x: bounds.x,
          y: bounds.y,
          width: Math.max(1, bounds.width),
          height: Math.max(1, bounds.height),
          zoomFactor: bounds.zoomFactor,
        });

      const op: Promise<{ ok: boolean }> = spawnedRef.current
        ? webviewUnfreeze({
            id: win.id,
            x: bounds.x,
            y: bounds.y,
            width: Math.max(1, bounds.width),
            height: Math.max(1, bounds.height),
            zoomFactor: bounds.zoomFactor,
            fallbackUrl: winUrlRef.current,
          }).then((res): { ok: boolean } | Promise<{ ok: boolean }> =>
            res.ok ? res : spawnFallback()
          )
        : spawnFallback();

      op.then((res) => {
        if (res.ok) {
          spawnedRef.current = true;
          lastBoundsRef.current = null;
          scheduleBoundsSync(true);
        }
      }).catch((err) => {
        console.warn(`[WebView2] unfreeze/spawn failed for ${win.id}:`, err);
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
  ]);

  // 3. Sync WebView2 bounds on Pan / Zoom / Drag / Resize / Overlay / AutoScale changes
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
    win.autoScale,
    canvasZoom,
    canvasPan?.x,
    canvasPan?.y,
    isDragging,
    isOverlayHidden,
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

    const handleWinResize = () => scheduleBoundsSync();
    window.addEventListener('resize', handleWinResize);

    return () => {
      observer.disconnect();
      window.removeEventListener('resize', handleWinResize);
    };
  }, [isNative, isForexApp, win.isFrozen, scheduleBoundsSync]);

  // 4. Listen to Backend -> Frontend WebView2 events
  useEffect(() => {
    if (!isNative || isForexApp) return;

    let unlistenNav: (() => void) | null = null;
    let unlistenLoad: (() => void) | null = null;
    let disposed = false;

    onWebviewNavigated((payload) => {
      if (disposed || payload.id !== win.id) return;
      if (typeof payload.canGoBack === 'boolean') setCanGoBack(payload.canGoBack);
      if (typeof payload.canGoForward === 'boolean') setCanGoForward(payload.canGoForward);

      const navUrl = payload.url;
      if (
        navUrl &&
        !navUrl.startsWith('about:blank') &&
        !navUrl.startsWith('chrome-extension:')
      ) {
        if (isBlockedNoiseUrl(navUrl)) {
          console.warn('[Security] Ignored invalid navigation URL update:', navUrl);
          return;
        }
        setCurrentUrl(navUrl);
        if (!isEditingUrlRef.current) {
          setUrlInput(navUrl);
        }
        if (navUrl !== winUrlRef.current && !winUrlRef.current.startsWith('app://')) {
          isInternalNavRef.current = true;
          onUpdateUrl(navUrl);
        }
      }
    }).then((fn) => {
      if (disposed) fn();
      else unlistenNav = fn;
    });

    onWebviewLoading((payload) => {
      if (disposed || payload.id !== win.id) return;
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
  }, [isNative, isForexApp, win.id, onUpdateUrl]);

  const handleGoBack = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!isNative || win.isFrozen) return;
    webviewAction(win.id, 'back').catch((err) => {
      console.warn('Cannot go back:', err);
    });
  };

  const handleGoForward = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!isNative || win.isFrozen) return;
    webviewAction(win.id, 'forward').catch((err) => {
      console.warn('Cannot go forward:', err);
    });
  };

  const handleReload = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!isNative || win.isFrozen) return;
    webviewAction(win.id, isLoading ? 'stop' : 'reload').catch((err) => {
      console.warn('Cannot reload:', err);
    });
  };

  const handleNavigate = (val: string) => {
    let target = val.trim();
    if (!target) return;

    const hasProtocol = /^https?:\/\//i.test(target);
    const domainRegex =
      /^[a-zA-Z0-9][-a-zA-Z0-9]*(\.[a-zA-Z0-9][-a-zA-Z0-9]*)+(:[0-9]+)?(\/.*)?$/;

    if (hasProtocol) {
      // Already has valid http/https protocol
    } else if (domainRegex.test(target) && !target.includes(' ')) {
      target = `https://${target}`;
    } else {
      target = `https://www.google.com/search?q=${encodeURIComponent(target)}`;
    }

    isInternalNavRef.current = false;
    setActiveSrc(target);
    setCurrentUrl(target);
    setUrlInput(target);

    if (isNative && !win.isFrozen) {
      webviewNavigate(win.id, target).catch((err) => {
        console.warn('Cannot navigate:', err);
      });
    }

    if (target !== win.url && !win.url.startsWith('app://')) {
      onUpdateUrl(target);
    }
    setIsEditingUrl(false);
  };

  const isNarrow = win.width < 380;

  return (
    <div className={`window-box ${win.isLocked ? 'locked' : ''}`}>
      <div className="window-header">
        <div className="macos-dots" onMouseDown={(e) => e.stopPropagation()}>
          <div
            className="mac-dot dot-close"
            onClick={(e) => {
              e.stopPropagation();
              onClose();
            }}
            title="Đóng cửa sổ"
          />
          <div
            className="mac-dot dot-freeze"
            onClick={(e) => {
              e.stopPropagation();
              onToggleFreeze();
            }}
            title={
              win.isFrozen
                ? 'Bấm để tải lại trang (Rã đông)'
                : 'Đóng băng tạm thời (Giải phóng 100% RAM đồ hoạ)'
            }
          />
          <div
            className="mac-dot dot-lock"
            onClick={(e) => {
              e.stopPropagation();
              onToggleLock();
            }}
            title={win.isLocked ? 'Mở khoá cửa sổ' : 'Khoá cửa sổ (Không bị kéo nhầm)'}
          />
        </div>

        {/* NÚT TAY CẦM KÉO THẢ CHUYÊN BIỆT (DRAG GRIP) */}
        <div className="window-drag-grip" title="Nắm giữ để di chuyển hoặc kéo thả hoán đổi vị trí">
          <svg width="6" height="12" viewBox="0 0 6 12" fill="currentColor">
            <circle cx="1.5" cy="2" r="1.2" opacity="0.45" />
            <circle cx="4.5" cy="2" r="1.2" opacity="0.45" />
            <circle cx="1.5" cy="6" r="1.2" opacity="0.45" />
            <circle cx="4.5" cy="6" r="1.2" opacity="0.45" />
            <circle cx="1.5" cy="10" r="1.2" opacity="0.45" />
            <circle cx="4.5" cy="10" r="1.2" opacity="0.45" />
          </svg>
        </div>

        {!isForexApp && (
          <div className="window-nav-group" onMouseDown={(e) => e.stopPropagation()}>
            <button
              className="nav-back-btn"
              onClick={handleGoBack}
              disabled={isNative ? false : !canGoBack}
              title="Quay lại (Back)"
            >
              <svg
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <polyline points="15 18 9 12 15 6" />
              </svg>
            </button>
            {!isNarrow && (
              <>
                <button
                  className="nav-forward-btn"
                  onClick={handleGoForward}
                  disabled={isNative ? false : !canGoForward}
                  title="Tiến tới (Forward)"
                >
                  <svg
                    width="12"
                    height="12"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <polyline points="9 18 15 12 9 6" />
                  </svg>
                </button>
                <button
                  className={`nav-reload-btn ${isLoading ? 'nav-spinning' : ''}`}
                  onClick={handleReload}
                  title={isLoading ? 'Dừng tải trang (Stop)' : 'Tải lại trang (Reload)'}
                >
                  <svg
                    width="12"
                    height="12"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <polyline points="23 4 23 10 17 10"></polyline>
                    <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"></path>
                  </svg>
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
                <span className="omnibox-lock-icon" title="Kết nối an toàn HTTPS">
                  <svg
                    width="11"
                    height="11"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="#f59e0b"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <rect
                      x="3"
                      y="11"
                      width="18"
                      height="11"
                      rx="2"
                      ry="2"
                      fill="#f59e0b"
                      fillOpacity="0.25"
                    ></rect>
                    <path d="M7 11V7a5 5 0 0 1 10 0v4"></path>
                  </svg>
                </span>
                {isEditingUrl ? (
                  <input
                    type="text"
                    className="omnibox-input"
                    value={urlInput}
                    autoFocus
                    onMouseDown={(e) => e.stopPropagation()}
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

        <div style={{ flex: 1 }} />

        <div
          className={`scale-toggle-btn ${win.autoScale ? 'active' : ''}`}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onToggleAutoScale();
          }}
          title={
            win.autoScale
              ? 'Đang bật ép khung nội dung (Tắt để xem mượt các trang responsive như YouTube)'
              : 'Bật ép khung (Dùng cho các trang tĩnh như Binance, Coinglass)'
          }
        >
          {win.autoScale ? '🔍' : '🌐'}
        </div>

        {!isForexApp && (
          <button
            className="scale-toggle-btn"
            style={{
              marginLeft: 6,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
            }}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              const target = currentUrl || win.url;
              if (target && !target.startsWith('app://')) {
                openExternal(target).catch((err) => {
                  console.warn('Cannot open external URL:', err);
                });
              }
            }}
            title="Mở trang này trên trình duyệt máy tính (Chrome / Edge / Firefox)"
          >
            <svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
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
            height: 'calc(100% - 36px)',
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
            background: 'rgba(0,0,0,0.8)',
            color: '#fff',
          }}
        >
          <div style={{ fontSize: 40, marginBottom: 10 }}>❄️</div>
          <div style={{ fontSize: 16, fontWeight: 500 }}>Đã đóng băng để giải phóng RAM</div>
          <div style={{ fontSize: 12, opacity: 0.6, marginTop: 5 }}>
            Bấm ❄️ trên thanh tiêu đề để tải lại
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
            alignItems: 'center',
            justifyContent: 'center',
            color: 'rgba(255,255,255,0.45)',
            fontSize: 12,
          }}
        >
          {isLoading ? 'Đang kết nối trang web...' : ''}
        </div>
      ) : (
        <div ref={containerRef} className={`window-content ${isDragging ? 'dragging' : ''}`}>
          <iframe
            src={activeSrc}
            title={`window-${win.id}`}
            style={{ width: '100%', height: '100%', border: 'none', background: '#fff' }}
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
          />
        </div>
      )}
    </div>
  );
}
