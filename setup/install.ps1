param([switch]$NoPrompt)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath($PSScriptRoot)
$id = (Get-Content -LiteralPath (Join-Path $root 'extension-id.txt') -Raw).Trim()
if ($id -notmatch '^[a-p]{32}$') { throw 'Invalid extension ID' }
$exe = Join-Path $root 'KoreanTranslatorHost.exe'
if (-not (Test-Path -LiteralPath $exe)) { throw 'Native host executable missing' }
$manifestPath = Join-Path $root 'native-host.json'
$manifest = @{name='com.local.korean_translator';description='Korean Browser Translator';path=$exe;type='stdio';allowed_origins=@("chrome-extension://$id/")}
[IO.File]::WriteAllText($manifestPath, ($manifest | ConvertTo-Json -Depth 4), (New-Object Text.UTF8Encoding($false)))
$dataFolder = Join-Path $env:LOCALAPPDATA 'KoreanBrowserTranslator'
New-Item -ItemType Directory -Path $dataFolder -Force | Out-Null
$identity = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$acl = New-Object Security.AccessControl.DirectorySecurity
$acl.SetAccessRuleProtection($true, $false)
$acl.SetOwner([Security.Principal.WindowsIdentity]::GetCurrent().User)
$rule = New-Object Security.AccessControl.FileSystemAccessRule($identity, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow')
$acl.AddAccessRule($rule)
Set-Acl -LiteralPath $dataFolder -AclObject $acl
# Register only for this Windows user, in both views so an old 32-bit entry cannot shadow this installation.
foreach ($view in @([Microsoft.Win32.RegistryView]::Registry32,[Microsoft.Win32.RegistryView]::Registry64)) {
    $hive = [Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::CurrentUser, $view)
    try { $key = $hive.CreateSubKey('Software\Google\Chrome\NativeMessagingHosts\com.local.korean_translator'); try { $key.SetValue('', $manifestPath, [Microsoft.Win32.RegistryValueKind]::String) } finally { $key.Dispose() } } finally { $hive.Dispose() }
}
Write-Host 'Local translator host registered for the current user.'
Write-Host "Extension folder: $(Join-Path $root 'extension')"
Write-Host "Expected extension ID: $id"
Write-Host 'Open chrome://extensions, enable Developer mode, then Load unpacked and choose the extension folder.'
Write-Host 'Open extension settings, connect ChatGPT, select a model and start translation.'
if (-not $NoPrompt) { Read-Host 'Press Enter to close' | Out-Null }
