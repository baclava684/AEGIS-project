@echo off
REM ---------------------------------------------------------------
REM  Méridien — lanceur Windows
REM  Démarre le serveur local (si absent) puis ouvre le navigateur.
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

start "" "%URL%"
endlocal
