# Starts the X-Ray app on this computer: builds the page if needed, runs the backend, opens the browser.
# Usage (from any folder):  powershell -ExecutionPolicy Bypass -File scripts\start.ps1  [-Rebuild] [-Demo]
param([switch]$Rebuild, [switch]$Demo)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$backend = Join-Path $root 'backend'
$frontend = Join-Path $root 'frontend'
$python = Join-Path $backend '.venv\Scripts\python.exe'

if (-not (Test-Path $python)) {
    Write-Host 'Python environment missing. Create it once with:' -ForegroundColor Yellow
    Write-Host "  cd `"$backend`"; py -m venv .venv; .venv\Scripts\python.exe -m pip install -r requirements.txt"
    exit 1
}

$dist = Join-Path $frontend 'dist\index.html'
if ($Rebuild -or -not (Test-Path $dist)) {
    Push-Location $frontend
    try {
        if (-not (Test-Path 'node_modules')) { npm install; if ($LASTEXITCODE) { throw 'npm install failed' } }
        npm run build; if ($LASTEXITCODE) { throw 'frontend build failed' }
    } finally { Pop-Location }
}

if (-not (Test-Path (Join-Path $root '.env'))) {
    Write-Host 'No .env found: starting in DEMO mode. Copy .env.example to .env and add your Fyers keys for live data.' -ForegroundColor Yellow
}
if ($Demo) { $env:START_MODE = 'demo' }

# read PORT from .env if set (default 8000)
$port = 8000
$envFile = Join-Path $root '.env'
if (Test-Path $envFile) {
    $line = Select-String -Path $envFile -Pattern '^\s*PORT\s*=\s*(\d+)' | Select-Object -First 1
    if ($line) { $port = [int]$line.Matches[0].Groups[1].Value }
}
$url = "http://127.0.0.1:$port"

# already running (for example as the always-on "X-Ray server" task): just open the page
try {
    if ((Invoke-WebRequest -Uri "$url/api/status" -UseBasicParsing -TimeoutSec 3).StatusCode -eq 200) {
        Write-Host "X-Ray is already running at $url" -ForegroundColor Green
        Start-Process $url
        exit 0
    }
} catch {}

Push-Location $backend
try {
    Start-Job -ScriptBlock { param($u) Start-Sleep -Seconds 3; Start-Process $u } -ArgumentList $url | Out-Null
    Write-Host "X-Ray running at $url  (Ctrl+C to stop)" -ForegroundColor Green
    & $python run.py
} finally { Pop-Location }
