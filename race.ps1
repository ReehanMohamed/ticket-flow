$ErrorActionPreference = "Stop"
$project = "tfrace" + [guid]::NewGuid().ToString("N")
$opts = @("compose","-p",$project,"-f","compose.test.yaml")
Push-Location $PSScriptRoot
$previousPassword = $env:RACE_DB_PASSWORD
$previousMqPassword = $env:RACE_MQ_PASSWORD
$env:RACE_MQ_PASSWORD = [guid]::NewGuid().ToString("N")
$env:RACE_DB_PASSWORD = [guid]::NewGuid().ToString("N")
function Wait-TicketFlowCheck([string]$marker) {
    $deadline = (Get-Date).AddMinutes(5)
    do {
        $logs = docker logs $check 2>&1
        if ($logs -match $marker) { return }
        if ((docker inspect -f '{{.State.Running}}' $check) -ne 'true') {
            if ((docker logs $check 2>&1) -match $marker) { return }
            break
        }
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
    $paid = docker @opts exec -T db psql -U demo -d test -Atc "SELECT count(*) FROM mock_payments;"
    if ($LASTEXITCODE -ne 0 -or "$paid".Trim() -ne "1") { throw "Unexpected initial receipt count: $paid" }
    Write-Host "PASS - ten simultaneous requests produced exactly one PostgreSQL payment"
    $events = docker @opts exec -T db psql -U demo -d test -Atc "SELECT count(*) FROM ticket_outbox;"
    if ($LASTEXITCODE -ne 0 -or "$events".Trim() -ne '1') { throw 'Expected one ticket event' }
    Write-Host 'PASS - one outbox row for ten concurrent payments'
    $hashes = docker @opts exec -T db psql -U demo -d test -Atc 'SELECT count(*) FROM accounts WHERE length(password_hash)=60 AND password_hash LIKE ''$2a$11$%'';'
    if ($LASTEXITCODE -ne 0 -or "$hashes".Trim() -ne "2") { throw "Unexpected BCrypt storage" }
    Write-Host "PASS - two BCrypt hashes with cost 11"
    docker @opts exec -T db psql -U demo -d test -c "UPDATE accounts SET role='ADMIN' WHERE email='first@example.invalid';"
    if ($LASTEXITCODE -ne 0) { throw "Test admin setup failed" }
    Wait-TicketFlowCheck 'READY for snapshot change'
    docker @opts exec -T rabbitmq rabbitmqctl stop_app
    if ($LASTEXITCODE -ne 0) { throw 'Broker outage setup failed' }
    # Only the isolated database gets a price change and a simulated legacy booking.
    $fixtures = @'
BEGIN;
UPDATE events SET price_lkr=price_lkr+100 WHERE slug='campus-cup';
INSERT INTO bookings(event_id, seat_label, account_id)
SELECT e.id,'A6',a.id FROM events e CROSS JOIN accounts a
WHERE e.slug='campus-cup' AND a.email='second@example.invalid';
COMMIT;
'@
    $fixtures | docker @opts exec -T db psql -v ON_ERROR_STOP=1 -U demo -d test
    if ($LASTEXITCODE -ne 0) { throw "Payment fixture setup failed" }
    Wait-TicketFlowCheck 'READY for broker recovery'
    $pending = docker @opts exec -T db psql -U demo -d test -Atc "SELECT count(*) FROM ticket_outbox WHERE published_at IS NULL AND ticket_pdf IS NULL AND mailed_at IS NULL;"
    if ($LASTEXITCODE -ne 0 -or "$pending".Trim() -ne '3') { throw "Expected three pending tickets, got $pending" }
    docker @opts exec -T rabbitmq rabbitmqctl start_app
    if ($LASTEXITCODE -ne 0) { throw 'Broker recovery failed' }
    Wait-TicketFlowCheck 'READY for Redis outage'
    docker @opts stop redis
    if ($LASTEXITCODE -ne 0) { throw "Test Redis shutdown failed" }
    Wait-TicketFlowCheck 'PASS outage'
    $exitCode = docker wait $check
    if ($LASTEXITCODE -ne 0 -or "$exitCode" -ne "0") { throw "HTTP test failed" }
    $summary = docker @opts exec -T db psql -U demo -d test -Atc "SELECT count(*),count(*) FILTER (WHERE b.price_lkr IS DISTINCT FROM p.amount_lkr OR b.account_id IS DISTINCT FROM p.account_id) FROM mock_payments p JOIN bookings b ON b.id=p.booking_id;"
    if ($LASTEXITCODE -ne 0 -or "$summary".Trim() -ne '4|0') { throw "Unexpected payment summary: $summary" }
    Write-Host "PASS - four paid reservations match their owners and prices, no legacy receipt"
    $completed = docker @opts exec -T db psql -U demo -d test -Atc "SELECT count(DISTINCT ticket_id) FROM ticket_outbox WHERE published_at IS NOT NULL AND mailed_at IS NOT NULL AND octet_length(ticket_pdf)>1000;"
    if ($LASTEXITCODE -ne 0 -or "$completed".Trim() -ne '4') { throw 'Expected four unique completed tickets' }
    Write-Host 'PASS - four unique tickets published, generated and mailed'
} finally {
    if ($check) { docker logs $check }
    docker @opts down
    $env:RACE_DB_PASSWORD = $previousPassword
    $env:RACE_MQ_PASSWORD = $previousMqPassword
    Pop-Location
}
