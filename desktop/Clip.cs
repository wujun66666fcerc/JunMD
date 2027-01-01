using System;
using System.Linq;
using System.IO;
using System.Text;
using System.Drawing;
using System.Drawing.Imaging;
using System.Collections.Generic;
using System.Threading.Tasks;
using System.Windows.Forms;
using Map = System.Collections.Generic.Dictionary<string, object>;

namespace JunMD
{
static class Clip
{
    static string[] recent = new string[0];
    static string lastDoc, lastMarkup;
    static long generation;

    // Fetch, convert, and encode off the WebView thread. Only publication runs
    // on the owning STA. A slow network image must not replace a newer copy.
    public static async Task Copy(Map m)
    {
        long request = ++generation;
        uint sequence = PasteHost.GetClipboardSequenceNumber();
        var data = await Task.Run(() => Prepare(m));
        if (request != generation || sequence != PasteHost.GetClipboardSequenceNumber())
        {
            ((RichSelection)data).DisposeOwned();
            throw new InvalidOperationException("剪贴板已有更新的操作，已保留原内容");
        }
        RichSelection.Put(data);
        lastDoc = m.S("doc");
        lastMarkup = m.S("markup");
        recent = m.List("files").Concat(m.List("images")).ToArray();
    }
    public static object ForPaste(string doc)
    {
        bool own = RichSelection.Published != 0 && RichSelection.Published == PasteHost.GetClipboardSequenceNumber();
        if (own && (lastDoc == doc || recent.Length == 0) && !String.IsNullOrEmpty(lastMarkup))
            return new { markup = lastMarkup, paths = new string[0] };
        return new { markup = "", paths = PastePaths(own) };
    }
    static string[] PastePaths(bool own)
    {
        var files = Clipboard.GetFileDropList().Cast<string>().ToArray();
        var mapped = own && files.Length == recent.Length ? recent : files;
        // The clipboard transport cache and draft files have a limited lifetime.
        return mapped
            .Select(path => path.StartsWith(Disk.Home + @"\", StringComparison.OrdinalIgnoreCase) &&
                                    Disk.Image(path) && File.Exists(path)
                                ? "data:" + Disk.Mime(path) + ";base64," +
                                      Convert.ToBase64String(File.ReadAllBytes(path))
                                : path)
            .ToArray();
    }
    // Build CF_HTML in its final UTF-8 buffer. Embedding a screenshot via
    // concatenated UTF-16 strings kept several full-size copies alive at once.
    static MemoryStream HtmlData(string html, List<Tuple<string, byte[]>> images)
    {
        const string head = "Version:0.9\r\nStartHTML:{0:0000000000}\r\nEndHTML:{1:0000000000}" +
                            "\r\nStartFragment:{2:0000000000}\r\nEndFragment:{3:0000000000}\r\n";
        const string pre = "<html><head><meta charset=\"utf-8\"></head><body><!--StartFragment-->";
        const string post = "<!--EndFragment--></body></html>";
        int start = String.Format(head, 0, 0, 0, 0).Length;
        int capacity = start + pre.Length + Encoding.UTF8.GetByteCount(html) + post.Length + 1;
        foreach (var item in images)
            capacity = checked(capacity + item.Item1.Length + (item.Item2.Length + 2) / 3 * 4);
        var stream = new MemoryStream(capacity);
        stream.Position = start;
        using (var writer = new StreamWriter(stream, new UTF8Encoding(false), 32768, true))
        {
            writer.Write(pre);
            int offset = 0;
            if (images.Count > 0)
            {
                const int block = 3 * 8192;
                var chars = new char[4 * 8192];
                foreach (System.Text.RegularExpressions.Match match in System.Text.RegularExpressions.Regex.Matches(
                    html, "(?<=<img src=\")junmd-image-([0-9]+)-src(?=\")"))
                {
                    int index;
                    if (!Int32.TryParse(match.Groups[1].Value, out index) || index >= images.Count)
                        continue;
                    writer.Write(html.Substring(offset, match.Index - offset));
                    offset = match.Index + match.Length;
                    writer.Write(images[index].Item1);
                    var bytes = images[index].Item2;
                    for (int i = 0; i < bytes.Length; i += block)
                    {
                        int n = Convert.ToBase64CharArray(bytes, i, Math.Min(block, bytes.Length - i), chars, 0);
                        writer.Write(chars, 0, n);
                    }
                }
            }
            writer.Write(html.Substring(offset));
            writer.Write(post);
            writer.Write('\0');
        }
        int end = (int)stream.Length - 1;
        var header = String.Format(head, start, end, start + pre.Length, end - post.Length);
        Encoding.ASCII.GetBytes(header, 0, header.Length, stream.GetBuffer(), 0);
        stream.Position = 0;
        return stream;
    }
    // Publish the file and encoded bytes first. Decoding a photo or encoding it
    // for a bitmap-only client should not delay the editor's cut transaction.
    static void OfferPicture(RichSelection data, byte[] bytes, string mime)
    {
        bool png = bytes.Length > 24 && BitConverter.ToUInt64(bytes, 0) == 0x0A1A0A0D474E5089UL;
        if (png)
            data.SetData("PNG", false, new MemoryStream(bytes, false));
        else if (mime != "image/jpeg" && mime != "image/gif" && mime != "image/bmp" && mime != "image/ico")
            return; // Other formats still supply their original file and HTML.
        var formats = new Lazy<Tuple<Bitmap, MemoryStream>>(() =>
        {
            try
            {
                using (var input = new MemoryStream(bytes))
                using (var img = Image.FromStream(input))
                {
                    MemoryStream encoded = null;
                    if (!png)
                    {
                        encoded = new MemoryStream();
                        img.Save(encoded, ImageFormat.Png);
                        encoded.Position = 0;
                        data.TrackDisposable(encoded);
                    }
                    var bmp = new Bitmap(img);
                    data.TrackDisposable(bmp);
                    return Tuple.Create(bmp, encoded);
                }
            }
            catch (ArgumentException) { return null; }
        });
        data.Offer(DataFormats.Bitmap, formats, pair => pair.Item1);
        if (!png)
            data.Offer("PNG", formats, pair => pair.Item2);
    }
    static DataObject Prepare(Map m)
    {
        string html = m.S("html"), text = m.S("text");
        var files = m.List("files").ToList();
        var images = m.List("images");
        var parts = m.List("parts");
        bool mixed = images.Length > 0 && files.Count == 0 && parts.Length == images.Length + 1 &&
                     !String.IsNullOrWhiteSpace(text);
        var data = new RichSelection(text, images.Length > 0, mixed ? String.Concat(parts) : null);
        var embedded = new List<Tuple<string, byte[]>>();
        foreach (var file in files)
            if (!File.Exists(file))
                throw new FileNotFoundException("找不到 " + file);
        var clipDir = Path.Combine(Disk.Home, "Clipboard");
        bool prunedClip = false;
        for (int i = 0; i < images.Length; i++)
        {
            string src = images[i], ext = "";
            var bytes = Disk.Fetch(src, out ext);
            if (mixed) data.ImageBytes += bytes.LongLength;
            string path = src;
            if (src.StartsWith("data:") || src.StartsWith("http", StringComparison.OrdinalIgnoreCase))
            {
                if (!Disk.Image("a." + ext) || ext.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0)
                    throw new IOException("不支持的图片类型");
                if (!prunedClip)
                {
                    prunedClip = true;
                    Directory.CreateDirectory(clipDir);
                    foreach (var old in Directory.GetFiles(clipDir))
                        try
                        {
                            if (File.GetLastWriteTimeUtc(old) < DateTime.UtcNow.AddDays(-1))
                                File.Delete(old);
                        }
                        catch { }
                }
                path = Path.Combine(clipDir, Disk.Hash(bytes) + "." + ext);
                try
                {
                    using (var fs = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                        fs.Write(bytes, 0, bytes.Length);
                }
                catch (IOException)
                {
                    if (!File.Exists(path)) throw;
                }
            }
            files.Add(path);
            var mime = Disk.Mime(path);
            embedded.Add(Tuple.Create("data:" + mime + ";base64,", bytes));
            if (images.Length == 1 && String.IsNullOrWhiteSpace(text))
                OfferPicture(data, bytes, mime);
        }
        if (text.Length > 0)
            data.SetData(DataFormats.UnicodeText, false, text);
        if (html.Length > 0 && images.Length > 0)
            data.Offer(DataFormats.Html, () => HtmlData(html, embedded));
        else if (html.Length > 0)
            data.SetData(DataFormats.Html, false, HtmlData(html, embedded));
        // Some web editors ignore HTML as soon as any attachment is offered.
        if (mixed && m.S("kind") == "rich") return data;
        if (files.Count > 0)
            data.SetData(DataFormats.FileDrop, false, files.ToArray());
        if (mixed)
        {
            // Control characters in source snippets may not be legal XML.
            // Preserve all standard formats even if the chat format is unavailable.
            try { System.Xml.XmlConvert.VerifyXmlChars(text); }
            catch (System.Xml.XmlException) { return data; }
            data.Offer("WeChat_RichEdit_Format", () => ChatXml("WeChatRichEditFormat", parts, files));
            data.Offer("QQ_Unicode_RichEdit_Format", () => ChatXml("QQRichEditFormat", parts, files));
        }
        return data;
    }
    static MemoryStream ChatXml(string root, string[] parts, List<string> files)
    {
        var stream = new MemoryStream();
        var settings = new System.Xml.XmlWriterSettings {
            Encoding = new UTF8Encoding(false), OmitXmlDeclaration = true,
            NewLineHandling = System.Xml.NewLineHandling.None
        };
        using (var writer = System.Xml.XmlWriter.Create(stream, settings))
        {
            writer.WriteStartElement(root);
            for (int i = 0; i < parts.Length; ++i)
            {
                if (i > 0)
                {
                    writer.WriteStartElement("EditElement");
                    writer.WriteAttributeString("type", "1");
                    writer.WriteAttributeString("filepath", Path.GetFullPath(files[i - 1]));
                    writer.WriteFullEndElement();
                }
                if (parts[i].Length == 0) continue;
                writer.WriteStartElement("EditElement");
                writer.WriteAttributeString("type", "0");
                writer.WriteCData(parts[i]);
                writer.WriteEndElement();
            }
            writer.WriteEndElement();
        }
        stream.Position = 0;
        return stream;
    }
}
}
