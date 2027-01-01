using System;
using System.Collections.Concurrent;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

namespace JunMD
{
// Serves read-only local PDF and interactive HTML files under an isolated
// virtual origin (https://doc.junmd.test) with zero access to JunMD's RPC bridge.
static class DocumentServer
{
    public const string HostName = "doc.junmd.test";
    public const string Origin = "https://" + HostName;
    const string BridgePath = "/__junmd__/htmlBridge.js";
    static readonly UTF8Encoding Utf8 = new UTF8Encoding(false);

    internal sealed class Entry
    {
        public string Token, FullPath, BaseDir, FileName, Kind, Channel;
        public string Url { get { return Origin + "/" + Token + "/" + Uri.EscapeDataString(FileName); } }
    }

    static readonly ConcurrentDictionary<string, Entry> Entries =
        new ConcurrentDictionary<string, Entry>(StringComparer.Ordinal);
    static readonly ConcurrentDictionary<string, string> ByPath =
        new ConcurrentDictionary<string, string>(StringComparer.OrdinalIgnoreCase);

    static readonly Regex MetaCsp = new Regex(
        @"<meta\b[^>]*http-equiv\s*=\s*(['""]?)Content-Security-Policy\1[^>]*>",
        RegexOptions.IgnoreCase | RegexOptions.Singleline);
    static readonly Regex CloseBody = new Regex(@"</body\s*>", RegexOptions.IgnoreCase | RegexOptions.RightToLeft);
    static readonly Regex CloseHtml = new Regex(@"</html\s*>", RegexOptions.IgnoreCase | RegexOptions.RightToLeft);
    static byte[] cachedBridgeBytes;
    static DateTime cachedBridgeMtime;
    static readonly object BridgeLock = new object();
    static byte[] ReadBridge(string file)
    {
        var mtime = File.GetLastWriteTimeUtc(file);
        lock (BridgeLock)
        {
            if (cachedBridgeBytes != null && cachedBridgeMtime == mtime) return cachedBridgeBytes;
        }
        var bytes = File.ReadAllBytes(file);
        lock (BridgeLock)
        {
            cachedBridgeBytes = bytes;
            cachedBridgeMtime = mtime;
        }
        return bytes;
    }

    public static Entry Register(string path, string kind)
    {
        string full = Path.GetFullPath(path);
        string existingToken;
        Entry existing;
        if (ByPath.TryGetValue(full, out existingToken) &&
            Entries.TryGetValue(existingToken, out existing) &&
            existing.Kind == kind)
            return existing;
        var entry = new Entry {
            Token = Guid.NewGuid().ToString("N"),
            FullPath = full,
            BaseDir = Path.GetDirectoryName(full) ?? full,
            FileName = Path.GetFileName(full),
            Kind = kind,
            Channel = Guid.NewGuid().ToString("N")
        };
        Entries[entry.Token] = entry;
        ByPath[full] = entry.Token;
        return entry;
    }

    public static void Release(string token)
    {
        if (String.IsNullOrEmpty(token)) return;
        Entry removed;
        if (Entries.TryRemove(token, out removed))
        {
            string mapped;
            if (ByPath.TryGetValue(removed.FullPath, out mapped) && mapped == token)
                ByPath.TryRemove(removed.FullPath, out mapped);
        }
    }

    public static void Clear()
    {
        Entries.Clear();
        ByPath.Clear();
    }

