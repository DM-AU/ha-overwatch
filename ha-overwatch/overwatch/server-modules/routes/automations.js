"use strict";
/* HA Overwatch server routes: Overwatch automations, HA automations, HA registry and services, push and delete automation.
 * Split from the request handler in server.js. init(ctx) runs once, on the first request, with the
 * server's shared helpers and state; handle() returns true when it answered the request. */
const { homeForAutomations, editedInHA } = require("../core/automation-scopes");
const actionSets = require("../core/action-set-sync");
const S = require("../core/shared");
let ctx;
let DATA_DIR, URL, _automationTurnOffId, _haApiRequest, _isTurnOffAutomationConfig, automationsFileReader, buildHAAutomationSet, err, fs, getHAConfig, haRegistry, http, https, json, loadConfig, path, readBody, refetchHARegistry, serverHaStates, waitForHARegistryRefresh;

function init(c) {
  ctx = c;
  ({ DATA_DIR, URL, _automationTurnOffId, _haApiRequest, _isTurnOffAutomationConfig, automationsFileReader, buildHAAutomationSet, err, fs, getHAConfig, haRegistry, http, https, json, loadConfig, path, readBody, refetchHARegistry, serverHaStates, waitForHARegistryRefresh } = c);
}

// The turn-off automations made for one automation, from HA's own file: HA has no list to ask for them.
function childrenInFile(id) {
  return [...(S.haAutomationsById() || [])].filter(([cid, a]) => a.variables?.ow_parent_automation_id === id && a.variables.ow_child_type === "turn_off").map(([cid]) => cid);
}

