using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using Map = System.Collections.Generic.Dictionary<string, object>;

namespace JunMD
{
// A private doc-<id> directory keeps relative references intact. Older
// shared folders still move individual originals, never the entire category.
static class UserDocuments
{
    public static readonly string Root = Path.Combine(Disk.Home, "UserData");
    public static readonly string Legacy = Path.Combine(
        Environment.GetEnvironmentVariable("JUNMD_PROFILE") == null ? AppDomain.CurrentDomain.BaseDirectory :
        Path.Combine(Disk.Home, "Legacy"), "UserData");
    internal static string NewSlot() { return "doc-" + Guid.NewGuid().ToString("N"); }
    static readonly StringComparer Paths = StringComparer.OrdinalIgnoreCase;

    internal static void CheckName(string name)
    {
        if (String.IsNullOrWhiteSpace(name) || name.Length > 255 || name != name.Trim() || name.EndsWith(".") ||
            name.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0 ||
            Regex.IsMatch(name, @"[\u202a-\u202e\u2066-\u2069]|^(CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[0-9¹²³]|LPT[0-9¹²³]) *(\.|$)",
                          RegexOptions.IgnoreCase | RegexOptions.CultureInvariant))
            throw new IOException("无法用这个名称保存文件，请检查分类或文件名");
    }
    static void CheckPath(string path)
    {
        if ((File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0)
            throw new IOException("用户文档目录不能经过链接或联接点");
    }
    internal static string Folder(string[] parts, bool create)
    {
        if (parts.Length == 0) throw new IOException("缺少目标数据库");
        foreach (var name in parts) CheckName(name);
        var path = Root;
        if (create) Directory.CreateDirectory(path);
        CheckPath(path);
        foreach (var name in parts)
        {
            path = Path.Combine(path, name);
            if (create) Directory.CreateDirectory(path);
            CheckPath(path);
        }
        return path;
    }
    public static string Create(Map request)
    {
        var folder = Folder(request.List("folders"), true);
        var reserved = new HashSet<string>(request.List("reserved"), Paths);
        for (int n = 1; ; n++)
        {
            var path = Path.Combine(folder, "新建文档" + (n == 1 ? "" : " (" + n + ")") + ".md");
            if (reserved.Contains(path) || File.Exists(path) || Directory.Exists(path)) continue;
            path = Path.Combine(Folder(request.List("folders").Concat(new[] { NewSlot() }).ToArray(), true),
                                Path.GetFileName(path));
            using (File.Open(path, FileMode.CreateNew, FileAccess.Write)) return path;
        }
    }
    public static object SaveWebPage(Map request)
    {
        var folder = Folder(request.List("folders"), true);
        var reserved = new HashSet<string>(request.List("reserved"), Paths);
        string raw = Regex.Replace(request.S("name") ?? "", @"[<>:""/\\|?*\x00-\x1f\u202a-\u202e\u2066-\u2069]", " ");
        raw = Regex.Replace(raw, @"\s+", " ").Trim().TrimEnd('.');
        if (raw.Length > 100) raw = raw.Substring(0, 100).TrimEnd('.', ' ');
        if (String.IsNullOrWhiteSpace(raw) ||
            Regex.IsMatch(raw, @"^(CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[0-9¹²³]|LPT[0-9¹²³]) *(\.|$)",
                          RegexOptions.IgnoreCase | RegexOptions.CultureInvariant))
            raw = "网页快照";
        string path;
        for (int n = 1; ; n++)
        {
            path = Path.Combine(folder, raw + (n == 1 ? "" : " (" + n + ")") + ".html");
            if (reserved.Contains(path) || File.Exists(path) || Directory.Exists(path)) continue;
            path = Path.Combine(Folder(request.List("folders").Concat(new[] { NewSlot() }).ToArray(), true),
                                Path.GetFileName(path));
            byte[] bytes = System.Text.Encoding.UTF8.GetBytes(request.S("html"));
            using (var fs = File.Open(path, FileMode.CreateNew, FileAccess.Write))
                fs.Write(bytes, 0, bytes.Length);
            return new { path = path, hash = Disk.Hash(bytes) };
        }
    }
    static string Original(string path)
    {
        if (!Disk.Document(path) || !path.StartsWith(Root + @"\", StringComparison.OrdinalIgnoreCase) ||
            Paths.Equals(Path.GetDirectoryName(path), Root) ||
            !Paths.Equals(Path.GetFullPath(path), path))
            throw new IOException("只能整理用户文档目录中的文档文件");
        CheckName(Path.GetFileName(path));
        Folder(Path.GetDirectoryName(path).Substring(Root.Length + 1).Split('\\'), false);
        CheckPath(path);
        return path;
    }
    static string TargetImage(Map item, string path)
    {
        return Path.Combine(Path.GetDirectoryName(item.S("dest")), "img", Path.GetFileName(path));
    }
    static void CopyImages(Disk.ImageCopies copies, Map item)
    {
        // Leave source copies in place for other documents and Undo.
        string from = Path.Combine(Path.GetDirectoryName(item.S("path")), "img");
        foreach (string path in item.List("assets"))
        {
            if (!Paths.Equals(Path.GetDirectoryName(path), from))
                throw new IOException("随文图片位置已变化，请检查原图");
            CheckPath(from);
            CheckPath(path);
            copies.Copy(path, TargetImage(item, path));
        }
    }
    static void CleanEmpty(string path)
    {
        while (!Paths.Equals(path, Root))
        {
            try
            {
                CheckPath(path);
                Directory.Delete(path, false);
            }
            catch (IOException) { return; }
            catch (UnauthorizedAccessException) { return; }
            path = Path.GetDirectoryName(path);
        }
    }
    public static string[] Move(Map request)
    {
        var moves = ((IEnumerable)request["moves"]).Cast<Map>().ToArray();
        var targets = new HashSet<string>(Paths);
        var originals = new Dictionary<Map, FileStream>();
        var slots = new HashSet<Map>();
        try
        {
            // Hold the exact originals from inspection through rollback. A
            // sharing violation must stop the whole group before the first move.
            foreach (var item in moves)
            {
                string path = Original(item.S("path"));
                string folder = Folder(item.List("folders"), true);
                string slot = item.S("slot");
                if (slot != "")
                {
                    if (!Regex.IsMatch(slot, @"\Adoc-[a-f0-9]{32}\z") ||
                        !Paths.Equals(Path.GetFileName(Path.GetDirectoryName(path)), slot))
                        throw new IOException("文档目录已变化，请重新整理");
                    folder = Path.Combine(folder, slot);
                    if (Directory.Exists(folder) || File.Exists(folder))
                        throw new IOException("目标目录已有同名文件，请先改名再移动");
                    slots.Add(item);
                }
                string dest = Path.Combine(folder, Path.GetFileName(path));
                if (!Paths.Equals(dest, item.S("dest"))) throw new IOException("文档位置已变化，请重新操作");
                if (File.Exists(dest) || Directory.Exists(dest) || !targets.Add(dest))
                    throw new IOException("目标目录已有同名文件，请先改名再移动");
                if (slots.Contains(item)) continue;
                var file = FileLocks.Retry(path, () => Disk.OpenOriginal(path));
                originals.Add(item, file);
                string expected = item.S("hash");
                if (expected != "" && Disk.StreamHash(file) != expected)
                    throw new IOException("整理期间「" + Path.GetFileName(path) + "」已变化，请重新移动");
            }
            using (var copies = new Disk.ImageCopies())
            {
                foreach (var item in moves) if (!slots.Contains(item)) CopyImages(copies, item);
                var done = new Stack<Map>();
                try
                {
                    foreach (var item in moves)
                    {
                        if (slots.Contains(item))
                            Directory.Move(Path.GetDirectoryName(item.S("path")), Path.GetDirectoryName(item.S("dest")));
                        else Disk.MoveOriginal(originals[item], item.S("dest"));
                        done.Push(item);
                    }
                    copies.Commit();
                }
                catch
                {
                    var remaining = new List<string>();
                    foreach (var item in done)
                    {
                        try
                        {
                            if (slots.Contains(item))
                                Directory.Move(Path.GetDirectoryName(item.S("dest")), Path.GetDirectoryName(item.S("path")));
                            else Disk.MoveOriginal(originals[item], item.S("path"));
                        }
                        catch (Exception)
                        {
                            // Another app may have recreated the old path.
                            // Keep only the attachments of stranded originals.
                            remaining.Add(item.S("dest"));
                            foreach (string path in item.List("assets")) copies.Keep(TargetImage(item, path));
                        }
                    }
                    if (remaining.Count > 0) return remaining.ToArray();
                    throw;
                }
            }
        }
        finally
        {
            foreach (var file in originals.Values) file.Dispose();
        }
        foreach (var item in moves)
        {
            string dir = Path.GetDirectoryName(item.S("path"));
            CleanEmpty(slots.Contains(item) ? Path.GetDirectoryName(dir) : dir);
        }
        return new string[0];
    }
}
}
