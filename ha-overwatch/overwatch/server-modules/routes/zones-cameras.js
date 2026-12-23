"use strict";
/* HA Overwatch server routes: zone feed for the HA integration, camera snapshot cache, live camera streams, retired camera proxy.
 * Split from the request handler in server.js. init(ctx) runs once, on the first request, with the
 * server's shared helpers and state; handle() returns true when it answered the request. */
const S = require("../core/shared");
let ctx;
let SNAPSHOT_CACHE_TTL_MS, SNAPSHOT_GLOBAL_CONCURRENCY, SNAPSHOT_MAX_BYTES, SNAPSHOT_STALE_TTL_MS, cameraBackoff, cameraSnapshotCache, cameraSnapshotInflight, cameraStreams, err, json, loadAlarms, loadFloors, loadGroups, loadZones, refreshSnapshotSingleFlight, resolveCameraEntityIdFromSnapshotKey, sendSnapshotBuffer, sendSnapshotPlaceholder, snapshotCorsHeaders, snapshotQueue;
// Read through ctx because server.js reassigns them: snapshotActiveFetches

function init(c) {
  ctx = c;
  ({ SNAPSHOT_CACHE_TTL_MS, SNAPSHOT_GLOBAL_CONCURRENCY, SNAPSHOT_MAX_BYTES, SNAPSHOT_STALE_TTL_MS, cameraBackoff, cameraSnapshotCache, cameraSnapshotInflight, cameraStreams, err, json, loadAlarms, loadFloors, loadGroups, loadZones, refreshSnapshotSingleFlight, resolveCameraEntityIdFromSnapshotKey, sendSnapshotBuffer, sendSnapshotPlaceholder, snapshotCorsHeaders, snapshotQueue } = c);
}

