# Turns this PC into the always-on X-Ray server (run as administrator):
#   - plugged in, Windows never sleeps or hibernates (on battery nothing changes; the screen can still turn off)
#   - a scheduled task starts the backend at boot, before anyone logs in, and keeps it running
#     (scripts\serve-forever.ps1 restarts it 10 s after a crash; the task also re-checks every morning at 08:30)
# Usage:  powershell -ExecutionPolicy Bypass -File scripts\install-server.ps1  [-Uninstall] [-Log <file>]
param([switch]$Uninstall, [string]$Log)

if ($Log) { Start-Transcript -Path $Log -Force | Out-Null }
$ErrorActionPreference = 'Stop'
$task = 'X-Ray server'
$root = Split-Path -Parent $PSScriptRoot
try {
    if ($Uninstall) {
        Unregister-ScheduledTask -TaskName $task -Confirm:$false -ErrorAction SilentlyContinue
        Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -like '*serve-forever.ps1*' } |
            ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
        Get-CimInstance Win32_Process -Filter "Name='python.exe'" | Where-Object { $_.CommandLine -like "*$root\backend\.venv*run.py*" } |
            ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
        powercfg /change standby-timeout-ac 60      # this PC's setting before install: sleep after 60 min
        Write-Host 'Removed the X-Ray server task; sleep after 60 minutes is back.'
        return
    }

    # stop any copy already running (an older task, a keeper or a backend started by hand) so the new task owns it
    Stop-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue
    Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -like '*serve-forever.ps1*' } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    Get-CimInstance Win32_Process -Filter "Name='python.exe'" | Where-Object { $_.CommandLine -like "*$root\backend\.venv*run.py*" } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

    powercfg /change standby-timeout-ac 0
    powercfg /change hibernate-timeout-ac 0
    Write-Host 'Power: plugged in, this PC no longer sleeps or hibernates.'

    $action = New-ScheduledTaskAction -Execute 'powershell.exe' -WorkingDirectory (Join-Path $root 'backend') `
        -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$(Join-Path $root 'scripts\serve-forever.ps1')`""
    $triggers = @((New-ScheduledTaskTrigger -AtStartup), (New-ScheduledTaskTrigger -Daily -At '08:30'))
    # S4U: runs as this user at boot without a stored password (no access to network shares; internet works)
    $principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType S4U -RunLevel Limited
    $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
        -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew
    Register-ScheduledTask -TaskName $task -Action $action -Trigger $triggers -Principal $principal -Settings $settings `
        -Description 'Keeps the F&O X-Ray backend running (scripts\serve-forever.ps1).' -Force | Out-Null
    Start-ScheduledTask -TaskName $task
    Write-Host "Task '$task' registered and started."

    $ok = $false
    for ($i = 0; $i -lt 60 -and -not $ok; $i++) {
        Start-Sleep -Seconds 1
        try { $ok = (Invoke-WebRequest -Uri 'http://127.0.0.1:8000/api/status' -UseBasicParsing -TimeoutSec 3).StatusCode -eq 200 } catch {}
    }
    if ($ok) { Write-Host 'The app is answering on http://127.0.0.1:8000' } else { Write-Host 'The app did not answer within 60 s: see backend\runtime\service-err.log' }
} finally {
    if ($Log) { Stop-Transcript | Out-Null }
}
