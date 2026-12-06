$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath($PSScriptRoot)
$expected = Join-Path $root 'native-host.json'
foreach ($view in @([Microsoft.Win32.RegistryView]::Registry32,[Microsoft.Win32.RegistryView]::Registry64)) {
    $hive = [Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::CurrentUser, $view)
    try {
        $parent = $hive.OpenSubKey('Software\Google\Chrome\NativeMessagingHosts', $true)
        if ($null -ne $parent) {
            try { $key = $parent.OpenSubKey('com.local.korean_translator'); $owned = $false
                if ($null -ne $key) { try { $owned = $key.GetValue('') -eq $expected } finally { $key.Dispose() } }
                if ($owned) { $parent.DeleteSubKey('com.local.korean_translator', $false) }
            } finally { $parent.Dispose() }
        }
    } finally { $hive.Dispose() }
}
Write-Host 'Registration removed. Remove the extension in chrome://extensions.'
Write-Host 'Account storage is preserved. Sign out in extension settings before removing the app, or disconnect the app in ChatGPT settings.'
Read-Host 'Press Enter to close' | Out-Null
