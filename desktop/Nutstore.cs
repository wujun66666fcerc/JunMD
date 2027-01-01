using System;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Collections.Generic;
using System.Xml;
using System.Xml.Linq;
using Map = System.Collections.Generic.Dictionary<string, object>;

namespace JunMD
{
// No general-purpose URL or remote path RPC. Only the app password for this
// Windows profile can be used, only at the fixed origin, with no redirects.
static class Nutstore
{
    static readonly object Gate = new object();
#if CLOUD_TEST
    static readonly string FileName = Path.Combine(Disk.Home, "test-nutstore.bin");
#else
    static readonly string FileName = Path.Combine(Disk.Home, "nutstore.bin");
#endif
    static readonly HttpClient Http = new HttpClient(new HttpClientHandler {
        AllowAutoRedirect = false, UseCookies = false
    }) { Timeout = TimeSpan.FromSeconds(40), MaxResponseContentBufferSize = 32 * 1024 * 1024 };
    static readonly XNamespace Dav = "DAV:";
    static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);
    static readonly Regex Index = new Regex(@"\Ajunmd-((?:notes-|read-)?[a-f0-9]{32})\.json\z");
    static readonly Dictionary<string, Tuple<string, string>> Cache = new Dictionary<string, Tuple<string, string>>();
    static long Up, Down, MaxUp = long.MaxValue, MaxDown = long.MaxValue, MaxRequests = long.MaxValue;
    static long Limit(Map m, string key)
    {
        long n;
        return long.TryParse(m.S(key), out n) ? n : long.MaxValue;
    }
    static int Requests;
    static long ServerTime;
    const string Objects = "objects/";
    const int IndexLimit = 4 * 1024 * 1024;
    static string Endpoint()
    {
#if CLOUD_TEST
        int port = Int32.Parse(Environment.GetEnvironmentVariable("JUNMD_DAV_TEST_PORT"));
        if (String.IsNullOrEmpty(Environment.GetEnvironmentVariable("JUNMD_PROFILE")) || port < 1024 || port > 65535)
            throw new IOException("测试配置无效");
        return "http://127.0.0.1:" + port + "/dav/";
#else
        return "https://dav.jianguoyun.com/dav/";
#endif
    }
    sealed class Account
    {
        public string User, Password, Folder, Device;
        public string Space() { return Disk.Hash(Utf8.GetBytes(User.ToLowerInvariant() + "\n" + Folder)).Substring(0, 24); }
        public string Root() { return Uri.EscapeDataString(Folder) + "/"; }
        public string Writer() {
            // A copied profile in another local folder must never share the writer.
            return Disk.Hash(Utf8.GetBytes(Device + Disk.Home)).Substring(0, 32).ToLowerInvariant();
        }
        public object Status() { return new { account = User, folder = Folder, space = Space(), writer = Writer(),
            quota = Disk.Hash(Utf8.GetBytes(User.ToLowerInvariant())).Substring(0, 24) }; }
    }
    // Keep a device's manifest identity across disconnects. No account,
    // password or path is stored in the random installation identifier.
    static void RememberDevice(Account a)
    {
        string path = FileName + ".device";
        if (!File.Exists(path)) File.WriteAllText(path, a.Device);
    }
    static Account Load()
    {
        var data = ProtectedData.Unprotect(File.ReadAllBytes(FileName), null, DataProtectionScope.CurrentUser);
        return Json.Codec.Deserialize<Account>(Utf8.GetString(data));
    }
    static void Save(Account account)
    {
        var data = ProtectedData.Protect(Utf8.GetBytes(Json.Codec.Serialize(account)), null, DataProtectionScope.CurrentUser);
        Disk.WriteAtomicBytes(FileName, data);
    }
    static void CheckName(string name)
    {
        if (String.IsNullOrWhiteSpace(name) || name.Trim() != name || name.Length > 155 ||
            name.EndsWith(".") || name.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0 ||
            Regex.IsMatch(name, @"^(CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[0-9¹²³]|LPT[0-9¹²³]) *(\.|$)|[\u202a-\u202e\u2066-\u2069]", RegexOptions.IgnoreCase))
            throw new IOException("请检查同步目录或文件名称");
    }
    static IOException Failure(int code)
    {
        var note = code == 401 ? "请核对账号和第三方应用密码" :
                   code == 403 ? "请检查目录权限、流量和访问频率" :
                   code == 404 ? "找不到云端目录或文件，请检查坚果云中的原件" :
                   code == 429 ? "访问过于频繁，稍后自动重试" :
                   code == 507 ? "可用空间不足" :
                   code >= 300 && code < 400 ? "为保护应用密码，已阻止重定向" :
                   "同步中断，请稍后重试";
        return new IOException("坚果云 " + code + " · " + note);
    }
    static byte[] Request(Account a, string method, string relative, byte[] data = null, bool missing = false, bool listing = false)
    {
        using (var req = new HttpRequestMessage(new HttpMethod(method), Endpoint() + relative))
        {
            req.Headers.Authorization = new AuthenticationHeaderValue("Basic", Convert.ToBase64String(Utf8.GetBytes(a.User + ":" + a.Password)));
            req.Headers.ExpectContinue = false;
            if (method == "PROPFIND")
            {
                req.Headers.Add("Depth", listing ? "1" : "0");
                req.Content = new StringContent("<propfind xmlns=\"DAV:\"><prop><resourcetype/><getetag/></prop></propfind>", Utf8, "application/xml");
            }
            if (data != null)
            {
                req.Content = new ByteArrayContent(data);
                req.Content.Headers.ContentType = new MediaTypeHeaderValue("application/octet-stream");
            }
            if (Requests >= MaxRequests || Up >= MaxUp || Down >= MaxDown || (data != null && data.Length > MaxUp - Up))
                throw new IOException("本机流量保护已暂停自动传输，请核对用量后手动同步");
            Requests++;
            Up += data == null ? 0 : data.Length;
            using (var res = Http.SendAsync(req).GetAwaiter().GetResult())
            {
                int code = (int)res.StatusCode;
                if (listing) ServerTime = res.Headers.Date.HasValue ? res.Headers.Date.Value.ToUnixTimeMilliseconds() : 0;
                if (missing && code == 404) return null;
                if (method == "PROPFIND" ? code != 207 : method == "GET" ? code != 200 :
                    code != 200 && code != 201 && code != 204 && !(method == "MKCOL" && code == 405))
                    throw Failure(code);
                if (method == "PUT" && relative.EndsWith(".json") && res.Headers.ETag != null)
                {
                    var name = relative.Substring(relative.LastIndexOf('/') + 1);
                    var tag = res.Headers.ETag.ToString();
                    var value = Utf8.GetString(data);
                    Remember(a, name, tag, value);
                    Cache[name] = Tuple.Create(tag, value);
                }
                var received = res.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult();
                Down += received.Length;
                return received;
            }
        }
    }
    static XElement[] Rows(byte[] bytes)
    {
        using (var input = new MemoryStream(bytes))
        using (var xml = XmlReader.Create(input, new XmlReaderSettings {
            DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null, MaxCharactersInDocument = IndexLimit
        }))
        {
            var doc = XDocument.Load(xml);
            var rows = doc.Root.Elements(Dav + "response").ToArray();
            if (doc.Root.Name != Dav + "multistatus" || rows.Length == 0 ||
                !rows.Any(r => r.Descendants(Dav + "collection").Any()))
                throw new IOException("坚果云返回的目录不完整，请检查同步目录");
            return rows;
        }
    }
    static void Ensure(Account a, string folder)
    {
        var check = Request(a, "PROPFIND", folder, null, true);
        if (check == null)
        {
            Request(a, "MKCOL", folder.TrimEnd('/'));
            check = Request(a, "PROPFIND", folder);
        }
        Rows(check);
    }
    static object Connect(Map m, bool enable)
    {
        MaxUp = MaxDown = MaxRequests = long.MaxValue;
        var a = new Account { User = m.S("account").Trim(), Password = m.S("password").Trim(),
                              Folder = m.S("folder").Trim(), Device = Guid.NewGuid().ToString("N") };
        if (String.IsNullOrEmpty(a.User) || a.User.Contains(":") || String.IsNullOrEmpty(a.Password) ||
            a.User.Length > 320 || a.Password.Length > 1024)
            throw new IOException("请填写坚果云账号和第三方应用密码");
        CheckName(a.Folder);
        Rows(Request(a, "PROPFIND", ""));
        if (!enable) return true;
        Ensure(a, a.Root());
        Ensure(a, a.Root() + Objects);
        RememberDevice(a);
        var device = File.ReadAllText(FileName + ".device");
        if (!Regex.IsMatch(device, @"\A[a-f0-9]{32}\z")) throw new IOException("本机设备记录损坏");
        a.Device = device;
        Save(a);
        Cache.Clear();
        return a.Status();
    }
    // Cache only tagged responses. Store the tag with the bytes, protected for
    // this local profile. Never reuse a response across accounts or folders.
    static string CachePath(Account a, string name)
    {
        return Path.Combine(Disk.Home, "DavCache", a.Space() + "-" + name + ".bin");
    }
    static Tuple<string,string> Cached(Account a, string name, string tag)
    {
        Tuple<string,string> entry;
        if (Cache.TryGetValue(name, out entry)) return entry.Item1 == tag ? entry : null;
        var path = CachePath(a, name);
        try
        {
            if (!File.Exists(path) || new FileInfo(path).Length > IndexLimit + 65536) return null;
            var bytes = ProtectedData.Unprotect(File.ReadAllBytes(path), Utf8.GetBytes(a.Space() + name), DataProtectionScope.CurrentUser);
            var value = Utf8.GetString(bytes);
            if (value.StartsWith(tag + "\n", StringComparison.Ordinal))
                return Tuple.Create(tag, value.Substring(tag.Length + 1));
        }
        catch (IOException) {}
        catch (CryptographicException) {}
        catch (UnauthorizedAccessException) {}
        catch (ArgumentException) {}
        return null;
    }
    static void Remember(Account a, string name, string tag, string json)
    {
        var path = CachePath(a, name);
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(path));
            File.WriteAllBytes(path, ProtectedData.Protect(Utf8.GetBytes(tag + "\n" + json), Utf8.GetBytes(a.Space() + name), DataProtectionScope.CurrentUser));
        }
        catch (IOException) {}
        catch (CryptographicException) {}
        catch (UnauthorizedAccessException) {}
    }
    static object Scan(Account a, Map m)
    {
        if (m.S("more") != "True")
        {
            Up = Down = Requests = 0;
            MaxUp = Limit(m, "maxUp");
            MaxDown = Limit(m, "maxDown");
            MaxRequests = Limit(m, "maxRequests");
        }
        var pages = new Dictionary<string, string>();
        Func<string, bool> wanted = key => key.StartsWith("read-") ? m.S("reading") == "True" :
            !key.StartsWith("notes-") || m.S("notes") == "True";
        var rows = Rows(Request(a, "PROPFIND", a.Root(), null, false, true));
        if (rows.Length >= 750) throw new IOException("同步目录条目过多，请使用单独的坚果云目录");
        foreach (var row in rows)
        {
            var href = (string)row.Element(Dav + "href") ?? "";
            string name = Uri.UnescapeDataString(href.Substring(href.LastIndexOf('/') + 1));
            var match = Index.Match(name);
            if (!match.Success || !wanted(match.Groups[1].Value)) continue;
            string tag = (string)row.Descendants(Dav + "getetag").FirstOrDefault();
            bool tagged = !String.IsNullOrWhiteSpace(tag) && tag.Length < 2048 && !tag.Contains("\n");
            var entry = tagged ? Cached(a, name, tag) : null;
            if (entry == null)
            {
                var bytes = Request(a, "GET", a.Root() + name);
                if (bytes.Length > IndexLimit) throw new IOException("云端清单过大，已停止同步");
                entry = Tuple.Create(tag, Utf8.GetString(bytes));
                if (tagged) Remember(a, name, tag, entry.Item2);
            }
            Cache[name] = entry;
            pages.Add(match.Groups[1].Value, entry.Item2);
        }
        // A truncated listing must not cause a replacement index with missing documents.
        if (Cache.Keys.Select(name => Index.Match(name).Groups[1].Value).Any(key => wanted(key) && !pages.ContainsKey(key)))
            throw new IOException("云端清单缺失，请检查同步目录");
        return pages;
    }
    static string BodyExt(string name)
    {
        if (Disk.Pdf(name)) return ".pdf";
        if (Disk.Html(name)) return ".html";
        return ".md";
    }
    static string ObjectName(string hash, string ext)
    {
        if (!Regex.IsMatch(hash, @"\A[A-F0-9]{64}\z") ||
            (ext != ".md" && ext != ".pdf" && ext != ".html" && !Disk.Image("a" + ext)))
            throw new IOException("云端文件标识无效");
        return Objects + hash + ext;
    }
    static void Safe(string path)
    {
        if ((File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0)
            throw new IOException("同步目录和文件不能经过链接或联接点");
    }
    static void Folder(string dir)
    {
        if (!Path.IsPathRooted(dir) || dir.StartsWith(@"\") || !String.Equals(Path.GetFullPath(dir), dir, StringComparison.OrdinalIgnoreCase))
            throw new IOException("请使用本机文档同步");
        for (var f = new DirectoryInfo(dir); f != null; f = f.Parent) Safe(f.FullName);
    }
    static byte[] Bytes(string path)
    {
        Safe(path);
        if (new FileInfo(path).Length > 32 * 1024 * 1024)
            throw new IOException("单个同步文件请控制在 32 MB 以内");
        return FileLocks.Retry(path, () => File.ReadAllBytes(path));
    }
    static string Picture(string path, string name, bool create = false)
    {
        if (!Disk.Image(name) || !Disk.Markdown(path)) throw new IOException("随文图片名无效");
        var parts = name.Split('/');
        if (parts.Length == 1 && Regex.IsMatch(name, @"\Ajun-[a-f0-9]{32}\.[a-zA-Z0-9]+\z", RegexOptions.IgnoreCase))
            parts = new[] { "img", name };
        if (parts.Length < 2 || !Regex.IsMatch(parts[0], @"\A(img|images)\z", RegexOptions.IgnoreCase) ||
            Regex.IsMatch(name, @"%[a-fA-F0-9]{2}"))
            throw new IOException("随文图片名无效");
        foreach (var part in parts) CheckName(part);
        var folder = Path.GetDirectoryName(path);
        for (int i = 0; i < parts.Length - 1; i++)
        {
            folder = Path.Combine(folder, parts[i]);
            if (create) Directory.CreateDirectory(folder);
            Safe(folder);
        }
        return Path.Combine(folder, parts.Last());
    }
    static string DocumentText(byte[] bytes)
    {
        var encoding = Disk.Decode(bytes);
        int skip = encoding.GetPreamble().Length;
        var text = encoding.GetString(bytes, skip, bytes.Length - skip);
        return text.Contains("![") ? text : "";
    }
    static readonly Dictionary<string, Tuple<long, long, string>> HashCache =
        new Dictionary<string, Tuple<long, long, string>>(StringComparer.OrdinalIgnoreCase);
    static string CachedFileHash(string path, out long modified)
    {
        var fi = new FileInfo(path);
        if (!fi.Exists) throw new FileNotFoundException("找不到文件 " + path);
        modified = new DateTimeOffset(fi.LastWriteTimeUtc).ToUnixTimeMilliseconds();
        long ticks = fi.LastWriteTimeUtc.Ticks, length = fi.Length;
        lock (HashCache)
        {
            Tuple<long, long, string> hit;
            if (HashCache.TryGetValue(path, out hit) && hit.Item1 == ticks && hit.Item2 == length)
                return hit.Item3;
        }
        var bytes = Bytes(path);
        var hash = Disk.Hash(bytes);
        lock (HashCache)
        {
            if (HashCache.Count > 512) HashCache.Clear();
            HashCache[path] = Tuple.Create(ticks, length, hash);
        }
        return hash;
    }
    static object Photos(Map m)
    {
        var path = m.S("path");
        Folder(Path.GetDirectoryName(path));
        var images = new List<object>();
        foreach (var name in m.List("names").Distinct(StringComparer.OrdinalIgnoreCase))
        {
            try
            {
                long ignored;
                images.Add(new { name, hash = CachedFileHash(Picture(path, name), out ignored) });
            }
            // A broken link can be repaired by another device. Access errors,
            // reparse points and oversized files must still halt this document.
            catch (FileNotFoundException) { }
            catch (DirectoryNotFoundException) { }
        }
        return images;
    }
    static object Inspect(Map m)
    {
        string path = m.S("path");
        if (!Disk.Document(path)) throw new IOException("只能同步 Markdown、PDF 或 HTML 文档");
        CheckName(Path.GetFileName(path));
        if (String.IsNullOrEmpty(Path.GetFileNameWithoutExtension(path))) throw new IOException("请为文档设置文件名");
        string hash;
        long modified;
        try
        {
            Folder(Path.GetDirectoryName(path));
            hash = CachedFileHash(path, out modified);
            if (modified < 0) throw new IOException("文件时间早于 1970 年，请核对原件时间后再同步");
            if (modified != Disk.Modified(path)) throw new IOException("本机文件已变化，将重新同步");
        }
        catch (FileNotFoundException) { return null; }
        catch (DirectoryNotFoundException) { return null; }
        string text = hash == m.S("known") || !Disk.Markdown(path) ? null : DocumentText(Bytes(path));
        return new { hash, modified, text };
    }
    static void Upload(Account a, Map m)
    {
        var path = m.S("path");
        if (!Disk.Document(path)) throw new IOException("请先保存文档");
        var name = m.S("image");
        Folder(Path.GetDirectoryName(path));
        if (name != "") path = Picture(path, name);
        var bytes = Bytes(path);
        var hash = Disk.Hash(bytes);
        if (hash != m.S("hash") || (name == "" && m.ContainsKey("modified") && Disk.Modified(path) != Convert.ToInt64(m["modified"])))
            throw new IOException("本机文件已变化，将重新同步");
        Request(a, "PUT", a.Root() + ObjectName(hash, name == "" ? BodyExt(path) : Path.GetExtension(name)), bytes);
    }
    static byte[] Download(Account a, string hash, string ext)
    {
        var bytes = Request(a, "GET", a.Root() + ObjectName(hash, ext));
        if (Disk.Hash(bytes) != hash) throw new IOException("云端内容校验失败，已保留本机文件");
        return bytes;
    }
    // A download can outlive a user edit. Keep the body off disk until the
    // editor has checked again for composition, unsaved edits and moves.
    static Func<string> PendingWrite;
    static string Ticket;
    static byte[] Body;
    static string BodyHash;
    // Let the editor's Markdown parser validate the attachment list before
    // creating anything. Reuse exactly these checked bytes on the next pull.
    static string ReadBody(Account a, Map m)
    {
        string ext = BodyExt(m.S("name"));
        BodyHash = m.S("hash");
        Body = Download(a, BodyHash, ext);
        return ext == ".md" ? DocumentText(Body) : "";
    }
    static object Pull(Account a, Map m)
    {
        string path = m.S("path"), expected = m.S("expected"), name = m.S("name"), hash = m.S("hash");
        CheckName(name);
        if (!Disk.Document(name)) throw new IOException("云端文档类型无效");
        string ext = BodyExt(name);
        if (path == "")
        {
            var dir = UserDocuments.Folder(new[] { "坚果云", a.Space() }, true);
            path = Path.Combine(dir, name);
            var reserved = new HashSet<string>(m.List("reserved"), StringComparer.OrdinalIgnoreCase);
            // Distinct library folders may contain the same filename. Keep the name
            // without reusing a disk path or accepting a folder from the manifest.
            string slot = m.S("slot");
            if (m.S("separate") == "True" && slot == "") slot = Guid.NewGuid().ToString("N");
            if ((m.S("separate") == "True" || File.Exists(path) || Directory.Exists(path) || reserved.Contains(path)) && Regex.IsMatch(slot, @"\A[a-f0-9]{32}\z"))
            {
                dir = UserDocuments.Folder(new[] { "坚果云", a.Space(), slot }, true);
                path = Path.Combine(dir, name);
            }
            for (int i = 2; File.Exists(path) || Directory.Exists(path) || reserved.Contains(path); i++)
                path = Path.Combine(dir, Path.GetFileNameWithoutExtension(name) + " (" + i + ")" + Path.GetExtension(name));
            expected = "";
        }
        else if (!Disk.Document(path) || expected.Length != 64)
            throw new IOException("缺少本地文档版本");
        var directory = Path.GetDirectoryName(path);
        Folder(directory);
        if (expected != "") Safe(path);
        // A conflict copy can originate on this computer. Keep unsent bytes
        // local, and check the same hashes that the conflict UI presented.
        string source = m.S("copyFrom");
        if (source != "" && (!Disk.Document(source) || expected != ""))
            throw new IOException("请核对冲突副本的原件");
        Func<string, string, byte[]> load = (digest, image) => {
            if (source == "") return Download(a, digest, image == "" ? ext : Path.GetExtension(image));
            var item = image == "" ? source : Picture(source, image);
            Folder(Path.GetDirectoryName(item));
            var content = Bytes(item);
            if (Disk.Hash(content) != digest) throw new IOException("本机原件已变化，请重新核对");
            return content;
        };
        bool repair = expected != "" && expected == hash;
        var bytes = repair ? Bytes(path) : source == "" && BodyHash == hash && Body != null ? Body : load(hash, "");
        if (repair && Disk.Hash(bytes) != hash) throw new IOException("本机原件已变化，请重新同步");
        if (!repair && ext == ".md") Disk.Decode(bytes).GetCharCount(bytes);
        var assets = new List<object>();
        var available = new List<string>();
        var unverified = new List<string>();
        foreach (var item in m.List("check"))
        {
            try
            {
                if (File.Exists(Picture(path, item))) unverified.Add(item);
            }
            catch (DirectoryNotFoundException) { }
            catch (FileNotFoundException) { }
        }
        foreach (var image in ((System.Collections.IEnumerable)m["images"]).Cast<Map>())
        {
            Folder(directory);
            var img = Picture(path, image.S("name"), true);
            string imageHash = image.S("hash");
            if (File.Exists(img))
            {
                if (Disk.Hash(Bytes(img)) != imageHash)
                    throw new IOException("已保留本机同名图片「" + image.S("name") + "」，请核对后重试");
            }
            else
            {
                var data = load(imageHash, image.S("name"));
                Folder(Path.GetDirectoryName(img));
                Disk.WriteChecked(img, "", data);
            }
            available.Add(img);
            if (!image.S("name").Contains("/")) assets.Add(new { path = img, hash = imageHash });
        }
        if (repair) return new { path, assets, available };
        long? modified = m.ContainsKey("modified") ? Convert.ToInt64(m["modified"]) : (long?)null;
        long? expectedTime = m.ContainsKey("expectedTime") ? Convert.ToInt64(m["expectedTime"]) : (long?)null;
        Func<string> write = () => {
            Folder(directory);
            if (expected != "") Safe(path);
            return Disk.WriteChecked(path, expected, bytes, modified: modified, expectedTime: expectedTime);
        };
        if (expected == "")
        {
            write();
            return new { path, assets, available, unverified };
        }
        PendingWrite = write;
        Ticket = Guid.NewGuid().ToString("N");
        return new { path, assets, available, unverified, ticket = Ticket };
    }
    public static object Execute(string op, Map m)
    {
        lock (Gate)
        try
        {
            if (op != "cloudApply") { PendingWrite = null; Ticket = null; }
            if (op != "cloudPull") Body = null;
            if (op == "cloudDisconnect") { File.Delete(FileName); Cache.Clear(); return null; }
            if (op == "cloudTest" || op == "cloudConnect") return Connect(m, op == "cloudConnect");
            if (!File.Exists(FileName))
            {
                if (op == "cloudStatus") return null;
                throw new IOException("请先连接坚果云");
            }
            var a = Load();
            if (op == "cloudStatus") { RememberDevice(a); return a.Status(); }
            if (m.S("space") != a.Space()) throw new IOException("同步目录已变化");
            switch (op)
            {
            case "cloudScan": return Scan(a, m);
            case "cloudTime": return ServerTime;
            case "cloudUsage": return new { up = Up, down = Down, requests = Requests };
            case "cloudObjectDelete":
                var key = m.S("key");
                if (!Regex.IsMatch(key, @"\A[A-F0-9]{64}\.[a-zA-Z0-9]+\z")) throw new IOException("云端文件标识无效");
                Request(a, "DELETE", a.Root() + ObjectName(key.Substring(0, 64), key.Substring(64)), null, true);
                return true;
            case "cloudIdentity":
                return Disk.Hash(Utf8.GetBytes(a.Space() + "\n" + m.S("value"))).Substring(0,32).ToLowerInvariant();
            case "cloudInspect": return Inspect(m);
            case "cloudPhotos": return Photos(m);
            case "cloudBody": return ReadBody(a, m);
            case "cloudUpload": Upload(a, m); return null;
            case "cloudPull":
                try { return Pull(a, m); }
                finally { Body = null; }
            case "cloudApply":
                if (PendingWrite == null || Ticket != m.S("ticket")) throw new IOException("下载已过期，请重试");
                var write = PendingWrite;
                PendingWrite = null;
                Ticket = null;
                return m.S("commit") == "True" ? write() : null;
            case "cloudPublish":
                var bytes = Utf8.GetBytes(m.S("json"));
                if (bytes.Length > IndexLimit) throw new IOException("同步清单已满");
                var kind = m.S("kind");
                if (kind != "" && kind != "read" && kind != "notes") throw new IOException("同步类型无效");
                var name = "junmd-" + (kind == "" ? "" : kind + "-") + a.Writer() + ".json";
                Request(a, "PUT", a.Root() + name, bytes);
                if (!Cache.ContainsKey(name)) Cache[name] = Tuple.Create("", m.S("json"));
                return true;
            default: throw new IOException("未知同步操作");
            }
        }
        catch (HttpRequestException) { throw new IOException("无法连接坚果云，请检查网络后重试"); }
        catch (OperationCanceledException) { throw new IOException("坚果云请求超时，请稍后重试"); }
        catch (XmlException) { throw new IOException("坚果云目录格式有误，已停止同步"); }
        catch (CryptographicException) { throw new IOException("本机授权已失效，请断开后重新连接"); }
    }
}
}