async function handle(req, res, pathname, requestSearch, who) {

  /* ── /ow/zones — component fetches zone/group/camera structure ── */
  if (pathname === "/ow/zones" && req.method === "GET") {
    try {
      const zones  = loadZones();
      const groups = loadGroups();
      const cameraSet = new Set();
      zones.forEach(z => (z.cameras || []).forEach(c => cameraSet.add(c)));

      // Use name-based slugs for friendly entity IDs:
      // "Asphalt Right" -> "asphalt_right" -> switch.overwatch_zone_asphalt_right
      const nameSlug = name => (name || '').toLowerCase()
        .replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

      const floors = loadFloors();
      json(res, {
        zones: zones.map(z => ({
          id:       nameSlug(z.name) || z.id,
          name:     z.name || z.id,
          raw_id:   z.id,
          floor_id: z.floor_id || null,
          // Starting state of a new switch, which a renamed zone gets (#60). HA keeps it after that.
          armed:    S.zoneStartArmed?.[z.id] ?? true,
        })),
        floors: floors.map(f => ({
          id:   f.id,
          name: f.name,
        })),
        groups: groups.map(g => ({
          id:       nameSlug(g.name) || g.id,
          name:     g.name || g.id,
          raw_id:   g.id,
          zone_ids: (g.zone_ids || []).map(zid => {
            const z = zones.find(z => z.id === zid);
            return z ? (nameSlug(z.name) || zid) : zid;
          }),
        })),
        alarms: loadAlarms().map(a => ({
          id:       nameSlug(a.name) || a.id,
          name:     a.name || a.id,
          raw_id:   a.id,
          builtin:  !!a.builtin,
          role:     a.role || null,
          // Starting state of a new switch, which a renamed alarm gets too. HA keeps it after that.
          armed:    S.alarmRules?.wasOn(a.id) ?? a.default_armed === true,
        })),
        camera_groups: groups
          .filter(g => (g.zone_ids || []).some(zid =>
            zones.find(z => z.id === zid && (z.cameras || []).length > 0)))
          .map(g => ({ id: nameSlug(g.name) || g.id, name: g.name || g.id })),
        camera_zones: zones
          .filter(z => (z.cameras || []).length > 0)
          .map(z => ({ id: nameSlug(z.name) || z.id, name: z.name || z.id })),
        cameras: [...cameraSet].map(camId => ({
          id:   camId.replace(/^camera\./, '').replace(/[^a-z0-9]+/g, '_'),
          name: camId.replace(/^camera\./, '').replace(/_/g, ' '),
          raw_id: camId,
        })),
      });
    } catch (e) { err(res, e.message, 500); }
    return true;
  }

  /* ── /ow/snap-cache-status — inspect cache freshness/debug ───── */
  if (pathname === "/ow/snap-cache-status" && req.method === "GET") {
    const now = Date.now();
    const entries = {};
    for (const [entity, entry] of cameraSnapshotCache.entries()) {
      const backoff = cameraBackoff.get(entity);
      entries[entity] = {
        bytes: entry?.buf?.length || 0,
        contentType: entry?.contentType || "",
        ageMs: entry?.fetchedAt ? now - entry.fetchedAt : null,
        inflight: cameraSnapshotInflight.has(entity),
        backoffUntilMs: backoff ? Math.max(0, backoff.until - now) : 0,
        backoffReason: backoff?.reason || "",
        lastStatus: backoff?.lastStatus || 0,
      };
    }
    json(res, {
      ok: true,
      version: "snapshot-grid-v1.3",
      ttlMs: SNAPSHOT_CACHE_TTL_MS,
      staleTtlMs: SNAPSHOT_STALE_TTL_MS,
      maxBytes: SNAPSHOT_MAX_BYTES,
      globalConcurrency: SNAPSHOT_GLOBAL_CONCURRENCY,
      activeFetches: ctx.snapshotActiveFetches,
      queuedFetches: snapshotQueue.length,
      entries,
    });
    return true;
  }

  /* ── Snapshot-grid-v1.3 camera cache ─────────────────────── */
  if (pathname.startsWith("/ow/snap-cache/")) {
    let requestedCamera = pathname.slice("/ow/snap-cache/".length).split("?")[0] || "";
    try { requestedCamera = decodeURIComponent(requestedCamera); } catch {}
    requestedCamera = String(requestedCamera || "").trim();
    if (!requestedCamera) { sendSnapshotPlaceholder(res, "camera", 400, "missing_entity"); return true; }

    const resolvedCamera = resolveCameraEntityIdFromSnapshotKey(requestedCamera);
    if (!resolvedCamera) {
      console.warn(`[SNAP CACHE] rejected non-camera snapshot key: ${requestedCamera}`);
      sendSnapshotPlaceholder(res, requestedCamera, 200, "invalid_camera_entity");
      return true;
    }

    const entity = resolvedCamera.entityId;
    if (resolvedCamera.source !== "entity_id") {
      console.log(`[SNAP CACHE] resolved ${resolvedCamera.source}: ${requestedCamera} -> ${entity}`);
    }

    const now = Date.now();
    const cached = cameraSnapshotCache.get(entity);
    const backoff = cameraBackoff.get(entity);
    if (cached && (now - cached.fetchedAt) < SNAPSHOT_CACHE_TTL_MS) { sendSnapshotBuffer(res, entity, cached, "hit"); return true; }
    if (backoff && backoff.until > now) {
      if (cached && (now - cached.fetchedAt) < SNAPSHOT_STALE_TTL_MS) sendSnapshotBuffer(res, entity, cached, `stale-backoff-${backoff.lastStatus || 'err'}`);
      else sendSnapshotPlaceholder(res, entity, 200, `backoff_${backoff.lastStatus || 'error'}`);
      return true;
    }
    if (!cached) {
      try { const fresh = await refreshSnapshotSingleFlight(entity); sendSnapshotBuffer(res, entity, fresh, "miss-filled"); }
      catch (e) { console.warn(`[SNAP CACHE] initial fetch failed ${entity}: ${e.message}`); sendSnapshotPlaceholder(res, entity, 200, e.statusCode === 429 ? "protect_429" : "fetch_failed"); }
      return true;
    }
    if (!cameraSnapshotInflight.has(entity)) {
      refreshSnapshotSingleFlight(entity).catch(e => console.warn(`[SNAP CACHE] background refresh failed ${entity}: ${e.message}`));
    }
    sendSnapshotBuffer(res, entity, cached, "stale-refreshing");
    return true;
  }

  /* ── Live camera video (HLS through HA): server-modules/camera-stream.js ─ */
  if (cameraStreams.handle(req, res, pathname, requestSearch)) return true;

  /* ── Old HA camera proxy routes disabled in snapshot-grid-v1.3 ─ */
  if (pathname.startsWith("/ow/camera_proxy")) {
    res.writeHead(410, snapshotCorsHeaders({ "Content-Type": "application/json" }));
    res.end(JSON.stringify({ error: "camera_proxy_disabled", message: "Snapshots use /ow/snap-cache/<entity>; live video uses /ow/camera-stream/<entity> (HLS)." }));
    return true;
  }

  return false;
}

module.exports = { init, handle };
