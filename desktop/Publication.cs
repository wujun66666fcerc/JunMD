using System;
using System.IO;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Map = System.Collections.Generic.Dictionary<string, object>;

namespace JunMD
{
static class Publication
{
    static string Extension(string format)
    {
        switch (format)
        {
        case "pdf":
        case "html":
        case "md":
            return format;
        case "word":
            return "docx";
        default:
            throw new IOException("不支持该导出格式");
        }
    }
    static void Check(string path, string ext)
    {
        if (!String.Equals(Path.GetExtension(path), "." + ext, StringComparison.OrdinalIgnoreCase))
            throw new IOException("请保留 ." + ext + " 扩展名");
    }
    public static async Task<object> Choose(Form owner, Map m)
    {
        var ext = Extension(m.S("format"));
        using (var d = new SaveFileDialog {
            Title = "导出文档", DefaultExt = ext, AddExtension = true, OverwritePrompt = true,
            Filter = ext.ToUpperInvariant() + " 文档|*." + ext, FileName = Path.GetFileName(m.S("name")),
            InitialDirectory = m.S("path"), RestoreDirectory = true
        })
        {
            if (d.ShowDialog(owner) != DialogResult.OK)
                return null;
            var path = d.FileName;
            Check(path, ext);
            var hash = await Task.Run(() => {
                if (!File.Exists(path))
                    return "";
                using (var stream = File.OpenRead(path))
                    return Disk.StreamHash(stream);
            });
            return new { path, hash };
        }
    }
    public static string Image(string path)
    {
        Uri uri;
        bool remote = Uri.TryCreate(path, UriKind.Absolute, out uri) &&
                      (uri.Scheme == "http" || uri.Scheme == "https");
        if (!remote && (!Disk.Image(path) || !Path.IsPathRooted(path) || path.StartsWith(@"\")))
            throw new IOException("不支持该图片位置");
        string ext;
        var bytes = Disk.Fetch(path, out ext);
        if (!Disk.Image("image." + ext))
            throw new IOException("不支持该图片格式");
        return "data:" + Disk.Mime("image." + ext) + ";base64," + Convert.ToBase64String(bytes);
    }
    public static async Task<string> Save(Form owner, CoreWebView2Environment env, Map m, CancellationToken token)
    {
        var format = m.S("format");
        var path = m.S("path");
        Check(path, Extension(format));
        var content = m.S("content");
        if (String.IsNullOrEmpty(content))
            throw new IOException("导出内容为空");
        bool encoded = format == "pdf" && m.S("encoded") == "True";
        var bytes = format == "word" || encoded ? Convert.FromBase64String(content) : Encoding.UTF8.GetBytes(content);
        if (encoded && (bytes.Length < 5 || Encoding.ASCII.GetString(bytes, 0, 5) != "%PDF-"))
            throw new IOException("PDF 内容校验失败，文件未导出");
        if (format == "pdf" && !encoded)
            bytes = await Print(owner, env, bytes, token);
        token.ThrowIfCancellationRequested();
        return await Task.Run(() => Disk.WriteChecked(path, m.S("hash"), bytes, token));
    }
    public static async Task<string> Render(Form owner, CoreWebView2Environment env, Map m, CancellationToken token)
    {
        var bytes = await Print(owner, env, Encoding.UTF8.GetBytes(m.S("content")), token);
        token.ThrowIfCancellationRequested();
        return Convert.ToBase64String(bytes);
    }
    // Only the standalone document is navigated. No bridge, UI, workspace,
    // file mapping or network access in the print view. Stream large documents
    // rather than relying on NavigateToString's size limit.
    static async Task<byte[]> Print(Form owner, CoreWebView2Environment env, byte[] html, CancellationToken token)
    {
        const string url = "https://print.invalid/";
        using (var stream = new MemoryStream(html, false))
        using (var view = new WebView2 { Visible = false, Width = 794, Height = 1123 })
        using (var cancelReg = token.Register(() => {
            try
            {
                if (owner.IsHandleCreated && !owner.IsDisposed)
                    owner.BeginInvoke((Action)(() => {
                        try { if (view.CoreWebView2 != null) view.CoreWebView2.Stop(); } catch { }
                        try { view.Dispose(); } catch { }
                    }));
            }
            catch { }
        }))
        {
            owner.Controls.Add(view);
            await view.EnsureCoreWebView2Async(env);
            token.ThrowIfCancellationRequested();
            var core = view.CoreWebView2;
            core.Settings.IsScriptEnabled = false;
            core.Settings.IsWebMessageEnabled = false;
            core.Settings.AreHostObjectsAllowed = false;
            core.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All);
            core.WebResourceRequested += (s, e) => {
                e.Response = e.Request.Uri == url
                    ? env.CreateWebResourceResponse(stream, 200, "OK",
                        "Content-Type: text/html; charset=utf-8\r\nCache-Control: no-store")
                    : env.CreateWebResourceResponse(null, 403, "Forbidden", "");
            };
            var loaded = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            core.NavigationCompleted += (s, e) => loaded.TrySetResult(e.IsSuccess);
            core.Navigate(url);
            if (await Task.WhenAny(loaded.Task, Task.Delay(30000, token)) != loaded.Task || !await loaded.Task)
                throw new IOException("打印页面加载失败，请重试");
            if (await core.ExecuteScriptAsync(
                    "!!document.querySelector('article.paper') && [...document.images].every(i=>i.complete && i.naturalWidth>0)") != "true")
                throw new IOException("打印页面或图片未完整加载");
            for (int i = 0; ; i++)
            {
                token.ThrowIfCancellationRequested();
                string fontState = await core.ExecuteScriptAsync(
                    "document.body.offsetHeight; [...document.fonts].some(f=>f.status==='error')?'error':(document.fonts.status==='loaded'?'loaded':'pending')");
                if (fontState == "\"loaded\"") break;
                if (fontState == "\"error\"") throw new IOException("打印字体加载失败，请检查安装文件");
                if (i >= 100)
                    throw new IOException("打印字体未完整加载，请重试");
                await Task.Delay(50, token);
            }
            var print = env.CreatePrintSettings();
            print.PageWidth = 210 / 25.4;
            print.PageHeight = 297 / 25.4;
            print.MarginTop = print.MarginBottom = print.MarginLeft = print.MarginRight = 0;
            print.ShouldPrintBackgrounds = true;
            print.ShouldPrintHeaderAndFooter = false;
            var printTask = core.PrintToPdfStreamAsync(print);
            if (await Task.WhenAny(printTask, Task.Delay(60000, token)) != printTask)
            {
                token.ThrowIfCancellationRequested();
                throw new IOException("生成 PDF 超时，请重试");
            }
            using (var pdf = await printTask)
            using (var buffer = new MemoryStream())
            {
                pdf.CopyTo(buffer);
                if (buffer.Length == 0)
                    throw new IOException("未能生成 PDF，请检查 WebView2 运行时");
                return buffer.ToArray();
            }
        }
    }
}
}