async function handle(req, res, pathname, requestSearch, who) {

  /* ── /ow/automations — local index r/w (id list only) ──────── */
  if (pathname === "/ow/automations" && req.method === "GET") {
    const p = path.join(DATA_DIR, "config", "automations.json");
    try {
      json(res, JSON.parse(fs.readFileSync(p, "utf8")));
    } catch {
      json(res, []);
    }
    return true;
  }

  if (pathname === "/ow/automations" && req.method === "POST") {
    try {
      const body = await readBody(req);
      const list = Array.isArray(body) ? body : [];
      const p = path.join(DATA_DIR, "config", "automations.json");
      fs.mkdirSync(path.join(DATA_DIR, "config"), { recursive: true });
      fs.writeFileSync(p, JSON.stringify(list, null, 2), "utf8");
      json(res, { ok: true });
    } catch(e) {
      console.error("[OW-Auto] Failed to save automations:", e.message);
      err(res, "Failed to save automations", 500);
    }
    return true;
  }

  /* ── /ow/action-sets — actions that alarms and automations share (D-082) ── */
  if (pathname === "/ow/action-sets" && req.method === "GET") {
    json(res, { sets: S.loadActionSets(), ...actionSets.usesOfSets() });
    return true;
  }
  if (["/ow/action-sets", "/ow/action-sets/delete"].includes(pathname) && req.method === "POST") {
    try {
      const body = await readBody(req);
      json(res, pathname.endsWith("delete") ? await actionSets.deleteSet(String(body?.id || ""), body?.mode === "remove" ? "remove" : "copy") : await actionSets.saveSet(body));
    } catch (e) { err(res, e.message, 400); }
    return true;
  }

  /* ── /ow/ha-automations — read HA-Overwatch automations ──────── */
  if (pathname === "/ow/ha-automations" && req.method === "GET") {
    try {
      // Strategy 1: Read automation files directly from HA config dir (add-on mode)
      // HA stores automations in /config/automations.yaml or /config/automations/*.yaml
      // OW_HA_CONFIG_DIR points at a copy of HA's config folder for local tests.
      const haConfigDir = process.env.SUPERVISOR_TOKEN ? "/config" : (process.env.OW_HA_CONFIG_DIR || null);
      let allAutomations = [];
      let readFromDisk = false;

      if (haConfigDir) {
        // Parsed in full and cached until HA rewrites the file (server-modules/ha-automations-file.js).
        const fromDisk = automationsFileReader.read(haConfigDir);
        if (fromDisk) { allAutomations = fromDisk.automations; readFromDisk = true; }
      }

      if (!readFromDisk) {
        // Strategy 2: HA REST — use /api/states to find automation.* entities,
        // then fetch each config individually
        // Note: GET /api/config/automation/config is not a list endpoint in all HA versions
        // Instead, use states to get the list of automation entity IDs
        const cfg = getHAConfig(loadConfig());
        if (!cfg.ha_url && !process.env.SUPERVISOR_TOKEN) { json(res, []); return true; }
        let hostname, port, basePath, token;
        if (process.env.SUPERVISOR_TOKEN) {
          hostname = "supervisor"; port = 80; basePath = "/core"; token = process.env.SUPERVISOR_TOKEN;
        } else {
          const u = new URL(cfg.ha_url.replace(/\/$/, ""));
          hostname = u.hostname; port = parseInt(u.port)||(u.protocol==="https:"?443:80);
          basePath = ""; token = cfg.ha_token;
        }
        // Read from serverHaStates cache if available (avoids extra HTTP round-trip)
        const owStates = Object.values(serverHaStates).filter(st =>
          st.entity_id?.startsWith("automation.") &&
          (st.attributes?.friendly_name||"").startsWith("HA-Overwatch")
        );
        if (owStates.length > 0) {
          // Build minimal automation objects from states
          allAutomations = owStates.map(st => ({
            id:          st.attributes?.id || st.entity_id.replace("automation.",""),
            alias:       st.attributes?.friendly_name || "",
            description: st.attributes?.description || "",
            state:       st.state,
          }));
        } else {
          // Full REST fetch of states
          await new Promise((resolve) => {
            const haReq = (process.env.SUPERVISOR_TOKEN ? http : https).request({
              hostname, port, method: "GET",
              path: `${basePath}/api/states`,
              headers: { "Authorization": `Bearer ${token}` },
            }, haRes => {
              let d = "";
              haRes.on("data", c => d += c);
              haRes.on("end", () => {
                try {
                  const states = JSON.parse(d);
                  allAutomations = states
                    .filter(st => st.entity_id?.startsWith("automation.") &&
                      (st.attributes?.friendly_name||"").startsWith("HA-Overwatch"))
                    .map(st => ({
                      id:          st.attributes?.id || st.entity_id.replace("automation.",""),
                      alias:       st.attributes?.friendly_name || "",
                      description: st.attributes?.description || "",
                      state:       st.state,
                    }));
                } catch {}
                resolve();
              });
            });
            haReq.on("error", () => resolve());
            haReq.end();
          });
        }
      }

      // Filter to HA-Overwatch parent automations only. Generated child automations are managed by their parent.
      const ours = allAutomations.filter(a =>
        ((a.alias || "").startsWith("HA-Overwatch") ||
        (a.description || "").includes("ow_meta:") ||
        a.variables?.ow_id) && !_isTurnOffAutomationConfig(a)
      );

      // For each found automation, fetch the full config from HA REST if we only have partial data
      const fullAutomations = await Promise.all(ours.map(async (a) => {
        // If we already have triggers/actions from YAML parse, use as-is
        if (a.triggers || a.trigger || a.actions || a.action) return a;
        // Otherwise fetch full config by ID
        if (!a.id) return a;
        try {
          const cfg2 = getHAConfig(loadConfig());
          let hostname2, port2, basePath2, token2;
          if (process.env.SUPERVISOR_TOKEN) {
            hostname2 = "supervisor"; port2 = 80; basePath2 = "/core"; token2 = process.env.SUPERVISOR_TOKEN;
          } else {
            const u2 = new URL((cfg2.ha_url||"").replace(/\/$/, ""));
            hostname2 = u2.hostname; port2 = parseInt(u2.port)||(u2.protocol==="https:"?443:80);
            basePath2 = ""; token2 = cfg2.ha_token;
          }
          const full = await new Promise((resolve) => {
            const r = (process.env.SUPERVISOR_TOKEN ? http : https).request({
              hostname: hostname2, port: port2, method: "GET",
              path: `${basePath2}/api/config/automation/config/${a.id}`,
              headers: { "Authorization": `Bearer ${token2}` },
            }, haRes2 => {
              let d2 = "";
              haRes2.on("data", c => d2 += c);
              haRes2.on("end", () => {
                try { resolve(JSON.parse(d2)); } catch { resolve(a); }
              });
            });
            r.on("error", () => resolve(a));
            r.end();
          });
          // Merge: keep our id/alias/description if HA doesn't return them
          return { ...a, ...full, id: a.id || full.id };
        } catch { return a; }
      }));

      // On or off comes from the automation's live entity (matched by its stored id), not the file.
      const liveStateById = new Map();
      Object.values(serverHaStates).forEach(st => {
        if (st?.entity_id?.startsWith("automation.") && st.attributes?.id != null) liveStateById.set(String(st.attributes.id), st.state);
      });
      const home = homeForAutomations();
      const edited = a => {
        const draft = a.variables?.ow_draft;
        try { return !!draft && editedInHA(a, S.buildHAAutomation(draft, home.zones, home.groups, home.floors)); } catch { return false; }
      };
      const visibleAutomations = fullAutomations
        .filter(a => !_isTurnOffAutomationConfig(a))
        .map(a => (edited(a) ? { ...a, ow_edited: true } : a))
        .map(a => { const live = liveStateById.get(String(a.id)); return live ? { ...a, state: live } : a; });
      console.log(`[OW-Auto] ha-automations: found ${visibleAutomations.length} OW parent automations (${readFromDisk?"disk":"REST"}); hidden ${fullAutomations.length - visibleAutomations.length} generated child automations`);
      json(res, visibleAutomations);
    } catch(e) {
      console.error("[OW-Auto] /ow/ha-automations error:", e.message);
      json(res, []);
    }
    return true;
  }

  /* ── /ow/ha-registry — return HA floor/area/device/entity registry ── */
  if (pathname === "/ow/ha-registry" && req.method === "GET") {
    // Return cached registry data (populated by startHAListener on auth_ok)
    if (haRegistry.loaded) {
      json(res, haRegistry);
      return true;
    }
    // Not loaded yet (direct mode or not connected) — try REST API fallback
    // HA REST doesn't expose registries directly, so return empty with a flag
    json(res, { floors: [], areas: [], devices: [], entities: [], loaded: false, error: "Registry not available — ensure add-on is connected to HA" });
    return true;
  }

  /* ── /ow/ha-registry/refresh — re-fetch registry from HA ── */
  if (pathname === "/ow/ha-registry/refresh" && req.method === "POST") {
    const ok = refetchHARegistry();
    const refreshId = haRegistry.refresh_id || 0;
    const completed = ok ? await waitForHARegistryRefresh(refreshId, 5000) : false;
    json(res, {
      ok,
      completed,
      refresh_id: refreshId,
      loaded: haRegistry.loaded,
      refreshing: haRegistry.refreshing,
      requested_at: haRegistry.requested_at,
      completed_at: haRegistry.completed_at,
      counts: {
        floors: haRegistry.floors.length,
        areas: haRegistry.areas.length,
        devices: haRegistry.devices.length,
        entities: haRegistry.entities.length,
      },
      message: ok
        ? (completed ? "Registry refresh completed" : "Registry refresh triggered but did not complete before timeout")
        : "Not connected to HA — registry will reload on next connection",
    });
    return true;
  }

  /* ── /ow/ha-services — fetch HA service list (filtered by domain) ── */
  if (pathname === "/ow/ha-services" && req.method === "GET") {
    const domain = (new URLSearchParams((req.url||"").split("?")[1]||"")).get("domain") || "";
    try {
      const cfg = getHAConfig(loadConfig());
      if (!cfg.ha_url && !process.env.SUPERVISOR_TOKEN) { json(res, []); return true; }
      let hostname, port, basePath, token;
      if (process.env.SUPERVISOR_TOKEN) {
        hostname = "supervisor"; port = 80; basePath = "/core"; token = process.env.SUPERVISOR_TOKEN;
      } else {
        const u = new URL(cfg.ha_url.replace(/\/$/, ""));
        hostname = u.hostname; port = parseInt(u.port)||(u.protocol==="https:"?443:80);
        basePath = ""; token = cfg.ha_token;
      }
      const haReq = (process.env.SUPERVISOR_TOKEN ? http : https).request({
        hostname, port, method: "GET",
        path: `${basePath}/api/services`,
        headers: { "Authorization": `Bearer ${token}` },
      }, haRes => {
        let d = "";
        haRes.on("data", c => d += c);
        haRes.on("end", () => {
          try {
            const all = JSON.parse(d);
            const filtered = domain
              ? all.filter(s => s.domain === domain)
              : all;
            json(res, filtered);
          } catch(e) { json(res, []); }
        });
      });
      haReq.on("error", e => { json(res, []); });
      haReq.end();
    } catch(e) { json(res, []); }
    return true;
  }

  /* ── /ow/push-automation — push one automation to HA REST API ── */
  if (pathname === "/ow/push-automation" && req.method === "POST") {
    try {
      const auto = await readBody(req);
      const cfg  = getHAConfig(loadConfig());
      if (!cfg.ha_url && !process.env.SUPERVISOR_TOKEN) { err(res, "HA not configured", 503); return true; }
      const haAutos = buildHAAutomationSet(auto);
      const generatedIds = new Set(haAutos.map(a => String(a.id)));
      const staleTurnOffId = _automationTurnOffId(auto.id);
      let hostname, port, basePath, token, lib;
      if (process.env.SUPERVISOR_TOKEN) { hostname="supervisor"; port=80; basePath="/core"; token=process.env.SUPERVISOR_TOKEN; lib=http; }
      else { const u = new URL(cfg.ha_url.replace(/\/$/, "")); hostname=u.hostname; port=parseInt(u.port)||(u.protocol==="https:"?443:80); basePath=""; token=cfg.ha_token; lib=u.protocol==="https:"?https:http; }
      function automationConfigRequest(method, id, payload = null) { const body = payload == null ? "" : JSON.stringify(payload); return new Promise((resolve,reject)=>{ const haReq=lib.request({hostname,port,method,path:`${basePath}/api/config/automation/config/${id}`,headers:{"Authorization":`Bearer ${token}`,"Content-Type":"application/json","Content-Length":Buffer.byteLength(body)}},haRes=>{let d="";haRes.on("data",c=>d+=c);haRes.on("end",()=>resolve({status:haRes.statusCode||0,body:d}));}); haReq.on("error",reject); if(body)haReq.write(body); haReq.end(); }); }
      function reloadAutomations(){ return new Promise(resolve=>{ const reloadReq=lib.request({hostname,port,method:"POST",path:`${basePath}/api/services/automation/reload`,headers:{"Authorization":`Bearer ${token}`,"Content-Length":"0"}},r=>{r.resume();resolve();}); reloadReq.on("error",()=>resolve()); reloadReq.end(); }); }
      const pushed=[];
      for (const haAuto of haAutos) { const result=await automationConfigRequest("POST",String(haAuto.id),haAuto); pushed.push({id:haAuto.id,status:result.status,detail:result.body}); if(result.status<200||result.status>=300){json(res,{ok:false,ha_status:result.status,pushed,detail:result.body});return true;} }
      const deleted=[];
    const staleIds = new Set([staleTurnOffId].filter(Boolean));
    try {
      const listRes = await _haApiRequest('GET', '/api/config/automation/config', null);
      if (listRes.status >= 200 && listRes.status < 300) {
        const parsed = JSON.parse(listRes.body || '[]');
        const list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.automations) ? parsed.automations : []);
        for (const cfgAuto of list) {
          const cid = String(cfgAuto?.id || '');
          const vars = cfgAuto?.variables || {};
          if ((cid === staleTurnOffId || cid.startsWith(`${auto.id}_turn_off_`) || (vars.ow_parent_automation_id === auto.id && vars.ow_child_type === 'turn_off')) && !generatedIds.has(cid)) staleIds.add(cid);
        }
      }
    } catch(e) { console.warn('[OW-Auto] stale turn-off scan failed:', e.message); }
    childrenInFile(auto.id).filter(cid => !generatedIds.has(cid)).forEach(cid => staleIds.add(cid));
    for (const staleId of [...staleIds]) {
      if (generatedIds.has(staleId)) continue;
      try { const del=await automationConfigRequest("DELETE",staleId,null); deleted.push({id:staleId,status:del.status}); } catch(e) { deleted.push({id:staleId,error:e.message}); }
    }
    await reloadAutomations(); json(res,{ok:true,ha_status:pushed[0]?.status||200,pushed,deleted});
    } catch(e) { err(res,e.message,500); }
    return true;
  }

  
