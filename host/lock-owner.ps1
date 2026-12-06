$ErrorActionPreference = 'Stop'
$lock = [Console]::In.ReadToEnd() | ConvertFrom-Json
$owner = Get-Process -Id ([int]$lock.owner) -ErrorAction SilentlyContinue
$active = $false
if ($owner -and $owner.ProcessName -eq 'node') {
    try {
        $startedAt = ([DateTimeOffset]$owner.StartTime).ToUnixTimeMilliseconds()
        $active = $startedAt -le $lock.writtenAt
    } catch {
        # If the Node process cannot be inspected, preserve its lock.
        $active = $true
    }
}
[Console]::Write((@{ active = $active } | ConvertTo-Json -Compress))
