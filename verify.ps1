param([switch]$Benchmark, [switch]$CacheBenchmark)

$ErrorActionPreference = 'Stop'
$binding = docker compose port nginx 80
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
foreach ($route in 'auth/me','bookings/me','payments/me','payments/1/ticket','payments/1/qr','admin/stats','admin/analytics') {
    try {
        Invoke-WebRequest "$base/api/v1/$route" -UseBasicParsing -TimeoutSec 5 | Out-Null
        throw "Anonymous access allowed for $route"
    } catch {
        if ([int]$_.Exception.Response.StatusCode -ne 401) { throw }
    }
}
$rows | Format-Table
Write-Host "PASS - UI shell, JavaScript, events, seats and anonymous 401 checks at $base"

if ($CacheBenchmark) {
    Add-Type -AssemblyName System.Net.Http
    $client = [System.Net.Http.HttpClient]::new()
    $client.Timeout = [TimeSpan]::FromSeconds(10)
    $times = @{ MISS = @(); HIT = @() }
    try {
        for ($pair = 0; $pair -le 7; $pair++) {
            # Invalidation is outside the timer. Leave every other Redis key alone.
            docker compose exec -T redis redis-cli DEL tf:catalog:v1 | Out-Null
            if ($LASTEXITCODE -ne 0) { throw 'Catalog deletion failed.' }
            foreach ($expectedStatus in 'MISS','HIT') {
                $timer = [System.Diagnostics.Stopwatch]::StartNew()
                $reply = $client.GetAsync("$base/api/v1/events").GetAwaiter().GetResult()
                $timer.Stop()
                try {
                    $null = $reply.EnsureSuccessStatusCode()
                    $actual = $reply.Headers.GetValues('X-Cache') -join ','
                    if ($actual -ne $expectedStatus) {
                        throw "Pair $pair expected $expectedStatus but received $actual. Check for concurrent catalog requests."
                    }
                    if ($pair -gt 0) { $times[$actual] += $timer.Elapsed.TotalMilliseconds }
                } finally { $reply.Dispose() }
            }
        }
    } finally { $client.Dispose() }
    $miss = ($times.MISS | Sort-Object)[3]
    $hit = ($times.HIT | Sort-Object)[3]
    if ($hit -le 0) { throw 'Cannot compare a zero-duration HIT.' }
    0..6 | ForEach-Object {
        [pscustomobject]@{ Pair = $_ + 1; 'MISS ms' = '{0:F3}' -f $times.MISS[$_]; 'HIT ms' = '{0:F3}' -f $times.HIT[$_] }
    } | Format-Table -AutoSize | Out-Host
    Write-Host ('Median HTTP latency: MISS {0:F3} ms | HIT {1:F3} ms | Speedup {2:F2}x' -f $miss,$hit,($miss/$hit))
}

if (!$Benchmark) { return }

# One psql connection keeps both runs on the same temporary data and statistics.
$benchmarkSql = @'
BEGIN;
CREATE TEMP TABLE history_bench (
    LIKE public.bookings INCLUDING DEFAULTS INCLUDING IDENTITY,
    PRIMARY KEY (id),
    UNIQUE (event_id, seat_label)
) ON COMMIT DROP;

-- Interleave accounts so each user's history spans the full table.
INSERT INTO pg_temp.history_bench (account_id, event_id, seat_label)
SELECT 1 + (n-1) % 1000, 1 + (n-1) / 1000, 'A' || (1 + (n-1) % 1000)
FROM generate_series(1, 100000) AS series(n);
ANALYZE pg_temp.history_bench;

CREATE TEMP TABLE history_samples (
    indexed boolean, run integer, elapsed_ms numeric, plan jsonb, index_bytes bigint
) ON COMMIT DROP;

DO $bench$
DECLARE
    history_query CONSTANT text :=
        'SELECT id,event_id,seat_label FROM pg_temp.history_bench WHERE account_id=501 ORDER BY id DESC';
    indexed boolean;
    explanation jsonb;
    index_bytes bigint := 0;
    booking record;
    ordered_rows jsonb;
    baseline jsonb;
