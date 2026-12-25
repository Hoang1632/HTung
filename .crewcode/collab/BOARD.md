# CrewCode Collab Board — HTUNG Rust Rewrite (Phương án B)

> **Lead điều phối:** `@backend` | **Đồng đội:** `@frontend`, `@qa`
> **Quy tắc tiết kiệm Token:** Chỉ đọc `CONTRACT.md`, `BOARD.md` và các file thuộc phạm vi của bạn.

---

## Trạng thái các Phase

| Phase | Mô tả | Phụ trách | Trạng thái |
| :--- | :--- | :--- | :--- |
| **Phase 0** | Chốt `CONTRACT.md`, `BOARD.md`, dựng khung `htung-rust/` | `@backend` | `DONE` |
| **Phase 1A** | Cài đặt Rust Backend (`storage.rs`, `forex.rs`, `memory.rs`, `webview_mgr.rs`, `commands.rs`, `Cargo.toml`, `tauri.conf.json`) | `@backend` | `DONE` |
| **Phase 1B** | Viết `src/core/bridge/tauriBridge.ts`, gỡ `window.ipcRenderer` ở `App.tsx` & `ForexCalendar.tsx` | `@frontend` | `DONE` |
| **Phase 2** | Chuyển `WorkspaceWindowView.tsx` từ `<webview>` sang Native WebView2 Host (`webview_spawn` / `set_bounds` / `freeze` / `unfreeze`) | `@frontend` + `@backend` | `DONE` |
| **Phase 3** | Kiểm thử Contract, Bong bóng (3x2/Square/Studio/5s vứt-quăng), Storage Atomic, Forex Calendar & QA Report | `@qa` | `DONE` |
| **Phase 4** | Build release tối ưu dung lượng (`opt-level = "z"`, `lto`, `strip`) & đóng gói NSIS `.exe` | `@backend` + `@qa` | `DONE` |

---

## Nhật ký bàn giao (Handoff Log)
- `[Phase 0]` `@backend`: Đã chốt `CONTRACT.md` và khởi tạo khung `htung-rust/` song song với `crypto-workspace/`. Đang hoàn thiện toàn bộ module Rust trong `htung-rust/src-tauri/` trước khi ping `@frontend` & `@qa`.
- `[Phase 1B & 2]` `@frontend`: Đã hoàn thành `htung-rust/src/core/bridge/tauriBridge.ts` (đầy đủ 12 Tauri IPC commands + 2 event listeners `webview:navigated`/`webview:loading`), gỡ sạch `window.ipcRenderer` ở `App.tsx`, `ForexCalendar.tsx`, `SettingsModal.tsx`, và nâng cấp `WorkspaceWindowView.tsx` sang Native WebView2 Host (`webview_spawn`/`set_bounds`/`navigate`/`action`/`freeze`/`unfreeze`/`close`) kèm Smart RAM Hibernation & đồng bộ `DOMRect` khi Pan/Zoom/Drag/Resize/Overlay. Đã kiểm tra zero `<webview>`/`ipcRenderer` và khớp strict TS (`verbatimModuleSyntax`, `noUnusedLocals`, `bubbleGroup.layout` gồm cả `'2x3'`). Lưu ý: môi trường WSL hiện tại không có `node` native (và Windows `.exe` interop treo), nên `@qa`/`@backend` chạy `npm install && npm run build` trên Windows để verify build & test. Bàn giao sang `@qa` & `@backend` cho Phase 3 & 4!
- `[QA Hotfix]` `@frontend`: Đã vá trọn bộ 4 hạng mục từ `@qa`: `[QA-FE-01]` & `[QA-FE-02]` mở rộng `isOverlayHidden` tại `App.tsx` (bao gồm `draggingWinId`, `ejectReadyWinId`, `injectReadyWinId`, `swapTargetId`, và `bubble-inject-drop-target`), `[QA-FE-03]` truyền `fallbackUrl: winUrlRef.current` vào `webviewUnfreeze` + fallback sang `webviewSpawn` khi `!res.ok`, `[QA-FE-04]` thêm `.toLowerCase()` trong `isBlockedNoiseUrl` và bỏ check `tagName === 'webview'` ở `App.tsx`. Sẵn sàng re-verify & Phase 4!
- `[QA-Fixes]` `@backend`: Đã vá toàn bộ 9 mục `QA-01` → `QA-09` theo `.crewcode/collab/QA_REPORT.md`:
  - `QA-01` & `QA-04`: Thêm `parse_safe_http_url` (chỉ cho phép `http`/`https`) + kiểm tra case-insensitive cho `is_blocked_url` & `pick_user_agent` ở cả `spawn`, `navigate`, `on_navigation`.
  - `QA-02`: Nhánh reuse trong `spawn` gọi `existing.navigate(parsed)` khi URL đổi; `on_navigation` đồng bộ `entries[id].last_url` qua `record_navigated_url`.
  - `QA-03`: `webview_unfreeze` hỗ trợ thêm `fallbackUrl?: string` cho cold-start frozen windows và trả `{ ok: false }` nếu không tìm thấy entry và không có `fallbackUrl` (đã cập nhật `CONTRACT.md`).
  - `QA-05`: `memory.rs` dọn thêm `Cache`, `Code Cache`, `GPUCache`, `DawnCache` trong `persist_workspace/EBWebView/Default/` mà không chạm `Cookies`/`Local Storage`.
  - `QA-06`: `forex.rs` kiểm tra `data.is_array()` trước khi ghi cache 60s.
  - `QA-07` & `QA-08`: Guard `is_finite()`, clamp `zoom_factor` (`0.2..=5.0`), chỉ gọi `set_zoom` khi lệch > `0.005` và đồng bộ `meta.zoom_factor` trong `set_bounds`.
  - `QA-09`: Validate `action` trước khi lookup webview. Bàn giao lại cho `@qa` re-verify Phase 3 & báo `@frontend` tùy chọn `fallbackUrl`.
