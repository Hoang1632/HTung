# QA Verification Report — HTUNG Rust Rewrite (Phase 3 FINAL — PASS 100%)

> **Người rà soát:** `@qa` | **Phạm vi:** Rust Backend (`src-tauri/**`) + React Frontend (`src/**`) đối chiếu `.crewcode/collab/CONTRACT.md`
> **Kết luận tổng quan:** ✅ **PHASE 3 PASS 100% — READY FOR PHASE 4 (.EXE BUILD & TRIAL)**
> - **Backend (Phase 0, 1A, `QA-01..QA-09`):** ✅ **9/9 PASS**
> - **Frontend (Phase 1B, 2, `QA-FE-01..QA-FE-04`):** ✅ **4/4 PASS**
> - **Release Config & Windows Scripts (`Cargo.toml`, `tauri.conf.json`, `.bat`):** ✅ **PASS**

---

## 1. Xác minh 9/9 bản vá Backend (`QA-01` → `QA-09`)

| Mã | Nội dung kiểm tra | File & Dòng đã xác minh | Kết quả |
| :--- | :--- | :--- | :---: |
| `QA-01` | Chặn non-`http`/`https` (`file:`, `javascript:`, `data:`) ở `spawn`, `navigate`, `on_navigation` | `webview_mgr.rs:85-98, 200-202` | ✅ PASS |
| `QA-02` | Nhánh reuse trong `spawn` gọi `existing.navigate(parsed)` khi URL đổi + `on_navigation` đồng bộ `entries[id].last_url` | `webview_mgr.rs:133-139, 159-166, 206-208` | ✅ PASS |
| `QA-03` | `webview_unfreeze` hỗ trợ `fallbackUrl?: string` cho cold-start & trả `{ ok: false }` nếu miss (khớp `CONTRACT.md`) | `commands.rs:158-183`, `webview_mgr.rs:365-399`, `CONTRACT.md:87-89` | ✅ PASS |
| `QA-04` | `is_blocked_url` & `pick_user_agent` so khớp không phân biệt hoa/thường (`to_ascii_lowercase`) + Rust unit tests | `webview_mgr.rs:77-82, 101-112, 435-475` | ✅ PASS |
| `QA-05` | `clean_memory` & periodic 5m dọn `Cache`, `Code Cache`, `GPUCache`, `DawnCache` (không chạm `Cookies`/`Local Storage`) | `memory.rs:23-45, 50, 68` | ✅ PASS |
| `QA-06` | `forex.rs` kiểm tra `data.is_array()` trước khi ghi cache 60s | `forex.rs:56-67` | ✅ PASS |
| `QA-07` | Kiểm tra `is_finite()` cho bounds, clamp `zoom_factor` (`0.2..=5.0`), bỏ qua `set_zoom` khi lệch ≤ `0.005` | `webview_mgr.rs:17-19, 115-130, 279-298` | ✅ PASS |
| `QA-08` | `set_bounds` lưu lại `meta.zoom_factor = z` để `unfreeze` khôi phục đúng zoom | `webview_mgr.rs:281-294` | ✅ PASS |
| `QA-09` | `action()` kiểm tra `match action` trước khi gọi `app.get_webview(&label)` | `webview_mgr.rs:321-335` | ✅ PASS |

---

## 2. Xác minh Frontend Migration & 4/4 bản vá (`QA-FE-01` → `QA-FE-04`)

