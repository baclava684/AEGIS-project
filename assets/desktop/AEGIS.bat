@echo off
REM ---------------------------------------------------------------
REM  AEGIS — Windows launcher
REM  Starts the local server (if not running) then opens the terminal in full screen.
REM ---------------------------------------------------------------
setlocal
set "ROOT=%~dp0..\.."
cd /d "%ROOT%"
set "PORT=3000"
set "URL=http://localhost:%PORT%/"

curl -fsS --max-time 2 "http://127.0.0.1:%PORT%/health" >nul 2>&1
if errorlevel 1 (
  start "AEGIS" /min cmd /c "node src\server.js"
  timeout /t 3 /nobreak >nul
)

REM Standard full screen: F11 stays available (no --kiosk mode).
REM The dedicated profile prevents an already open instance from ignoring the options.
set "BROWSER_PROFILE=%LocalAppData%\AEGIS\ChromiumProfile"
if not exist "%BROWSER_PROFILE%" mkdir "%BROWSER_PROFILE%"
set "FULLSCREEN_LAUNCHER=%ROOT%\scripts\aegis-windows-fullscreen.ps1"
where powershell.exe >nul 2>&1
if not errorlevel 1 if exist "%FULLSCREEN_LAUNCHER%" (
  powershell.exe -NoLogo -NoProfile -NonInteractive -Sta -ExecutionPolicy Bypass -WindowStyle Hidden -File "%FULLSCREEN_LAUNCHER%" -Url "%URL%" -ProfilePath "%BROWSER_PROFILE%"
  if errorlevel 2 if not errorlevel 3 start "" "%URL%"
) else (
  start "" "%URL%"
)
endlocal
