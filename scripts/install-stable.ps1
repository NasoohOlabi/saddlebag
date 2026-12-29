param([string]$Serial = $env:ANDROID_SERIAL, [switch]$SkipBuild)

$ErrorActionPreference = 'Stop'
Set-Location (Split-Path -Parent $PSScriptRoot)
$tools = Join-Path $env:ANDROID_HOME 'build-tools\37.0.0'
$keys = Join-Path $HOME '.android\saddlebag-release'
$apk = 'android\app\build\outputs\apk\release\app-release.apk'
$signed = '.private\Saddlebag-stable-arm64.apk'
$package = 'com.nasooholabi.saddlebag.stable'
$fingerprint = '2802bee560301924b849228e09aec59af5b6927c984d62668ee4e32edb44dbe6'
$device = @()
if ($Serial) { $device = @('-s', $Serial) }
& adb @device get-state
if ($LASTEXITCODE) { throw 'Select a connected phone with -Serial.' }
foreach ($file in 'release.p12', 'password.txt') {
  if (!(Test-Path -LiteralPath (Join-Path $keys $file))) { throw "Missing $keys\$file" }
}

$env:SADDLEBAG_RELEASE = '1'
$env:NODE_ENV = 'production'
if (!$SkipBuild) {
  & npm.cmd run build:android -- --arm64
  if ($LASTEXITCODE) { throw 'Android build failed.' }
}
$metadata = & "$tools\aapt.exe" dump badging $apk
if ($LASTEXITCODE -or !($metadata[0].StartsWith("package: name='$package' "))) {
  throw 'Expected the stable application package.'
}
New-Item -ItemType Directory -Force -Path .private | Out-Null
& "$tools\apksigner.bat" sign --ks "$keys\release.p12" --ks-key-alias saddlebag --ks-pass "file:$keys\password.txt" --out $signed $apk
if ($LASTEXITCODE) { throw 'Stable signing failed.' }
$cert = & "$tools\apksigner.bat" verify --print-certs $signed
if ($LASTEXITCODE -or !($cert -match "certificate SHA-256 digest: $fingerprint$")) {
  throw 'Stable signature verification failed.'
}
& adb @device install -r --user 0 $signed
if ($LASTEXITCODE) { throw 'Stable update failed. Keep the existing installation and data.' }
& adb @device shell am start -W -n "$package/.MainActivity"
if ($LASTEXITCODE) { throw 'Could not launch Saddlebag.' }
