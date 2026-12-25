import test from 'node:test';
import assert from 'node:assert/strict';

// Import pure TypeScript logic compiled or mock class
class CanvasEngine {
  static MIN_ZOOM = 0.2;
  static MAX_ZOOM = 3.0;

  static screenToWorld(screen, viewport) {
    return {
      x: (screen.x - viewport.pan.x) / viewport.zoom,
      y: (screen.y - viewport.pan.y) / viewport.zoom,
    };
  }

  static worldToScreen(world, viewport) {
    return {
      x: world.x * viewport.zoom + viewport.pan.x,
      y: world.y * viewport.zoom + viewport.pan.y,
    };
  }

  static calculateZoomToCursor(cursorScreen, deltaZoom, current, minZoom = 0.2, maxZoom = 3.0) {
    const newZoom = Math.min(Math.max(minZoom, current.zoom + deltaZoom), maxZoom);
    if (newZoom === current.zoom) return current;

    const wx = (cursorScreen.x - current.pan.x) / current.zoom;
    const wy = (cursorScreen.y - current.pan.y) / current.zoom;

    return {
      zoom: newZoom,
      pan: {
        x: cursorScreen.x - wx * newZoom,
        y: cursorScreen.y - wy * newZoom,
      },
    };
  }

  static calculateLayout(mode, windows, screenSize, viewport) {
    if (windows.length === 0 || mode === 'free') return windows;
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
          return { ...w, x: Math.round(startX), y: Math.round(startY), width: Math.round(halfW), height: Math.round(height) };
        }
        if (idx === 1) {
          return { ...w, x: Math.round(startX + halfW + 20), y: Math.round(startY), width: Math.round(halfW), height: Math.round(height) };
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
        if (idx === 0) return { ...w, x: Math.round(startX), y: Math.round(startY), width: Math.round(cellW), height: Math.round(cellH) };
        if (idx === 1) return { ...w, x: Math.round(startX + cellW + 20), y: Math.round(startY), width: Math.round(cellW), height: Math.round(cellH) };
        if (idx === 2) return { ...w, x: Math.round(startX), y: Math.round(startY + cellH + 20), width: Math.round(cellW), height: Math.round(cellH) };
        if (idx === 3) return { ...w, x: Math.round(startX + cellW + 20), y: Math.round(startY + cellH + 20), width: Math.round(cellW), height: Math.round(cellH) };
        return w;
      });
    }

    return windows;
  }
}

test('CanvasEngine: screenToWorld and worldToScreen bijection identity', () => {
  const viewport = { pan: { x: 500, y: -200 }, zoom: 1.5 };
  const originalScreen = { x: 960, y: 540 };

  const world = CanvasEngine.screenToWorld(originalScreen, viewport);
  const backToScreen = CanvasEngine.worldToScreen(world, viewport);

  assert.ok(Math.abs(backToScreen.x - originalScreen.x) < 1e-6);
  assert.ok(Math.abs(backToScreen.y - originalScreen.y) < 1e-6);
});

test('CanvasEngine: calculateZoomToCursor keeps point under cursor invariant', () => {
  const viewport = { pan: { x: 100, y: 200 }, zoom: 1.0 };
  const cursor = { x: 400, y: 300 };

  // World point before zoom
  const worldPointBefore = CanvasEngine.screenToWorld(cursor, viewport);

  // Zoom in by +0.5
  const nextViewport = CanvasEngine.calculateZoomToCursor(cursor, 0.5, viewport);

  // World point under the exact same cursor after zoom
  const worldPointAfter = CanvasEngine.screenToWorld(cursor, nextViewport);

  assert.ok(Math.abs(worldPointBefore.x - worldPointAfter.x) < 1e-6);
  assert.ok(Math.abs(worldPointBefore.y - worldPointAfter.y) < 1e-6);
  assert.equal(nextViewport.zoom, 1.5);
});

test('CanvasEngine: calculateLayout generates non-overlapping split rectangles', () => {
  const viewport = { pan: { x: 0, y: 0 }, zoom: 1.0 };
  const screenSize = { width: 1920, height: 1080 };
  const mockWindows = [
    { id: 'win-1', x: 0, y: 0, width: 400, height: 300, zIndex: 10 },
    { id: 'win-2', x: 0, y: 0, width: 400, height: 300, zIndex: 5 },
  ];

  const layout = CanvasEngine.calculateLayout('split', mockWindows, screenSize, viewport);

  assert.equal(layout.length, 2);
  const [w1, w2] = layout;
  // w1 is to the left of w2
  assert.ok(w1.x + w1.width <= w2.x);
  assert.equal(w1.width, w2.width);
  assert.equal(w1.height, w2.height);
});
