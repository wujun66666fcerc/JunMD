param([string]$Tag, [int]$Hold=65, [string]$Mode='')
$ErrorActionPreference = 'Stop'
if ($env:JUNMD_QA_CLIPBOARD -ne 'webPaste' -or !$Tag -or $Tag -ne $env:JUNMD_PASTE_TAG) {
  throw 'Run through tests/check.ps1 webPaste on a dedicated test machine.'
}
Add-Type -AssemblyName System.Windows.Forms,UIAutomationClient,UIAutomationTypes
Add-Type -Namespace Sample -Name Native -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr window);
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern short GetAsyncKeyState(int key);
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern void keybd_event(byte key,byte scan,uint flags,UIntPtr extra);
public static void Paste(int hold, bool holdCtrl) {
 keybd_event(17,0,0,UIntPtr.Zero);
 keybd_event(86,0,0,UIntPtr.Zero);
 System.Threading.Thread.Sleep(hold);
 keybd_event(86,0,2,UIntPtr.Zero);
 if (holdCtrl) System.Threading.Thread.Sleep(230);
 keybd_event(17,0,2,UIntPtr.Zero);
}
'@
if ($Tag -notmatch '^JunMD-test-[0-9]+$') {throw 'Invalid sample tag'}
$test=@(Get-Process -Name chrome,msedge,electron -ErrorAction SilentlyContinue | Where-Object {$_.MainWindowTitle.StartsWith($Tag + ' - ') -or $_.MainWindowTitle -eq $Tag})
if ($test.Count -ne 1){throw 'No unique test browser'}
$h=$test[0].MainWindowHandle
if ([Sample.Native]::GetForegroundWindow() -ne $h) {
 [void][Sample.Native]::SetForegroundWindow($h)
 Start-Sleep -Milliseconds 160
 if ([Sample.Native]::GetForegroundWindow() -ne $h) {
  [Windows.Automation.AutomationElement]::FromHandle($h).GetCurrentPattern([Windows.Automation.WindowPattern]::Pattern).SetWindowVisualState(0)
  Start-Sleep -Milliseconds 120
  [void][Sample.Native]::SetForegroundWindow($h)
  Start-Sleep -Milliseconds 300
 }
}
function Assert-PasteTarget {
 foreach($k in 16,17,18,86,91,92) {if([Sample.Native]::GetAsyncKeyState($k) -lt 0){throw 'Modifier pressed'}}
 if (![Windows.Forms.Clipboard]::GetText().StartsWith($Tag)) {throw 'Test lost clipboard'}
 $test[0].Refresh()
 if (!$test[0].MainWindowTitle.StartsWith($Tag) -or [Sample.Native]::GetForegroundWindow() -ne $h) {throw 'Test lost focus'}
}
if ($Mode -eq 'prefetch') {
 Assert-PasteTarget
 if ([Windows.Forms.Clipboard]::GetFileDropList().Count -ne 2) {throw 'Test lost files'}
 Start-Sleep -Milliseconds 250
}
Assert-PasteTarget
[Sample.Native]::Paste($Hold, ($Mode -eq 'holdCtrl'))
if ($Mode -eq 'rapid') {
 Start-Sleep -Milliseconds 250
 if (![Windows.Forms.Clipboard]::ContainsFileDropList()) {throw 'Mixed clipboard not restored'}
 Assert-PasteTarget
 [Sample.Native]::Paste(0, $false)
}
# The caller checks the DOM of this disposable browser after the paste.
