const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

// These are the only disk reads. The main process and Continue coordinator run
// with in-memory dependencies and no host require, process, timers or Electron.
const source = name => readFileSync(path.join(__dirname, "..", name), "utf8");
const main = source("main.js");
const coordinator = source("bellwright-continue.js");
const registry = source("game-registry.js");
const steamUrl = "steam://rungameid/1812450";
const executable = "X:\\demo\\BellwrightGame-Win64-Shipping.exe";

function launcher(options = {}) {
  const handlers = new Map();
  const actions = [];
  const statuses = [];
  const configReads = [];
  const mods = [
    { status: "active", title: "Example", nativeRuntime: { identity: "local:demo", actualHash: "abc", payload: "demo.dll" } },
    { status: "active", nativeRuntime: { id: "verified", verified: true } },
    { status: "active", nativeRuntime: { identity: "trusted", approved: true } },
    { status: "disabled", nativeRuntime: { identity: "disabled" } },
    { status: "active", path: "X:\\demo\\asset", launcherSettings: {
      groups: [{ id: "speed", selectedOption: "full", inSync: false }]
    } }
  ];
  const electron = {
    app: {
      getPath: () => "X:\\app", setPath() {}, setName() {}, setAppUserModelId() {},
      requestSingleInstanceLock: () => true, on() {},
      // Deliberately never fire startup, cleanup, or process watchers.
      whenReady: () => ({ then() {} })
    },
    ipcMain: { handle: (name, fn) => handlers.set(name, fn), on() {} },
    dialog: {
      async showMessageBox(_window, config) {
        actions.push(config.title);
        return { response: options.approval ?? 1 };
      }
    },
    shell: {
      async openExternal(url) {
        actions.push(url);
        if (options.steamFailure) throw new Error("Steam offline");
      }
    }
  };
  const modules = new Map([
    ["electron", electron], ["path", path.win32], ["node:path", path.win32],
    ["fs/promises", {
      async access(file) {
        assert.equal(file, "X:\\launcher\\runtime\\BellwrightMenu.exe");
        if (options.missingHelper) throw new Error("Missing helper");
      },
      async readFile(file) {
        configReads.push(file);
        assert.equal(file, "X:\\local\\Bellwright\\Saved\\Config\\Windows\\GameUserSettings.ini");
        if (options.config instanceof Error) throw options.config;
        return options.config;
      }
    }],
    ["./variant-settings", {
      async applyVariantOption(folder, group, selected) { actions.push([folder, group, selected]); }
    }]
  ]);
  const fakeRequire = name => modules.get(name) ?? Object.freeze({});
  for (const [name, code] of [["./game-registry", registry], ["./bellwright-continue", coordinator]]) {
    const module = { exports: {} };
    vm.runInNewContext(code, { module, require: fakeRequire }, { filename: name });
    modules.set(name, module.exports);
  }
  const context = vm.createContext({
    require: fakeRequire, __dirname: "X:\\launcher",
    process: { platform: "win32", env: { LOCALAPPDATA: "X:\\local", "ProgramFiles(x86)": "X:\\apps" } },
    mockWindow: {
      isDestroyed: () => false,
      webContents: {
        send(channel, status) {
          assert.equal(channel, "mods:bellwrightContinueStatus");
          statuses.push(status);
          actions.push(status.pending ? "armed" : "disarmed");
        }
      }
    },
    mockRuntime: {
      async approveNativeMod(...args) {
        actions.push(args);
        if (options.runningAfterApproval) options.running = true;
      }
    }
  });
  vm.runInContext(main, context, { filename: "main.js" });
  // Retain the registered handlers, variant selection, launch lock, native
  // approval dialog, Steam dispatch and coordinator, replacing only discovery.
  Object.assign(context, {
    getInstallPaths: async () => ({ gameInstalled: true, gameExecutablePath: executable }),
    getGameRunning: async () => Boolean(options.running),
    getBellwrightState: async () => ({ mods, latestSave: options.noSave ? null : { name: "Demo_auto.sav" } }),
    getWarhammer3State: async game => ({ game })
  });
  vm.runInContext("mainWindow = mockWindow; nativeRuntimeManager = mockRuntime;", context);
  return {
    actions, statuses, configReads,
    request: () => vm.runInContext("bellwrightContinue.request", context),
    launch: () => handlers.get("mods:launchGame")(),
    resume: () => handlers.get("mods:continueGame")(),
    switchGame: () => handlers.get("games:select")({}, "warhammer3")
  };
}

