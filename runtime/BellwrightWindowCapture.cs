using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.WindowsRuntime;
using System.Threading;
using Windows.Foundation;
using Windows.Graphics;
using Windows.Graphics.Capture;
using Windows.Graphics.DirectX;
using Windows.Graphics.DirectX.Direct3D11;
using Windows.Graphics.Imaging;

// One validated HWND per invocation. No desktop capture or fallback to another window.
internal sealed class BellwrightWindowCapture : IDisposable
{
    [ComImport, Guid("3628E81B-3CAC-4C60-B7F4-23CE0E0C3356"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IGraphicsCaptureItemInterop
    {
        IntPtr CreateForWindow(IntPtr window, ref Guid iid);
    }

    [ComImport, Guid("5B0D3235-4DBA-4D44-865E-8F1D0E4FD04D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMemoryBufferByteAccess
    {
        void GetBuffer(out IntPtr start, out uint capacity);
    }

    [StructLayout(LayoutKind.Sequential)]
    struct Bounds { public int Left, Top, Right, Bottom; }

    [DllImport("dwmapi.dll")]
    static extern int DwmGetWindowAttribute(IntPtr window, int attribute, out Bounds rect, int bytes);
    [DllImport("user32.dll")]
    static extern bool GetClientRect(IntPtr window, out Bounds rect);
    [DllImport("user32.dll")]
    static extern bool ClientToScreen(IntPtr window, ref System.Drawing.Point origin);
    [DllImport("d3d11.dll")]
    static extern int D3D11CreateDevice(IntPtr adapter, int driver, IntPtr software, uint flags,
        IntPtr levels, uint levelCount, uint version, out IntPtr device, out uint level, IntPtr context);
    [DllImport("d3d11.dll")]
    static extern int CreateDirect3D11DeviceFromDXGIDevice(IntPtr dxgi, out IntPtr device);

    readonly IntPtr window;
    readonly Rectangle client;
    readonly SizeInt32 size;
    readonly Rectangle crop;
    IDirect3DDevice device;
    Direct3D11CaptureFramePool pool;
    GraphicsCaptureSession session;

    public BellwrightWindowCapture(IntPtr window, Rectangle clientScreenArea)
    {
        if (window == IntPtr.Zero || clientScreenArea.Width <= 0 || clientScreenArea.Height <= 0 ||
            clientScreenArea.Width > 8192 || clientScreenArea.Height > 4320)
            throw new ArgumentException("Invalid Bellwright capture area.");
        if (!GraphicsCaptureSession.IsSupported() || !Stopwatch.IsHighResolution)
            throw new NotSupportedException("Window capture is unavailable.");

        this.window = window;
        client = clientScreenArea;
        var item = CreateItem(window);
        size = item.Size;
        crop = ClientCrop();
        try
        {
            device = CreateDevice();
            pool = Direct3D11CaptureFramePool.CreateFreeThreaded(device,
                DirectXPixelFormat.B8G8R8A8UIntNormalized, 2, size);
            session = pool.CreateCaptureSession(item);
            session.IsCursorCaptureEnabled = false;
            session.StartCapture();
        }
        catch
        {
            Dispose();
            throw;
        }
    }

    static GraphicsCaptureItem CreateItem(IntPtr window)
    {
        var factory = (IGraphicsCaptureItemInterop)WindowsRuntimeMarshal.GetActivationFactory(typeof(GraphicsCaptureItem));
        var iid = new Guid("79C3F95B-31F7-4EC2-A464-632EF5D30760");
        var ptr = factory.CreateForWindow(window, ref iid);
        if (ptr == IntPtr.Zero) throw new InvalidOperationException("Window capture item unavailable.");
        try { return (GraphicsCaptureItem)Marshal.GetObjectForIUnknown(ptr); }
        finally { Marshal.Release(ptr); }
    }

    static IDirect3DDevice CreateDevice()
    {
        IntPtr native = IntPtr.Zero, dxgi = IntPtr.Zero, wrapped = IntPtr.Zero;
        try
        {
            uint level;
            // D3D_DRIVER_TYPE_HARDWARE, D3D11_CREATE_DEVICE_BGRA_SUPPORT, D3D11_SDK_VERSION.
            Marshal.ThrowExceptionForHR(D3D11CreateDevice(IntPtr.Zero, 1, IntPtr.Zero, 0x20,
                IntPtr.Zero, 0, 7, out native, out level, IntPtr.Zero));
            var iid = new Guid("54EC77FA-1377-44E6-8C32-88FD5F44C84C"); // IDXGIDevice
            Marshal.ThrowExceptionForHR(Marshal.QueryInterface(native, ref iid, out dxgi));
            Marshal.ThrowExceptionForHR(CreateDirect3D11DeviceFromDXGIDevice(dxgi, out wrapped));
            return (IDirect3DDevice)Marshal.GetObjectForIUnknown(wrapped);
        }
        finally
        {
            if (wrapped != IntPtr.Zero) Marshal.Release(wrapped);
            if (dxgi != IntPtr.Zero) Marshal.Release(dxgi);
            if (native != IntPtr.Zero) Marshal.Release(native);
        }
    }

    Rectangle ClientCrop()
    {
        Bounds frame, area;
        var origin = System.Drawing.Point.Empty;
        // Physical coordinates, including the caption but excluding invisible resize margins.
        Marshal.ThrowExceptionForHR(DwmGetWindowAttribute(window, 9, out frame, 16)); // DWMWA_EXTENDED_FRAME_BOUNDS
        if (!GetClientRect(window, out area) || !ClientToScreen(window, ref origin) ||
            origin != client.Location || area.Right != client.Width || area.Bottom != client.Height ||
            size.Width > 8448 || size.Height > 4576 ||
            (long)frame.Right - frame.Left != size.Width || (long)frame.Bottom - frame.Top != size.Height ||
            client.X < frame.Left || client.Y < frame.Top ||
            (long)client.X + client.Width > frame.Right || (long)client.Y + client.Height > frame.Bottom)
            throw new InvalidOperationException("Bellwright window geometry changed or cannot be verified.");
        return new Rectangle(client.X - frame.Left, client.Y - frame.Top, client.Width, client.Height);
    }

    public Bitmap Read()
    {
        if (session == null) throw new ObjectDisposedException("BellwrightWindowCapture");
        // WGC timestamps and Stopwatch use the same performance counter. Reject frames queued before this check.
        long earliest = (long)(Stopwatch.GetTimestamp() * (double)TimeSpan.TicksPerSecond / Stopwatch.Frequency);
        var timer = Stopwatch.StartNew();
        while (timer.ElapsedMilliseconds < 1000)
        {
            using (var frame = pool.TryGetNextFrame())
            {
                if (frame != null && frame.SystemRelativeTime.Ticks >= earliest)
                {
                    if (frame.ContentSize.Width != size.Width || frame.ContentSize.Height != size.Height)
                        throw new InvalidOperationException("Window changed size during capture.");
                    using (var image = CopyFrame(frame))
                    {
                        if (ClientCrop() != crop) throw new InvalidOperationException("Window crop changed.");
                        return CopyClient(image);
                    }
                }
            }
            Thread.Sleep(8);
        }
        throw new TimeoutException("No fresh Bellwright window frame.");
    }

    static SoftwareBitmap CopyFrame(Direct3D11CaptureFrame frame)
    {
        var operation = SoftwareBitmap.CreateCopyFromSurfaceAsync(frame.Surface, BitmapAlphaMode.Ignore);
        var timer = Stopwatch.StartNew();
        while (operation.Status == AsyncStatus.Started && timer.ElapsedMilliseconds < 1000) Thread.Sleep(5);
        if (operation.Status == AsyncStatus.Started)
        {
            operation.Cancel();
            throw new TimeoutException("Bellwright frame readback timed out.");
        }
        try { return operation.GetResults(); }
        finally { operation.Close(); }
    }

    Bitmap CopyClient(SoftwareBitmap image)
    {
        if (image.BitmapPixelFormat != BitmapPixelFormat.Bgra8 ||
            image.PixelWidth != size.Width || image.PixelHeight != size.Height)
            throw new InvalidOperationException("Unexpected capture format.");
        using (var buffer = image.LockBuffer(BitmapBufferAccessMode.Read))
        using (var reference = buffer.CreateReference())
        {
            var plane = buffer.GetPlaneDescription(0);
            IntPtr start;
            uint capacity;
            ((IMemoryBufferByteAccess)reference).GetBuffer(out start, out capacity);
            if (start == IntPtr.Zero || plane.StartIndex < 0 || plane.Stride < size.Width * 4 ||
                plane.Width != size.Width || plane.Height != size.Height ||
                plane.StartIndex + (long)plane.Stride * size.Height > capacity)
                throw new InvalidOperationException("Invalid capture buffer.");

            // GDI+ can defer a full-size Clone and retain the source pointer after
            // the WinRT frame goes away. Always copy the pixels into owned memory.
            var result = new Bitmap(crop.Width, crop.Height, PixelFormat.Format32bppRgb);
            try
            {
                var dest = result.LockBits(new Rectangle(System.Drawing.Point.Empty, result.Size),
                    ImageLockMode.WriteOnly, PixelFormat.Format32bppRgb);
                try
                {
                    var row = new byte[crop.Width * 4];
                    for (int y = 0; y < crop.Height; y++)
                    {
                        int offset = plane.StartIndex + (crop.Y + y) * plane.Stride + crop.X * 4;
                        Marshal.Copy(IntPtr.Add(start, offset), row, 0, row.Length);
                        Marshal.Copy(row, 0, IntPtr.Add(dest.Scan0, y * dest.Stride), row.Length);
                    }
                }
                finally { result.UnlockBits(dest); }
                return result;
            }
            catch { result.Dispose(); throw; }
        }
    }

    public void Dispose()
    {
        var active = session;
        session = null;
        try { if (active != null) active.Dispose(); }
        finally
        {
            try { if (pool != null) pool.Dispose(); }
            finally { if (device != null) device.Dispose(); }
            pool = null;
            device = null;
        }
    }
}
