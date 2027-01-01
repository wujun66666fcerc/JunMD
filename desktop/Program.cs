using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Reflection;
using System.Threading;
using System.Windows.Forms;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Diagnostics;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Map = System.Collections.Generic.Dictionary<string, object>;
// Direct csc builds need an explicit target to use the OS TLS defaults on .NET Framework 4.8.
[assembly:System.Runtime.Versioning.TargetFramework(".NETFramework,Version=v4.8")]
[assembly:AssemblyTitle("JunMD")]
[assembly:AssemblyProduct("JunMD")]

namespace JunMD
{
static class Json
{
    public static JavaScriptSerializer Codec
    {
        get {
            return new JavaScriptSerializer { MaxJsonLength = int.MaxValue, RecursionLimit = 512 };
        }
    }
    public static string Serialize(object value)
    {
        return FastJson.Serialize(value);
    }
    public static T Deserialize<T>(string json)
    {
        return FastJson.Deserialize<T>(json);
    }
    public static string S(this Map m, string k)
    {
        return m.ContainsKey(k) ? Convert.ToString(m[k]) : "";
    }
    public static string[] List(this Map m, string k)
    {
        return m.ContainsKey(k) ? ((System.Collections.IEnumerable)m[k]).Cast<string>().ToArray()
                                : new string[0];
    }
}
class Window : Form
{
    static readonly string AppVersion = Assembly.GetExecutingAssembly().GetName().Version.ToString(3);
    // A .local virtual host stalled before parsing each document, including the practice frame.
    const string HostName = "junmd.test";
    const string Origin = "https://" + HostName;
    static readonly string EntryUrl = Origin + "/index.html?v=" + AppVersion;
    WebView2 view;
    BrowserHost browser;
    int generation;
    DateTime lastRestart;
    CoreWebView2 core;
    CancellationTokenSource exporting;
    bool closeAfterExport;
    bool ready, canClose;
    int openingCount;
    readonly System.Collections.Generic.List<string> queue = new System.Collections.Generic.List<string>();
    static string[] Args(string[] a)
    {
        return a.Where(x => Disk.Document(x) && File.Exists(x)).Select(Path.GetFullPath).ToArray();
    }
    [STAThread]
    static void Main(string[] args)
    {
        bool first;
        string key =
            "Local\\JunMD_v1_" + Disk.Hash(System.Text.Encoding.UTF8.GetBytes(Disk.Home)).Substring(0, 15);
        using (var active = Environment.GetEnvironmentVariable("JUNMD_PROFILE") == null
                                ? new Mutex(false, "Local\\JunMD.Desktop.Active")
                                : null) using (var single = new Mutex(true, key, out first))
        {
            Directory.CreateDirectory(Disk.Home);
            if (!first)
            {
                var request = Path.Combine(Disk.Home, Guid.NewGuid() + ".open");
                File.WriteAllText(request + ".tmp", Json.Serialize(Args(args)));
                File.Move(request + ".tmp", request);
                using (var signal = new EventWaitHandle(false, EventResetMode.AutoReset, key + "_show"))
                    signal.Set();
                return;
            }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            using (var signal = new EventWaitHandle(false, EventResetMode.AutoReset, key + "_show"))
            {
                var initialArgs = Args(args);
                var w = new Window(initialArgs);
                w.queue.AddRange(initialArgs);
                var watcher = ThreadPool.RegisterWaitForSingleObject(signal,
                                                                     (state, timeout) =>
                                                                     {
                                                                         try
                                                                         {
                                                                             if (w.IsHandleCreated && !w.IsDisposed)
                                                                                 w.BeginInvoke((Action)w.Incoming);
                                                                         }
                                                                         catch (ObjectDisposedException) { }
                                                                         catch (InvalidOperationException) { }
                                                                     },
                                                                     null, Timeout.Infinite, false);
                Application.Run(w);
                watcher.Unregister(null);
            }
        }
    }
    void Incoming()
    {
        foreach (string f in Directory.GetFiles(Disk.Home, "*.open"))
            try
            {
                queue.AddRange(Args(Json.Deserialize<string[]>(File.ReadAllText(f))));
                File.Delete(f);
            }
            catch (IOException)
            {
            }
            catch (ArgumentException)
            {
            }
        if (WindowState == FormWindowState.Minimized)
            WindowState = FormWindowState.Normal;
        Activate();
        if (ready)
        {
            Send(new { action = "files", data = queue.ToArray() });
            queue.Clear();
        }
    }
    [DllImport("dwmapi.dll")]
    static extern int DwmSetWindowAttribute(IntPtr h, int attr, ref int v, int size);
    [DllImport("shell32.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    static extern int SHParseDisplayName(string path, IntPtr bind, out IntPtr pidl, uint flags,
                                         IntPtr attributes);
    [DllImport("shell32.dll")]
    static extern int SHOpenFolderAndSelectItems(IntPtr pidl, uint count, IntPtr items, uint flags);
    static void Reveal(string path)
    {
        if (!File.Exists(path))
            throw new FileNotFoundException("找不到文件 " + path);
        IntPtr pidl;
        Marshal.ThrowExceptionForHR(
            SHParseDisplayName(Path.GetFullPath(path), IntPtr.Zero, out pidl, 0, IntPtr.Zero));
        try
        {
            Marshal.ThrowExceptionForHR(SHOpenFolderAndSelectItems(pidl, 0, IntPtr.Zero, 0));
        }
        finally
        {
            Marshal.FreeCoTaskMem(pidl);
        }
    }
    Task<CoreWebView2Environment> envTask;
    static readonly string ThemeFile = Path.Combine(Disk.Home, "theme");
    static Color StartupBackColor()
    {
        try
        {
            if (File.Exists(ThemeFile) && File.ReadAllText(ThemeFile).Trim() == "dark")
                return Color.FromArgb(0x16, 0x1a, 0x1d);
        }
        catch { }
        return Color.FromArgb(0xf7, 0xf5, 0xf0);
    }
    static readonly object ThemeLock = new object();
    static void SaveThemeHint(bool dark)
    {
        Task.Run(() =>
        {
            lock (ThemeLock)
            {
                try
                {
                    string val = dark ? "dark" : "light";
                    if (File.Exists(ThemeFile) && File.ReadAllText(ThemeFile).Trim() == val) return;
                    Disk.WriteAtomicText(ThemeFile, val);
                }
                catch { }
            }
        });
    }
    public Window(string[] initialArgs)
    {
        Icon = AppIcon.Startup();
        Text = "JunMD";
        BackColor = StartupBackColor();
        StartPosition = FormStartPosition.CenterScreen;
        AutoScaleMode = AutoScaleMode.Dpi;
        MinimumSize = new Size(720, 460);
        // Kick off workspace + visible document preload and WebView2 environment creation immediately.
        openingWorkspace = Task.Run(() => Disk.StateAndPreload(initialArgs));
        try { envTask = CoreWebView2Environment.CreateAsync(null, Path.Combine(Disk.Home, "WebView")); }
        catch { envTask = null; }
        var area = Screen.PrimaryScreen.WorkingArea;
        Size = new Size(Math.Min((int)(area.Width * .88), 1520), Math.Min((int)(area.Height * .89), 1040));
        try
        {
            var b = File.ReadAllText(Path.Combine(Disk.Home, "window")).Split(',').Select(int.Parse).ToArray();
            Rectangle r = new Rectangle(b[0], b[1], b[2], b[3]);
            if (Screen.AllScreens.Any(s => Rectangle.Intersect(s.WorkingArea, r).Width > 200 &&
                                           s.WorkingArea.Contains(r.Left + 100, r.Top + 18)))
            {
                StartPosition = FormStartPosition.Manual;
                Bounds = r;
            }
            if (b[4] == 1)
                WindowState = FormWindowState.Maximized;
        }
        catch
        {
        }
        // A minimized WebView can keep both DOM focus and visibility.
        // Cancel captured gestures before the compositor stops producing frames.
        Resize += (s, e) =>
        {
            if (ready && WindowState == FormWindowState.Minimized)
                Send(new { action = "cancelDrag" });
        };
        Shown += (s, e) =>
        {
            if (openingWorkspace == null) openingWorkspace = Task.Run(() => Disk.State());
            StartView();
        };
        FormClosing += (s, e) =>
        {
            if (exporting != null)
            {
                e.Cancel = true;
                closeAfterExport = true;
                try { exporting.Cancel(); } catch { }
                return;
            }
            if (ready && !canClose)
            {
                e.Cancel = true;
                Send(new { action = "closing" });
                return;
            }
            if (browser != null) browser.DisposeAll();
            RichSelection.Flush();
            var r = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
            try
            {
                File.WriteAllText(Path.Combine(Disk.Home, "window"),
                                  String.Join(",", new[] { r.Left, r.Top, r.Width, r.Height,
                                                           WindowState == FormWindowState.Maximized ? 1 : 0 }));
            }
            catch
            {
            }
        };
    }
    async void StartView()
    {
        try
        {
            view = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = BackColor };
            Controls.Add(view);
            var env = await (envTask ?? CoreWebView2Environment.CreateAsync(null, Path.Combine(Disk.Home, "WebView")));
            envTask = null;
            if (IsDisposed) return;
            await view.EnsureCoreWebView2Async(env);
            if (IsDisposed) return;
            core = view.CoreWebView2;
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.AreBrowserAcceleratorKeysEnabled = false;
            core.Settings.IsZoomControlEnabled = false;
            core.Settings.IsBuiltInErrorPageEnabled = false;
            core.Settings.IsPasswordAutosaveEnabled = false;
            core.Settings.IsGeneralAutofillEnabled = false;
            core.Settings.IsSwipeNavigationEnabled = false;
            core.Settings.AreDevToolsEnabled = false;
            core.SetVirtualHostNameToFolderMapping(HostName,
                                                   Path.Combine(Application.StartupPath, "ui"),
                                                   CoreWebView2HostResourceAccessKind.Deny);
            core.NavigationStarting += (a, b) =>
            { b.Cancel = b.Uri != EntryUrl; };
            core.FrameNavigationStarting += (a, b) =>
            {
                string u = b.Uri ?? "";
                b.Cancel = !(u == EntryUrl ||
                             u.StartsWith(Origin + "/index.html", StringComparison.Ordinal) ||
                             u.StartsWith(DocumentServer.Origin + "/", StringComparison.Ordinal) ||
                             u == "about:blank" ||
                             u.StartsWith("blob:", StringComparison.Ordinal) ||
                             u.StartsWith("data:", StringComparison.Ordinal));
            };
            core.NewWindowRequested += (a, b) => b.Handled = true;
            core.DownloadStarting += (a, b) => b.Cancel = true;
            core.PermissionRequested += (a, b) => b.State = CoreWebView2PermissionState.Deny;
            core.AddWebResourceRequestedFilter("https://img." + HostName + "/*",
                                               CoreWebView2WebResourceContext.Image);
            core.AddWebResourceRequestedFilter(DocumentServer.Origin + "/*",
                                               CoreWebView2WebResourceContext.All);
            core.WebResourceRequested += async (a, b) =>
            {
                if (b.Request.Uri.StartsWith(DocumentServer.Origin + "/", StringComparison.Ordinal))
                {
                    await DocumentServer.Handle(env, b, AppVersion);
                    return;
                }
                var deferral = b.GetDeferral();
                try
                {
                    var path = Uri.UnescapeDataString(new Uri(b.Request.Uri).Query.Substring(1));
                    if (!Disk.Image(path) || !Path.IsPathRooted(path) || path.StartsWith(@"\"))
                        throw new IOException();
                    var bytes = await Task.Run(() => ImageCache.Read(path));
                    var stream = new MemoryStream(bytes, false);
                    b.Response = env.CreateWebResourceResponse(
                        stream, 200, "OK",
                        "Content-Type: " + Disk.Mime(path) +
                            "\r\nCache-Control: no-store\r\nAccess-Control-Allow-Origin: " + Origin);
                }
                catch
                {
                    b.Response = env.CreateWebResourceResponse(null, 404, "Not found", "Cache-Control: no-store");
                }
                finally { deferral.Complete(); }
            };
            core.ProcessFailed += ProcessFailed;
            core.WebMessageReceived += Message;
            browser = new BrowserHost(this, Send);
            core.Navigate(EntryUrl);
            view.Focus();
        }
        catch (Exception ex)
        {
            if (IsDisposed) return;
            MessageBox.Show("无法启动，请检查 WebView2 运行时。\n" + ex.Message, "JunMD");
            canClose = true;
            Close();
        }
    }
    void ProcessFailed(object sender, CoreWebView2ProcessFailedEventArgs e)
    {
        var kind = e.ProcessFailedKind;
        if (sender != core || IsDisposed || canClose ||
            (kind != CoreWebView2ProcessFailedKind.RenderProcessExited &&
             kind != CoreWebView2ProcessFailedKind.BrowserProcessExited))
            return;
        // No acknowledgement can arrive from the dead page. A new page
        // starts its RPC ids at 1 again, so invalidate in-flight replies.
        int failed = ++generation;
        ready = false;
        DocumentServer.Clear();
        if (exporting != null) exporting.Cancel();
        BeginInvoke((Action)(() =>
        {
            if (failed != generation || IsDisposed || canClose) return;
            if (DateTime.UtcNow - lastRestart < TimeSpan.FromMinutes(1) &&
                MessageBox.Show(this, "显示进程再次中断。是否重试？取消将关闭窗口，已保存的草稿会保留。",
                                "JunMD", MessageBoxButtons.RetryCancel, MessageBoxIcon.Warning) != DialogResult.Retry)
            {
                Close();
                return;
            }
            lastRestart = DateTime.UtcNow;
            if (kind == CoreWebView2ProcessFailedKind.RenderProcessExited)
            {
                try
                {
                    core.Reload();
                    return;
                }
                catch (InvalidOperationException) {}
                catch (COMException) {}
            }
            // A browser exit invalidates the controller as well.
            if (browser != null) browser.DisposeAll();
            core = null;
            view.Dispose();
            StartView();
        }));
    }
    static class ImageCache
    {
        sealed class Entry { public string Key; public byte[] Bytes; }
        const long MaxBytes = 24 * 1024 * 1024;
        static readonly object Gate = new object();
        static readonly System.Collections.Generic.LinkedList<Entry> Order =
            new System.Collections.Generic.LinkedList<Entry>();
        static readonly System.Collections.Generic.Dictionary<string, System.Collections.Generic.LinkedListNode<Entry>> Map =
            new System.Collections.Generic.Dictionary<string, System.Collections.Generic.LinkedListNode<Entry>>(StringComparer.OrdinalIgnoreCase);
        static long TotalBytes;
        public static byte[] Read(string path)
        {
            var info = new FileInfo(path);
            if (!info.Exists) throw new FileNotFoundException();
            if (info.Length > MaxBytes / 2) return File.ReadAllBytes(path);
            string key = path + "|" + info.LastWriteTimeUtc.Ticks + "|" + info.Length;
            lock (Gate)
            {
                System.Collections.Generic.LinkedListNode<Entry> node;
                if (Map.TryGetValue(key, out node))
                {
                    Order.Remove(node);
                    Order.AddFirst(node);
                    return node.Value.Bytes;
                }
            }
            byte[] bytes = File.ReadAllBytes(path);
            lock (Gate)
            {
                System.Collections.Generic.LinkedListNode<Entry> existing;
                if (Map.TryGetValue(key, out existing)) return existing.Value.Bytes;
                while (TotalBytes + bytes.Length > MaxBytes && Order.Last != null)
                {
                    var last = Order.Last;
                    Order.RemoveLast();
                    Map.Remove(last.Value.Key);
                    TotalBytes -= last.Value.Bytes.Length;
                }
                var node = Order.AddFirst(new Entry { Key = key, Bytes = bytes });
                Map[key] = node;
                TotalBytes += bytes.Length;
            }
            return bytes;
        }
    }
    void Send(object o)
    {
        if (core == null || IsDisposed) return;
        var json = Json.Serialize(o);
        try { core.PostWebMessageAsJson(json); }
        // A native operation can finish after the WebView has exited but
        // before its ProcessFailed notification reaches the UI thread.
        catch (InvalidOperationException) {}
        catch (COMException) {}
    }
    Task<Disk.Workspace> openingWorkspace;
    Task workspaceWrite = Task.FromResult(true);
    Task inboundOrder = Task.FromResult(true);
    int pendingLarge;
    // Keep the immutable parts on either side of the active record.
    // Each queued writer and recovery read retains its own exact snapshot.
    byte[][] libraryPrefix;
    int libraryRevision;
    int draftRevision;
    System.Collections.Generic.Dictionary<string, string> draftCache =
        new System.Collections.Generic.Dictionary<string, string>(StringComparer.Ordinal);
    Func<string> pendingWorkspace;
    async Task<bool> SaveWorkspace(Map m)
    {
        string json = m.S("json");
        bool hasDraftOps = m.ContainsKey("draftOps") && m["draftOps"] != null;
        bool hasRev = m.ContainsKey("revision");

        // Validate library revision BEFORE mutating any cached state.
        byte[][] nextPrefix = null;
        int nextLibRev = libraryRevision;
        if (hasRev)
        {
            if (m.ContainsKey("before"))
            {
                nextPrefix = new[] {
                    Encoding.UTF8.GetBytes(m.S("before")),
                    Encoding.UTF8.GetBytes(m.S("record")),
                    Encoding.UTF8.GetBytes(m.S("after"))
                };
            }
            else if (libraryPrefix == null || Convert.ToInt32(m["prior"]) != libraryRevision)
                return false;
            else if (m.ContainsKey("record"))
                nextPrefix =
                    new[] { libraryPrefix[0], Encoding.UTF8.GetBytes(m.S("record")), libraryPrefix[2] };
            else
                nextPrefix = libraryPrefix;
            nextLibRev = Convert.ToInt32(m["revision"]);
        }

        // Validate draft operations BEFORE mutating any cached state.
        System.Collections.Generic.Dictionary<string, string> nextDrafts = null;
        int nextDraftRev = draftRevision;
        string finalJson = json;
        if (hasDraftOps)
        {
            if (m.ContainsKey("priorDraft") && Convert.ToInt32(m["priorDraft"]) != draftRevision)
                return false;
            var ops = m["draftOps"] as System.Collections.IEnumerable;
            nextDrafts = new System.Collections.Generic.Dictionary<string, string>(draftCache, StringComparer.Ordinal);
            var resolved = new Map();
            if (ops != null)
            {
                foreach (var item in ops)
                {
                    var op = item as Map;
                    if (op == null) return false;
                    string did = op.S("id");
                    string kind = op.S("kind");
                    string metaJson = op.S("meta");
                    string text;
                    if (kind == "same")
                    {
                        if (!nextDrafts.TryGetValue(did, out text)) return false;
                    }
                    else if (kind == "patch")
                    {
                        string prior;
                        if (!nextDrafts.TryGetValue(did, out prior)) return false;
                        int from = Convert.ToInt32(op["from"]);
                        int to = Convert.ToInt32(op["to"]);
                        if (from < 0 || to < from || to > prior.Length) return false;
                        text = prior.Substring(0, from) + op.S("text") + prior.Substring(to);
                    }
                    else if (kind == "full")
                    {
                        text = op.S("text");
                    }
                    else return false;
                    nextDrafts[did] = text;
                    resolved[did] = new[] { metaJson, Json.Serialize(text) };
                }
            }
            var drop = new System.Collections.Generic.List<string>();
            foreach (var k in nextDrafts.Keys) if (!resolved.ContainsKey(k)) drop.Add(k);
            foreach (var k in drop) nextDrafts.Remove(k);
            var usb = new StringBuilder();
            usb.Append("\"unsaved\":{");
            bool first = true;
            foreach (var kv in resolved)
            {
                if (!first) usb.Append(',');
                first = false;
                var pair = (string[])kv.Value;
                usb.Append(Json.Serialize(kv.Key)).Append(":{\"text\":").Append(pair[1]);
                if (pair[0].Length > 2) usb.Append(',').Append(pair[0].Substring(1));
                else usb.Append('}');
            }
            usb.Append("}}");
            finalJson = json.Substring(0, json.Length - 1) + "," + usb.ToString();
            if (m.ContainsKey("draftRevision")) nextDraftRev = Convert.ToInt32(m["draftRevision"]);
        }
        else if (m.ContainsKey("draftSeed") && m["draftSeed"] is Map)
        {
            nextDrafts = new System.Collections.Generic.Dictionary<string, string>(StringComparer.Ordinal);
            var seed = (Map)m["draftSeed"];
            foreach (var kv in seed) nextDrafts[kv.Key] = Convert.ToString(kv.Value);
            nextDraftRev = m.ContainsKey("draftRevision") ? Convert.ToInt32(m["draftRevision"]) : draftRevision + 1;
        }
        else
        {
            nextDrafts = new System.Collections.Generic.Dictionary<string, string>(StringComparer.Ordinal);
            nextDraftRev = draftRevision + 1;
        }

        // All validations passed: commit cache updates atomically.
        libraryPrefix = nextPrefix;
        if (hasRev) libraryRevision = nextLibRev;
        draftCache = nextDrafts;
        draftRevision = nextDraftRev;

        var prefix = libraryPrefix;
        pendingWorkspace = () => prefix == null ? finalJson :
            String.Concat(prefix.Select(p => Encoding.UTF8.GetString(p))) + finalJson;
        var write = workspaceWrite =
            workspaceWrite.ContinueWith(_ => Disk.SaveWorkspace(prefix, finalJson), TaskScheduler.Default);
        await write;
        if (write == workspaceWrite) pendingWorkspace = null;
        return true;
    }
    async void Message(object s, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (s != core || e.Source != EntryUrl)
            return;
        int messageGeneration = generation;
        int id = 0;
        try
        {
            string rawJson = e.WebMessageAsJson;
            Map m;
            if (rawJson.Length > 32768 || pendingLarge > 0)
            {
                pendingLarge++;
                var prior = inboundOrder;
                var decode = Task.Run(async () => {
                    try { await prior; } catch { }
                    return Json.Deserialize<Map>(rawJson);
                });
                inboundOrder = decode;
                try { m = await decode; }
                finally { pendingLarge--; }
            }
            else
            {
                m = Json.Deserialize<Map>(rawJson);
            }
            if (messageGeneration != generation) return;
            id = Convert.ToInt32(m["id"]);
            string op = m.S("op"), path = m.S("path");
            object result = null;
            switch (op)
            {
            case "boot":
                var pending = pendingWorkspace;
                var opening = openingWorkspace;
                openingWorkspace = null;
                var session = pending == null ? await (opening ?? Task.Run(() => Disk.State())) :
                              await Task.Run(() => new Disk.Workspace { Json = pending() });
                if (messageGeneration != generation) return;
                result = new { state = session.Json,
                               preloaded = pending == null ? session.Preloaded : null,
                               pendingWorkspace = pending != null,
                               damaged = session.Damaged,
                               args = queue.ToArray(),
                               restarted = generation != 0,
                               home = Disk.Home,
                               drafts = Disk.Drafts,
                               userData = UserDocuments.Root,
                               legacyUserData = UserDocuments.Legacy,
                               tourVersion = Disk.TourVersion(),
                               version = AppVersion,
                               appIcon = AppIcon.Preview,
                               iconUnreadable = AppIcon.Unreadable,
                               author = Application.CompanyName,
                               source = Updates.LocalSource(),
                               documents = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments) };
                // A retry reloads the page. Keep the requested files until
                // the page has actually accepted this workspace.
                openingCount = queue.Count;
                break;
            case "ready":
                queue.RemoveRange(0, openingCount);
                openingCount = 0;
                ready = true;
                if (queue.Count > 0 || Directory.GetFiles(Disk.Home, "*.open").Length > 0)
                    Incoming();
                try { result = Disk.UsedVersions(); }
                catch (IOException) {}
                catch (UnauthorizedAccessException) {}
                break;
            case "used":
                Disk.RememberVersion(AppVersion);
                break;
            case "guided":
                Disk.RememberTour(AppVersion);
                break;
            case "title":
                Text = m.S("text") + "JunMD";
                bool isDark = m.S("dark") == "True";
                int dark = isDark ? 1 : 0;
                DwmSetWindowAttribute(Handle, 20, ref dark, 4);
                SaveThemeHint(isDark);
                break;
            case "exit":
                canClose = true;
                Close();
                return;
            case "installUpdate":
                Updates.Start(m.S("version"));
                canClose = true;
                Close();
                return;
            case "drop":
                result = e.AdditionalObjects.OfType<CoreWebView2File>().Select(f => f.Path).ToArray();
                break;
            case "choose":
                await Task.Yield();
                string chooseKind = m.S("kind");
                using (var d = new OpenFileDialog {
                    Multiselect = m.S("many") == "True",
                    Filter = m.S("images") == "True"
                                 ? "图片|*.png;*.jpg;*.jpeg;*.webp;*.gif;*.svg;*.bmp;*.avif;*.ico;*.jfif"
                                 : m.S("any") == "True"
                                 ? "所有文件|*.*"
                                 : chooseKind == "pdf"
                                 ? "PDF 文档|*.pdf"
                                 : chooseKind == "html"
                                 ? "HTML 网页|*.html;*.htm"
                                 : chooseKind == "md"
                                 ? "Markdown 文档|*.md;*.markdown;*.mdown;*.mkd;*.mdx"
                                 : "支持的文档|*.md;*.markdown;*.mdown;*.mkd;*.mdx;*.pdf;*.html;*.htm|Markdown 文档|*.md;*.markdown;*.mdown;*.mkd;*.mdx|PDF 文档|*.pdf|HTML 网页|*.html;*.htm|所有文件|*.*",
                    InitialDirectory = path
                })
                {
                    result = d.ShowDialog(this) == DialogResult.OK ? d.FileNames : new string[0];
                }
                break;
            case "browserOpen":
                result = await browser.Open(m.S("paneId"), m.S("url"));
                break;
            case "browserAction":
                browser.Action(m.S("paneId"), m.S("action"));
                result = true;
                break;
            case "browserLayout":
                browser.ApplyLayout(m);
                result = true;
                break;
            case "browserCapture":
                result = await browser.Capture(m.S("paneId"));
                break;
            case "browserSelection":
                result = await browser.Selection(m.S("paneId"));
                break;
            case "browserClose":
                browser.Close(m.S("paneId"));
                result = true;
                break;
            case "exportDestination":
                await Task.Yield();
                result = await Publication.Choose(this, m);
                break;
            case "renderPdf":
            case "export":
                if (exporting != null)
                    throw new IOException("请等待当前导出完成");
                using (var job = new CancellationTokenSource())
                {
                    exporting = job;
                    try
                    {
                        if (m.S("op") == "renderPdf")
                            result = await Publication.Render(this, core.Environment, m, job.Token);
                        else
                            result = await Publication.Save(this, core.Environment, m, job.Token);
                    }
                    finally
                    {
                        exporting = null;
                        if (closeAfterExport)
                        {
                            closeAfterExport = false;
                            BeginInvoke((Action)Close);
                        }
                    }
                }
                break;
            case "cancelExport":
                if (exporting != null)
                    exporting.Cancel();
                break;
            case "exportImage":
                result = await Task.Run(() => Publication.Image(path));
                break;
            case "destination":
                await Task.Yield();
                using (var d =
                           new SaveFileDialog { DefaultExt = "md", AddExtension = true, FileName = m.S("name"),
                                                Filter = "Markdown 文档|*.md", InitialDirectory = path })
                {
                    if (d.ShowDialog(this) == DialogResult.OK)
                    {
                        string chosen = d.FileName;
                        string hash = await Task.Run(() => {
                            if (!File.Exists(chosen)) return "";
                            using (var fs = File.Open(chosen, FileMode.Open, FileAccess.Read,
                                                      FileShare.ReadWrite | FileShare.Delete))
                                return Disk.StreamHash(fs);
                        });
                        result = new { path = chosen, hash };
                    }
                }
                break;
            case "reveal":
                Reveal(path);
                break;
            case "launch":
                Uri uri;
                if (Uri.TryCreate(path, UriKind.Absolute, out uri) &&
                    (uri.Scheme == "https" || uri.Scheme == "http" || uri.Scheme == "mailto"))
                    Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true });
                else
                {
                    if (!File.Exists(path) && !Directory.Exists(path))
                        throw new IOException("找不到 " + path);
                    if (!System.Text.RegularExpressions.Regex.IsMatch(
                            path, @"\.(pdf|docx?|xlsx?|pptx?|txt|csv|log|mp[34]|wav|zip|rtf|odt|epub)$",
                            System.Text.RegularExpressions.RegexOptions.IgnoreCase) &&
                        MessageBox.Show(this, "使用系统默认程序打开以下文件？请仅打开可信的附件。\n" + path,
                                        "打开附件", MessageBoxButtons.OKCancel,
                                        MessageBoxIcon.Warning) != DialogResult.OK)
                        break;
                    Process.Start(new ProcessStartInfo(Path.GetFullPath(path)) { UseShellExecute = true });
                }
                break;
            case "clipFiles":
                result = Clipboard.GetFileDropList().Cast<string>().ToArray();
                break;
            case "paste":
                // Run only WebView's built-in edit command. Never send keys to the foreground window.
                await core.CallDevToolsProtocolMethodAsync("Input.dispatchKeyEvent",
                    "{\"type\":\"rawKeyDown\",\"commands\":[\"Paste\"]}");
                break;
            case "pasteFiles":
                {
                    string targetDoc = m.S("doc");
                    result = await Task.Run(() => Clip.ForPaste(targetDoc));
                }
                break;
            case "setAppIcon":
                AppIcon.Apply(this, m.S("png"), m.ContainsKey("reset") && Object.Equals(m["reset"], true));
                result = new { appIcon = AppIcon.Preview, shortcuts = await Task.Run(() => AppIcon.RefreshLinks()) };
                break;
            case "chooseFolder":
                await Task.Yield();
                using (var picker = new FolderBrowserDialog {
                    Description = "选择截图工具的保存目录", SelectedPath = path, ShowNewFolderButton = false
                }) result = picker.ShowDialog(this) == DialogResult.OK ? picker.SelectedPath : null;
                break;
            case "copy":
                await Clip.Copy(m);
                break;
            case "state":
                result = await SaveWorkspace(m);
                break;
            default:
                result = await Task.Run(() => Disk.Execute(op, m));
                break;
            }
            if (messageGeneration == generation) Send(new { id = id, result = result });
        }
        catch (Exception ex)
        {
            if (messageGeneration == generation)
                Send(new { id = id, error = ex.Message, backup = ex.Data["backup"] });
        }
    }
}
}
