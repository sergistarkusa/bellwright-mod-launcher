const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { findLatestBellwrightSave, hasBellwrightProfileSave } = require("../bellwright-saves");

async function fixture(t) {
  const savedRoot = await fs.mkdtemp(path.join(os.tmpdir(), "bellwright-saves-"));
  t.after(() => fs.rm(savedRoot, { recursive: true, force: true }));
  const root = path.join(savedRoot, "SaveGames");
  const profile = path.join(root, "76561198000000001");
  const other = path.join(root, "76561198000000002");
  const find = () => findLatestBellwrightSave({ fs, savedRoot });
  return { root, profile, other, find };
}

test("Bellwright save discovery never creates missing save folders", async (t) => {
  const { root, find } = await fixture(t);
  assert.equal(await find(), null);
  await assert.rejects(fs.stat(root), { code: "ENOENT" });
});

test("Bellwright ignores backups, settings, empty files and unrelated directories", async (t) => {
  const { root, profile, find } = await fixture(t);
  const nested = path.join(profile, "folder_auto.sav");
  const backup = path.join(root, "backup");
  await fs.mkdir(nested, { recursive: true });
  await fs.mkdir(backup);
  for (const dir of [root, nested, backup]) {
    await fs.writeFile(path.join(dir, "Player_auto.sav"), "ignored");
  }
  for (const name of ["Player_0.sav_backup0", "EnhancedInputUserSettings.sav", "notes.sav"]) {
    await fs.writeFile(path.join(profile, name), "ignored");
  }
  await fs.writeFile(path.join(profile, "Player_quick.sav"), "");
  assert.equal(await find(), null);
});

test("Bellwright previews the newest slot by mtime with a stable tie break", async (t) => {
  const { profile, other, find } = await fixture(t);
  await fs.mkdir(profile, { recursive: true });
  await fs.mkdir(other);
  await fs.writeFile(path.join(other, "Test_auto.sav_backup0"), "ignored");
  let time = 1700000000;
  for (const slot of ["auto_yesterday", "auto_today", "auto", "quick", "10"]) {
    const name = "Сергей I_" + slot + ".SAV";
    const file = path.join(profile, name);
    await fs.writeFile(file, "preview");
    time += 10;
    await fs.utimes(file, time, time);
    assert.deepEqual(await find(), { name, path: file, mtimeMs: time * 1000 });
  }
  const tied = path.join(profile, "Alex_0.sav");
  await fs.writeFile(tied, "preview");
  await fs.utimes(tied, time, time);
  assert.equal((await find()).path, tied);
});

test("Bellwright never guesses the active Steam account from multiple profiles", async (t) => {
  const { profile, other, find } = await fixture(t);
  for (const dir of [profile, other]) {
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, "Player_auto.sav"), "preview");
  }
  assert.deepEqual(await find(), { name: "Bellwright’s current profile", ambiguous: true });
});

test("profile guard rejects backups, redirected folders and inaccessible saves without exposing a path", async (t) => {
  const { root, profile, other } = await fixture(t);
  const savedRoot = path.dirname(root);
  const profileId = path.basename(profile);
  const check = (io = fs) => hasBellwrightProfileSave({ fs: io, savedRoot, profileId });
  await fs.mkdir(profile, { recursive: true });
  for (const name of ["Test_auto.sav_backup0", "EnhancedInputUserSettings.sav", "Other.sav"]) {
    await fs.writeFile(path.join(profile, name), "ignored");
  }
  assert.equal(await check(), false);
  await fs.writeFile(path.join(profile, "Test_auto.sav"), "exists");
  assert.equal(await check(), true);
  assert.equal(await check({ async lstat() { throw new Error(profile); } }), false);
  await fs.symlink(profile, other, "junction");
  assert.equal(await hasBellwrightProfileSave({ fs, savedRoot, profileId: path.basename(other) }), false);
});
