const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { BellwrightContinue, invokeMenu } = require("../bellwright-continue");

const executable = "C:\\Test\\BellwrightGame-Win64-Shipping.exe";
const start = Date.parse("2026-12-27T10:00:00.000Z");
const game = { pid: 123, path: executable, startTime: new Date(start + 500).toISOString() };
const inactive = { phase: "inactive", total: 0, loaded: 0 };
const loaded = { phase: "loaded", loaded: 1, total: 1, mods: [{ identity: "demo", phase: "loaded" }] };

function fixture(custom = {}) {
  const f = { time: start, log: { phase: "ready" }, events: [], traces: [], clicks: 0, probes: 0 };
  const queue = new BellwrightContinue({
    savedRoot: "test", helperPath: "test-helper",
    now: () => f.time, notify: status => f.events.push(status), trace: line => f.traces.push(line),
    inspect: async () => f.log,
    invoke: async ({ authorize }) => {
      f.probes++;
      if (!await authorize()) return "cancelled";
      f.clicks++;
      return "sent";
    },
    ...custom
  });
  f.queue = queue;
  f.begin = (expectedMods = []) => {
    queue.start({ executable, expectedMods });
    f.time += 1000;
  };
  f.tick = (proc = game, mods = inactive) => queue.poll(proc, mods);
  return f;
}

test("unarmed, ordinary launches and subsequent game sessions cannot click", async () => {
  const f = fixture();
  await f.tick();
  assert.equal(f.probes, 0);
  f.begin(["demo"]);
  assert.throws(() => f.begin(), /already starting/);
  await f.tick(null);
  await f.tick({ ...game, path: "C:\\Test\\BellwrightGame.exe" });
  f.log = { phase: "stale" };
  await f.tick(game, loaded);
  f.log = { phase: "waiting" };
  await f.tick(game, loaded);
  f.log = { phase: "ready" };
  await f.tick(game, { phase: "waiting" });
  assert.equal(f.probes, 0);
  await Promise.all([f.tick(game, loaded), f.tick(game, loaded)]);
  await f.tick(game, loaded);
  assert.equal(f.clicks, 1);
  assert.equal(f.queue.pending, true);
  f.log = { phase: "left-menu" };
  await f.tick();
  assert.equal(f.queue.pending, true);
  f.log = { phase: "loaded", name: "Тест", slot: "Auto" };
  await f.tick();
  assert.equal(f.queue.pending, false);
  assert.equal(f.events.at(-1).error, false);
  assert.match(f.events.at(-1).message, /Тест \(Auto\)/);
  f.log = { phase: "ready" };
  await f.tick();
  assert.equal(f.probes, 1);
});

test("process exit, restart, stale start time, map travel and native failures disarm the request", async () => {
  for (const change of [
    f => f.tick(null),
    f => f.tick({ ...game, pid: 124 }),
    f => f.tick({ ...game, startTime: new Date(start - 1).toISOString() }),
    f => f.tick({ ...game, path: "D:\\another.exe" }),
    f => f.tick(game, { phase: "partial" }),
    f => f.tick(game, { phase: "blocked" }),
    f => f.tick(game, { phase: "approval-required" }),
    f => f.tick(game, inactive),
    f => f.tick(game, { ...loaded, mods: [] }),
    f => { f.log = { phase: "left-menu" }; return f.tick(game, loaded); },
    f => { f.log = { phase: "closed" }; return f.tick(game, loaded); },
    f => { f.time += 120000; return f.tick(game, loaded); }
  ]) {
    const f = fixture();
    f.begin(["demo"]);
    await f.tick(game, { phase: "waiting" });
    await change(f);
    assert.equal(f.queue.pending, false);
    f.log = { phase: "ready" };
    await f.tick(game, loaded);
    assert.equal(f.clicks, 0);
    assert.equal(f.events.at(-1).error, true);
  }
});

test("a fresh log check can veto the click, including cancellation mid-scan", async () => {
  for (const action of ["travel", "cancel", "timeout"]) {
    let allowed;
    const f = fixture({
      invoke: async ({ authorize }) => {
        if (action === "travel") f.log = { phase: "left-menu" };
        if (action === "cancel") f.queue.finish();
        if (action === "timeout") f.time += 130000;
        allowed = await authorize();
        return "cancelled";
      }
    });
    f.begin();
    await f.tick();
    assert.equal(allowed, false);
    assert.equal(f.queue.pending, false);
  }
});

