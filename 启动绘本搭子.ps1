param(
  [ValidateRange(1, 65535)]
  [int]$Port,
  [switch]$Lan,
  [switch]$NoBrowser
)

$ErrorActionPreference = 'Stop'
$node = Get-Command -Name node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $node) {
  Write-Host '未检测到 Node.js，请先安装 Node.js 22 或更新版本：https://nodejs.org/' -ForegroundColor Yellow
  exit 1
}

$options = @()
if ($PSBoundParameters.ContainsKey('Port')) { $options += "--port=$Port" }
if ($Lan) { $options += '--lan' }
if ($NoBrowser) { $options += '--no-browser' }

& $node.Source (Join-Path $PSScriptRoot 'desktop\windows.mjs') @options
exit $LASTEXITCODE
