# Keeps the X-Ray backend running on this PC: starts it, and starts it again 10 s after it stops.
# Run at boot by the "X-Ray server" scheduled task (see scripts\install-server.ps1); no window opens.
$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $PSScriptRoot
$backend = Join-Path $root 'backend'
$python = Join-Path $backend '.venv\Scripts\python.exe'
$runtime = Join-Path $backend 'runtime'
$log = Join-Path $runtime 'service.log'
New-Item -ItemType Directory -Force $runtime | Out-Null

function Test-Serving {
    $c = New-Object Net.Sockets.TcpClient
    try { $c.Connect('127.0.0.1', 8000); $true } catch { $false } finally { $c.Dispose() }
}

while ($true) {
    # a copy is already serving (for example one left from before this keeper started): just watch it
    if (Test-Serving) { Start-Sleep -Seconds 15; continue }
    Add-Content -Path $log -Value "$(Get-Date -Format s) starting the backend"
    $p = Start-Process -FilePath $python -ArgumentList 'run.py' -WorkingDirectory $backend -NoNewWindow -PassThru `
        -RedirectStandardOutput (Join-Path $runtime 'service-out.log') -RedirectStandardError (Join-Path $runtime 'service-err.log')
    $null = $p.Handle          # keep the handle so the exit code can be read afterwards
    $p.WaitForExit()
    Add-Content -Path $log -Value "$(Get-Date -Format s) backend stopped (exit $($p.ExitCode)); restarting in 10 s"
    Start-Sleep -Seconds 10
}
