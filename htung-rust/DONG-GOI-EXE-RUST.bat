@echo off
chcp 65001 >nul
title HTUNG Rust (Tauri v2) — Strict Release Gate & NSIS Build
cd /d "%~dp0"

echo ============================================================
echo   HTUNG RUST (TAURI v2) - KIEM THU & DONG GOI RELEASE .EXE
echo ============================================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [LOI] Chua cai dat Node.js.
  pause
  exit /b 1
)

where cargo >nul 2>nul
if errorlevel 1 (
  echo [LOI] Chua cai dat Rust/Cargo.
  pause
  exit /b 1
)

tasklist /FI "IMAGENAME eq HTUNG.exe" 2>nul | find /I "HTUNG.exe" >nul
if not errorlevel 1 (
  echo [LOI] HTUNG.exe dang chay. Hay dong mem ung dung de luu du lieu truoc khi dong goi!
  pause
  exit /b 1
)

echo [1/5] Dong bo dependency sach (npm ci)...
call npm ci
if errorlevel 1 (
  echo [LOI] npm ci that bai! Dung quy trinh.
  pause
  exit /b 1
)

echo [2/5] Chay toan bo Unit & Contract Tests (npm test)...
call npm test
if errorlevel 1 (
  echo [LOI] npm test that bai! Khong cho phep dong goi release.
  pause
  exit /b 1
)

echo [3/5] Chay Rust tests (cargo test --locked)...
pushd src-tauri
cargo test --locked
if errorlevel 1 (
  popd
  echo [LOI] cargo test --locked that bai! Khong cho phep dong goi release.
  pause
  exit /b 1
)
popd

echo [4/5] Build Frontend (tsc + vite) & Rust Release NSIS...
call npm run build
if errorlevel 1 (
  echo [LOI] Frontend build that bai!
  pause
  exit /b 1
)

call npm run tauri:build
if errorlevel 1 (
  echo [LOI] tauri:build that bai!
  pause
  exit /b 1
)

echo [5/5] HOAN TAT! File cai dat .exe nam tai:
echo   %cd%\src-tauri\target\release\bundle\nsis\
if exist "src-tauri\target\release\bundle\nsis" (
  explorer "src-tauri\target\release\bundle\nsis"
)
pause
