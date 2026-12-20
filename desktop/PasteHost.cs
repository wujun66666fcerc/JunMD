using System;
using System.Diagnostics;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Automation;
using System.Windows.Automation.Text;

namespace JunMD
{
// Inspect only the focused editor on a Ctrl+V file request. Never walk the
// window tree or read outside the editor.
static class PasteHost
{
    [DllImport("user32.dll")]
    public static extern uint GetClipboardSequenceNumber();
    [DllImport("ole32.dll")]
    public static extern int OleFlushClipboard();
    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")]
    static extern int GetWindowThreadProcessId(IntPtr h, out int pid);
    [DllImport("user32.dll")]
    static extern short GetAsyncKeyState(int key);
    public static bool VDown { get { return GetAsyncKeyState(0x56) < 0; } }
    public static bool Modified
    {
        get { return GetAsyncKeyState(0x10) < 0 || GetAsyncKeyState(0x12) < 0 ||
                     GetAsyncKeyState(0x5B) < 0 || GetAsyncKeyState(0x5C) < 0; }
    }
    static bool ControlOnly { get { return GetAsyncKeyState(0x11) < 0 && !Modified; } }

    // A browser can first request FileDrop *after* key-up. Observe the shortcut
    // briefly while our mixed copy is current. Never consume a key, inspect an
    // editor or access the clipboard from the keyboard callback.
    delegate IntPtr KeyboardProc(int code, IntPtr message, IntPtr data);
    [DllImport("user32.dll")]
    static extern IntPtr SetWindowsHookEx(int type, KeyboardProc callback, IntPtr module, uint thread);
    [DllImport("user32.dll")]
    static extern IntPtr CallNextHookEx(IntPtr hook, int code, IntPtr message, IntPtr data);
    [DllImport("user32.dll")]
    static extern bool UnhookWindowsHookEx(IntPtr hook);
    [DllImport("kernel32.dll")]
    static extern IntPtr GetModuleHandle(string name);
    sealed class Shortcut
    {
        internal readonly IntPtr Window = GetForegroundWindow();
        internal readonly uint Sequence = watching;
        internal readonly Stopwatch Age = Stopwatch.StartNew();
    }
    static readonly KeyboardProc observe = Observe;
    static IntPtr hook;
    static uint watching;
    static Shortcut shortcut;
    static System.Windows.Forms.Timer expiry;
    public static volatile bool Interrupted;
    static IntPtr Observe(int code, IntPtr message, IntPtr data)
    {
        const int KeyDown = 0x100, SystemKeyDown = 0x104;
        if (code == 0 && ((int)message == KeyDown || (int)message == SystemKeyDown))
        {
            bool paste = ControlOnly && Marshal.ReadInt32(data) == 0x56;
            Interrupted = !paste;
            Interlocked.Exchange(ref shortcut, paste ? new Shortcut() : null);
        }
        return CallNextHookEx(IntPtr.Zero, code, message, data);
    }
    public static void Watch(uint sequence)
    {
        if (hook != IntPtr.Zero)
        {
            UnhookWindowsHookEx(hook);
            hook = IntPtr.Zero;
            expiry.Dispose();
        }
        watching = sequence;
        Interrupted = false;
        Interlocked.Exchange(ref shortcut, null);
        if (sequence == 0) return;
        const int LowLevelKeyboard = 13;
        hook = SetWindowsHookEx(LowLevelKeyboard, observe, GetModuleHandle(null), 0);
        if (hook == IntPtr.Zero) return; // The live chord check still works.
        var age = Stopwatch.StartNew();
        expiry = new System.Windows.Forms.Timer { Interval = 500 };
        expiry.Tick += (s, e) => {
            if (age.ElapsedMilliseconds >= 30000 || sequence != GetClipboardSequenceNumber()) Watch(0);
        };
        expiry.Start();
    }
    public static bool Pasting(IntPtr window, uint sequence)
    {
        var press = Interlocked.Exchange(ref shortcut, null);
        if (press != null && (press.Sequence != sequence || press.Window != window)) return false;
        return (VDown && ControlOnly) || (press != null && press.Age.ElapsedMilliseconds <= 200 && !Modified);
    }

    // x64 INPUT union, keyboard members only. Submit one Ctrl+V batch without
    // SendKeys' per-key sleeps or releasing a Ctrl held by the user.
    [StructLayout(LayoutKind.Explicit, Size = 40)]
    struct Input
    {
        [FieldOffset(0)] public uint type;
        [FieldOffset(8)] public ushort key;
        [FieldOffset(12)] public uint flags;
    }
    [DllImport("user32.dll")]
    static extern uint SendInput(uint count, Input[] inputs, int size);
    static Input Key(ushort code, bool up = false)
    {
        return new Input { type = 1, key = code, flags = up ? 2u : 0u };
    }
    public static bool SendPaste()
    {
        const ushort Ctrl = 0x11, V = 0x56;
        var keys = GetAsyncKeyState(Ctrl) < 0 ? new[] { Key(V), Key(V, true) }
            : new[] { Key(Ctrl), Key(V), Key(V, true), Key(Ctrl, true) };
        return SendInput((uint)keys.Length, keys, Marshal.SizeOf(typeof(Input))) == keys.Length;
    }

