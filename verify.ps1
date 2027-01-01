$ErrorActionPreference = 'Stop'
$port = 8080
if (Test-Path .env) {
    foreach ($line in Get-Content .env) {
        if ($line -match '^APP_PORT=(\d+)$') { $port = $Matches[1] }
    }
}
$base = "http://127.0.0.1:$port"
for ($i = 1; $i -le 45; $i++) {
    try {
        $page = Invoke-WebRequest "$base/" -UseBasicParsing -TimeoutSec 4
        $rows = Invoke-RestMethod "$base/api/v1/events" -TimeoutSec 4
        if ($page.Content -match 'id="root"' -and $rows.Count -ge 2 -and
            $rows[0].title -and $null -ne $rows[0].available) {
            $rows | Format-Table
            Write-Host "PASS - UI shell and event API at $base"
            return
        }
    } catch { $lastFailure = $_.Exception.Message }
    Start-Sleep -Seconds 2
}
throw "Check docker compose logs app db. $lastFailure"