test("uncertain results stop all retries including after a possible click", async () => {
  for (const state of ["cancelled", "error", "ambiguous"]) {
    let count = 0;
    const f = fixture({ invoke: async ({ authorize }) => {
      count++;
      if (state === "error") throw new Error("OCR failed");
      if (state === "ambiguous") {
        assert.equal(await authorize(), true);
        assert.equal(await authorize(), false);
        return "no-match";
      }
      return state;
    }});
    f.begin();
    for (let i = 0; i < 6; i++) await f.tick();
    assert.equal(count, 1);
    assert.equal(f.events.at(-1).error, true);
    assert.equal(f.queue.pending, false);
  }
});

test("a click is not a load confirmation and confirmation timeout never retries", async () => {
  const f = fixture();
  f.begin();
  await f.tick();
  assert.equal(f.clicks, 1);
  assert.equal(f.events.at(-1).pending, true);
  f.time += 60000;
  await f.tick();
  await f.tick();
  assert.equal(f.clicks, 1);
  assert.equal(f.events.at(-1).error, true);
  assert.match(f.events.at(-1).message, /hasn't confirmed/);
  assert.ok(f.traces.includes("event=timeout stage=confirmation"));
});

test("a missing save for the signed-in profile disarms Continue before the helper can scan", async () => {
  const f = fixture();
  f.begin();
  f.log = { phase: "ready", profileReady: false };
  await f.tick();
  assert.equal(f.queue.pending, false);
  assert.equal(f.events.at(-1).error, true);
  assert.match(f.events.at(-1).message, /active Bellwright profile/);
  f.log = { phase: "ready", profileReady: true };
  await f.tick();
  assert.equal(f.probes, 0);
  assert.equal(f.clicks, 0);
});

test("losing profile readiness during a scan prevents both intro and Continue authorization", async () => {
  for (const kind of ["intro", "continue"]) {
    const grants = [];
    const f = fixture({
      invoke: async ({ authorize }) => {
        f.log = { phase: "ready", profileReady: false };
        grants.push(await authorize(kind));
        return "cancelled";
      }
    });
    f.begin();
    f.log = { phase: "ready", profileReady: true };
    await f.tick();
    assert.deepEqual(grants, [false]);
    assert.equal(f.queue.pending, false);
    assert.equal(f.events.at(-1).error, true);
    assert.match(f.events.at(-1).message, /active Bellwright profile/);
  }
});

test("helper requires an explicit handshake and cannot retry on a lost reply", async () => {
  for (const allow of [true, false]) {
    let command = "";
    const answer = await invokeMenu({
      helperPath: "test.exe", executable, pid: 123, startedAtMs: start,
      authorize: async () => allow,
      spawnHelper: (file, args, options) => {
        assert.equal(file, "test.exe");
        assert.deepEqual(args, ["--continue", "123", String(start), executable, "auto"]);
        assert.equal(options.windowsHide, true);
        const child = new EventEmitter();
        for (const name of ["stdout", "stderr", "stdin"]) child[name] = new PassThrough();
        child.stdin.on("data", bytes => { command += bytes; });
        child.stdin.on("end", () => {
          child.stdout.end(allow ? "sent\r\n" : "cancelled\r\n");
          setImmediate(() => child.emit("close", 0));
        });
        queueMicrotask(() => child.stdout.write("ready\r\n"));
        return child;
      }
    });
    assert.equal(answer, allow ? "sent" : "cancelled");
    assert.equal(command, allow ? "go\n" : "stop\n");
  }
});

test("Early Access OK and Continue each receive one grant, then only the loaded log confirms success", async () => {
  const modes = [], grants = [];
  const f = fixture({ invoke: async ({ authorize, afterIntro, trace }) => {
    modes.push(afterIntro);
    trace("helper frames=2");
    switch (modes.length) {
      case 1:
        grants.push(await authorize("intro"), await authorize("intro"), await authorize());
        return "intro-sent";
      case 2: return "intro-visible";
      case 3: return "changed";
      default:
        grants.push(await authorize(), await authorize(), await authorize("intro"));
        return "sent";
    }
  }});
  f.begin(["demo"]);
  for (let i = 0; i < 6; i++) {
    await Promise.all([f.tick(game, loaded), f.tick(game, loaded)]);
    f.time += 2000;
  }
  assert.deepEqual(modes, [false, true, true, true]);
  assert.deepEqual(grants, [true, false, false, true, false, false]);
  assert.equal(f.queue.pending, true);
  f.log = { phase: "loaded", name: "PrivateName", slot: "Auto" };
  await f.tick(game, loaded);
  assert.equal(f.events.at(-1).error, false);
  const log = f.traces.join("\n");
  assert.match(log, /pid=123/);
  assert.match(log, /log=ready native=loaded total=1 loaded=1/);
  assert.match(log, /attempt=1 result=intro-sent/);
  assert.match(log, /attempt=4 result=sent/);
  assert.match(log, /event=success/);
  assert.doesNotMatch(log, /PrivateName|demo|\.exe/);
});

test("a user may dismiss the notice manually while the game window becomes available", async () => {
  const checks = ["no-match", "not-focused", "changed", "input-busy", "intro-visible"];
  const probes = [], permissions = [];
  const f = fixture({ invoke: async ({ authorize, afterIntro }) => {
    probes.push(afterIntro);
    if (checks.length) return checks.shift();
    permissions.push(await authorize());
    return "sent";
  }});
  f.begin();
  for (let i = 0; i < 6; i++) {
    await f.tick();
    f.time += 6900;
  }
  await f.tick();
  assert.deepEqual(probes, Array(6).fill(false));
  assert.deepEqual(permissions, [true]);
});

test("menu rechecks stop after 35 seconds or at the original startup deadline, whichever comes first", async () => {
  for (const [delay, budget, stage] of [[0, 35000, "menu"], [110000, 9000, "startup"]]) {
    let scans = 0;
    const f = fixture({ invoke: async () => { scans++; return "not-focused"; } });
    f.begin();
    f.time += delay;
    await f.tick();
    f.time += budget - 1;
    await f.tick();
    assert.equal(f.queue.pending, true);
    f.time++;
    await f.tick();
    assert.equal(f.queue.pending, false);
    assert.equal(scans, 2);
    assert.ok(f.traces.includes("event=timeout stage=" + stage));
  }
});

test("a second intro request after an acknowledgement cannot be authorized", async () => {
  const permissions = [];
  const f = fixture({ invoke: async ({ authorize }) => {
    permissions.push(await authorize("intro"));
    return "intro-sent";
  }});
  f.begin();
  for (let i = 0; i < 5; i++) await f.tick();
  assert.deepEqual(permissions, [true, false]);
  assert.equal(f.queue.pending, false);
});

test("only explicit deferral before key delivery allows another grant and deadlines never reset", async () => {
  for (const kind of ["intro", "continue"]) {
    const grants = [], sent = [];
    const f = fixture({ invoke: async ({ authorize, afterIntro }) => {
      const action = kind === "intro" && !afterIntro ? "intro" : "continue";
      if (!await authorize(action)) return "cancelled";
      grants.push(action);
      if (grants.length === 1) return "deferred";
      sent.push(action);
      return action === "intro" ? "intro-sent" : "sent";
    }});
    f.begin();
    await f.tick();
    assert.equal(f.queue.pending, true);
    assert.equal(f.queue.request.continueGranted, false);
    await f.tick();
    await f.tick();
    await f.tick();
    assert.deepEqual(sent, kind === "intro" ? ["intro", "continue"] : ["continue"]);
    assert.deepEqual(grants, [kind, ...sent]);
    f.log = { phase: "loaded", name: "Test", slot: "Auto" };
    await f.tick();
    assert.equal(f.events.at(-1).error, false);
  }
  let attempts = 0;
  const f = fixture({ invoke: async ({ authorize }) => {
    if (await authorize()) attempts++;
    return "deferred";
  }});
  f.begin();
  await f.tick();
  f.time += 34000;
  await f.tick();
  f.time += 1000;
  await f.tick();
  assert.equal(attempts, 2);
  assert.equal(f.queue.pending, false);
});

test("lost, contradictory, or ordinary retry replies after either grant never allow another scan", async () => {
  for (const kind of ["continue", "intro"]) {
    for (const answer of ["no-match", "not-focused", "changed", "input-busy", "intro-visible",
      "unconfirmed", "cancelled", "throw", kind === "intro" ? "sent" : "intro-sent"]) {
      const grants = [];
      const f = fixture({ invoke: async ({ authorize }) => {
        grants.push(await authorize(kind));
        if (answer === "throw") throw new Error("helper stopped");
        return answer;
      }});
      f.begin();
      for (let i = 0; i < 3; i++) await f.tick();
      assert.deepEqual(grants, [true]);
      assert.equal(f.events.at(-1).error, true);
      assert.equal(f.queue.pending, false);
    }
  }
});

test("an old helper and a fresh helper past the deadline cannot grant a click", async () => {
  let old;
  const grants = [];
  const f = fixture({ invoke: async ({ authorize }) => {
    if (!old) {
      old = authorize;
      return "no-match";
    }
    grants.push(await old("intro"));
    f.time += 35000;
    grants.push(await authorize("intro"));
    return "cancelled";
  }});
  f.begin();
  await f.tick();
  await f.tick();
  assert.deepEqual(grants, [false, false]);
  assert.equal(f.queue.pending, false);
  assert.ok(f.traces.includes("event=timeout stage=menu"));
});

test("diagnostics cannot abort a valid request or expose unknown helper output", async () => {
  const f = fixture({ trace() { throw new Error("disk error"); } });
  f.begin();
  await f.tick();
  assert.equal(f.clicks, 1);
  const g = fixture({ invoke: async () => "unexpected OCR contents" });
  g.begin();
  await g.tick();
  assert.equal(g.queue.pending, false);
  assert.doesNotMatch(g.traces.join("\n"), /OCR contents/);
});

// Exercise the real stdout/stdin protocol with in-memory streams only.
async function dialogue({ afterIntro = false, challenge, answer, extraTrace = [], exitCode = 0 }) {
  const traces = [], permissions = [];
  let command = "", mode;
  const result = await invokeMenu({
    helperPath: "test.exe", executable, pid: 123, startedAtMs: start, afterIntro,
    trace: line => traces.push(line),
    authorize: async kind => { permissions.push(kind || "continue"); return true; },
    spawnHelper: (_file, args) => {
      mode = args[0];
      const child = new EventEmitter();
      for (const name of ["stdout", "stderr", "stdin"]) child[name] = new PassThrough();
      const finish = () => {
        child.stdout.end(answer + "\r\n");
        setImmediate(() => child.emit("close", exitCode));
      };
      child.stdin.on("data", bytes => { command += bytes; });
      child.stdin.on("end", finish);
      queueMicrotask(() => {
        child.stdout.write("trace frames=2 matches=1\r\n");
        for (const item of extraTrace) child.stdout.write("trace " + item + "\r\n");
        child.stdout.write("trace OCR text private\r\ntrace save=PrivateName\r\n");
        child.stderr.write("private diagnostics");
        if (challenge) child.stdout.write(challenge + "\r\n");
        else finish();
      });
      return child;
    }
  });
  return { mode, result, command, permissions, traces };
}

test("visual diagnostics accept only known counters and flags, excluding labels and file names", async () => {
  const counters = "layout=True rows=6 dialog=False button=1 crest=3 bright=203 gap=8 divider=42 enabled=True panel=1 ink=9 bands=3 step=45 single=False center=500 contrast=100";
  const result = await dialogue({
    answer: "no-match",
    extraTrace: [counters, "layout=continue", "button=private", "rows=2 save=Demo", "unknown=9", "ink=12345678901"]
  });
  assert.deepEqual(result.traces, ["helper frames=2 matches=1", "helper " + counters]);
});

test("helper handshake distinguishes intro and normal actions and only accepts matching replies", async () => {
  const intro = await dialogue({ challenge: "ready-intro", answer: "intro-sent" });
  assert.deepEqual(intro, {
    mode: "--continue", result: "intro-sent", command: "go\n", permissions: ["intro"],
    traces: ["helper frames=2 matches=1"]
  });
  const menu = await dialogue({ afterIntro: true, challenge: "ready", answer: "sent" });
  assert.equal(menu.mode, "--after-intro");
  assert.equal(menu.command, "go\n");
  assert.equal(menu.result, "sent");
  assert.deepEqual(menu.permissions, ["continue"]);
  const repeat = await dialogue({ afterIntro: true, challenge: "ready-intro", answer: "intro-sent" });
  assert.equal(repeat.command, "stop\n");
  assert.equal(repeat.result, "cancelled");
  assert.deepEqual(repeat.permissions, []);
  const mismatch = await dialogue({ challenge: "ready-intro", answer: "sent" });
  assert.equal(mismatch.result, "cancelled");
  const duplicate = await dialogue({ challenge: "ready-intro\r\nready", answer: "sent" });
  assert.equal(duplicate.result, "cancelled");
  assert.equal(duplicate.command, "stop\n");
});

test("only a single clean deferred reply before delivery permits a post-grant retry", async () => {
  for (const challenge of [undefined, "ready", "ready-intro"]) {
    assert.equal((await dialogue({ challenge, answer: "deferred" })).result, "deferred");
    for (const answer of ["deferred\r\nsent", "sent\r\ndeferred", "deferred\r\ndeferred", "deferred!"]) {
      assert.equal((await dialogue({ challenge, answer })).result, "cancelled");
    }
  }
  const denied = await dialogue({ afterIntro: true, challenge: "ready-intro", answer: "deferred" });
  assert.equal(denied.command, "stop\n");
  assert.equal(denied.result, "cancelled");
  await assert.rejects(dialogue({ challenge: "ready", answer: "deferred", exitCode: 1 }));
});

test("ordinary retry codes can only request a rescan before authorization", async () => {
  for (const answer of ["no-match", "not-focused", "changed", "input-busy", "intro-visible"]) {
    assert.equal((await dialogue({ answer })).result, answer);
    assert.equal((await dialogue({ challenge: "ready", answer })).result, "cancelled");
  }
  for (const answer of ["sent", "intro-sent", "unconfirmed", "other"]) {
    assert.equal((await dialogue({ answer })).result, "cancelled");
  }
});