    [DllImport("user32.dll")]
    static extern IntPtr GetOpenClipboardWindow();
    [DllImport("winmm.dll")]
    static extern uint timeBeginPeriod(uint period);
    [DllImport("winmm.dll")]
    static extern uint timeEndPeriod(uint period);

    // Native HTML can already be cached by Windows, bypassing later OLE
    // callbacks. Check for a second clipboard read by this foreground process.
    // Never open or lock the clipboard. Only large pastes use this short probe.
    public static bool ReadsAgain(IntPtr window, Stopwatch elapsed, int until)
    {
        int pid;
        if (GetWindowThreadProcessId(window, out pid) == 0 || pid == ownPid) return false;
        bool precise = timeBeginPeriod(1) == 0;
        try
        {
            while (elapsed.ElapsedMilliseconds < until && !Interrupted && window == GetForegroundWindow())
            {
                Thread.Sleep(2);
                var reader = GetOpenClipboardWindow();
                int current;
                if (reader != IntPtr.Zero && GetWindowThreadProcessId(reader, out current) != 0 && current == pid)
                    return true;
            }
            return false;
        }
        finally { if (precise) timeEndPeriod(1); }
    }

    static AutomationElement Focus(IntPtr window)
    {
        int pid;
        if (window == IntPtr.Zero || window != GetForegroundWindow() ||
            GetWindowThreadProcessId(window, out pid) == 0 || pid == ownPid)
            return null;
        // Request a single focused-element snapshot rather than five separate
        // cross-process calls which can also straddle a focus change.
        var request = new CacheRequest { TreeScope = TreeScope.Element };
        request.Add(AutomationElement.ProcessIdProperty);
        request.Add(AutomationElement.HasKeyboardFocusProperty);
        request.Add(AutomationElement.IsPasswordProperty);
        request.Add(AutomationElement.IsEnabledProperty);
        request.Add(AutomationElement.ControlTypeProperty);
        using (request.Activate())
        {
            var focus = AutomationElement.FocusedElement;
            return focus != null && focus.Cached.ProcessId == pid ? focus : null;
        }
    }
    static bool Editor(AutomationElement focus)
    {
        if (focus == null || !focus.Cached.HasKeyboardFocus || focus.Cached.IsPassword || !focus.Cached.IsEnabled)
            return false;
        var type = focus.Cached.ControlType;
        return type == ControlType.Edit || type == ControlType.Group;
    }
    static readonly int ownPid = Process.GetCurrentProcess().Id;
    public static int[] Capture(IntPtr window)
    {
        // Chromium may expose only the pane first, then the editor before its
        // ARIA properties. Once identified, never follow focus to a new field.
        int[] id = null;
        var elapsed = Stopwatch.StartNew();
        while (window == GetForegroundWindow())
        {
            var focus = Focus(window);
            if (focus == null) return null;
            if (Editor(focus))
            {
                var current = focus.GetRuntimeId();
                if (id != null && !id.SequenceEqual(current)) return null;
                id = current;
                if (EditorFocus.Matches(id)) return id;
            }
            else if (id != null || focus.Cached.ControlType != ControlType.Pane) return null;
            if (elapsed.ElapsedMilliseconds >= 200) return null;
            Thread.Sleep(25);
        }
        return null;
    }
    public static bool NeedsText(IntPtr window, int[] id, string text, string prose)
    {
        var focus = Focus(window);
        if (!Editor(focus) || !id.SequenceEqual(focus.GetRuntimeId())) return false;
        object value;
        if (!focus.TryGetCurrentPattern(TextPattern.Pattern, out value)) return false;
        var pattern = (TextPattern)value;
        var ranges = pattern.GetSelection();
        if (ranges.Length != 1) return false;
        var range = ranges[0];
        if (!Object.Equals(range.GetAttributeValue(TextPattern.IsReadOnlyAttribute), false)) return false;
        range.MoveEndpointByRange(TextPatternRangeEndpoint.End, range, TextPatternRangeEndpoint.Start);
        int count = Math.Min(RichSelection.CheckLength, text.Length) * 2 + 16;
        range.MoveEndpointByUnit(TextPatternRangeEndpoint.Start, TextUnit.Character, -count);
        // Chromium can move a caret range past the boundary of a short field.
        var bounds = pattern.DocumentRange;
        if (range.CompareEndpoints(TextPatternRangeEndpoint.Start, bounds, TextPatternRangeEndpoint.Start) < 0)
            range.MoveEndpointByRange(TextPatternRangeEndpoint.Start, bounds, TextPatternRangeEndpoint.Start);
        if (range.CompareEndpoints(TextPatternRangeEndpoint.End, bounds, TextPatternRangeEndpoint.End) > 0)
            return false;
        string before = range.GetText(count);
        return !RichSelection.AlreadyPasted(before, text, prose) && EditorFocus.Matches(id);
    }
}
}
