@echo off
setlocal DisableDelayedExpansion
node.exe "%~dp0desktop\android.mjs" --watch
if not errorlevel 1 exit /b 0
pause
exit /b 1
