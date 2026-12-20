param(
  [Parameter(Mandatory)][string]$App,
  [Parameter(Mandatory)][string]$Profile,
  [Parameter(Mandatory)][string]$Sample
)
$ErrorActionPreference = 'Stop'
$env:JUNMD_PROFILE = $Profile
$env:Path = "$env:SystemRoot\System32;$env:SystemRoot"
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = $null
$env:NODE_OPTIONS = $null
$env:NODE_PATH = $null
if (Get-Command node.exe -ErrorAction SilentlyContinue) { throw 'Unexpected Node in test PATH' }
# MainWindowHandle ignores hidden windows. Scope WM_CLOSE to the exact
# test process and the sample it opened.
Add-Type -Name Window -Namespace Test -MemberDefinition @'
  public delegate bool Callback(IntPtr hwnd, IntPtr arg);
  [DllImport("user32.dll")] static extern bool EnumWindows(Callback fn, IntPtr arg);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd, System.Text.StringBuilder text, int size);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hwnd, uint msg, IntPtr w, IntPtr l);
  public static IntPtr Find(uint pid, string name) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, _) => {
      uint owner;
      GetWindowThreadProcessId(h, out owner);
      if (owner != pid) return true;
      var text = new System.Text.StringBuilder(512);
      GetWindowText(h, text, 512);
      if (!text.ToString().StartsWith(name)) return true;
      found = h;
      return false;
    }, IntPtr.Zero);
    return found;
  }
'@
$timer = [Diagnostics.Stopwatch]::StartNew()
$process = Start-Process -FilePath $App -WorkingDirectory (Split-Path -Parent $App) -WindowStyle Hidden -ArgumentList ('"' + $Sample + '"') -PassThru
try {
  $name = [IO.Path]::GetFileName($Sample)
  do {
    Start-Sleep -Milliseconds 100
    $process.Refresh()
    if ($process.HasExited -or $timer.ElapsedMilliseconds -gt 20000) { throw 'Installed app did not open sample' }
    $handle = [Test.Window]::Find($process.Id, $name)
  } until ($handle -ne [IntPtr]::Zero)
  $opened = $timer.ElapsedMilliseconds
  if (Test-Path -LiteralPath (Join-Path $Profile 'WebView\EBWebView\DevToolsActivePort')) { throw 'Unexpected debug port' }
  if (-not [Test.Window]::PostMessage($handle, 16, [IntPtr]::Zero, [IntPtr]::Zero) -or -not $process.WaitForExit(15000) -or $process.ExitCode -ne 0) { throw 'Normal close failed' }
  Write-Output "PASS installed app without Node or CDP, title after $opened ms, closed normally"
} finally {
  if (-not $process.HasExited) { $process.Kill() }
  $process.Dispose()
}
