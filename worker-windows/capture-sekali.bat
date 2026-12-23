@echo off
cd /d "%~dp0"
set "TARGET=%~1"
if "%TARGET%"=="" set "TARGET=both"
if not exist "dist\capture.js" (
  echo dist\capture.js belum ada. Build dulu di laptop dev.
  pause
  exit /b 1
)
node dist\capture.js %TARGET%
pause
