using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Security.Cryptography;
using Map = System.Collections.Generic.Dictionary<string, object>;

namespace JunMD
{
static class Originals
{
    [DllImport("shell32.dll")]
    static extern int SHGetKnownFolderPath(ref Guid id, uint flags, IntPtr token, out IntPtr path);
    static string Screenshots()
    {
        var id = new Guid("b7bede81-df94-4682-a7d8-57a52620b86f");
        IntPtr result;
        if (SHGetKnownFolderPath(ref id, 0, IntPtr.Zero, out result) != 0)
            return "";
        try
        {
            return Marshal.PtrToStringUni(result);
        }
        finally
        {
            Marshal.FreeCoTaskMem(result);
        }
    }

    // Compare decoded pixels, never just dates, filenames or dimensions. Keep a bounded
    // in-memory cache so that repeated pastes do not decode the same large files.
    static readonly Dictionary<string, string> Cache = new Dictionary<string, string>();
    static readonly Dictionary<string, Tuple<int, int>> DimCache = new Dictionary<string, Tuple<int, int>>();
    static string Fingerprint(Stream stream, int width, int height, out int w, out int h)
    {
        var decoder =
            BitmapDecoder.Create(stream, BitmapCreateOptions.IgnoreColorProfile, BitmapCacheOption.None);
        var frame = decoder.Frames[0];
        w = frame.PixelWidth;
        h = frame.PixelHeight;
        if ((width > 0 && (w != width || h != height)) || decoder.Frames.Count != 1 || (long)w * h > 32000000 ||
            w > 65536)
            return "";
        BitmapSource pixels = frame;
        if (frame.Format != PixelFormats.Bgra32)
            pixels = new FormatConvertedBitmap(frame, PixelFormats.Bgra32, null, 0);
        int stride = w * 4;
        var buf = new byte[stride * Math.Min(64, h)];
        using (var sha = SHA256.Create())
        {
            for (int row = 0; row < h; row += 64)
            {
                int rows = Math.Min(64, h - row);
                pixels.CopyPixels(new System.Windows.Int32Rect(0, row, w, rows), buf, stride, 0);
                sha.TransformBlock(buf, 0, rows * stride, buf, 0);
            }
            sha.TransformFinalBlock(new byte[0], 0, 0);
            return w + "x" + h + ":" + BitConverter.ToString(sha.Hash);
        }
    }
    static IEnumerable<string> Recent(string dir)
    {
        try
        {
            if (String.IsNullOrWhiteSpace(dir) || !Path.IsPathRooted(dir) || dir.StartsWith(@"\") ||
                !Directory.Exists(dir))
                return new string[0];
            return new DirectoryInfo(dir)
                .EnumerateFiles()
                .Where(f => Disk.Image(f.Name))
                .Take(12000)
                .OrderByDescending(f => f.LastWriteTimeUtc)
                .Take(24)
                .Select(f => f.FullName)
                .ToArray();
        }
        catch
        {
            return new string[0];
        }
    }
    public static string Match(Map m, byte[] bytes)
    {
        string signature;
        int width, height;
        try
        {
            using (var ms = new MemoryStream(bytes)) signature = Fingerprint(ms, 0, 0, out width, out height);
        }
        catch
        {
            return null;
        }
        if (signature == "")
            return null;
        string folder = m.S("path");
        var dirs = new List<string> { m.S("screenshots") };
        if (Environment.GetEnvironmentVariable("JUNMD_PROFILE") == null)
        {
            var photos = Environment.GetFolderPath(Environment.SpecialFolder.MyPictures);
            dirs.Add(Screenshots());
            if (photos != "")
            {
                dirs.Add(Path.Combine(photos, "Screenshots"));
                dirs.Add(photos);
            }
        }
        if (folder != "")
            dirs.Add(folder);
        var candidates = dirs.Distinct(StringComparer.OrdinalIgnoreCase)
                             .SelectMany(Recent)
                             .Concat(m.List("known"))
                             .Concat(folder == "" ? new string[0] : Recent(Path.Combine(folder, "img")));
        foreach (var path in candidates.Distinct(StringComparer.OrdinalIgnoreCase))
        {
            try
            {
                if (path.StartsWith(@"\") || !Disk.Image(path))
                    continue;
                var f = new FileInfo(path);
                if (!f.Exists || f.Length > 52428800 ||
                    (f.Attributes & (FileAttributes.Offline | FileAttributes.ReparsePoint)) != 0)
                    continue;
                var key = f.FullName + "|" + f.Length + "|" + f.LastWriteTimeUtc.Ticks;
                Tuple<int, int> dims;
                if (DimCache.TryGetValue(key, out dims) && (dims.Item1 != width || dims.Item2 != height))
                    continue;
                string value;
                if (!Cache.TryGetValue(key, out value))
                {
                    using (var input = File.OpenRead(f.FullName))
                    {
                        int w, h;
                        value = Fingerprint(input, width, height, out w, out h);
                        if (DimCache.Count >= 1024)
                            DimCache.Clear();
                        DimCache[key] = Tuple.Create(w, h);
                        if (Cache.Count >= 256)
                            Cache.Clear();
                        if (value != "")
                            Cache[key] = value;
                    }
                }
                if (value == signature)
                    return f.FullName;
            }
            catch
            { /* Locked, incomplete, unsupported or corrupt image. */
            }
        }
        return null;
    }
}
}
