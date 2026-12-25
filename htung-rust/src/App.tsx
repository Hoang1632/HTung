import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { Rnd } from 'react-rnd';
import './App.css';
import bgAnimeMeadowImg from './assets/bg-anime-meadow.jpg';
import bgBlackholeImg from './assets/bg-blackhole.jpg';
import { WorkspaceWindowView, type WorkspaceWindow } from './components/window/WorkspaceWindowView';
import { MusicPlayer } from './components/music/MusicPlayer';
import { SettingsModal } from './components/settings/SettingsModal';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { useCanvasEngine } from './core/canvas/useCanvasEngine';
import {
  WORKSPACE_SCHEMA_VERSION,
  createFreshProfileDefaults,
  pickNewestValidWorkspace,
  type VersionedWorkspaceData,
} from './core/storage/workspaceSchema';
import {
  computeFitViewport,
  computeFocusWindowViewport,
  createStableWindowId,
  DEFAULT_SAFE_INSETS,
  isWindowOffscreen,
  normalizeAndValidateUrl,
  placeNewWindow,
  rectsOverlap,
  separateExactOverlappingWindows,
} from './core/window/windowPlacement';
import {
  cleanMemory,
  isTauriRuntime,
  loadWorkspace,
  saveWorkspace,
  webviewClose,
} from './core/bridge/tauriBridge';

const INITIAL_WINDOWS: WorkspaceWindow[] = [
  { id: '1', url: 'https://vn.tradingview.com/chart/', x: 9140, y: 9470, width: 840, height: 520, zIndex: 1, autoScale: true },
  { id: '2', url: 'https://www.coinglass.com/pro/futures/LiquidationHeatMap', x: 9996, y: 9470, width: 840, height: 520, zIndex: 2, autoScale: true },
  { id: '3', url: 'https://legend.coinglass.com/chart/', x: 10852, y: 9470, width: 840, height: 520, zIndex: 3, autoScale: true },
  { id: '4', url: 'https://velo.xyz/chart', x: 9140, y: 10006, width: 840, height: 520, zIndex: 4, autoScale: true },
  { id: '5', url: 'https://www.coinglass.com/tv/Binance_BTCUSDT', x: 9996, y: 10006, width: 840, height: 520, zIndex: 5, autoScale: true },
  { id: '6', url: 'https://bingx.com/vi-vn/futures/', x: 10852, y: 10006, width: 840, height: 520, zIndex: 6, autoScale: true },
];

