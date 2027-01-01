/* HA Overwatch server: how long the detections in some zones lasted lately, from Home Assistant's history, so that someone who
 * chooses how long a detection must last (D-127) can see what that would have let through. The editor does the counting
 * (features/alarms/ow-alarm-times-editor.js). Needs S._haApiRequest; spans() is pure, tested by scripts/test-alarm-lasting.js. */
const S = require("./shared");

const DAYS = 3, MAX_SENSORS = 200, PER_REQUEST = 40, KEEP = 200;

// histories: for each sensor its [{ at, on }] in order. Returns when any of them was on, as [[from, to]] in ms, the latest `KEEP`.
function spans(histories, until) {
  const all = histories.flatMap(h => h.flatMap((x, i) => (x.on ? [[x.at, h[i + 1]?.at ?? until]] : []))).sort((a, b) => a[0] - b[0]), out = [];
  for (const [from, to] of all) {
    const last = out[out.length - 1];
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else out.push([from, to]);
  }
  return out.slice(-KEEP);
}

// Returns { days, found: [{ zone, type, spans }] } for the zones with these ids.
async function detectionLengths(zoneIds) {
  const until = Date.now(), from = until - DAYS * 86400000, kindOf = new Map(), zones = S.loadZones().filter(z => zoneIds.includes(z.id));
  const sensors = zones.map(z => ({ zone: z.id, ids: S.zoneSensorKinds(z) }));
  for (const { ids } of sensors) for (const [id, type] of ids) kindOf.set(id, type);
  const ask = [...kindOf.keys()].slice(0, MAX_SENSORS), history = new Map();
  for (let i = 0; i < ask.length; i += PER_REQUEST) {
    const some = ask.slice(i, i + PER_REQUEST);
    const r = await S._haApiRequest("GET", `/api/history/period/${encodeURIComponent(new Date(from).toISOString())}?filter_entity_id=${some.map(encodeURIComponent).join(",")}&end_time=${encodeURIComponent(new Date(until).toISOString())}&minimal_response&no_attributes`);
    if (r.status !== 200) throw new Error(`Home Assistant answered ${r.status}`);
    for (const list of JSON.parse(r.body)) {
      if (list[0]?.entity_id) history.set(list[0].entity_id, list.map(x => ({ at: Date.parse(x.last_changed), on: S.isTriggeredStateValue(x.state) })));
    }
  }
  const found = sensors.flatMap(({ zone, ids }) => [...new Set(ids.map(x => x[1]))].map(type =>
    ({ zone, type, spans: spans(ids.filter(x => x[1] === type).map(([id]) => history.get(id) || []), until) })));
  return { days: DAYS, found: found.filter(f => f.spans.length) };
}

module.exports = { spans, detectionLengths };
