using System.Drawing;

// A fresh scan is always allowed after a transient input conflict. Never
// store key codes or coordinates outside the current helper invocation.
internal sealed class BellwrightMotion
{
    uint tick;
    Point position;
    public bool Moved { get; private set; }

    public BellwrightMotion(uint initialTick, Point initialPosition)
    {
        tick = initialTick;
        position = initialPosition;
    }

    public bool Ready(uint nextTick, Point nextPosition, bool covered, bool pointerDown, bool navigating)
    {
        bool newInput = nextTick != tick;
        if (newInput && nextPosition != position) Moved = true;
        tick = nextTick;
        position = nextPosition;
        // The overlay eats mouse events. When it isn't present, wait for
        // idle input. Held navigation keys delay Enter for a fresh scan.
        return !navigating && (covered || (!newInput && !pointerDown));
    }
}
