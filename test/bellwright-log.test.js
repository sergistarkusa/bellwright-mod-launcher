const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { inspectBellwrightLog, readBellwrightLog } = require("../bellwright-log");

const start = Date.parse("2026-01-10T18:00:00.000Z");
const stamp = "[2026.01.10-18.00.10:150][  7]";
const menu = "LogLoad: LoadMap: /Game/Mist/Maps/Menu?Name=Player";
const saves = "LogMistEngagement: Finished loading save games during engagement flow.";
const advance = "LogControlFlows: Verbose: ControlFlow - Executing ControlFlow_2(x4).AdvanceToMainMenu (FlowControlNodeCompleted)";
const setup = "LogControlFlows: Verbose: ControlFlow - Executing ControlFlow_2(x5).SetupGameClientSubsystem (FlowControlNodeCompleted)";
const leave = "LogWorld: BeginTearingDown for /Game/Mist/Maps/Menu";
const loaded = "LogPersistence: Loaded save 'Тест O'Brien' EMistSaveSlot::Quick suffix '': world version 2";
const exit = "LogCore: Engine exit requested (reason: Window closed during preload)";
const startup = [menu, saves, advance, setup];

function log(...events) {
  return events.map((event) => stamp + event + "\r\n").join("");
}

function phase(...events) {
  return inspectBellwrightLog(log(...events), start).phase;
}

test("Continue waits for save discovery and completion of the same engagement flow", () => {
  const boot = [
    menu,
    "LogWorld: BeginTearingDown for /Temp/Untitled_0",
    "LogGlobalStatus: UEngine::LoadMap Load map complete /Game/Mist/Maps/Menu"
  ];
  assert.equal(phase(...boot), "waiting");
  assert.equal(phase(...boot, advance, setup), "waiting");
  assert.equal(phase(...boot, saves, advance), "waiting");
  assert.equal(phase(...boot, saves, advance.split(" (Flow")[0], setup), "waiting");
  assert.equal(phase(...boot, saves, advance, setup.replace("Flow_2", "Flow_3")), "waiting");
  assert.equal(phase(...boot, setup, saves, advance), "waiting");
  assert.equal(phase(...boot, saves, advance, setup), "ready");
  assert.equal(phase(saves, advance, setup), "waiting");
  assert.equal(phase(saves, menu, advance, setup), "waiting");
  assert.equal(phase(menu, "LogChat: " + saves, advance, setup), "waiting");
});

test("only the first menu from the current process, with a valid UTC timestamp, can arm Continue", () => {
  const text = log(...startup);
  assert.equal(inspectBellwrightLog(text, start + 12150).phase, "ready");
  assert.equal(inspectBellwrightLog(text, start + 12151).phase, "stale");
  assert.equal(inspectBellwrightLog(text, start - 5 * 60 * 1000).phase, "stale");
  for (const invalid of [NaN, 0, -1, undefined, "2026-01-10", Infinity]) {
    assert.equal(inspectBellwrightLog(text, invalid).phase, "stale");
  }
  assert.equal(inspectBellwrightLog(text.replace("01.10-", "02.31-"), start).phase, "stale");
  assert.equal(inspectBellwrightLog(text.replace(stamp, ""), start).phase, "stale");
  assert.equal(inspectBellwrightLog(text + "Log file open, 01/11/26 10:00:00", start).phase, "stale");
  assert.equal(phase(menu.replace("Menu?", "MenuExtra?"), ...startup), "left-menu");
  assert.equal(phase("LogLoad: LoadMap: /Game/Mist/Maps/World", ...startup), "left-menu");
});

test("map travel disarms Continue even before the main menu is ready or after returning to it", () => {
  for (const transition of [
    leave, menu, "LogNet: Browse: /Game/Mist/Maps/World",
    "LogLoad: LoadMap: /Game/Mist/Maps/World",
    "LogGlobalStatus: UEngine::Browse Started Browse: /Game/Mist/Maps/World"
  ]) {
    assert.equal(phase(...startup, transition), "left-menu");
    assert.equal(phase(menu, transition, saves, advance, setup), "left-menu");
    assert.equal(phase(...startup, transition, ...startup), "left-menu");
  }
});

test("only a successful persistence event confirms loading, and exit takes precedence", () => {
  assert.equal(phase(...startup, leave, "LogPersistence: Failed to load save"), "left-menu");
  assert.deepEqual(inspectBellwrightLog(log(...startup, leave, loaded), start), {
    phase: "loaded", name: "Тест O'Brien", slot: "Quick"
  });
  assert.equal(phase(menu, exit), "closed");
  assert.equal(phase(...startup, leave, loaded, exit), "closed");
  assert.equal(phase(...startup, "LogExit: Exiting."), "closed");
  assert.equal(phase(...startup, "Log file closed, 01/10/26 18:02:23"), "closed");
});

