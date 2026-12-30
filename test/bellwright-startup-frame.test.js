const assert = require("node:assert/strict");
const test = require("node:test");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { readFileSync } = require("node:fs");
const { inspectBellwrightLog } = require("../bellwright-log");
const { openLoadingScreen, invokeMenu } = require("../bellwright-continue");

const firstMenuMs = Date.parse("2026-12-30T10:25:22.527Z");
const options = { helperPath: "helper", executable: "test", pid: 55, startedAtMs: firstMenuMs - 10000 };
const first = "[2026.12.30-10.25.22:527][  0]LogLoad: LoadMap: /Game/Mist/Maps/Menu?Name=Player\n";
const stamp = "[2026.12.30-10.25.30:643][  0]";

test("the launch timestamp comes from the new game's first map and expires before the main menu", () => {
  const parse = line => inspectBellwrightLog(first + stamp + line, options.startedAtMs);
  assert.equal(parse("LogInit: Loading").firstMenuMs, firstMenuMs);
  assert.equal(parse("LogInit: Loading").pastSplash, false);
  assert.equal(parse("LogInit: Display: Engine is initialized. Leaving FEngineLoop::Init()").pastSplash, true);
  assert.equal(parse("LogMistEngagement: Finished loading save games during engagement flow.").pastSplash, true);
  assert.equal(parse("LogNet: Browse: /Game/Mist/Maps/Karvenia").firstMenuMs, undefined);
  assert.equal(inspectBellwrightLog(first, firstMenuMs + 10000).firstMenuMs, undefined);
});

function pipe() {
  const child = new EventEmitter();
  child.pid = 146;
  for (const stream of ["stdin", "stdout", "stderr"]) child[stream] = new PassThrough();
  return child;
}

test("an unavailable loading picture releases the helper without covering an already visible dialog", async () => {
  const child = pipe();
  const pending = openLoadingScreen({ ...options, firstMenuMs, dismiss: assert.fail,
    spawnHelper(file, args) {
      assert.equal(args[0], "--loading");
      assert.equal(args[4], "auto");
      assert.equal(args[5], String(firstMenuMs));
      return child;
    }
  });
  child.stdout.write("late\n");
  assert.equal(await pending, null);
  assert.equal(child.stdin.read().toString(), "close\n");
  child.emit("close", 0);
});

test("only successful travel requests a fade, and no private lines enter screen diagnostics", async () => {
  for (const travelling of [true, false]) {
    const child = pipe(), traces = [];
    const pending = openLoadingScreen({ ...options, firstMenuMs, dismiss: assert.fail,
      spawnHelper: () => child, trace: v => traces.push(v)
    });
    child.stdout.write("trace heldFrame=True\ntrace stop=myplayer\ntrace some private text\nshown 1451\n");
    const screen = await pending;
    screen.close(travelling);
    screen.close(!travelling);
    assert.equal(child.stdin.read().toString(), travelling ? "world\n" : "close\n");
    child.emit("close", 0);
    assert.deepEqual(traces, ["screen heldFrame=True"]);
  }
});

test("the stationary covered pointer and full layout recheck survive the helper protocol", async () => {
  const child = pipe(), trace = [];
  let granted = 0;
  const pending = invokeMenu({ ...options, afterIntro: true,
    screen: { pid: 146, handle: "1451" },
    authorize: async () => { granted++; return true; },
    trace: line => trace.push(line),
    spawnHelper(file, args) {
      assert.equal(args[0], "--after-intro");
      assert.equal(args[4], "auto");
      assert.deepEqual(args.slice(-2), ["146", "1451"]);
      return child;
    }
  });
  child.stdin.on("data", () => setImmediate(() => {
    child.stdout.end("trace recheck=True\ntrace hoverRisk=True covered=True\ntrace stop=Secret\nsent\n");
    setImmediate(() => child.emit("close", 0));
  }));
  child.stdout.write("ready\n");
  assert.equal(await pending, "sent");
  assert.equal(granted, 1);
  assert.deepEqual(trace, ["helper recheck=True", "helper hoverRisk=True covered=True"]);
});

test("the screen uses the live game only, and uncovered hover or changed targets still veto Enter", () => {
  const read = name => readFileSync(require.resolve("../runtime/" + name), "utf8");
  const screen = read("BellwrightLoading.cs");
  assert.match(screen, /new BellwrightWindowCapture\(window, area\)/);
  assert.doesNotMatch(screen, /Image\.FromFile|DrawString|DrawBackdrop|\.Save\(|File\.Write|CopyFromScreen/);
  const menu = read("BellwrightMenu.cs");
  assert.match(menu, /new BellwrightWindowCapture\(window, area\)/);
  assert.doesNotMatch(menu, /CopyFromScreen|Capture\(area\)/);
  assert.match(menu, /hoverRisk && !covered/);
  assert.match(menu, /loading != IntPtr.Zero && WindowFromPoint\(cursor\) == loading/);
});

test("the deployed menu detector does not read a locale, OCR data or external templates", () => {
  const source = name => readFileSync(require.resolve("../runtime/" + name), "utf8");
  const layout = source("BellwrightLayout.cs");
  const helper = source("BellwrightMenu.cs");
  const build = readFileSync(require.resolve("../scripts/build-bellwright-menu.ps1"), "utf8");
  assert.match(build, /BellwrightLayout\.cs/);
  assert.doesNotMatch(layout + helper + build, /Windows\.Media\.Ocr|OcrEngine|RecognizeAsync|GameUserSettings\.ini/);
  assert.doesNotMatch(layout, /\b(?:CultureInfo|File|Directory)\b|Image\.FromFile/);
  assert.match(layout, /layout\.Welcome\(\)/);
  assert.match(layout, /layout\.Menu\(\)/);
});

test("an unchanged label cannot bypass a fresh full-frame layout check after authorization", () => {
  const menu = readFileSync(require.resolve("../runtime/BellwrightMenu.cs"), "utf8");
  const authorized = menu.indexOf('if (Console.ReadLine() != "go") return Cancel("authorization");');
  const enter = menu.indexOf("PostMessage(window, 0x0100, enter,");
  assert.ok(authorized >= 0 && enter > authorized);
  const beforeEnter = menu.slice(authorized, enter);
  assert.doesNotMatch(menu, /\bSameLabel\b/);
  assert.doesNotMatch(beforeEnter, /\.Clone\(/);
  assert.match(beforeEnter, /using \(var next = camera\.Read\(\)\)\s*\{\s*Trace\("recheck=True"\);\s*if \(!MatchesAgain\(next, language, intro, p\)\) return Cancel\("label"\);/);
  assert.match(menu, /var actual = FindTarget\(frame, language, out actualIntro\);\s*return actual\.HasValue && actualIntro == intro/);
});
