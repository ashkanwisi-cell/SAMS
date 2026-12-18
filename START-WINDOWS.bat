@echo off
cd /d "%~dp0"
where node >nul 2>&1
if errorlevel 1 (
 echo Node.js 22.13 or later is required. Install it from nodejs.org.
 pause
 exit /b 1
)
start "SAMS Office Server" cmd /k "node server.mjs"
timeout /t 2 /nobreak >nul
start "" "http://localhost:8787"
