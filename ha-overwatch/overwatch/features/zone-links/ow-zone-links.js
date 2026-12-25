/* HA Overwatch: the page "Joining detections" (D-094), administrators only: which zones are next to each other, how long someone may take
 * from one to the next, and who gets the whole event. The server works the links out from the floor plan
 * (server-modules/core/joined-events.js); a person corrects them here. Every choice is saved as it is made.
 * Classic script: functions are global. Names come from people, so everything goes through escapeHtml. */

let _links = null;        // what the server answered: { pairs, touching, stairs, gap_s, skip_one, ask_stairs, people }
let _linksZone = '';      // the zone that was tapped
let _linksFloor = '';
let _linksSaid = '';
const _LINKS_GAPS = [[30, '30 seconds'], [60, '1 minute'], [120, '2 minutes'], [300, '5 minutes']];

const _linksName = id => zones.find(z => z.id === id)?.name || id;
const _linksFloorOf = zone => zone?.floor_id || floors[0]?.id || '';
const _linksWith = (pairs, id) => pairs.filter(p => p.includes(id)).map(p => (p[0] === id ? p[1] : p[0]));
const _linksMayOpen = () => !document.querySelector('meta[name="ow-direct"]');   // not on a paired tablet

async function openZoneLinks(zoneId = '') {
  if (document.getElementById('linksPage')) return;
  const page = document.createElement('div'), from = document.activeElement;
  page.id = 'linksPage';
  page.className = 'links-page';
  page.setAttribute('role', 'dialog');
  page.setAttribute('aria-label', 'Joining detections');
  page.innerHTML = '<div class="links-head"><div><h2 tabindex="-1">Joining detections</h2><p>When someone goes from one zone to the next, it becomes one event and one report. Which zones are next to each other was worked out from your floor plan. Tap a zone to check it. This page is for the whole home, so you set it once and not for each alarm.</p></div><button class="inbox-btn" data-links="close">Close</button></div><div id="linksBody"><p>Loading.</p></div>';
  document.body.appendChild(page);
  page.addEventListener('click', _linksClick);
  page.addEventListener('change', _linksChange);
  page.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Escape') _linksClose();
    else if ((e.key === 'Enter' || e.key === ' ') && e.target.dataset.linksZone) { e.preventDefault(); _linksPick(e.target.dataset.linksZone); }
  });
  page._from = from;
  page.querySelector('h2').focus();
  _links = null;
  _linksSaid = '';
  _linksZone = zones.some(z => z.id === zoneId) ? zoneId : '';
  _linksFloor = _linksZone ? _linksFloorOf(zones.find(z => z.id === zoneId)) : activeFloorId || floors[0]?.id || '';
  try { _links = await _linksAsk(); _linksDraw(); }
  catch (e) { const body = document.getElementById('linksBody'); if (body) body.innerHTML = `<p>This could not be loaded: ${escapeHtml(e.message)}</p>`; }
}
function _linksClose() {
  const page = document.getElementById('linksPage');
  page?.remove();
  if (page?._from?.isConnected) page._from.focus();
}

async function _linksAsk(body) {
  const r = await fetch(apiPath('ow/zone-links'), body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' });
  const answer = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(answer.error || `The server answered ${r.status}`);
  return answer;
}
async function _linksSave(body) {
  try { _links = await _linksAsk(body); _linksSaid = 'Saved.'; }
  catch (e) { _linksSaid = `Not saved: ${e.message}`; }
  if (document.getElementById('linksPage')) _linksDraw();
}

/* ── Drawing ── */
// Where a name fits best: the point inside the outline that is furthest from its edges.
function _linksMiddle(points) {
  const xs = points.map(p => p.x), ys = points.map(p => p.y), x = Math.min(...xs), y = Math.min(...ys), w = Math.max(...xs) - x, h = Math.max(...ys) - y;
  let best = { x: x + w / 2, y: y + h / 2 }, most = 0;
  for (let i = 1; i < 10; i++) for (let j = 1; j < 10; j++) {
    const p = { x: x + w * i / 10, y: y + h * j / 10 };
    let inside = false, near = Infinity;
    points.forEach((a, k) => {
      const b = points[(k + 1) % points.length], dx = b.x - a.x, dy = b.y - a.y;
      if ((a.y > p.y) !== (b.y > p.y) && p.x < dx * (p.y - a.y) / dy + a.x) inside = !inside;
      const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
      near = Math.min(near, Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy));
    });
    if (inside && near > most * 1.01) { most = near; best = p; }
  }
  return best;
}

