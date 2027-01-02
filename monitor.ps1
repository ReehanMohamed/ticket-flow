param([switch]$SkipBuild, [switch]$SkipLoad, [switch]$SkipFailure)
$ErrorActionPreference = 'Stop'
$compose = @('compose','-f','compose.yaml','-f','compose.monitor.yaml')
$prom = 'http://127.0.0.1:9090'
$grafana = 'http://127.0.0.1:3000'
$base = 'http://127.0.0.1:8081'

function Initialize-GrafanaPassword {
    $path = Join-Path $PSScriptRoot '.env'
    $content = [IO.File]::ReadAllText($path)
    if ($content -match '(?m)^\s*(?:export\s+)?GRAFANA_PASSWORD\s*=') { return }
    $bytes = New-Object byte[] 32
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    $newline = [Environment]::NewLine
    $prefix = if ($content -and !$content.EndsWith("`n")) { $newline } else { '' }
    [IO.File]::AppendAllText($path, $prefix + 'GRAFANA_PASSWORD=' +
        [Convert]::ToBase64String($bytes) + $newline, [Text.UTF8Encoding]::new($false))
    Write-Host 'Added a generated Grafana password to the ignored .env file.'
}

function Invoke-Stack {
    docker @compose @args
    if ($LASTEXITCODE -ne 0) { throw "Compose command failed: $($args[0])" }
}

function Wait-Check([string]$Label, [scriptblock]$Probe, [int]$Seconds=180) {
    $deadline = (Get-Date).AddSeconds($Seconds)
    do {
        try {
            if (& $Probe) { Write-Host "PASS $Label"; return }
        } catch { Write-Verbose "Waiting for $Label" }
        Start-Sleep -Seconds 2
    } while ((Get-Date) -lt $deadline)
    throw "Timed out waiting for $Label"
}

function Get-Samples([string]$Query) {
    $encoded = [uri]::EscapeDataString($Query)
    $result = Invoke-RestMethod -TimeoutSec 10 -Uri "$prom/api/v1/query?query=$encoded"
    if ($result.status -ne 'success') { throw 'Prometheus query failed' }
    $result.data.result
}

function Test-Targets {
    $targets = (Invoke-RestMethod -TimeoutSec 10 "$prom/api/v1/targets?state=active").data.activeTargets
    foreach ($url in @('app:9091/actuator/prometheus','app2:9091/actuator/prometheus',
            'app3:9091/actuator/prometheus','rabbitmq:15692/metrics/per-object','kafka-exporter:9308/metrics')) {
        if (!($targets | Where-Object { $_.scrapeUrl -eq "http://$url" -and $_.health -eq 'up' })) { return $false }
    }
    return $true
}

function Test-BackendAlert([string]$State) {
    $alerts = (Invoke-RestMethod -TimeoutSec 5 "$prom/api/v1/alerts").data.alerts
    $active = @($alerts | Where-Object { $_.labels.alertname -eq 'BackendUnreachable' -and $_.labels.replica -eq 'app2' })
    if ($State -eq 'resolved') { return $active.Count -eq 0 -and (Test-Targets) }
    return $active.Count -eq 1 -and $active[0].state -eq $State
}

function Invoke-TestTraffic {
    # Anonymous invalid requests cannot reserve seats or create payments.
    foreach ($iteration in 1..3) {
        $null = Invoke-RestMethod -TimeoutSec 30 "$base/api/v1/events"
        foreach ($path in 'bookings','payments') {
            try {
                $null = Invoke-WebRequest -UseBasicParsing -Uri "$base/api/v1/$path" -Method Post -TimeoutSec 30 `
                    -Headers @{'X-TicketFlow'='ticketflow'; 'Idempotency-Key'=[guid]::NewGuid().ToString()} `
                    -ContentType 'application/json' -Body '{}'
                throw "Unexpected anonymous $path success"
            } catch {
                if ([int]$_.Exception.Response.StatusCode -notin 400,401) { throw }
            }
        }
    }
}

