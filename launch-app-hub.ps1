param(
    [switch]$StartAll,
    [switch]$NoBrowser,
    [int]$Port = 8088
)

$ErrorActionPreference = 'Stop'
$HubDir = 'F:\App-Hub'
$ServerScript = Join-Path $HubDir 'server.js'
$HealthUrl = "http://127.0.0.1:$Port/health"
$HubUrl = "http://localhost:$Port/"

function Test-HubReady {
    try {
        $resp = Invoke-WebRequest -Uri $HealthUrl -UseBasicParsing -TimeoutSec 1
        return ($resp.StatusCode -eq 200)
    } catch {
        return $false
    }
}

if (-not (Test-HubReady)) {
    $nodeCmd = Get-Command node.exe -ErrorAction SilentlyContinue
    $nodePath = if ($nodeCmd) { $nodeCmd.Source } else { 'C:\Users\conno\AppData\Local\Programs\nodejs\node.exe' }
    if (-not (Test-Path $nodePath)) {
        throw "Node.js executable not found at $nodePath"
    }

    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $nodePath
    $psi.Arguments = "`"$ServerScript`""
    $psi.WorkingDirectory = $HubDir
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.WindowStyle = [System.Diagnostics.ProcessWindowStyle]::Hidden
    $psi.EnvironmentVariables['PORT'] = "$Port"
    $psi.EnvironmentVariables['HOST'] = '127.0.0.1'
    $psi.EnvironmentVariables['SCAN_ROOT'] = 'F:\'

    [void][System.Diagnostics.Process]::Start($psi)

    $deadline = (Get-Date).AddSeconds(12)
    while ((Get-Date) -lt $deadline) {
        if (Test-HubReady) { break }
        Start-Sleep -Milliseconds 200
    }
}

if (Test-HubReady) {
    try {
        Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/discover" -Method Post -ContentType 'application/json' -Body '{"addNew":true}' -TimeoutSec 4 | Out-Null
    } catch { }

    if ($StartAll) {
        try {
            Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/apps/start-all" -Method Post -TimeoutSec 10 | Out-Null
        } catch { }
    }

    if (-not $NoBrowser) {
        Start-Process $HubUrl
    }
}
