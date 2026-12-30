const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { BellwrightContinue, openLoadingScreen, invokeMenu } = require("../bellwright-continue");
const { inspectBellwrightLog } = require("../bellwright-log");

const started = Date.parse("2026-12-30T01:00:00Z");
const game = { pid: 8400, path: "demo.exe", startTime: new Date(started).toISOString() };
const idle = { phase: "inactive", total: 0 };
const stamp = "[2026.12.30-01.00.11:222][  0]";
const menu = stamp + "LogLoad: LoadMap: /Game/Mist/Maps/Menu?Name=Player";
const travel = stamp + "LogNet: Browse: /Game/Mist/Maps/World";

function setup() {
  const state = { seen: [], events: [], time: started, snapshot: inspectBellwrightLog(menu, started) };
  const screen = { pid: 700, handle: "3000", close() { state.seen.push("close"); } };
  const controller = new BellwrightContinue({
    savedRoot: "fixture", helperPath: "demo-helper.exe",
    now: () => state.time, notify: event => state.events.push(event), inspect: async () => state.snapshot,
    openScreen: async ({ dismiss, pid, startedAtMs, language }) => {
      assert.equal(language, "auto");
      assert.equal(pid, game.pid);
      assert.equal(startedAtMs, started);
      state.seen.push("open");
      state.dismiss = dismiss;
      if (state.dismissDuringOpen) dismiss();
      return screen;
    },
    invoke: async options => {
      assert.equal(options.language, "auto");
      assert.equal(options.screen, state.seen.includes("close") ? null : screen);
      if (state.response) return state.response;
      if (state.dismissInsideScan) state.dismiss();
      const kind = options.afterIntro ? "continue" : "intro";
      if (!await options.authorize(kind)) return "cancelled";
      state.seen.push(kind);
      if (state.onGrant) return state.onGrant(kind);
      return options.afterIntro ? "sent" : "intro-sent";
    }
  });
  state.tick = (client = game, native = idle) => controller.poll(client, native);
  state.begin = () => controller.start({ executable: game.path });
  state.ready = () => { state.snapshot = { phase: "ready", menuOpen: true }; };
  state.controller = controller;
  return state;
}

test("only the first menu in the current session permits a loading screen", async () => {
  for (const sample of [stamp, menu.replace("Menu?", "Elsewhere?"), menu + "\n" + travel, menu + "\n" + travel + "\n" + menu]) {
    assert.equal(inspectBellwrightLog(sample, started).menuOpen, undefined);
  }
  assert.equal(inspectBellwrightLog(menu, started + 80000).menuOpen, undefined);
  const s = setup();
  await s.tick();
  assert.deepEqual(s.seen, []);
  s.begin();
  await s.tick();
  await s.tick();
  assert.deepEqual(s.seen, ["open"]);
  s.ready();
  await s.tick();
  await s.tick();
  assert.deepEqual(s.seen, ["open", "intro", "continue"]);
  s.snapshot = { phase: "left-menu" };
  await s.tick();
  assert.equal(s.controller.pending, true);
  s.snapshot = { phase: "loaded", name: "Test", slot: "Auto" };
  await s.tick();
  assert.deepEqual(s.seen, ["open", "intro", "continue", "close"]);
  assert.equal(s.controller.pending, false);
});

test("app exit, unknown dialog, runtime failure and timeout reveal the game without pressing Enter", async () => {
  for (const action of ["exit", "unknown", "blocked", "expired"]) {
    const s = setup();
    s.begin();
    await s.tick();
    s.ready();
    if (action === "exit") await s.tick(null);
    if (action === "unknown") s.response = "no-match";
    if (action === "blocked") await s.tick(game, { phase: "blocked" });
    if (action === "expired") s.time += 121000;
    await s.tick();
    assert.equal(s.controller.pending, false, action);
    assert.deepEqual(s.seen, ["open", "close"], action);
  }
});

test("losing the cover before the intro leaves Continue pending without re-opening the cover", async () => {
  for (const when of ["opening", "waiting", "scanning"]) {
    const s = setup();
    s.begin();
    s.dismissDuringOpen = when === "opening";
    await s.tick();
    if (when === "waiting") s.dismiss();
    s.ready();
    if (when === "scanning") s.dismissInsideScan = true;
    else s.response = "not-focused";
    await s.tick();
    s.dismissInsideScan = false;
    s.response = null;
    assert.equal(s.controller.pending, true);
    assert.deepEqual(s.seen.slice(0, 2), ["open", "close"]);
    await s.tick();
    await s.tick();
    s.snapshot = { phase: "loaded", name: "Demo", slot: "Auto" };
    await s.tick();
    assert.equal(s.events.at(-1).error, false);
    assert.deepEqual(s.seen, ["open", "close", "intro", "continue"]);
  }
});

