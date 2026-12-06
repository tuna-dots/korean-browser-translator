$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -AssemblyName System.Security
$request = [Console]::In.ReadToEnd() | ConvertFrom-Json
$entropy = [Text.Encoding]::UTF8.GetBytes('KoreanBrowserTranslator.v1')
if ($request.operation -eq 'protect') {
    $bytes = [Text.Encoding]::UTF8.GetBytes($request.value)
    $result = [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect($bytes, $entropy, [Security.Cryptography.DataProtectionScope]::CurrentUser))
} elseif ($request.operation -eq 'unprotect') {
    $bytes = [Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($request.value), $entropy, [Security.Cryptography.DataProtectionScope]::CurrentUser)
    $result = [Text.Encoding]::UTF8.GetString($bytes)
} else { throw 'Invalid operation' }
[Console]::Write((@{value=$result} | ConvertTo-Json -Compress))
