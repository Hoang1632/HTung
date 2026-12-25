/**
 * CanvasEngine — Core Mathematical Viewport & Layout Engine
 * 
 * Owns all coordinate projections (world <-> screen), zoom-to-cursor invariant math,
 * and automated layout window geometry (Free, Split, Grid, Focus).
 * Completely headless and testable without browser DOM dependencies.
 */

export type Point = {
  x: number;
  y: number;
};

export type Rect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type ViewportState = {
  pan: Point;
  zoom: number;
};

export type LayoutMode = 'free' | 'split' | 'grid' | 'focus';

export interface CanvasWindowLayoutItem {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  zIndex: number;
  [key: string]: any;
}

export class CanvasEngine {
  public static readonly MIN_ZOOM = 0.2;
  public static readonly MAX_ZOOM = 3.0;
  public static readonly DEFAULT_PAN_STEP = 50;

  /**
   * Chuyển đổi toạ độ từ màn hình thực tế (Screen Pixel) sang toạ độ không gian ảo (World Canvas)
   */
  public static screenToWorld(screen: Point, viewport: ViewportState): Point {
    return {
      x: (screen.x - viewport.pan.x) / viewport.zoom,
      y: (screen.y - viewport.pan.y) / viewport.zoom,
    };
  }

  /**
   * Chuyển đổi toạ độ từ không gian ảo (World Canvas) sang toạ độ màn hình thực tế (Screen Pixel)
   */
  public static worldToScreen(world: Point, viewport: ViewportState): Point {
    return {
      x: world.x * viewport.zoom + viewport.pan.x,
      y: world.y * viewport.zoom + viewport.pan.y,
    };
  }

  /**
   * Tính toán Pan & Zoom mới khi lăn chuột để điểm dưới con trỏ không bị lệch vị trí (Zoom-to-cursor Invariance)
   */
  public static calculateZoomToCursor(
    cursorScreen: Point,
    deltaZoom: number,
    current: ViewportState,
    minZoom = CanvasEngine.MIN_ZOOM,
    maxZoom = CanvasEngine.MAX_ZOOM
  ): ViewportState {
    const newZoom = Math.min(Math.max(minZoom, current.zoom + deltaZoom), maxZoom);
    if (newZoom === current.zoom) {
      return current;
    }

    // 1. Toạ độ ảo dưới trỏ chuột trước khi zoom
    const wx = (cursorScreen.x - current.pan.x) / current.zoom;
    const wy = (cursorScreen.y - current.pan.y) / current.zoom;

    // 2. Tính lại Pan sao cho điểm ảo đó vẫn nằm ngay dưới con trỏ chuột ở mức zoom mới
    return {
      zoom: newZoom,
      pan: {
        x: cursorScreen.x - wx * newZoom,
        y: cursorScreen.y - wy * newZoom,
      },
    };
  }

  /**
   * Tính toán Pan & Zoom mới khi phóng to/thu nhỏ vào chính giữa màn hình (Center Zoom)
   */
  public static calculateCenterZoom(
    newZoom: number,
    screenSize: { width: number; height: number },
    current: ViewportState,
    minZoom = CanvasEngine.MIN_ZOOM,
    maxZoom = CanvasEngine.MAX_ZOOM
  ): ViewportState {
    const clampedZoom = Math.min(Math.max(minZoom, newZoom), maxZoom);
    const centerScreen: Point = {
      x: screenSize.width / 2,
      y: screenSize.height / 2,
    };
    const wx = (centerScreen.x - current.pan.x) / current.zoom;
    const wy = (centerScreen.y - current.pan.y) / current.zoom;

    return {
      zoom: clampedZoom,
      pan: {
        x: centerScreen.x - wx * clampedZoom,
        y: centerScreen.y - wy * clampedZoom,
      },
    };
  }

  /**
   * Tính toán toạ độ và kích thước cửa sổ tự động cho các bố cục thông minh (Split, Grid, Focus)
   */
  public static calculateLayout<T extends CanvasWindowLayoutItem>(
    mode: LayoutMode,
    windows: T[],
    screenSize: { width: number; height: number },
    viewport: ViewportState
  ): T[] {
    if (windows.length === 0 || mode === 'free') {
      return windows;
    }

    // Sắp xếp theo zIndex giảm dần (cửa sổ thao tác gần nhất lên đầu)
    const sorted = [...windows].sort((a, b) => b.zIndex - a.zIndex);
    const centerWorld = CanvasEngine.screenToWorld(
      { x: screenSize.width / 2, y: screenSize.height / 2 },
      viewport
    );

    if (mode === 'split') {
      const totalW = Math.min(screenSize.width / viewport.zoom - 80, 1600);
      const height = Math.min(screenSize.height / viewport.zoom - 140, 900);
      const halfW = (totalW - 20) / 2;
      const startX = centerWorld.x - totalW / 2;
      const startY = centerWorld.y - height / 2 + 25;

      return windows.map((w) => {
        const idx = sorted.findIndex((sw) => sw.id === w.id);
        if (idx === 0) {
          return {
            ...w,
            x: Math.round(startX),
            y: Math.round(startY),
            width: Math.round(halfW),
            height: Math.round(height),
          };
        }
        if (idx === 1) {
          return {
            ...w,
            x: Math.round(startX + halfW + 20),
            y: Math.round(startY),
            width: Math.round(halfW),
            height: Math.round(height),
          };
        }
        return w;
      });
    }

    if (mode === 'grid') {
      const totalW = Math.min(screenSize.width / viewport.zoom - 80, 1600);
      const totalH = Math.min(screenSize.height / viewport.zoom - 140, 900);
      const cellW = (totalW - 20) / 2;
      const cellH = (totalH - 20) / 2;
      const startX = centerWorld.x - totalW / 2;
      const startY = centerWorld.y - totalH / 2 + 25;

      return windows.map((w) => {
        const idx = sorted.findIndex((sw) => sw.id === w.id);
        if (idx === 0) {
          return {
            ...w,
            x: Math.round(startX),
            y: Math.round(startY),
            width: Math.round(cellW),
            height: Math.round(cellH),
          };
        }
        if (idx === 1) {
          return {
            ...w,
            x: Math.round(startX + cellW + 20),
            y: Math.round(startY),
            width: Math.round(cellW),
            height: Math.round(cellH),
          };
        }
        if (idx === 2) {
          return {
            ...w,
            x: Math.round(startX),
            y: Math.round(startY + cellH + 20),
            width: Math.round(cellW),
            height: Math.round(cellH),
          };
        }
        if (idx === 3) {
          return {
            ...w,
            x: Math.round(startX + cellW + 20),
            y: Math.round(startY + cellH + 20),
            width: Math.round(cellW),
            height: Math.round(cellH),
          };
        }
        return w;
      });
    }

    if (mode === 'focus') {
      const totalW = Math.min(screenSize.width / viewport.zoom - 80, 1400);
      const totalH = Math.min(screenSize.height / viewport.zoom - 140, 850);
      const startX = centerWorld.x - totalW / 2;
      const startY = centerWorld.y - totalH / 2 + 25;

      return windows.map((w) => {
        const idx = sorted.findIndex((sw) => sw.id === w.id);
        if (idx === 0) {
          return {
            ...w,
            x: Math.round(startX),
            y: Math.round(startY),
            width: Math.round(totalW),
            height: Math.round(totalH),
          };
        }
        return w;
      });
    }

    return windows;
  }
}
