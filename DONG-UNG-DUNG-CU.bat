@echo off
chcp 65001 >nul
echo ========================================================
echo   DANG DONG MEM TIEN TRINH HTUNG DE LUU DU LIEU AN TOAN...
echo ========================================================
echo.

REM Buoc 1: Gui lenh dong mem (WM_CLOSE) de onCloseRequested kip flush workspace ra dia
taskkill /IM HTUNG.exe >nul 2>&1
taskkill /IM htung-rust.exe >nul 2>&1

echo Dang cho ung dung luu du lieu va thoat an toan (toi da 5 giay)...
set /a WAIT_COUNT=0
:wait_loop
tasklist /FI "IMAGENAME eq HTUNG.exe" 2>nul | find /I "HTUNG.exe" >nul
set RUNNING_HTUNG=%errorlevel%
tasklist /FI "IMAGENAME eq htung-rust.exe" 2>nul | find /I "htung-rust.exe" >nul
set RUNNING_RUST=%errorlevel%

if %RUNNING_HTUNG% NEQ 0 if %RUNNING_RUST% NEQ 0 goto done_graceful
set /a WAIT_COUNT+=1
if %WAIT_COUNT% GEQ 5 goto ask_force
timeout /t 1 /nobreak >nul
goto wait_loop

:done_graceful
echo [OK] Ung dung HTUNG da luu va dong an toan!
echo.
pause
exit /b 0

:ask_force
echo [CANH BAO] Ung dung chua tu thoat sau 5 giay (co the dang luu hoac bi treo).
set /p CONFIRM="Ban co chac chan muon buoc dong (Force Close)? [Y/N]: "
if /I "%CONFIRM%"=="Y" (
  taskkill /F /IM HTUNG.exe /T >nul 2>&1
  taskkill /F /IM htung-rust.exe /T >nul 2>&1
  echo [OK] Da buoc dong tien trinh HTUNG.
) else (
  echo [HUY] Giu nguyen tien trinh HTUNG de tranh mat du lieu.
)
echo.
pause
