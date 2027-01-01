$ErrorActionPreference = "Stop"
$project = "tfrace" + [guid]::NewGuid().ToString("N")
$opts = @("compose","-p",$project,"-f","compose.test.yaml")
Push-Location $PSScriptRoot
$previousPassword = $env:RACE_DB_PASSWORD
$env:RACE_DB_PASSWORD = [guid]::NewGuid().ToString("N")
function Wait-TicketFlowCheck([string]$marker) {
    $deadline = (Get-Date).AddMinutes(3)
    do {
        $logs = docker logs $check 2>&1
        if ($logs -match $marker) { return }
        if ((docker inspect -f '{{.State.Running}}' $check) -ne 'true') { break }
        Start-Sleep -Seconds 1
    } while ((Get-Date) -lt $deadline)
    throw "HTTP test stopped before $marker"
}
$check = $null
try {
    docker @opts up -d app
    if ($LASTEXITCODE -ne 0) { throw "Test startup failed. Build ticketflow-app first." }
    docker @opts up -d --no-deps check
    if ($LASTEXITCODE -ne 0) { throw "HTTP test startup failed" }
    $check = docker @opts ps -aq check
    Wait-TicketFlowCheck 'READY for promotion'
    $count = docker @opts exec -T db psql -U demo -d test -Atc "SELECT count(*) FROM bookings;"
    if ($LASTEXITCODE -ne 0 -or "$count".Trim() -ne "1") { throw "Unexpected booking count: $count" }
    Write-Host "PASS - PostgreSQL contains exactly one booking"
    $hashes = docker @opts exec -T db psql -U demo -d test -Atc 'SELECT count(*) FROM accounts WHERE length(password_hash)=60 AND password_hash LIKE ''$2a$11$%'';'
    if ($LASTEXITCODE -ne 0 -or "$hashes".Trim() -ne "2") { throw "Unexpected BCrypt storage" }
    Write-Host "PASS - two BCrypt hashes with cost 11"
    docker @opts exec -T db psql -U demo -d test -c "UPDATE accounts SET role='ADMIN' WHERE email='first@example.invalid';"
    if ($LASTEXITCODE -ne 0) { throw "Test admin setup failed" }
    Wait-TicketFlowCheck 'READY for Redis outage'
    docker @opts stop redis
    if ($LASTEXITCODE -ne 0) { throw "Test Redis shutdown failed" }
    Wait-TicketFlowCheck 'PASS outage'
    $exitCode = docker wait $check
    if ($LASTEXITCODE -ne 0 -or "$exitCode" -ne "0") { throw "HTTP test failed" }
} finally {
    if ($check) { docker logs $check }
    docker @opts down
    $env:RACE_DB_PASSWORD = $previousPassword
    Pop-Location
}
