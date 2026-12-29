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
                File.WriteAllText(request + ".tmp", Json.Codec.Serialize(Args(args)));
                File.Move(request + ".tmp", request);
                using (var signal = new EventWaitHandle(false, EventResetMode.AutoReset, key + "_show"))
                    signal.Set();
                return;
            }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            using (var signal = new EventWaitHandle(false, EventResetMode.AutoReset, key + "_show"))
            {
                var w = new Window();
                w.queue.AddRange(Args(args));
                var watcher = ThreadPool.RegisterWaitForSingleObject(signal,
                                                                     (state, timeout) =>
                                                                     {
                                                                         if (w.IsHandleCreated && !w.IsDisposed)
                                                                             w.BeginInvoke((Action)w.Incoming);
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
                queue.AddRange(Args(Json.Codec.Deserialize<string[]>(File.ReadAllText(f))));
                File.Delete(f);
            }
            catch (IOException)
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
    public Window()
    {
        Icon = AppIcon.Startup();
        Text = "JunMD";
        StartPosition = FormStartPosition.CenterScreen;
        AutoScaleMode = AutoScaleMode.Dpi;
        MinimumSize = new Size(720, 460);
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
            // Inspect the workspace while WebView2 starts. Only the first
            // page may consume this read. Reloads must see the latest write.
            openingWorkspace = Task.Run(() => Disk.State());
            StartView();
        };
        FormClosing += (s, e) =>
        {
            if (exporting != null)
            {
                e.Cancel = true;
                closeAfterExport = true;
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
            view = new WebView2 { Dock = DockStyle.Fill };
            Controls.Add(view);
            var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(Disk.Home, "WebView"));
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
                    var stream = new MemoryStream(await Task.Run(() => File.ReadAllBytes(path)));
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
    void Send(object o)
    {
        if (core == null || IsDisposed) return;
        var json = Json.Codec.Serialize(o);
        try { core.PostWebMessageAsJson(json); }
        // A native operation can finish after the WebView has exited but
        // before its ProcessFailed notification reaches the UI thread.
        catch (InvalidOperationException) {}
        catch (COMException) {}
    }
    Task<Disk.Workspace> openingWorkspace;
    Task workspaceWrite = Task.FromResult(true);
    // Keep the immutable parts on either side of the active record.
    // Each queued writer and recovery read retains its own exact snapshot.
    byte[][] libraryPrefix;
    int libraryRevision;
    Func<string> pendingWorkspace;
    async Task<bool> SaveWorkspace(Map m)
    {
        string json = m.S("json");
        if (m.ContainsKey("revision"))
        {
            if (m.ContainsKey("before"))
            {
                libraryPrefix = new[] {
                    Encoding.UTF8.GetBytes(m.S("before")),
                    Encoding.UTF8.GetBytes(m.S("record")),
                    Encoding.UTF8.GetBytes(m.S("after"))
                };
            }
            else if (libraryPrefix == null || Convert.ToInt32(m["prior"]) != libraryRevision)
                return false; // Ask the page for a complete snapshot.
            else if (m.ContainsKey("record"))
                libraryPrefix =
                    new[] { libraryPrefix[0], Encoding.UTF8.GetBytes(m.S("record")), libraryPrefix[2] };
            libraryRevision = Convert.ToInt32(m["revision"]);
        }
        else libraryPrefix = null;
        var prefix = libraryPrefix;
        pendingWorkspace = () => prefix == null ? json :
            String.Concat(prefix.Select(p => Encoding.UTF8.GetString(p))) + json;
        var write = workspaceWrite =
            workspaceWrite.ContinueWith(_ => Disk.SaveWorkspace(prefix, json), TaskScheduler.Default);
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
            Map m = Json.Codec.Deserialize<Map>(e.WebMessageAsJson);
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
                               pendingWorkspace = pending != null,
                               damaged = session.Damaged,
                               args = queue.ToArray(),
                               restarted = generation != 0,
                               home = Disk.Home,
                               drafts = Disk.Drafts,
                               userData = UserDocuments.Root,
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
                int dark = m.S("dark") == "True" ? 1 : 0;
                DwmSetWindowAttribute(Handle, 20, ref dark, 4);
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
            case "browserNavigate":
                browser.Navigate(m.S("paneId"), m.S("url"));
                result = true;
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
                        result = new { path = d.FileName, hash = File.Exists(d.FileName)
                                                                     ? Disk.Hash(File.ReadAllBytes(d.FileName))
                                                                     : "" };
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
                result = Clip.ForPaste(m.S("doc"));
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
