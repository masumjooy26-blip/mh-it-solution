@echo off
chcp 65001 >nul
cd /d "%~dp0"
title ELIS Personal AI Desktop Assistant
echo ==================================================
echo   ELIS - Personal AI Desktop Assistant (Windows)
echo   Folder: %CD%
echo ==================================================
where node >nul 2>nul
if %ERRORLEVEL% NEQ 0 (
  echo [ERROR] Node.js not found. Please install Node.js 20+ from https://nodejs.org/
  start "" "https://nodejs.org/"
  pause
  exit /b 1
)
if not exist ".env" (
  if exist ".env.example" (
    copy ".env.example" ".env" >nul
    echo [INFO] Created .env from .env.example ^(edit .env anytime to add GEMINI_API_KEY^).
  )
)
if not exist "node_modules\.bin\tsx.cmd" (
  echo [INFO] Installing npm dependencies...
  call npm install
  if %ERRORLEVEL% NEQ 0 (
    echo [WARN] Standard npm install encountered a peer mismatch, retrying with --legacy-peer-deps...
    call npm install --legacy-peer-deps
  )
)
if not exist "node_modules\.bin\tsx.cmd" (
  echo [ERROR] Dependency installation failed! Please check your internet connection or npm log above.
  pause
  exit /b 1
)
where python >nul 2>nul
if %ERRORLEVEL% EQU 0 (
  echo [INFO] Starting ELIS Windows Desktop Bridge in background...
  start "ELIS Windows Bridge" /min python elis_windows_bridge.py
) else (
  echo [NOTE] Python not found. Local Windows Bridge skipped ^(Web Control Center will still run^).
)
echo [INFO] Starting ELIS Control Center on http://localhost:3000 ...
start "" cmd /c "timeout /t 3 /nobreak >nul && (start msedge --app=http://localhost:3000 || start http://localhost:3000)"
call npm run dev
pause
