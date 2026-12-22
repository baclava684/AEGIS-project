@echo off
REM ---------------------------------------------------------------
REM  AEGIS — lanceur Windows
REM  Ouvre l'application AEGIS si elle est installée ; sinon, démarre le serveur
REM  local et ouvre le terminal dans un navigateur, en plein écran.
REM ---------------------------------------------------------------
setlocal
set "ROOT=%~dp0..\.."
cd /d "%ROOT%"
REM Le dossier du projet reste le dossier de donnees : base et vault existants sont retrouves.
if not defined AEGIS_HOME set "AEGIS_HOME=%CD%"
for %%A in ("%LocalAppData%\Programs\AEGIS\AEGIS.exe" "%LocalAppData%\Programs\aegis-desktop\AEGIS.exe" "%ProgramFiles%\AEGIS\AEGIS.exe") do (
  if exist "%%~A" (
    start "" "%%~A"
    exit /b 0
  )
)

set "PORT=3000"
set "URL=http://localhost:%PORT%/"

curl -fsS --max-time 2 "http://127.0.0.1:%PORT%/health" >nul 2>&1
if errorlevel 1 (
  start "AEGIS" /min cmd /c "node src\server.js"
  REM Attente reelle du service (0,2 s par essai) au lieu d'un delai fixe.
  for /l %%I in (1,1,100) do (
    curl -fsS --max-time 1 "http://127.0.0.1:%PORT%/app.js" >nul 2>&1 && goto ready
    ping -n 1 -w 200 192.0.2.1 >nul 2>&1
  )
)
:ready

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
