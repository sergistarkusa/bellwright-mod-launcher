// Offline inspection uses only the supplied image. Live mode is limited to a
// fresh Bellwright client window and requires a separate go-ahead from ExOne.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

internal static partial class BellwrightMenu
{
    static bool live, probe;
    static void Trace(string message) { if (live) Console.WriteLine("trace " + message); }

    static int Main(string[] args)
    {
        try
        {
            if (args.Length == 3 && args[0] == "--inspect")
            {
                using (var image = new Bitmap(args[1]))
                {
                    bool intro;
                    var target = FindTarget(image, args[2], out intro);
                    Console.WriteLine(target.HasValue ? (intro ? "intro " : "match ") + target.Value.X + " " + target.Value.Y : "no-match");
                }
                return 0;
            }
            if ((args.Length != 5 && args.Length != 7 && !(args.Length == 6 && args[0] == "--loading")) ||
                (args[0] != "--continue" && args[0] != "--after-intro" && args[0] != "--probe" && args[0] != "--loading" && args[0] != "--preview")) return 2;
            live = true;
            probe = args[0] == "--probe";
            if (!SetProcessDpiAwarenessContext(new IntPtr(-4))) return 2; // physical pixels for each monitor
            if (args[0] == "--loading" || args[0] == "--preview")
                return LoadingScreen(int.Parse(args[1]), long.Parse(args[2]), args[3], args.Length == 6 ? long.Parse(args[5]) : 0, args[0] == "--preview");
            int loadingPid = args.Length == 7 ? int.Parse(args[5]) : 0;
            var loading = args.Length == 7 ? new IntPtr(long.Parse(args[6])) : IntPtr.Zero;
            Console.WriteLine(TryContinue(int.Parse(args[1]), long.Parse(args[2]), args[3], args[4], args[0] == "--after-intro", loadingPid, loading));
            return 0;
        }
        catch (Exception e)
        {
            if (live && !probe) Trace("stop=capture");
            Console.Error.WriteLine(probe ? e.ToString() : e.GetType().Name + ": " + e.Message);
            return 1;
        }
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Rect { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)]
    private struct LastInput { public uint Size, Tick; }

    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out int pid);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder name, int size);
    [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr window, out Rect rect);
    [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr window, ref Point pt);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr window);
    [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LastInput info);
    [DllImport("user32.dll")] static extern bool GetCursorPos(out Point pt);
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
    [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point pt);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr window, uint message, IntPtr key, IntPtr coords);

    static bool PointerDown()
    {
        return GetAsyncKeyState(1) < 0 || GetAsyncKeyState(2) < 0 ||
            GetAsyncKeyState(4) < 0 || GetAsyncKeyState(5) < 0 || GetAsyncKeyState(6) < 0;
    }

    static bool Navigating()
    {
        return GetAsyncKeyState(0x09) < 0 || GetAsyncKeyState(0x0D) < 0 ||
            GetAsyncKeyState(0x57) < 0 || GetAsyncKeyState(0x53) < 0 || // up/down menu bindings
            GetAsyncKeyState(0x1B) < 0 || GetAsyncKeyState(0x20) < 0 ||
            GetAsyncKeyState(0x25) < 0 || GetAsyncKeyState(0x26) < 0 ||
            GetAsyncKeyState(0x27) < 0 || GetAsyncKeyState(0x28) < 0 ||
            GetAsyncKeyState(0x10) < 0 || GetAsyncKeyState(0x11) < 0 || GetAsyncKeyState(0x12) < 0;
    }

    static BellwrightMotion WatchInput()
    {
        Point cursor;
        var input = new LastInput { Size = 8 };
        if (!GetLastInputInfo(ref input) || !GetCursorPos(out cursor)) return null;
        return new BellwrightMotion(input.Tick, cursor);
    }

    static bool InputAllowed(BellwrightMotion watch, IntPtr window, IntPtr loading)
    {
        if (window != GetForegroundWindow()) return true;
        if (watch == null) return false;
        Point cursor;
        var now = new LastInput { Size = 8 };
        if (!GetLastInputInfo(ref now) || !GetCursorPos(out cursor)) return false;
        bool covered = loading != IntPtr.Zero && WindowFromPoint(cursor) == loading;
        bool moved = watch.Moved;
        bool allowed = watch.Ready(now.Tick, cursor, covered, PointerDown(), Navigating());
        if (allowed && !moved && watch.Moved) Trace("motion=True");
        return allowed;
    }

    static bool IsClient(IntPtr window, int pid, out Rectangle area)
    {
        return IsGameWindow(window, pid, out area) && window == GetForegroundWindow();
    }

    static bool IsGameWindow(IntPtr window, int pid, out Rectangle area)
    {
        area = Rectangle.Empty;
        int owner;
        Rect rect;
        Point top = Point.Empty;
        var name = new StringBuilder(128);
        if (window == IntPtr.Zero || !IsWindowVisible(window) ||
            GetWindowThreadProcessId(window, out owner) == 0 || owner != pid ||
            GetClassName(window, name, name.Capacity) == 0 || name.ToString() != "UnrealWindow" ||
            IsIconic(window) || !IsWindowEnabled(window) || !GetClientRect(window, out rect) ||
            !ClientToScreen(window, ref top) || rect.Right < 800 || rect.Bottom < 500 ||
            rect.Right > 8192 || rect.Bottom > 4320) return false;
        area = new Rectangle(top.X, top.Y, rect.Right, rect.Bottom);
        return true;
    }

    static string Cancel(string reason)
    {
        Trace("stop=" + reason);
        return "cancelled";
    }

    static bool MatchesAgain(Bitmap frame, string language, bool intro, Point expected)
    {
        bool actualIntro;
        var actual = FindTarget(frame, language, out actualIntro);
        return actual.HasValue && actualIntro == intro &&
            Math.Abs(actual.Value.X - expected.X) <= 4 && Math.Abs(actual.Value.Y - expected.Y) <= 4;
    }

    static bool IsGame(Process process, long startMs, string expectedPath)
    {
        long actualMs = new DateTimeOffset(process.StartTime.ToUniversalTime()).ToUnixTimeMilliseconds();
        return Math.Abs(startMs - actualMs) <= 2 &&
            String.Equals(Path.GetFileName(expectedPath), "BellwrightGame-Win64-Shipping.exe", StringComparison.OrdinalIgnoreCase) &&
            String.Equals(process.MainModule.FileName, expectedPath, StringComparison.OrdinalIgnoreCase);
    }

    static string TryContinue(int pid, long startMs, string expectedPath, string language, bool afterIntro, int loadingPid, IntPtr loading)
    {
        using (var process = Process.GetProcessById(pid))
        {
            if (!IsGame(process, startMs, expectedPath)) return Cancel("process");
            // Resolve the game from ExOne's launch record, never the app
            // currently in front of it (e.g. the user's web browser).
            var window = process.MainWindowHandle;
            Rectangle area;
            if (!IsGameWindow(window, pid, out area)) return "not-focused";
            if (loading != IntPtr.Zero)
            {
                int owner;
                if (GetWindowThreadProcessId(loading, out owner) == 0) return "deferred";
                if (owner != loadingPid) return Cancel("owner");
                using (var painter = Process.GetProcessById(owner))
                using (var self = Process.GetCurrentProcess())
                    if (!String.Equals(painter.MainModule.FileName, self.MainModule.FileName, StringComparison.OrdinalIgnoreCase)) return Cancel("owner");
            }
            using (var camera = new BellwrightWindowCapture(window, area))
                return CheckMenu(process, window, area, loading, camera, language, afterIntro);
        }
    }

    static string CheckMenu(Process process, IntPtr window, Rectangle area, IntPtr loading, BellwrightWindowCapture camera, string language, bool afterIntro)
    {
        int pid = process.Id;
        Rectangle current;
        IntPtr visible = loading == IntPtr.Zero ? window : loading;
        var watch = window == GetForegroundWindow() ? WatchInput() : null;
        Point? first;
        bool intro, nextIntro;
        using (var initial = camera.Read()) first = FindTarget(initial, language, out intro);
        if (!first.HasValue) return "no-match";
        if (intro && afterIntro) return "intro-visible";
        Thread.Sleep(180);
        if (!IsGameWindow(window, pid, out current) || current != area) return "not-focused";
        using (var frame = camera.Read())
        {
            var second = FindTarget(frame, language, out nextIntro);
            if (!second.HasValue || intro != nextIntro || Math.Abs(second.Value.X - first.Value.X) > 4 ||
                Math.Abs(second.Value.Y - first.Value.Y) > 4) return "changed";
            Trace("target=" + (intro ? "intro" : "continue") + " x=" + second.Value.X + " y=" + second.Value.Y);
            if (!InputAllowed(watch, window, loading)) return "input-busy";
            if (probe) return "probe-only";

            // The launcher checks the current log again before authorizing Enter.
            var age = Stopwatch.StartNew();
            Console.WriteLine(intro ? "ready-intro" : "ready");
            Console.Out.Flush();
            if (Console.ReadLine() != "go") return Cancel("authorization");
            if (age.ElapsedMilliseconds > 1400) return Cancel("timeout");
            if (process.HasExited) return Cancel("exited");
            var p = second.Value;
            var screen = new Point(area.X + p.X, area.Y + p.Y);
            if (!IsGameWindow(window, pid, out current) || current != area) return "deferred";
            if (window == GetForegroundWindow() && WindowFromPoint(screen) != visible) return "deferred";
            if (!InputAllowed(watch, window, loading)) return "deferred";
            int r = Math.Max(8, area.Height / 75);
            if (p.X < 4 * r || p.X > area.Width - 4 * r || p.Y < r || p.Y > area.Height - r) return Cancel("geometry");
            // A popup can leave the target itself unchanged. Recheck the entire
            // menu on a fresh frame after the launcher authorizes Enter.
            using (var next = camera.Read())
            {
                Trace("recheck=True");
                if (!MatchesAgain(next, language, intro, p)) return Cancel("label");
            }
            if (age.ElapsedMilliseconds > 1400) return Cancel("timeout");
            if (!InputAllowed(watch, window, loading)) return "deferred";
            bool background = GetForegroundWindow() != window;
            Point cursor = Point.Empty, observed;
            if (!background)
            {
                if (!GetCursorPos(out cursor)) return "deferred";
                bool hoverRisk = !intro && Math.Abs(cursor.X - screen.X) < area.Height * 0.17 &&
                    cursor.Y > screen.Y + area.Height * 0.024 && cursor.Y < area.Bottom;
                bool covered = loading != IntPtr.Zero && WindowFromPoint(cursor) == loading;
                Trace("hoverRisk=" + hoverRisk + " covered=" + covered);
                if (hoverRisk && !covered) return "deferred";
            }
            if (!InputAllowed(watch, window, loading)) return "deferred";
            if (!IsGameWindow(window, pid, out current) || current != area) return "deferred";
            if (process.HasExited) return Cancel("exited");
            // Never redirect input to the newly focused app. Validate the same
            // Unreal HWND one final time. A focus transition here needs a new
            // scan so that the correct foreground safeguards are applied.
            if ((GetForegroundWindow() != window) != background) return "deferred";
            if (!background && WindowFromPoint(screen) != visible) return "deferred";
            int owner;
            if (GetWindowThreadProcessId(window, out owner) == 0 || owner != pid) return Cancel("owner");
            Trace("background=" + background);
            // "deferred" is legal only above this line. Once Enter is
            // attempted, even a partial or ambiguous result must not retry.
            var enter = new IntPtr(0x0D);
            if (!PostMessage(window, 0x0100, enter, new IntPtr(0x001C0001))) return Cancel("keydown"); // WM_KEYDOWN
            if (!PostMessage(window, 0x0101, enter, new IntPtr(0xC01C0001L))) { Trace("stop=keyup"); return "unconfirmed"; } // WM_KEYUP
            if (background) return intro ? "intro-sent" : "sent";
            bool unchanged = true;
            for (int i = 0; i < 20; i++)
            {
                Thread.Sleep(10);
                if (!GetCursorPos(out observed) || observed != cursor) unchanged = false;
            }
            Trace("pointerStable=" + unchanged + " onTarget=" +
                (Math.Abs(cursor.X - screen.X) <= 8 && Math.Abs(cursor.Y - screen.Y) <= 8));
            return intro ? "intro-sent" : "sent";
        }
    }
}
