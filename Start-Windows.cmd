@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Orbit requires Node.js 22.12 or later. See README.md.
  pause
  exit /b 1
)
node server.mjs
if errorlevel 1 pause
