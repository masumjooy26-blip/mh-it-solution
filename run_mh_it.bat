@echo off
chcp 65001 >nul
cd /d "%~dp0"
title MH.it — Bulk SMTP Checker & IMAP Contact Extractor
where python >nul 2>nul
if %ERRORLEVEL% NEQ 0 (
  echo [ERROR] Python 3 not found. Please install Python 3 from https://www.python.org/
  pause
  exit /b 1
)
python mh_it_suite.py
pause
