@echo off
setlocal EnableExtensions
title AVR Lab (running in WSL2) - close this window to stop
wsl -e true >nul 2>nul
if errorlevel 1 ( echo WSL is not ready. Run setup-windows.bat first. & pause & exit /b 1 )
wsl bash -lc "test -x ~/avr-lab/start.sh"
if errorlevel 1 ( echo AVR Lab is not installed yet. Run setup-windows.bat first. & pause & exit /b 1 )
start "" /b cmd /c "ping -n 4 127.0.0.1 >nul & start http://localhost:5173"
echo.
echo  AVR Lab is running at http://localhost:5173  -  keep this window open, close it to stop.
echo  In the app choose your course folder with the folder button, e.g.  C:\Users\you\2026-27-avr
echo.
wsl bash -lc "cd ~/avr-lab && ./start.sh --no-browser"
pause
