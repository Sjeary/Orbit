@echo off
setlocal EnableExtensions DisableDelayedExpansion
set "NODE_OPTIONS="
set "NODE_PATH="
if not exist "%~dp0runtime\node.exe" goto missing
if not exist "%~dp0app\server.mjs" goto missing
set "flag="
if /i "%~1"=="--no-open" set "flag=--no-open"
"%~dp0runtime\node.exe" "%~dp0app\server.mjs" %flag%
set "rc=%errorlevel%"
if not "%rc%"=="0" pause
exit /b %rc%
:missing
echo Please extract the entire Orbit ZIP before opening this launcher.
pause
exit /b 1