    public static async Task Handle(CoreWebView2Environment env,
                                    CoreWebView2WebResourceRequestedEventArgs args,
                                    string appVersion)
    {
        var deferral = args.GetDeferral();
        try
        {
            var uri = new Uri(args.Request.Uri);
            string path = uri.AbsolutePath;
            if (path == BridgePath)
            {
                string bridgeFile = Path.Combine(Application.StartupPath, "ui", "htmlBridge.js");
                byte[] script = await Task.Run(() => ReadBridge(bridgeFile));
                args.Response = env.CreateWebResourceResponse(
                    new MemoryStream(script, false), 200, "OK",
                    "Content-Type: application/javascript; charset=utf-8\r\n" +
                    "Cache-Control: no-store\r\n" +
                    "X-Content-Type-Options: nosniff");
                return;
            }
            if (!path.StartsWith("/", StringComparison.Ordinal))
            {
                args.Response = NotFound(env);
                return;
            }
            int slash = path.IndexOf('/', 1);
            if (slash < 0)
            {
                args.Response = NotFound(env);
                return;
            }
            string token = path.Substring(1, slash - 1);
            Entry entry;
            if (!Entries.TryGetValue(token, out entry))
            {
                args.Response = NotFound(env);
                return;
            }
            string rawRel = path.Substring(slash + 1);
            string rel = String.Join("/", rawRel.Split('/').Select(Uri.UnescapeDataString));
            bool isMain = String.Equals(rel, entry.FileName, StringComparison.OrdinalIgnoreCase);

            if (entry.Kind == "pdf")
            {
                if (!isMain)
                {
                    args.Response = NotFound(env);
                    return;
                }
                string range = null;
                try { range = args.Request.Headers.GetHeader("Range"); }
                catch { }
                var res = await Task.Run(() => ReadRangeFile(entry.FullPath, "application/pdf", range, true));
                args.Response = res == null
                    ? NotFound(env)
                    : env.CreateWebResourceResponse(
                          res.Data == null ? null : new MemoryStream(res.Data, 0, res.Length, false),
                          res.Status, res.Reason, res.Headers);
                return;
            }

            if (entry.Kind == "html" && isMain)
            {
                byte[] bytes = await Task.Run(() => Disk.ReadBytesShared(entry.FullPath));
                string html = await Task.Run(() => PrepareHtml(bytes, entry.Channel, appVersion));
                byte[] output = Utf8.GetBytes(html);
                args.Response = env.CreateWebResourceResponse(
                    new MemoryStream(output, false), 200, "OK",
                    "Content-Type: text/html; charset=utf-8\r\n" +
                    "Cache-Control: no-store\r\n" +
                    "Access-Control-Allow-Origin: https://junmd.test");
                return;
            }

            if (entry.Kind == "html")
            {
                string safeRel = rel.Replace('/', Path.DirectorySeparatorChar);
                if (safeRel.IndexOf('\0') >= 0 || safeRel.StartsWith("\\") || Path.IsPathRooted(safeRel))
                {
                    args.Response = NotFound(env);
                    return;
                }
                string rootPrefix = entry.BaseDir.EndsWith("\\") ? entry.BaseDir : entry.BaseDir + "\\";
                string target = Path.GetFullPath(Path.Combine(entry.BaseDir, safeRel));
                if (!target.StartsWith(rootPrefix, StringComparison.OrdinalIgnoreCase))
                {
                    args.Response = NotFound(env);
                    return;
                }
                string ext = Path.GetExtension(target).ToLowerInvariant();
                if (ext == ".mp4" || ext == ".webm" || ext == ".ogg" || ext == ".wav" || ext == ".mp3")
                {
                    string range = null;
                    try { range = args.Request.Headers.GetHeader("Range"); }
                    catch { }
                    var res = await Task.Run(() => {
                        if (!File.Exists(target) || !InsideDirectory(entry.BaseDir, target)) return null;
                        return ReadRangeFile(target, Disk.DocMime(target), range, false);
                    });
                    args.Response = res == null
                        ? NotFound(env)
                        : env.CreateWebResourceResponse(
                              res.Data == null ? null : new MemoryStream(res.Data, 0, res.Length, false),
                              res.Status, res.Reason, res.Headers);
                    return;
                }
                byte[] asset = await Task.Run(() => {
                    if (!File.Exists(target)) return null;
                    if (!InsideDirectory(entry.BaseDir, target)) return null;
                    return Disk.ReadBytesShared(target);
                });
                if (asset == null)
                {
                    args.Response = NotFound(env);
                    return;
                }
                args.Response = env.CreateWebResourceResponse(
                    new MemoryStream(asset, false), 200, "OK",
                    "Content-Type: " + Disk.DocMime(target) + "\r\nCache-Control: no-store");
                return;
            }

            args.Response = NotFound(env);
        }
        catch
        {
            args.Response = NotFound(env);
        }
        finally
        {
            deferral.Complete();
        }
    }

    static bool InsideDirectory(string baseDir, string target)
    {
        var current = new FileInfo(target);
        if ((current.Attributes & FileAttributes.ReparsePoint) != 0) return false;
        string root = Path.GetFullPath(baseDir).TrimEnd('\\');
        for (var dir = current.Directory; dir != null; dir = dir.Parent)
        {
            if ((dir.Attributes & FileAttributes.ReparsePoint) != 0) return false;
            if (String.Equals(dir.FullName.TrimEnd('\\'), root, StringComparison.OrdinalIgnoreCase))
                return true;
        }
        return false;
    }

