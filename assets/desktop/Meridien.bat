@echo off
REM ---------------------------------------------------------------
REM  Méridien — lanceur Windows
REM  Démarre le serveur local (si absent) puis ouvre le terminal en plein écran.
REM ---------------------------------------------------------------
setlocal
set "ROOT=%~dp0..\.."
cd /d "%ROOT%"
set "PORT=3000"
set "URL=http://localhost:%PORT%/"

curl -fsS --max-time 2 "http://127.0.0.1:%PORT%/health" >nul 2>&1
if errorlevel 1 (
  start "Meridien" /min cmd /c "node src\server.js"
  timeout /t 3 /nobreak >nul
)

REM Plein écran standard : F11 reste disponible (pas de mode --kiosk).
REM Le profil dédié évite qu'une instance déjà ouverte ignore les options.
set "BROWSER_PROFILE=%LocalAppData%\Meridien\ChromiumProfile"
if not exist "%BROWSER_PROFILE%" mkdir "%BROWSER_PROFILE%"
set "FULLSCREEN_LAUNCHER=%ROOT%\scripts\meridien-windows-fullscreen.ps1"
where powershell.exe >nul 2>&1
if not errorlevel 1 if exist "%FULLSCREEN_LAUNCHER%" (
  powershell.exe -NoLogo -NoProfile -NonInteractive -Sta -ExecutionPolicy Bypass -WindowStyle Hidden -File "%FULLSCREEN_LAUNCHER%" -Url "%URL%" -ProfilePath "%BROWSER_PROFILE%"
  if errorlevel 2 if not errorlevel 3 start "" "%URL%"
) else (
  start "" "%URL%"
)
endlocal
