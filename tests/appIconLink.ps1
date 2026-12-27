param([string]$Directory)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path '.build/qa').Path
if ($env:JUNMD_QA_BATCH -cmatch '^run-[a-zA-Z0-9]{6}/[0-9]+$') {
    $root = (Resolve-Path -LiteralPath (Join-Path $root $env:JUNMD_QA_BATCH)).Path
}
$folder = (Resolve-Path -LiteralPath $Directory).Path
if ((Split-Path $folder -Parent) -ne $root -or (Split-Path $folder -Leaf) -notmatch '^icon-[a-zA-Z0-9]{6}$') {
    throw 'Expected an isolated icon test directory'
}
$exe = (Resolve-Path '.build/app/JunMD.exe').Path
$id = Get-Content -Raw -LiteralPath (Join-Path $folder 'app-icon.id')
if($id -notmatch '^[0-9A-F]{16}$'){throw 'Unexpected icon id'}
$icon = [IO.Path]::Combine($folder,'app-icon-'+$id+'.ico')
$path = Join-Path $folder 'JunMD.lnk'
$shell = New-Object -ComObject WScript.Shell
$method = [Reflection.Assembly]::LoadFrom($exe).GetType('JunMD.AppIcon',$true).GetMethod('UpdateLink',[Reflection.BindingFlags]'Static, NonPublic')
$shortcut = $shell.CreateShortcut($path)
$shortcut.TargetPath = $exe
$shortcut.Arguments = 'sample'
$shortcut.WorkingDirectory = $folder
$shortcut.Save()
$method.Invoke($null,[string[]]@($path,$exe,$icon))
$shortcut = $shell.CreateShortcut($path)
if (($shortcut.IconLocation -split ',')[0] -ne $icon -or $shortcut.TargetPath -ne $exe -or
    $shortcut.Arguments -ne 'sample' -or $shortcut.WorkingDirectory -ne $folder) {throw 'Shortcut changes'}
$method.Invoke($null,[string[]]@($path,$exe,$exe))
if (($shell.CreateShortcut($path).IconLocation -split ',')[0] -ne $exe) {throw 'Shortcut reset'}
$before = [IO.File]::ReadAllBytes($path)
$method.Invoke($null,[string[]]@($path,'C:\Other\JunMD.exe',$icon))
if ([Convert]::ToBase64String($before) -ne [Convert]::ToBase64String([IO.File]::ReadAllBytes($path))) {
    throw 'Unrelated shortcut changed'
}
Write-Host 'PASS Windows shortcut update, reset and matching target guard'
