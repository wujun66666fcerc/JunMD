using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Map = System.Collections.Generic.Dictionary<string, object>;

namespace JunMD
{
// Hosts lazy-initialized, isolated child WebView2 browser panes inside the
// main WinForms window. Uses a separate user-data folder so it never touches
// the main editor's WebView profile or remote debugging endpoint.
sealed class BrowserHost
{
    readonly Form owner;
    readonly Action<object> emit;
    CoreWebView2Environment browserEnv;
    Task<CoreWebView2Environment> creatingEnv;
    readonly Dictionary<string, WebView2> views = new Dictionary<string, WebView2>(StringComparer.Ordinal);
    readonly Dictionary<string, string> pending = new Dictionary<string, string>(StringComparer.Ordinal);
    readonly Dictionary<string, long> pendingGen = new Dictionary<string, long>(StringComparer.Ordinal);
    long nextOpenGen;

    public BrowserHost(Form owner, Action<object> emit)
    {
        this.owner = owner;
        this.emit = emit;
    }

    Task<CoreWebView2Environment> EnsureEnv()
    {
        if (browserEnv != null) return Task.FromResult(browserEnv);
        if (creatingEnv != null) return creatingEnv;
        string dataDir = Path.Combine(Disk.Home, "WebViewBrowser");
        var options = new CoreWebView2EnvironmentOptions();
        creatingEnv = CoreWebView2Environment.CreateAsync(null, dataDir, options).ContinueWith(t => {
            if (t.IsFaulted || t.IsCanceled)
            {
                creatingEnv = null;
                throw t.Exception != null ? t.Exception.GetBaseException() : new IOException("无法初始化内置浏览器");
            }
            browserEnv = t.Result;
            return browserEnv;
        }, TaskScheduler.FromCurrentSynchronizationContext());
        return creatingEnv;
    }

    static bool AllowedUrl(string url)
    {
        if (url == "about:blank") return true;
        Uri uri;
        if (!Uri.TryCreate(url, UriKind.Absolute, out uri)) return false;
        if (uri.Scheme != "http" && uri.Scheme != "https") return false;
        string host = uri.Host.ToLowerInvariant();
        if (host == "junmd.test" || host.EndsWith(".junmd.test")) return false;
        return true;
    }

    void Notify(string id, string kind, object extra = null)
    {
        var payload = new Map { { "id", id }, { "kind", kind } };
        if (extra != null)
        {
            foreach (var p in extra.GetType().GetProperties())
                payload[p.Name] = p.GetValue(extra, null);
        }
        emit(new { action = "browserEvent", data = payload });
    }

