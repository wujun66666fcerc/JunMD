using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Text.RegularExpressions;
using System.Net.Http;
using System.Security.Cryptography;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;
using System.Collections.Generic;
using Map = System.Collections.Generic.Dictionary<string, object>;

namespace JunMD
{
static class Disk
{
    public static readonly string Home =
        Environment.GetEnvironmentVariable("JUNMD_PROFILE") ??
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "JunMD");
    public static readonly string Drafts = Path.Combine(Home, "Drafts");
    static readonly string Session = Path.Combine(Home, "workspace.json");
    static readonly object Gate = new object();
    static readonly object ImageGate = new object();
    static readonly HttpClient Http =
        new HttpClient { Timeout = TimeSpan.FromSeconds(20), MaxResponseContentBufferSize = 52428800 };
    public static bool Markdown(string path)
    {
        return Regex.IsMatch(path, @"\.(md|mdown|markdown|mkd|mdx)$", RegexOptions.IgnoreCase);
    }
    public static bool Pdf(string path)
    {
        return Regex.IsMatch(path, @"\.pdf$", RegexOptions.IgnoreCase);
    }
    public static bool Html(string path)
    {
        return Regex.IsMatch(path, @"\.html?$", RegexOptions.IgnoreCase);
    }
    public static bool Document(string path)
    {
        return Markdown(path) || Pdf(path) || Html(path);
    }
    public static string DocMime(string path)
    {
        switch (Path.GetExtension(path).ToLowerInvariant())
        {
        case ".html":
        case ".htm": return "text/html; charset=utf-8";
        case ".pdf": return "application/pdf";
        case ".css": return "text/css; charset=utf-8";
        case ".js":
        case ".mjs": return "application/javascript; charset=utf-8";
        case ".json": return "application/json; charset=utf-8";
        case ".svg": return "image/svg+xml";
        case ".png": return "image/png";
        case ".jpg":
        case ".jpeg":
        case ".jfif": return "image/jpeg";
        case ".webp": return "image/webp";
        case ".gif": return "image/gif";
        case ".bmp": return "image/bmp";
        case ".ico": return "image/x-icon";
        case ".avif": return "image/avif";
        case ".woff": return "font/woff";
        case ".woff2": return "font/woff2";
        case ".ttf": return "font/ttf";
        case ".otf": return "font/otf";
        case ".wasm": return "application/wasm";
        case ".xml": return "application/xml; charset=utf-8";
        case ".txt": return "text/plain; charset=utf-8";
        case ".mp3": return "audio/mpeg";
        case ".mp4": return "video/mp4";
        case ".webm": return "video/webm";
        case ".ogg": return "audio/ogg";
        case ".wav": return "audio/wav";
        default: return "application/octet-stream";
        }
    }
    // Read read-only PDF/HTML files without keeping any lock on disk.
    public static byte[] ReadBytesShared(string path)
    {
        using (var fs = new FileStream(path, FileMode.Open, FileAccess.Read,
                                       FileShare.ReadWrite | FileShare.Delete))
        using (var ms = new MemoryStream((int)Math.Min(fs.Length, int.MaxValue)))
        {
            fs.CopyTo(ms);
            return ms.ToArray();
        }
    }
    public static bool Image(string path)
    {
        return Regex.IsMatch(path, @"\.(png|jpe?g|webp|gif|bmp|svg|avif|ico|jfif)$", RegexOptions.IgnoreCase);
    }
    public static string Mime(string path)
    {
        var mime = DocMime(path);
        return mime.StartsWith("image/", StringComparison.Ordinal) ? mime : "image/" + Path.GetExtension(path).ToLowerInvariant().TrimStart('.');
    }
    public static string Hash(byte[] data)
    {
        using (var sha = SHA256.Create()) return BitConverter.ToString(sha.ComputeHash(data)).Replace("-", "");
    }
    // Validate the containers that boot needs before choosing the primary.
    // Older sessions omit entire sections. Leave future versions untouched.
    static bool Rows(object value, Func<Map, bool> valid)
    {
        var list = value as System.Collections.IList;
        return list != null && list.Cast<object>().All(x => x is Map && valid((Map)x));
    }
    static bool TreeEntry(Map item)
    {
        return item.ContainsKey("children") && Rows(item["children"], TreeEntry);
    }
    static bool Layout(object value)
    {
        var split = value as Map;
        if (split == null) return false;
        if (!split.ContainsKey("pane"))
            return split.ContainsKey("a") && split.ContainsKey("b") && Layout(split["a"]) && Layout(split["b"]);
        var pane = split["pane"] as Map;
        // A bad bookmark or history item must not send intact drafts
        // back to an older backup. The page repairs each view separately.
        return pane != null && pane.ContainsKey("id") && pane["id"] is string &&
               pane.ContainsKey("doc") && pane["doc"] is string;
    }
    static bool LineEnding(object value)
    {
        string text = value as string;
        return text == "\n" || text == "\r\n" || text == "\r";
    }
    static bool ValidDraft(Map entry)
    {
        if (!entry.ContainsKey("text") || !(entry["text"] is string)) return false;
        if (entry.ContainsKey("eol") && !LineEnding(entry["eol"])) return false;
        if (!entry.ContainsKey("endings") || entry["endings"] == null) return true;
        var endings = entry["endings"] as System.Collections.IList;
        return endings != null && endings.Cast<object>().All(LineEnding);
    }
    static bool ValidWorkspace(Map workspace)
    {
        if (workspace == null || !workspace.ContainsKey("version")) return false;
        if (!Object.Equals(workspace["version"], 1)) return true;
        if (workspace.ContainsKey("tree") && !Rows(workspace["tree"], TreeEntry)) return false;
        if (workspace.ContainsKey("layout") && !Layout(workspace["layout"])) return false;
        // The page repairs individual notes. Falling back here for a bad
        // note would hide newer drafts in an otherwise valid workspace.
        foreach (var key in new[] { "records", "unsaved" })
        {
            if (!workspace.ContainsKey(key)) continue;
            var records = workspace[key] as Map;
            if (records == null) return false;
            foreach (var value in records.Values)
            {
                var entry = value as Map;
                if (entry == null) return false;
                if (key == "unsaved" && !ValidDraft(entry)) return false;
            }
        }
        return true;
    }
    internal sealed class Workspace
    {
        public string Json;
        public bool Damaged;
        public Dictionary<string, object> Preloaded;
    }
    static void CollectLayoutDocs(object layoutObj, HashSet<string> ids)
    {
        var split = layoutObj as Map;
        if (split == null) return;
        if (split.ContainsKey("pane"))
        {
            var pane = split["pane"] as Map;
            if (pane != null && pane.ContainsKey("doc"))
            {
                string doc = pane["doc"] as string;
                if (!String.IsNullOrEmpty(doc)) ids.Add(doc);
            }
            return;
        }
        if (split.ContainsKey("a")) CollectLayoutDocs(split["a"], ids);
        if (split.ContainsKey("b")) CollectLayoutDocs(split["b"], ids);
    }
    public static Workspace StateAndPreload(string[] args)
    {
        Map ws;
        var session = State(out ws);
        try
        {
            var paths = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            if (ws != null)
            {
                var docIds = new HashSet<string>(StringComparer.Ordinal);
                if (ws.ContainsKey("layout")) CollectLayoutDocs(ws["layout"], docIds);
                if (docIds.Count > 0 && ws.ContainsKey("records") && ws["records"] is Map)
                {
                    var recs = (Map)ws["records"];
                    foreach (var did in docIds)
                    {
                        if (!recs.ContainsKey(did)) continue;
                        var rec = recs[did] as Map;
                        if (rec == null) continue;
                        string p = rec.S("path");
                        if (!String.IsNullOrEmpty(p) && Markdown(p) && File.Exists(p))
                            paths.Add(Path.GetFullPath(p));
                    }
                }
            }
            if (args != null)
            {
                foreach (var arg in args)
                {
                    if (!String.IsNullOrEmpty(arg) && Markdown(arg) && File.Exists(arg))
                        paths.Add(Path.GetFullPath(arg));
                }
            }
            if (paths.Count > 0)
            {
                var selected = paths.Take(4).ToArray();
                var preloaded = new System.Collections.Concurrent.ConcurrentDictionary<string, object>(StringComparer.OrdinalIgnoreCase);
                Parallel.ForEach(selected, p =>
                {
                    try
                    {
                        var info = new FileInfo(p);
                        if (!info.Exists || info.Length > 32 * 1024 * 1024) return;
                        var data = Read(p);
                        if (data != null) preloaded[p.ToLowerInvariant()] = data;
                    }
                    catch { }
                });
                if (preloaded.Count > 0)
                    session.Preloaded = new Dictionary<string, object>(preloaded, StringComparer.OrdinalIgnoreCase);
            }
        }
        catch { }
        return session;
    }
    public static Workspace State()
    {
        Map ignored;
        return State(out ignored);
    }
    static Workspace State(out Map parsed)
    {
        parsed = null;
        var session = new Workspace();
        foreach (var f in new[] { Session, Session + ".bak" })
        {
            // File.Exists also returns false on access errors. Do not let an
            // unreadable primary be replaced by an older or empty workspace.
            string json;
            try { json = FileLocks.Retry(f, () => File.ReadAllText(f), "请在解除占用后重试。"); }
            catch (FileNotFoundException) { continue; }
            catch (DirectoryNotFoundException) { continue; }
            catch (UnauthorizedAccessException error)
            {
                throw new IOException("无法读取「" + Path.GetFileName(f) + "」，请检查文件和访问权限后重试。", error);
            }
            try
            {
                var workspace = Json.Deserialize<Map>(json);
                if (!ValidWorkspace(workspace))
                    throw new InvalidDataException("工作区内容不完整");
                session.Json = json;
                parsed = workspace;
                return session;
            }
            catch (Exception error)
            {
                if (!(error is ArgumentException || error is InvalidOperationException ||
                      error is InvalidDataException))
                    throw;
                // Don't rotate a damaged primary over the healthy backup on the next save.
                File.Move(f, f + ".damaged-" + DateTime.UtcNow.Ticks);
                session.Damaged = true;
            }
        }
        return session;
    }
    // Both files can rotate on subsequent saves. Copy the originals
    // before trying to fill gaps in a readable workspace. If State()
    // selected the backup, it already set aside the damaged primary.
    static string KeepWorkspace(bool fromBackup)
    {
        string suffix = ".damaged-" + DateTime.UtcNow.Ticks;
        Func<string, string> copy = source => FileLocks.Retry(source, () => {
            string kept = source + suffix;
            File.Copy(source, kept);
            return kept;
        });
        string backup = Session + ".bak";
        if (fromBackup)
        {
            copy(backup);
            return null;
        }
        copy(Session);
        try { return File.ReadAllText(copy(backup)); }
        catch (FileNotFoundException) { return null; }
    }
    static bool WriteState(byte[][] prefix, string json)
    {
        string tmp = Session + ".tmp";
        // Reuse the unchanged UTF-8 bytes without allocating the complete
        // workspace (or encoding every record again) on each edit.
        using (var output = new FileStream(tmp, FileMode.Create, FileAccess.Write, FileShare.Read))
        {
            if (prefix != null)
                foreach (var part in prefix) output.Write(part, 0, part.Length);
            using (var writer = new StreamWriter(output)) writer.Write(json);
        }
        if (File.Exists(Session))
            File.Replace(tmp, Session, Session + ".bak", true);
        else
            File.Move(tmp, Session);
        return true;
    }
    public static bool SaveWorkspace(byte[][] prefix, string json)
    {
        return FileLocks.Retry(Session, () => WriteState(prefix, json));
    }
    // Independent of workspace backup/restore. First line is the last version
    // actually opened. Older entries prevent announcements repeating on rollback.
    static readonly string Versions = Path.Combine(Home, "used-versions");
    // A release can be acknowledged before its tour is even started.
    static readonly string Tour = Path.Combine(Home, "tour-version");
    public static string TourVersion()
    {
        try { return File.Exists(Tour) ? File.ReadAllText(Tour).Trim() : ""; }
        catch (IOException) { return ""; }
        catch (UnauthorizedAccessException) { return ""; }
    }
    internal static void WriteAtomicBytes(string path, byte[] bytes)
    {
        SafeFileWrite.WriteAtomicBytes(path, bytes);
    }
    internal static void WriteAtomicText(string path, string text)
    {
        SafeFileWrite.WriteAtomicText(path, text);
    }
    public static void RememberTour(string current)
    {
        Version prior;
        var seen = TourVersion();
        if (Regex.IsMatch(seen, @"^[0-9]{1,5}\.[0-9]{1,5}\.[0-9]{1,5}$") &&
            Version.TryParse(seen, out prior) && prior >= new Version(current)) return;
        WriteAtomicText(Tour, current);
    }
    public static string[] UsedVersions()
    {
        if (!File.Exists(Versions)) return new string[0];
        return File.ReadLines(Versions).Where(v => Regex.IsMatch(v, @"^[0-9]{1,5}\.[0-9]{1,5}\.[0-9]{1,5}$"))
            .Distinct().ToArray();
    }
    public static void RememberVersion(string current)
    {
        var used = UsedVersions();
        if (used.FirstOrDefault() == current) return;
        WriteAtomicText(Versions, String.Join(Environment.NewLine, new[] { current }.Concat(used.Where(v => v != current))) + Environment.NewLine);
    }
    // Longest signatures first. UTF-32LE starts with the UTF-16LE preamble.
    static readonly Encoding[] UnicodeFormats = {
        new UTF32Encoding(false, true, true), new UTF32Encoding(true, true, true),
        new UnicodeEncoding(false, true, true), new UnicodeEncoding(true, true, true),
        new UTF8Encoding(true, true)
    };
    static readonly Encoding Plain = new UTF8Encoding(false, true);
    static readonly Encoding Chinese =
        Encoding.GetEncoding(54936, EncoderFallback.ExceptionFallback, DecoderFallback.ExceptionFallback);
    static readonly Encoding[] Codecs = UnicodeFormats.Concat(new[] { Plain, Chinese }).ToArray();
    internal static Encoding Decode(byte[] bytes)
    {
        foreach (var format in UnicodeFormats)
        {
            var signature = format.GetPreamble();
            if (bytes.Take(signature.Length).SequenceEqual(signature))
                return format;
        }
        try
        {
            Plain.GetCharCount(bytes);
            return Plain;
        }
        catch (DecoderFallbackException)
        {
            return Chinese;
        }
    }
    internal static string DecodeText(byte[] bytes, out Encoding enc)
    {
        foreach (var format in UnicodeFormats)
        {
            var signature = format.GetPreamble();
            if (bytes.Take(signature.Length).SequenceEqual(signature))
            {
                enc = format;
                return format.GetString(bytes, signature.Length, bytes.Length - signature.Length);
            }
        }
        try
        {
            enc = Plain;
            return Plain.GetString(bytes);
        }
        catch (DecoderFallbackException)
        {
            enc = Chinese;
            return Chinese.GetString(bytes);
        }
    }
    static string Name(Encoding enc)
    {
        if (enc == Plain) return "utf-8";
        if (enc == Chinese) return "gb18030";
        return enc.CodePage == 65001 ? "bom" : enc.WebName;
    }
    static readonly Encoding Utf8Replace = new UTF8Encoding(false, false);
    static readonly Encoding ChineseReplace = Encoding.GetEncoding(54936, EncoderFallback.ExceptionFallback,
                                                                   DecoderFallback.ReplacementFallback);
    internal static string DecodeHtmlText(byte[] bytes)
    {
        Encoding used;
        return DecodeHtmlText(bytes, out used);
    }
    internal static string DecodeHtmlText(byte[] bytes, out Encoding used)
    {
        foreach (var format in UnicodeFormats)
        {
            var signature = format.GetPreamble();
            if (bytes.Take(signature.Length).SequenceEqual(signature))
            {
                try
                {
                    used = format;
                    return format.GetString(bytes, signature.Length, bytes.Length - signature.Length);
                }
                catch (DecoderFallbackException) { break; }
            }
        }
        int probeLen = Math.Min(bytes.Length, 4096);
        string head = Encoding.ASCII.GetString(bytes, 0, probeLen);
        var match = Regex.Match(head, @"<meta\b[^>]*\bcharset\s*=\s*['""]?\s*([a-zA-Z0-9_-]+)",
                                RegexOptions.IgnoreCase);
        if (!match.Success)
            match = Regex.Match(head, @"content\s*=\s*['""][^'""]*charset\s*=\s*([a-zA-Z0-9_-]+)",
                                RegexOptions.IgnoreCase);
        bool preferChinese = false;
        if (match.Success)
        {
            string label = match.Groups[1].Value.ToLowerInvariant();
            if (label == "gbk" || label == "gb2312" || label == "gb18030" || label == "x-gbk")
            {
                preferChinese = true;
                try { used = Chinese; return Chinese.GetString(bytes); } catch (DecoderFallbackException) { }
            }
            else if (label == "utf-8" || label == "utf8")
            {
                try { used = Plain; return Plain.GetString(bytes); } catch (DecoderFallbackException) { }
            }
        }
        try { used = Plain; return Plain.GetString(bytes); } catch (DecoderFallbackException) { }
        try { used = Chinese; return Chinese.GetString(bytes); } catch (DecoderFallbackException) { }
        used = preferChinese ? Chinese : Plain;
        return (preferChinese ? ChineseReplace : Utf8Replace).GetString(bytes);
    }
    static string ExtractHtmlSearchText(byte[] bytes)
    {
        string html = DecodeHtmlText(bytes);
        html = Regex.Replace(html, @"<!--[\s\S]*?-->", " ");
        html = Regex.Replace(html, @"<(script|style|noscript)\b[^>]*>[\s\S]*?</\1\s*>", " ",
                             RegexOptions.IgnoreCase);
        html = Regex.Replace(html, @"<[^>]+>", " ");
        html = System.Net.WebUtility.HtmlDecode(html);
        return Regex.Replace(html, @"\s+", " ").Trim();
    }
    internal static bool HasPdfHeader(byte[] bytes)
    {
        int limit = Math.Min(bytes.Length - 4, 1024);
        for (int i = 0; i < limit; i++)
        {
            if (bytes[i] == '%' && bytes[i + 1] == 'P' && bytes[i + 2] == 'D' &&
                bytes[i + 3] == 'F' && bytes[i + 4] == '-')
                return true;
        }
        return false;
    }
    static object Read(string path, string knownHash = null)
    {
        if (!Document(path))
            throw new IOException("请选择 Markdown、PDF 或 HTML 文档");
        if (Pdf(path))
        {
            string pdfHash;
            long pdfLen;
            string pdfStamp;
            using (var fs = new FileStream(path, FileMode.Open, FileAccess.Read,
                                           FileShare.ReadWrite | FileShare.Delete))
            {
                pdfLen = fs.Length;
                var header = new byte[Math.Min(1028, (int)Math.Min(pdfLen, 1028))];
                int read = fs.Read(header, 0, header.Length);
                if (read < 5 || !HasPdfHeader(header))
                    throw new InvalidDataException("不是有效的 PDF 文件，请检查原件");
                fs.Position = 0;
                pdfHash = StreamHash(fs);
            }
            if (pdfHash == knownHash)
                return null;
            pdfStamp = Stamp(new FileInfo(path));
            var entry = DocumentServer.Register(path, "pdf");
            return new { text = "", hash = pdfHash, encoding = "binary", kind = "pdf",
                         size = pdfLen, stamp = pdfStamp, url = entry.Url, token = entry.Token };
        }
        if (Html(path))
        {
            var htmlBytes = ReadBytesShared(path);
            var htmlHash = Hash(htmlBytes);
            if (htmlHash == knownHash)
                return null;
            Encoding htmlEnc;
            DecodeHtmlText(htmlBytes, out htmlEnc);
            var htmlStamp = Stamp(new FileInfo(path));
            var entry = DocumentServer.Register(path, "html");
            return new { text = "", hash = htmlHash, encoding = Name(htmlEnc), kind = "html",
                         size = htmlBytes.Length, stamp = htmlStamp, url = entry.Url, token = entry.Token,
                         channel = entry.Channel };
        }
        var bytes = File.ReadAllBytes(path);
        var hash = Hash(bytes);
        if (hash == knownHash)
            return null;
        try
        {
            Encoding enc;
            string text = DecodeText(bytes, out enc);
            var mdStamp = Stamp(new FileInfo(path));
            return new { text = text, hash = hash, encoding = Name(enc), kind = "md", stamp = mdStamp };
        }
        catch (DecoderFallbackException)
        {
            throw new InvalidDataException("文件编码不完整或不匹配，请检查原件或转换编码后重试");
        }
    }
    static string Stamp(FileInfo f)
    {
        return f.LastWriteTimeUtc.Ticks + ":" + f.Length + ":" + f.CreationTimeUtc.Ticks;
    }
    // Called on the disk worker only for visible files. Idle checks read
    // metadata, never the body. Retry transient locks and replace-by-rename.
    static object Refresh(string path, Map m)
    {
        if (!Document(path))
            return null;
        var f = new FileInfo(path);
        if (!f.Exists)
            return new { unavailable = true };
        string stamp = Stamp(f);
        if (stamp == m.S("stamp"))
            return null;
        // Some writers truncate and then reopen. Allow a longer settling
        // interval for an empty file, without hiding an intentional clear.
        var age = (DateTime.UtcNow - f.LastWriteTimeUtc).TotalMilliseconds;
        if (age >= 0 && age < (f.Length == 0 ? 1100 : 150))
            return null;
        var data = Read(path, m.S("hash"));
        f.Refresh();
        if (!f.Exists || Stamp(f) != stamp)
            return null;
        return new { stamp, data };
    }
    public static string StreamHash(Stream stream)
    {
        using (var sha = SHA256.Create()) return BitConverter.ToString(sha.ComputeHash(stream)).Replace("-", "");
    }
    // Do not reopen a path for deletion after confirming the content of an earlier handle.
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern SafeFileHandle CreateFile(string path, uint access, FileShare share, IntPtr security,
                                            FileMode mode, uint flags, IntPtr template);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool SetFileInformationByHandle(SafeFileHandle file, int kind, byte[] data, uint size);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool GetFileInformationByHandleEx(SafeFileHandle file, int kind, byte[] data, uint size);
    // A link must never redirect a rename or deletion to its target.
    // Ordinary cloud placeholders do not redirect their name.
    static bool RedirectsName(SafeFileHandle file)
    {
        const int fileAttributeTagInfo = 9;
        var info = new byte[8];
        if (!GetFileInformationByHandleEx(file, fileAttributeTagInfo, info, (uint)info.Length))
            throw new IOException("无法确认文件链接的目标，请核对原件。");
        return (BitConverter.ToUInt32(info, 4) & 0x20000000) != 0;
    }
    static bool RemoveOnClose(SafeFileHandle file)
    {
        const int fileDispositionInfo = 4;
        return SetFileInformationByHandle(file, fileDispositionInfo, new byte[] { 1 }, 1);
    }
    internal static FileStream OpenOriginal(string path, FileShare share = FileShare.None)
    {
        const uint readAndDelete = 0x80000000 | 0x10000, openPoint = 0x00200000;
        var handle = CreateFile(path, readAndDelete, share, IntPtr.Zero, FileMode.Open, openPoint, IntPtr.Zero);
        try
        {
            if (handle.IsInvalid)
            {
                int code = Marshal.GetLastWin32Error();
                throw new IOException(new System.ComponentModel.Win32Exception(code).Message,
                                      unchecked((int)0x80070000) | code);
            }
            if ((File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0 && RedirectsName(handle))
                throw new IOException("当前文件是符号链接，请打开链接指向的原件或另存。");
            return new FileStream(handle, FileAccess.Read);
        }
        catch
        {
            handle.Dispose();
            throw;
        }
    }
    static void DeleteVerified(string path, string hash, FileShare share = FileShare.None)
    {
        using (var input = OpenOriginal(path, share))
        {
            if (StreamHash(input) != hash)
                throw new IOException("文件已变化，请重新核实");
            if (!RemoveOnClose(input.SafeFileHandle))
                throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
        }
    }
    // FILE_RENAME_INFO: no replacement, null root (absolute path), DWORD
    // byte length, then UTF-16. The first two fields are pointer-aligned.
    internal static void MoveOriginal(FileStream original, string target)
    {
        const int fileRenameInfo = 3;
        int lengthAt = IntPtr.Size * 2, nameAt = lengthAt + sizeof(int);
        int length = Encoding.Unicode.GetByteCount(target);
        var data = new byte[nameAt + length + 2];
        BitConverter.GetBytes(length).CopyTo(data, lengthAt);
        Encoding.Unicode.GetBytes(target, 0, target.Length, data, nameAt);
        if (!SetFileInformationByHandle(original.SafeFileHandle, fileRenameInfo, data, (uint)data.Length))
            throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
    }
    static object Save(Map m)
    {
        var path = m.S("path");
        if (!Markdown(path))
            throw new IOException("请保留 Markdown 扩展名");
        var enc = m.S("encoding");
        var codec = enc == "" ? Plain :
            Codecs.FirstOrDefault(f => String.Equals(Name(f), enc, StringComparison.OrdinalIgnoreCase));
        if (codec == null)
            throw new IOException("无法保留原编码，未写入文件");
        var text = m.S("text");
        var preamble = codec.GetPreamble();
        byte[] bytes;
        if (preamble.Length == 0) bytes = codec.GetBytes(text);
        else
        {
            bytes = new byte[preamble.Length + codec.GetByteCount(text)];
            preamble.CopyTo(bytes, 0);
            codec.GetBytes(text, 0, text.Length, bytes, preamble.Length);
        }
        if (m.ContainsKey("attachments") && m["attachments"] != null)
            return SaveWithImages(m, path, bytes);
        var retained = WriteChecked(path, m.S("hash"), bytes);
        var hash = Hash(bytes);
        if (retained == null) return hash;
        return new { hash = hash, images = new object[0], retained = retained };
    }
    static SafeFileHandle CreateForWrite(string path)
    {
        const uint writeAndDelete = 0x40000000 | 0x10000;
        var handle = CreateFile(path, writeAndDelete, FileShare.None, IntPtr.Zero,
                                FileMode.CreateNew, 0, IntPtr.Zero);
        if (!handle.IsInvalid)
            return handle;
        int error = Marshal.GetLastWin32Error();
        handle.Dispose();
        throw new System.ComponentModel.Win32Exception(error);
    }
    // Preserve exact handles until the Markdown write or the entire group
    // move commits. A shared image may have more than one destination owner.
    internal sealed class ImageCopies : IDisposable
    {
        readonly List<FileStream> streams = new List<FileStream>();
        readonly Dictionary<string, SafeFileHandle> created = new Dictionary<string, SafeFileHandle>(StringComparer.OrdinalIgnoreCase);
        readonly HashSet<string> retained = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        readonly Dictionary<string, string> hashes = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        bool committed;

        public void Commit() { committed = true; }
        public void Keep(string path) { retained.Add(path); }

        public string Copy(string src, string dest, string expected = "")
        {
            if (!Image(src) || !Regex.IsMatch(Path.GetFileName(src), @"^jun-[0-9a-f]{32}\.\w+$", RegexOptions.IgnoreCase))
                throw new IOException("无法保留随文图片名，请检查图片来源");
            string folder = Path.GetDirectoryName(dest);
            Directory.CreateDirectory(folder);
            if ((File.GetAttributes(folder) & FileAttributes.ReparsePoint) != 0)
                throw new IOException("目标 img 目录是链接或联接点，请另选位置");
            using (var input = FileLocks.Retry(src, () => File.OpenRead(src)))
            {
                string hash = StreamHash(input), presentHash;
                if (expected != "" && expected != hash)
                    throw new IOException("待恢复的图片已变化，请检查原图");
                if (!hashes.TryGetValue(dest, out presentHash))
                {
                    if (File.Exists(dest))
                    {
                        if ((File.GetAttributes(dest) & FileAttributes.ReparsePoint) != 0)
                            throw new IOException("目标图片是链接，请另选位置");
                        var present = FileLocks.Retry(dest, () => File.OpenRead(dest));
                        streams.Add(present);
                        presentHash = StreamHash(present);
                    }
                    else
                    {
                        var handle = CreateForWrite(dest);
                        created.Add(dest, handle);
                        var output = new FileStream(handle, FileAccess.Write);
                        streams.Add(output);
                        input.Position = 0;
                        input.CopyTo(output);
                        output.Flush(true);
                        presentHash = hash;
                    }
                    hashes.Add(dest, presentHash);
                }
                if (presentHash != hash) throw new IOException("图片重名，未覆盖");
                return hash;
            }
        }
        public void Dispose()
        {
            bool cleanupFailed = false;
            if (!committed)
                foreach (var entry in created)
                    if (!retained.Contains(entry.Key) && !RemoveOnClose(entry.Value)) cleanupFailed = true;
            foreach (var stream in streams)
            {
                try { stream.Dispose(); }
                catch (IOException) { cleanupFailed = true; }
            }
            foreach (var handle in created.Values) handle.Dispose();
            if (cleanupFailed)
                throw new IOException((committed ? "图片关闭失败，请检查 " : "部分新图片无法移除，请检查 ") +
                    String.Join("、", hashes.Keys.Concat(created.Keys).Select(p => Path.GetDirectoryName(p)).Distinct()));
        }
    }
    static object SaveWithImages(Map m, string path, byte[] bytes)
    {
        var images = new List<object>();
        string folder = Path.Combine(Path.GetDirectoryName(path), "img");
        using (var copies = new ImageCopies())
        {
            foreach (var asset in ((System.Collections.IEnumerable)m["attachments"]).Cast<Map>())
            {
                string src = asset.S("path"), dest = Path.Combine(folder, Path.GetFileName(src));
                string hash = copies.Copy(src, dest, asset.S("hash"));
                images.Add(new { path = dest, hash });
            }
            var retained = WriteChecked(path, m.S("hash"), bytes, installed: copies.Commit);
            return new { hash = Hash(bytes), images, retained = retained };
        }
    }
    public static long Modified(string path)
    {
        return new DateTimeOffset(File.GetLastWriteTimeUtc(path)).ToUnixTimeMilliseconds();
    }
    // ReplaceFile can follow an already opened handle to a renamed file
    // and then overwrite the new occupant of its former name. Use it only
    // on a private name, to keep the original ACL, streams and creation time.
    static void ReplaceChecked(string path, string tmp, byte[] bytes, string expected, long? expectedTime,
                               CancellationToken token)
    {
        string staged = tmp + ".stage", backup = tmp + ".bak";
        if (!File.Exists(path))
            throw new IOException("原文件已移动或删除，请另存或重新定位");
        var attributes = File.GetAttributes(path);
        if ((attributes & FileAttributes.ReadOnly) != 0)
            throw new IOException("文件为只读，请另存或解除只读后重试");
        using (var original = OpenOriginal(path, FileShare.Read))
        {
            if (StreamHash(original) != expected || (expectedTime.HasValue && Modified(path) != expectedTime))
                throw new IOException("外部版本已更改，未覆盖磁盘内容");
            token.ThrowIfCancellationRequested();
            MoveOriginal(original, staged);
        }
        bool prepared = false;
        try
        {
            File.Replace(tmp, staged, backup, true);
            prepared = true;
            File.Move(staged, path); // Never replace a file created in the meantime.
        }
        catch (Exception error)
        {
            // ReplaceFile itself can fail after renaming the original.
            string previous = prepared || File.Exists(backup) ? backup : staged;
            try { File.Move(previous, path); }
            catch (Exception restore)
            {
                if (!File.Exists(previous)) throw new IOException("保存时原件被移走，请核对版本或另存。", restore);
                var conflict = new IOException("保存时文件已变化，未覆盖新文件。原件保留在 " + previous, restore);
                conflict.Data["backup"] = previous;
                throw conflict;
            }
            finally
            {
                if (prepared && File.Exists(staged)) DeleteVerified(staged, Hash(bytes), FileShare.Read);
            }
            // Only retry a transient lock if the input is still in place.
            if (prepared || !File.Exists(tmp))
                throw new IOException("写入失败，已还原原件。请重试或另存。", error);
            throw;
        }
    }
    public static string WriteChecked(string path, string expected, byte[] bytes,
                                    CancellationToken token = default(CancellationToken),
                                    long? modified = null, long? expectedTime = null, Action installed = null)
    {
        var tmp = Path.Combine(Path.GetDirectoryName(path), "." + Guid.NewGuid() + ".tmp");
        // A write or flush can fail partway through. Discard only the
        // incomplete file we still have open, never a reopened path.
        using (var handle = CreateForWrite(tmp))
        using (var t = new FileStream(handle, FileAccess.Write))
        {
            try
            {
                t.Write(bytes, 0, bytes.Length);
                t.Flush(true);
            }
            catch
            {
                RemoveOnClose(handle);
                throw;
            }
        }
        try
        {
            // Long exports must not block the editor's autosave gate.
            if (modified.HasValue)
                File.SetLastWriteTimeUtc(tmp, DateTimeOffset.FromUnixTimeMilliseconds(modified.Value).UtcDateTime);
            FileLocks.Retry(path, () => {
                lock (Gate)
                {
                    token.ThrowIfCancellationRequested();
                    if (expected == "")
                    {
                        if (File.Exists(path)) throw new IOException("外部版本已更改，未覆盖磁盘内容");
                        File.Move(tmp, path);
                    }
                    else ReplaceChecked(path, tmp, bytes, expected, expectedTime, token);
                    return true;
                }
            });
        }
        catch
        {
            if (File.Exists(tmp)) DeleteVerified(tmp, Hash(bytes), FileShare.Read);
            throw;
        }
        if (installed != null) installed();
        // The destination and its assets are committed. A scanner
        // holding the old file cannot turn success into a stale hash.
        if (expected == "") return null;
        string backup = tmp + ".bak";
        try
        {
            FileLocks.Retry(backup, () => {
                DeleteVerified(backup, expected, FileShare.Read);
                return true;
            });
        }
        catch (Exception e)
        {
            if (!(e is IOException || e is UnauthorizedAccessException ||
                  e is System.ComponentModel.Win32Exception)) throw;
            if (File.Exists(backup)) return backup;
        }
        return null;
    }
    public static byte[] Fetch(string src, out string ext)
    {
        if (src.StartsWith("data:image/"))
        {
            ext = src.Split(';') [0].Split('/') [1].Split('+')[0];
            return Convert.FromBase64String(src.Substring(src.IndexOf(',') + 1));
        }
        if (Regex.IsMatch(src, @"^https?://", RegexOptions.IgnoreCase))
        {
            using (var res = Http.GetAsync(src).GetAwaiter().GetResult())
            {
                res.EnsureSuccessStatusCode();
                var type = res.Content.Headers.ContentType;
                if (type == null || !type.MediaType.StartsWith("image/"))
                    throw new IOException("来源未返回图片");
                ext = type.MediaType.Split('/') [1].Split('+')[0];
                return res.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult();
            }
        }
        if (!Image(src))
            throw new IOException("不是可识别的图片");
        ext = Path.GetExtension(src).Substring(1);
        return File.ReadAllBytes(src);
    }
    static object Import(Map m)
    {
        string src = m.S("src"), dir = m.S("path"), ext;
        byte[] bytes = Fetch(src, out ext);
        if (!Image("a." + ext) || !Regex.IsMatch(ext, "^[a-zA-Z0-9]+$"))
            throw new IOException("不支持此图片格式");
        lock (ImageGate)
        {
            if (m.S("reuse") == "True" && src.StartsWith("data:image/"))
            {
                var match = Originals.Match(m, bytes);
                if (match != null)
                    return new { path = match, reused = true };
            }
            return StoreImage(src, dir, ext, bytes);
        }
    }
    static object StoreImage(string src, string dir, string ext, byte[] bytes)
    {
        if (dir == "")
            dir = Drafts;
        string targetDir = Path.Combine(dir, "img");
        Directory.CreateDirectory(targetDir);
        string name = src.StartsWith(Drafts + @"\", StringComparison.OrdinalIgnoreCase)
                          ? Path.GetFileName(src)
                          : "jun-" + Guid.NewGuid().ToString("N") + "." + ext;
        string target = Path.Combine(targetDir, name);
        if (!File.Exists(target))
        {
            using (var f = new FileStream(target, FileMode.CreateNew)) f.Write(bytes, 0, bytes.Length);
        }
        else if (Hash(File.ReadAllBytes(target)) != Hash(bytes))
            throw new IOException("图片重名，未覆盖");
        return new { path = target, hash = Hash(bytes) };
    }
    // Conservatively reject a candidate even if another document only mentions its basename.
    static bool Exclusive(string path, string hash, string[] universe, string[] removing)
    {
        if (!Regex.IsMatch(path, @"\\img\\jun-[0-9a-f]{32}\.\w+$") || !Image(path) || !File.Exists(path) ||
            Hash(File.ReadAllBytes(path)) != hash)
            return false;
        var dir = Directory.GetParent(Path.GetDirectoryName(path)).FullName;
        if ((File.GetAttributes(Path.GetDirectoryName(path)) & FileAttributes.ReparsePoint) != 0)
            return false;
        foreach (var doc in universe.Concat(Directory.EnumerateFiles(dir).Where(Markdown))
                     .Distinct(StringComparer.OrdinalIgnoreCase))
        {
            if (removing.Contains(doc, StringComparer.OrdinalIgnoreCase))
                continue;
            if (!File.Exists(doc))
                return false;
            var bytes = File.ReadAllBytes(doc);
            string text;
            try
            {
                text = Decode(bytes).GetString(bytes);
            }
            catch (DecoderFallbackException)
            {
                continue;
            }
            if (Uri.UnescapeDataString(text).IndexOf(Path.GetFileName(path),
                                                     StringComparison.OrdinalIgnoreCase) >= 0)
                return false;
        }
        return true;
    }
    internal static bool MoveToRecycleBin(string path)
    {
        return SafeFileWrite.MoveToRecycleBin(path);
    }
    public static object Execute(string op, Map m)
    {
        var path = m.S("path");
        if (op.StartsWith("cloud", StringComparison.Ordinal)) return Nutstore.Execute(op, m);
        switch (op)
        {
        case "updates":
            return Updates.Check(m.S("feed"), m.S("local") == "True");
        case "prepareUpdate":
            Updates.Prepare(m.S("version"));
            return true;
        case "read":
            return FileLocks.Retry(path, () => Read(path));
        case "inspectImport":
            return FileLocks.Retry(path, () => ImportCopies.Inspect(path));
        case "copyImport":
            return ImportCopies.Create(m);
        case "readSearchText":
            if (Markdown(path))
                return FileLocks.Retry(path, () => Read(path));
            if (Html(path))
                return new { text = FileLocks.Retry(path, () => ExtractHtmlSearchText(ReadBytesShared(path))) };
            return new { text = "" };
        case "docRelease":
            DocumentServer.Release(m.S("token"));
            return true;
        case "saveWebPage":
            lock (Gate) return UserDocuments.SaveWebPage(m);
        case "keepWorkspace":
            return KeepWorkspace(m.S("backup") == "True");
        case "refresh":
            return Refresh(path, m);
        case "refreshBatch":
            {
                var list = m["items"] as System.Collections.IEnumerable;
                var results = new List<object>();
                if (list != null)
                {
                    var items = list.Cast<Map>().ToArray();
                    var output = new object[items.Length];
                    Parallel.For(0, items.Length, i =>
                    {
                        var item = items[i];
                        try { output[i] = new { id = item.S("id"), result = Refresh(item.S("path"), item) }; }
                        catch (Exception ex) { output[i] = new { id = item.S("id"), error = ex.Message }; }
                    });
                    results.AddRange(output);
                }
                return results;
            }
        case "save":
            return Save(m);
        case "createDocument":
            lock (Gate) return UserDocuments.Create(m);
        case "moveDocuments":
            lock (Gate) return UserDocuments.Move(m);
        case "exists":
            return File.Exists(path) || Directory.Exists(path);
        case "image":
            return Import(m);
        case "releaseDraft":
            string saved = m.S("dest");
            if (Path.GetDirectoryName(Path.GetFullPath(path)) == Path.Combine(Drafts, "img") &&
                Regex.IsMatch(Path.GetFileName(path), @"^jun-[0-9a-f]{32}\.\w+$") &&
                !saved.StartsWith(Drafts, StringComparison.OrdinalIgnoreCase) && File.Exists(saved) &&
                Hash(File.ReadAllBytes(saved)) == m.S("hash") && Hash(File.ReadAllBytes(path)) == m.S("hash"))
                DeleteVerified(path, m.S("hash"));
            return null;
        case "findFile":
            string name = m.S("name");
            if (name == Path.GetFileName(name) && Directory.Exists(path))
            {
                var directories = new List<string> { path };
                for (int i = 0; i < directories.Count && i < 1500; i++)
                    try
                    {
                        var dir = directories[i];
                        string candidate = Path.Combine(dir, name);
                        if (File.Exists(candidate))
                            return candidate;
                        directories.AddRange(Directory.GetDirectories(dir).Where(
                            d => !Path.GetFileName(d).StartsWith(".") &&
                                 (File.GetAttributes(d) & FileAttributes.ReparsePoint) == 0));
                    }
                    catch (UnauthorizedAccessException)
                    {
                    }
            }
            return null;
        case "rename":
            var newName = m.S("name").Trim();
            if (!Document(path) || newName == "" || newName.EndsWith("."))
                throw new IOException("文件名无效");
            newName += Path.GetExtension(path);
            UserDocuments.CheckName(newName);
            string dest = Path.Combine(Path.GetDirectoryName(path), newName);
            if (File.Exists(dest) && !String.Equals(dest, path, StringComparison.OrdinalIgnoreCase))
                throw new IOException("已有同名文件");
            lock (Gate) File.Move(path, dest);
            return dest;
        case "exclusive":
            try
            {
                return Exclusive(path, m.S("hash"), m.List("all"), m.List("remove"));
            }
            catch
            {
                return false;
            }
        case "trash":
            lock (Gate)
            {
                if (!Document(path)) throw new IOException("仅支持将文档移至回收站");
                MoveToRecycleBin(path);
            }
            return true;
        case "delete":
            lock (Gate)
            {
                if (!File.Exists(path))
                    throw new IOException("文件已不存在");
                if (!Document(path) && !Exclusive(path, m.S("hash"), m.List("all"), new string[0]))
                    throw new IOException("图片可能仍被使用，已保留");
                DeleteVerified(path, m.S("hash"));
            }
            return true;
        }
        throw new InvalidOperationException("未知请求 " + op);
    }
}
}
