using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using Windows.Graphics.Imaging;
using Windows.Media.Ocr;
using Windows.Storage.Streams;

Console.OutputEncoding = new UTF8Encoding(false);
try
{
    switch (args.FirstOrDefault())
    {
        case "watch-clicks":
            MouseClicks.Run();
            return 0;
        case "ocr":
            await ReadScreenText();
            return 0;
        default:
            return 64;
    }
}
catch (Exception error)
{
    Console.Error.WriteLine((args.FirstOrDefault() == "ocr" ? "OCR: " : "") + error.Message);
    return 1;
}

static async Task ReadScreenText()
{
    using var input = new MemoryStream();
    await Console.OpenStandardInput().CopyToAsync(input);
    using var stream = new InMemoryRandomAccessStream();
    using (var writer = new DataWriter(stream))
    {
        writer.WriteBytes(input.ToArray());
        await writer.StoreAsync();
        writer.DetachStream();
    }
    stream.Seek(0);
    var decoder = await BitmapDecoder.CreateAsync(stream);
    using var bitmap = await decoder.GetSoftwareBitmapAsync(BitmapPixelFormat.Bgra8, BitmapAlphaMode.Premultiplied);
    var engine = OcrEngine.TryCreateFromUserProfileLanguages();
    if (engine is null && OcrEngine.AvailableRecognizerLanguages.FirstOrDefault() is { } language)
    {
        engine = OcrEngine.TryCreateFromLanguage(language);
    }
    if (engine is null) throw new InvalidOperationException("Windows OCR language pack is missing.");
    var recognized = await engine.RecognizeAsync(bitmap);
    var lines = recognized.Lines.Where(line => line.Words.Count > 0).Select(line =>
    {
        var boxes = line.Words.Select(word => word.BoundingRect).ToArray();
        var left = boxes.Min(box => box.Left);
        var right = boxes.Max(box => box.Right);
        var top = boxes.Min(box => box.Top);
        var bottom = boxes.Max(box => box.Bottom);
        return new
        {
            text = line.Text,
            x = left / bitmap.PixelWidth,
            y = (top + bottom) / (2 * bitmap.PixelHeight),
            width = (right - left) / bitmap.PixelWidth,
            height = (bottom - top) / bitmap.PixelHeight,
        };
    });
    Console.WriteLine(JsonSerializer.Serialize(lines));
}

static class MouseClicks
{
    private const int MouseLowLevel = 14;
    private const int LeftDown = 0x0201;
    private const int LeftUp = 0x0202;

    public static void Run()
    {
        Point? down = null;
        SetProcessDpiAwarenessContext(new IntPtr(-4));
        HookProcedure callback = (code, message, data) =>
        {
            if (code == 0 && (message == LeftDown || message == LeftUp))
            {
                // MSLLHOOKSTRUCT begins with the desktop point in physical pixels.
                var point = Marshal.PtrToStructure<Point>(data);
                if (message == LeftDown) down = point;
                else
                {
                    if (down is { } origin && Math.Abs(point.X - origin.X) <= 8 && Math.Abs(point.Y - origin.Y) <= 8)
                    {
                        Console.WriteLine(JsonSerializer.Serialize(new { x = point.X, y = point.Y }));
                    }
                    down = null;
                }
            }
            return CallNextHookEx(IntPtr.Zero, code, message, data);
        };
        var hook = SetWindowsHookEx(MouseLowLevel, callback, GetModuleHandle(null), 0);
        if (hook == IntPtr.Zero) throw new Win32Exception(Marshal.GetLastWin32Error());
        try
        {
            Console.WriteLine("{\"ready\":true}");
            int result;
            while ((result = GetMessage(out _, IntPtr.Zero, 0, 0)) > 0) { }
            if (result < 0) throw new Win32Exception(Marshal.GetLastWin32Error());
        }
        finally
        {
            UnhookWindowsHookEx(hook);
            GC.KeepAlive(callback);
        }
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Point { public int X; public int Y; }

    [StructLayout(LayoutKind.Sequential)]
    private struct Message
    {
        public IntPtr Window;
        public uint Id;
        public IntPtr WParam;
        public IntPtr LParam;
        public uint Time;
        public Point Point;
        public uint Private;
    }

    private delegate IntPtr HookProcedure(int code, nint message, IntPtr data);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool SetProcessDpiAwarenessContext(IntPtr context);

    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr SetWindowsHookEx(int id, HookProcedure callback, IntPtr module, uint thread);

    [DllImport("user32.dll")]
    private static extern IntPtr CallNextHookEx(IntPtr hook, int code, nint message, IntPtr data);

    [DllImport("user32.dll")]
    private static extern bool UnhookWindowsHookEx(IntPtr hook);

    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern int GetMessage(out Message message, IntPtr window, uint min, uint max);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr GetModuleHandle(string? name);
}