    public async Task<bool> Open(string id, string url)
    {
        if (String.IsNullOrEmpty(id)) return false;
        if (!String.IsNullOrEmpty(url) && !AllowedUrl(url))
            throw new IOException("内置浏览器仅支持 http:// 或 https:// 网页地址");
        WebView2 view;
        if (pending.ContainsKey(id))
        {
            pending[id] = url;
            return true;
        }
        if (views.TryGetValue(id, out view))
        {
            if (!String.IsNullOrEmpty(url) && view.CoreWebView2 != null)
                view.CoreWebView2.Navigate(url);
            return true;
        }
        long gen = ++nextOpenGen;
        pending[id] = url;
        pendingGen[id] = gen;
        try
        {
            var env = await EnsureEnv();
            long activeGen;
            if (owner.IsDisposed || !pendingGen.TryGetValue(id, out activeGen) || activeGen != gen) return false;
            view = new WebView2 { Visible = false, Bounds = new Rectangle(0, 0, 100, 100) };
            owner.Controls.Add(view);
            view.BringToFront();
            views[id] = view;
            await view.EnsureCoreWebView2Async(env);
            WebView2 currentView;
            if (owner.IsDisposed || !views.TryGetValue(id, out currentView) || currentView != view)
            {
                try { owner.Controls.Remove(view); } catch { }
                try { view.Dispose(); } catch { }
                return false;
            }
            var core = view.CoreWebView2;
            core.Settings.AreDevToolsEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.AreHostObjectsAllowed = false;
            core.Settings.IsWebMessageEnabled = false;
            core.Settings.IsPasswordAutosaveEnabled = false;
            core.Settings.IsGeneralAutofillEnabled = false;

            core.NavigationStarting += (s, e) => {
                if (!AllowedUrl(e.Uri))
                {
                    e.Cancel = true;
                    Notify(id, "blocked", new { url = e.Uri });
                    return;
                }
                Notify(id, "state", new { loading = true, url = e.Uri, canBack = core.CanGoBack, canForward = core.CanGoForward });
            };
            core.NavigationCompleted += (s, e) => {
                Notify(id, "state", new {
                    loading = false,
                    url = core.Source,
                    title = core.DocumentTitle,
                    canBack = core.CanGoBack,
                    canForward = core.CanGoForward,
                    error = e.IsSuccess ? "" : e.WebErrorStatus.ToString()
                });
            };
            core.SourceChanged += (s, e) => {
                Notify(id, "state", new { url = core.Source, canBack = core.CanGoBack, canForward = core.CanGoForward });
            };
            core.HistoryChanged += (s, e) => {
                Notify(id, "state", new { canBack = core.CanGoBack, canForward = core.CanGoForward });
            };
            core.DocumentTitleChanged += (s, e) => {
                Notify(id, "state", new { title = core.DocumentTitle });
            };
            core.NewWindowRequested += (s, e) => {
                e.Handled = true;
                if (AllowedUrl(e.Uri)) core.Navigate(e.Uri);
            };
            core.ProcessFailed += (s, e) => {
                Notify(id, "crashed", new { error = "网页进程中断，请点击刷新重试" });
            };
            view.KeyDown += (s, e) => {
                bool ctrl = e.Control;
                bool shift = e.Shift;
                bool alt = e.Alt;
                var key = e.KeyCode;
                string shortcut = null;
                if (ctrl && !shift && !alt && key == Keys.L) shortcut = "url";
                else if (ctrl && !shift && !alt && key == Keys.W) shortcut = "close";
                else if (ctrl && shift && !alt && key == Keys.P) shortcut = "commandPalette";
                else if (ctrl && shift && !alt && key == Keys.L) shortcut = "library";
                else if (ctrl && shift && !alt && key == Keys.F) shortcut = "search";
                else if (ctrl && !shift && !alt && key == Keys.Oemcomma) shortcut = "settings";
                else if (!ctrl && !shift && !alt && key == Keys.F11) shortcut = "focus";
                else if (!ctrl && !shift && alt && key == Keys.Left) shortcut = "back";
                else if (!ctrl && !shift && alt && key == Keys.Right) shortcut = "forward";
                if (shortcut != null)
                {
                    e.Handled = true;
                    e.SuppressKeyPress = true;
                    emit(new { action = "browserShortcut", data = shortcut });
                }
            };
            if (pending.TryGetValue(id, out url) && !String.IsNullOrEmpty(url)) core.Navigate(url);
            return true;
        }
        catch
        {
            if (view != null)
            {
                WebView2 currentView;
                if (views.TryGetValue(id, out currentView) && currentView == view) views.Remove(id);
                try { owner.Controls.Remove(view); } catch { }
                try { view.Dispose(); } catch { }
            }
            throw;
        }
        finally
        {
            long activeGen;
            if (pendingGen.TryGetValue(id, out activeGen) && activeGen == gen)
            {
                pending.Remove(id);
                pendingGen.Remove(id);
            }
        }
    }

    public void Action(string id, string action)
    {
        WebView2 view;
        if (!views.TryGetValue(id, out view) || view.CoreWebView2 == null) return;
        var core = view.CoreWebView2;
        switch (action)
        {
        case "back": if (core.CanGoBack) core.GoBack(); break;
        case "forward": if (core.CanGoForward) core.GoForward(); break;
        case "reload": core.Reload(); break;
        case "stop": core.Stop(); break;
        case "focus": view.Focus(); break;
        }
    }

