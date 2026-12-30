using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

// Only this process paints the loading screen. It never sends input to a window.
// Closing ExOne closes the stdin pipe. A second deadline handles stalled launchers.
internal static partial class BellwrightMenu
{
    [DllImport("user32.dll")]
    static extern bool SetWindowPos(IntPtr ownWindow, IntPtr order, int x, int y, int w, int h, uint flags);
    [DllImport("user32.dll")]
    static extern bool IsWindowVisible(IntPtr ownWindow);
    [DllImport("user32.dll")]
    static extern bool ShowWindow(IntPtr ownWindow, int show);
    [DllImport("user32.dll", EntryPoint = "GetWindowLongW")]
    static extern int ReadStyle(IntPtr ownWindow, int key);

    // Hold a frame of the game's own startup sequence in memory. Do not
    // capture the desktop, persist an image, or open a game asset on disk.
    static Bitmap StartupFrame(IntPtr window, int pid, Rectangle area, long menuMs)
    {
        // The live game advances to the menu about 8–9 seconds after LoadMap.
        // Let the opening animation run until the emblem is fully visible.
        long now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        if (menuMs <= 0 || menuMs > now + 250 || now - menuMs > 5700) return null;
        while ((now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()) < menuMs + 4500)
        {
            if (GetForegroundWindow() != window) return null;
            Thread.Sleep(30);
        }
        Rectangle current;
        if (!IsClient(window, pid, out current) || area != current) return null;
        using (var camera = new BellwrightWindowCapture(window, area))
        {
            for (int i = 0; i < 5; ++i)
            {
                if (DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() > menuMs + 6000) break;
                var frame = camera.Read();
                if (DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() <= menuMs + 6500 &&
                    IsClient(window, pid, out current) && area == current && HasPicture(frame))
                    return frame;
                frame.Dispose();
                Thread.Sleep(80);
            }
        }
        return null;
    }

    static bool HasPicture(Bitmap frame)
    {
        int light = 0, dark = 0;
        for (int row = 1; row < 41; ++row)
        for (int col = 1; col < 65; ++col)
        {
            var c = frame.GetPixel(frame.Width * col / 65, frame.Height * row / 41);
            int value = (c.R + c.G * 2 + c.B) / 4;
            if (value > 96) light++;
            if (value < 55) dark++;
        }
        return light >= 25 && dark >= 80;
    }

