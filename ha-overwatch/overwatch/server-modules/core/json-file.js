/* HA Overwatch server: a small JSON file in the data folder's config/, read once and replaced whole on every save. */
const fs   = require("fs");
const path = require("path");
const S = require("./shared");

// mode: file permissions, for a file that only the server should read.
function jsonFile(name, mode) {
  const file = () => path.join(S.DATA_DIR, "config", name);
  return {
    load() {
      try { return JSON.parse(fs.readFileSync(file(), "utf8")); }
      catch (e) {
        if (e.code !== "ENOENT") console.error(`[HA-Overwatch] ${name} could not be read:`, e.message);
        return null;
      }
    },
    save(data) {
      try {
        fs.mkdirSync(path.dirname(file()), { recursive: true });
        fs.writeFileSync(file() + ".tmp", JSON.stringify(data, null, 2), { encoding: "utf8", mode });
        fs.renameSync(file() + ".tmp", file());
      } catch (e) { console.error(`[HA-Overwatch] ${name} could not be saved:`, e.message); S.noteProblem?.("save", "file", { error: `${name}: ${e.message}` }); }
    },
  };
}

module.exports = { jsonFile };
