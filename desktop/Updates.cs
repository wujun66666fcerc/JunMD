using System;
using System.Diagnostics;
using System.IO;
using System.Net.Http;
using System.Reflection;
using System.Text.RegularExpressions;
using System.Windows.Forms;
using Map = System.Collections.Generic.Dictionary<string, object>;

namespace JunMD
{
static partial class Updates
{
    static readonly HttpClient Client =
        new HttpClient(new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false }) {
            Timeout = TimeSpan.FromSeconds(9), MaxResponseContentBufferSize = 65536
        };

    public static string LocalSource()
    {
        var origin = Path.Combine(Application.StartupPath, "install-source.txt");
        return File.Exists(origin) ? File.ReadAllText(origin).Trim() : Application.StartupPath;
    }
    static Uri Secure(string address)
    {
        Uri u;
        if (!Uri.TryCreate(address, UriKind.Absolute, out u) || u.Scheme != Uri.UriSchemeHttps ||
            !String.IsNullOrEmpty(u.UserInfo))
            throw new IOException("请使用 HTTPS 更新地址");
        return u;
    }
    public static object Check(string feed, bool local)
    {
        var current = Assembly.GetExecutingAssembly().GetName().Version;
        if (!local && String.IsNullOrWhiteSpace(feed))
        {
            var data = Verified();
            var version = data.S("version");
            return new { official = true, version = version, notes = data.S("notes"), canInstall = Installed(),
                         target = new Version(version + ".0") > current ? Repo + "/releases/tag/v" + version : "" };
        }
        Version latest = current;
        string target = "";
        if (String.IsNullOrWhiteSpace(feed))
        {
            var folder = LocalSource();
            if (!Directory.Exists(folder))
                throw new IOException("找不到安装包目录，请在更新设置中指定地址");
            foreach (string path in Directory.EnumerateFiles(folder, "JunMD-Setup-*-x64.exe"))
            {
                var match = Regex.Match(Path.GetFileName(path), @"^JunMD-Setup-(\d+\.\d+\.\d+)-x64\.exe$",
                                        RegexOptions.IgnoreCase);
                Version version;
                if (!match.Success || !Version.TryParse(match.Groups[1].Value + ".0", out version) ||
                    version <= latest)
                    continue;
                var info = FileVersionInfo.GetVersionInfo(path);
                if ((info.ProductName ?? "").Trim() != "JunMD" ||
                    (info.FileVersion ?? "").Trim() != version.ToString())
                    continue;
                latest = version;
                target = path;
            }
        }
        else
        {
            var uri = Secure(feed);
            string json = Client.GetStringAsync(uri).GetAwaiter().GetResult();
            var data = Json.Codec.Deserialize<Map>(json);
            Version version;
            if (data == null || !Version.TryParse(data.S("version") + ".0", out version) ||
                !Regex.IsMatch(data.S("version"), @"^\d+\.\d+\.\d+$"))
                throw new IOException("更新清单中的版本号无效");
            if (version > current)
            {
                target = Secure(data.S("url")).AbsoluteUri;
                latest = version;
            }
        }
        // Local and custom feeds can only notify, never install.
        return new { version = latest.ToString(3), target = target };
    }
}
}