function _linksMap() {
  const here = zones.filter(z => !z.hidden && (z.points || []).length > 2 && _linksFloorOf(z) === _linksFloor);
  if (!here.length) return '<p>No zones are drawn on this floor.</p>';
  const all = here.flatMap(z => z.points), x = Math.min(...all.map(p => p.x)), y = Math.min(...all.map(p => p.y)), w = Math.max(...all.map(p => p.x)) - x || 1, h = Math.max(...all.map(p => p.y)) - y || 1;
  const pad = Math.max(w, h) * 0.02, size = Math.max(w, h * 1.2) / (window.innerWidth < 900 ? 26 : 42), near = _linksWith(_links.pairs, _linksZone);
  const shape = z => {
    const on = z.id === _linksZone, xs = z.points.map(p => p.x), wide = Math.max(...xs) - Math.min(...xs), name = z.name || z.id;
    const c = _linksMiddle(z.points), fits = name.length * size * 0.55 < wide * 1.05 || on;
    return `<g role="button" tabindex="0" data-links-zone="${escapeHtml(z.id)}" aria-pressed="${on}" aria-label="${escapeHtml(name)}${near.includes(z.id) ? `, next to ${escapeHtml(_linksName(_linksZone))}` : ''}" class="${on ? 'on' : near.includes(z.id) ? 'near' : ''}">
      <polygon points="${z.points.map(p => `${p.x},${p.y}`).join(' ')}"/>${fits ? `<text x="${c.x}" y="${c.y}" font-size="${size}">${escapeHtml(name)}</text>` : `<title>${escapeHtml(name)}</title>`}</g>`;
  };
  return `<svg class="links-map" viewBox="${x - pad} ${y - pad} ${w + pad * 2} ${h + pad * 2}" aria-label="Floor plan">${[...here].sort((a, b) => (a.id === _linksZone) - (b.id === _linksZone)).map(shape).join('')}</svg>`;
}

function _linksZoneHtml() {
  if (!_linksZone) return '<section><h3>Tap a zone</h3><p>Then you see which zones someone can walk straight to from there.</p></section>';
  const on = _linksWith(_links.pairs, _linksZone), rows = [...new Set([...on, ..._linksWith(_links.touching, _linksZone)])].sort((a, b) => _linksName(a).localeCompare(_linksName(b)));
  const floor = _linksFloorOf(zones.find(z => z.id === _linksZone));
  const note = id => { const f = _linksFloorOf(zones.find(z => z.id === id)); return !on.includes(id) ? 'a wall, not a way through' : f !== floor ? floors.find(x => x.id === f)?.name || 'another floor' : ''; };
  const others = zones.filter(z => z.id !== _linksZone && !z.hidden && !rows.includes(z.id)).sort((a, b) => _linksName(a.id).localeCompare(_linksName(b.id)));
  const option = z => `<option value="${escapeHtml(z.id)}">${escapeHtml(z.name || z.id)}</option>`;
  const list = floors.length > 1 ? floors.map(f => { const own = others.filter(z => _linksFloorOf(z) === f.id); return own.length ? `<optgroup label="${escapeHtml(f.name)}">${own.map(option).join('')}</optgroup>` : ''; }).join('') : others.map(option).join('');
  return `<section><h3>${escapeHtml(_linksName(_linksZone))}</h3><p>Tick every zone someone can walk straight to from here.</p>
    ${rows.map(id => `<label class="links-tick"><input type="checkbox" data-links-near="${escapeHtml(id)}" ${on.includes(id) ? 'checked' : ''}><span>${escapeHtml(_linksName(id))}${note(id) ? ` <small>${escapeHtml(note(id))}</small>` : ''}</span></label>`).join('') || '<p>No zone touches this one on the plan.</p>'}
    <label class="links-field">Add another zone, such as up the stairs<select data-links-add><option value="">Choose a zone</option>${list}</select></label></section>`;
}

// All that wait in one list. One yes is enough for two floors: the server then asks nothing more about them.
const _linksStairs = () => (!_links.stairs.length ? '' : `<section class="links-ask"><h3>Where are the stairs?</h3>
  <p>The plan cannot show them. Someone was often seen in one of these zones and then in the other. This is for the whole home, and one yes is enough for two floors.</p>
  ${_links.stairs.slice(0, 5).map(({ zones: [a, b] }, i) => `<div class="links-stair"><span>${escapeHtml(_linksName(a))} and ${escapeHtml(_linksName(b))}</span><button class="inbox-btn go" data-links="yes" data-links-stair="${i}">Yes, stairs</button><button class="inbox-btn" data-links="no" data-links-stair="${i}">No</button></div>`).join('')}
  <button class="inbox-btn" data-links="quiet">Stop asking about stairs</button></section>`);

