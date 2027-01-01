using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

namespace JunMD
{
static class SafeFileWrite
{
    public static void WriteAtomicBytes(string path, byte[] bytes)
    {
        string tmp = path + ".tmp";
        try
        {
            File.WriteAllBytes(tmp, bytes);
            if (File.Exists(path)) File.Replace(tmp, path, null, true);
            else File.Move(tmp, path);
        }
        finally { if (File.Exists(tmp)) File.Delete(tmp); }
    }

    public static void WriteAtomicText(string path, string text)
    {
        WriteAtomicBytes(path, Encoding.UTF8.GetBytes(text));
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct SHFILEOPSTRUCT
    {
        public IntPtr hwnd;
        public uint wFunc;
        public string pFrom;
        public string pTo;
        public ushort fFlags;
        [MarshalAs(UnmanagedType.Bool)]
        public bool fAnyOperationsAborted;
        public IntPtr hNameMappings;
        public string lpszProgressTitle;
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    static extern int SHFileOperation(ref SHFILEOPSTRUCT FileOp);

    public static bool MoveToRecycleBin(string path)
    {
        if (String.IsNullOrEmpty(path) || !File.Exists(path))
            throw new IOException("文件已不存在");
        var op = new SHFILEOPSTRUCT();
        op.wFunc = 3; // FO_DELETE
        op.pFrom = Path.GetFullPath(path) + "\0\0";
        op.fFlags = 0x0040 | 0x0010 | 0x0004; // FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_SILENT
        int code = SHFileOperation(ref op);
        if (code != 0 || op.fAnyOperationsAborted)
            throw new IOException("未能移至回收站（错误码 " + code + "）");
        return true;
    }
}
}
