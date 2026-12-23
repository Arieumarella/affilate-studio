@echo off
title Affiliate Studio - Login Gemini Web (Tanpa F12)
cd /d "%~dp0"

if not exist "config\worker.env" (
  echo [ERROR] File config\worker.env belum ada.
  echo Salin config\worker.env.example menjadi config\worker.env terlebih dahulu.
  pause
  exit /b 1
)

if not exist "dist\login_gemini.js" (
  echo [ERROR] File dist\login_gemini.js belum ada. Timpa folder dist\ dari ZIP worker terbaru.
  pause
  exit /b 1
)

echo Membuka Chrome terisolasi untuk menyimpan sesi Gemini Web (tanpa F12 manual)...
node dist\login_gemini.js
pause
