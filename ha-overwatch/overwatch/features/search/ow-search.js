/* HA Overwatch: dashboard runtime, part 8 of 10 (split from app.js). Search, zone focus and highlight, animated zoom.
 * Classic script sharing globals with the other parts; load order is set in index.html and cameras.html. */
/* ─── SEARCH ──────────────────────────────────────────────── */
function setSearchOpen(open) {
  searchOpen = open;
  const panel = document.getElementById("searchPanel");
  if (!panel) return;
  if (open) {
    panel.classList.add("open");
    panel.setAttribute("aria-hidden", "false");
    const input = document.getElementById("searchInput");
    if (input) setTimeout(() => input.focus(), 0);
    runSearch(document.getElementById("searchInput")?.value || "");
  } else {
    panel.classList.remove("open");
    panel.setAttribute("aria-hidden", "true");
  }
}

/* ─── escapeHtml moved to modules/ow-utils.js ───────────────────────── */
function runSearch(q) {
  const resultsEl = document.getElementById("searchResults");
  if (!resultsEl) return;
  const query = (q || "").trim().toLowerCase();
  if (!query) { resultsEl.innerHTML = ""; return; }

  const hits = [];
  for (const z of zones) {
    const zid   = (z.id || "").toLowerCase();
    const zname = (z.name || "").toLowerCase();
    if (zid.includes(query) || zname.includes(query)) {
      hits.push({ type: "zone", zoneId: z.id, title: z.name || z.id, sub: `Zone` });
    }
    for (const s of (z.sensors || [])) {
      if (isEntityGhosted(s)) continue; // skip ghosted
      if (String(s).toLowerCase().includes(query)) {
        hits.push({ type: "entity", zoneId: z.id, title: s, sub: `Sensor in ${z.name || z.id}` });
      }
    }
    for (const c of (z.cameras || [])) {
      if (isEntityGhosted(c)) continue; // skip ghosted
      const friendly = haStates[c]?.attributes?.friendly_name || c;
      if (String(c).toLowerCase().includes(query) || friendly.toLowerCase().includes(query)) {
        hits.push({ type: "camera", zoneId: z.id, title: friendly, sub: `Camera in ${z.name || z.id}` });
      }
    }
  }

  const seen = new Set();
  const uniq = hits.filter(h => {
    const key = `${h.type}|${h.zoneId}|${h.title}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).sort((a, b) => {
    const order = { zone: 0, camera: 1, entity: 2 };
    if (a.type !== b.type) return (order[a.type] ?? 9) - (order[b.type] ?? 9);
    return a.title.localeCompare(b.title);
  });

  resultsEl.innerHTML = uniq.slice(0, 60).map(h => `
    <div class="search-result" data-zone-id="${escapeHtml(h.zoneId)}">
      <div class="search-result-title">${escapeHtml(h.title)}</div>
      <div class="search-result-sub">${escapeHtml(h.sub)}</div>
    </div>
  `).join("");

  resultsEl.querySelectorAll(".search-result").forEach(el => {
    el.onclick = () => focusZone(el.getAttribute("data-zone-id"));
  });

  // Append automation results from automations.js if registered
  if (window.OW?.automationSearch) {
    const autoHits = window.OW.automationSearch(query);
    if (autoHits.length) {
      const autoFrag = document.createDocumentFragment();
      const sep = document.createElement('div');
      sep.style.cssText = 'font-size:10px;text-transform:uppercase;letter-spacing:0.1em;color:#444;padding:6px 10px 2px;';
      sep.textContent = 'Automations';
      autoFrag.appendChild(sep);
      autoHits.slice(0, 10).forEach(h => {
        const el = document.createElement('div');
        el.className = 'search-result';
        el.innerHTML = `<div class="search-result-title">${escapeHtml(h.label)}</div><div class="search-result-sub">${escapeHtml(h.sublabel||'')}</div>`;
        el.onclick = () => { setSearchOpen(false); h.action?.(); };
        autoFrag.appendChild(el);
      });
      resultsEl.appendChild(autoFrag);
    }
  }
}

function focusZone(zoneId) {
  const z = zones.find(zz => zz.id === zoneId);
  if (!z || !(z.points || []).length) return;

  // Issue 2: highlight only — do NOT move/zoom the map
  highlightedZoneId = zoneId;
  highlightedUntil  = Date.now() + 15000;
  renderZones();
  setTimeout(() => renderZones(), 15100);

  selectedZoneId = zoneId;
  activePinId = null; activePinType = null;
  if (editorMode) { renderZonesEditorStable(); renderZones(); }
  setSearchOpen(false);
}

function setHighlightFromDropdown(zoneId) {
  highlightedZoneId    = zoneId;
  highlightedUntil     = Date.now() + 15000;
  highlightedGroupId   = null;
  highlightedGroupUntil = 0;
  renderZones();
  setTimeout(() => renderZones(), 15100);
}

function setGroupHighlightFromDropdown(groupId) {
  highlightedGroupId    = groupId;
  highlightedGroupUntil = Date.now() + 15000;
  highlightedZoneId     = null;
  highlightedUntil      = 0;
  renderZones();
  setTimeout(() => renderZones(), 15100);
}

function clearDropdownHighlight() {
  highlightedZoneId     = null;
  highlightedUntil      = 0;
  highlightedGroupId    = null;
  highlightedGroupUntil = 0;
  renderZones();
}

function animateZoomTo(scale, x, y, durationMs) {
  const start = performance.now();
  const s0 = zoom.scale, x0 = zoom.x, y0 = zoom.y;
  const ease = t => t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;

  function step(now) {
    const t = Math.min(1, (now - start) / durationMs);
    const e = ease(t);
    zoom.scale = s0 + (scale - s0) * e;
    zoom.x = x0 + (x - x0) * e;
    zoom.y = y0 + (y - y0) * e;
    applyTransform();
    if (t < 1) requestAnimationFrame(step);
    else saveZoom();
  }

  requestAnimationFrame(step);
}
