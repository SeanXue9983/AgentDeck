@echo off
setlocal
rem AgentDeck daemon launcher for Windows (cmd.exe, PowerShell or a double-click).
rem Thin entry point: the logic lives in start-daemon-win.mjs next to this file.
rem Counterpart of scripts/start-daemon.sh with the same defaults, so it does not
rem need bash: on a typical Windows box "npm start" resolves bash to WSL and fails.
rem
rem Usage:
rem   scripts\start-daemon.cmd [--help] [daemon args]
rem
rem The browser UI is enabled unless --no-web-ui is passed.

for %%I in ("%~dp0..") do set "REPO_ROOT=%%~fI"

where node >nul 2>nul
if errorlevel 1 goto :nonode

node "%REPO_ROOT%\scripts\start-daemon-win.mjs" %*
set "EXIT=%errorlevel%"
if "%EXIT%"=="0" exit /b 0

rem Keep the window open when started by a double-click, so the error stays readable.
echo.
pause
exit /b %EXIT%

:nonode
echo   error: node not found on PATH. AgentDeck needs Node.js 22.16 or newer. 1>&2
pause
exit /b 1
