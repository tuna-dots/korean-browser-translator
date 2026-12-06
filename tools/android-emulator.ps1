$ErrorActionPreference='Stop'
$projectRoot=Split-Path $PSScriptRoot -Parent
$avdRoot=Join-Path $projectRoot '.android-tools\avd'
$device=Join-Path $avdRoot 'screen-translator-test.avd'
New-Item -ItemType Directory -Force -Path $device | Out-Null
$sdk=Join-Path $env:LOCALAPPDATA 'Android\Sdk'
$source=Join-Path $env:USERPROFILE '.android\avd\Medium_Phone.avd\config.ini'
$config=Get-Content -LiteralPath $source -Raw
$config=$config -replace 'AvdId=.*','AvdId=screen-translator-test' -replace 'avd.ini.displayname=.*','avd.ini.displayname=Screen Translator Test' -replace 'disk.dataPartition.size=.*','disk.dataPartition.size=2G' -replace 'hw.ramSize=.*','hw.ramSize=2048' -replace 'fastboot.forceFastBoot=.*','fastboot.forceFastBoot=no' -replace 'fastboot.forceColdBoot=.*','fastboot.forceColdBoot=yes'
$config=[regex]::Replace($config,'(?m)^image.sysdir.1=(.+)$',{param($match) 'image.sysdir.1='+(Join-Path $sdk $match.Groups[1].Value.Trim())})
[IO.File]::WriteAllText((Join-Path $device 'config.ini'),$config,[Text.UTF8Encoding]::new($false))
[IO.File]::WriteAllText((Join-Path $avdRoot 'screen-translator-test.ini'),"avd.ini.encoding=UTF-8`npath=$device`ntarget=android-37`n",[Text.UTF8Encoding]::new($false))
$env:ANDROID_AVD_HOME=$avdRoot
$env:ANDROID_HOME=$sdk
$process=Start-Process -FilePath (Join-Path $sdk 'emulator\emulator.exe') -ArgumentList '-avd','screen-translator-test','-port','5580','-no-window','-no-audio','-no-snapshot','-gpu','swiftshader','-no-boot-anim' -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $avdRoot 'emulator.stdout.log') -RedirectStandardError (Join-Path $avdRoot 'emulator.stderr.log')
$process.Id | Set-Content -LiteralPath (Join-Path $avdRoot 'emulator.pid')
"STARTED=$($process.Id) SERIAL=emulator-5580"
