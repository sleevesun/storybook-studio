@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo 未检测到 Node.js。请先安装 Node.js 22 或更新版本：https://nodejs.org/
  echo.
  pause
  exit /b 1
)

if not defined PORT set PORT=47631
set URL=http://127.0.0.1:%PORT%/

powershell -NoProfile -Command "try { $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 '%URL%api/status'; if ($r.Content -match 'storybook-studio') { exit 0 } else { exit 1 } } catch { exit 1 }"
if %errorlevel%==0 (
  goto :open_browser
)

echo 正在启动「绘本搭子」本地服务 (%URL%) ...
echo 使用期间请保留此窗口，关闭窗口将停止服务。
echo 如需手机或 iPad 陪读，可在页面右上角点击二维码图标开启局域网陪读。
echo.

start "" /b node server.mjs

for /l %%i in (1,1,30) do (
  powershell -NoProfile -Command "try { $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 1 '%URL%api/status'; if ($r.Content -match 'storybook-studio') { exit 0 } else { exit 1 } } catch { exit 1 }"
  if not errorlevel 1 goto :open_browser_wait
  timeout /t 1 /nobreak >nul
)

echo 启动超时，请检查端口 %PORT% 是否被占用。
pause
exit /b 1

:open_browser_wait
call :launch_browser
echo 绘本搭子已运行：%URL%
echo 按 Ctrl+C 或直接关闭窗口退出。
:keep_alive
timeout /t 3600 /nobreak >nul
goto :keep_alive

:open_browser
call :launch_browser
exit /b 0

:launch_browser
rem 优先使用 Microsoft Edge 以免费启用微软 Online Natural 自然英语语音
where msedge >nul 2>nul
if not errorlevel 1 (
  start "" msedge --app="%URL%"
  exit /b 0
)
if exist "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" (
  start "" "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" --app="%URL%"
  exit /b 0
)
if exist "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe" (
  start "" "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe" --app="%URL%"
  exit /b 0
)
start "" "%URL%"
exit /b 0
