@echo off
title Affiliate Studio - Login Sekali
cd /d "%~dp0"

if not exist "config\worker.env" (
  echo [ERROR] File config\worker.env belum ada.
  echo Salin config\worker.env.example menjadi config\worker.env terlebih dahulu.
  pause
  exit /b 1
)

if not exist "dist\login_helper.js" (
  echo [ERROR] File dist\login_helper.js tidak ditemukan. Paket worker belum di-build.
  pause
  exit /b 1
)

echo Membuka Chromium profil terisolasi untuk login awal...
node dist\login_helper.js
pause
