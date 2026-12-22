@echo off
setlocal DisableDelayedExpansion
where.exe node.exe >nul 2>nul
if errorlevel 1 (
  echo Please install Node.js 22 or later: https://nodejs.org/
  goto :failed
)
node.exe "%~dp0desktop\windows.mjs"
if not errorlevel 1 exit /b 0

:failed
if not defined STUDIO_NO_BROWSER pause
exit /b 1
