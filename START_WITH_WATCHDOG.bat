@echo off
setlocal enabledelayedexpansion
title MH.it Autonomous Watchdog ^& Crash-Recovery Launcher
cd /d "%~dp0"

echo ==================================================================
echo   MH.it — Autonomous Watchdog ^& Auto-Restart Launcher
echo   Zero-Data-Loss Architecture · Continuous Execution Guard
echo ==================================================================
echo Working Folder: %CD%

where python >nul 2>nul
if %ERRORLEVEL% NEQ 0 (
  echo [ERROR] Python 3 not found in PATH.
  echo Starting standard server without supervisor...
  call npm run dev
  pause
  exit /b 1
)

echo [INFO] Starting Watchdog Supervisor...
python windows_desktop_app\watchdog_supervisor.py

if %ERRORLEVEL% NEQ 0 (
  echo.
  echo [INFO] Watchdog stopped with code %ERRORLEVEL%.
  pause
)