function Test-Grafana {
    # Read the effective password in memory only. Never print the Compose configuration.
    $config = Invoke-Stack config --format json | ConvertFrom-Json
    $password = $config.services.grafana.environment.GF_SECURITY_ADMIN_PASSWORD
    $basic = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes("admin:$password"))
    $headers = @{Authorization="Basic $basic"}
    Wait-Check 'Grafana datasource connectivity' {
        (Invoke-RestMethod "$grafana/api/datasources/uid/tf-prometheus/health" -Headers $headers -TimeoutSec 8).status -eq 'OK'
    }
    Wait-Check 'TicketFlow Operations provisioning' {
        $board = (Invoke-RestMethod "$grafana/api/dashboards/uid/ticketflow-operations" -Headers $headers -TimeoutSec 8).dashboard
        $board.title -eq 'TicketFlow Operations' -and $board.panels.Count -eq 16 -and $board.refresh -eq '5s'
    }
}

function Test-Panels {
    $board = Get-Content -Raw -LiteralPath "$PSScriptRoot/monitoring/operations.json" | ConvertFrom-Json
    foreach ($panel in $board.panels) {
        foreach ($target in $panel.targets) {
            $values = @(Get-Samples $target.expr | Where-Object { $_.value[1] -notin 'NaN','+Inf','-Inf' })
            if (!$values.Count) { throw "No data for $($panel.title) / $($target.legendFormat)" }
        }
        Write-Host "PASS $($panel.title)"
    }
}

Push-Location $PSScriptRoot
try {
    Initialize-GrafanaPassword
    Invoke-Stack config --quiet
    if (!$SkipBuild) { Invoke-Stack build app }
    Invoke-Stack up -d --no-build --wait
    Invoke-Stack exec -T nginx nginx -t
    Invoke-Stack exec -T nginx nginx -s reload
    Invoke-Stack exec -T prometheus promtool check config /etc/prometheus/prometheus.yml
    Invoke-Stack exec -T prometheus promtool check rules /etc/prometheus/rules.yml
    # The RabbitMQ 4 image normally includes this plugin. Re-enable it on older installations.
    if (!(docker @compose exec -T nginx wget -qO- http://rabbitmq:15692/metrics/per-object |
          Select-String '^rabbitmq_queue_messages_ready\{' -Quiet)) {
        Invoke-Stack exec -T rabbitmq rabbitmq-plugins enable rabbitmq_prometheus
    }
    Wait-Check 'all five scrape targets' { Test-Targets }
    Test-Grafana
    $rules = (Invoke-RestMethod "$prom/api/v1/rules").data.groups | Where-Object name -eq 'ticketflow'
    if ($rules.rules.Count -ne 5) { throw 'Expected five TicketFlow alert rules' }
    foreach ($endpoint in 'health','prometheus') {
        try {
            $null = Invoke-WebRequest -UseBasicParsing "$base/actuator/$endpoint"
            throw 'Actuator exposed through the application port'
        } catch { if ([int]$_.Exception.Response.StatusCode -ne 404) { throw } }
    }
    Invoke-TestTraffic
    Start-Sleep -Seconds 7
    if (!$SkipLoad) { Invoke-Stack --profile load run --rm --no-deps k6 }
    Invoke-TestTraffic
    Start-Sleep -Seconds 8
    Test-Panels
    if (!$SkipFailure) {
        try {
            Invoke-Stack stop --timeout 5 app2
            Wait-Check 'app2 alert pending' { Test-BackendAlert 'pending' } 45
            Wait-Check 'app2 alert firing' { Test-BackendAlert 'firing' } 90
            $null = Invoke-RestMethod -TimeoutSec 15 "$base/api/v1/events"
        } finally {
            Invoke-Stack start app2
        }
        Wait-Check 'app2 recovered and alert resolved' { Test-BackendAlert 'resolved' } 300
    }
    Write-Host "Dashboard $grafana/d/ticketflow-operations"
    Write-Host "Alerts $prom/alerts"
} finally { Pop-Location }
