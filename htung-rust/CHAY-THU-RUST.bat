@echo off
chcp 65001 >nul
title HTUNG Rust (Tauri v2) — Pre-Release Trial & QA Tests
cd /d "%~dp0"

echo ============================================================
echo   HTUNG RUST (TAURI v2) - CHAY THU & KIEM THU TU DONG
echo ============================================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [LOI] Chua cai dat Node.js. Vui long cai Node.js LTS truoc.
  pause
  exit /b 1
)

where cargo >nul 2>nul
if errorlevel 1 (
  echo [LOI] Chua cai dat Rust/Cargo. Cai tai: https://rustup.rs/
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [1/4] Dang cai dat npm packages...
  call npm install
  if errorlevel 1 (
    echo [LOI] npm install that bai.
    pause
    exit /b 1
  )
)

echo [2/4] Chay bo test Contract & Migration (QA)...
node --test tests\contract-ipc.test.mjs tests\storage-security.test.mjs tests\webview-hibernation.test.mjs tests\frontend-migration.test.mjs
if errorlevel 1 (
  echo [CANH BAO] Co test chua pass. Kiem tra log o tren.
  pause
)

echo [3/4] Chay Rust unit tests (cargo test)...
pushd src-tauri
cargo test
if errorlevel 1 (
  popd
  echo [LOI] cargo test that bai.
  pause
  exit /b 1
)
popd

echo [4/4] Khoi dong ban chay thu HTUNG Rust (Tauri Dev)...
call npm run tauri:dev
pause