    static string PrepareHtml(byte[] bytes, string channel, string appVersion)
    {
        string html = Disk.DecodeHtmlText(bytes);
        // Strip meta CSP policies that would block the isolated bridge script
        // or framing by JunMD itself. Never grant access to https://junmd.test.
        html = MetaCsp.Replace(html, "");
        string tag = "<script src=\"" + Origin + BridgePath + "?v=" +
                     Uri.EscapeDataString(appVersion) +
                     "\" data-junmd-channel=\"" + channel + "\" defer></script>";
        Match body = CloseBody.Match(html);
        if (body.Success) return html.Insert(body.Index, tag);
        Match root = CloseHtml.Match(html);
        if (root.Success) return html.Insert(root.Index, tag);
        return html + tag;
    }

    sealed class RangeResult
    {
        public byte[] Data;
        public int Length;
        public int Status;
        public string Reason;
        public string Headers;
    }

    static RangeResult ReadRangeFile(string filePath, string mime, string range, bool cors)
    {
        if (!File.Exists(filePath)) return null;
        string common = "Content-Type: " + mime + "\r\n" +
                        "Accept-Ranges: bytes\r\n" +
                        "Cache-Control: no-store" +
                        (cors
                            ? "\r\nAccess-Control-Allow-Origin: https://junmd.test\r\n" +
                              "Access-Control-Expose-Headers: Accept-Ranges, Content-Range, Content-Length"
                            : "");
        using (var fs = new FileStream(filePath, FileMode.Open, FileAccess.Read,
                                       FileShare.ReadWrite | FileShare.Delete))
        {
            long total = fs.Length;
            if (!String.IsNullOrEmpty(range))
            {
                Match m = Regex.Match(range, @"^bytes=(\d*)-(\d*)$");
                if (m.Success && total > 0)
                {
                    string g1 = m.Groups[1].Value, g2 = m.Groups[2].Value;
                    if (g1 == "" && g2 == "")
                        return new RangeResult { Status = 416, Reason = "Range Not Satisfiable",
                            Headers = common + "\r\nContent-Range: bytes */" + total };
                    long start = 0, end = total - 1, parsed;
                    if (g1 != "")
                    {
                        if (!long.TryParse(g1, out parsed))
                            return new RangeResult { Status = 416, Reason = "Range Not Satisfiable",
                                Headers = common + "\r\nContent-Range: bytes */" + total };
                        start = parsed;
                    }
                    if (g2 != "")
                    {
                        if (!long.TryParse(g2, out parsed))
                            return new RangeResult { Status = 416, Reason = "Range Not Satisfiable",
                                Headers = common + "\r\nContent-Range: bytes */" + total };
                        if (g1 == "")
                        {
                            if (parsed <= 0)
                                return new RangeResult { Status = 416, Reason = "Range Not Satisfiable",
                                    Headers = common + "\r\nContent-Range: bytes */" + total };
                            start = Math.Max(0, total - parsed);
                            end = total - 1;
                        }
                        else end = Math.Min(end, parsed);
                    }
                    if (start >= 0 && start <= end && start < total)
                    {
                        int len = (int)Math.Min(end - start + 1, int.MaxValue);
                        byte[] slice = new byte[len];
                        fs.Seek(start, SeekOrigin.Begin);
                        int read = 0;
                        while (read < len)
                        {
                            int n = fs.Read(slice, read, len - read);
                            if (n == 0) break;
                            read += n;
                        }
                        return new RangeResult {
                            Data = slice, Length = read, Status = 206, Reason = "Partial Content",
                            Headers = common + "\r\nContent-Range: bytes " + start + "-" + (start + read - 1) + "/" + total +
                                      "\r\nContent-Length: " + read
                        };
                    }
                    return new RangeResult { Status = 416, Reason = "Range Not Satisfiable",
                        Headers = common + "\r\nContent-Range: bytes */" + total };
                }
            }
            if (total > int.MaxValue)
                return new RangeResult { Status = 413, Reason = "Payload Too Large", Headers = common };
            int fullLen = (int)total;
            byte[] full = new byte[fullLen];
            int filled = 0;
            while (filled < fullLen)
            {
                int n = fs.Read(full, filled, fullLen - filled);
                if (n == 0) break;
                filled += n;
            }
            return new RangeResult {
                Data = full, Length = filled, Status = 200, Reason = "OK",
                Headers = common + "\r\nContent-Length: " + filled
            };
        }
    }

    static CoreWebView2WebResourceResponse NotFound(CoreWebView2Environment env)
    {
        return env.CreateWebResourceResponse(null, 404, "Not Found", "Cache-Control: no-store");
    }
}
}
