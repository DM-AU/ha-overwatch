/* HA Overwatch server: keeps the history of alarms and reports on disk (D-092). Knows nothing of alarms or Home Assistant, so
 * scripts/test-history.js can run it. history.js decides what goes in.
 *
 * One small list for each month, <dir>/2026-12.json, and one file for each entry with everything about it, <dir>/2026-12/<id>.json,
 * so that a change never rewrites much and a list opens fast. An entry's id is "<kind>-<ms>" with an optional "-<more>": the
 * time in it says which month it is in. */
const fs = require("fs");
const path = require("path");

const ID = /^[a-z]+-\d{12,14}(-[a-z0-9]+)?$/;
const monthOf = id => new Date(Number(id.split("-")[1])).toISOString().slice(0, 7);

function createHistoryStore({ dir, log = console.error }) {
  const listFile = month => path.join(dir, `${month}.json`);
  const detailFile = id => path.join(dir, monthOf(id), `${id}.json`);
  const lists = new Map();   // month -> { id: entry }, for the months that were changed since the start
  const parse = file => {
    try { return JSON.parse(fs.readFileSync(file, "utf8")); }
    catch (e) { if (e.code !== "ENOENT") log(`[HA-Overwatch] ${file} could not be read: ${e.message}`); return null; }
  };
  const replace = (file, data) => {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(`${file}.tmp`, JSON.stringify(data));
      fs.renameSync(`${file}.tmp`, file);
    } catch (e) { log(`[HA-Overwatch] ${file} could not be saved: ${e.message}`); }
  };
  const read = month => lists.get(month) || parse(listFile(month)) || {};
  function months() {
    try { return fs.readdirSync(dir).map(f => /^(\d{4}-\d{2})\.json$/.exec(f)?.[1]).filter(Boolean).sort().reverse(); }
    catch { return []; }
  }

  function get(id) { return ID.test(id) ? read(monthOf(id))[id] || null : null; }
  // Adds an entry, or changes the given fields of one. detail: everything about it, when that is new too.
  function put(id, fields, detail) {
    if (!ID.test(id)) throw new Error(`${id} is not a history id`);
    const month = monthOf(id), list = read(month);
    if (detail) replace(detailFile(id), detail);
    list[id] = { sent: [], ...list[id], ...fields, id };
    lists.clear();   // only the month in use stays in memory
    lists.set(month, list);
    replace(listFile(month), list);
    return list[id];
  }
  // Several at once, so that a month is written once. changes: a Map of id to fields.
  function change(changes) {
    for (const month of new Set([...changes.keys()].filter(get).map(monthOf))) {
      const list = read(month);
      for (const [id, fields] of changes) if (monthOf(id) === month && list[id]) list[id] = { ...list[id], ...fields, id };
      lists.clear();
      lists.set(month, list);
      replace(listFile(month), list);
    }
  }
  function remove(id) {
    if (!get(id)) return;
    const month = monthOf(id), list = read(month);
    delete list[id];
    lists.clear();
    lists.set(month, list);
    replace(listFile(month), list);
    fs.rmSync(detailFile(id), { force: true });
  }
  const detail = id => (ID.test(id) ? parse(detailFile(id)) : null);

  /* Newest first. fits(entry): which ones; before: only older than this. after: only
   * newer. Returns { entries, more: there are older ones }. */
  function find({ fits = () => true, before = Infinity, after = 0, limit = 50 } = {}) {
    const found = [];
    for (const month of months()) {
      if (found.length > limit || month < new Date(after).toISOString().slice(0, 7)) break;
      found.push(...Object.values(read(month)).filter(e => e.at < before && e.at >= after && fits(e)));
    }
    found.sort((a, b) => b.at - a.at);
    return { entries: found.slice(0, limit), more: found.length > limit };
  }

  // Deletes the months that ended before `ms`.
  function forgetBefore(ms) {
    const first = new Date(ms).toISOString().slice(0, 7);
    for (const month of months().filter(m => m < first)) {
      lists.delete(month);
      fs.rmSync(listFile(month), { force: true });
      fs.rmSync(path.join(dir, month), { recursive: true, force: true });
    }
  }

  return { get, put, change, remove, detail, find, forgetBefore, exists: () => fs.existsSync(dir) };
}

module.exports = { createHistoryStore };
