/* HA Overwatch: read Home Assistant's automations file(s) from disk.
 *
 * Home Assistant keeps UI-managed automations in /config/automations.yaml
 * (or one file per automation in /config/automations/). Its REST endpoint
 * /api/config/automation/config/<id> re-reads and parses that whole file on
 * every call, so fetching each automation separately costs one full parse in
 * HA per automation. Parsing the file once here returns the same objects.
 *
 * The parsed result is cached against each file's size and modified time,
 * so opening the Automation Editor again re-parses only after HA has written
 * the file (a save, delete or edit in HA itself).
 *
 * HA-specific YAML tags (!secret, !include, !input ...) are read as plain
 * strings: Overwatch never writes them, and automations that use them are
 * only listed, never rewritten, from this data.
 */
"use strict";

const fs = require("fs");
const path = require("path");
const YAML = require("yaml");

const HA_TAGS = [
  "!secret", "!include", "!include_dir_list", "!include_dir_named",
  "!include_dir_merge_list", "!include_dir_merge_named", "!env_var", "!input",
].map(tag => ({ tag, resolve: str => str }));

function parseYaml(text) {
  return YAML.parse(text, { customTags: HA_TAGS, uniqueKeys: false, maxAliasCount: -1 });
}

// Returns the list of automation files to read, in HA's order of preference:
// automations.yaml if it exists, otherwise every .yaml file in automations/.
function automationFiles(configDir) {
  const single = path.join(configDir, "automations.yaml");
  try { if (fs.statSync(single).isFile()) return [single]; } catch {}
  const dir = path.join(configDir, "automations");
  try {
    return fs.readdirSync(dir)
      .filter(f => f.endsWith(".yaml") || f.endsWith(".yml"))
      .sort()
      .map(f => path.join(dir, f));
  } catch { return []; }
}

function createAutomationsFileReader({ parseBlocks } = {}) {
  // key: file path -> { sig, automations }
  const cache = new Map();

  function readFile(file) {
    let st;
    try { st = fs.statSync(file); } catch { cache.delete(file); return null; }
    const sig = `${st.size}:${st.mtimeMs}`;
    const hit = cache.get(file);
    if (hit && hit.sig === sig) return hit.automations;

    const raw = fs.readFileSync(file, "utf8");
    let automations = null;
    try {
      const doc = parseYaml(raw);
      if (Array.isArray(doc)) automations = doc;
      else if (doc && typeof doc === "object") automations = [doc];
      else automations = [];
    } catch (e) {
      // One bad entry should not hide the rest: parse block by block and
      // keep the old shallow result (no triggers or actions) for blocks
      // that still fail, so the caller can fetch those from HA instead.
      console.warn(`[OW-Auto] ${path.basename(file)}: full YAML parse failed (${e.message}); parsing per automation`);
      automations = (parseBlocks ? parseBlocks(raw) : []).map(block => {
        try {
          const one = parseYaml(block._raw_yaml);
          const obj = Array.isArray(one) ? one[0] : one;
          return obj && typeof obj === "object" ? obj : block;
        } catch { return block; }
      });
    }
    automations = automations.filter(a => a && typeof a === "object");
    cache.set(file, { sig, automations });
    return automations;
  }

  // Returns { automations, files } or null when no automation file exists.
  // Each automation is the object HA stores (id, alias, description,
  // triggers, conditions, actions, variables ...), shared with the cache:
  // callers must copy before changing it.
  function read(configDir) {
    const files = automationFiles(configDir);
    if (!files.length) return null;
    const automations = [];
    let readAny = false;
    for (const file of files) {
      try {
        const list = readFile(file);
        if (list) { automations.push(...list); readAny = true; }
      } catch (e) { console.warn(`[OW-Auto] could not read ${file}: ${e.message}`); }
    }
    return readAny ? { automations, files } : null;
  }

  return { read };
}

module.exports = { createAutomationsFileReader, automationFiles };
