@echo off
setlocal EnableExtensions
title AVR Lab - uninstall
wsl -e true >nul 2>nul
if errorlevel 1 ( echo WSL is not available - nothing to uninstall. & pause & exit /b 1 )
wsl bash -lc "cd ~/avr-lab 2>/dev/null && ./uninstall.sh || echo AVR Lab is not installed in WSL."
pause
