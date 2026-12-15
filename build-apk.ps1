# Rebuilds HoldMyStock as a signed release Android APK on Windows using the same
# keystore and monotonic versionCode scale as GitHub Actions (so updates always keep data).
# Run from project root: .\build-apk.ps1
param(
    [int]$BuildNumber = [int]((Get-Date).ToUniversalTime() - [datetime]'2026-01-01').TotalMinutes
)

$ErrorActionPreference = 'Continue'
Set-Location $PSScriptRoot

$env:JAVA_HOME = if ($env:JAVA_HOME) { $env:JAVA_HOME } else { 'C:\Program Files\Java\jdk-21' }
$env:ANDROID_HOME = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { "$env:LOCALAPPDATA\Android\Sdk" }
$env:Path = "$env:JAVA_HOME\bin;$env:Path"
$env:BUILD_NUMBER = "$BuildNumber"
$env:BUILD_LABEL = "pc"

function Stop-Build([string]$step) {
    Write-Host "`nBuild failed during: $step" -ForegroundColor Red
    exit 1
}

npm run typecheck
if ($LASTEXITCODE -ne 0) { Stop-Build 'typecheck' }

npm test
if ($LASTEXITCODE -ne 0) { Stop-Build 'unit tests' }

npx expo prebuild --platform android --clean --no-install
if ($LASTEXITCODE -ne 0) { Stop-Build 'expo prebuild' }

Push-Location android
.\gradlew.bat assembleRelease --no-daemon
$gradleExit = $LASTEXITCODE
Pop-Location
if ($gradleExit -ne 0) { Stop-Build 'gradle assembleRelease' }

$apk = 'android\app\build\outputs\apk\release\app-release.apk'
Copy-Item $apk 'HoldMyStock.apk' -Force
Write-Host "`nDone (build $BuildNumber): $(Resolve-Path HoldMyStock.apk)" -ForegroundColor Green
