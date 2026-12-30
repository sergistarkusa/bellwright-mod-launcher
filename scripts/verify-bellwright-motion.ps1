# Run the actual input policy against synthetic samples. Does not move the pointer
# or access a live game, window or keyboard.
Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
$policy = [IO.File]::ReadAllText((Join-Path $PSScriptRoot "..\runtime\BellwrightMotion.cs"))
$checks = @'
public static class MotionChecks
{
    static void Require(bool ok, string label)
    {
        if (!ok) throw new System.Exception("Failed: " + label);
    }

    public static void Run()
    {
        var old = new Point(100, 100);
        var moved = new Point(101, 100);
        // Input arrives 107 ms after the overlay was confirmed, while
        // the first helper still checks its post-Enter cursor position.
        var screen = new BellwrightMotion(20, old);
        Require(screen.Ready(20, old, true, false, false), "idle before intro");
        Require(screen.Ready(127, moved, true, false, false), "covered motion during intro acknowledgement");
        Require(screen.Moved && screen.Ready(127, moved, true, false, false), "ready for the second scan");
        var burst = new BellwrightMotion(20, old);
        Require(burst.Ready(127, moved, true, false, false), "first movement");
        Require(burst.Ready(274, moved, true, false, false), "147ms later, repeated sample at same pixel");
        Require(burst.Ready(275, old, true, false, false), "continuous motion across scans");
        Require(!burst.Ready(276, old, true, false, true), "navigation defers Enter");
        Require(burst.Ready(277, old, true, false, false), "resume after navigation");
        var scan = new BellwrightMotion(127, moved);
        for (uint t = 128; t < 468; t++)
        {
            var p = new Point((int)t, (int)t + 10);
            Require(screen.Ready(t, p, true, false, false), "overlay movement");
            Require(scan.Ready(t, p, true, false, false), "Continue preflight movement");
        }
        Require(screen.Ready(470, moved, true, true, false), "button down during movement");
        Require(screen.Ready(471, old, true, false, false), "button release");
        Require(scan.Ready(468, new Point(467, 477), true, false, false), "repeated movement sample");
        Require(!scan.Ready(469, new Point(467, 477), true, false, true), "stationary navigation key");
        Require(!new BellwrightMotion(20, old).Ready(21, moved, false, false, false), "uncovered input");
        Require(new BellwrightMotion(20, old).Ready(20, old, true, true, false), "covered click on same tick");
        Require(new BellwrightMotion(20, old).Ready(20, old, false, false, false), "idle without overlay");
        Require(new BellwrightMotion(uint.MaxValue, old).Ready(0, moved, true, false, false), "tick rollover");
    }
}
'@
Add-Type -TypeDefinition ($policy + [Environment]::NewLine + $checks) -ReferencedAssemblies System.Drawing.dll
[MotionChecks]::Run()
"Bellwright motion and deferral checks passed."
