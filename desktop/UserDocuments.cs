using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using Map = System.Collections.Generic.Dictionary<string, object>;

namespace JunMD
{
// Only individual Markdown originals explicitly created by JunMD participate.
// Never move a directory wholesale: it may contain imports or unrelated files.
static class UserDocuments
{
    public static readonly string Root = Path.Combine(
        Environment.GetEnvironmentVariable("JUNMD_PROFILE") ?? AppDomain.CurrentDomain.BaseDirectory, "UserData");
    static readonly StringComparer Paths = StringComparer.OrdinalIgnoreCase;

    static void CheckName(string name)
    {
        if (String.IsNullOrWhiteSpace(name) || name != name.Trim() || name.EndsWith(".") ||
            name.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0 ||
            Regex.IsMatch(name, @"^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9]) *(\.|$)", RegexOptions.IgnoreCase))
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
            using (File.Open(path, FileMode.CreateNew, FileAccess.Write)) return path;
        }
    }
    static string Original(string path)
    {
        if (!Disk.Markdown(path) || !path.StartsWith(Root + @"\", StringComparison.OrdinalIgnoreCase) ||
            Paths.Equals(Path.GetDirectoryName(path), Root) ||
            !Paths.Equals(Path.GetFullPath(path), path))
            throw new IOException("只能整理用户文档目录中的 Markdown 文件");
        CheckName(Path.GetFileName(path));
        Folder(Path.GetDirectoryName(path).Substring(Root.Length + 1).Split('\\'), false);
        CheckPath(path);
        return path;
    }
    static void CopyImages(string from, string to, string[] assets)
    {
        // Keep the old copy for any other document referencing the same image.
        var images = Path.Combine(from, "img");
        foreach (string path in assets)
        {
            if (!Paths.Equals(Path.GetDirectoryName(path), images) || !Disk.Image(path) ||
                !Regex.IsMatch(Path.GetFileName(path), @"^jun-[0-9a-f]{32}\.\w+$") || !File.Exists(path))
                continue;
            CheckPath(images);
            CheckPath(path);
            var folder = Path.Combine(to, "img");
            Directory.CreateDirectory(folder);
            CheckPath(folder);
            var target = Path.Combine(folder, Path.GetFileName(path));
            if (!File.Exists(target)) File.Copy(path, target);
            else
            {
                CheckPath(target);
                if (Disk.Hash(File.ReadAllBytes(path)) != Disk.Hash(File.ReadAllBytes(target)))
                    throw new IOException("目标目录已有不同的同名图片，未移动文档");
            }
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
    public static void Move(Map request)
    {
        var moves = ((IEnumerable)request["moves"]).Cast<Map>().ToArray();
        var targets = new HashSet<string>(Paths);
        var done = new Stack<Map>();
        try
        {
            foreach (var item in moves)
            {
                string path = Original(item.S("path"));
                string dest = Path.Combine(Folder(item.List("folders"), true), Path.GetFileName(path));
                if (!Paths.Equals(dest, item.S("dest"))) throw new IOException("文档位置已变化，请重新操作");
                if (File.Exists(dest) || Directory.Exists(dest) || !targets.Add(dest))
                    throw new IOException("目标目录已有同名文件，请先改名再移动");
            }
            foreach (var item in moves)
                CopyImages(Path.GetDirectoryName(item.S("path")), Path.GetDirectoryName(item.S("dest")),
                           item.List("assets"));
            foreach (var item in moves)
            {
                File.Move(item.S("path"), item.S("dest"));
                done.Push(item);
            }
        }
        catch
        {
            var remaining = new List<string>();
            foreach (var item in done)
                try { File.Move(item.S("dest"), item.S("path")); }
                catch (Exception) { remaining.Add(item.S("dest")); }
            if (remaining.Count > 0)
                throw new IOException("部分文件无法退回，请在这些位置核对原件：" + String.Join("、", remaining));
            throw;
        }
        foreach (var item in moves) CleanEmpty(Path.GetDirectoryName(item.S("path")));
    }
}
}
