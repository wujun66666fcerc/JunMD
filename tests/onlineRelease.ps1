# Run after publishing, using the exact release build. No installation or downloads to disk.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$app = [Reflection.Assembly]::LoadFrom((Join-Path $root '.build\app\JunMD.exe'))
$updates = $app.GetType('JunMD.Updates', $true)
$version = $app.GetName().Version.ToString(3)
$offer = $updates.GetMethod('Check').Invoke($null, @('', $false))
if (!$offer.official -or $offer.version -ne $version -or $offer.target) { throw 'Expected current official release' }
$flags = [Reflection.BindingFlags]'NonPublic, Static'
$verified = $updates.GetMethod('Verified', $flags).Invoke($null, @())
$bytes = $updates.GetMethod('Download', $flags).Invoke($null, @($version))
$sha = [Security.Cryptography.SHA256]::Create()
try {
    $digest = [BitConverter]::ToString($sha.ComputeHash($bytes)).Replace('-', '').ToLowerInvariant()
} finally { $sha.Dispose() }
$dist = Join-Path $root ([string][char]0x53d1 + [char]0x884c)
$local = (Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $dist "JunMD-Setup-$version-x64.exe")).Hash
if ($digest -ne $verified['sha256'] -or $digest -ne $local) { throw 'Release hash mismatch' }
Write-Output "PASS official feed, pinned signature and GitHub release bytes $version $digest"
