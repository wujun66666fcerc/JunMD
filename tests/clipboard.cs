using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Map = System.Collections.Generic.Dictionary<string, object>;

namespace JunMD
{
// Compiled instead of desktop/PasteHost.cs. Clipboard shadows WinForms in
// this test assembly only.
static class PasteHost
{
    public static uint Sequence;
    public static IntPtr Window = new IntPtr(1);
    public static bool Pressed = true, VDown, Modified = false;
    public static uint Watching;
    public static void Watch(uint sequence) { Watching = sequence; Interrupted = false; }
    public static bool Pasting(IntPtr window, uint sequence) { return Pressed; }
    public static bool Interrupted;
    public static bool NativeRead;
    public static bool ReadsAgain(IntPtr window, Stopwatch elapsed, int until) { return NativeRead; }
    public static bool SendPaste()
    {
        ClipboardTest.CheckOwner();
        if (Watching != 0 || Clipboard.Data is RichSelection ||
            Clipboard.Data.GetText() != ClipboardTest.Payload)
            throw new Exception("unexpected text or input");
        Count++;
        return true;
    }
    public static int Count;
    public static int Checks;
    public static Func<bool> Probe = () => true;
    public static IntPtr GetForegroundWindow() { return Window; }
    public static uint GetClipboardSequenceNumber() { return Sequence; }
    public static int OleFlushClipboard() { return 0; }
    public static int[] Capture(IntPtr target) { return new int[] { 1 }; }
    public static bool NeedsText(IntPtr target, int[] id, string text, string prose)
    {
        Interlocked.Increment(ref Checks);
        return Probe();
    }
}
static class Clipboard
{
    public static DataObject Data;
    public static int FailedAttempts;
    public static string[] GetFileDropList() { return (string[])Data.GetData(DataFormats.FileDrop, false); }
    public static void SetDataObject(DataObject data, bool flush, int retries, int delay)
    {
        ClipboardTest.CheckOwner();
        if (FailedAttempts > 0)
        {
            FailedAttempts--;
            throw new ExternalException("clipboard busy");
        }
        Data = data;
        PasteHost.Sequence++;
    }
}
static class ClipboardTest
{
    public const string Payload = "标题一\n〔图 1〕\n正文📝\n〔图 2〕";
    static int owner;
    static bool wrongThread;
    public static void CheckOwner()
    {
        if (Thread.CurrentThread.ManagedThreadId != owner ||
            Thread.CurrentThread.GetApartmentState() != ApartmentState.STA)
            wrongThread = true;
    }
    static void Check(bool condition, string label)
    {
        if (!condition || wrongThread) throw new Exception(label);
        Console.WriteLine("PASS " + label);
    }
    static async Task Wait(Func<bool> ready)
    {
        var clock = Stopwatch.StartNew();
        while (!ready())
        {
            if (clock.ElapsedMilliseconds > 3000) throw new Exception("timeout");
            await Task.Delay(10);
        }
    }
    static string Field(string header, string name)
    {
        return header.Split(new string[] {name + ":"}, StringSplitOptions.None)[1].Substring(0, 10);
    }
    static async Task Test()
    {
        var a = new byte[3 * 8192 + 1];
        new Random(12).NextBytes(a);
        byte[] b = { 1, 2, 3, 4, 5 };
        File.WriteAllBytes("a.png", a);
        File.WriteAllBytes("b.png", b);
        string html = "文字📝<img src=\"junmd-image-0-src\"><br><img src=\"junmd-image-1-src\">完";
        await Clip.Copy(new Map {{"doc","d"}, {"markup","原引用"}, {"text",Payload}, {"html", html},
            {"parts",new [] {"标题一\n","\n正文📝\n",""}},
            {"images",new [] {Path.GetFullPath("a.png"),Path.GetFullPath("b.png")}}});
        var data = Clipboard.Data;
        foreach (var flavor in new[] { "WeChat_RichEdit_Format", "QQ_Unicode_RichEdit_Format" })
        {
            var stream = data.GetData(flavor, false) as MemoryStream;
            Check(stream != null, flavor + " offered");
            var xml = new System.Xml.XmlDocument();
            xml.LoadXml(Encoding.UTF8.GetString(stream.ToArray()));
            var nodes = xml.DocumentElement.ChildNodes;
            Check(xml.DocumentElement.Name == (flavor[0] == 'W' ? "WeChatRichEditFormat" : "QQRichEditFormat") &&
                nodes.Count == 4 && nodes[0].InnerText == "标题一\n" && nodes[2].InnerText == "\n正文📝\n" &&
                nodes[1].Attributes["filepath"].Value == Path.GetFullPath("a.png") &&
                nodes[3].Attributes["filepath"].Value == Path.GetFullPath("b.png"), flavor + " interleaved order");
        }
        var bytes = ((MemoryStream)data.GetData(DataFormats.Html, false)).ToArray();
        var header = Encoding.UTF8.GetString(bytes, 0, 110);
        int from = int.Parse(Field(header, "StartFragment")), to = int.Parse(Field(header, "EndFragment"));
        Check(int.Parse(Field(header, "EndHTML")) == bytes.Length - 1 && bytes.Last() == 0 &&
            Encoding.UTF8.GetString(bytes, from, to - from) ==
                html.Replace("junmd-image-0-src","data:image/png;base64," + Convert.ToBase64String(a))
                    .Replace("junmd-image-1-src","data:image/png;base64," + Convert.ToBase64String(b)),
            "CF_HTML UTF-8 offsets, base64 chunk boundary, padding and original image order");
        Check(!RichSelection.AlreadyPasted("标题一\r\n其他内容", Payload) &&
              RichSelection.AlreadyPasted("草稿\r\n" + Payload.Replace("\n","\r\n") + "\n", Payload),
              "shared first line does not suppress new text; complete adjacent text is not duplicated");
        Check(RichSelection.AlreadyPasted("草稿 标题一\uFFFC\r\n正文📝\uFFFC", Payload, "标题一\n\n正文📝\n") &&
              !RichSelection.AlreadyPasted("标题一", Payload, "标题一\n\n正文📝\n"),
              "native inline images do not require numbered labels");
        Check(EditorFocus.Multiline("expanded=false;multiline=true;required=false") &&
              !EditorFocus.Multiline("multiline=true;readonly=true") &&
              !EditorFocus.Multiline("multiline=false") && !EditorFocus.Multiline(null),
              "only known, writable multiline controls qualify");

        Check(PasteHost.Watching == PasteHost.Sequence, "mixed clipboard enables shortcut recognition");
        var selection = (RichSelection)data;
        selection.ImageBytes = 2 * 1024 * 1024;
        PasteHost.NativeRead = true;
        var decoding = Stopwatch.StartNew();
        PasteHost.Probe = () => decoding.ElapsedMilliseconds < 150;
        Clipboard.GetFileDropList();
        await Wait(() => PasteHost.Checks != 0);
        Check(decoding.ElapsedMilliseconds >= 150 && PasteHost.Count == 0,
              "native large HTML has time to insert its own text before the probe");
        selection.ImageBytes = 0;
        PasteHost.NativeRead = false;
        PasteHost.Probe = () => true;
        PasteHost.Checks = 0;
        PasteHost.Pressed = false;
        Clipboard.GetFileDropList();
        await Task.Delay(100);
        Check(PasteHost.Checks == 0, "background format reads do not paste");
        PasteHost.Pressed = true;
        PasteHost.VDown = true;
        // Force the first request onto an MTA before racing more OLE callbacks.
        await Task.Run(() => {
            if (Thread.CurrentThread.GetApartmentState() != ApartmentState.MTA) throw new Exception("not MTA");
            Clipboard.GetFileDropList();
            Parallel.For(0, 24, i => Clipboard.GetFileDropList());
        });
        Clipboard.GetFileDropList();
        await Task.Delay(100);
        Check(PasteHost.Count == 0, "wait for key release");
        Clipboard.FailedAttempts = 2;
        PasteHost.VDown = false;
        var elapsed = Stopwatch.StartNew();
        await Wait(() => PasteHost.Count == 1);
        Console.WriteLine("release to supplement (ms) " + elapsed.ElapsedMilliseconds);
        await Wait(() => Clipboard.Data == data);
        Check(PasteHost.Checks == 3 && PasteHost.Count == 1 && PasteHost.Watching == PasteHost.Sequence &&
            Json.Codec.Serialize(Clip.ForPaste("d")).Contains("原引用") &&
            !Json.Codec.Serialize(Clip.ForPaste("other")).Contains("原引用"),
            "concurrent requests coalesced on owner STA, contention recovered, original markup restored for same doc only when images exist");

        PasteHost.Probe = () => { PasteHost.Interrupted = true; return true; };
        Clipboard.GetFileDropList();
        await Task.Delay(180);
        Check(PasteHost.Interrupted && PasteHost.Count == 1, "new typing cancels a pending supplement");
        PasteHost.Interrupted = false;
        PasteHost.Checks = 0;
        Clipboard.FailedAttempts = 1;
        PasteHost.Probe = () => PasteHost.Checks == 1;
        Clipboard.GetFileDropList();
        await Task.Delay(180);
        Check(PasteHost.Checks == 2 && PasteHost.Count == 1, "editor changed during clipboard contention");
        PasteHost.Probe = () => { PasteHost.Window = new IntPtr(2); return true; };
        Clipboard.GetFileDropList();
        await Task.Delay(180);
        Check(PasteHost.Checks == 3 && PasteHost.Count == 1, "foreground changed during inspection");
        PasteHost.Probe = () => { Thread.Sleep(1150); return true; };
        Clipboard.GetFileDropList();
        await Task.Delay(1300);
        Check(PasteHost.Checks == 4 && PasteHost.Count == 1, "stale accessibility result cannot paste late");
        PasteHost.Probe = () => { PasteHost.Sequence++; return true; };
        Clipboard.GetFileDropList();
        await Task.Delay(160);
        Clipboard.GetFileDropList();
        await Task.Delay(160);
        Check(PasteHost.Checks == 5 && PasteHost.Count == 1, "new copy before paste and stale data object");
        PasteHost.Probe = () => true;
        RichSelection.Put(data);
        Clipboard.GetFileDropList();
        await Wait(() => PasteHost.Count == 2);
        var newer = new DataObject("newer copy");
        Clipboard.SetDataObject(newer, true, 0, 0);
        await Task.Delay(520);
        Check(Clipboard.Data == newer, "preserve newer copy during restore");
        RichSelection.Put(data);
        Clipboard.GetFileDropList();
        await Wait(() => PasteHost.Count == 3);
        RichSelection.Flush();
        Check(Clipboard.Data == data && PasteHost.Watching == 0, "close during supplement retains original mixed clipboard");
        var special = "〔图 1〕文字 & <tag> ]]> 示例";
        var sample = new Map {{"text",special + "〔图 1〕"}, {"parts",new [] {special, ""}},
            {"images",new [] {Path.GetFullPath("a.png")}}};
        await Clip.Copy(sample);
        var doc = new System.Xml.XmlDocument();
        doc.LoadXml(Encoding.UTF8.GetString(((MemoryStream)Clipboard.Data.GetData("WeChat_RichEdit_Format",false)).ToArray()));
        Check(doc.DocumentElement.FirstChild.InnerText == special, "literal image labels, XML and CDATA boundaries");
        sample["text"] = "bad\u0001〔图 1〕";
        sample["parts"] = new [] {"bad\u0001",""};
        await Clip.Copy(sample);
        Check(!Clipboard.Data.GetDataPresent("WeChat_RichEdit_Format",false) &&
              Clipboard.GetFileDropList().Length == 1 && Clipboard.Data.GetText() == (string)sample["text"],
              "invalid XML does not break standard clipboard formats");
        sample["kind"] = "rich";
        await Clip.Copy(sample);
        Check(PasteHost.Watching == 0 && !Clipboard.Data.GetDataPresent(DataFormats.FileDrop),
              "rich-only copies never watch for shortcuts");
        await Clip.Copy(new Map {{"doc","d"}, {"markup","### 标题\n\n正文"}, {"text","标题\n正文"}});
        Check(PasteHost.Watching == 0 && Json.Codec.Serialize(Clip.ForPaste("other")).Contains("### 标题"),
            "image-free Markdown copy keeps lossless markup across documents");
        await Clip.Copy(new Map {{"text","纯文字"}});
        Check(PasteHost.Watching == 0, "plain copies never watch for shortcuts");
    }
    [STAThread]
    public static void Main()
    {
        owner = Thread.CurrentThread.ManagedThreadId;
        using (var control = new Control())
        {
            control.CreateControl();
            control.BeginInvoke(new Action(async () => {
                try { await Test(); }
                catch (Exception error) { Console.Error.WriteLine(error); Environment.ExitCode = 1; }
                finally { Application.ExitThread(); }
            }));
            Application.Run();
        }
    }
}
}