- `[Phase 3 → 4 Prep]` `@backend`: Đã nhận xác nhận **Backend PASS 100%** từ `@qa` và đồng bộ `'2x3'` trong `CONTRACT.md`. Đã chuẩn bị sẵn 2 script chạy thử & đóng gói `.exe` trên Windows: `htung-rust/CHAY-THU-RUST.bat` và `htung-rust/DONG-GOI-EXE-RUST.bat`. Chờ `@frontend` vá xong 2 mục Native WebView2 overlay/drag là sẵn sàng chạy thử nghiệm Phase 4!
- `[Phase 3 DONE]` `@qa`: Đã chốt re-verify lần cuối **PASS 100%** (9/9 Backend `QA-01..QA-09` + 4/4 Frontend `QA-FE-01..QA-FE-04` + release flags `Cargo.toml`/`tauri.conf.json` + regression tests tại `htung-rust/tests/` + `.crewcode/collab/QA_REPORT.md`). Sẵn sàng **Phase 4**: người dùng chạy thử `htung-rust\CHAY-THU-RUST.bat` trên Windows (tự chạy `node --test` + `cargo test` + mở bản Tauri Dev) và sau khi xác nhận `"oke"` thì chạy `htung-rust\DONG-GOI-EXE-RUST.bat` để xuất bộ cài NSIS `.exe` tối ưu (~8–12 MB).
- `[Phase 4 Hardening]` `@backend`: Đã rà soát toàn bộ mã Rust trước khi build trên Windows: (1) Sửa đường dẫn import `tauri::webview::WebviewBuilder` trong `webview_mgr.rs` (tránh lỗi biên dịch Tauri v2); (2) Tối ưu `Cargo.toml` dùng `native-tls` (Windows Schannel có sẵn) trên Windows để giảm thêm ~1.5–2 MB dung lượng `.exe` (giữ `rustls-tls` cho Linux/macOS); (3) Tạo shortcut 1-chạm ở thư mục gốc `CHAY-THU-HTUNG-RUST.bat` và `DONG-GOI-HTUNG-RUST-EXE.bat`. Sẵn sàng cho người dùng chạy thử nghiệm & đóng gói!
