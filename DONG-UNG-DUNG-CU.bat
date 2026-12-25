@echo off
chcp 65001 >nul
echo ========================================================
echo   DANG DONG TIEN TRINH HTUNG DE TIEP TUC CAI DAT...
echo ========================================================
echo.
taskkill /F /IM HTUNG.exe /T >nul 2>&1
taskkill /F /IM htung-rust.exe /T >nul 2>&1
echo [OK] Da dong sach tien trinh HTUNG dang chay ngam!
echo.
echo Bay gio ban hay quay lai bang cai dat va bam nut "Retry".
echo.
pause
