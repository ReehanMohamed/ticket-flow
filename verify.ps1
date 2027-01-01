$ErrorActionPreference = 'Stop'
$binding = docker compose port app 8080
if ($LASTEXITCODE -ne 0 -or $binding -notmatch '^127\.0\.0\.1:\d+$') {
    throw 'Start the local stack with docker compose up -d --build first.'
}
$base = "http://$binding"
for ($i = 1; $i -le 45; $i++) {
    try {
        $page = Invoke-WebRequest "$base/" -UseBasicParsing -TimeoutSec 4
        $response = Invoke-WebRequest "$base/api/v1/events" -UseBasicParsing -TimeoutSec 4
        break
    } catch { $lastFailure = $_.Exception.Message }
    Start-Sleep -Seconds 2
}
if ($i -gt 45) { throw "Check docker compose logs app db. $lastFailure" }
if ($page.Content -notmatch 'id="root"' -or $page.Content -notmatch 'src="(/assets/[^"]+\.js)"') {
    throw 'Missing React root or JavaScript bundle.'
}
$bundle = Invoke-WebRequest "$base$($Matches[1])" -UseBasicParsing -TimeoutSec 5
if (!$bundle.RawContentLength -or $bundle.Headers['Content-Type'] -notmatch 'javascript') {
    throw 'Invalid JavaScript bundle.'
}
if ($response.StatusCode -ne 200 -or $response.Content -notmatch '^\s*\[') {
    throw 'Expected an HTTP 200 JSON array.'
}
$rows = @($response.Content | ConvertFrom-Json | ForEach-Object { $_ })

# Compute availability independently using the unique seat and booking keys.
$sql = @'
SELECT json_agg(event) FROM (
    SELECT e.id, e.title, e.venue, e.starts_at, e.price_lkr,
           (SELECT count(*) FROM seats WHERE event_id = e.id) -
           (SELECT count(*) FROM bookings WHERE event_id = e.id) AS available
    FROM events e
) event;
'@
$json = docker compose exec -T db psql -XAt -v ON_ERROR_STOP=1 -U ticketflow -d ticketflow -c $sql
if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL query failed.' }
$expected = @{}
foreach ($event in (($json -join "`n") | ConvertFrom-Json)) {
    $expected[[string]$event.id] = $event
}
if ($rows.Count -lt 2 -or $rows.Count -ne $expected.Count) { throw 'Unexpected event count.' }
$previous = [DateTimeOffset]::MinValue
foreach ($row in $rows) {
    $id = [string]$row.id
    $event = $expected[$id]
    $start = [DateTimeOffset]$row.startsAt
    if (!$event -or $row.title -cne $event.title -or $row.venue -cne $event.venue -or
        $row.priceLkr -ne $event.price_lkr -or $row.available -ne $event.available -or
        $start -ne [DateTimeOffset]$event.starts_at -or $start -lt $previous) {
        throw "Event $id is out of order or differs from PostgreSQL."
    }
    $expected.Remove($id)
    $previous = $start
}
$seats = Invoke-RestMethod "$base/api/v1/events/$($rows[0].id)/seats" -TimeoutSec 5
if (@($seats | Where-Object { $_.available }).Count -ne $rows[0].available) {
    throw 'Seat availability differs from the event summary.'
}
foreach ($route in 'auth/me','bookings/me','admin/stats') {
    try {
        Invoke-WebRequest "$base/api/v1/$route" -UseBasicParsing -TimeoutSec 5 | Out-Null
        throw "Anonymous access allowed for $route"
    } catch {
        if ([int]$_.Exception.Response.StatusCode -ne 401) { throw }
    }
}
$rows | Format-Table
Write-Host "PASS - UI shell, JavaScript, events, seats and anonymous 401 checks at $base"
