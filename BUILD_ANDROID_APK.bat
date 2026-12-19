@echo off
chcp 65001 >nul
cd /d "%~dp0"
title mIT - Android APK / Play Store AAB Builder
echo ============================================================
echo   mIT - Capacitor Android APK / AAB Builder
echo   App ID: com.mit.assistant
echo ============================================================
where node >nul 2>nul
if %ERRORLEVEL% NEQ 0 (
  echo [ERROR] Node.js not found. Install Node.js 20+ from https://nodejs.org/
  pause
  exit /b 1
)
echo [1/5] Installing Node dependencies...
call npm install
if %ERRORLEVEL% NEQ 0 (
  call npm install --legacy-peer-deps
)
echo [2/5] Building production web bundle into dist/...
call npm run build
if %ERRORLEVEL% NEQ 0 (
  echo [ERROR] Vite build failed!
  pause
  exit /b 1
)
echo [3/5] Installing Capacitor Android packages...
call npm install @capacitor/core @capacitor/cli @capacitor/android
if not exist "android" (
  echo [4/5] Adding Android native project...
  call npx cap add android
) else (
  echo [4/5] Existing android/ folder found, syncing...
)
call npx cap sync
echo [5/5] Opening Android Studio...
echo In Android Studio: Build - Build Bundle(s) / APK(s) - Build APK(s) or Build App Bundle (.aab)
call npx cap open android
pause
