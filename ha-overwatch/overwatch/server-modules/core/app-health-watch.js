/* HA Overwatch server: keeps app-health.js running (D-103). Loaded first of the server's parts, so that the others can tell it
 * what went wrong. Names shared with other parts are on S (see README.md in this folder). */
const S = require("./shared");
const { jsonFile } = require("./json-file");
const { createAppHealth, TICK_MS } = require("./app-health");

S.appHealth = createAppHealth(jsonFile("app_health.json"));
S.noteProblem = (kind, key, info) => S.appHealth.note(kind, key, info);
S.problemSolved = (kind, key) => S.appHealth.clear(kind, key);

if (!process.env.OW_NO_TIMERS) {
  S.appHealth.started();
  setInterval(() => S.appHealth.tick(), TICK_MS).unref?.();
  // Only looks: Node still prints the error and stops, as it did.
  process.on("uncaughtExceptionMonitor", e => { S.noteProblem("crash", "server", { error: e?.message || e }); S.appHealth.tick(); });
}
