@echo off
chcp 65001 >nul
title HTUNG Rust (Tauri v2) — Pre-Release Trial & Strict QA Gate
cd /d "%~dp0"

echo ============================================================
echo   HTUNG RUST (TAURI v2) - CHAY THU & KIEM THU NGHIEM NGAT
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
  echo [1/5] Dang cai dat npm packages (npm ci)...
  call npm ci
  if errorlevel 1 (
    echo [LOI] npm ci that bai. Dung quy trinh.
    pause
    exit /b 1
  )
)

echo [2/5] Chay bo Unit & Contract Tests (Node)...
call npm test
if errorlevel 1 (
  echo [LOI] Bo test Node that bai! Dung quy trinh (fail-fast).
  pause
  exit /b 1
)

echo [3/5] Kiem tra build TypeScript + Vite...
call npm run build
if errorlevel 1 (
  echo [LOI] Frontend build that bai! Dung quy trinh.
  pause
  exit /b 1
)

echo [4/5] Chay Rust unit tests (cargo test --locked)...
pushd src-tauri
cargo test --locked
if errorlevel 1 (
  popd
  echo [LOI] cargo test --locked that bai! Dung quy trinh.
  pause
  exit /b 1
)
popd

echo [5/5] Khoi dong ban chay thu HTUNG Rust (Tauri Dev)...
call npm run tauri:dev
if errorlevel 1 (
  echo [LOI] tauri:dev thoat voi ma loi.
  pause
  exit /b 1
)
pause