function _linksDraw() {
  const body = document.getElementById('linksBody'), page = document.getElementById('linksPage'), top = page.scrollTop, active = document.activeElement;
  // The same control again after a redraw, for a keyboard.
  const again = active && ['linksNear', 'linksZone', 'linksPart'].map(k => active.dataset?.[k] && [k, active.dataset[k]]).find(Boolean);
  const gaps = _LINKS_GAPS.some(([s]) => s === _links.gap_s) ? _LINKS_GAPS : [..._LINKS_GAPS, [_links.gap_s, `${_links.gap_s} seconds`]];
  body.innerHTML = `<div class="links-panes"><div>
      ${floors.length > 1 ? `<div class="links-floors" role="group" aria-label="Floor">${floors.map(f => `<button class="hist-chip" data-links-floor="${escapeHtml(f.id)}" aria-pressed="${f.id === _linksFloor}">${escapeHtml(f.name)}</button>`).join('')}</div>` : ''}
      ${_linksMap()}</div>
    <div>${_linksZoneHtml()}${_linksStairs()}
      <section><h3>When to join</h3>
        <label class="links-field">Longest time between two zones<select data-links-gap>${gaps.map(([s, t]) => `<option value="${s}" ${s === _links.gap_s ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
        <label class="links-tick"><input type="checkbox" data-links-skip ${_links.skip_one ? 'checked' : ''}><span>Allow one zone in between to be missed</span></label>
        ${floors.length > 1 ? `<label class="links-tick"><input type="checkbox" data-links-stairs ${_links.ask_stairs ? 'checked' : ''}><span>Ask me where the stairs are, until I have said it</span></label>` : ''}</section>
      <section><h3>Who gets what</h3><p>For an event over the zones of several alarms, when it is emailed. Phone alerts only tell people about their own alarms.</p>
        ${_links.people.map(p => `<label class="links-field">${escapeHtml(p.name)} <small>${escapeHtml(p.alarms.join(', '))}</small><select data-links-part="${escapeHtml(p.target)}"><option value="">The whole event</option><option value="own" ${p.own_part ? 'selected' : ''}>Only the part from their alarms</option></select></label>`).join('') || '<p>Nobody gets detection reports by email yet. Choose who does in the alarm editor, under "Reports when not triggered".</p>'}</section>
      <p role="status" class="links-said">${escapeHtml(_linksSaid)}</p></div></div>`;
  page.scrollTop = top;
  if (again) [...body.querySelectorAll(`[data-${again[0].replace(/[A-Z]/g, c => `-${c.toLowerCase()}`)}]`)].find(x => x.dataset[again[0]] === again[1])?.focus();
}

/* ── What a person does ── */
function _linksPick(id) { _linksZone = id; _linksSaid = ''; _linksDraw(); }
function _linksClick(e) {
  const action = e.target.closest('[data-links]')?.dataset.links, floor = e.target.closest('[data-links-floor]')?.dataset.linksFloor, zone = e.target.closest('[data-links-zone]')?.dataset.linksZone;
  if (action === 'close') _linksClose();
  else if (action === 'quiet') _linksSave({ ask_stairs: false });
  else if (action) _linksSave({ zones: _links.stairs[e.target.closest('[data-links-stair]').dataset.linksStair].zones, linked: action === 'yes' });
  else if (floor) { _linksFloor = floor; _linksDraw(); }
  else if (zone) _linksPick(zone);
}
function _linksChange({ target: t }) {
  const d = t.dataset;
  if ('linksNear' in d) _linksSave({ zones: [_linksZone, d.linksNear], linked: t.checked });
  else if ('linksAdd' in d) { if (t.value) _linksSave({ zones: [_linksZone, t.value], linked: true }); }
  else if ('linksGap' in d) _linksSave({ gap_s: Number(t.value) });
  else if ('linksSkip' in d) _linksSave({ skip_one: t.checked });
  else if ('linksStairs' in d) _linksSave({ ask_stairs: t.checked });
  else if ('linksPart' in d) _linksSave({ target: d.linksPart, own_part: t.value === 'own' });
}
