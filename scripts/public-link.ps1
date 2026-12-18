# Turns the public password link on or off. No admin rights needed.
#   scripts\public-link.ps1        open it: anyone with the address and GUEST_PASSWORD (in .env) can view
#   scripts\public-link.ps1 -Off   close it: back to private, only your own Tailscale devices
# Before opening, it checks that the running app really asks public visitors for the password. An older
# copy of the app (from before the password page) would treat them as the owner, so then it refuses.
param([switch]$Off)
$ErrorActionPreference = 'Stop'
$ts = Join-Path $env:ProgramFiles 'Tailscale\tailscale.exe'
$root = Split-Path -Parent $PSScriptRoot

if ($Off) {
    & $ts funnel reset
    & $ts serve --bg 8000 | Out-Null
    Write-Host 'Public link closed. The address now opens only on your Tailscale devices.'
    exit 0
}

$pw = Select-String -Path (Join-Path $root '.env') -Pattern '^\s*GUEST_PASSWORD\s*=\s*(\S+)' | Select-Object -First 1
if (-not $pw) { Write-Host 'Set GUEST_PASSWORD=... in .env first, then restart the app.'; exit 1 }

function Get-Code($path) {
    $h = @{ 'Tailscale-Funnel-Request' = '?1'; 'X-Forwarded-For' = '203.0.113.1' }   # how a public visitor arrives
    try { (Invoke-WebRequest -Uri "http://127.0.0.1:8000$path" -Headers $h -UseBasicParsing -TimeoutSec 5 -MaximumRedirection 0).StatusCode }
    catch { if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode } else { 0 } }
}
$api = Get-Code '/api/whoami'
$page = Get-Code '/access'
if ($api -ne 401 -or $page -ne 200) {
    if ($api -eq 0) { Write-Host 'The app is not answering on port 8000. Start it first.' }
    else { Write-Host "The running app does not ask public visitors for the password yet (answers $api / $page). Restart it first: restart the PC, or run scripts\install-server.ps1 as administrator, or after the first restart scripts\restart-server.ps1." }
    Write-Host 'Public link NOT opened.'
    exit 1
}
& $ts funnel --bg 8000 | Out-Null
& $ts funnel status
Write-Host 'Public link open. Share the address above and the GUEST_PASSWORD from .env. Close it with: scripts\public-link.ps1 -Off'