BEGIN
    IF (SELECT count(*) FROM pg_temp.history_bench) <> 100000 OR
       (SELECT count(*) FROM (SELECT account_id FROM pg_temp.history_bench
                              GROUP BY account_id HAVING count(*) = 100) AS owners) <> 1000 THEN
        RAISE EXCEPTION 'Expected 1000 accounts with 100 bookings each';
    END IF;

    FOREACH indexed IN ARRAY ARRAY[false,true] LOOP
        IF indexed THEN
            CREATE INDEX history_bench_owner_idx ON pg_temp.history_bench (account_id, id DESC);
            index_bytes := pg_relation_size('pg_temp.history_bench_owner_idx');
        END IF;
        -- Run zero warms the cache. Only runs 1 through 7 enter the median.
        FOR trial IN 0..7 LOOP
            EXECUTE 'EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ' || history_query INTO explanation;
            IF trial > 0 THEN
                INSERT INTO pg_temp.history_samples
                VALUES (indexed, trial, (explanation->0->>'Execution Time')::numeric,
                        explanation->0->'Plan', index_bytes);
            END IF;
        END LOOP;

        -- EXPLAIN discards query results. Compare every field in returned order separately.
        ordered_rows := '[]'::jsonb;
        FOR booking IN EXECUTE history_query LOOP
            ordered_rows := ordered_rows || jsonb_build_array(to_jsonb(booking));
        END LOOP;
        IF jsonb_array_length(ordered_rows) <> 100 THEN
            RAISE EXCEPTION 'Expected 100 history rows';
        ELSIF NOT indexed THEN
            baseline := ordered_rows;
        ELSIF baseline IS DISTINCT FROM ordered_rows THEN
            RAISE EXCEPTION 'History results differ in content or order';
        END IF;
    END LOOP;
END
$bench$;

SELECT json_agg(s ORDER BY indexed, run) FROM pg_temp.history_samples s;
ROLLBACK;
'@
$output = $benchmarkSql | docker compose exec -T db psql -XqAt -v ON_ERROR_STOP=1 -U ticketflow -d ticketflow
if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL history benchmark failed.' }
$samples = ($output -join "`n") | ConvertFrom-Json
$comparison = foreach ($indexed in $false, $true) {
    $runs = @($samples | Where-Object { $_.indexed -eq $indexed } | Sort-Object elapsed_ms)
    if ($runs.Count -ne 7) { throw 'Expected seven measured runs per configuration.' }
    $median = $runs[3]
    $plan = $median.plan
    $nodes = @()
    while ($plan) {
        $nodes += $plan.'Node Type'
        if (!$plan.Plans) { break }
        $plan = $plan.Plans[0]
    }
    [pscustomobject]@{
        'Owner index' = if ($indexed) { 'With' } else { 'Without' }
        'Runs' = $runs.Count
        'Median ms' = $median.elapsed_ms
        'Index bytes' = $median.index_bytes
        'Plan (root first)' = $nodes -join ' > '
    }
    Write-Host "Owner index=$indexed, measured ms (sorted): $($runs.elapsed_ms -join ', ')"
    Write-Host "Median plan local blocks: $($median.plan.'Local Hit Blocks') hits, $($median.plan.'Local Read Blocks') reads"
    if ($plan.'Index Name') { Write-Host "Scan index: $($plan.'Index Name')" }
}
$before = $comparison[0].'Median ms'
$after = $comparison[1].'Median ms'
if ($before -le 0 -or $after -le 0) { throw 'Cannot compare zero-duration medians.' }
$comparison | Format-Table 'Owner index', Runs, @{Label='Median ms'; Expression={$_.'Median ms'}; FormatString='F3'}, 'Index bytes', 'Plan (root first)' -AutoSize -Wrap | Out-Host
Write-Host ('Speedup: {0:F2}x | Execution time reduction: {1:F2}%' -f ($before/$after), (100 * (1 - $after/$before)))
Write-Host 'PASS - 100,000 bookings, 1,000 users, 100 identical ordered history rows. Temporary data rolled back.'
