@echo off
rem TES DIAGNOSTIK: buka Chrome ASLI tanpa Playwright / tanpa CDP.
rem Tujuan: cek apakah CAPTCHA Shopee lolos bila 100% manual.
rem Pakai: klik 2x file ini (opsional: tes-chrome-biasa.bat NAMA_FOLDER)
setlocal
set "BASE=C:\affiliate-worker"
set "PROFILE_NAME=%~1"
if "%PROFILE_NAME%"=="" set "PROFILE_NAME=chrome_profile_manual"
set "PROFILE=%BASE%\%PROFILE_NAME%"

set "CHROME=C:\Program Files\Google\Chrome\Application\chrome.exe"
if not exist "%CHROME%" set "CHROME=C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"
if not exist "%CHROME%" (
  echo Chrome tidak ditemukan.
  pause
  exit /b 1
)

echo Membuka Chrome ASLI (tanpa automation) dengan profil: %PROFILE%
start "" "%CHROME%" --user-data-dir="%PROFILE%" --no-first-run --no-default-browser-check "https://affiliate.shopee.co.id/"
echo.
echo 1. Login Shopee Affiliate di jendela Chrome itu (kalau diminta).
echo 2. Masuk Penawaran -^> Penawaran Produk.
echo 3. Coba selesaikan CAPTCHA-nya secara manual.
echo 4. Catat: lolos atau error? Kirim hasilnya + screenshot.
pause