async function snapshot(text, sizes = []) {
  const data = Buffer.from(text);
  let closed = false;
  let reads = 0;
  const fs = {
    async open(path, mode) {
      assert.equal(path, "test.log");
      assert.equal(mode, "r");
      return {
        async stat() { return { size: sizes.shift() ?? data.length }; },
        async read(buffer, offset, length, position) {
          reads++;
          assert.equal(position, 0);
          assert.equal(length, buffer.length);
          return { bytesRead: data.copy(buffer, offset) };
        },
        async close() { closed = true; }
      };
    }
  };
  const result = await readBellwrightLog({ fs, logPath: "test.log", startedAtMs: start });
  assert.equal(closed, true);
  return [result.phase, reads];
}

test("read-only snapshots are bounded and defer incomplete or changing log writes", async () => {
  const text = log(...startup);
  const size = Buffer.byteLength(text);
  assert.deepEqual(await snapshot(text), ["ready", 1]);
  assert.deepEqual(await snapshot(""), ["waiting", 0]);
  assert.deepEqual(await snapshot(text + "[2026."), ["waiting", 1]);
  assert.deepEqual(await snapshot(text, [size + 1]), ["waiting", 1]);
  assert.deepEqual(await snapshot(text, [size, size + 1]), ["waiting", 1]);
  assert.deepEqual(await snapshot(text, [size, size, size + 1]), ["waiting", 1]);
  assert.deepEqual(await snapshot(text, [8 * 1024 * 1024 + 1]), ["stale", 0]);
  const fs = { async open() { throw Object.assign(new Error("rotating"), { code: "ENOENT" }); } };
  assert.deepEqual(await readBellwrightLog({ fs, logPath: "test.log", startedAtMs: start }), { phase: "waiting" });
});

test("only the signed-in Steam profile's own save can arm a ready snapshot", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "bellwright-log-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const logPath = path.join(root, "Logs", "Bellwright.log");
  await fs.mkdir(path.dirname(logPath));
  const current = "76561198000000001";
  const other = "76561198000000002";
  const login = "LogMistEngagement: Login completed during engagement flow. " +
    "Success: 1, UserIndex: 0, UniqueNetId: " + current + ", Error: ";
  const eos = login.replace("Login completed", "EOS Login completed");
  const different = login.replace(current, other);
  const save = path.join(root, "SaveGames", current, "Player_quick.sav");
  const otherSave = path.join(root, "SaveGames", other, "Other_0.sav");
  await fs.mkdir(path.dirname(otherSave), { recursive: true });
  await fs.writeFile(otherSave, "exists");
  const read = async text => {
    await fs.writeFile(logPath, text);
    return readBellwrightLog({ fs, logPath, startedAtMs: start });
  };
  const ready = (...logins) => log(menu, ...logins, saves, advance, setup);
  const base = inspectBellwrightLog(ready(login), start);
  assert.equal(base.phase, "ready");
  assert.equal("profileReady" in base, false);
  assert.equal(JSON.stringify(base).includes(current), false);
  const unavailable = { ...base, profileReady: false };
  const available = { ...base, profileReady: true };
  assert.deepEqual(await read(ready(login)), unavailable);
  await fs.mkdir(path.dirname(save));
  await fs.writeFile(save, "");
  assert.deepEqual(await read(ready(login)), unavailable);
  await fs.writeFile(save, "exists");
  assert.deepEqual(await read(ready(login, eos)), available);
  assert.deepEqual(await read(log(different) + ready(login)), available);
  assert.deepEqual(await read(ready(login) + log(leave)), { phase: "left-menu" });
  assert.deepEqual(await read(log(menu, login)), inspectBellwrightLog(log(menu), start));

  for (const invalid of [
    ready(), ready(eos), ready("LogChat: " + login), log(login) + ready(),
    ready(login, different, login), ready(login) + log(different),
    ready(login.replace("Success: 1", "Success: 0")),
    ready(login.replace("UserIndex: 0", "UserIndex: 1")),
    ready(login.replace(current, "../" + current)), ready(login + "Login failed"),
    ready(login).replace(stamp + login, stamp.replace("18.00.10", "17.59.59") + login)
  ]) {
    assert.deepEqual(await read(invalid), unavailable);
  }
});
