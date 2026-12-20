@echo off
title Affiliate Studio - Browser Worker
cd /d "%~dp0"

if not exist "config\worker.env" (
  echo [ERROR] File config\worker.env belum ada.
  echo Salin config\worker.env.example menjadi config\worker.env lalu isi STUDIO_API_URL dan WORKER_TOKEN.
  pause
  exit /b 1
)

if not exist "dist\daemon.js" (
  echo [ERROR] File dist\daemon.js tidak ditemukan. Paket worker belum di-build.
  pause
  exit /b 1
)

echo Menjalankan Affiliate Studio Browser Worker...
node dist\daemon.js
echo.
echo Worker berhenti.
pause
