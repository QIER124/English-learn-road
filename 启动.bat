@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo.
echo   词途 · 本地启动
echo   -----------------------------
echo   浏览器会打开 http://localhost:8765
echo   用完直接关掉这个黑窗口即可
echo.
start "" "http://localhost:8765"
py -m http.server 8765 2>nul || python -m http.server 8765
