@echo off
setlocal EnableExtensions
title AVR Lab - setup for Windows (uses WSL2)
echo.
echo  AVR Lab runs inside WSL2 (a real Linux inside Windows). Your browser stays on Windows.
echo.
where wsl >nul 2>nul
if errorlevel 1 goto nowsl
wsl -e true >nul 2>nul
if errorlevel 1 goto nodistro
for /f "usebackq delims=" %%i in (`wsl wslpath -a "%~dp0."`) do set "SRC=%%i"
echo Copying AVR Lab to your Linux home folder (~/avr-lab) ...
wsl bash -lc "set -e; mkdir -p ~/avr-lab; cp -r '%SRC%/.' ~/avr-lab/; cd ~/avr-lab; sed -i 's/\r$//' *.sh server/*.py; chmod +x *.sh; ./setup.sh"
if errorlevel 1 goto failed
echo.
echo  Done. Start AVR Lab with  start-windows.bat
pause
exit /b 0

:nowsl
echo  WSL is not installed. Open PowerShell as Administrator and run:
echo.
echo      wsl --install -d Ubuntu
echo.
echo  Restart Windows, finish the Ubuntu user setup (name + password), then run this file again.
pause
exit /b 1

:nodistro
echo  No Linux distribution is installed in WSL (or WSL needs a restart). In an Administrator PowerShell run:
echo.
echo      wsl --install -d Ubuntu
echo.
echo  Restart Windows, finish the Ubuntu user setup (name + password), then run this file again.
pause
exit /b 1

:failed
echo.
echo  Setup failed - see the messages above.
pause
exit /b 1
