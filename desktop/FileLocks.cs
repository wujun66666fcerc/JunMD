using System;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

namespace JunMD
{
static class FileLocks
{
    // Only retry sharing / byte-range locks. Never retry a content mismatch,
    // permission failure, or a write that already committed.
    public static T Retry<T>(string path, Func<T> attempt, string advice = "可继续编辑，解除占用后请重试。")
    {
        for (int delay = 30; ; delay *= 2)
        {
            try { return attempt(); }
            catch (IOException e)
            {
                int code = e.HResult & 65535;
                if (code != 32 && code != 33) throw;
                if (delay > 240)
                {
                    string names = Readers(path);
                    throw new IOException("「" + Path.GetFileName(path) + "」暂时被占用" +
                        (names == "" ? "（未识别到程序）" : "，正在使用的程序有 " + names) +
                        "。" + advice, e);
                }
                Thread.Sleep(delay);
            }
        }
    }

    // Query Restart Manager only on a persistent lock. These are openers,
    // not necessarily the process that denied sharing. Never close an app.
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct ProcessInfo
    {
        public uint Pid;
        public System.Runtime.InteropServices.ComTypes.FILETIME Start;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string Name;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)] public string Service;
        public uint Type, Status, Session, Restartable;
    }
    [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)]
    static extern int RmStartSession(out uint session, uint flags, StringBuilder key);
    [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)]
    static extern int RmRegisterResources(uint session, uint count, string[] files,
                                           uint apps, IntPtr processes, uint services, IntPtr names);
    [DllImport("rstrtmgr.dll")]
    static extern int RmGetList(uint session, out uint needed, ref uint count,
                               [In, Out] ProcessInfo[] apps, out uint reasons);
    [DllImport("rstrtmgr.dll")]
    static extern int RmEndSession(uint session);
    static string Readers(string path)
    {
        try
        {
            uint session, needed, reasons, count = 16;
            if (RmStartSession(out session, 0, new StringBuilder(33)) != 0) return "";
            try
            {
                if (RmRegisterResources(session, 1, new[] { path }, 0, IntPtr.Zero, 0, IntPtr.Zero) != 0) return "";
                var apps = new ProcessInfo[count];
                int status = RmGetList(session, out needed, ref count, apps, out reasons);
                if (status == 234 && needed > 0 && needed <= 1024)
                {
                    count = needed;
                    apps = new ProcessInfo[count];
                    status = RmGetList(session, out needed, ref count, apps, out reasons);
                }
                if (status != 0) return "";
                return String.Join("、", apps.Take((int)count).Take(3).Select(p => p.Name + " (PID " + p.Pid + ")"));
            }
            finally { RmEndSession(session); }
        }
        catch (ExternalException) { return ""; }
        catch (TypeLoadException) { return ""; }
    }
}
}
