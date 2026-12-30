using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;

internal static partial class BellwrightMenu
{
    // Normalize only the central area. Dimensions below refer to a 1200-pixel
    // tall viewport and never become mouse coordinates.
    sealed class Layout
    {
        const int W = 800, H = 1200, C = W / 2;
        readonly byte[] pixels = new byte[W * H * 4];
        readonly bool small;
        public Layout(Bitmap frame)
        {
            int width = frame.Width, height = frame.Height;
            small = height <= 1080;
            using (var view = new Bitmap(W, H, PixelFormat.Format32bppRgb))
            {
                using (var g = Graphics.FromImage(view))
                {
                    g.InterpolationMode = InterpolationMode.HighQualityBilinear;
                    float span = height * (W / (float)H);
                    g.DrawImage(frame, new Rectangle(0, 0, W, H), (width - span) * .5f, 0, span, height, GraphicsUnit.Pixel);
                }
                var locked = view.LockBits(new Rectangle(0, 0, W, H), ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
                try { Marshal.Copy(locked.Scan0, pixels, 0, pixels.Length); }
                finally { view.UnlockBits(locked); }
            }
        }

        enum Tone { Dim, Light, Gold, Blue, Ink }
        bool Is(int x, int y, Tone tone)
        {
            int n = 4 * (y * W + C + x);
            int b = pixels[n], g = pixels[n + 1], r = pixels[n + 2];
            int lo = Math.Min(b, Math.Min(r, g)), hi = Math.Max(b, Math.Max(r, g));
            switch (tone)
            {
                case Tone.Blue: return b > 70 && b - r > 30 && g - r > 17;
                case Tone.Gold: return r > 72 && r - b > 27 && g - b > 8 && r >= g;
                case Tone.Dim: return lo >= 94 && hi < 176 && hi - lo < 35;
                case Tone.Light: return lo >= 184 && hi - lo < 52;
                // Thin bright lettering over a moving scene. Require a nearby
                // darker pixel so a bright sky can't become a label.
                default:
                    if (lo < 170 || hi - lo >= 56) return false;
                    for (int i = -16; i <= 16; i += 32)
                        if (pixels[n + i + 1] + 40 < g) return true;
                    return false;
            }
        }

        int Count(int left, int right, int top, int bottom, Tone tone)
        {
            int count = 0;
            for (int y = top; y <= bottom; y++)
                for (int x = left; x <= right; x++)
                    if (Is(x, y, tone)) count++;
            return count;
        }

        // The crest and wordmark keep their placement across locales. They
        // are dimmed together behind the welcome panel.
        bool Wordmark(Tone tone)
        {
            int title = Count(-146, 146, 319, 349, tone);
            if (title >= 1050 && title <= 5600 &&
                Count(-145, -85, 319, 349, tone) > 115 &&
                Count(85, 145, 319, 349, tone) > 115) return true;
            // At 720p the in-game blur blends the dim letters together.
            // Require a local highlight in all four quarters of the wordmark.
            if (!small || tone != Tone.Dim) return false;
            for (int q = -2; q < 2; q++)
            {
                int hits = 0;
                for (int x = q * 70; x < q * 70 + 70; x++)
                {
                    int n = 4 * (333 * W + C + x) + 1;
                    int g = pixels[n];
                    if (g >= 59 && g < 155 &&
                        g - pixels[n - W * 4 * 26] >= 20 &&
                        g - pixels[n + W * 4 * 28] >= 20) hits++;
                }
                if (hits < 27) return false;
            }
            return true;
        }

        bool Crest(Tone tone)
        {
            return Wordmark(tone) &&
                Count(-8, 8, 278, 293, tone) >= 48 &&
                Count(-7, 7, 148, 248, tone) >= 395 &&
                Count(-102, -56, 170, 240, tone) >= 260 &&
                Count(56, 102, 170, 240, tone) >= 260 &&
                Count(-85, 85, 301, 312, tone) < 80;
        }

        bool Row(int center)
        {
            int total = 0, bright = 0, lines = 0, left = 0, right = 0;
            for (int y = center - 18; y <= center + 18; y++)
            {
                int hits = 0;
                for (int x = -165; x <= 165; x++)
                {
                    if (!Is(x, y, Tone.Ink)) continue;
                    total++; hits++;
                    if (Is(x, y, Tone.Light)) bright++;
                    if (x < 0) left++; else right++;
                }
                if (hits >= 3) lines++;
            }
            if (probe) Trace("ink=" + total + " bright=" + bright + " lines=" + lines);
            return total >= 37 && total <= 3250 && bright >= 15 &&
                lines >= 6 && lines <= 33 && Math.Min(left, right) * 6 >= total &&
                Count(-35, 35, center - 15, center + 15, Tone.Ink) >= 10;
        }

        public bool Menu()
        {
            if (!Crest(Tone.Light)) return false;
            // Nine visible slots in the shipping menu (the editor benchmark
            // slot is collapsed). A missing or disabled Continue must veto
            // the entire stack, even when Load moved into its place.
            int rows = 0;
            for (int i = 0; i < 9; i++)
            {
                int y = (int)Math.Round(474 + 200.0 * i / 3);
                if (Row(y)) rows++;
                int gap = Count(-100, 100, y + 23, y + 43, Tone.Ink);
                if (gap > 36) { Trace("gap=" + gap); return false; }
            }
            Trace("rows=" + rows);
            return rows == 9 && Count(-100, 100, 1054, 1093, Tone.Ink) < 36 &&
                Count(-100, 100, 384, 449, Tone.Ink) < 36;
        }

        int Line(int center, int radius, int halfWidth, Tone tone, int minEach)
        {
            int best = 0, line = -1;
            for (int y = center - radius; y <= center + radius; ++y)
            {
                int both = Math.Min(Count(-halfWidth, -1, y, y, tone), Count(0, halfWidth - 1, y, y, tone));
                if (both >= minEach && both > best) { best = both; line = y; }
            }
            return line;
        }

        // The one-pixel divider can resolve as a dark groove when the UI
        // is reduced. Check the contrast on both sides of the central diamond.
        int Divider(int expected)
        {
            int blue = Line(expected, 11, 136, Tone.Blue, 46);
            if (blue >= 0 || !small) return blue;
            for (int y = expected - 5; y <= expected + 5; y++)
            {
                int left = 0, right = 0;
                for (int x = -120; x <= 120; x++)
                {
                    int p = (y * W + C + x) * 4 + 1;
                    int a = pixels[p - 4 * W * 4], b = pixels[p + 4 * W * 4];
                    if (Math.Min(a, b) - pixels[p] >= 10 && pixels[p] < 30)
                    {
                        if (x < 0) left++; else right++;
                    }
                }
                if (left >= 64 && right >= 64) return y;
            }
            return -1;
        }

        bool Panel(int top, int bottom)
        {
            // The cyan corner ornaments occur in pairs above and below
            // the panel. A title divider is separate from its outer frame.
            for (int side = -1; side <= 1; side += 2)
            {
                int x = side * 333;
                if (Count(x - 10, x + 10, top - 5, top + 34, Tone.Blue) < 18 ||
                    Count(x - 10, x + 10, bottom - 34, bottom + 5, Tone.Blue) < 18) return false;
            }
            int divider = Divider(top + 62);
            if (divider < 0 ||
                Count(-255, -152, divider, divider, Tone.Blue) > 43 ||
                Count(152, 255, divider, divider, Tone.Blue) > 43) return false;
            int heading = Count(-235, 235, top + 15, divider - 6, Tone.Light);
            int body = Count(-285, 285, divider + 18, bottom - 99, Tone.Light);
            Trace("header=" + heading + " body=" + body);
            // A short generic warning or title alone is insufficient.
            return heading >= 105 && body >= 890 &&
                Count(-270, -85, divider + 18, divider + 95, Tone.Light) >= 78 &&
                Count(85, 270, divider + 18, divider + 95, Tone.Light) >= 78 &&
                Count(-150, 150, bottom - 166, bottom - 99, Tone.Light) >= 42;
        }

        public int Welcome()
        {
            if (!Crest(Tone.Dim)) return 0;
            int top = Line(410, 45, 337, Tone.Blue, 148);
            if (top < 0) return 0;
            int bottom = 1199 - top;
            if (!Panel(top, bottom)) return 0;
            int a = Line(bottom - 71, 7, 84, Tone.Gold, 37);
            int b = Line(bottom - 28, 7, 84, Tone.Gold, 37);
            Trace("panel=" + top + " button=" + a);
            if (a < 0 || b - a < 39 || b - a > 48) return 0;
            // Exactly one centered button. Reject a pair of choices,
            // continuous dividers, missing labels and displaced buttons.
            int mid = (a + b) / 2;
            if (Count(-24, 24, a, a, Tone.Gold) < 21 ||
                Count(-24, 24, b, b, Tone.Gold) < 21 ||
                Count(-65, 65, mid - 14, mid + 14, Tone.Light) < 19) return 0;
            for (int side = -1; side <= 1; side += 2)
            {
                int x = side * 83, other = side * 178;
                if (Count(x - 5, x + 5, a, b, Tone.Gold) < 7 ||
                    Count(other - 82, other + 82, a - 5, b + 5, Tone.Gold) > 36 ||
                    Count(other - 82, other + 82, a, b, Tone.Light) > 30) return 0;
            }
            return mid;
        }
    }

    // The legacy positional locale argument is deliberately ignored. The
    // result is a point for window ownership checks, never a mouse click.
    static Point? FindTarget(Bitmap image, string language, out bool intro)
    {
        intro = false;
        if (image.Width < 800 || image.Height < 500 || image.Width < image.Height) return null;
        var layout = new Layout(image);
        int y = layout.Welcome();
        if (y > 0) intro = true;
        else if (layout.Menu()) y = 475;
        else return null;
        return new Point(image.Width / 2, (int)Math.Round(y * image.Height / 1200.0));
    }
}
