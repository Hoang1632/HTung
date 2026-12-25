# HTUNG Rust QA Test Suite (`@qa`)

## Chạy bộ test tự động (Node.js Built-in Test Runner)

```bash
cd htung-rust

# 1. Kiểm thử Contract IPC (12 commands, 2 events, Cargo.toml release flags, security)
node --test tests/contract-ipc.test.mjs

# 2. Kiểm thử Atomic Storage, .bak Self-Healing & AccountId Sanitization
node --test tests/storage-security.test.mjs

# 3. Kiểm thử Smart WebView2 Hibernation, URL Filter & Bubble/5s Throw-Away
node --test tests/webview-hibernation.test.mjs

# 4. Kiểm thử Frontend Migration (chạy sau khi @frontend xong Phase 1B & Phase 2)
node --test tests/frontend-migration.test.mjs

# 5. Kiểm thử Canvas Engine & Rust unit tests
node --test src/core/canvas/CanvasEngine.test.mjs
cargo test --manifest-path src-tauri/Cargo.toml
```

## Checklist đo đạc Phase 4 (Pre-Release Benchmark)
- [ ] Dung lượng bộ cài NSIS `.exe` trong `src-tauri/target/release/bundle/nsis/`: mục tiêu **8–12 MB** (so với Electron cũ `117.7 MB`).
- [ ] RAM thực tế khi mở 4 cửa sổ web trading (active vs Freeze/Eco-Mode): mục tiêu giảm **55–70% RAM** so với bản Electron.
- [ ] Kiểm thử Native WebView2 overlay: mở `SettingsModal` / `ForexCalendar` / Bubble 5s throw-away không bị child WebView2 che khuất.
- [ ] Kiểm thử Google OAuth login + persist cookies sau khi đóng/mở lại app (`persist_workspace`).
