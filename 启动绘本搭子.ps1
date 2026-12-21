param(
  [int]$Port = 47631,
  [switch]$Lan
)

$ErrorActionPreference = 'Stop'
Set-Location -Path $PSScriptRoot

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host '未检测到 Node.js，请先安装 Node.js 22 或更新版本：https://nodejs.org/' -ForegroundColor Yellow
  exit 1
}

$env:PORT = "$Port"
if ($Lan) { $env:STUDIO_LAN = '1' }
$url = "http://127.0.0.1:$Port/"

function Test-StudioReady {
  try {
    $res = Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 ($url + 'api/status')
    return $res.Content -match 'storybook-studio'
  } catch {
    return $false
  }
}

function Open-StudioWindow {
  $edge = @(
    "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
    "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe"
  ) | Where-Object { Test-Path $_ } | Select-Object -First 1
  if ($edge) {
    Start-Process $edge -ArgumentList "--app=$url"
  } else {
    Start-Process $url
  }
}

if (Test-StudioReady) {
  Open-StudioWindow
  exit 0
}

$proc = Start-Process -FilePath node -ArgumentList 'server.mjs' -PassThru -NoNewWindow
try {
  for ($i = 0; $i -lt 30; $i++) {
    if ($proc.HasExited) { throw "本地服务启动失败，请检查端口 $Port。" }
    if (Test-StudioReady) {
      Open-StudioWindow
      Write-Host "绘本搭子已启动：$url（按 Ctrl+C 停止）" -ForegroundColor Green
      $proc.WaitForExit()
      exit 0
    }
    Start-Sleep -Milliseconds 300
  }
  Write-Host "等待服务就绪超时，请手动访问 $url" -ForegroundColor Yellow
  $proc.WaitForExit()
} finally {
  if ($proc -and -not $proc.HasExited) {
    Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
  }
}
