/* HA Overwatch server: what went wrong with Overwatch itself, for the Daily Report (D-103).
 *
 * Counts, over the last day or two: lost connections to Home Assistant, times Overwatch did not run or stopped with an error,
 * things it could not do (save a file, turn off a siren), and how often each camera gave no picture. Kept in a file, because
 * a restart is just what it has to remember. report-problems.js decides what is worth telling.
 * createAppHealth() has no I/O, so scripts/test-report-problems.js can run it. */

const HOUR = 3600000, KEEP_MS = 48 * HOUR;
const TICK_MS = 5 * 60000;        // how often it writes down that it is running
const OFF_MS = 3 * TICK_MS;       // an update or a restart takes less, and is not a problem
const MAX_TIMES = 200;

/* deps: load() -> saved, save(data), now() */
function createAppHealth({ load = () => null, save = () => {}, now = Date.now } = {}) {
  // alive: when it last ran. off, away: [{ from, to }]; away also has ha: Home Assistant itself was not running.
  // notes: "kind|key" -> { kind, key, name, error, times: [ms] }. cameras: hour -> entity -> counts, see camera().
  const state = { alive: 0, off: [], away: [], notes: {}, cameras: {}, ...(load() || {}) };
  let lost = null;

  function tidy() {
    const from = now() - KEEP_MS;
    state.off = state.off.filter(x => x.to >= from);
    state.away = state.away.filter(x => x.to >= from);
    for (const [id, n] of Object.entries(state.notes)) { n.times = n.times.filter(t => t >= from).slice(-MAX_TIMES); if (!n.times.length) delete state.notes[id]; }
    for (const hour of Object.keys(state.cameras)) if (Number(hour) + HOUR < from) delete state.cameras[hour];
  }

  return {
    started() { if (state.alive && now() - state.alive > OFF_MS) state.off.push({ from: state.alive, to: now() }); this.tick(); },
    tick() { state.alive = now(); tidy(); save(state); },

    disconnected() { lost ||= { from: now(), ha: false }; },
    haStarting() { if (lost) lost.ha = true; },
    connected() { if (lost) state.away.push({ ...lost, to: now() }); lost = null; },

    // Not saved at once: a file that cannot be saved is one of the things it is told.
    note(kind, key, { name = "", error = "" } = {}) {
      const n = (state.notes[`${kind}|${key}`] ||= { kind, key, times: [] });
      Object.assign(n, { name, error: String(error).slice(0, 300) });
      n.times.push(now());
    },
    // It has worked since, so there is nothing left to do.
    clear(kind, key) { delete state.notes[`${kind}|${key}`]; },

    // forReport: the picture was for a report or an alert, not for a dashboard.
    camera(entity, error, forReport = false) {
      const hour = (state.cameras[Math.floor(now() / HOUR) * HOUR] ||= {});
      const c = (hour[entity] ||= { asked: 0, failed: 0, report_asked: 0, report_failed: 0, error: "" });
      c[forReport ? "report_asked" : "asked"]++;
      if (error) { c[forReport ? "report_failed" : "failed"]++; c.error = String(error).slice(0, 200); }
    },

    since(from) {
      const cameras = {};
      for (const [hour, all] of Object.entries(state.cameras)) if (Number(hour) + HOUR > from) for (const [entity, c] of Object.entries(all)) {
        const sum = (cameras[entity] ||= { asked: 0, failed: 0, report_asked: 0, report_failed: 0, error: "" });
        for (const k of ["asked", "failed", "report_asked", "report_failed"]) sum[k] += c[k];
        sum.error = c.error || sum.error;
      }
      return {
        off: state.off.filter(x => x.to >= from), away: state.away.filter(x => x.to >= from), cameras,
        notes: Object.values(state.notes).map(n => ({ ...n, times: n.times.filter(t => t >= from) })).filter(n => n.times.length),
      };
    },
  };
}

module.exports = { createAppHealth, TICK_MS };
