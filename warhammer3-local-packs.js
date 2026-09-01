const path = require("node:path");

const PACK_HEADER_SIZE = 8;
const WARHAMMER3_MOD_PACK_TYPE = 3;

async function readWarhammer3PackType({ fs, packPath }) {
  const fileHandle = await fs.open(packPath, "r");
  try {
    const header = Buffer.alloc(PACK_HEADER_SIZE);
    const { bytesRead } = await fileHandle.read(header, 0, header.length, 0);
    if (bytesRead !== PACK_HEADER_SIZE) {
      return null;
    }
    if (header.toString("ascii", 0, 4) !== "PFH5") {
      return null;
    }
    return header.readInt32LE(4);
  } finally {
    await fileHandle.close();
  }
}

async function listLocalWarhammer3ModPacks({ fs, dataRoot }) {
  const entries = await fs.readdir(dataRoot, { withFileTypes: true }).catch((error) => {
    if (error?.code === "ENOENT") {
      return [];
    }
    throw error;
  });
  const candidates = entries
    .filter((entry) => entry.isFile() && /\.pack$/i.test(entry.name))
    .map((entry) => entry.name)
    .sort((left, right) => left.localeCompare(right, undefined, { sensitivity: "base" }));
  const modPacks = [];

  for (const packName of candidates) {
    const packPath = path.join(dataRoot, packName);
    const packType = await readWarhammer3PackType({ fs, packPath }).catch(() => null);
    if (packType === WARHAMMER3_MOD_PACK_TYPE) {
      modPacks.push(packName);
    }
  }

  return modPacks;
}

module.exports = {
  WARHAMMER3_MOD_PACK_TYPE,
  readWarhammer3PackType,
  listLocalWarhammer3ModPacks
};
