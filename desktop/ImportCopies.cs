using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using Map = System.Collections.Generic.Dictionary<string, object>;

namespace JunMD
{
// Each document has its own relative namespace. Publish the directory only
// after both the original bytes and the referenced resources are in place.
static class ImportCopies
{
    static readonly StringComparer Paths = StringComparer.OrdinalIgnoreCase;
    static readonly Regex Css = new Regex(
        @"(?:url\(\s*|@import\s+)(?:['""]([^'""]+)['""]|([^'""()\s]+))", RegexOptions.IgnoreCase);
    static readonly Regex WebAsset = new Regex(
        @"\.(css|m?js|woff2?|[to]tf|wasm|mp[34]|webm|ogg|wav)$", RegexOptions.IgnoreCase);

    static void CheckLocal(string path)
    {
        if (path.StartsWith(@"\") || path.IndexOf(':', 2) >= 0)
            throw new IOException("仅可复制本机文件");
        for (string p = path; p != null; p = Path.GetDirectoryName(p))
            if ((File.GetAttributes(p) & FileAttributes.ReparsePoint) != 0)
                throw new IOException("不能通过链接或联接点复制文件：" + Path.GetFileName(p));
    }
    static void Copy(string source, string dest, string expected = "")
    {
        CheckLocal(source);
        Directory.CreateDirectory(Path.GetDirectoryName(dest));
        using (var input = File.Open(source, FileMode.Open, FileAccess.Read, FileShare.Read))
        {
            if (expected != "")
            {
                if (Disk.StreamHash(input) != expected) throw new IOException("原文件已变化，请核对后重试");
                input.Position = 0;
            }
            if (Disk.Pdf(source))
            {
                var header = new byte[1028];
                input.Read(header, 0, header.Length);
                if (!Disk.HasPdfHeader(header)) throw new IOException("不是有效的 PDF 文件");
                input.Position = 0;
            }
            using (var output = File.Open(dest, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                input.CopyTo(output);
                output.Flush(true);
            }
            File.SetLastWriteTimeUtc(dest, File.GetLastWriteTimeUtc(source));
        }
    }
    static string StableName(string path)
    {
        return Disk.Hash(Encoding.UTF8.GetBytes(path.ToUpperInvariant())).Substring(0, 32).ToLowerInvariant();
    }
    static bool SameFile(string path, string copy)
    {
        CheckLocal(copy);
        using (var a = File.OpenRead(path))
        using (var b = File.OpenRead(copy))
            return a.Length == b.Length && Disk.StreamHash(a) == Disk.StreamHash(b);
    }
    public static object Inspect(string path)
    {
        if (!Disk.Markdown(path) && !Disk.Html(path)) throw new IOException("不支持的文档类型");
        CheckLocal(path);
        var bytes = File.ReadAllBytes(path);
        Encoding enc;
        string text;
        if (Disk.Html(path))
        {
            enc = Disk.DetectHtmlEncoding(bytes);
            int skip = enc.GetPreamble().Length;
            text = enc.GetString(bytes, skip, bytes.Length - skip);
        }
        else text = Disk.DecodeText(bytes, out enc);
        return new { text, hash = Disk.Hash(bytes) };
    }
    public static object Create(Map request)
    {
        string path = Path.GetFullPath(request.S("path"));
        if (!Disk.Document(path) ||
            path.StartsWith(UserDocuments.Root + @"\", StringComparison.OrdinalIgnoreCase))
            throw new IOException("请选择外部文档");
        var name = Path.GetFileName(path);
        UserDocuments.CheckName(name);
        string root = UserDocuments.Folder(request.List("folders"), true);
        CheckLocal(root);
        bool migration = path.StartsWith(UserDocuments.Legacy + @"\", StringComparison.OrdinalIgnoreCase);
        string id = migration ? "doc-" + StableName(path) : UserDocuments.NewSlot();
        string staged = Path.Combine(root, "." + UserDocuments.NewSlot()), final = Path.Combine(root, id);
        string parent = Path.GetDirectoryName(path).TrimEnd('\\') + @"\";
        bool html = Disk.Html(path);
        var pending = new Queue<string>(request.List("resources"));
        var copied = new HashSet<string>(Paths);
        var redirects = new Dictionary<string, string>(Paths);
        int missing = 0;
        Directory.CreateDirectory(staged);
        try
        {
            Copy(path, Path.Combine(staged, name), request.S("hash"));
            while (pending.Count != 0)
            {
                var source = Path.GetFullPath(pending.Dequeue());
                if (!copied.Add(source)) continue;
                if (!Disk.Image(source) && !(html && WebAsset.IsMatch(source))) continue;
                string rel;
                if (source.StartsWith(parent, StringComparison.OrdinalIgnoreCase))
                    rel = source.Substring(parent.Length);
                else
                {
                    if (html || !Disk.Markdown(path)) continue;
                    rel = @"img\jun-" + StableName(source) + Path.GetExtension(source);
                    redirects[source] = rel;
                }
                foreach (string part in rel.Split('\\')) UserDocuments.CheckName(part);
                if (!File.Exists(source))
                {
                    missing++;
                    continue;
                }
                string dest = Path.Combine(staged, rel);
                Copy(source, dest);
                if (html && source.EndsWith(".css", StringComparison.OrdinalIgnoreCase))
                    foreach (Match match in Css.Matches(File.ReadAllText(dest)))
                    {
                        string url = (match.Groups[1].Value + match.Groups[2].Value).Split('?', '#')[0];
                        if (url == "" || url.Contains(":") || url.StartsWith("/")) continue;
                        string link = Uri.UnescapeDataString(url).Replace('/', '\\');
                        if (!Path.IsPathRooted(link) && !link.Contains(":"))
                            pending.Enqueue(Path.Combine(Path.GetDirectoryName(source), link));
                    }
            }
            // A crash between publication and workspace persistence may
            // leave an entire migration on disk. Never overwrite edits.
            if (migration && Directory.Exists(final))
            {
                foreach (string file in Directory.EnumerateFiles(staged, "*", SearchOption.AllDirectories))
                    if (!SameFile(file, final + file.Substring(staged.Length)))
                        throw new IOException("迁移目标已有不同内容，请核对文件");
            }
            else Directory.Move(staged, final);
            return new { path = Path.Combine(final, name), missing, redirects };
        }
        finally
        {
            if (Directory.Exists(staged)) Directory.Delete(staged, true);
        }
    }
}
}
