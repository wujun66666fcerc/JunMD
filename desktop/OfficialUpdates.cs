using System;
using System.Diagnostics;
using System.IO;
using System.Net.Http;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Windows.Forms;
using Microsoft.Win32;
using Map = System.Collections.Generic.Dictionary<string, object>;

namespace JunMD
{
static partial class Updates
{
    const string Site = "https://wujun66666fcerc.github.io/JunMD-Releases/JunMD-latest.json";
    const string Repo = "https://github.com/wujun66666fcerc/JunMD-Releases";
    const string Registration = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\JunMD.Desktop.x64_is1";
    static readonly HttpClient Installer =
        new HttpClient(new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false }) {
            Timeout = TimeSpan.FromSeconds(120), MaxResponseContentBufferSize = 64 * 1024 * 1024
        };
    static bool Installed()
    {
        using (var key = Registry.CurrentUser.OpenSubKey(Registration))
        {
            var folder = key == null ? null : key.GetValue("InstallLocation") as string;
            return !String.IsNullOrEmpty(folder) &&
                String.Equals(Path.GetFullPath(folder).TrimEnd('\\'), Application.StartupPath.TrimEnd('\\'),
                              StringComparison.OrdinalIgnoreCase);
        }
    }
    static string Fetch(string url)
    {
        return Encoding.UTF8.GetString(Client.GetByteArrayAsync(Secure(url)).GetAwaiter().GetResult());
    }
    static string OfficialFeed()
    {
        string epoch = "?t=" + (DateTime.UtcNow.Ticks / TimeSpan.TicksPerMinute / 5);
        try { return Fetch(Site + epoch); }
        catch (Exception e)
        {
            if (!(e is HttpRequestException || e is OperationCanceledException)) throw;
            return Fetch("https://raw.githubusercontent.com/wujun66666fcerc/JunMD-Releases/main/JunMD-latest.json" + epoch);
        }
    }
    static Map Verified()
    {
        var envelope = Json.Deserialize<Map>(OfficialFeed());
        var payload = Convert.FromBase64String(envelope.S("payload"));
        var signature = Convert.FromBase64String(envelope.S("signature"));
        using (var rsa = new RSACryptoServiceProvider(new CspParameters(24)))
        using (var key = new StreamReader(Assembly.GetExecutingAssembly().GetManifestResourceStream("UpdateKey")))
        {
            rsa.PersistKeyInCsp = false;
            rsa.FromXmlString(key.ReadToEnd());
            if (!rsa.VerifyData(payload, "SHA256", signature))
                throw new IOException("更新清单签名无效，已停止更新");
        }
        var data = Json.Deserialize<Map>(Encoding.UTF8.GetString(payload));
        Version version;
        if (data.S("app") != "JunMD.Windows.x64" || data.S("version") != envelope.S("version") ||
            !Version.TryParse(data.S("version") + ".0", out version) || version.ToString(3) != data.S("version") ||
            data.S("sha256") != envelope.S("sha256") || !Regex.IsMatch(data.S("sha256"), @"^[a-f0-9]{64}\z"))
            throw new IOException("更新清单与签名不符");
        return data;
    }
    static byte[] Download(string version)
    {
        var uri = new Uri(Repo + "/releases/download/v" + version + "/JunMD-Setup-" + version + "-x64.exe");
        for (int i = 0; i < 4; ++i)
            using (var response = Installer.GetAsync(uri).GetAwaiter().GetResult())
            {
                if (response.StatusCode == System.Net.HttpStatusCode.OK)
                    return response.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult();
                var location = response.Headers.Location;
                if ((int)response.StatusCode < 300 || (int)response.StatusCode >= 400 || location == null)
                    throw new IOException("无法下载新版，请稍后重试或打开下载页");
                uri = Secure(new Uri(uri, location).AbsoluteUri);
                if (!uri.IsDefaultPort || (uri.Host != "release-assets.githubusercontent.com" &&
                                           uri.Host != "objects.githubusercontent.com" && uri.Host != "github.com"))
                    throw new IOException("下载地址不在允许的 GitHub 域名内");
            }
        throw new IOException("下载重定向过多");
    }
    static readonly object Gate = new object();
    static string readyPath, readyHash, readyVersion;
    public static void Prepare(string version)
    {
        lock (Gate)
        {
            readyPath = null;
            if (!Installed()) throw new IOException("请使用已安装的 JunMD 进行升级");
            var data = Verified();
            if (version != data.S("version") ||
                new Version(version + ".0") <= Assembly.GetExecutingAssembly().GetName().Version)
                throw new IOException("可用版本已变化，请重新检查更新");
            var bytes = Download(version);
            var digest = Disk.Hash(bytes);
            if (!String.Equals(digest, data.S("sha256"), StringComparison.OrdinalIgnoreCase))
                throw new IOException("安装包校验失败，未运行文件");
            var dir = Path.Combine(Disk.Home, "Updates");
            Directory.CreateDirectory(dir);
            foreach (var old in Directory.GetFiles(dir, "JunMD-Setup-*.exe"))
                try { File.Delete(old); } catch { }
            var file = Path.Combine(dir, "JunMD-Setup-" + version + "-" + Guid.NewGuid().ToString("N") + ".exe");
            using (var output = new FileStream(file, FileMode.CreateNew, FileAccess.Write))
            {
                output.Write(bytes, 0, bytes.Length);
                output.Flush(true);
            }
            var info = FileVersionInfo.GetVersionInfo(file);
            // Inno Setup pads these fixed-size version resources with spaces.
            if ((info.ProductName ?? "").Trim() != "JunMD" || (info.ProductVersion ?? "").Trim() != version)
            {
                try { File.Delete(file); } catch { }
                throw new IOException("安装包的产品或版本不符");
            }
            readyHash = digest;
            readyVersion = version;
            readyPath = file;
        }
    }
    public static void Start(string version)
    {
        lock (Gate)
        {
            if (readyPath == null || readyVersion != version || !Installed())
                throw new IOException("请重新下载并验证安装包");
            // Hold the verified file against replacement until process creation.
            using (var file = File.OpenRead(readyPath))
            {
                if (Disk.StreamHash(file) != readyHash)
                    throw new IOException("下载文件已变化，已取消安装");
                using (var setup = Process.Start(new ProcessStartInfo(readyPath,
                    "/SILENT /NORESTART /JUNMDUPDATE=1") { UseShellExecute = false }))
                    if (setup == null) throw new IOException("未能启动安装程序");
            }
            readyPath = null;
        }
    }
}
}
