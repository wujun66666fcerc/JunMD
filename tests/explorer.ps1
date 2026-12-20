param([int]$AppId,[string]$File,[string]$State)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms,System.Drawing,UIAutomationClient,UIAutomationTypes
Add-Type @'
using System;
using System.Runtime.InteropServices;
public class VerifyDrop {
 [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr h,int cmd);
 [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
 [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr dpi);
 [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr h,ref Point point);
 [DllImport("user32.dll")] public static extern void mouse_event(uint flags,int dx,int dy,uint data,UIntPtr info);
 [DllImport("user32.dll")] public static extern IntPtr FindWindow(string name,string title);
 [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(Point p);
 [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h,uint flag);
 [DllImport("user32.dll")] public static extern int GetDpiForWindow(IntPtr h);
 [StructLayout(LayoutKind.Sequential)] public struct Point {public int X;public int Y;}
 public static bool IsOver(IntPtr window,int x,int y){
   var p=new Point();p.X=x;p.Y=y;
   return GetAncestor(WindowFromPoint(p),2)==window;
 }
}
'@
[void][VerifyDrop]::SetProcessDpiAwarenessContext([IntPtr](-4))
$target=(Get-Process -Id $AppId).MainWindowHandle
if(!$target -or (Get-Process -Id $AppId).Name -ne 'JunMD'){throw 'missing test window'}
$folder=Split-Path -Parent $File
$name=[IO.Path]::GetFileNameWithoutExtension($File)
if(!(Test-Path -LiteralPath $File) -or !$folder.StartsWith((Resolve-Path '.build/qa').Path+'\explorer-') -or !$name.StartsWith('JunMD-test-')){throw 'not a test document'}
$shell=New-Object -ComObject Shell.Application
$prior=@($shell.Windows()|ForEach-Object {$_.HWND})
$original=[Windows.Forms.Cursor]::Position
if($State -eq 'min'){[void][VerifyDrop]::ShowWindowAsync($target,6)}
if($State -eq 'focus'){[void][VerifyDrop]::ShowWindowAsync($target,3)}
$shell.Explore($folder)
$w=$null
try{
  for($i=0;$i -lt 30 -and !$w;$i++){
   Start-Sleep -Milliseconds 250
   $w=$shell.Windows() | Where-Object {$_.Document.Folder.Self.Path -eq $folder} | Select-Object -First 1
  }
  if(!$w){throw 'test folder not open'}
  $source=[IntPtr]$w.HWND
  [void][VerifyDrop]::SetForegroundWindow($source)
  Start-Sleep -Milliseconds 800
  $desktop=[Windows.Automation.AutomationElement]::FromHandle($source)
  $list=$desktop.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::ListItem))
  $item=$list|Where-Object {$_.Current.Name -in $name,($name+'.md')}|Select-Object -First 1
  if(!$item){throw 'test document unavailable'}
  $br=$item.Current.BoundingRectangle
  $x=[int]($br.X+48);$y=[int]($br.Y+$br.Height/2)
  $bar=[Windows.Automation.AutomationElement]::FromHandle([VerifyDrop]::FindWindow('Shell_TrayWnd',$null))
  $icons=$bar.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition)
  $icon=$icons|Where-Object {$_.Current.Name -like 'JunMD - *' -and $_.Current.BoundingRectangle.Width -lt 230} | Select-Object -First 1
  if(!$icon){throw 'taskbar icon not found'}
  $r=$icon.Current.BoundingRectangle
  $w.Document.SelectItem($w.Document.Folder.ParseName([IO.Path]::GetFileName($File)),29)
  for($i=0;$i -lt 5 -and [VerifyDrop]::GetForegroundWindow() -ne $source;$i++){
    $item.SetFocus()
    [void][VerifyDrop]::SetForegroundWindow($source)
    Start-Sleep -Milliseconds 450
  }
  if([VerifyDrop]::GetForegroundWindow() -ne $source -or ![VerifyDrop]::IsOver($source,$x,$y)){throw "test item not in foreground, h=$source active=$([VerifyDrop]::GetForegroundWindow()) over=$([VerifyDrop]::IsOver($source,$x,$y))"}
  [Windows.Forms.Cursor]::Position=[Drawing.Point]::new($x,$y)
  Start-Sleep -Milliseconds 170
  $drop=$false
  try{
   [VerifyDrop]::mouse_event(2,0,0,0,[UIntPtr]::Zero)
   Start-Sleep -Milliseconds 160
   [Windows.Forms.Cursor]::Position=[Drawing.Point]::new(($x+26),$y)
   Start-Sleep -Milliseconds 350
   for($step=0;$step -lt 26;$step++){
    [Windows.Forms.Cursor]::Position=[Drawing.Point]::new([int]($r.X+$r.Width/2+$step%4),[int]($r.Y+$r.Height/2))
    Start-Sleep -Milliseconds 125
    if([VerifyDrop]::GetForegroundWindow() -eq $target -and $step -gt 6){break}
   }
   if([VerifyDrop]::GetForegroundWindow() -ne $target){throw 'did not activate'}
   $pt=[VerifyDrop+Point]::new()
   $dpi=[VerifyDrop]::GetDpiForWindow($target)
   $pt.X=[int](93*$dpi/96);$pt.Y=[int](121*$dpi/96)
   [void][VerifyDrop]::ClientToScreen($target,[ref]$pt)
   [Windows.Forms.Cursor]::Position=[Drawing.Point]::new([int]($pt.X-80*$dpi/96),$pt.Y)
   Start-Sleep -Milliseconds 380
   [Windows.Forms.Cursor]::Position=[Drawing.Point]::new($pt.X,$pt.Y)
   Start-Sleep -Milliseconds 480
   if([VerifyDrop]::GetForegroundWindow() -ne $target -or ![VerifyDrop]::IsOver($target,$pt.X,$pt.Y)){throw 'not over target'}
   $drop=$true
  }finally{
   if(!$drop){[Windows.Forms.SendKeys]::SendWait('{ESC}')}
   [VerifyDrop]::mouse_event(4,0,0,0,[UIntPtr]::Zero)
  }
  Start-Sleep -Milliseconds 480
  Write-Output "Explorer $State $name dropped"
} finally{
 [Windows.Forms.Cursor]::Position=$original
 if($w -and $prior -notcontains $w.HWND -and $w.Document.Folder.Self.Path -eq $folder){$w.Quit()}
}
