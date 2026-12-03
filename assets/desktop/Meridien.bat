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
set "BROWSER="
for %%B in (
  "%ProgramFiles%\Google\Chrome\Application\chrome.exe"
  "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
  "%LocalAppData%\Google\Chrome\Application\chrome.exe"
  "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"
  "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
  "%LocalAppData%\Microsoft\Edge\Application\msedge.exe"
  "%ProgramFiles%\BraveSoftware\Brave-Browser\Application\brave.exe"
  "%LocalAppData%\BraveSoftware\Brave-Browser\Application\brave.exe"
  "%ProgramFiles%\Chromium\Application\chrome.exe"
  "%LocalAppData%\Chromium\Application\chrome.exe"
) do (
  if not defined BROWSER if exist %%B set "BROWSER=%%~B"
)

if defined BROWSER (
  start "" "%BROWSER%" "--user-data-dir=%BROWSER_PROFILE%" --no-first-run --no-default-browser-check --start-maximized --start-fullscreen --new-window "%URL%"
) else (
  start "" "%URL%"
)
endlocal
