/* HA Overwatch: one camera that Home Assistant has from several integrations, shown and counted as one (D-091).
 * Used by the dashboard and the server. No I/O. Tests: scripts/test-camera-merges.js.
 *
 * A merge, as config/camera_merges.json has it and server-modules/core/camera-merges.js makes it:
 *   { id, name,
 *     views:   [{ camera, label, backup }]  what is shown. More than one for a camera with two lenses. backup: takes over while it is offline
 *     cameras: { camera entity: index of its view }   every camera of every copy
 *     sensors: [{ key, label, ids }]        the same detection from each copy, on while any copy's is
 *     source:  "both", or the integration whose detections count; the others then only count while it is offline
 *     video, copies: [{ device, name, platform, source, camera, used }] }
 * A zone lists the views and all used detections, so its own lists still say everything it uses. */
const OW_CameraMerges = (merges, stateOf) => {
  const sensors = new Map(), cameras = new Map(), devices = new Map();
  for (const merge of merges || []) {
    for (const group of merge.sensors || []) for (const id of group.ids) sensors.set(id, { merge, group });
    for (const [id, view] of Object.entries(merge.cameras || {})) cameras.set(id, { merge, index: view, view: merge.views[view] || merge.views[0] });
    for (const copy of merge.copies || []) devices.set(copy.device, merge);
  }
  const works = id => { const st = stateOf(id); return !!st && String(st.state).toLowerCase() !== 'unavailable'; };
  // Home Assistant's camera feature flag 2 is live video. Not known: assume it has it.
  const streams = id => { const f = stateOf(id)?.attributes?.supported_features; return f === undefined || f === null || (Number(f) & 2) !== 0; };
  const isOn = id => ['on', 'detected', 'motion', 'triggered'].includes(String(stateOf(id)?.state || '').toLowerCase());

  // The copies of a detection that count. now: false for what does not change with a copy going offline, such as automations.
  function counting({ merge, group }, now = true) {
    if (merge.source === 'both' || !merge.source) return group.ids;
    const chosen = group.ids.filter(id => (group.from || {})[id] === merge.source);
    return chosen.length && (!now || chosen.some(works)) ? chosen : group.ids;
  }
  return {
    all: merges || [],
    ofDevice: device => devices.get(device),
    ofCamera: camera => cameras.get(camera),            // { merge, index, view }
    sensorsOf: id => sensors.get(id)?.group.ids || [id],
    // A detection's name for all its copies: the first one's entity id.
    lead: id => sensors.get(id)?.group.ids[0] || id,
    // The copy whose own state is the state of the detection: one that is on, else one that works.
    speaker(id) {
      const found = sensors.get(id);
      if (!found) return id;
      const ids = counting(found);
      return ids.find(isOn) || ids.find(works) || ids[0];
    },
    // Whether a sensor is one of a source that was not chosen, and that is not needed at the moment.
    quiet: (id, now) => { const found = sensors.get(id); return !!found && !counting(found, now).includes(id); },
    // When the detection last changed: when the first copy saw it, or the last one stopped.
    changedAt(id) {
      const found = sensors.get(id), ids = found ? counting(found) : [id], on = ids.filter(isOn);
      const times = (on.length ? on : ids.filter(works)).map(x => Date.parse(stateOf(x)?.last_changed)).filter(Boolean);
      return times.length ? (on.length ? Math.min : Math.max)(...times) : null;
    },
    // The camera to get pictures and video from: the chosen one, or its backup while it is offline.
    working(camera) {
      const found = cameras.get(camera);
      if (!found || works(camera)) return camera;
      return [found.view.camera, found.view.backup].find(id => id && works(id)) || camera;
    },
    // The same for live video. Some integrations give Home Assistant only still pictures of a camera; then a copy with video plays.
    live(camera) {
      const now = this.working(camera), found = cameras.get(camera);
      return !found || streams(now) ? now : [found.view.camera, found.view.backup].find(id => id && works(id) && streams(id)) || now;
    },
    nameOf(camera) {
      const found = cameras.get(camera);
      return found ? [found.merge.name, found.view.label].filter(Boolean).join(' ') : '';
    },
  };
};
if (typeof module !== "undefined") module.exports = OW_CameraMerges;
