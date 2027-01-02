param([string]$Origin = 'https://ticketflow-assets.reehanmhd9.workers.dev')
$ErrorActionPreference = 'Stop'
$pages = '\Ahttps://(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.){1,2}pages\.dev/?\z'
$worker = '\Ahttps://ticketflow-assets\.reehanmhd9\.workers\.dev/?\z'
if ($Origin -notmatch $pages -and $Origin -notmatch $worker) {
    throw 'Expected an HTTPS Pages origin or the TicketFlow asset Worker.'
}
$failures = @()
foreach ($name in 'cricket','technology') {
    $hash = (Get-FileHash -LiteralPath "$PSScriptRoot/frontend/$name.svg" -Algorithm SHA256).Hash.ToLowerInvariant()
    $filename = "$name-$hash.svg"
    $url = $Origin.TrimEnd('/') + '/' + $filename
    $timer = [Diagnostics.Stopwatch]::StartNew()
    try {
        $response = Invoke-WebRequest -Uri $url -UseBasicParsing -MaximumRedirection 0 -TimeoutSec 30
    } catch {
        $failures += $filename
        Write-Warning "GET $url failed. $($_.Exception.Message)"
        continue
    }
    $timer.Stop()
    $sha = [Security.Cryptography.SHA256]::Create()
    try {
        $stream = $response.RawContentStream
        $stream.Position = 0
        $actual = [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-','')
    } finally { $sha.Dispose() }
    $cache = $response.Headers['Cache-Control'] -join ','
    $status = $response.Headers['CF-Cache-Status'] -join ','
    if (!$status) { $status = 'Unavailable' }
    [pscustomobject]@{Poster=$name; URL=$url; HTTP=$response.StatusCode; Milliseconds=$timer.ElapsedMilliseconds;
        HashMatches=($actual -eq $hash); CacheControl=$cache; CFCacheStatus=$status}
    if ($response.StatusCode -ne 200 -or $actual -ne $hash -or
        ($response.Headers['Content-Type'] -join ',') -notmatch '^image/svg\+xml' -or
        $cache -notmatch '\bpublic\b' -or $cache -notmatch '\bmax-age=31536000\b' -or
        $cache -notmatch '\bimmutable\b' -or $cache -match 'no-store|no-cache|private') {
        $failures += $filename
    }
}
if ($failures) { throw "CDN verification failed for $($failures -join ', ')" }
