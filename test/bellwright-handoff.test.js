const assert = require("node:assert/strict");
const test = require("node:test");
const { BellwrightContinue } = require("../bellwright-continue");

const started = Date.parse("2026-12-30T13:00:00Z");
const game = { pid: 100, path: "fixture.exe", startTime: new Date(started).toISOString() };
const idle = { phase: "inactive", total: 0 };

// Model the first menu, helper replies, and screen lifetime entirely in memory.
// Record observations outside callbacks since the coordinator catches helper errors.
function session(...replies) {
  const f = { time: started, screens: [], scans: [], grants: [], notifications: [] };
  const controller = new BellwrightContinue({
    savedRoot: "fixture", helperPath: "fake-helper.exe",
    now: () => f.time,
    notify: event => f.notifications.push(event),
    inspect: async () => f.snapshot,
    openScreen: async () => {
      f.screens.push("open");
      f.screen = { pid: 101, handle: "2050", close: () => f.screens.push("close") };
      return f.screen;
    },
    invoke: async ({ screen, afterIntro, authorize }) => {
      f.scans.push({ afterIntro, sameScreen: screen === f.screen && !f.screens.includes("close") });
      const reply = replies.shift();
      if (reply === "intro-sent" || reply === "sent" || reply === "cancelled-after-grant") {
        const kind = reply === "intro-sent" ? "intro" : "continue";
        if (!(await authorize(kind))) return "cancelled";
        f.grants.push(kind);
      }
      return reply === "cancelled-after-grant" ? "cancelled" : reply;
    }
  });
  controller.start({ executable: game.path });
  f.tick = async (phase = "ready") => {
    f.time += 2000;
    if (phase === "ready") f.snapshot = { phase, menuOpen: true };
    else if (phase === "loaded") f.snapshot = { phase, name: "Demo", slot: "Auto" };
    else f.snapshot = { phase };
    await controller.poll(game, idle);
  };
  f.controller = controller;
  return f;
}

for (const transition of ["changed", "intro-visible"]) {
  test("one " + transition + " result after the intro keeps the same screen through Continue", async () => {
    const f = session("intro-sent", transition, "sent");
    await f.tick();
    await f.tick();
    assert.equal(f.controller.pending, true);
    assert.deepEqual(f.screens, ["open"]);
    assert.deepEqual(f.grants, ["intro"]);
    await f.tick();
    assert.deepEqual(f.scans, [
      { afterIntro: false, sameScreen: true },
      { afterIntro: true, sameScreen: true },
      { afterIntro: true, sameScreen: true }
    ]);
    assert.deepEqual(f.grants, ["intro", "continue"]);
    assert.deepEqual(f.screens, ["open"]);
    await f.tick("loaded");
    assert.equal(f.controller.pending, false);
    assert.equal(f.notifications.at(-1).error, false);
    assert.deepEqual(f.screens, ["open", "close"]);
  });
}

for (const result of ["changed", "intro-visible"]) {
  test("a second " + result + " result after the intro reveals the game without another action", async () => {
    const f = session("intro-sent", result, result, "sent");
    await f.tick();
    await f.tick();
    await f.tick();
    assert.equal(f.controller.pending, false);
    assert.deepEqual(f.screens, ["open", "close"]);
    assert.equal(f.notifications.at(-1).error, true);
    await f.tick();
    assert.equal(f.scans.length, 3);
    assert.deepEqual(f.grants, ["intro"]);
  });
}

for (const result of ["input-busy", "not-focused", "deferred"]) {
  test(result + " before a grant waits for the next poll without repeating intro", async () => {
    const f = session("intro-sent", result, result, "sent");
    await f.tick();
    await f.tick();
    await f.tick();
    assert.equal(f.controller.pending, true);
    assert.deepEqual(f.screens, ["open"]);
    assert.deepEqual(f.grants, ["intro"]);
    await f.tick();
    await f.tick("loaded");
    assert.equal(f.notifications.at(-1).error, false);
    assert.deepEqual(f.grants, ["intro", "continue"]);
    assert.deepEqual(f.screens, ["open", "close"]);
  });
}

for (const result of ["no-match", "cancelled-after-grant"]) {
  test(result + " immediately uncovers the game and prevents further helper calls", async () => {
    const f = session("intro-sent", result, "sent");
    await f.tick();
    await f.tick();
    assert.equal(f.controller.pending, false);
    assert.deepEqual(f.screens, ["open", "close"]);
    assert.equal(f.notifications.at(-1).error, true);
    await f.tick();
    await f.tick();
    assert.equal(f.scans.length, 2);
    assert.deepEqual(f.grants, result === "cancelled-after-grant" ? ["intro", "continue"] : ["intro"]);
  });
}

for (const exit of ["left-menu", "loaded"]) {
  test("Continue keeps the screen through an incomplete log and reveals the game on " + exit, async () => {
    const f = session("sent", "sent");
    await f.tick();
    await f.tick("waiting");
    assert.equal(f.controller.pending, true);
    assert.deepEqual(f.screens, ["open"]);
    await f.tick(exit);
    assert.deepEqual(f.screens, ["open", "close"]);
    assert.equal(f.controller.pending, exit === "left-menu");
    await f.tick("loaded");
    await f.tick();
    assert.equal(f.controller.pending, false);
    assert.equal(f.notifications.at(-1).error, false);
    assert.equal(f.scans.length, 1);
    assert.deepEqual(f.grants, ["continue"]);
    assert.deepEqual(f.screens, ["open", "close"]);
  });
}
