/* HA Overwatch: two sections of the alarm editor (D-076). "What it reacts to": for each kind of detection, whether it sets the
 * alarm off, is only reported, or does nothing, while its zone is Armed and while it is Disarmed. "Reports without an alarm":
 * who gets those reports, and when. It edits draft.trigger_filters (what sets the alarm off) and draft.detection_reports,
 * described in server-modules/core/detection-visits.js. Classic script; loaded before modules/ow-alarms.js, which calls it. */
const OW_AlarmReactEditor = (() => {
  const TYPES = { person: "Person", animal: "Animal", vehicle: "Vehicle", motion: "Motion", door: "Door", window: "Window", smoke: "Smoke", gas: "Gas / CO", sound: "Sound" };
  const HINTS = { sound: "Talking, barking, crying, glass breaking" };
  const CHOICES = { alarm: "Alarm", report: "Report", none: "Nothing" };
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  const isPhone = t => t.startsWith("notify.mobile_app_");
  let names = {};   // target id -> name, once loaded

  const reports = draft => (draft.detection_reports ||= {});
  const kinds = (draft, when) => draft.detection_reports?.[when] || [];
  function choice(draft, type, when) {
    if (when === "armed" && draft.trigger_filters[type]) return "alarm";
    return kinds(draft, when).includes(type) ? "report" : "none";
  }
  function choose(draft, type, when, value) {
    if (when === "armed") draft.trigger_filters[type] = value === "alarm";
    reports(draft)[when] = [...kinds(draft, when).filter(t => t !== type), ...(value === "report" ? [type] : [])];
  }
  const namesOf = types => types.map(t => TYPES[t]).join(", ");
  const reported = draft => Object.keys(TYPES).filter(t => ["armed", "disarmed"].some(when => choice(draft, t, when) === "report"));

  function summary(draft) {
    const all = Object.keys(TYPES), alarm = all.filter(t => choice(draft, t, "armed") === "alarm"), report = reported(draft);
    const ignored = all.filter(t => !alarm.includes(t));
    return [
      !ignored.length ? "Alarm: anything detected" : ignored.join() === "sound" ? "Alarm: anything detected except sounds" : alarm.length ? `Alarm: ${namesOf(alarm)}` : "Nothing sets this alarm off",
      report.length && `Report: ${namesOf(report)}`,
    ].filter(Boolean).join(". ");
  }
  function reportsSummary(draft) {
    const r = draft.detection_reports || {}, to = [...(r.phones || []), ...(r.emails || [])];
    if (!reported(draft).length) return to.length ? "Nothing is set to Report" : "Off";
    if (!to.length) return "Choose who gets them";
    const limits = [r.night && "at night", r.entity && "a toggle or sensor", r.people?.length && `people ${r.people_state === "home" ? "home" : "away"}`].filter(Boolean);
    return `To ${to.map(nameOf).join(", ")}${limits.length ? `. Only: ${limits.join(", ")}` : ""}`;
  }
  const nameOf = id => names[id] || id.replace(/^notify\.(mobile_app_)?/, "").replace(/_/g, " ").replace(/^./, c => c.toUpperCase());

  const html = () => `
    <p class="owa-muted">Alarm sets off the alarm. Report only tells the people you choose under "Reports without an alarm", and leaves the alarm alone. Each zone goes by its own state, so in a Partial alarm its Disarmed zones follow the second choice. While the alarm itself is Disarmed it cannot go off, so what is set to Alarm follows the second choice in every zone, also in one that is Armed.</p>
    <div data-react></div>
    <p class="owa-muted own-warn" data-react-none hidden>Nothing is set to Alarm, so this alarm never goes off.</p>
    <p class="owa-muted own-warn" data-react-nobody hidden>Nobody gets the reports yet. Choose who does under "Reports without an alarm".</p>`;

  function rowsHtml(draft) {
    const group = (type, when, options) => `<div class="owr-choice"><span class="owr-when">While ${when === "armed" ? "Armed" : "Disarmed"}</span><div class="owr-seg" role="group" aria-label="${esc(TYPES[type])} while the zone is ${when === "armed" ? "Armed" : "Disarmed"}">${
      options.map(o => `<button type="button" data-react-type="${type}" data-react-when="${when}" value="${o}" class="${o}" aria-pressed="${choice(draft, type, when) === o}">${CHOICES[o]}</button>`).join("")}</div></div>`;
    return `<div class="owr-row owr-head" aria-hidden="true"><span></span><span class="armed">While the zone is Armed</span><span class="disarmed">While the zone is Disarmed</span></div>`
      + Object.keys(TYPES).map(t => `<div class="owr-row"><b>${TYPES[t]}${HINTS[t] ? `<small>${HINTS[t]}</small>` : ""}</b>${group(t, "armed", ["alarm", "report", "none"])}${group(t, "disarmed", ["report", "none"])}</div>`).join("");
  }

  const reportsHtml = () => `
    <p class="owa-muted">What is set to Report above goes here, with a camera picture. The alarm does not show as Triggered, no sirens or lights turn on, and a phone on silent stays silent. A phone is told at once. The email comes when the visit is over, or after 15 minutes if it is still going on.</p>
    <div class="owr-two">
      <fieldset class="owa-pick"><legend>Notify</legend><div class="owa-tree" data-dr-list="phones"><div class="owa-muted">Loading…</div></div></fieldset>
      <fieldset class="owa-pick"><legend>Email</legend><div class="owa-tree" data-dr-list="emails"><div class="owa-muted">Loading…</div></div></fieldset>
    </div>
    <label class="owa-field" style="margin-top:14px"><span>Minutes with nothing seen before a report is sent. The same zone within this time is one report.</span><input class="owa-input" type="number" min="1" max="60" data-dr-gap></label>
    <p class="owa-muted">Someone who walks from zone to zone gives one report with their path, also when the zones belong to different alarms. Zones that are not near each other give separate reports.</p>
    <button type="button" class="own-test" data-dr-joined>Joined reports, set once for the whole home</button>
    <fieldset class="owa-pick"><legend>Only send reports when</legend>
      <p class="owa-muted">Tick none to always send them. When you tick more than one, all of them must be true at the moment something is seen.</p>
      <label class="own-row"><input type="checkbox" data-dr-limit="night"><span>It is night (sunset to sunrise)</span></label>
      <label class="own-row"><input type="checkbox" data-dr-limit="entity"><span>A toggle, switch or sensor is on or off</span></label>
      <div class="owr-more" data-dr-more="entity" hidden></div>
      <label class="own-row"><input type="checkbox" data-dr-limit="people"><span>People are home or away</span></label>
      <div class="owr-more" data-dr-more="people" hidden></div>
    </fieldset>
    <button type="button" class="own-test" data-dr-test>Send a test report</button> <span class="own-result" role="status" data-dr-said></span>`;

  const PEOPLE = { "any away": "Any of them is away", "all away": "All of them are away", "any home": "Any of them is home", "all home": "All of them are home" };
  function peopleHtml(r, states) {
    const chosen = r.people || [], name = id => states[id]?.attributes?.friendly_name || id;
    const ids = [...new Set([...chosen, ...Object.keys(states).filter(id => id.startsWith("person."))])].sort((a, b) => name(a).localeCompare(name(b)));
    if (!ids.length) return '<p class="own-help">Home Assistant has no people. Add them there under Settings, People.</p>';
    const now = `${r.people_match === "all" ? "all" : "any"} ${r.people_state === "home" ? "home" : "away"}`;
    return ids.map(id => `<label class="own-row"><input type="checkbox" data-dr-person value="${esc(id)}" ${chosen.includes(id) ? "checked" : ""}><span>${esc(name(id))}${states[id] ? "" : " (not in Home Assistant now)"}</span></label>`).join("")
      + `<label class="own-field"><span>Send when</span><select data-dr-people>${Object.entries(PEOPLE).map(([v, text]) => `<option value="${v}" ${v === now ? "selected" : ""}>${text}</option>`).join("")}</select></label>
      <p class="own-help" data-dr-nobody ${chosen.length ? "hidden" : ""}>Tick at least one person, or this limit is not used.</p>`;
  }

  // panel: the whole editor. What a section is about can change in the other one.
  function wire(panel, draft, states) {
    const react = panel.querySelector("[data-part=filters]"), root = panel.querySelector("[data-part=detections]");
    const $ = sel => root.querySelector(sel);
    const r = reports(draft);
    const notes = () => {
      react.querySelector("[data-react-none]").hidden = Object.values(draft.trigger_filters).some(Boolean);
      react.querySelector("[data-react-nobody]").hidden = !reported(draft).length || !!(r.phones?.length || r.emails?.length);
    };
    react.querySelector("[data-react]").innerHTML = rowsHtml(draft);
    react.querySelector("[data-react]").onclick = e => {
      const b = e.target.closest("[data-react-type]");
      if (!b) return;
      choose(draft, b.dataset.reactType, b.dataset.reactWhen, b.value);
      for (const x of b.parentElement.children) x.setAttribute("aria-pressed", x === b);
      notes();
    };

    $("[data-dr-gap]").value = r.gap_min || 5;
    $("[data-dr-gap]").onchange = e => { r.gap_min = Math.min(Math.max(Math.round(Number(e.target.value)) || 5, 1), 60); e.target.value = r.gap_min; };

    const limit = name => $(`[data-dr-limit=${name}]`), more = name => $(`[data-dr-more=${name}]`);
    limit("night").checked = !!r.night;
    limit("night").onchange = e => { r.night = e.target.checked; };
    const drawEntity = () => {
      more("entity").hidden = !limit("entity").checked;
      if (more("entity").hidden) { more("entity").innerHTML = ""; return; }
      const ids = Object.keys(states).filter(id => OW_OnOffPicker.DOMAINS.includes(id.split(".")[0]));
      OW_OnOffPicker.mount(more("entity"), { entity: r.entity, state: r.entity_state, ids, states, label: "Send only while it is", changed: (entity, state) => { r.entity = entity; r.entity_state = state; } });
    };
    limit("entity").checked = !!r.entity;
    limit("entity").onchange = e => { if (!e.target.checked) { r.entity = ""; r.entity_state = "on"; } drawEntity(); };
    const drawPeople = () => {
      more("people").hidden = !limit("people").checked;
      more("people").innerHTML = limit("people").checked ? peopleHtml(r, states) : "";
    };
    limit("people").checked = !!r.people?.length;
    limit("people").onchange = e => { if (!e.target.checked) r.people = []; drawPeople(); };
    more("people").onchange = e => {
      if ("drPerson" in e.target.dataset) {
        r.people = [...more("people").querySelectorAll("[data-dr-person]:checked")].map(x => x.value);
        more("people").querySelector("[data-dr-nobody]").hidden = r.people.length > 0;
      } else [r.people_match, r.people_state] = e.target.value.split(" ");
    };
    // Drawn on opening: a home can have hundreds of sensors.
    const drawMore = () => { if (root.open) { drawEntity(); drawPeople(); } };
    root.addEventListener("toggle", drawMore);
    drawMore();

    $("[data-dr-joined]").onclick = () => openZoneLinks();
    $("[data-dr-test]").onclick = async e => {
      const button = e.currentTarget, say = text => { $("[data-dr-said]").textContent = text; };
      button.disabled = true;
      say("Sending…");
      try {
        const answer = await fetch(apiPath("ow/detection-reports/test"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(draft) });
        const data = await answer.json().catch(() => ({}));
        if (!answer.ok) throw new Error(data.error || `Overwatch answered ${answer.status}`);
        const sent = data.results.filter(x => x.ok).map(x => nameOf(x.target));
        say([sent.length && `Sent to ${sent.join(", ")}.`, ...data.results.filter(x => !x.ok).map(x => `${nameOf(x.target)} failed: ${x.error}.`)].filter(Boolean).join(" "));
      } catch (err) { say(`Not sent: ${err.message}`); }
      button.disabled = false;
    };
    notes();
    loadTargets(root, r, () => {
      notes();
      root.querySelector("[data-part-summary]").textContent = reportsSummary(draft);
    });
  }

  async function loadTargets(root, r, changed) {
    const get = async path => { const a = await fetch(apiPath(path), { cache: "no-store" }); if (!a.ok) throw new Error(`Overwatch answered ${a.status}`); return a.json(); };
    const host = key => root.querySelector(`[data-dr-list=${key}]`);
    let phones, all;
    try { [phones, { targets: all }] = await Promise.all([get("ow/notify-targets"), get("ow/alarm-reports")]); }
    catch (err) { for (const key of ["phones", "emails"]) host(key).innerHTML = `<div class="owa-muted">Could not load the list: ${esc(err.message)}</div>`; return; }
    const emails = all.filter(t => t.email), isEmail = new Set(emails.map(t => t.id));
    names = Object.fromEntries([...all, ...phones].filter(t => t.name && t.name !== t.id).map(t => [t.id, t.name]));
    const ids = { phones: phones.map(t => t.id).filter(id => !isEmail.has(id)), emails: emails.map(t => t.id) };
    for (const key of ["phones", "emails"]) {
      const chosen = r[key] || [], gone = chosen.filter(id => !ids[key].includes(id));
      const row = id => `<label class="owa-row"><input type="checkbox" value="${esc(id)}" ${chosen.includes(id) ? "checked" : ""}><span title="${esc(id)}">${esc(nameOf(id))}${gone.includes(id) ? " (not in Home Assistant now)" : ""}</span></label>`;
      const list = [...gone, ...ids[key]], main = key === "emails" ? list : list.filter(id => isPhone(id) || chosen.includes(id)), others = list.filter(id => !main.includes(id));
      host(key).innerHTML = (main.map(row).join("") || `<div class="owa-muted">${key === "emails" ? "No email addresses found. Add Home Assistant's SMTP integration first." : "No phones found. Install the Home Assistant app on a phone and sign in."}</div>`)
        + (others.length ? `<details><summary class="owa-muted">Groups and others, which get the words only</summary>${others.map(row).join("")}</details>` : "");
      host(key).onchange = () => { r[key] = [...host(key).querySelectorAll("input:checked")].map(x => x.value); changed(); };
    }
    changed();
  }

  return { html, reportsHtml, wire, summary, reportsSummary };
})();