    public void ApplyLayout(Map m)
    {
        double vw = m.ContainsKey("vw") ? Convert.ToDouble(m["vw"]) : 0;
        double vh = m.ContainsKey("vh") ? Convert.ToDouble(m["vh"]) : 0;
        if (vw <= 0 || vh <= 0 || owner.ClientSize.Width <= 0 || owner.ClientSize.Height <= 0)
            return;
        double sx = owner.ClientSize.Width / vw;
        double sy = owner.ClientSize.Height / vh;
        var seen = new HashSet<string>(StringComparer.Ordinal);
        if (m.ContainsKey("views") && m["views"] is System.Collections.IEnumerable)
        {
            foreach (var obj in (System.Collections.IEnumerable)m["views"])
            {
                var item = obj as Map;
                if (item == null) continue;
                string id = item.S("id");
                seen.Add(id);
                WebView2 view;
                if (!views.TryGetValue(id, out view)) continue;
                bool visible = Object.Equals(item["visible"], true);
                int x = (int)Math.Round(Convert.ToDouble(item["x"]) * sx);
                int y = (int)Math.Round(Convert.ToDouble(item["y"]) * sy);
                int w = Math.Max(0, (int)Math.Round(Convert.ToDouble(item["width"]) * sx));
                int h = Math.Max(0, (int)Math.Round(Convert.ToDouble(item["height"]) * sy));
                if (!visible || w < 8 || h < 8)
                {
                    if (view.Visible) view.Visible = false;
                }
                else
                {
                    var rect = new Rectangle(x, y, w, h);
                    if (view.Bounds != rect) view.Bounds = rect;
                    if (!view.Visible)
                    {
                        view.Visible = true;
                        view.BringToFront();
                    }
                }
            }
        }
        foreach (var kv in views)
        {
            if (!seen.Contains(kv.Key) && kv.Value.Visible)
                kv.Value.Visible = false;
        }
    }

    public async Task<object> Capture(string id)
    {
        WebView2 view;
        if (!views.TryGetValue(id, out view) || view.CoreWebView2 == null)
            throw new IOException("当前浏览区尚未打开网页");
        const string script = @"(() => {
  const clone = document.documentElement.cloneNode(true);
  const abs = (v) => { try { return new URL(v, location.href).href; } catch { return v; } };
  clone.querySelectorAll('script,noscript').forEach(el => el.remove());
  clone.querySelectorAll('img[src],source[src],audio[src],video[src]').forEach(el => el.setAttribute('src', abs(el.getAttribute('src'))));
  clone.querySelectorAll('a[href]').forEach(el => el.setAttribute('href', abs(el.getAttribute('href'))));
  clone.querySelectorAll('link[rel=stylesheet][href]').forEach(el => el.setAttribute('href', abs(el.getAttribute('href'))));
  const head = clone.querySelector('head') || clone.insertBefore(document.createElement('head'), clone.firstChild);
  const meta = document.createElement('meta'); meta.setAttribute('charset', 'utf-8');
  head.insertBefore(meta, head.firstChild);
  const src = document.createElement('meta'); src.setAttribute('name', 'junmd-source'); src.setAttribute('content', location.href);
  head.appendChild(src);
  try {
    const sheets = [];
    for (const sheet of document.styleSheets) {
      try {
        const rules = [...sheet.cssRules].map(r => r.cssText).join('\n');
        if (rules) sheets.push(rules);
      } catch {}
    }
    if (sheets.length) {
      const style = document.createElement('style');
      style.textContent = sheets.join('\n');
      head.appendChild(style);
      clone.querySelectorAll('link[rel=stylesheet]').forEach(el => el.remove());
    }
  } catch {}
  return JSON.stringify({ title: document.title || location.hostname, url: location.href, html: '<!doctype html>\n' + clone.outerHTML });
})()";
        string raw = await view.CoreWebView2.ExecuteScriptAsync(script);
        string inner = Json.Deserialize<string>(raw);
        var data = Json.Deserialize<Map>(inner);
        string html = data.S("html");
        if (Encoding.UTF8.GetByteCount(html) > 20 * 1024 * 1024)
            throw new IOException("网页体积超过 20 MB，无法直接保存为离线文档");
        return new { title = data.S("title"), url = data.S("url"), html };
    }

    public async Task<object> Selection(string id)
    {
        WebView2 view;
        if (!views.TryGetValue(id, out view) || view.CoreWebView2 == null)
            return new { text = "", title = "", url = "" };
        string raw = await view.CoreWebView2.ExecuteScriptAsync(
            "JSON.stringify({text:String(getSelection()||''),title:document.title||location.hostname,url:location.href})");
        string inner = Json.Deserialize<string>(raw);
        var data = Json.Deserialize<Map>(inner);
        return new { text = data.S("text"), title = data.S("title"), url = data.S("url") };
    }

    public void Close(string id)
    {
        pending.Remove(id);
        pendingGen.Remove(id);
        WebView2 view;
        if (!views.TryGetValue(id, out view)) return;
        views.Remove(id);
        try
        {
            owner.Controls.Remove(view);
            view.Dispose();
        }
        catch { }
    }

    public void DisposeAll()
    {
        pending.Clear();
        var all = new List<WebView2>(views.Values);
        views.Clear();
        foreach (var view in all)
        {
            try
            {
                owner.Controls.Remove(view);
                view.Dispose();
            }
            catch { }
        }
    }
}
}
