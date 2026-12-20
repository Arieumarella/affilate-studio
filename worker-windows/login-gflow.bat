@echo off
title Affiliate Studio - Login Google Flow (gflow-cli)
cd /d "%~dp0"

set "GFLOW_CLI_HOME=%~dp0gflow_home"
set "GFLOW_CLI_EXIT_CODES=2"
if not exist "%GFLOW_CLI_HOME%" mkdir "%GFLOW_CLI_HOME%"

echo ========================================================
echo  Login Google Flow (profil terisolasi)
echo  Folder sesi: %GFLOW_CLI_HOME%
echo ========================================================
echo.
echo [1/3] Membuka Chrome asli untuk login Google Flow...
gflow auth login --browser chrome
if %ERRORLEVEL% NEQ 0 (
  echo [ERROR] Login gagal atau dibatalkan.
  pause
  exit /b %ERRORLEVEL%
)

echo.
echo [2/3] Cek status login dan saldo kredit Flow...
gflow auth status
gflow credits user
echo.
echo Nama folder profil di %GFLOW_CLI_HOME% (sesuaikan GFLOW_PROFILE di config\worker.env):
dir /b /ad "%GFLOW_CLI_HOME%\profile_*" 2>nul

echo.
echo [3/3] Selesai! Anda bisa menjalankan start-worker.bat sekarang.
pause
