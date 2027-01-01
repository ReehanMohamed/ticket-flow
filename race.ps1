$ErrorActionPreference = "Stop"
$project = "tfrace" + [guid]::NewGuid().ToString("N")
$opts = @("compose","-p",$project,"-f","compose.test.yaml")
Push-Location $PSScriptRoot
$previousPassword = $env:RACE_DB_PASSWORD
$previousUserPassword = $env:TF_TEST_PASSWORD
$env:TF_TEST_PASSWORD = [guid]::NewGuid().ToString("N")
$env:RACE_DB_PASSWORD = [guid]::NewGuid().ToString("N")
try {
    docker @opts up -d app
    if ($LASTEXITCODE -ne 0) { throw "Test startup failed. Build ticketflow-app first." }
    docker @opts run --rm --no-deps -e TF_TEST_PASSWORD check
    if ($LASTEXITCODE -ne 0) {
        docker @opts logs --tail 50 app
        throw "HTTP test failed"
    }
    $count = docker @opts exec -T db psql -U demo -d test -Atc "SELECT count(*) FROM bookings;"
    if ($LASTEXITCODE -ne 0 -or "$count".Trim() -ne "1") { throw "Unexpected booking count: $count" }
    Write-Host "PASS - PostgreSQL contains exactly one booking"
    $hashes = docker @opts exec -T db psql -U demo -d test -Atc 'SELECT count(*) FROM accounts WHERE length(password_hash)=60 AND password_hash LIKE ''$2a$11$%'';'
    if ($LASTEXITCODE -ne 0 -or "$hashes".Trim() -ne "2") { throw "Unexpected BCrypt storage" }
    Write-Host "PASS - two BCrypt hashes with cost 11"
    docker @opts exec -T db psql -U demo -d test -c "UPDATE accounts SET role='ADMIN' WHERE email='first@example.invalid';"
    if ($LASTEXITCODE -ne 0) { throw "Test admin setup failed" }
    docker @opts run --rm --no-deps -e TF_TEST_PASSWORD check node /race.mjs admin
    if ($LASTEXITCODE -ne 0) { throw "Admin access check failed" }
} finally {
    docker @opts down
    $env:RACE_DB_PASSWORD = $previousPassword
    $env:TF_TEST_PASSWORD = $previousUserPassword
    Pop-Location
}