| Mã | Nội dung kiểm tra | File & Dòng đã xác minh | Kết quả |
| :--- | :--- | :--- | :---: |
| `Phase 1B` | `tauriBridge.ts` bọc đủ 12 IPC commands + 2 events (`webview:navigated`, `webview:loading`), zero `window.ipcRenderer` | `src/core/bridge/tauriBridge.ts`, `src/ForexCalendar.tsx`, `src/components/settings/SettingsModal.tsx` | ✅ PASS |
| `Phase 2` | `WorkspaceWindowView.tsx` thay sạch `<webview>` sang Native WebView2 Host (`DOMRect` + `ResizeObserver` + `rAF` diffing + Smart Hibernation) | `src/components/window/WorkspaceWindowView.tsx` | ✅ PASS |
| `QA-FE-01` | Ẩn Native WebView2 khi kéo cửa sổ đơn (`draggingWinId === win.id`) tránh tách khung/giật HWND | `src/App.tsx:1356-1366` | ✅ PASS |
| `QA-FE-02` | Ẩn Native WebView2 khi hiện badge/overlay `ejectReadyWinId`, `injectReadyWinId`, `swapTargetId` & `bubble-inject-drop-target` | `src/App.tsx:1356-1366` | ✅ PASS |
| `QA-FE-03` | Truyền `fallbackUrl: winUrlRef.current` trong `webviewUnfreeze` + fallback `spawnFallback()` khi `!res.ok` | `src/components/window/WorkspaceWindowView.tsx:291-312` | ✅ PASS |
| `QA-FE-04` | Chuẩn hóa `.toLowerCase()` trong `isBlockedNoiseUrl`, gỡ check thừa `tagName === 'webview'` ở `App.tsx`, đồng bộ `'2x3'` ở `CONTRACT.md` | `WorkspaceWindowView.tsx:38-45`, `App.tsx:976-980`, `CONTRACT.md` | ✅ PASS |

---

## 3. Release Flags, Bảo mật & Script Windows (Phase 4 Ready)

- **`Cargo.toml` `[profile.release]`:** ✅ `opt-level = "z"`, `lto = true`, `codegen-units = 1`, `panic = "abort"`, `strip = true`, `tauri` feature `"unstable"`.
- **`tauri.conf.json`:** ✅ `productName: "HTUNG"`, `identifier: "com.htung.app"`, `frontendDist: "../dist"`, `targets: ["nsis"]`, `installMode: "currentUser"`, icon hợp lệ (`public/icon.png` 512×512 RGBA PNG, `public/favicon.ico` multi-size ICO).
- **`capabilities/default.json`:** ✅ Scoped `windows: ["main"]` — child webviews không có quyền Tauri IPC.
- **Windows Trial & Build Scripts:** ✅ `htung-rust/CHAY-THU-RUST.bat` và `htung-rust/DONG-GOI-EXE-RUST.bat` dùng `chcp 65001` & `cd /d "%~dp0"` an toàn cho đường dẫn ổ `A:` có dấu tiếng Việt/khoảng trắng.

---

## 4. Bộ Test tự động (`htung-rust/tests/`) & Nghiệm thu chạy thực tế trên Windows (Phase 4)

Toàn bộ 4 file test đã tích hợp regression checks cho cả `QA-01..09` lẫn `QA-FE-01..04`:
1. `htung-rust/tests/contract-ipc.test.mjs`
2. `htung-rust/tests/storage-security.test.mjs`
3. `htung-rust/tests/webview-hibernation.test.mjs`
4. `htung-rust/tests/frontend-migration.test.mjs`
5. `htung-rust/src/core/canvas/CanvasEngine.test.mjs` + Rust `cargo test`

**Bước nghiệm thu Phase 4 trên Windows Host (theo HTUNG Rule 7):**
1. Chạy thử & kiểm thử tự động: chạy **`htung-rust\CHAY-THU-RUST.bat`** → xác nhận 100% Node tests + `cargo test` PASS, test trực tiếp Bong bóng (`3x2`/`square`/`studio`/giữ 2s vứt-quăng), kéo thả cửa sổ, Freeze/Unfreeze (kiểm tra Task Manager giảm **55–70% RAM**), Forex Calendar, lưu trữ sau khi tắt mở lại app.
2. Sau khi người dùng xác nhận `"oke"` bản chạy thử → chạy **`htung-rust\DONG-GOI-EXE-RUST.bat`** → kiểm tra file cài đặt NSIS `.exe` tại `htung-rust\src-tauri\target\release\bundle\nsis\` đạt mục tiêu **~8–12 MB** (so với bản Electron cũ `117.7 MB`).
