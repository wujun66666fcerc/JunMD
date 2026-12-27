param([ValidateSet('', 'window', 'editing', 'objects', 'webPaste', 'language', 'contextPaste')][string]$Test='')
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class ClipboardTestOwner {
    [DllImport("user32.dll")] public static extern IntPtr GetClipboardOwner();
    [DllImport("user32.dll")] public static extern uint GetClipboardSequenceNumber();
    [DllImport("user32.dll")] public static extern IntPtr GetOpenClipboardWindow();

}
'@
$initial = [ClipboardTestOwner]::GetClipboardSequenceNumber()
if (!$initial) { throw 'Cannot monitor the clipboard. Skipping clipboard tests.' }
$old = [Windows.Forms.Clipboard]::GetDataObject()
$backup = [Windows.Forms.DataObject]::new()
if ($old) {
  $streams = 'UniformResourceLocatorW','WeChat_RichEdit_Format','QQ_Unicode_RichEdit_Format'
  foreach ($format in $old.GetFormats($false)) {
    if ($format -notin $streams -and $format -notin 'FileDrop','PNG','System.Drawing.Bitmap','Bitmap','PixPinData','DeviceIndependentBitmap','Format17','Text','UnicodeText','Locale','OEMText','HTML Format','Chromium internal source RFH token','Chromium Web Custom MIME Data Format','Chromium internal source URL') {
      throw 'Unsupported clipboard format. Skipping clipboard tests.'
    }
    $item = $old.GetData($format,$false)
    # Preserve the original bytes of browser URLs and native chat formats.
    if ($format -in $streams -and $item -isnot [IO.MemoryStream]) {
      throw 'Cannot preserve the clipboard stream.'
    }
    if ($item -is [IO.MemoryStream]) { $item = [IO.MemoryStream]::new($item.ToArray()) }
    elseif ($item -is [System.Drawing.Bitmap]) { $item = $item.Clone() }
    elseif ($item -is [string[]]) { $item = $item.Clone() }
    elseif ($item -isnot [string]) { throw 'Cannot preserve clipboard.' }
    $backup.SetData($format,$false,$item)
  }
}
if ($initial -ne [ClipboardTestOwner]::GetClipboardSequenceNumber()) {
  throw 'Clipboard changed during backup. Skipping clipboard tests.'
}
try {
  $cases = if ($Test) { $Test } else { 'window','editing','objects' }
  foreach ($case in $cases) {
    $env:JUNMD_QA_CLIPBOARD = $case
    if ($case -eq 'webPaste') { $env:JUNMD_PASTE_TAG = 'JunMD-test-' + [DateTime]::UtcNow.Ticks }
    $options = @()
    if ($case -in 'contextPaste','language') { $options += '--clipboard' }
    node "tests/$case.mjs" @options
    $exitCode=$LASTEXITCODE
    if ($exitCode -ne 0) { break }
  }
} finally {
  $env:JUNMD_QA_CLIPBOARD = $null
  # The test processes have exited. Never replace a new copy that another
  # live application owns, even when an interrupted test failed.
  $sequence = [ClipboardTestOwner]::GetClipboardSequenceNumber()
  for ($i=0; $i -lt 40 -and [ClipboardTestOwner]::GetOpenClipboardWindow() -ne [IntPtr]::Zero; $i++) {
    Start-Sleep -Milliseconds 50
  }
  if ($sequence -eq $initial) {
    Write-Output 'Clipboard unchanged.'
  } elseif (!$sequence -or [ClipboardTestOwner]::GetClipboardOwner() -ne [IntPtr]::Zero -or
      ($Test -eq 'webPaste' -and ![Windows.Forms.Clipboard]::GetText().StartsWith($env:JUNMD_PASTE_TAG)) -or
      [ClipboardTestOwner]::GetClipboardSequenceNumber() -ne $sequence) {
    Write-Warning 'Clipboard owner or content changed. Leaving its current contents in place.'
  } elseif ($old) {
    [Windows.Forms.Clipboard]::SetDataObject($backup,$true,20,100)
    $restored = [Windows.Forms.Clipboard]::GetDataObject()
    foreach ($format in $backup.GetFormats($false)) {
      if (!$restored.GetDataPresent($format,$false)) {throw 'Missing restored clipboard format.'}
    }
    Write-Output 'PASS clipboard formats restored'
  } else {
    [Windows.Forms.Clipboard]::Clear()
  }
}
exit $exitCode