/* ── /ow/delete-automation — remove from HA ─────────────────── */
  if (pathname === "/ow/delete-automation" && req.method === "POST") {
    try {
      const { id } = await readBody(req);
      const cfg = getHAConfig(loadConfig());
      if (!cfg.ha_url && !process.env.SUPERVISOR_TOKEN) { json(res, { ok: true }); return true; }
      let hostname, port, basePath, token, lib;
      if (process.env.SUPERVISOR_TOKEN) { hostname="supervisor"; port=80; basePath="/core"; token=process.env.SUPERVISOR_TOKEN; lib=http; }
      else { const u = new URL(cfg.ha_url.replace(/\/$/, "")); hostname=u.hostname; port=parseInt(u.port)||(u.protocol==="https:"?443:80); basePath=""; token=cfg.ha_token; lib=u.protocol==="https:"?https:http; }
      function deleteAutomationConfig(deleteId){ return new Promise(resolve=>{ const haReq=lib.request({hostname,port,method:"DELETE",path:`${basePath}/api/config/automation/config/${deleteId}`,headers:{"Authorization":`Bearer ${token}`,"Content-Length":"0"}},haRes=>{let d="";haRes.on("data",c=>d+=c);haRes.on("end",()=>resolve({id:deleteId,status:haRes.statusCode||0,detail:d}));}); haReq.on("error",e=>resolve({id:deleteId,error:e.message})); haReq.end(); }); }
      const idsToDelete = new Set([String(id||''), _automationTurnOffId(id)].filter(Boolean));
      try { const listRes = await _haApiRequest('GET', '/api/config/automation/config', null); if (listRes.status >= 200 && listRes.status < 300) { const parsed = JSON.parse(listRes.body || '[]'); const list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.automations) ? parsed.automations : []); for (const cfgAuto of list) { const cid = String(cfgAuto?.id || ''); const vars = cfgAuto?.variables || {}; if (cid.startsWith(`${id}_turn_off_`) || (vars.ow_parent_automation_id === id && vars.ow_child_type === 'turn_off')) idsToDelete.add(cid); } } } catch(e) { console.warn('[OW-Auto] delete child scan failed:', e.message); }
      childrenInFile(String(id||'')).forEach(cid => idsToDelete.add(cid));
      const deleted=[]; for (const deleteId of [...idsToDelete]) deleted.push(await deleteAutomationConfig(deleteId));
      json(res,{ok:true,ha_status:deleted[0]?.status||200,deleted});
    } catch(e) { err(res,e.message,500); }
    return true;
  }

  return false;
}

module.exports = { init, handle };
