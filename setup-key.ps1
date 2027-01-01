$ErrorActionPreference = 'Stop'
$path = Join-Path $PSScriptRoot '.env'
$content = if (Test-Path -LiteralPath $path) { [IO.File]::ReadAllText($path) } else { '' }
$keys = [regex]::Matches($content, '(?m)^[ \t]*(?:export[ \t]+)?JWT_SECRET_B64[ \t]*=([^\r\n]*)')
if ($keys.Count -gt 1) { throw 'Multiple JWT_SECRET_B64 entries. Keep a single valid key.' }
if ($keys.Count -eq 1) {
    $value = ($keys[0].Groups[1].Value -replace '\s+#.*$', '').Trim().Trim('"',"'")
    if ($value -notmatch '^[A-Za-z0-9+/]+={0,2}$' -or $value.Length % 4 -ne 0 -or
        [Convert]::FromBase64String($value).Length -lt 32) {
        throw 'Invalid JWT_SECRET_B64. Supply a Base64 key of at least 32 bytes. No values changed.'
    }
    Write-Host 'Existing JWT signing key preserved.'
    return
}
$bytes = New-Object byte[] 32
$rng = [Security.Cryptography.RandomNumberGenerator]::Create()
try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
$newline = [Environment]::NewLine
$prefix = if ($content -and !$content.EndsWith("`n")) { $newline } else { '' }
[IO.File]::AppendAllText($path, $prefix + 'JWT_SECRET_B64=' + [Convert]::ToBase64String($bytes) + $newline,
    [Text.UTF8Encoding]::new($false))
Write-Host 'JWT signing key added to .env.'
