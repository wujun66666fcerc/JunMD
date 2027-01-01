using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
namespace JunMD
{
// A web paste handler can receive just Files even with plain text and HTML
// on the clipboard. Guard the second paste by both window and editor identity.
class RichSelection : DataObject
{
    internal const int CheckLength = 4096;
    static volatile RichSelection live;
    public static uint Published { get; private set; }
    readonly bool delayed;
    readonly string message, prose;
    internal long ImageBytes;
    volatile bool requestedHtml;
    SynchronizationContext owner;
    int busy;
    uint temporary;
    public RichSelection(string text, bool hasImages, string body = null)
    {
        delayed = hasImages;
        message = hasImages ? text : "";
        prose = body;
    }
    readonly System.Collections.Generic.List<IDisposable> ownedResources =
        new System.Collections.Generic.List<IDisposable>();
    readonly System.Collections.Generic.Dictionary<string, Func<object>> lazyProviders =
        new System.Collections.Generic.Dictionary<string, Func<object>>(StringComparer.Ordinal);
    readonly System.Collections.Generic.Dictionary<string, object> lazyValues =
        new System.Collections.Generic.Dictionary<string, object>(StringComparer.Ordinal);
    readonly object lazyGate = new object();
    internal void DisposeOwned()
    {
        lock (lazyGate)
        {
            foreach (var r in ownedResources)
                try { r.Dispose(); } catch { }
            ownedResources.Clear();
            lazyValues.Clear();
            lazyProviders.Clear();
        }
    }
    internal void TrackDisposable(IDisposable resource)
    {
        if (resource == null) return;
        lock (lazyGate) ownedResources.Add(resource);
    }
    public static void Put(DataObject payload)
    {
        var own = (RichSelection)payload;
        own.owner = SynchronizationContext.Current;
        // Release any previous selection's owned GDI+ resources once replaced.
        var previous = live;
        if (previous != null && previous != own) previous.DisposeOwned();
        // Publish all formats through OLE. Eagerly flushing a large bitmap
        // serializes every format even when the paste target only needs a path.
        Clipboard.SetDataObject(own, !own.delayed, 10, 40);
        Published = PasteHost.GetClipboardSequenceNumber();
        live = own.delayed ? own : null;
        PasteHost.Watch(own.prose != null && own.GetDataPresent(DataFormats.FileDrop, false) ? Published : 0);
    }
    public static void Flush()
    {
        PasteHost.Watch(0);
        if (live != null)
        {
            var current = live;
            if (current.temporary != 0 && current.temporary == PasteHost.GetClipboardSequenceNumber())
                try { Clipboard.SetDataObject(current, false, 0, 0); }
                catch (ExternalException) { }
            live = null;
            PasteHost.OleFlushClipboard();
            current.DisposeOwned();
        }
    }
    // Advertise formats immediately. Materialise the requested one only when
    // the consumer actually asks OLE for it.
    public void Offer(string format, Func<object> render)
    {
        lock (lazyGate) lazyProviders[format] = render;
        SetData(format, false, new object());
    }
    public void Offer<T>(string format, Lazy<T> payload, Func<T, object> select) where T : class
    {
        Offer(format, () => {
            var value = payload.Value;
            return value == null ? null : select(value);
        });
    }
    public override object GetData(string format, bool autoConvert)
    {
        // OLE can ask for the same files on the UI thread and several MTA
        // threads concurrently. Never await or touch the clipboard here.
        if (format == DataFormats.Html && Volatile.Read(ref busy) != 0) requestedHtml = true;
        if (format == DataFormats.FileDrop && live == this && owner != null && prose != null)
        {
            var window = PasteHost.GetForegroundWindow();
            uint sequence = PasteHost.GetClipboardSequenceNumber();
            if (sequence == Published && PasteHost.Pasting(window, sequence) &&
                Interlocked.CompareExchange(ref busy, 1, 0) == 0)
            {
                requestedHtml = false;
                var elapsed = Stopwatch.StartNew();
                try { owner.Post(_ => Supplement(window, sequence, elapsed), null); }
                catch (InvalidOperationException) { Interlocked.Exchange(ref busy, 0); }
            }
        }
        Func<object> provider = null;
        object cached;
        lock (lazyGate)
        {
            if (lazyValues.TryGetValue(format, out cached)) return cached;
            lazyProviders.TryGetValue(format, out provider);
        }
        if (provider != null)
        {
            var computed = provider();
            lock (lazyGate)
            {
                if (lazyValues.TryGetValue(format, out cached)) return cached;
                lazyValues[format] = computed;
            }
            return computed;
        }
        var value = base.GetData(format, autoConvert);
        return value;
    }
    static string Visible(string value)
    {
        return System.Text.RegularExpressions.Regex.Replace(value, @"[\s\u200B\uFFFC\uFEFF]+", "");
    }
    internal static bool AlreadyPasted(string preceding, string text, string prose = null)
    {
        string before = Visible(preceding);
        foreach (string version in new[] { text, prose })
        {
            if (String.IsNullOrEmpty(version)) continue;
            string tail = Visible(version.Substring(Math.Max(0, version.Length - CheckLength)));
            if (tail.Length > 0 && before.EndsWith(tail, StringComparison.Ordinal)) return true;
        }
        return false;
    }
    bool Current(IntPtr window, uint sequence)
    {
        return live == this && !PasteHost.Interrupted && window == PasteHost.GetForegroundWindow() &&
               sequence == PasteHost.GetClipboardSequenceNumber();
    }
    // Do not block the message pump or retry over a newer copy.
    static async Task<bool> Publish(DataObject data, Func<bool> current, int retries, int delay)
    {
        while (current())
        {
            try
            {
                Clipboard.SetDataObject(data, false, 0, 0);
                return true;
            }
            catch (ExternalException) { if (retries-- == 0) return false; }
            await Task.Delay(delay);
        }
        return false;
    }
    sealed class PlainText : DataObject
    {
        readonly TaskCompletionSource<bool> read = new TaskCompletionSource<bool>(
            TaskCreationOptions.RunContinuationsAsynchronously);
        public PlainText(string text) : base(DataFormats.UnicodeText, text) { }
        public override object GetData(string format, bool autoConvert)
        {
            var value = base.GetData(format, autoConvert);
            if (format == DataFormats.UnicodeText && value != null) read.TrySetResult(true);
            return value;
        }
        public async Task WaitForReader()
        {
            // Browsers can read the same data more than once. A clipboard
            // manager can also read first, so never restore on the first call.
            var timeout = Task.Delay(400);
            if (await Task.WhenAny(read.Task, timeout) == read.Task)
                await Task.WhenAny(Task.Delay(120), timeout);
        }
    }
    async void Supplement(IntPtr window, uint sequence, Stopwatch elapsed)
    {
        try
        {
            // Let the first paste consume the files and release V. Checking
            // accessibility must never block the owner or run on the OLE stack.
            if (sequence != Published || !Current(window, sequence)) return;
            var capture = Task.Run(() => PasteHost.Capture(window));
            // Decoding large inline images can leave the accessible text empty
            // long after the first paste. File-only handlers skip this decode.
            int probeMs = (int)Math.Min(240, 48 + ImageBytes / (96 * 1024));
            var reading = ImageBytes < 256 * 1024 ? Task.FromResult(false) :
                Task.Run(() => PasteHost.ReadsAgain(window, elapsed, probeMs));
            // Count time already spent dispatching and identifying the field.
            // Allow the target to finish its native paste and any focus change.
            if (await Task.WhenAny(capture, Task.Delay(600)) != capture) return;
            var id = await capture;
            if (id == null || !Current(window, sequence)) return;
            bool native = await reading || requestedHtml;
            int settle = native ? (int)Math.Min(880, 48 + ImageBytes / 12288) : 48;
            settle -= (int)elapsed.ElapsedMilliseconds;
            if (settle > 0) await Task.Delay(settle);
            while (PasteHost.VDown && elapsed.ElapsedMilliseconds < 800)
                await Task.Delay(10);
            if (sequence != Published || PasteHost.VDown || elapsed.ElapsedMilliseconds >= 900 ||
                !Current(window, sequence))
                return;
            var plain = new PlainText(message);
            for (int attempt = 0; ; attempt++)
            {
                // Clipboard contention can outlast a focus change within the
                // same window. Revalidate the editor on every retry.
                int remaining = 1000 - (int)elapsed.ElapsedMilliseconds;
                if (remaining <= 0 || !Current(window, sequence)) return;
                var check = Task.Run(() => PasteHost.NeedsText(window, id, message, prose));
                if (await Task.WhenAny(check, Task.Delay(remaining)) != check || !await check ||
                    elapsed.ElapsedMilliseconds >= 1000) return;
                if (await Publish(plain, () => Current(window, sequence) && !PasteHost.VDown && !PasteHost.Modified, 0, 0))
                    break;
                if (attempt >= 5 || PasteHost.Modified || PasteHost.VDown) return;
                await Task.Delay(15);
            }
            temporary = PasteHost.GetClipboardSequenceNumber();
            PasteHost.Watch(0);
            try
            {
                if (Current(window, temporary) && !PasteHost.Modified && !PasteHost.VDown && PasteHost.SendPaste())
                    await plain.WaitForReader();
            }
            catch (Exception error) { Trace.WriteLine("Paste input: " + error.GetType().Name); }
            if (await Publish(this, () => live == this && temporary == PasteHost.GetClipboardSequenceNumber(), 10, 25))
            {
                Published = PasteHost.GetClipboardSequenceNumber();
                PasteHost.Watch(Published);
            }
            temporary = 0;
        }
        catch (Exception error)
        {
            Trace.WriteLine("Paste skipped: " + error.GetType().Name);
        }
        finally
        {
            Interlocked.Exchange(ref busy, 0);
        }
    }
}
}
