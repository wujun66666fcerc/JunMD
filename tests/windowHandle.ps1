param([Parameter(Mandatory)][int]$AppId, [switch]$Close)
$ErrorActionPreference = 'Stop'
# MainWindowHandle can pick a visible UAC_InputIndicatorOverlayWnd on
# a private desktop. Only address the WinForms frame of the test child.
Add-Type -Name Frame -Namespace JunMDTest -MemberDefinition @'
    delegate bool Callback(IntPtr hwnd, IntPtr arg);
    [DllImport("user32.dll", EntryPoint="PostMessageW")] public static extern bool PostMessage(IntPtr hwnd, uint message, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] static extern bool EnumWindows(Callback fn, IntPtr arg);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd, System.Text.StringBuilder text, int size);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd, System.Text.StringBuilder text, int size);
    public static IntPtr Find(uint id) {
        IntPtr result = IntPtr.Zero;
        EnumWindows((h, _) => {
            uint pid;
            GetWindowThreadProcessId(h, out pid);
            if (pid != id) return true;
            var text = new System.Text.StringBuilder(512);
            GetClassName(h, text, 512);
            if (!text.ToString().StartsWith("WindowsForms10.Window.")) return true;
            GetWindowText(h, text, 512);
            if (!text.ToString().EndsWith("JunMD")) return true;
            result = h;
            return false;
        }, IntPtr.Zero);
        return result;
    }
'@
$handle = [JunMDTest.Frame]::Find($AppId)
if ($handle -eq [IntPtr]::Zero) { throw 'JunMD test window not found' }
if ($Close) {
    if (![JunMDTest.Frame]::PostMessage($handle, 16, [IntPtr]::Zero, [IntPtr]::Zero)) { throw 'WM_CLOSE failed' }
} else {
    $handle
}
