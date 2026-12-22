# Run the entire QA process tree on a private Win32 desktop. Never switch
# the interactive desktop, including during setup, upgrade and relaunch.
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;

public static class TestDesktop {
    [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
    struct Startup {
        public int size;
        public string reserved, desktop, title;
        public int x, y, width, height, cols, rows, fill, flags;
        public short show, bytes;
        public IntPtr buffer, input, output, error;
    }
    struct ProcessInfo {
        public IntPtr process, thread;
        public int pid, tid;
    }
    [DllImport("user32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern IntPtr CreateDesktop(string name, IntPtr device, IntPtr mode, int flags, int access, IntPtr sa);
    [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr desktop);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern bool CreateProcess(string file, System.Text.StringBuilder cmd, IntPtr ps, IntPtr ts, bool inherit, int flags,
                                     IntPtr env, IntPtr cwd, ref Startup si, out ProcessInfo pi);
    [DllImport("kernel32.dll")] static extern IntPtr GetStdHandle(int id);
    [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr handle, uint timeout);
    [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr handle, out int code);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);

    public static int Run(string cmd) {
        string name = "JunMD-QA-" + Guid.NewGuid().ToString("N");
        var desktop = CreateDesktop(name, IntPtr.Zero, IntPtr.Zero, 0, 0x1ff, IntPtr.Zero);
        if (desktop == IntPtr.Zero) throw new Win32Exception();
        try {
            Environment.SetEnvironmentVariable("JUNMD_QA_DESKTOP", name);
            Environment.SetEnvironmentVariable("JUNMD_QA_COMMAND", null);
            var si = new Startup { size = Marshal.SizeOf(typeof(Startup)), desktop = name,
                flags = 0x100, input = GetStdHandle(-10), output = GetStdHandle(-11), error = GetStdHandle(-12) };
            ProcessInfo pi;
            if (!CreateProcess(null, new System.Text.StringBuilder(cmd), IntPtr.Zero, IntPtr.Zero, true, 0x08000000,
                               IntPtr.Zero, IntPtr.Zero, ref si, out pi)) throw new Win32Exception();
            CloseHandle(pi.thread);
            try {
                int code;
                if (WaitForSingleObject(pi.process, uint.MaxValue) != 0 || !GetExitCodeProcess(pi.process, out code))
                    throw new Win32Exception();
                return code;
            } finally { CloseHandle(pi.process); }
        } finally { CloseDesktop(desktop); }
    }
}
'@
exit [TestDesktop]::Run($env:JUNMD_QA_COMMAND)
