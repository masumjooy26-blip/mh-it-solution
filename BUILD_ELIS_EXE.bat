@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Build ELIS_Assistant.exe Desktop App
echo =========================================================
echo   ELIS - Native Windows .exe Desktop App Builder
echo   Folder: %CD%
echo =========================================================

where node >nul 2>nul
if %ERRORLEVEL% NEQ 0 (
  echo [ERROR] Node.js 20+ not found! Opening https://nodejs.org/ ...
  start "" "https://nodejs.org/"
  pause
  exit /b 1
)

if not exist ".env" (
  if exist ".env.example" copy ".env.example" ".env" >nul
)

if not exist "node_modules\.bin\tsx.cmd" (
  echo [INFO] Installing dependencies ^(first time only^)...
  call npm install
  if %ERRORLEVEL% NEQ 0 call npm install --legacy-peer-deps
)

set "CSC_EXE=%SystemRoot%\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if not exist "%CSC_EXE%" (
  set "CSC_EXE=%SystemRoot%\Microsoft.NET\Framework\v4.0.30319\csc.exe"
)
if not exist "%CSC_EXE%" (
  echo [ERROR] Microsoft .NET Framework 4.x csc.exe compiler not found on this PC.
  echo         Launching via START_ELIS.bat instead...
  call START_ELIS.bat
  exit /b 0
)

echo [INFO] Compiling ELIS_Assistant.exe using %CSC_EXE% ...
"%CSC_EXE%" /nologo /target:winexe /optimize+ /out:"ELIS_Assistant.exe" /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:System.dll "elis_desktop_launcher.cs"

if %ERRORLEVEL% NEQ 0 (
  echo [ERROR] Compilation failed!
  pause
  exit /b 1
)

echo [OK] Successfully built ELIS_Assistant.exe!
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ws = New-Object -ComObject WScript.Shell; $s = $ws.CreateShortcut([Environment]::GetFolderPath('Desktop') + '\ELIS Assistant.lnk'); $s.TargetPath = '%CD%\ELIS_Assistant.exe'; $s.WorkingDirectory = '%CD%'; $s.Description = 'ELIS Personal AI Desktop Assistant'; $s.Save()" >nul 2>nul

echo [INFO] Launching ELIS_Assistant.exe ...
start "" "%CD%\ELIS_Assistant.exe"
timeout /t 2 >nul