test("closing the cover through the intro handoff never repeats a confirmed intro", async () => {
  for (const when of ["intro-granted", "intro-sent", "before-continue"]) {
    const s = setup();
    s.begin();
    s.ready();
    if (when === "intro-granted") s.onGrant = () => { s.dismiss(); return "intro-sent"; };
    await s.tick();
    s.onGrant = null;
    if (when === "intro-sent") s.dismiss();
    if (when === "before-continue") s.dismissInsideScan = true;
    else s.response = "not-focused";
    await s.tick();
    assert.equal(s.controller.pending, true);
    s.response = null;
    await s.tick();
    s.snapshot = { phase: "loaded", name: "Demo", slot: "Auto" };
    await s.tick();
    assert.equal(s.controller.pending, false, when);
    assert.equal(s.events.at(-1).error, false, when);
    assert.deepEqual(s.seen, ["open", "intro", "close", "continue"], when);
  }
});

test("dismissal between Continue grant and reply reveals the game and never resends", async () => {
  for (const reply of ["sent", "cancelled", "changed", "unconfirmed", "intro-sent"]) {
    const s = setup();
    s.begin();
    s.ready();
    await s.tick();
    const granted = Promise.withResolvers();
    const helper = Promise.withResolvers();
    s.onGrant = kind => { granted.resolve(kind); return helper.promise; };
    const pending = s.tick();
    assert.equal(await granted.promise, "continue");
    s.dismiss();
    assert.deepEqual(s.seen, ["open", "intro", "continue", "close"]);
    assert.equal(s.controller.pending, true);
    // No new poll can bypass the outstanding helper to confirm or retry.
    s.snapshot = { phase: "loaded", name: "Demo", slot: "Auto" };
    await s.tick();
    assert.equal(s.events.at(-1).pending, true);
    helper.resolve(reply);
    await pending;
    assert.equal(s.controller.pending, reply === "sent", reply);
    s.ready();
    await s.tick();
    assert.equal(s.controller.pending, reply === "sent", reply);
    s.snapshot = { phase: "loaded", name: "Demo", slot: "Auto" };
    await s.tick();
    assert.equal(s.controller.pending, false);
    assert.equal(s.events.at(-1).error, reply !== "sent", reply);
    assert.deepEqual(s.seen, ["open", "intro", "continue", "close"], reply);
  }
});

test("a missing travel confirmation reveals the game without repeating Continue", async () => {
  const s = setup();
  s.begin();
  s.ready();
  await s.tick();
  await s.tick();
  s.time += 3100;
  await s.tick();
  await s.tick();
  assert.deepEqual(s.seen, ["open", "intro", "continue", "close"]);
  assert.equal(s.controller.pending, true);
  s.time += 60000;
  await s.tick();
  assert.equal(s.controller.pending, false);
});

test("a pre-display overlay exit allows menu detection without sending any key", async () => {
  const child = new EventEmitter();
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  const opening = openLoadingScreen({
    helperPath: "menu.exe", executable: game.path, pid: game.pid, startedAtMs: started,
    dismiss: assert.fail, spawnHelper: () => child
  });
  child.emit("close", 1);
  assert.equal(await opening, null);
  assert.equal(child.stdin.read(), null);
});

test("loading helper returns a bound handle and distinguishes normal close from an unexpected exit", async () => {
  for (const takeover of [true, false]) {
    const child = new EventEmitter();
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.pid = 100;
    let dismissed = 0;
    const pending = openLoadingScreen({
      helperPath: "menu.exe", executable: game.path, pid: game.pid, startedAtMs: started,
      dismiss: () => dismissed++, spawnHelper(file, args, options) {
        assert.equal(file, "menu.exe");
        assert.deepEqual(args, ["--loading", String(game.pid), String(started), game.path, "auto"]);
        assert.equal(options.windowsHide, true);
        return child;
      }
    });
    child.stdout.write("shown bogus\nshown 45001\n");
    const screen = await pending;
    assert.equal(screen.handle, "45001");
    assert.equal(screen.pid, child.pid);
    if (!takeover) screen.close();
    child.emit("close", 0);
    assert.equal(dismissed, takeover ? 1 : 0);
  }
});

test("screen and menu helpers report only boolean values for pointer and background state", async () => {
  const fields = ["motion", "mouseButton", "wheel", "background"];
  const traces = [];
  const options = { helperPath: "menu.exe", executable: game.path, pid: game.pid, startedAtMs: started,
    trace: line => traces.push(line) };
  function spawnHelper() {
    const child = new EventEmitter();
    child.pid = 100;
    for (const key of ["stdin", "stdout", "stderr"]) child[key] = new PassThrough();
    for (const key of fields) {
      for (const value of ["True", "False", "123", "private"]) child.stdout.write("trace " + key + "=" + value + "\n");
    }
    return child;
  }
  const overlay = spawnHelper();
  const opening = openLoadingScreen({ ...options, spawnHelper: () => overlay, dismiss: assert.fail });
  overlay.stdout.write("shown 45001\n");
  (await opening).close();
  overlay.emit("close", 0);
  const menu = spawnHelper();
  const scan = invokeMenu({ ...options, spawnHelper: () => menu, authorize: assert.fail });
  menu.stdout.end("no-match\n");
  setImmediate(() => menu.emit("close", 0));
  assert.equal(await scan, "no-match");
  assert.deepEqual(traces, ["screen", "helper"].flatMap(source =>
    fields.flatMap(key => [source + " " + key + "=True", source + " " + key + "=False"])
  ));
});
