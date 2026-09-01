const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const {
  WARHAMMER3_MOD_PACK_TYPE,
  readWarhammer3PackType,
  listLocalWarhammer3ModPacks
} = require("../warhammer3-local-packs");

function packHeader({ format = "PFH5", type = WARHAMMER3_MOD_PACK_TYPE } = {}) {
  const header = Buffer.alloc(28);
  header.write(format, 0, 4, "ascii");
  header.writeInt32LE(type, 4);
  return header;
}

async function withTempDirectory(callback) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "exone-wh3-local-packs-test-"));
  try {
    await callback(directory);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
}

test("local discovery finds Undead Diversity while excluding official and movie packs", async () => {
  await withTempDirectory(async (dataRoot) => {
    await Promise.all([
      fs.writeFile(path.join(dataRoot, "exone_undead_diversity.pack"), packHeader()),
      fs.writeFile(path.join(dataRoot, "data.pack"), packHeader({ type: 1 })),
      fs.writeFile(path.join(dataRoot, "always_loaded_movie.pack"), packHeader({ type: 4 })),
      fs.writeFile(path.join(dataRoot, "broken.pack"), Buffer.from("not a pack")),
      fs.writeFile(path.join(dataRoot, "notes.txt"), "ignore me")
    ]);

    assert.deepEqual(await listLocalWarhammer3ModPacks({ fs, dataRoot }), ["exone_undead_diversity.pack"]);
  });
});

test("pack type reader accepts PFH5 headers and ignores other formats", async () => {
  await withTempDirectory(async (dataRoot) => {
    const modPack = path.join(dataRoot, "mod.pack");
    const oldPack = path.join(dataRoot, "old.pack");
    await fs.writeFile(modPack, packHeader());
    await fs.writeFile(oldPack, packHeader({ format: "PFH4" }));

    assert.equal(await readWarhammer3PackType({ fs, packPath: modPack }), WARHAMMER3_MOD_PACK_TYPE);
    assert.equal(await readWarhammer3PackType({ fs, packPath: oldPack }), null);
  });
});