const preparation = [
  ["X:\\demo\\asset", "speed", "full"],
  "Community Native mod",
  ["local:demo", "version", "abc"]
];

test("ordinary Bellwright Launch keeps variants and native approvals without arming Continue", async () => {
  const app = launcher({ noSave: true, missingHelper: true });
  assert.equal(await app.launch(), true);
  assert.deepEqual(app.actions, [...preparation, steamUrl]);
  assert.equal(app.request(), null);
  await assert.rejects(app.resume(), /already starting/);
});

test("Continue prepares the same mods, arms once, then uses the regular Steam URL", async () => {
  const app = launcher();
  const first = app.resume();
  await assert.rejects(app.resume(), /already starting/);
  const result = await first;
  assert.equal(result.launched, true);
  assert.equal(result.gameId, "bellwright");
  assert.equal(result.directResume, false);
  assert.deepEqual(app.actions, [...preparation, "armed", steamUrl]);
  assert.equal(app.request().language, "auto");
  assert.equal(app.request().executable, executable);
  assert.deepEqual([...app.request().expectedMods], ["local:demo", "verified", "trusted"]);
  await assert.rejects(app.launch(), /already starting/);
  await assert.rejects(app.resume(), /already starting/);
  assert.equal(app.actions.filter(action => action === steamUrl).length, 1);
  await app.switchGame();
  assert.equal(app.request(), null);
  assert.deepEqual(app.statuses.map(s => s.pending), [true, false]);
});

for (const [label, config] of [
  ["a Japanese menu", "[Internationalization]\r\nCulture=ja-JP\r\nLastGameLanguage=japanese\r\n"],
  ["unreadable game settings", Object.assign(new Error("Access denied"), { code: "EACCES" })]
]) {
  test("Continue uses visual detection without reading settings for " + label, async () => {
    const app = launcher({ config });
    assert.equal((await app.resume()).launched, true);
    assert.equal(app.request().language, "auto");
    assert.deepEqual(app.configReads, []);
    assert.deepEqual(app.actions, [...preparation, "armed", steamUrl]);
  });
}

for (const [reason, options, error] of [
  ["no save", { noSave: true }, /No Bellwright saves/],
  ["missing helper", { missingHelper: true }, /helper is missing/],
  ["already running", { running: true }, /already running/],
  ["game started during native approval", { runningAfterApproval: true }, /already running/],
  ["native approval cancelled", { approval: 0 }, /activation was cancelled/]
]) {
  test("Continue never arms or opens Steam when " + reason, async () => {
    const app = launcher(options);
    await assert.rejects(app.resume(), error);
    assert.equal(app.request(), null);
    assert.deepEqual(app.statuses, []);
    assert.equal(app.actions.includes(steamUrl), false);
    if (options.approval === 0) assert.deepEqual(app.actions, preparation.slice(0, 2));
  });
}

test("failed Steam dispatch disarms Continue, informs the renderer and allows a retry", async () => {
  const options = { steamFailure: true };
  const app = launcher(options);
  await assert.rejects(app.resume(), /Steam offline/);
  assert.equal(app.request(), null);
  assert.deepEqual(app.actions, [...preparation, "armed", steamUrl, "disarmed"]);
  assert.equal(app.statuses.at(-1).error, true);
  options.steamFailure = false;
  assert.equal((await app.resume()).launched, true);
  assert.deepEqual(app.statuses.map(s => s.pending), [true, false, true]);
});
