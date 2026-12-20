using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace JunMD
{
// Explorer caches shortcut images by path even after UPDATEITEM. Publish each
// crop under its own name, then switch the small profile record atomically.
static class AppIcon
{
    static readonly string Record = Path.Combine(Disk.Home, "app-icon.id");
    static string current;
    static readonly int[] Sizes = { 256, 128, 96, 64, 48, 40, 32, 24, 20, 16 };
    public static string Preview { get; private set; }
    public static bool Unreadable { get { return Preview == null && File.Exists(Record); } }
    static string FileFor(string id)
    {
        return Path.Combine(Disk.Home, "app-icon-" + id + ".ico");
    }
    static byte[] Encode(string png)
    {
        const string prefix = "data:image/png;base64,";
        if (!png.StartsWith(prefix, StringComparison.Ordinal) || png.Length > 512 * 1024)
            throw new InvalidDataException("请重新选择图标图片");
        byte[] bytes = Convert.FromBase64String(png.Substring(prefix.Length));
        using (var source = new MemoryStream(bytes, false))
        using (var image = Image.FromStream(source, false, true))
        using (var stream = new MemoryStream())
        using (var writer = new BinaryWriter(stream))
        using (var edges = new ImageAttributes())
        {
            if (image.Width != 256 || image.Height != 256 || image.RawFormat.Guid != ImageFormat.Png.Guid)
                throw new InvalidDataException("请重新裁剪图标图片");
            edges.SetWrapMode(WrapMode.TileFlipXY);
            writer.Write((short)0);
            writer.Write((short)1);
            writer.Write((short)Sizes.Length);
            int offset = 6 + 16 * Sizes.Length;
            foreach (int size in Sizes)
            {
                // ICO directory entries point to independent RGBA PNG frames.
                long entry = stream.Position;
                stream.Position = offset;
                using (var frame = new Bitmap(size, size, PixelFormat.Format32bppArgb))
                {
                    using (var g = Graphics.FromImage(frame))
                    {
                        g.CompositingMode = CompositingMode.SourceCopy;
                        g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                        g.PixelOffsetMode = PixelOffsetMode.Half;
                        g.DrawImage(image, new Rectangle(0, 0, size, size), 0, 0, 256, 256, GraphicsUnit.Pixel, edges);
                    }
                    using (var buffer = new MemoryStream())
                    {
                        frame.Save(buffer, ImageFormat.Png);
                        buffer.WriteTo(stream);
                    }
                }
                int end = (int)stream.Position;
                stream.Position = entry;
                writer.Write((byte)size);
                writer.Write((byte)size);
                writer.Write((short)0);
                writer.Write((short)1);
                writer.Write((short)32);
                writer.Write(end - offset);
                writer.Write(offset);
                offset = end;
            }
            return stream.ToArray();
        }
    }
    static Icon Load(byte[] data)
    {
        using (var stream = new MemoryStream(data, false))
            return new Icon(stream, SystemInformation.IconSize);
    }
    static Icon DefaultIcon() { return Icon.ExtractAssociatedIcon(Application.ExecutablePath); }
    static string Url(byte[] data) { return "data:image/x-icon;base64," + Convert.ToBase64String(data); }

    public static Icon Startup()
    {
        try
        {
            if (File.Exists(Record) && new FileInfo(Record).Length == 16)
            {
                var id = File.ReadAllText(Record);
                if (!System.Text.RegularExpressions.Regex.IsMatch(id, @"\A[A-F0-9]{16}\z")) return DefaultIcon();
                current = FileFor(id);
                if (!File.Exists(current) || new FileInfo(current).Length > 1024 * 1024) return DefaultIcon();
                var data = File.ReadAllBytes(current);
                var icon = Load(data);
                Preview = Url(data);
                return icon;
            }
        }
        catch (Exception error) { System.Diagnostics.Trace.WriteLine(error.GetType().Name); }
        return DefaultIcon();
    }
    static void Write(string path, byte[] bytes)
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
    public static void Apply(Form window, string png, bool reset)
    {
        byte[] data = reset ? null : Encode(png);
        string id = reset ? null : Disk.Hash(data).Substring(0, 16);
        string next = reset ? null : FileFor(id);
        Icon icon = reset ? DefaultIcon() : Load(data);
        try
        {
            if (reset) File.Delete(Record);
            else
            {
                Write(next, data);
                Write(Record, System.Text.Encoding.ASCII.GetBytes(id));
            }
        }
        catch
        {
            icon.Dispose();
            if (next != current) Discard(next);
            throw;
        }
        var previous = window.Icon;
        window.Icon = icon;
        previous.Dispose();
        Preview = reset ? null : Url(data);
        if (next != current) Discard(current);
        current = next;
    }
    static void Discard(string path)
    {
        if (path == null) return;
        try { File.Delete(path); }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
    }

    [DllImport("shell32.dll")]
    static extern void SHChangeNotify(int change, uint flags, [MarshalAs(UnmanagedType.LPWStr)] string path, IntPtr unused);
    static void Refresh(string path) { SHChangeNotify(0x2000, 0x5, path, IntPtr.Zero); } // UPDATEITEM, PATHW

    internal static void UpdateLink(string path, string exe, string icon)
    {
        if (!File.Exists(path)) return;
        dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell", true));
        dynamic link = null;
        try
        {
            link = shell.CreateShortcut(path);
            if (!String.Equals((string)link.TargetPath, exe, StringComparison.OrdinalIgnoreCase)) return;
            link.IconLocation = icon + ",0";
            link.Save();
            Refresh(path);
        }
        finally
        {
            if (link != null) Marshal.ReleaseComObject(link);
            Marshal.ReleaseComObject(shell);
        }
    }
    public static bool RefreshLinks()
    {
        // Isolated and portable profiles must not change the installed user's links.
        if (Environment.GetEnvironmentVariable("JUNMD_PROFILE") != null) return true;
        var exe = Application.ExecutablePath;
        var icon = current ?? exe;
        var data = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
        bool ok = true;
        if (current != null) Refresh(current);
        foreach (string folder in new [] {
            Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
            Environment.GetFolderPath(Environment.SpecialFolder.Programs),
            Path.Combine(data, @"Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar")
        })
        {
            if (String.IsNullOrEmpty(folder)) continue;
            try { UpdateLink(Path.Combine(folder, "JunMD.lnk"), exe, icon); }
            catch (Exception) { ok = false; }
        }
        return ok;
    }
}
}
