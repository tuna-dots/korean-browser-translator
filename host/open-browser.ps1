$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$request = [Console]::In.ReadToEnd() | ConvertFrom-Json
$uri = [Uri]$request.url
if ($uri.Scheme -ne 'https' -or $uri.Host -ne 'auth.openai.com') { throw 'Invalid origin' }
Start-Process -FilePath $uri.AbsoluteUri -WindowStyle Hidden
[Console]::Write('{"opened":true}')
