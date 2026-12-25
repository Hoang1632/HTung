@echo off
chcp 65001 >nul
title HTUNG Rust (Tauri v2) — Build Release NSIS .EXE
cd /d "%~dp0"

echo ============================================================
echo   HTUNG RUST (TAURI v2) - DONG GOI RELEASE .EXE TOI UU
echo ============================================================
echo.

if not exist "node_modules" (
  echo [1/3] Dang cai dat npm packages...
  call npm install
  if errorlevel 1 (
    echo [LOI] npm install that bai.
    pause
    exit /b 1
  )
)

echo [2/3] Dang build TypeScript + Rust Release (opt-level=z, lto, strip)...
call npm run tauri:build
if errorlevel 1 (
  echo [LOI] Build release that bai.
  pause
  exit /b 1
)

echo [3/3] HOAN TAT! File cai dat .exe nam tai:
echo   %cd%\src-tauri\target\release\bundle\nsis\
if exist "src-tauri\target\release\bundle\nsis" (
  explorer "src-tauri\target\release\bundle\nsis"
)
pause