    static int LoadingScreen(int pid, long startMs, string executable, long menuMs, bool preview)
    {
        using (var game = Process.GetProcessById(pid))
        {
            if (!IsGame(game, startMs, executable)) { Trace("stop=process"); return 1; }
            IntPtr window;
            Rectangle area;
            // Steam may still have focus when Unreal first opens the menu map.
            // Wait for the game to activate naturally, without raising it over another app.
            var waiting = Stopwatch.StartNew();
            while (!IsClient(window = GetForegroundWindow(), pid, out area))
            {
                if (preview || game.HasExited || waiting.ElapsedMilliseconds >= 4000)
                {
                    Console.WriteLine("late");
                    return 0;
                }
                Thread.Sleep(80);
            }
            Bitmap held = null;
            try
            {
                held = preview ? StartupFrame(window, pid, area, DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() - 4500) : StartupFrame(window, pid, area, menuMs);
            }
            catch (Exception) { Trace("stop=capture"); }
            if (held == null)
            {
                Console.WriteLine("late");
                return 0;
            }
            using (held)
            using (var screen = new LoadingForm(area, held, window))
            {
                Trace("heldFrame=True");
                Point initialCursor;
                bool track = GetCursorPos(out initialCursor);
                Rectangle current;
                if (!IsClient(window, pid, out current) || area != current)
                {
                    Console.WriteLine("late");
                    return 0;
                }
                var deadline = Stopwatch.StartNew();
                var stopped = new ManualResetEventSlim();
                bool world = false;
                long fade = -1;
                var reader = new Thread(delegate() {
                    try { world = Console.ReadLine() == "world"; } catch (IOException) {}
                    finally { stopped.Set(); }
                });
                reader.IsBackground = true;
                if (!preview) reader.Start();
                var middle = new Point(area.Left + area.Width / 2, area.Top + area.Height / 2);
                int attempts = 0;
                bool hidden = false;
                using (var timer = new System.Windows.Forms.Timer { Interval = 20 })
                {
                    timer.Tick += delegate {
                        string reason = null;
                        if (deadline.ElapsedMilliseconds > (preview ? 8000 : 40000)) reason = "timeout";
                        else if (game.HasExited) reason = "exited";
                        else if (!IsClient(window, pid, out current))
                        {
                            // Never cover another application or bring the
                            // game forward. Resume only with the same HWND.
                            if (!hidden) { screen.Hide(); hidden = true; }
                            if (stopped.IsSet) screen.Close();
                            return;
                        }
                        else if (area != current) reason = "geometry";
                        if (reason != null)
                        {
                            Trace("stop=" + reason);
                            screen.Close();
                            return;
                        }
                        if (hidden)
                        {
                            if (stopped.IsSet) { screen.Close(); return; }
                            if (GetForegroundWindow() != window) return;
                            screen.Show();
                            if (!screen.RaiseOverGame()) { screen.Close(); return; }
                            hidden = false;
                        }
                        Point currentCursor;
                        if (track && GetCursorPos(out currentCursor) && currentCursor != initialCursor &&
                            WindowFromPoint(currentCursor) == screen.Handle)
                        {
                            Trace("motion=True");
                            track = false;
                        }
                        if (stopped.IsSet)
                        {
                            // Fade only on confirmed travel. Show the real UI immediately on errors.
                            if (fade < 0) fade = deadline.ElapsedMilliseconds;
                            long elapsed = deadline.ElapsedMilliseconds - fade;
                            if (!world || elapsed >= 240) screen.Close();
                            else screen.Opacity = 1 - (elapsed / 240.0);
                            return;
                        }
                        // A borderless game can raise itself when its first map opens.
                        // Only raise our own form over this exact active game window.
                        IntPtr top = WindowFromPoint(middle);
                        if (top != screen.Handle)
                        {
                            if (preview) Console.WriteLine("front=" + (top == window ? "game" : "other"));
                            if (top != window || ++attempts > 12 || !screen.RaiseOverGame())
                            {
                                Trace("stop=window");
                                screen.Close();
                                return;
                            }
                        }
                        if (preview && deadline.ElapsedMilliseconds % 1000 < 50) Console.WriteLine("covered=" + (WindowFromPoint(middle) == screen.Handle));
                    };
                    screen.Shown += delegate {
                        if (screen.Bounds != area || GetForegroundWindow() != window) { Console.WriteLine("late"); screen.Close(); return; }
                        if (preview) Console.WriteLine("initialVisibility=" + IsWindowVisible(screen.Handle));
                        if (!IsWindowVisible(screen.Handle)) ShowWindow(screen.Handle, 4);
                        if (!screen.RaiseOverGame()) { screen.Close(); return; }
                        if (preview) Console.WriteLine("visible=" + IsWindowVisible(screen.Handle) + " style=" + ReadStyle(screen.Handle, -20).ToString("X") + " clientStyle=" + ReadStyle(window, -20).ToString("X"));
                        screen.Refresh();
                        Console.WriteLine("shown " + screen.Handle.ToInt64());
                        Console.Out.Flush();
                        timer.Start();
                    };
                    Application.Run(screen);
                }
            }
        }
        return 0;
    }

    sealed class LoadingForm : Form
    {
        readonly IntPtr gameOwner;
        readonly Bitmap background;
        protected override bool ShowWithoutActivation { get { return true; } }
        protected override CreateParams CreateParams
        {
            get
            {
                var p = base.CreateParams;
                p.ExStyle = (p.ExStyle & ~0x40000) | 0x08000000 | 0x80 | 8; // NOACTIVATE | TOOLWINDOW | TOPMOST
                p.Parent = gameOwner;
                return p;
            }
        }

        public LoadingForm(Rectangle area, Bitmap held, IntPtr owner)
        {
            gameOwner = owner;
            background = held;
            Text = "ExOne · Bellwright";
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.Manual;
            AutoScaleMode = AutoScaleMode.None;
            TopMost = true;
            Bounds = area;
            BackColor = Color.FromArgb(13, 16, 17);
            SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint, true);
        }

        bool buttonReported, wheelReported;

        protected override void WndProc(ref Message message)
        {
            // Do not activate the form, focus the game on behalf of the
            // player or forward clicks through the cover into menu buttons.
            if (message.Msg == 0x0021) { message.Result = new IntPtr(3); return; } // MA_NOACTIVATE
            if (message.Msg >= 0x0201 && message.Msg <= 0x020E)
            {
                if (message.Msg == 0x020A || message.Msg == 0x020E)
                {
                    if (!wheelReported) Trace("wheel=True");
                    wheelReported = true;
                }
                else
                {
                    if (!buttonReported) Trace("mouseButton=True");
                    buttonReported = true;
                }
                message.Result = new IntPtr(1);
                return;
            }
            base.WndProc(ref message);
        }

        public bool RaiseOverGame()
        {
            const uint flags = 0x0053; // SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE | SWP_SHOWWINDOW
            return SetWindowPos(Handle, new IntPtr(-1), 0, 0, 0, 0, flags);
        }

        protected override void OnPaintBackground(PaintEventArgs e) {}
        protected override void OnPaint(PaintEventArgs e)
        {
            e.Graphics.DrawImageUnscaled(background, 0, 0);
        }
    }
}
