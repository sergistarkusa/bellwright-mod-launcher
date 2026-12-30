const path = require("node:path");

const STEAM_PROFILE = /^\d{17}$/;
const SAVE_SLOT = /^.+_(?:\d+|quick|auto(?:_today|_yesterday)?)\.sav$/i;

async function readDirectory(fs, directory) {
  try {
    return await fs.readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

async function profileSave(fs, folder) {
  let candidate = null;
  for (const entry of await readDirectory(fs, folder)) {
    if (!entry.isFile() || !SAVE_SLOT.test(entry.name)) continue;
    const file = path.join(folder, entry.name);
    let stats;
    try {
      stats = await fs.lstat(file);
    } catch (error) {
      if (error.code === "ENOENT") continue;
      throw error;
    }
    if (!stats.isFile() || !stats.size || !Number.isFinite(stats.mtimeMs)) continue;
    if (
      !candidate ||
      stats.mtimeMs > candidate.mtimeMs ||
      (stats.mtimeMs === candidate.mtimeMs && entry.name < candidate.name)
    ) {
      candidate = { name: entry.name, path: file, mtimeMs: stats.mtimeMs };
    }
  }
  return candidate;
}

// Never use another profile's preview to authorize Continue. Do not forward
// filesystem errors here because the failing path can identify the player.
async function hasBellwrightProfileSave({ fs, savedRoot, profileId }) {
  if (!savedRoot || typeof profileId !== "string" || !STEAM_PROFILE.test(profileId)) return false;
  try {
    const folder = path.join(savedRoot, "SaveGames", profileId);
    if (!(await fs.lstat(folder)).isDirectory()) return false;
    return Boolean(await profileSave(fs, folder));
  } catch {
    return false;
  }
}

// Preview only. Bellwright's own Continue action selects and validates the save.
async function findLatestBellwrightSave({ fs, savedRoot }) {
  if (!savedRoot) return null;
  const root = path.join(savedRoot, "SaveGames");
  let singleProfileSave = null;
  for (const profile of await readDirectory(fs, root)) {
    if (!profile.isDirectory() || !STEAM_PROFILE.test(profile.name)) continue;
    const candidate = await profileSave(fs, path.join(root, profile.name));
    if (!candidate) continue;
    if (singleProfileSave) return { name: "Bellwright’s current profile", ambiguous: true };
    singleProfileSave = candidate;
  }
  return singleProfileSave;
}

module.exports = { findLatestBellwrightSave, hasBellwrightProfileSave };
