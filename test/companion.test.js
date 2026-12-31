const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");

const id = "3760727965";
const name = "BellwrightModLauncherCompanion";
const creator = "76561198258856166";

// Exercise real discovery, toggles, Workshop reconciliation and load-order I/O.
// Stub Electron and host discovery so these tests cannot touch a Steam library.
async function isolated(t, encoding = "utf8") {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "exone-companion-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const paths = { gameInstalled: true, gameRoot: root };
  for (const key of ["modsRoot", "disabledRoot", "legacyDisabledRoot", "legacyRuntimeDisabledRoot", "workshopRoot"]) {
    paths[key] = path.join(root, key);
  }
  paths.workshopDisabledRoot = path.join(paths.workshopRoot, "_disabled_by_bellwright_launcher");
  const folder = path.join(paths.workshopRoot, id);
  const file = path.join(folder, "modinfo.json");
  await fs.mkdir(folder, { recursive: true });
  const json = JSON.stringify({ title: "Companion", folderName: name, steamId: Number(id), gameVersion: 6,
    creator: "OWNER", active: false, nested: { active: true, id: "OWNER" } }).replaceAll('"OWNER"', creator);
  await fs.writeFile(file, (encoding === "utf16le" ? "\uFEFF" : "") + json, encoding);
  const main = path.resolve(__dirname, "../main.js");
  const load = createRequire(main);
  const app = { getPath: () => root, setPath() {}, setName() {}, setAppUserModelId() {}, on() {},
    requestSingleInstanceLock: () => true, whenReady: () => ({ then() {} }) };
  const electron = { app, ipcMain: { handle() {}, on() {} } };
  const context = vm.createContext({
    require: key => key === "electron" ? electron : load(key),
    __dirname: path.dirname(main), process: { env: { LOCALAPPDATA: root }, platform: "win32" },
    Buffer, console
  });
  vm.runInContext(await fs.readFile(main, "utf8"), context);
  Object.assign(context, { getInstallPaths: async () => paths, getGameRunning: async () => false,
    resolveWorkshopDetails: async () => ({}) });
  return { context, file, paths, folder };
}

test("a fresh Companion subscription stays out of auto-load until explicitly enabled", async t => {
  const { context, file, folder } = await isolated(t);
  const before = await fs.readFile(file, "utf8");
  const [off] = (await context.getBellwrightState()).mods;
  assert.equal(off.status, "disabled");
  assert.equal(off.isCompanion, true);
  assert.equal((await context.readModLoadOrder()).length, 0);
  assert.notEqual(off.path, folder);
  await assert.rejects(fs.access(file), { code: "ENOENT" });
  assert.equal(await fs.readFile(path.join(off.path, "modinfo.json"), "utf8"), before);
  const [on] = (await context.enableMod(off)).mods;
  assert.equal(on.status, "active");
  assert.equal(on.path, folder);
  assert.equal((await context.readModLoadOrder())[0].name, name);
  const [again] = (await context.disableMod(on)).mods;
  assert.equal(again.status, "disabled");
  assert.equal(again.path, off.path);
  assert.equal((await context.readModLoadOrder()).length, 0);
  const result = await fs.readFile(path.join(again.path, "modinfo.json"), "utf8");
  assert.equal(result.split(creator).length, 3);
  assert.equal(JSON.parse(result).nested.active, true);
});

test("an earlier disabled Companion gets the updated files without being re-enabled", async t => {
  const { context, paths } = await isolated(t);
  const old = path.join(paths.workshopDisabledRoot, id);
  await fs.mkdir(old, { recursive: true });
  await fs.writeFile(path.join(old, "modinfo.json"), '{"gameVersion":5,"active":false}');
  const { mods } = await context.getBellwrightState();
  assert.equal(mods.length, 1);
  assert.equal(mods[0].gameVersion, 6);
  assert.equal(mods[0].status, "disabled");
  assert.equal((await context.enableMod(mods[0])).mods[0].status, "active");
});

test("other items and local copies do not use Companion auto-load handling", async t => {
  const { context, file, paths, folder } = await isolated(t);
  await fs.mkdir(paths.modsRoot, { recursive: true });
  await fs.cp(folder, path.join(paths.modsRoot, id), { recursive: true });
  await fs.cp(folder, path.join(paths.workshopRoot, "1234567890"), { recursive: true });
  await fs.writeFile(file, '{"active":false,"folderName":"AnotherMod","steamId":3760727965}');
  const { mods } = await context.getBellwrightState();
  assert.equal(mods.length, 3);
  assert.ok(mods.every(m => !m.isCompanion && m.status === "active"));
  assert.equal(JSON.parse(await fs.readFile(file, "utf8")).active, false);
});

test("do not move a Companion during a game or disable an explicit active selection", async t => {
  const { context, file, folder } = await isolated(t);
  context.getGameRunning = async () => true;
  await context.getBellwrightState();
  assert.equal(JSON.parse(await fs.readFile(file, "utf8")).active, false);
  context.getGameRunning = async () => false;
  await context.setModActiveFlag(folder, true);
  assert.equal((await context.getBellwrightState()).mods[0].status, "active");
  assert.equal(JSON.parse(await fs.readFile(file, "utf8")).active, true);
});

test("UTF-16 metadata retains numeric creator and nested IDs when toggled", async t => {
  const { context, folder, file } = await isolated(t, "utf16le");
  await context.setModActiveFlag(folder, true);
  const text = await fs.readFile(file, "utf8");
  assert.equal(text.split(creator).length, 3);
  assert.equal(JSON.parse(text).active, true);
  assert.ok(text.includes('"creator": ' + creator));
});
