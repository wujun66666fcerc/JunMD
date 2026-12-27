# Pin the backup at the precise boundary used to commit incoming images.
# The application must report the write as committed, with the retained path.
param([Parameter(Mandatory)][string]$Exe, [Parameter(Mandatory)][string]$Sample)
$ErrorActionPreference = 'Stop'
$env:JUNMD_PROFILE = $Sample
$path = Join-Path $Sample ([Guid]::NewGuid().ToString('N') + '.md')
[IO.File]::WriteAllBytes($path, [Text.Encoding]::UTF8.GetBytes('old'))
$disk = [Reflection.Assembly]::LoadFrom($Exe).GetType('JunMD.Disk')
$write = $disk.GetMethod('WriteChecked', [Reflection.BindingFlags]'Static,Public')
$script:hold = $null
$script:installed = 0
$done = [Action]{
    $script:installed++
    $old = [IO.Directory]::GetFiles($Sample, '*.tmp.bak')[0]
    # A new occupant of the released temporary name belongs to someone else.
    $script:other = $old.Substring(0, $old.Length - 4)
    [IO.File]::WriteAllBytes($script:other, [Text.Encoding]::UTF8.GetBytes('external'))
    $script:hold = [IO.File]::Open($old, 'Open', 'Read', 'Read')
}
$params = [object[]]::new(7)
$params[0] = $path.PSObject.BaseObject
$sha = [Security.Cryptography.SHA256]::Create()
try { $params[1] = [BitConverter]::ToString($sha.ComputeHash([IO.File]::ReadAllBytes($path))).Replace('-', '') }
finally { $sha.Dispose() }
$params[2] = [Text.Encoding]::UTF8.GetBytes('new')
$params[3] = [Threading.CancellationToken]::None
$params[6] = $done.PSObject.BaseObject
try { $retained = $write.Invoke($null, $params) }
finally { if ($script:hold) { $script:hold.Close() } }
if ($script:installed -ne 1 -or [IO.File]::ReadAllText($script:other) -ne 'external' -or
    [IO.File]::ReadAllText($path) -ne 'new' -or
    !$retained -or [IO.File]::ReadAllText($retained) -ne 'old') {
    throw 'The completed write and its old backup must survive cleanup failure'
}
Write-Output 'PASS retained backup after commit'
