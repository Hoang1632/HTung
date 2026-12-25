import { useState, useCallback } from 'react';
import {
  CanvasEngine,
  type Point,
  type ViewportState,
  type LayoutMode,
  type CanvasWindowLayoutItem,
} from './CanvasEngine';

export interface UseCanvasEngineProps {
  initialZoom?: number;
  initialPan?: Point;
}

export function useCanvasEngine({
  initialZoom = 1,
  initialPan = { x: 0, y: 0 },
}: UseCanvasEngineProps = {}) {
  const [zoom, setZoom] = useState<number>(initialZoom);
  const [pan, setPan] = useState<Point>(initialPan);
  const [isPanning, setIsPanning] = useState<boolean>(false);
  const [activeLayout, setActiveLayout] = useState<LayoutMode>('free');

  // Lấy viewport state hiện tại
  const viewport: ViewportState = { pan, zoom };

  /**
   * Thu phóng mượt mà ngay tại vị trí con trỏ chuột (Zoom-to-cursor)
   */
  const handleWheel = useCallback(
    (e: React.WheelEvent) => {
      const cursorScreen: Point = { x: e.clientX, y: e.clientY };
      const deltaZoom = e.deltaY * -0.002;
      const nextViewport = CanvasEngine.calculateZoomToCursor(cursorScreen, deltaZoom, { pan, zoom });

      if (nextViewport.zoom !== zoom || nextViewport.pan.x !== pan.x || nextViewport.pan.y !== pan.y) {
        setZoom(nextViewport.zoom);
        setPan(nextViewport.pan);
      }
    },
    [pan, zoom]
  );

  /**
   * Phóng to vào tâm màn hình
   */
  const zoomIn = useCallback(() => {
    const screenSize = { width: window.innerWidth, height: window.innerHeight };
    const next = CanvasEngine.calculateCenterZoom(zoom + 0.15, screenSize, { pan, zoom });
    setZoom(next.zoom);
    setPan(next.pan);
  }, [pan, zoom]);

  /**
   * Thu nhỏ vào tâm màn hình
   */
  const zoomOut = useCallback(() => {
    const screenSize = { width: window.innerWidth, height: window.innerHeight };
    const next = CanvasEngine.calculateCenterZoom(zoom - 0.15, screenSize, { pan, zoom });
    setZoom(next.zoom);
    setPan(next.pan);
  }, [pan, zoom]);

  /**
   * Căn giữa / Fit toàn bộ hoặc cụm cửa sổ vào vùng làm việc khả dụng (không ghi đè tọa độ world)
   */
  const resetView = useCallback(
    (fitViewport?: ViewportState) => {
      if (fitViewport) {
        setZoom(fitViewport.zoom);
        setPan(fitViewport.pan);
      } else {
        setZoom(1);
        setPan({
          x: Math.round(window.innerWidth / 2 - 10400),
          y: Math.round(window.innerHeight / 2 - 10200),
        });
      }
      setActiveLayout('free');
    },
    []
  );

  /**
   * Dịch chuyển viewport theo bước di chuyển
   */
  const panBy = useCallback((dx: number, dy: number) => {
    setPan((prev) => ({ x: prev.x + dx, y: prev.y + dy }));
  }, []);

  /**
   * Áp dụng bố cục dàn trang tự động (Split, Grid, Focus, Free)
   */
  const applyLayout = useCallback(
    <T extends CanvasWindowLayoutItem>(
      mode: LayoutMode,
      windows: T[],
      setWindows: React.Dispatch<React.SetStateAction<T[]>>
    ) => {
      setActiveLayout(mode);
      if (windows.length === 0 || mode === 'free') return;

      const screenSize = { width: window.innerWidth, height: window.innerHeight };
      const updated = CanvasEngine.calculateLayout(mode, windows, screenSize, { pan, zoom });
      setWindows(updated);
    },
    [pan, zoom]
  );

  /**
   * Đổi toạ độ màn hình sang toạ độ không gian ảo
   */
  const screenToWorld = useCallback(
    (screen: Point) => {
      return CanvasEngine.screenToWorld(screen, { pan, zoom });
    },
    [pan, zoom]
  );

  return {
    zoom,
    setZoom,
    pan,
    setPan,
    isPanning,
    setIsPanning,
    activeLayout,
    setActiveLayout,
    viewport,
    handleWheel,
    zoomIn,
    zoomOut,
    resetView,
    panBy,
    applyLayout,
    screenToWorld,
  };
}
