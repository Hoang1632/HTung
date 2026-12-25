# HTUNG Rust Rewrite (Phương án B) — API & Architecture Contract

> **Single Source of Truth** cho `@backend`, `@frontend`, `@qa`.
> Mọi thay đổi tên command, tham số hoặc kiểu dữ liệu PHẢI cập nhật vào file này trước khi báo đồng đội.

---

## 1. Mục tiêu kiến trúc (Phương án B: Tauri v2 + Rust Core + Smart WebView2 Hibernation)
- **Thư mục dự án mới:** `htung-rust/` *(giữ nguyên `crypto-workspace/` làm bản Electron cũ để đối chiếu)*.
- **Mục tiêu:** Giảm dung lượng `.exe` từ **113 MB → ~8–12 MB** và giảm **55–70% RAM** bằng cách thay Electron bằng Tauri v2 (WebView2) + hủy hẳn child WebView2 khi cửa sổ bị Freeze/Eco-Mode.

---

## 2. Phân quyền thư mục (Zero-Conflict Ownership)

| Agent | Thư mục / File sở hữu | Cấm sửa (chỉ đọc CONTRACT.md) |
| :--- | :--- | :--- |
| **`@backend`** *(LEAD)* | `htung-rust/src-tauri/**`, `.crewcode/collab/CONTRACT.md`, `.crewcode/collab/BOARD.md` | `htung-rust/src/**` *(trừ lúc copy khung Phase 0)* |
| **`@frontend`** | `htung-rust/src/**`, `htung-rust/index.html`, `htung-rust/package.json`, `htung-rust/vite.config.ts` | `htung-rust/src-tauri/**` |
| **`@qa`** | `htung-rust/tests/**`, `.crewcode/collab/QA_REPORT.md` | Không sửa code production trực tiếp; ghi bug về `@backend` / `@frontend` |

---

## 3. Tauri IPC Commands Contract (`@tauri-apps/api/core` → `invoke`)

### 3.1. Storage & Persistence (`src-tauri/src/storage.rs`)
Thay thế `load-workspace` và `save-workspace` của Electron:

1. **`load_workspace`**
   - **Args:** `{ accountId: string }`
   - **Returns:** `WorkspaceData | null` (JSON object đã lưu, tự khôi phục từ `.bak` nếu file chính hỏng).
   - **Security:** `accountId` được sanitize `[^a-zA-Z0-9_-]` → `_`, giới hạn 64 ký tự, chống Directory Traversal.

2. **`save_workspace`**
   - **Args:** `{ accountId: string, data: WorkspaceData }`
   - **Returns:** `{ ok: boolean }`
   - **Behavior:** Atomic write (`.tmp` → backup `.bak` → rename sang `workspace-database-{id}.json`).

### 3.2. Forex Calendar (`src-tauri/src/forex.rs`)
Thay thế `fetch-forex-calendar`:

3. **`fetch_forex_calendar`**
   - **Args:** none
   - **Returns:** `CalendarEvent[]` (hoặc `{ error: string }` nếu lỗi và không có cache).
   - **Behavior:** Fetch `https://nfs.faireconomy.media/ff_calendar_thisweek.json`, timeout 10s, In-Memory Cache TTL **60 giây**.

### 3.3. System & Memory (`src-tauri/src/memory.rs`, `commands.rs`)
Thay thế `clean-memory` và `open-external`:

4. **`clean_memory`**
   - **Args:** none
   - **Returns:** `{ success: boolean, freedWebviews: number, error?: string }`
   - **Behavior:** Dọn cache WebView2 + giải phóng bộ nhớ WebView đang bị freeze. (Backend đồng thời có background task dọn định kỳ mỗi 5 phút).

5. **`open_external`**
   - **Args:** `{ targetUrl: string }`
   - **Returns:** `{ ok: boolean }`
   - **Security:** Chỉ cho phép protocol `http://` hoặc `https://`.

### 3.4. Multi-WebView2 & Smart Hibernation (`src-tauri/src/webview_mgr.rs`)
Thay thế thẻ `<webview>` của Electron bằng Native Child WebView2 (Tauri v2):

6. **`webview_spawn`**
   - **Args:** `{ id: string, url: string, x: number, y: number, width: number, height: number, zoomFactor?: number }`
   - **Returns:** `{ ok: boolean, id: string }`
   - **Behavior:** Tạo hoặc tái sử dụng child WebView2 với persistent data dir (`persist_workspace`), áp dụng bộ lọc chặn URL rác (`auth.privy.io/.../embedded-wallets`, `contacts.google.com/widget`, `accounts.google.com/.../signin/rejected`) và User-Agent phù hợp cho Google OAuth.

7. **`webview_set_bounds`**
   - **Args:** `{ id: string, x: number, y: number, width: number, height: number, visible: boolean, zoomFactor?: number }`
   - **Returns:** `{ ok: boolean }`
   - **Behavior:** Đồng bộ vị trí/kích thước theo màn hình (`DOMRect` từ `WorkspaceWindowView`) khi Pan/Zoom/Drag/Resize.

8. **`webview_navigate`**
   - **Args:** `{ id: string, url: string }`
   - **Returns:** `{ ok: boolean }`

9. **`webview_action`**
   - **Args:** `{ id: string, action: "back" | "forward" | "reload" | "stop" }`
   - **Returns:** `{ ok: boolean }`

10. **`webview_freeze`** *(Smart RAM Hibernation)*
    - **Args:** `{ id: string }`
    - **Returns:** `{ ok: boolean, lastUrl?: string }`
    - **Behavior:** Lưu lại `lastUrl`, **hủy hẳn child WebView2 process** để giải phóng RAM thật sự trên Windows.

11. **`webview_unfreeze`**
    - **Args:** `{ id: string, x: number, y: number, width: number, height: number, zoomFactor?: number, fallbackUrl?: string }`
    - **Returns:** `{ ok: boolean, url?: string }` (`ok: false` nếu chưa có entry trong phiên hiện tại và không truyền `fallbackUrl` — dùng cho cold-start cửa sổ đang `isFrozen: true`).
    - **Behavior:** Tạo lại child WebView2 từ `lastUrl` đã lưu (hoặc `fallbackUrl` nếu cold-start) và hiện đúng vị trí.

12. **`webview_close`**
    - **Args:** `{ id: string }`
    - **Returns:** `{ ok: boolean }`

---

## 4. Tauri Events (Backend → Frontend)
- **`webview:navigated`**: `{ id: string, url: string, canGoBack?: boolean, canGoForward?: boolean }`
- **`webview:loading`**: `{ id: string, isLoading: boolean }`

---

## 5. Shared TypeScript Schema (`WorkspaceData`)
```ts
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
```