function App() {
  const [isLoaded, setIsLoaded] = useState(false);
  const [windows, setWindows] = useState<WorkspaceWindow[]>(INITIAL_WINDOWS);
  const [isDragging, setIsDragging] = useState(false);
  const [isWorkspaceFocused, setIsWorkspaceFocused] = useState(true);
  const [selectedTool, setSelectedTool] = useState<'select' | 'pan'>('select');
  const [isWindowManagerOpen, setIsWindowManagerOpen] = useState(false);
  const [dockToast, setDockToast] = useState<{ text: string; kind: 'error' | 'info' } | null>(null);
  const [windowStatuses, setWindowStatuses] = useState<Record<string, { status: string; error?: string }>>({});
  const [closeTombstones, setCloseTombstones] = useState<
    Array<{ id: string; generation?: number; url: string; error: string }>
  >([]);
  const nativeGensRef = useRef<Record<string, number>>({});
  const [saveStatus, setSaveStatus] = useState<'saved' | 'dirty' | 'saving' | 'error' | 'corrupt'>('saved');
  const [saveError, setSaveError] = useState<string | null>(null);
  const revisionRef = useRef<number>(0);
  const corruptGuardRef = useRef<boolean>(false);
  const saveQueuesRef = useRef<Record<string, Promise<void>>>({});
  const latestDispatchedRevRef = useRef<Record<string, number>>({});
  const activeProfileRef = useRef<string>('default');
  const latestPayloadRef = useRef<VersionedWorkspaceData | null>(null);
  const loadedProfileRef = useRef<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((text: string, kind: 'error' | 'info' = 'error') => {
    setDockToast({ text, kind });
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setDockToast(null);
      toastTimerRef.current = null;
    }, 3600);
  }, []);

  // Nhạc & Audio State
  const [playlist, setPlaylist] = useState<File[]>([]);
  const [currentTrackIndex, setCurrentTrackIndex] = useState(-1);
  const [isMusicPlaying, setIsMusicPlaying] = useState(false);
  const [isMusicWindowOpen, setIsMusicWindowOpen] = useState(false);
  const [musicPos, setMusicPos] = useState({ x: 9700, y: 10050 });
  const [musicSize, setMusicSize] = useState({ width: 300, height: 380 });
  const [musicZIndex, setMusicZIndex] = useState(50);

  // Động cơ không gian toán học (Deep CanvasEngine)
  const {
    zoom,
    setZoom,
    pan,
    setPan,
    isPanning,
    setIsPanning,
    handleWheel,
    zoomIn,
    zoomOut,
    resetView,
    panBy,
  } = useCanvasEngine();

  // Cài đặt giao diện & Hệ thống
  const [currentUser, setCurrentUser] = useState(() => localStorage.getItem('cw_user') || 'default');
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [activeTab, setActiveTab] = useState('account');
  const [bgUrl, setBgUrl] = useState(bgAnimeMeadowImg);
  const [toolbarColor, setToolbarColor] = useState('#ffffff');
  const [bgDim, setBgDim] = useState(0.0);
  const [bgSize, setBgSize] = useState('cover');
  const [ecoMode, setEcoMode] = useState(true);

  // Phím tắt điều khiển không gian
  const [zoomInKey, setZoomInKey] = useState('=');
  const [zoomOutKey, setZoomOutKey] = useState('-');
  const [panUpKey, setPanUpKey] = useState('ArrowUp');
  const [panDownKey, setPanDownKey] = useState('ArrowDown');
  const [panLeftKey, setPanLeftKey] = useState('ArrowLeft');
  const [panRightKey, setPanRightKey] = useState('ArrowRight');

  // Đẩy cửa sổ lên trên cùng khi tương tác
  const bringToFront = (id: string) => {
    setWindows((prev) => {
      const maxZ = Math.max(...prev.map((w) => w.zIndex), 0);
      return prev.map((w) => (w.id === id ? { ...w, zIndex: maxZ + 1 } : w));
    });
  };

  // Chuột kéo di chuyển không gian ảo (tách biệt selectedTool khỏi isPointerPanning - P2-12)
  const handlePanStart = (e: React.MouseEvent) => {
    if (e.button === 1) {
      setIsPanning(true);
      setIsWorkspaceFocused(true);
      return;
    }

    if (e.button !== 0) return;

    const target = e.target as HTMLElement;
    const isCanvasBackground =
      target.classList.contains('viewport') ||
      target.classList.contains('workspace-pan-container') ||
      target.classList.contains('workspace-zoom-container');

    if (isCanvasBackground || selectedTool === 'pan') {
      setIsPanning(true);
      setIsWorkspaceFocused(true);
    }
  };

  useEffect(() => {
    const handleGlobalMouseMove = (e: MouseEvent) => {
      if (isPanning) {
        panBy(e.movementX, e.movementY);
      }
    };

    const handleStopPan = () => {
      setIsPanning(false);
    };

    if (isPanning) {
      window.addEventListener('mousemove', handleGlobalMouseMove);
      window.addEventListener('mouseup', handleStopPan);
      window.addEventListener('pointercancel', handleStopPan);
      window.addEventListener('blur', handleStopPan);
    }

    return () => {
      window.removeEventListener('mousemove', handleGlobalMouseMove);
      window.removeEventListener('mouseup', handleStopPan);
      window.removeEventListener('pointercancel', handleStopPan);
      window.removeEventListener('blur', handleStopPan);
    };
  }, [isPanning, panBy, setIsPanning]);

  const focusWindowInView = useCallback(
    (winId: string) => {
      const target = windows.find((w) => w.id === winId);
      if (!target) return;
      bringToFront(winId);
      const next = computeFocusWindowViewport(
        target,
        { width: window.innerWidth, height: window.innerHeight },
        zoom,
        DEFAULT_SAFE_INSETS
      );
      setZoom(next.zoom);
      setPan(next.pan);
      setIsWindowManagerOpen(false);
    },
    [windows, zoom, setZoom, setPan]
  );

  // [R2-2.1] Chỉ zoom canvas khi wheel thực sự ở vùng nền workspace (KHÔNG zoom khi cuộn popover/modal/dock/danh sách cuộn)
  const handleCanvasWheel = useCallback(
    (e: React.WheelEvent) => {
      const target = e.target as HTMLElement | null;
      if (target) {
        if (
          target.closest(
            '[role="dialog"], .window-manager-popover, .settings-overlay, .dock-wrapper, .left-sidebar-dock, .music-card-widget, .ff-app, .dock-toast-banner'
          )
        ) {
          return;
        }
        // Bảo vệ mọi vùng có thanh cuộn dọc hợp lệ để không làm giật zoom nền
        let node: HTMLElement | null = target;
        while (node && !node.classList.contains('viewport')) {
          const style = window.getComputedStyle(node);
          const overflowY = style.overflowY;
          if (
            (overflowY === 'auto' || overflowY === 'scroll') &&
            node.scrollHeight > node.clientHeight + 2
          ) {
            return;
          }
          node = node.parentElement;
        }
      }
      handleWheel(e);
    },
    [handleWheel]
  );

  // Fit Home thông minh theo vùng khả dụng mà KHÔNG ghi đè tọa độ world (P0-02, R2-2.2)
  const fitViewportToWindows = useCallback(
    (targetList: WorkspaceWindow[], hasBubbleHeader = true) => {
      const next = computeFitViewport({
        targetWindows: targetList,
        screenSize: { width: window.innerWidth, height: window.innerHeight },
        safeInsets: DEFAULT_SAFE_INSETS,
        bubbleHeaderAllowance: hasBubbleHeader ? 42 : 12,
      });
      resetView({ zoom: next.zoom, pan: next.pan });
      if (!next.fitComplete && next.offscreenCount > 0) {
        showToast(
          `Các cửa sổ trải quá rộng để hiển thị cùng lúc — đã Focus vào 1 cửa sổ. Mở "Cửa sổ (${windows.length})" để Focus/Đóng ${next.offscreenCount} ô còn lại.`,
          'info'
        );
      }
    },
    [resetView, showToast, windows.length]
  );

  const [bubbleGroup, setBubbleGroup] = useState<{
    isActive: boolean;
    layout: 'square' | 'studio' | '3x2' | '2x3';
    windowIds: string[];
  }>({
    isActive: true,
    layout: '3x2',
    windowIds: ['1', '2', '3', '4', '5', '6'],
  });

  const handleHomeFit = useCallback(() => {
    const groupMembers = bubbleGroup.isActive
      ? windows.filter((w) => bubbleGroup.windowIds.includes(w.id))
      : [];
    if (groupMembers.length > 0 && groupMembers.length === windows.length) {
      fitViewportToWindows(groupMembers, true);
    } else {
      fitViewportToWindows(windows, bubbleGroup.isActive && groupMembers.length > 0);
    }
    setIsWindowManagerOpen(false);
  }, [bubbleGroup.isActive, bubbleGroup.windowIds, windows, fitViewportToWindows]);

  // Thêm cửa sổ web mới (P0-01: validate URL thống nhất, UUID ổn định, đặt thông minh xét MỌI cửa sổ)
  const addWindow = (rawUrl: string) => {
    const validated = normalizeAndValidateUrl(rawUrl);
    if (!validated.ok) {
      showToast(validated.error, 'error');
      return;
    }

    const finalUrl = validated.url;
    const isForex = finalUrl === 'app://forex-calendar';

    // Nếu đã mở cửa sổ Lịch Kinh Tế, đưa lên trên cùng, chỉnh kích thước tối thiểu VÀ focus vào màn hình
    if (isForex) {
      const existing = windows.find((w) => w.url === 'app://forex-calendar');
      if (existing) {
        const nextW = existing.width < 800 ? 880 : existing.width;
        const nextH = existing.height < 550 ? 620 : existing.height;
        bringToFront(existing.id);
        if (nextW !== existing.width || nextH !== existing.height) {
          setWindows((prev) =>
            prev.map((w) => (w.id === existing.id ? { ...w, width: nextW, height: nextH } : w))
          );
        }
        const focusVp = computeFocusWindowViewport(
          { ...existing, width: nextW, height: nextH },
          { width: window.innerWidth, height: window.innerHeight },
          zoom,
          DEFAULT_SAFE_INSETS
        );
        setZoom(focusVp.zoom);
        setPan(focusVp.pan);
        return;
      }
    }

    const defaultWidth = isForex ? 880 : 520;
    const defaultHeight = isForex ? 620 : 400;

    const placed = placeNewWindow({
      existingWindows: windows,
      defaultWidth,
      defaultHeight,
      viewport: { pan, zoom },
      screenSize: { width: window.innerWidth, height: window.innerHeight },
      safeInsets: DEFAULT_SAFE_INSETS,
    });

    const newWindow: WorkspaceWindow = {
      id: createStableWindowId(),
      url: finalUrl,
      x: placed.x,
      y: placed.y,
      width: defaultWidth,
      height: defaultHeight,
      zIndex: Math.max(...windows.map((w) => w.zIndex), 0) + 1,
      autoScale: false,
    };
    setWindows((prev) => [...prev, newWindow]);
  };

  const resetWindowSize = (id: string, width = 880, height = 620) => {
    setWindows((prev) =>
      prev.map((w) => (w.id === id ? { ...w, width, height } : w))
    );
  };

  // [R2-4] Supervised native close: xác nhận native handle biến mất trước khi xóa khỏi UI;
  // nếu OS close lỗi sau retry, giữ tombstone phục hồi trong menu Quản lý cửa sổ để không bao giờ để lại handle mồ côi.
  const closeWindow = async (id: string) => {
    const targetWin = windows.find((w) => w.id === id);
    const activeGen = nativeGensRef.current[id];

    if (
      isTauriRuntime() &&
      targetWin &&
      targetWin.url !== 'app://forex-calendar' &&
      !targetWin.isFrozen &&
      activeGen !== undefined
    ) {
      let closeErr: string | null = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          await webviewClose(id, activeGen);
          closeErr = null;
          break;
        } catch (err) {
          closeErr = err instanceof Error ? err.message : String(err);
        }
      }
      if (closeErr) {
        setCloseTombstones((prev) => {
          const filtered = prev.filter((t) => !(t.id === id && t.generation === activeGen));
          return [...filtered, { id, generation: activeGen, url: targetWin.url, error: closeErr! }];
        });
        showToast(
          `Đóng WebView2 thất bại (${closeErr}). Đã giữ mục khôi phục trong menu "Cửa sổ" để thử đóng lại.`,
          'error'
        );
        return;
      }
      delete nativeGensRef.current[id];
    }

    // [P0-03] Dọn sạch mọi trạng thái hold/ready/drag/swap liên quan cửa sổ vừa đóng
    if (holdingWinId === id) cancelHoldTimer();
    if (ejectReadyWinId === id) setEjectReadyWinId(null);
    if (injectReadyWinId === id) setInjectReadyWinId(null);
    if (draggingWinId === id) {
      setDraggingWinId(null);
      setIsDragging(false);
    }
    if (swapTargetId === id) {
      setSwapTargetId(null);
      swapTargetIdRef.current = null;
    }
    setWindowStatuses((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setCloseTombstones((prev) => prev.filter((t) => t.id !== id));
    setWindows((prev) => prev.filter((w) => w.id !== id));
    setBubbleGroup((prev) => {
      const next = prev.windowIds.filter((wId) => wId !== id);
      return {
        ...prev,
        windowIds: next,
        isActive: next.length > 0 ? prev.isActive : false,
      };
    });
  };

  const retryCloseTombstone = async (tomb: {
    id: string;
    generation?: number;
    url: string;
    error: string;
  }) => {
    try {
      await webviewClose(tomb.id, tomb.generation);
      delete nativeGensRef.current[tomb.id];
      setCloseTombstones((prev) =>
        prev.filter((t) => !(t.id === tomb.id && t.generation === tomb.generation))
      );
      setWindows((prev) => prev.filter((w) => w.id !== tomb.id));
      showToast('Đã đóng sạch WebView2 lỗi trước đó.', 'info');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setCloseTombstones((prev) =>
        prev.map((t) =>
          t.id === tomb.id && t.generation === tomb.generation ? { ...t, error: msg } : t
        )
      );
      showToast(`Thử đóng lại vẫn lỗi: ${msg}`, 'error');
    }
  };

  // Gom các cửa sổ vào cụm Bong bóng nổi và tự chia lưới cân đối (Mặc định: Vuông 1:1 với 2 Cửa Sổ Lớn)
  const groupIntoBubble = useCallback((
    chosenLayout: 'square' | 'studio' | '3x2' | '2x3' = 'square',
    customWindowIds?: string[]
  ) => {
    if (windows.length === 0) return;

    let targetWindows: WorkspaceWindow[] = [];
    let otherWindows: WorkspaceWindow[] = [];

    // NẾU BONG BÓNG ĐANG HOẠT ĐỘNG HOẶC CÓ DANH SÁCH ID CHỈ ĐỊNH:
    // 1. Chỉ sắp xếp lại các cửa sổ THUỘC BONG BÓNG (activeMembers)
    // 2. Các cửa sổ độc lập bên ngoài (như Chrome tạo mới) TUYỆT ĐỐI GIỮ NGUYÊN VỊ TRÍ, không bị hút vào bong bóng!
    // 3. Neo vị trí theo TÂM ĐIỂM HIỆN TẠI (Anchor by Center) - Tránh việc bong bóng bị nhảy sang nơi khác khi đổi bố cục!
    let centerX = (window.innerWidth / 2 - pan.x) / zoom;
    let centerY = (window.innerHeight / 2 - pan.y) / zoom;

    const effectiveWindowIds = customWindowIds ?? (bubbleGroup.isActive && bubbleGroup.windowIds.length > 0 ? bubbleGroup.windowIds : null);

    if (effectiveWindowIds && effectiveWindowIds.length > 0) {
      const activeMembers = effectiveWindowIds
        .map((id) => windows.find((w) => w.id === id))
        .filter((w): w is WorkspaceWindow => w !== undefined);

      if (activeMembers.length > 0) {
        targetWindows = activeMembers;
        otherWindows = windows.filter((w) => !effectiveWindowIds.includes(w.id));

        const minX = Math.min(...activeMembers.map((w) => w.x));
        const minY = Math.min(...activeMembers.map((w) => w.y));
        const maxX = Math.max(...activeMembers.map((w) => w.x + w.width));
        const maxY = Math.max(...activeMembers.map((w) => w.y + w.height));

        centerX = minX + (maxX - minX) / 2;
        centerY = minY + (maxY - minY) / 2;
      } else {
        targetWindows = windows.slice(0, 6);
        otherWindows = windows.slice(6);
      }
    } else {
      // Khi bật bong bóng lần đầu: Gom tối đa 6 cửa sổ đầu tiên, các cửa sổ ngoài vẫn giữ độc lập
      targetWindows = windows.slice(0, 6);
      otherWindows = windows.slice(6);
    }

    let updatedWindows = [];

    if (chosenLayout === 'square') {
      const count = targetWindows.length;
      const gap = 16;

      if (count <= 1) {
        const singleW = 880;
        const singleH = 680;
        const startX = Math.round(centerX - singleW / 2);
        const startY = Math.round(centerY - singleH / 2);
        updatedWindows = targetWindows.map((win, idx) => ({
          ...win,
          x: startX,
          y: startY,
          width: singleW,
          height: singleH,
          zIndex: idx + 1,
          autoScale: false,
        }));
      } else if (count === 2) {
        // 2 Cửa sổ Lớn xếp chồng
        const largeW = 800;
        const largeH = 480;
        const totalW = largeW;
        const totalH = 2 * largeH + gap;
        const startX = Math.round(centerX - totalW / 2);
        const startY = Math.round(centerY - totalH / 2);

        updatedWindows = targetWindows.map((win, idx) => ({
          ...win,
          x: startX,
          y: startY + idx * (largeH + gap),
          width: largeW,
          height: largeH,
          zIndex: idx + 1,
          autoScale: false,
        }));
      } else {
        // 2 CỬA SỔ LỚN BÊN TRÁI + CÁC CỬA SỔ VỆ TINH BÊN PHẢI (CHUẨN VUÔNG 1:1)
        const largeW = 660;
        const largeH = 500;
        const leftH = 2 * largeH + gap; // 1016px

        // Các cửa sổ còn lại bên phải (từ index 2 trở đi)
        const rightCount = count - 2;
        // Chia đều vào 2 hàng bên phải để khớp chiều cao với 2 cửa sổ lớn
        const rowTopCount = Math.ceil(rightCount / 2);
        const rowBottomCount = rightCount - rowTopCount;

        // Chiều rộng phần bên phải
        const rightCols = Math.max(rowTopCount, rowBottomCount, 1);
        const subW = 300;
        const rightW = rightCols * subW + (rightCols - 1) * gap;

        const totalW = largeW + gap + rightW; // 660 + 16 + 616 = 1292px
        const totalH = leftH; // 1016px
        const startX = Math.round(centerX - totalW / 2);
        const startY = Math.round(centerY - totalH / 2);

        // 2 Cửa sổ Lớn (Trái Trên & Trái Dưới)
        const largeWinTop = {
          ...targetWindows[0],
          x: startX,
          y: startY,
          width: largeW,
          height: largeH,
          zIndex: 10,
          autoScale: false,
        };

        const largeWinBottom = {
          ...targetWindows[1],
          x: startX,
          y: startY + largeH + gap,
          width: largeW,
          height: largeH,
          zIndex: 9,
          autoScale: false,
        };

        // Các vệ tinh bên phải
        const satellites = targetWindows.slice(2).map((win, sIdx) => {
          let sX = 0;
          let sY = 0;
          let sW = 0;
          const sH = largeH; // Chiều cao khớp hoàn toàn với cửa sổ lớn bên cạnh

          const rightStartX = startX + largeW + gap;

          if (sIdx < rowTopCount) {
            // Hàng trên bên phải
            const topColW = Math.round((rightW - (rowTopCount - 1) * gap) / rowTopCount);
            sW = topColW;
            sX = rightStartX + sIdx * (topColW + gap);
            sY = startY;
          } else {
            // Hàng dưới bên phải
            const bIdx = sIdx - rowTopCount;
            const bottomColW = Math.round((rightW - (rowBottomCount - 1) * gap) / rowBottomCount);
            sW = bottomColW;
            sX = rightStartX + bIdx * (bottomColW + gap);
            sY = startY + largeH + gap;
          }

          return {
            ...win,
            x: sX,
            y: sY,
            width: sW,
            height: sH,
            zIndex: sIdx + 1,
            autoScale: true,
          };
        });

        updatedWindows = [largeWinTop, largeWinBottom, ...satellites];
      }
    } else if (chosenLayout === 'studio') {
      const count = targetWindows.length;
      const mainW = 1080;
      const mainH = 700;
      const gap = 16;

      if (count <= 1) {
        const startX = Math.round(centerX - mainW / 2);
        const startY = Math.round(centerY - mainH / 2);
        updatedWindows = targetWindows.map((win, idx) => ({
          ...win,
          x: startX,
          y: startY,
          width: mainW,
          height: mainH,
          zIndex: idx + 1,
          autoScale: false,
        }));
      } else {
        const rightCount = count - 1;
        const rightW = rightCount >= 4 ? 1220 : 880;
        const totalW = mainW + gap + rightW;
        const totalH = mainH;
        const startX = Math.round(centerX - totalW / 2);
        const startY = Math.round(centerY - totalH / 2);

        const rowTopCount = Math.floor(rightCount / 2);
        const rowBottomCount = rightCount - rowTopCount;
        const subH = Math.round((mainH - gap) / 2); // 342px

        const mainWin = {
          ...targetWindows[0],
          x: startX,
          y: startY,
          width: mainW,
          height: mainH,
          zIndex: 10,
          autoScale: false,
        };

        const satellites = targetWindows.slice(1).map((win, sIdx) => {
          let sX = 0;
          let sY = 0;
          let sW = 0;
          const sH = subH;

          if (sIdx < rowTopCount) {
            const topW = Math.round((rightW - (rowTopCount - 1) * gap) / rowTopCount);
            sW = topW;
            sX = startX + mainW + gap + sIdx * (topW + gap);
            sY = startY;
          } else {
            const bIdx = sIdx - rowTopCount;
            const bottomW = Math.round((rightW - (rowBottomCount - 1) * gap) / rowBottomCount);
            sW = bottomW;
            sX = startX + mainW + gap + bIdx * (bottomW + gap);
            sY = startY + subH + gap;
          }

          return {
            ...win,
            x: sX,
            y: sY,
            width: sW,
            height: sH,
            zIndex: sIdx + 1,
            autoScale: true,
          };
        });

        updatedWindows = [mainWin, ...satellites];
      }
    } else {
      // Bố cục 3x2 hoặc 2x3 siêu rộng (Widescreen HD)
      const is3x2 = chosenLayout === '3x2';
      const cols = is3x2 ? 3 : 2;
      const colWidth = is3x2 ? 840 : 880;
      const rowHeight = is3x2 ? 520 : 480;
      const gap = 16;
      const rows = Math.ceil(targetWindows.length / cols);

      const totalW = cols * colWidth + (cols - 1) * gap;
      const totalH = rows * rowHeight + (rows - 1) * gap;

      const startX = Math.round(centerX - totalW / 2);
      const startY = Math.round(centerY - totalH / 2);

      updatedWindows = targetWindows.map((win, idx) => {
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        return {
          ...win,
          x: startX + col * (colWidth + gap),
          y: startY + row * (rowHeight + gap),
          width: colWidth,
          height: rowHeight,
          zIndex: idx + 1,
          autoScale: true,
        };
      });
    }

    // [P2-12] Tôn trọng trạng thái khoá: không âm thầm dịch chuyển cửa sổ bị khoá
    const finalUpdated = updatedWindows.map((nextWin) => {
      const orig = targetWindows.find((w) => w.id === nextWin.id);
      if (orig?.isLocked) {
        return orig;
      }
      return nextWin;
    });

    setWindows([...finalUpdated, ...otherWindows]);
    setBubbleGroup({
      isActive: true,
      layout: chosenLayout,
      windowIds: targetWindows.map((w) => w.id),
    });

    // [P0-02] Nếu cụm bong bóng sau khi đổi bố cục vượt ra ngoài vùng nhìn, tự fit viewport (không sửa tọa độ world)
    const anyHeaderOffscreen = finalUpdated.some((w) =>
      isWindowOffscreen(
        w,
        { pan, zoom },
        { width: window.innerWidth, height: window.innerHeight },
        DEFAULT_SAFE_INSETS
      )
    );
    if (anyHeaderOffscreen) {
      const fitted = computeFitViewport({
        targetWindows: finalUpdated,
        screenSize: { width: window.innerWidth, height: window.innerHeight },
        safeInsets: DEFAULT_SAFE_INSETS,
        bubbleHeaderAllowance: 42,
      });
      setZoom(fitted.zoom);
      setPan(fitted.pan);
    }
  }, [windows, pan, zoom, bubbleGroup.isActive, bubbleGroup.windowIds, setZoom, setPan]);

  // Tách rời các cửa sổ khỏi bong bóng (giữ nguyên preset layout - P2-12)
  const ungroupBubble = useCallback(() => {
    setBubbleGroup((prev) => ({
      ...prev,
      isActive: false,
      windowIds: [],
    }));
  }, []);

  // Lọc danh sách các cửa sổ thành viên thuộc bong bóng
  const memberWindows = useMemo(() => {
    if (!bubbleGroup.isActive) return [];
    return windows.filter((w) => bubbleGroup.windowIds.includes(w.id));
  }, [bubbleGroup.isActive, bubbleGroup.windowIds, windows]);

  // Tính toán khung bao ngoài (Bounding Box) của Bong Bóng Nổi (Siêu gọn - Tiết kiệm tối đa không gian)
  const bubbleBounds = useMemo(() => {
    if (memberWindows.length === 0) return null;
    const minX = Math.min(...memberWindows.map((w) => w.x));
    const minY = Math.min(...memberWindows.map((w) => w.y));
    const maxX = Math.max(...memberWindows.map((w) => w.x + w.width));
    const maxY = Math.max(...memberWindows.map((w) => w.y + w.height));
    const minZ = Math.min(...memberWindows.map((w) => w.zIndex), 1);

    return {
      x: minX - 8,
      y: minY - 38, // 28px header + 5px top offset + 5px gap
      width: (maxX - minX) + 16,
      height: (maxY - minY) + 46, // 38px top + 8px bottom
      zIndex: Math.max(minZ - 1, 0),
    };
  }, [memberWindows]);

  // Quản lý trạng thái kéo thả hoán đổi vị trí cửa sổ trong bong bóng (Drag & Swap)
  const [swapTargetId, setSwapTargetId] = useState<string | null>(null);
  const swapTargetIdRef = useRef<string | null>(null);
  const [draggingWinId, setDraggingWinId] = useState<string | null>(null);

  // Trạng thái Giữ 2 giây để Vứt / Quăng cửa sổ (Hold-to-Eject / Hold-to-Inject)
  const [ejectReadyWinId, setEjectReadyWinId] = useState<string | null>(null);
  const [injectReadyWinId, setInjectReadyWinId] = useState<string | null>(null);
  const [holdingWinId, setHoldingWinId] = useState<string | null>(null);
  const [holdRemainingSeconds, setHoldRemainingSeconds] = useState<number>(2.0);

  const holdTimerRef = useRef<any>(null);
  const holdShowTimerRef = useRef<any>(null);
  const holdIntervalRef = useRef<any>(null);
  const holdStartCoordsRef = useRef<{ x: number; y: number } | null>(null);
  const holdStartTimeRef = useRef<number>(0);
  const HOLD_DURATION_MS = 2000;

  const cancelHoldTimer = useCallback(() => {
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    if (holdShowTimerRef.current) {
      clearTimeout(holdShowTimerRef.current);
      holdShowTimerRef.current = null;
    }
    if (holdIntervalRef.current) {
      clearInterval(holdIntervalRef.current);
      holdIntervalRef.current = null;
    }
    setHoldingWinId(null);
    holdStartCoordsRef.current = null;
  }, []);

  const startHoldTimer = useCallback((winId: string, clientX: number, clientY: number) => {
    cancelHoldTimer();

    // [P0-03] Không kích hoạt hold timer trên cửa sổ đang bị khoá
    const targetWin = windows.find((w) => w.id === winId);
    if (!targetWin || targetWin.isLocked) {
      return;
    }

    // Nếu cửa sổ này đã ở trạng thái ready -> không cần đếm lại
    if (winId === ejectReadyWinId || winId === injectReadyWinId) {
      return;
    }

    holdStartCoordsRef.current = { x: clientX, y: clientY };
    holdStartTimeRef.current = Date.now();
    setHoldRemainingSeconds(2.0);

    // Trì hoãn 250ms trước khi hiện vòng đếm ngược để click thường không làm nháy/ẩn WebView2
    holdShowTimerRef.current = setTimeout(() => {
      setHoldingWinId(winId);
    }, 250);

    holdIntervalRef.current = setInterval(() => {
      const elapsed = Date.now() - holdStartTimeRef.current;
      const remaining = Math.max(0, (HOLD_DURATION_MS - elapsed) / 1000);
      setHoldRemainingSeconds(remaining);
    }, 100);

    holdTimerRef.current = setTimeout(() => {
      cancelHoldTimer();
      // Nếu thuộc bong bóng: kích hoạt Vứt ra ngoài (Eject)
      // Nếu ngoài bong bóng: kích hoạt Quăng vào bong bóng (Inject)
      const isMember = bubbleGroup.isActive && bubbleGroup.windowIds.includes(winId);
      if (isMember) {
        setEjectReadyWinId(winId);
        setInjectReadyWinId(null);
      } else {
        setInjectReadyWinId(winId);
        setEjectReadyWinId(null);
      }
    }, HOLD_DURATION_MS);
  }, [cancelHoldTimer, ejectReadyWinId, injectReadyWinId, bubbleGroup.isActive, bubbleGroup.windowIds, windows]);

  useEffect(() => {
    const handleGlobalPointerMove = (e: PointerEvent) => {
      if (holdStartCoordsRef.current && holdTimerRef.current) {
        const dx = Math.abs(e.clientX - holdStartCoordsRef.current.x);
        const dy = Math.abs(e.clientY - holdStartCoordsRef.current.y);
        if (dx > 6 || dy > 6) {
          cancelHoldTimer();
        }
      }
    };
    const handleGlobalPointerEnd = () => {
      if (holdTimerRef.current || holdShowTimerRef.current) {
        cancelHoldTimer();
      }
    };
    const handleGlobalBlur = () => {
      cancelHoldTimer();
      setEjectReadyWinId(null);
      setInjectReadyWinId(null);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        cancelHoldTimer();
        setEjectReadyWinId(null);
        setInjectReadyWinId(null);
        setIsWindowManagerOpen(false);
      }
    };

    window.addEventListener('pointermove', handleGlobalPointerMove);
    window.addEventListener('pointerup', handleGlobalPointerEnd);
    window.addEventListener('pointercancel', handleGlobalPointerEnd);
    window.addEventListener('blur', handleGlobalBlur);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('pointermove', handleGlobalPointerMove);
      window.removeEventListener('pointerup', handleGlobalPointerEnd);
      window.removeEventListener('pointercancel', handleGlobalPointerEnd);
      window.removeEventListener('blur', handleGlobalBlur);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [cancelHoldTimer]);

  // Xác định cửa sổ đích cần hoán đổi (Dựa vào vị trí con trỏ chuột hoặc diện tích chồng lấn)
  const findSwapTarget = (
    draggedId: string,
    d: { x: number; y: number },
    e?: any
  ): string | null => {
    if (!bubbleGroup.isActive || !bubbleGroup.windowIds.includes(draggedId)) {
      return null;
    }

    const draggedWin = windows.find((w) => w.id === draggedId);
    if (!draggedWin) return null;

    // TẦNG 1: Kiểm tra toạ độ con trỏ chuột (Mouse Pointer Hit Test - Chính xác và nhạy nhất)
    const clientX =
      e?.clientX ??
      e?.nativeEvent?.clientX ??
      (e?.touches && e.touches[0]?.clientX);
    const clientY =
      e?.clientY ??
      e?.nativeEvent?.clientY ??
      (e?.touches && e.touches[0]?.clientY);

    if (clientX !== undefined && clientY !== undefined) {
      const mouseCanvasX = (clientX - pan.x) / zoom;
      const mouseCanvasY = (clientY - pan.y) / zoom;

      const pointerHit = memberWindows.find(
        (w) =>
          w.id !== draggedId &&
          mouseCanvasX >= w.x &&
          mouseCanvasX <= w.x + w.width &&
          mouseCanvasY >= w.y &&
          mouseCanvasY <= w.y + w.height
      );

      if (pointerHit) {
        return pointerHit.id;
      }
    }

    // TẦNG 2: Kiểm tra diện tích chồng lấn rõ ràng (> 30% diện tích cửa sổ đích)
    let maxOverlapArea = 0;
    let bestOverlapId: string | null = null;

    for (const w of memberWindows) {
      if (w.id === draggedId) continue;
      const xOverlap = Math.max(
        0,
        Math.min(d.x + draggedWin.width, w.x + w.width) - Math.max(d.x, w.x)
      );
      const yOverlap = Math.max(
        0,
        Math.min(d.y + draggedWin.height, w.y + w.height) - Math.max(d.y, w.y)
      );
      const area = xOverlap * yOverlap;

      if (area > maxOverlapArea) {
        maxOverlapArea = area;
        bestOverlapId = w.id;
      }
    }

    if (bestOverlapId && maxOverlapArea > 0) {
      const target = memberWindows.find((w) => w.id === bestOverlapId);
      if (target) {
        const targetArea = target.width * target.height;
        if (maxOverlapArea >= targetArea * 0.3) {
          return bestOverlapId;
        }
      }
    }

    return null;
  };

  // Phát hiện cửa sổ đích khi đang kéo cửa sổ thành viên trong bong bóng
  const handleWindowDrag = (draggedId: string, d: { x: number; y: number }, e?: any) => {
    cancelHoldTimer();

    if (!bubbleGroup.isActive || !bubbleGroup.windowIds.includes(draggedId)) {
      if (swapTargetIdRef.current) {
        swapTargetIdRef.current = null;
        setSwapTargetId(null);
      }
      return;
    }

    const targetId = findSwapTarget(draggedId, d, e);
    if (swapTargetIdRef.current !== targetId) {
      swapTargetIdRef.current = targetId;
      setSwapTargetId(targetId);
    }
  };

  // Hoán đổi vị trí hoặc điều chỉnh vị trí tự do khi buông chuột (Drag & Drop Swap & Free Position Adjust)
  const handleWindowDragStop = (draggedId: string, d: { x: number; y: number }, e?: any) => {
    setIsDragging(false);
    setDraggingWinId(null);
    cancelHoldTimer();

    const originalWin = windows.find((w) => w.id === draggedId);
    const cleanX = Number.isFinite(d.x) ? Math.round(d.x) : (originalWin ? originalWin.x : 0);
    const cleanY = Number.isFinite(d.y) ? Math.round(d.y) : (originalWin ? originalWin.y : 0);

    const winWidth = originalWin?.width ?? 400;
    const winHeight = originalWin?.height ?? 300;
    const winCenterX = cleanX + winWidth / 2;
    const winCenterY = cleanY + winHeight / 2;

    const isInsideBubble = bubbleBounds ? (
      winCenterX >= bubbleBounds.x &&
      winCenterX <= bubbleBounds.x + bubbleBounds.width &&
      winCenterY >= bubbleBounds.y &&
      winCenterY <= bubbleBounds.y + bubbleBounds.height
    ) : false;

    // TRƯỜNG HỢP 1: CỬA SỔ ĐANG Ở CHẾ ĐỘ VỨT RA NGOÀI (EJECT READY)
    if (ejectReadyWinId === draggedId) {
      setEjectReadyWinId(null);
      if (!isInsideBubble) {
        // ĐÃ VỨT THÀNH CÔNG RA NGOÀI BONG BÓNG!
        setWindows((prev) =>
          prev.map((w) => (w.id === draggedId ? { ...w, x: cleanX, y: cleanY } : w))
        );
        const remainingIds = bubbleGroup.windowIds.filter((id) => id !== draggedId);
        setBubbleGroup((prev) => ({
          ...prev,
          windowIds: remainingIds,
          isActive: remainingIds.length > 0 ? prev.isActive : false,
        }));
        setSwapTargetId(null);
        swapTargetIdRef.current = null;
        return;
      }
      // Nếu thả lại bên trong: tiếp tục xử lý hoán đổi hoặc giữ nguyên trong bong bóng
    }

    // TRƯỜNG HỢP 2: CỬA SỔ ĐANG Ở CHẾ ĐỘ QUĂNG VÀO BONG BÓNG (INJECT READY)
    if (injectReadyWinId === draggedId) {
      setInjectReadyWinId(null);
      if (isInsideBubble) {
        // ĐÃ QUĂNG THÀNH CÔNG VÀO BONG BÓNG - BẢO TOÀN 100% VỊ TRÍ & KÍCH THƯỚC CỦA TẤT CẢ CỬA SỔ HIỆN CÓ!
        // 1. Cập nhật vị trí cửa sổ mới vào toạ độ thả (cleanX, cleanY)
        setWindows((prev) =>
          prev.map((w) => (w.id === draggedId ? { ...w, x: cleanX, y: cleanY } : w))
        );
        // 2. Gia nhập vào danh sách thành viên bong bóng mà KHÔNG gọi hàm reset lưới
        setBubbleGroup((prev) => ({
          ...prev,
          isActive: true,
          windowIds: [...prev.windowIds.filter((id) => id !== draggedId), draggedId],
        }));
        setSwapTargetId(null);
        swapTargetIdRef.current = null;
        return;
      }
    }

    const isMember = bubbleGroup.isActive && bubbleGroup.windowIds.includes(draggedId);
    if (!isMember) {
      // Cửa sổ bên ngoài bong bóng di chuyển tự do
      setWindows((prev) => prev.map((w) => (w.id === draggedId ? { ...w, x: cleanX, y: cleanY } : w)));
      setSwapTargetId(null);
      swapTargetIdRef.current = null;
      return;
    }

    // Xác định cửa sổ mục tiêu để hoán đổi
    let finalTargetId = findSwapTarget(draggedId, d, e);
    if (!finalTargetId) {
      finalTargetId = swapTargetIdRef.current;
    }
    if (!finalTargetId) {
      finalTargetId = swapTargetId;
    }

    setSwapTargetId(null);
    swapTargetIdRef.current = null;

    if (finalTargetId && finalTargetId !== draggedId) {
      // [P2-12] Tôn trọng trạng thái khoá: không âm thầm di chuyển cửa sổ đích đang bị khoá!
      const targetWinObj = windows.find((w) => w.id === finalTargetId);
      if (targetWinObj?.isLocked) {
        showToast('Cửa sổ đích đang bị khóa, không thể hoán đổi vị trí.', 'info');
        return;
      }
      // HOÁN ĐỔI NGUYÊN TỬ (ATOMIC SWAP) VỊ TRÍ, KÍCH THƯỚC VÀ AUTOSCALE GIỮA 2 CỬA SỔ
      setWindows((prev) => {
        const curDragged = prev.find((w) => w.id === draggedId);
        const curTarget = prev.find((w) => w.id === finalTargetId);
        if (!curDragged || !curTarget) return prev;

        const targetProps = {
          x: curTarget.x,
          y: curTarget.y,
          width: curTarget.width,
          height: curTarget.height,
          autoScale: curTarget.autoScale,
        };
        const draggedProps = {
          x: curDragged.x,
          y: curDragged.y,
          width: curDragged.width,
          height: curDragged.height,
          autoScale: curDragged.autoScale,
        };

        return prev.map((w) => {
          if (w.id === draggedId) {
            return { ...w, ...targetProps };
          }
          if (w.id === finalTargetId) {
            return { ...w, ...draggedProps };
          }
          return w;
        });
      });

      // Đồng bộ hoán đổi thứ tự trong mảng bubbleGroup.windowIds
      setBubbleGroup((prev) => {
        const nextIds = [...prev.windowIds];
        const idx1 = nextIds.indexOf(draggedId);
        const idx2 = nextIds.indexOf(finalTargetId);
        if (idx1 !== -1 && idx2 !== -1) {
          nextIds[idx1] = finalTargetId;
          nextIds[idx2] = draggedId;
        }
        return {
          ...prev,
          windowIds: nextIds,
        };
      });
      return;
    }

    // NẾU KHÔNG HOÁN ĐỔI VỚI CỬA SỔ NÀO: ĐIỀU CHỈNH VỊ TRÍ TỰ DO TRONG BONG BÓNG!
    // Giữ nguyên toạ độ mới (cleanX, cleanY) và tự động lưu vào hệ thống!
    setWindows((prev) =>
      prev.map((w) => (w.id === draggedId ? { ...w, x: cleanX, y: cleanY } : w))
    );
  };

  // Kéo di chuyển đồng bộ toàn bộ cụm cửa sổ trong bong bóng
  const handleBubbleDragStart = (e: React.MouseEvent) => {
    e.stopPropagation();
    setIsDragging(true);
    setIsWorkspaceFocused(false);

    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const initialPositions = memberWindows.map((w) => ({ id: w.id, x: w.x, y: w.y }));

    const handleMouseMove = (moveEvent: MouseEvent) => {
      const dx = (moveEvent.clientX - startClientX) / zoom;
      const dy = (moveEvent.clientY - startClientY) / zoom;

      setWindows((prev) =>
        prev.map((w) => {
          const init = initialPositions.find((p) => p.id === w.id);
          return init ? { ...w, x: Math.round(init.x + dx), y: Math.round(init.y + dy) } : w;
        })
      );
    };

    const handleMouseUp = () => {
      setIsDragging(false);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
  };

  const updateWindowUrl = (id: string, url: string) => {
    setWindows((prev) => prev.map((w) => (w.id === id ? { ...w, url } : w)));
  };

  const toggleAutoScale = (id: string) => {
    setWindows((prev) => prev.map((w) => (w.id === id ? { ...w, autoScale: !w.autoScale } : w)));
  };

  const toggleFreeze = (id: string) => {
    setWindows((prev) => prev.map((w) => (w.id === id ? { ...w, isFrozen: !w.isFrozen } : w)));
  };

  const toggleLock = (id: string) => {
    setWindows((prev) => prev.map((w) => (w.id === id ? { ...w, isLocked: !w.isLocked } : w)));
  };

  const toggleMusicWindow = () => {
    if (!isMusicWindowOpen) {
      const currentCenterX = (window.innerWidth / 2 - pan.x) / zoom;
      const currentCenterY = (window.innerHeight / 2 - pan.y) / zoom;
      const dist = Math.hypot(musicPos.x - currentCenterX, musicPos.y - currentCenterY);
      if (dist > (Math.max(window.innerWidth, window.innerHeight) / zoom) * 1.5) {
        setMusicPos({
          x: Math.round(currentCenterX - 145),
          y: Math.round(currentCenterY - 180),
        });
      }
      setIsMusicWindowOpen(true);
      const maxZ = Math.max(...windows.map((w) => w.zIndex), musicZIndex, 0);
      setMusicZIndex(maxZ + 1);
    } else {
      setIsMusicWindowOpen(false);
    }
  };

  const handleTurboPurgeRAM = async () => {
    if (!isTauriRuntime()) {
      showToast('Thu hồi WebView đóng băng chỉ khả dụng trong ứng dụng Desktop HTUNG.', 'info');
      return;
    }
    try {
      const res = await cleanMemory();
      if (res.success) {
        const msg =
          res.freedWebviews > 0
            ? `Đã thu hồi ${res.freedWebviews} WebView đóng băng (giữ nguyên cookie/phiên đăng nhập).`
            : 'Không có WebView đóng băng cần thu hồi. Bật ❄️ hoặc Eco Mode để tạm ngưng cửa sổ ẩn.';
        showToast(msg, 'info');
      } else {
        showToast(`Thu hồi bộ nhớ thất bại: ${res.error || 'Lỗi không xác định'}`, 'error');
      }
    } catch (e) {
      showToast(
        `Lỗi gọi clean_memory: ${e instanceof Error ? e.message : String(e)}`,
        'error'
      );
    }
  };

  // Phím tắt bàn phím toàn cục
  useEffect(() => {
    const handleShortcut = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        const input = document.getElementById('dock-input-field') as HTMLInputElement;
        if (input) {
          input.focus();
          input.select();
        }
      }
    };
    window.addEventListener('keydown', handleShortcut);
    return () => window.removeEventListener('keydown', handleShortcut);
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (isSettingsOpen || isWindowManagerOpen) return;
      const target = e.target as HTMLElement | null;
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target?.isContentEditable
      ) {
        return;
      }
      if (!isWorkspaceFocused) return;

      const PAN_STEP = 50;

      if (e.key === zoomInKey) {
        zoomIn();
      } else if (e.key === zoomOutKey) {
        zoomOut();
      } else if (e.key === panUpKey) {
        panBy(0, PAN_STEP);
      } else if (e.key === panDownKey) {
        panBy(0, -PAN_STEP);
      } else if (e.key === panLeftKey) {
        panBy(PAN_STEP, 0);
      } else if (e.key === panRightKey) {
        panBy(-PAN_STEP, 0);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [zoomInKey, zoomOutKey, panUpKey, panDownKey, panLeftKey, panRightKey, isWorkspaceFocused, isSettingsOpen, zoomIn, zoomOut, panBy]);

  // Helper áp dụng trọn vẹn snapshot đã chuẩn hóa (không sót field từ hồ sơ cũ - P1-06)
  const applyNormalizedWorkspace = useCallback(
    (normalized: VersionedWorkspaceData) => {
      setWindows(normalized.windows);
      setZoom(normalized.zoom);
      setPan(normalized.pan);
      setBgUrl(normalized.bgUrl);
      setToolbarColor(normalized.toolbarColor);
      setBgDim(normalized.bgDim);
      setBgSize(normalized.bgSize);
      setEcoMode(normalized.ecoMode);
      setZoomInKey(normalized.zoomInKey);
      setZoomOutKey(normalized.zoomOutKey);
      setPanUpKey(normalized.panUpKey);
      setPanDownKey(normalized.panDownKey);
      setPanLeftKey(normalized.panLeftKey);
      setPanRightKey(normalized.panRightKey);
      setMusicPos(normalized.musicPos);
      setMusicSize(normalized.musicSize);
      setIsMusicWindowOpen(normalized.isMusicWindowOpen);
      setBubbleGroup(
        normalized.bubbleGroup ?? {
          isActive: false,
          layout: '3x2',
          windowIds: [],
        }
      );
      revisionRef.current = normalized.revision ?? 0;
    },
    [setPan, setZoom]
  );

  // Nạp dữ liệu hồ sơ cục bộ + đối chiếu revision mới nhất giữa Rust DB và LocalStorage (P1-06)
  useEffect(() => {
    let isMounted = true;
    const hasBackend = isTauriRuntime();
    corruptGuardRef.current = false;
    loadedProfileRef.current = null;

    const readLocalRaw = (): unknown => {
      try {
        const saved = localStorage.getItem('cw_saved_workspace_' + currentUser);
        if (!saved) return null;
        return JSON.parse(saved);
      } catch {
        return '__CORRUPT_LOCAL_JSON__';
      }
    };

    const finishWithReconcile = (dbLoad: unknown) => {
      if (!isMounted) return;
      activeProfileRef.current = currentUser;
      const defaults = {
        bgUrl: bgBlackholeImg,
        screenWidth: window.innerWidth,
        screenHeight: window.innerHeight,
      };
      const localRaw = readLocalRaw();
      const result = pickNewestValidWorkspace(dbLoad, localRaw, defaults);

      if (result.status === 'ok') {
        applyNormalizedWorkspace(result.data);
        if (result.protectDisk) {
          // Backend báo corrupt/ioError nhưng local còn bản hợp lệ: nạp bản phục hồi cục bộ và KHÓA ghi đè tệp gốc!
          corruptGuardRef.current = true;
          setSaveStatus('corrupt');
          setSaveError(
            result.warning || 'Tệp gốc trên đĩa đang bị lỗi; tạm khóa ghi đè để bảo vệ dữ liệu gốc.'
          );
          showToast(
            `Đã khôi phục tạm từ localStorage cho "${currentUser}". Tệp gốc bị lỗi trên đĩa được giữ nguyên không ghi đè.`,
            'error'
          );
        } else {
          setSaveStatus('saved');
          setSaveError(result.warning ?? null);
          if (result.warning) {
            showToast(result.warning, 'info');
          }
        }
      } else if (result.status === 'corrupt' || result.status === 'ioError') {
        // KHÔNG BAO GIỜ biến lỗi đọc/file hỏng thành hồ sơ mới hay ghi đè preset mặc định! (R2-3)
        corruptGuardRef.current = true;
        applyNormalizedWorkspace(createFreshProfileDefaults(defaults));
        setSaveStatus('corrupt');
        setSaveError(result.error);
        showToast(
          `Hồ sơ "${currentUser}" gặp lỗi đọc/dữ liệu hỏng (${result.error}). Đã giữ nguyên tệp gốc & tạm khóa tự lưu.`,
          'error'
        );
      } else {
        // Hồ sơ hoàn toàn mới (Missing trên cả đĩa và localStorage)
        if (currentUser === 'default') {
          const fresh = createFreshProfileDefaults(defaults);
          const fitted = computeFitViewport({
            targetWindows: INITIAL_WINDOWS,
            screenSize: { width: window.innerWidth, height: window.innerHeight },
            safeInsets: DEFAULT_SAFE_INSETS,
            bubbleHeaderAllowance: 42,
          });
          applyNormalizedWorkspace({
            ...fresh,
            windows: INITIAL_WINDOWS,
            zoom: fitted.zoom,
            pan: fitted.pan,
            bubbleGroup: {
              isActive: true,
              layout: '3x2',
              windowIds: INITIAL_WINDOWS.map((w) => w.id),
            },
          });
        } else {
          // Hồ sơ cục bộ mới khác 'default': khởi tạo sạch 100%, không rò rỉ dữ liệu từ hồ sơ trước
          applyNormalizedWorkspace(createFreshProfileDefaults(defaults));
        }
        setSaveStatus('saved');
        setSaveError(null);
      }

      loadedProfileRef.current = currentUser;
      setIsLoaded(true);
    };

    if (hasBackend) {
      loadWorkspace(currentUser)
        .then((dbLoad) => finishWithReconcile(dbLoad))
        .catch((e: unknown) => {
          const errMsg = e instanceof Error ? e.message : String(e);
          console.error('Lỗi IPC đọc Backend Database:', errMsg);
          // Lỗi IPC đọc backend PHẢI báo ioError để KHÔNG bao giờ biến thành hồ sơ trống & ghi đè preset!
          finishWithReconcile({ status: 'ioError', error: `Lỗi IPC đọc dữ liệu: ${errMsg}` });
        });
    } else {
      queueMicrotask(() => finishWithReconcile({ status: 'missing' }));
    }

    return () => {
      isMounted = false;
    };
  }, [currentUser, applyNormalizedWorkspace, showToast]);

  // Helper xây dựng payload kèm schemaVersion + revision + updatedAt
  const buildSnapshotPayload = useCallback(
    (bumpRevision: boolean): VersionedWorkspaceData => {
      if (bumpRevision) {
        revisionRef.current += 1;
      }
      return {
        schemaVersion: WORKSPACE_SCHEMA_VERSION,
        revision: revisionRef.current,
        updatedAt: Date.now(),
        windows,
        zoom,
        pan,
        bgUrl,
        toolbarColor,
        bgDim,
        bgSize,
        ecoMode,
        zoomInKey,
        zoomOutKey,
        panUpKey,
        panDownKey,
        panLeftKey,
        panRightKey,
        musicPos,
        musicSize,
        isMusicWindowOpen,
        bubbleGroup,
      };
    },
    [
      windows,
      zoom,
      pan,
      bgUrl,
      toolbarColor,
      bgDim,
      bgSize,
      ecoMode,
      zoomInKey,
      zoomOutKey,
      panUpKey,
      panDownKey,
      panLeftKey,
      panRightKey,
      musicPos,
      musicSize,
      isMusicWindowOpen,
      bubbleGroup,
    ]
  );

  // Hàng đợi ghi tuần tự per-profile có retry giới hạn, lọc ACK cũ & báo lỗi localStorage thật (P1-06, R2-3)
  const flushSaveSnapshot = useCallback(
    (profileId: string, payload: VersionedWorkspaceData): Promise<void> => {
      if (corruptGuardRef.current) return Promise.resolve();

      const rev = payload.revision ?? 0;
      latestDispatchedRevRef.current[profileId] = Math.max(
        latestDispatchedRevRef.current[profileId] ?? 0,
        rev
      );

      let localSaveOk = true;
      let localErrMsg: string | null = null;
      try {
        localStorage.setItem('cw_saved_workspace_' + profileId, JSON.stringify(payload));
      } catch (err) {
        localSaveOk = false;
        localErrMsg = err instanceof Error ? err.message : 'Lỗi ghi localStorage';
        console.warn('Lỗi ghi localStorage:', err);
      }

      if (!isTauriRuntime()) {
        if (activeProfileRef.current === profileId) {
          if (localSaveOk) {
            setSaveStatus('saved');
            setSaveError(null);
          } else {
            // Không bao giờ báo Saved nếu localStorage lỗi ở browser mode!
            setSaveStatus('error');
            setSaveError(`Lưu trình duyệt thất bại: ${localErrMsg}`);
          }
        }
        return Promise.resolve();
      }

      if (activeProfileRef.current === profileId) {
        setSaveStatus('saving');
      }

      const prevQueue = saveQueuesRef.current[profileId] ?? Promise.resolve();
      const task = prevQueue.then(async () => {
        let lastErr: unknown = null;
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const ack = await saveWorkspace(profileId, payload);
            if (ack?.ok) {
              // Chỉ đánh dấu Saved nếu vẫn đang ở đúng hồ sơ và KHÔNG có snapshot mới hơn đang chờ lưu!
              if (
                activeProfileRef.current === profileId &&
                rev >= (latestDispatchedRevRef.current[profileId] ?? 0)
              ) {
                setSaveStatus('saved');
                setSaveError(null);
              }
              return;
            }
            lastErr = new Error('Backend không xác nhận lưu (ok=false)');
          } catch (err) {
            lastErr = err;
          }
        }
        if (activeProfileRef.current === profileId) {
          setSaveStatus('error');
          setSaveError(lastErr instanceof Error ? lastErr.message : String(lastErr));
        }
      });
      saveQueuesRef.current[profileId] = task.catch(() => {});
      return task;
    },
    []
  );

  // Tự động lưu: ghi bản phục hồi localStorage TỨC THÌ (sống sót nếu kill < 400ms), debounce IPC đĩa 400ms (P1-06, R2-3)
  useEffect(() => {
    if (!isLoaded || loadedProfileRef.current !== currentUser || corruptGuardRef.current) return;
    if (isDragging || isPanning) {
      setSaveStatus('dirty');
      return;
    }

    const snapshot = buildSnapshotPayload(true);
    latestPayloadRef.current = snapshot;
    latestDispatchedRevRef.current[currentUser] = Math.max(
      latestDispatchedRevRef.current[currentUser] ?? 0,
      snapshot.revision ?? 0
    );

    // Ghi ngay bản khôi phục localStorage (0ms delay) để chống mất thay đổi khi bị kill trước 400ms
    let localImmediateOk = true;
    let localImmediateErr: string | null = null;
    try {
      localStorage.setItem('cw_saved_workspace_' + currentUser, JSON.stringify(snapshot));
    } catch (err) {
      localImmediateOk = false;
      localImmediateErr = err instanceof Error ? err.message : 'Lỗi ghi localStorage';
    }

    if (!isTauriRuntime()) {
      if (localImmediateOk) {
        setSaveStatus('saved');
        setSaveError(null);
      } else {
        setSaveStatus('error');
        setSaveError(`Lưu trình duyệt thất bại: ${localImmediateErr}`);
      }
      return;
    }

    setSaveStatus('dirty');
    const timer = window.setTimeout(() => {
      flushSaveSnapshot(currentUser, snapshot);
    }, 400);

    return () => {
      window.clearTimeout(timer);
    };
  }, [isLoaded, currentUser, isDragging, isPanning, buildSnapshotPayload, flushSaveSnapshot]);

  // Refs ổn định cho onCloseRequested để không bao giờ đăng ký trùng listener khi state thay đổi
  const closeFlushContextRef = useRef({
    isLoaded,
    currentUser,
    buildSnapshotPayload,
    flushSaveSnapshot,
  });
  closeFlushContextRef.current = {
    isLoaded,
    currentUser,
    buildSnapshotPayload,
    flushSaveSnapshot,
  };

  // Flush an toàn khi đóng ứng dụng — LUÔN tạo snapshot tươi ngay cả khi đang kéo/pan (R2-3)
  useEffect(() => {
    const handleBeforeUnload = () => {
      const ctx = closeFlushContextRef.current;
      if (!ctx.isLoaded || loadedProfileRef.current !== ctx.currentUser || corruptGuardRef.current) return;
      const payload = ctx.buildSnapshotPayload(true);
      latestPayloadRef.current = payload;
      try {
        localStorage.setItem('cw_saved_workspace_' + ctx.currentUser, JSON.stringify(payload));
      } catch {}
    };
    window.addEventListener('beforeunload', handleBeforeUnload);

    let disposed = false;
    let unlistenClose: (() => void) | null = null;
    if (isTauriRuntime()) {
      let flushing = false;
      getCurrentWindow()
        .onCloseRequested(async () => {
          if (flushing) return;
          const ctx = closeFlushContextRef.current;
          if (!ctx.isLoaded || loadedProfileRef.current !== ctx.currentUser || corruptGuardRef.current) {
            return;
          }
          flushing = true;
          try {
            // Tạo snapshot TƯƠI ngay tại thời điểm đóng (không dùng latestPayloadRef cũ lúc đang drag/pan!)
            const payload = ctx.buildSnapshotPayload(true);
            latestPayloadRef.current = payload;
            await Promise.race([
              ctx.flushSaveSnapshot(ctx.currentUser, payload),
              new Promise((r) => setTimeout(r, 1500)),
            ]);
          } catch {
            // Best-effort flush before window destroy
          }
        })
        .then((fn) => {
          if (disposed) {
            fn();
          } else {
            unlistenClose = fn;
          }
        })
        .catch(() => {});
    }

    return () => {
      disposed = true;
      window.removeEventListener('beforeunload', handleBeforeUnload);
      unlistenClose?.();
    };
  }, []);

  const handleLogin = async (nextAccount: string) => {
    const targetAccount = nextAccount.trim() || 'default';
    if (targetAccount === currentUser) return;

    // Flush snapshot TƯƠI của hồ sơ đang mở TRƯỚC khi chuyển sang hồ sơ mới (kể cả khi đang kéo/pan - R2-3)
    if (isLoaded && loadedProfileRef.current === currentUser && !corruptGuardRef.current) {
      const payload = buildSnapshotPayload(true);
      latestPayloadRef.current = payload;
      await flushSaveSnapshot(currentUser, payload);
    }

    // Dọn sạch trạng thái tạm thời để không rò rỉ sang hồ sơ mới
    cancelHoldTimer();
    setEjectReadyWinId(null);
    setInjectReadyWinId(null);
    setDraggingWinId(null);
    setSwapTargetId(null);
    swapTargetIdRef.current = null;
    setIsWindowManagerOpen(false);
    setPlaylist([]);
    setCurrentTrackIndex(-1);
    setIsMusicPlaying(false);
    setWindowStatuses({});
    latestPayloadRef.current = null;

    localStorage.setItem('cw_user', targetAccount);
    setIsLoaded(false);
    setCurrentUser(targetAccount);
  };

  if (!isLoaded) {
    return (
      <div
        style={{
          width: '100vw',
          height: '100vh',
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          background: '#000',
          color: '#fff',
        }}
      >
        Đang khởi tạo Hệ thống Cơ sở dữ liệu (Backend Database)...
      </div>
    );
  }

  return (
    <div
      className={`viewport ${isPanning || selectedTool === 'pan' ? 'panning' : ''} ${ecoMode ? 'eco-mode' : ''}`}
      onWheel={handleCanvasWheel}
      onMouseDown={handlePanStart}
      style={
        {
          '--bg-url': `url('${bgUrl}')`,
          '--toolbar-color': toolbarColor,
          '--bg-dim': bgDim,
          '--bg-size': bgSize,
        } as React.CSSProperties
      }
    >
      {dockToast && (
        <div className={`dock-toast-banner ${dockToast.kind}`} role="alert">
          <span>{dockToast.text}</span>
          <button
            type="button"
            className="wm-mini-btn"
            onClick={() => setDockToast(null)}
            aria-label="Đóng thông báo"
          >
            ✕
          </button>
        </div>
      )}
      <div
        className="workspace-pan-container"
        style={{
          transform: `translate(${pan.x}px, ${pan.y}px)`,
        }}
        onMouseDown={handlePanStart}
      >
        <div
          className="workspace-zoom-container"
          style={{
            transform: `scale(${zoom})`,
          }}
        >
          {/* KHUNG BONG BÓNG NỔI CHUNG (WINDOW BUBBLE CONTAINER - OPTION A) */}
          {bubbleBounds && (
            <div
              className={`bubble-group-wrapper ${injectReadyWinId ? 'bubble-group-accepting-inject' : ''}`}
              style={{
                left: bubbleBounds.x,
                top: bubbleBounds.y,
                width: bubbleBounds.width,
                height: bubbleBounds.height,
                zIndex: bubbleBounds.zIndex,
              }}
            >
              {injectReadyWinId && (
                <div className="bubble-inject-drop-target">
                  <div className="bubble-inject-drop-hint">
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                      <path d="M12 4v12m-6-6l6 6 6-6M4 20h16"/>
                    </svg>
                    <span>THẢ VÀO ĐÂY ĐỂ GIA NHẬP BONG BÓNG</span>
                  </div>
                </div>
              )}
              <div
                className="bubble-group-header"
                onMouseDown={handleBubbleDragStart}
              >
                <div className="bubble-header-left" title="Nắm giữ vùng này để di chuyển cụm bong bóng">
                  <span className="bubble-drag-indicator">⋮⋮</span>
                </div>

                <div className="bubble-header-controls" onMouseDown={(e) => e.stopPropagation()}>
                  <button
                    className={`bubble-num-btn ${bubbleGroup.layout === '3x2' ? 'active' : ''}`}
                    onClick={() => groupIntoBubble('3x2')}
                    title="Bố cục 1: 3 Cột × 2 Hàng (3×2 Rộng)"
                  >
                    1
                  </button>
                  <button
                    className={`bubble-num-btn ${bubbleGroup.layout === 'square' ? 'active' : ''}`}
                    onClick={() => groupIntoBubble('square')}
                    title="Bố cục 2: Vuông (2 Cửa sổ Lớn + 4 Vệ tinh)"
                  >
                    2
                  </button>
                  <button
                    className={`bubble-num-btn ${bubbleGroup.layout === 'studio' ? 'active' : ''}`}
                    onClick={() => groupIntoBubble('studio')}
                    title="Bố cục 3: Studio (1 Chart tâm điểm + 5 Vệ tinh)"
                  >
                    3
                  </button>
                  <button
                    className="bubble-num-btn btn-ungroup"
                    onClick={ungroupBubble}
                    title="T: Tách rời tất cả các cửa sổ khỏi bong bóng"
                  >
                    T
                  </button>
                </div>
              </div>
            </div>
          )}

          {windows.map((win, winIdx) => {
            // [P0-05] Kiểm tra cửa sổ DOM nằm trên (như Lịch kinh tế hoặc MusicPlayer) có che cửa sổ native này không
            const occludedByHigherDom =
              win.url !== 'app://forex-calendar' &&
              ((isMusicWindowOpen &&
                musicZIndex > win.zIndex &&
                rectsOverlap(win, { x: musicPos.x, y: musicPos.y, width: musicSize.width, height: musicSize.height })) ||
                windows.some(
                  (other) =>
                    other.id !== win.id &&
                    other.url === 'app://forex-calendar' &&
                    other.zIndex > win.zIndex &&
                    rectsOverlap(win, other)
                ));

            const isHoldOrDragHidden =
              holdingWinId === win.id ||
              draggingWinId === win.id ||
              ejectReadyWinId === win.id ||
              injectReadyWinId === win.id ||
              swapTargetId === win.id ||
              (injectReadyWinId !== null &&
                bubbleGroup.isActive &&
                bubbleGroup.windowIds.includes(win.id));

            const isWindowOverlayHidden =
              isSettingsOpen || isWindowManagerOpen || isHoldOrDragHidden || occludedByHigherDom;

            const occlusionReason = isSettingsOpen
              ? 'Đang mở bảng Cài đặt'
              : isWindowManagerOpen
              ? 'Đang mở danh sách quản lý cửa sổ'
              : occludedByHigherDom
              ? 'Đang bị che bởi cửa sổ tiện ích phía trên (bấm để đưa lên)'
              : isHoldOrDragHidden
              ? 'Đang kéo / sắp xếp vị trí cửa sổ'
              : null;

            return (
            <Rnd
              key={`${currentUser}:${win.id}`}
              className={`workspace-window-rnd ${win.id === swapTargetId ? 'window-swap-target' : ''} ${win.id === draggingWinId ? 'window-is-dragging-bubble' : ''} ${win.id === ejectReadyWinId ? 'window-eject-ready' : ''} ${win.id === injectReadyWinId ? 'window-inject-ready' : ''}`}
              default={{
                x: win.x,
                y: win.y,
                width: win.width,
                height: win.height,
              }}
              size={{ width: win.width, height: win.height }}
              position={{ x: win.x, y: win.y }}
              minWidth={win.url === 'app://forex-calendar' ? 700 : 300}
              minHeight={win.url === 'app://forex-calendar' ? 400 : 200}
              dragHandleClassName="window-header"
              scale={zoom}
              style={{ zIndex: win.zIndex }}
              disableDragging={win.isLocked}
              enableResizing={!win.isLocked}
              onDragStart={() => {
                bringToFront(win.id);
                setIsDragging(true);
                setDraggingWinId(win.id);
                setIsWorkspaceFocused(false);
              }}
              onDrag={(e, d) => {
                handleWindowDrag(win.id, d, e);
              }}
              onDragStop={(e, d) => {
                handleWindowDragStop(win.id, d, e);
              }}
              onResizeStop={(_e, _direction, ref, _delta, position) => {
                setWindows((prev) =>
                  prev.map((w) =>
                    w.id === win.id
                      ? {
                          ...w,
                          width: parseInt(ref.style.width, 10),
                          height: parseInt(ref.style.height, 10),
                          ...position,
                        }
                      : w
                  )
                );
              }}
              onMouseDown={() => {
                bringToFront(win.id);
                setIsWorkspaceFocused(false);
              }}
            >
              <WorkspaceWindowView
                win={win}
                isDragging={isDragging || isPanning}
                ecoMode={ecoMode}
                canvasZoom={zoom}
                canvasPan={pan}
                isOverlayHidden={isWindowOverlayHidden}
                occlusionReason={occlusionReason}
                spawnDelayMs={winIdx * 120}
                onHeaderPointerDown={(e) => {
                  if (e.button === 0) {
                    startHoldTimer(win.id, e.clientX, e.clientY);
                  }
                }}
                onStatusChange={(status, errorMsg) => {
                  setWindowStatuses((prev) => {
                    const existing = prev[win.id];
                    if (existing && existing.status === status && existing.error === errorMsg) {
                      return prev;
                    }
                    return { ...prev, [win.id]: { status, error: errorMsg } };
                  });
                }}
                onNativeGenChange={(gen) => {
                  if (gen === null) {
                    delete nativeGensRef.current[win.id];
                  } else {
                    nativeGensRef.current[win.id] = gen;
                  }
                }}
                onNativeCloseError={(gen, errorMsg) => {
                  setCloseTombstones((prev) => {
                    const filtered = prev.filter((t) => !(t.id === win.id && t.generation === gen));
                    return [...filtered, { id: win.id, generation: gen, url: win.url, error: errorMsg }];
                  });
                }}
                onToggleAutoScale={() => toggleAutoScale(win.id)}
                onToggleFreeze={() => toggleFreeze(win.id)}
                onToggleLock={() => toggleLock(win.id)}
                onClose={() => closeWindow(win.id)}
                onUpdateUrl={(newUrl) => updateWindowUrl(win.id, newUrl)}
                onResetWindowSize={() => resetWindowSize(win.id, 880, 620)}
              />

              {/* Vòng tròn đếm ngược giữ 5s */}
              {holdingWinId === win.id && (
                <div className="window-hold-countdown-overlay" onMouseDown={(e) => e.stopPropagation()}>
                  <svg className="hold-ring-svg" viewBox="0 0 60 60">
                    <circle className="hold-ring-bg" cx="30" cy="30" r="24" />
                    <circle
                      className="hold-ring-circle"
                      cx="30"
                      cy="30"
                      r="24"
                      style={{
                        strokeDasharray: 151,
                        strokeDashoffset: 151 * (holdRemainingSeconds / 2.0),
                        stroke: bubbleGroup.windowIds.includes(win.id) ? '#f59e0b' : '#a855f7',
                      }}
                    />
                  </svg>
                  <div className="hold-ring-center-content">
                    <span className="hold-time-num">{holdRemainingSeconds.toFixed(1)}s</span>
                    <span className="hold-time-desc">
                      {bubbleGroup.windowIds.includes(win.id) ? 'Giữ để vứt ra' : 'Giữ để quăng vào'}
                    </span>
                  </div>
                </div>
              )}

              {/* Badge thông báo trạng thái sẵn sàng Vứt / Quăng */}
              {win.id === ejectReadyWinId && (
                <div className="window-ready-badge eject" onMouseDown={(e) => e.stopPropagation()}>
                  ⚡ CẦM VỨT RA NGOÀI BONG BÓNG
                </div>
              )}
              {win.id === injectReadyWinId && (
                <div className="window-ready-badge inject" onMouseDown={(e) => e.stopPropagation()}>
                  🚀 CẦM QUĂNG VÀO BONG BÓNG
                </div>
              )}
            </Rnd>
            );
          })}

          {/* CỬA SỔ TRÌNH PHÁT NHẠC */}
          <Rnd
            bounds="parent"
            dragHandleClassName="music-card-header"
            scale={zoom}
            position={{ x: musicPos.x, y: musicPos.y }}
            size={{ width: musicSize.width, height: musicSize.height }}
            minWidth={260}
            minHeight={240}
            onDragStop={(_e, d) => {
              setMusicPos({ x: d.x, y: d.y });
              setIsDragging(false);
            }}
            onDragStart={() => {
              setIsDragging(true);
              setIsWorkspaceFocused(false);
              const maxZ = Math.max(...windows.map((w) => w.zIndex), musicZIndex, 0);
              setMusicZIndex(maxZ + 1);
            }}
            onResizeStart={() => {
              setIsDragging(true);
              setIsWorkspaceFocused(false);
              const maxZ = Math.max(...windows.map((w) => w.zIndex), musicZIndex, 0);
              setMusicZIndex(maxZ + 1);
            }}
            onResizeStop={(_e, _direction, ref, _delta, position) => {
              setIsDragging(false);
              setMusicSize({
                width: parseInt(ref.style.width, 10),
                height: parseInt(ref.style.height, 10),
              });
              setMusicPos(position);
            }}
            enableResizing={true}
            style={{
              zIndex: musicZIndex,
              display: isMusicWindowOpen ? 'block' : 'none',
            }}
            onMouseDown={() => {
              const maxZ = Math.max(...windows.map((w) => w.zIndex), musicZIndex, 0);
              setMusicZIndex(maxZ + 1);
              setIsWorkspaceFocused(false);
            }}
          >
            <MusicPlayer
              currentTrack={currentTrackIndex >= 0 ? playlist[currentTrackIndex] : null}
              isPlaying={isMusicPlaying}
              setIsPlaying={setIsMusicPlaying}
              onNext={() => {
                if (playlist.length > 0) {
                  setCurrentTrackIndex((prev) => (prev + 1) % playlist.length);
                }
              }}
              onOpenSettings={() => {
                setActiveTab('music');
                setIsSettingsOpen(true);
              }}
              onClose={() => setIsMusicWindowOpen(false)}
            />
          </Rnd>
        </div>
      </div>

      {/* BẢNG CÀI ĐẶT MODAL 2.0 */}
      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        currentUser={currentUser}
        onLogin={handleLogin}
        saveStatus={saveStatus}
        saveError={saveError}
        bgUrl={bgUrl}
        setBgUrl={setBgUrl}
        bgDim={bgDim}
        setBgDim={setBgDim}
        bgSize={bgSize}
        setBgSize={setBgSize}
        toolbarColor={toolbarColor}
        setToolbarColor={setToolbarColor}
        ecoMode={ecoMode}
        setEcoMode={setEcoMode}
        zoomInKey={zoomInKey}
        setZoomInKey={setZoomInKey}
        zoomOutKey={zoomOutKey}
        setZoomOutKey={setZoomOutKey}
        panUpKey={panUpKey}
        setPanUpKey={setPanUpKey}
        panDownKey={panDownKey}
        setPanDownKey={setPanDownKey}
        panLeftKey={panLeftKey}
        setPanLeftKey={setPanLeftKey}
        panRightKey={panRightKey}
        setPanRightKey={setPanRightKey}
        playlist={playlist}
        setPlaylist={setPlaylist}
        currentTrackIndex={currentTrackIndex}
        setCurrentTrackIndex={setCurrentTrackIndex}
        setIsMusicPlaying={setIsMusicPlaying}
      />

      {/* THANH CÔNG CỤ DỌC BÊN TRÁI (LEFT SIDEBAR DOCK - MONOCHROMATIC BO GÓC NHẸ) */}
      <div
        className="left-sidebar-dock"
        onMouseDown={(e) => e.stopPropagation()}
        onWheel={(e) => e.stopPropagation()}
      >
        <button 
          type="button"
          className={`sidebar-btn ${selectedTool === 'select' ? 'active' : ''}`} 
          onClick={() => {
            setSelectedTool('select');
            setIsPanning(false);
          }} 
          aria-label="Con trỏ chọn"
          aria-pressed={selectedTool === 'select'}
          title="Con trỏ chọn (Select)"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M3 3l7 18 3-7 7-3L3 3z"/></svg>
        </button>
        <button 
          type="button"
          className={`sidebar-btn ${selectedTool === 'pan' ? 'active' : ''}`} 
          onClick={() => setSelectedTool('pan')} 
          aria-label="Bàn tay kéo không gian"
          aria-pressed={selectedTool === 'pan'}
          title="Bàn tay kéo không gian (Giữ chuột trái để kéo Canvas)"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M18 11V6a2 2 0 0 0-4 0v5M14 10V4a2 2 0 0 0-4 0v7M10 10.5V6a2 2 0 0 0-4 0v8M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-16 0"/></svg>
        </button>
        
        <div className="sidebar-divider" />
        
        <button 
          className={`sidebar-btn ${isMusicWindowOpen ? 'active' : ''}`} 
          onClick={toggleMusicWindow} 
          title="Bật/Tắt Trình phát nhạc"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon>
            <path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path>
            <path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path>
          </svg>
        </button>
        
        {/* LỊCH KINH TẾ FOREX FACTORY - VECTOR MONOCHROME */}
        <button className="sidebar-btn" onClick={() => addWindow('app://forex-calendar')} title="Lịch Kinh Tế Forex Factory">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="4" width="18" height="18" rx="1" ry="1"></rect>
            <line x1="16" y1="2" x2="16" y2="6"></line>
            <line x1="8" y1="2" x2="8" y2="6"></line>
            <line x1="3" y1="10" x2="21" y2="10"></line>
            <circle cx="8" cy="15" r="1" fill="currentColor"></circle>
            <circle cx="12" cy="15" r="1" fill="currentColor"></circle>
            <circle cx="16" cy="15" r="1" fill="currentColor"></circle>
          </svg>
        </button>

        {/* BONG BÓNG NỔI (WINDOW BUBBLE CONTAINER - OPTION A) */}
        <button
          className={`sidebar-btn ${bubbleGroup.isActive ? 'bubble-active' : ''}`}
          onClick={() => {
            if (bubbleGroup.isActive) {
              ungroupBubble();
            } else {
              groupIntoBubble('square');
            }
          }}
          title={bubbleGroup.isActive ? 'Tách rời các cửa sổ khỏi Bong bóng' : 'Gộp các cửa sổ vào Bong bóng Vuông (2 Lớn + 4 Nhỏ)'}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="9"></circle>
            <circle cx="9" cy="9" r="2.5" fill="currentColor" fillOpacity="0.25"></circle>
            <path d="M15 15a3 3 0 0 0 2-2"></path>
          </svg>
        </button>
        
        <div className="sidebar-divider" />

        {/* TRÌNH DUYỆT WEB - VECTOR MONOCHROME */}
        <button 
          className="sidebar-btn" 
          onClick={() => addWindow('https://www.google.com')} 
          title="Mở Trình duyệt Web (Google Chrome)"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="10"></circle>
            <circle cx="12" cy="12" r="4"></circle>
            <line x1="21.17" y1="8" x2="12" y2="8"></line>
            <line x1="3.95" y1="6.06" x2="8.54" y2="14"></line>
            <line x1="10.88" y1="21.94" x2="15.46" y2="14"></line>
          </svg>
        </button>

        {/* MỞ THANH NHẬP URL - VECTOR MONOCHROME */}
        <button className="sidebar-btn" onClick={() => {
          const input = document.getElementById('dock-input-field') as HTMLInputElement;
          if (input) {
            input.focus();
            input.select();
          }
        }} title="Mở thanh nhập địa chỉ web">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="10"></circle>
            <line x1="2" y1="12" x2="22" y2="12"></line>
            <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"></path>
          </svg>
        </button>
      </div>

      {/* THANH DOCK NẰM TRÊN CÙNG */}
      <div
        className="dock-wrapper"
        onMouseDown={(e) => e.stopPropagation()}
        onWheel={(e) => e.stopPropagation()}
      >
        <div className="dock-bar">
        
        {/* Workspace Canvas Tag - Bare typography without frame */}
        <div className="dock-canvas-tag" title="Không gian làm việc HTUNG">
          <span className="canvas-title">HTUNG</span>
        </div>

        <div className="dock-divider" />

        {/* Cụm nút điều khiển Không Gian (Zoom & Pan) */}
        <div className="dock-controls">
          <button type="button" className="control-btn" onClick={zoomOut} aria-label="Thu nhỏ" title="Thu nhỏ">-</button>
          <span className="zoom-text font-mono">{Math.round(zoom * 100)}%</span>
          <button type="button" className="control-btn" onClick={zoomIn} aria-label="Phóng to" title="Phóng to">+</button>
          <button type="button" className="control-btn" onClick={handleHomeFit} aria-label="Căn vừa màn hình" title="Home — Căn vừa tất cả cửa sổ vào màn hình">⌂</button>
        </div>

        <div className="dock-divider" />

        {/* [P0-01] DANH SÁCH QUẢN LÝ CỬA SỔ CỐ ĐỊNH — LUÔN FOCUS & ĐÓNG ĐƯỢC MỌI CỬA SỔ */}
        <div className="dock-win-mgr-anchor">
          <button
            type="button"
            className={`dock-win-mgr-btn ${isWindowManagerOpen ? 'active' : ''}`}
            onClick={() => setIsWindowManagerOpen((v) => !v)}
            aria-expanded={isWindowManagerOpen}
            aria-label={`Quản lý ${windows.length} cửa sổ`}
            title="Danh sách tất cả cửa sổ đang mở (Focus / Đóng nhanh)"
          >
            <span>Cửa sổ ({windows.length})</span>
          </button>

          {isWindowManagerOpen && (
            <div
              className="window-manager-popover"
              role="dialog"
              aria-label="Danh sách cửa sổ"
              onWheel={(e) => e.stopPropagation()}
            >
              <div className="wm-header">
                <span>QUẢN LÝ CỬA SỔ ({windows.length})</span>
                <div className="wm-header-actions">
                  <button
                    type="button"
                    className="wm-mini-btn"
                    title="Chỉ tách nhẹ các cửa sổ có tọa độ chồng khít nhau (không thay đổi cửa sổ khác)"
                    onClick={() => {
                      const res = separateExactOverlappingWindows(windows);
                      if (res.movedCount > 0) {
                        setWindows(res.windows);
                        showToast(`Đã tách nhẹ ${res.movedCount} cửa sổ bị chồng khít nhau.`, 'info');
                      } else {
                        showToast('Không có cửa sổ nào bị chồng khít tọa độ.', 'info');
                      }
                    }}
                  >
                    Tách ô chồng
                  </button>
                  {bubbleGroup.isActive && memberWindows.length > 0 && (
                    <button
                      type="button"
                      className="wm-mini-btn"
                      onClick={() => {
                        fitViewportToWindows(memberWindows, true);
                        setIsWindowManagerOpen(false);
                      }}
                    >
                      Fit nhóm
                    </button>
                  )}
                  <button
                    type="button"
                    className="wm-mini-btn"
                    onClick={() => {
                      fitViewportToWindows(windows, bubbleGroup.isActive && memberWindows.length > 0);
                      setIsWindowManagerOpen(false);
                    }}
                  >
                    Fit tất cả
                  </button>
                </div>
              </div>
              <div className="wm-list">
                {closeTombstones.length > 0 && (
                  <div style={{ padding: '6px 8px', borderBottom: '1px solid rgba(239,68,68,0.35)', background: 'rgba(239,68,68,0.12)' }}>
                    <div style={{ fontSize: 10.5, fontWeight: 700, color: '#fca5a5', marginBottom: 4 }}>
                      ⚠️ WebView chưa đóng hẳn ({closeTombstones.length})
                    </div>
                    {closeTombstones.map((tomb) => (
                      <div key={`${tomb.id}-${tomb.generation ?? 'na'}`} className="wm-item">
                        <div className="wm-item-info">
                          <span className="wm-item-domain" title={tomb.error}>
                            {tomb.url}
                          </span>
                          <div className="wm-item-meta">
                            <span className="wm-pill error">{tomb.error}</span>
                          </div>
                        </div>
                        <div className="wm-item-actions">
                          <button
                            type="button"
                            className="wm-act-btn danger"
                            onClick={() => retryCloseTombstone(tomb)}
                          >
                            Thử đóng lại
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                {windows.length === 0 ? (
                  <div className="wm-empty">Không có cửa sổ nào đang mở.</div>
                ) : (
                  windows.map((w) => {
                    const offscreen = isWindowOffscreen(
                      w,
                      { pan, zoom },
                      { width: window.innerWidth, height: window.innerHeight },
                      DEFAULT_SAFE_INSETS
                    );
                    const st = windowStatuses[w.id]?.status;
                    const pillClass = w.isFrozen
                      ? 'frozen'
                      : st === 'error'
                      ? 'error'
                      : offscreen
                      ? 'offscreen'
                      : 'active';
                    const pillLabel = w.isFrozen
                      ? 'Đóng băng'
                      : st === 'error'
                      ? 'Lỗi'
                      : offscreen
                      ? 'Ngoài khung'
                      : 'Hiển thị';
                    const inBubble = bubbleGroup.isActive && bubbleGroup.windowIds.includes(w.id);
                    let domainLabel = w.url;
                    if (w.url === 'app://forex-calendar') {
                      domainLabel = 'Lịch Kinh Tế Forex Factory';
                    } else {
                      try {
                        domainLabel = new URL(w.url).host;
                      } catch {
                        domainLabel = w.url;
                      }
                    }
                    return (
                      <div key={w.id} className="wm-item">
                        <div className="wm-item-info">
                          <span className="wm-item-domain" title={w.url}>
                            {domainLabel}
                          </span>
                          <div className="wm-item-meta">
                            <span className={`wm-pill ${pillClass}`}>{pillLabel}</span>
                            {inBubble && <span className="wm-pill grouped">Bong bóng</span>}
                            {w.isLocked && <span className="wm-pill grouped">🔒</span>}
                          </div>
                        </div>
                        <div className="wm-item-actions">
                          <button
                            type="button"
                            className="wm-act-btn"
                            onClick={() => focusWindowInView(w.id)}
                            title="Đưa cửa sổ vào giữa màn hình"
                          >
                            Focus
                          </button>
                          <button
                            type="button"
                            className="wm-act-btn danger"
                            onClick={() => closeWindow(w.id)}
                            aria-label={`Đóng ${domainLabel}`}
                            title="Đóng cửa sổ này"
                          >
                            Đóng
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>

        <div className="dock-divider" />
        
        {/* KHO ỨNG DỤNG (APP STORE) - VECTOR MONOCHROME SVG */}
        <div className="dock-apps">
          <button 
            className="app-icon-btn" 
            title="Lịch Kinh Tế Forex Factory"
            onClick={() => addWindow('app://forex-calendar')}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect>
              <line x1="16" y1="2" x2="16" y2="6"></line>
              <line x1="8" y1="2" x2="8" y2="6"></line>
              <line x1="3" y1="10" x2="21" y2="10"></line>
              <circle cx="8" cy="15" r="1" fill="currentColor"></circle>
              <circle cx="12" cy="15" r="1" fill="currentColor"></circle>
              <circle cx="16" cy="15" r="1" fill="currentColor"></circle>
            </svg>
          </button>
          <button 
            className={`app-icon-btn ${bubbleGroup.isActive ? 'bubble-active' : ''}`}
            title={bubbleGroup.isActive ? 'Tách rời Bong bóng nổi' : 'Gộp các cửa sổ vào Bong bóng Vuông (2 Lớn + 4 Nhỏ)'}
            onClick={() => {
              if (bubbleGroup.isActive) {
                ungroupBubble();
              } else {
                groupIntoBubble('square');
              }
            }}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="9"></circle>
              <circle cx="9" cy="9" r="2.5" fill="currentColor" fillOpacity="0.3"></circle>
            </svg>
          </button>
        </div>

        <div className="dock-divider" />

        <input 
          id="dock-input-field"
          type="text" 
          className="dock-input" 
          placeholder="Nhập địa chỉ (VD: dexscreen.com)..."
          onKeyDown={(e) => {
            if (e.key === 'Enter' && e.currentTarget.value.trim() !== '') {
              addWindow(e.currentTarget.value.trim());
              e.currentTarget.value = '';
            }
          }}
        />
        <button 
          type="button"
          className="paste-btn"
          onClick={async () => {
            try {
              const text = await navigator.clipboard.readText();
              if (text.trim() !== '') {
                addWindow(text.trim());
                const input = document.getElementById('dock-input-field') as HTMLInputElement;
                if (input) input.value = '';
              } else {
                showToast('Clipboard đang trống — hãy sao chép một đường dẫn web trước.', 'info');
              }
            } catch (err) {
              console.error('Không thể đọc Clipboard', err);
              showToast('Không thể đọc Clipboard — hãy dán trực tiếp vào ô địa chỉ (Ctrl+K).', 'error');
            }
          }}
        >
          Dán & Mở
        </button>

        <div className="dock-divider" />

        {/* CỤM NÚT TIỆN ÍCH TIA SÉT & CÀI ĐẶT CĂN CHỈNH KHOẢNG CÁCH - VECTOR MONOCHROME SVGS */}
        <div className="dock-actions-group">
          <button 
            type="button"
            className="dock-action-btn purge-btn" 
            onClick={handleTurboPurgeRAM} 
            aria-label="Thu hồi WebView đóng băng"
            title="Thu hồi các cửa sổ WebView đang đóng băng (không xóa cookie đăng nhập)"
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
              <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
            </svg>
          </button>
          <button 
            className="dock-action-btn settings-btn-top" 
            onClick={() => setIsSettingsOpen(true)} 
            title="Cài đặt không gian"
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="3"></circle>
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"></path>
            </svg>
          </button>
        </div>
        </div>
      </div>
    </div>
  );
}

export default App;
