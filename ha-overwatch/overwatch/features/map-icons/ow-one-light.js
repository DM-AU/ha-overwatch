/* HA Overwatch: one light icon for a whole zone (D-062). zone.map_light names the light whose place
 * on the map the icon uses; without it every light has its own icon.
 * Classic script sharing globals; load before modules/ow-pins.js. */

const owZoneLights = zone => (zone.lights || []).filter(e => !isEntityGhosted(e));

// The icon that stands for the zone's lights, or null when each light has its own.
// A chosen light that has left the zone or the map no longer counts, so no light can go missing.
function owZoneLightPin(zone) {
  if (!zone.map_light || !owZoneLights(zone).includes(zone.map_light)) return null;
  return lights.find(p => p.entity_id === zone.map_light) || null;
}

// Which light icons to draw in live mode: Map of icon -> the lights it stands for.
function owLightsOnMap() {
  const stands = new Map(), covered = new Set();
  zones.forEach(zone => {
    const pin = owZoneLightPin(zone);
    if (!pin) return;
    const all = owZoneLights(zone);
    stands.set(pin, [...new Set([...(stands.get(pin) || []), ...all])]);
    all.forEach(e => covered.add(e));
  });
  return new Map(lights.filter(p => stands.has(p) || !covered.has(p.entity_id)).map(p => [p, stands.get(p) || [p.entity_id].filter(Boolean)]));
}

/* ─── ZONE EDITOR, LIGHTS TAB ─────────────────────────────── */
function zoneMapLightHtml(zone) {
  const all = owZoneLights(zone);
  if (all.length < 2) return '';
  const placed = all.filter(e => lights.some(p => p.entity_id === e));
  const chosen = owZoneLightPin(zone)?.entity_id;
  const mode = (one, title, text) => `<button type="button" data-map-light="${one ? escapeHtml(chosen || placed[0] || '') : ''}"
      aria-pressed="${one === !!chosen}" ${one && !placed.length ? 'disabled' : ''}>${title}<small>${text}</small></button>`;
  return `<fieldset class="ow-map-light"><legend>Lights on the map</legend>
      ${mode(false, 'Every light', 'Each light has its own icon')}
      ${mode(true, 'One light for the zone', placed.length ? `One icon for all ${all.length} lights` : 'Place a light on the map first')}
      ${chosen ? `<p id="owMapLightWhere">Show it where this light is</p><div role="radiogroup" aria-labelledby="owMapLightWhere">${placed.map(e => `
        <label><input type="radio" name="owMapLight" value="${escapeHtml(e)}" ${e === chosen ? 'checked' : ''}>${escapeHtml(haStates[e]?.attributes?.friendly_name || e)}</label>`).join('')}</div>` : ''}
    </fieldset>`;
}

function bindZoneMapLight(zone) {
  const box = document.querySelector('.ow-map-light');
  const choose = entity => {
    if (entity) zone.map_light = entity; else delete zone.map_light;
    saveZone(zone);
    renderZones(); renderZonesEditor(true);
  };
  box?.querySelectorAll('[data-map-light]').forEach(b => b.addEventListener('click', () => choose(b.dataset.mapLight)));
  box?.querySelectorAll('input').forEach(r => r.addEventListener('change', () => choose(r.value)));
}
