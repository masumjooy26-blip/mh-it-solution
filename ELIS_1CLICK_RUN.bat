@echo off
chcp 65001 >nul
cd /d "%~dp0"
title ELIS - 1-Click PC App Launcher
echo ==================================================
echo   ELIS - Personal AI Desktop Assistant (1-Click)
echo   Folder: %CD%
echo ==================================================

where node >nul 2>nul
if %ERRORLEVEL% NEQ 0 (
  echo [ERROR] Node.js 20+ not found! Opening https://nodejs.org/ ...
  start "" "https://nodejs.org/"
  pause
  exit /b 1
)

if not exist ".env" (
  if exist ".env.example" (
    copy ".env.example" ".env" >nul
    echo [INFO] Created .env file ^(you can add GEMINI_API_KEY in .env anytime^).
  )
)

if not exist "node_modules\.bin\tsx.cmd" (
  echo [INFO] Installing dependencies ^(first time only^)...
  call npm install
  if %ERRORLEVEL% NEQ 0 (
    echo [WARN] Retrying with --legacy-peer-deps...
    call npm install --legacy-peer-deps
  )
)

if not exist "node_modules\.bin\tsx.cmd" (
  echo [ERROR] Dependency installation failed. Please check internet connection.
  pause
  exit /b 1
)

if not exist "ELIS_Assistant.exe" (
  if exist "%SystemRoot%\Microsoft.NET\Framework64\v4.0.30319\csc.exe" (
    echo [INFO] Building native ELIS_Assistant.exe Desktop App...
    "%SystemRoot%\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:winexe /optimize+ /out:"ELIS_Assistant.exe" /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:System.dll "elis_desktop_launcher.cs"
  ) else if exist "%SystemRoot%\Microsoft.NET\Framework\v4.0.30319\csc.exe" (
    echo [INFO] Building native ELIS_Assistant.exe Desktop App...
    "%SystemRoot%\Microsoft.NET\Framework\v4.0.30319\csc.exe" /nologo /target:winexe /optimize+ /out:"ELIS_Assistant.exe" /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:System.dll "elis_desktop_launcher.cs"
  )
)

if exist "ELIS_Assistant.exe" (
  powershell -NoProfile -ExecutionPolicy Bypass -Command "$ws = New-Object -ComObject WScript.Shell; $s = $ws.CreateShortcut([Environment]::GetFolderPath('Desktop') + '\ELIS Assistant.lnk'); $s.TargetPath = '%CD%\ELIS_Assistant.exe'; $s.WorkingDirectory = '%CD%'; $s.Description = 'ELIS Personal AI Desktop Assistant'; $s.Save()" >nul 2>nul
  echo [OK] Launching ELIS_Assistant.exe Desktop App...
  start "" "%CD%\ELIS_Assistant.exe"
  timeout /t 2 >nul
  exit /b 0
)

where python >nul 2>nul
if %ERRORLEVEL% EQU 0 (
  start "ELIS Windows Bridge" /min python elis_windows_bridge.py
)
echo [INFO] Launching ELIS Desktop Window on http://localhost:3000 ...
start "" cmd /c "timeout /t 3 /nobreak >nul && (start msedge --app=http://localhost:3000 || start http://localhost:3000)"
call npm run dev
pause
