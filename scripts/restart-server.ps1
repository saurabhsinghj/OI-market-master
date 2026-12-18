# Restarts the always-on X-Ray backend so it runs the latest code. No admin rights needed:
# it drops backend\runtime\restart.request, the app shuts itself down, and scripts\serve-forever.ps1
# starts it again (about 40 s in all). During market hours a restart costs a few hundred Fyers calls
# for the catch-up, so prefer doing it outside 09:15-15:30.
# History downloads stop 500 calls before the daily budget, to keep room for live prices. After that
# point a restart cannot re-download the day's history, so some charts stay partial until the next day.
param([switch]$Force)
$root = Split-Path -Parent $PSScriptRoot
$flag = Join-Path $root 'backend\runtime\restart.request'
$url = 'http://127.0.0.1:8000/api/status'
function Test-Up { try { (Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 2).StatusCode -eq 200 } catch { $false } }

try {
    $api = (Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 3 | ConvertFrom-Json).api
    if ($api -and $api.usedToday -ge ($api.dailyBudget - 500) -and -not $Force) {
        Write-Host "Fyers calls used today: $($api.usedToday) of $($api.dailyBudget). A restart now cannot re-download"
        Write-Host "today's history, so the option views would stay partial until tomorrow. Restart after midnight,"
        Write-Host 'or run again with -Force to restart anyway.'
        exit 2
    }
} catch { }

New-Item -ItemType File -Force $flag | Out-Null
Write-Host 'Restart requested; waiting for the app to stop...'
$t0 = Get-Date
while ((Test-Up) -and ((Get-Date) - $t0).TotalSeconds -lt 45) { Start-Sleep -Seconds 1 }
if (Test-Up) {
    Remove-Item $flag -ErrorAction SilentlyContinue
    Write-Host 'The running copy did not react: it is an older version. Restart the PC once, or re-run scripts\install-server.ps1 as administrator.'
    exit 1
}
while (-not (Test-Up) -and ((Get-Date) - $t0).TotalSeconds -lt 150) { Start-Sleep -Seconds 1 }
if (Test-Up) { Write-Host "Back up after $([int]((Get-Date) - $t0).TotalSeconds) s." }
else { Write-Host 'Not back within 2.5 minutes: see backend\runtime\service-err.log'; exit 1 }
