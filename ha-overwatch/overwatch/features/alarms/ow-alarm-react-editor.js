/* HA Overwatch: two sections of the alarm editor (D-076, D-099). "Reacts to": what each kind of detection does while the
 * alarm is Armed and the zone on, while the alarm is Disarmed and the zone on, and while the zone is off. "For what is set to
 * Report", under Alerts: who gets those reports, and when. It edits draft.trigger_filters (what triggers the alarm),
 * draft.detection_actions and draft.detection_reports, described in server-modules/core/alarm-choices.js and detection-visits.js. Classic script; loaded before modules/ow-alarms.js, which calls it. */
const OW_AlarmReactEditor = (() => {
  const TYPES = { person: "Person", animal: "Animal", vehicle: "Vehicle", motion: "Motion", door: "Door", window: "Window", smoke: "Smoke", gas: "Gas / CO", sound: "Sound" };
  const HINTS = { sound: "Talking, barking, crying, glass breaking" };
  const CHOICES = { trigger: "Trigger", report: "Report", actions: "Actions" };
  // Each button is on or off by itself, but Trigger and Report exclude each other, and Actions goes along with Trigger (D-129).
  const WHEN = { armed: ["Armed, zone on", "Trigger or Report, with or without Actions", ["trigger", "report", "actions"]], disarmed: ["Disarmed, zone on", "one, both or neither", ["report", "actions"]], off: ["Zone off", "one, both or neither", ["report", "actions"]] };
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  const isPhone = t => t.startsWith("notify.mobile_app_");
  let names = {};   // target id -> name, once loaded

  const reports = draft => (draft.detection_reports ||= {});
  const kinds = (draft, when) => draft.detection_reports?.[when] || [];
  // An alarm that is new here runs its actions for whatever triggers it.
  function actions(draft) {
    const own = () => Object.keys(TYPES).filter(t => draft.trigger_filters[t]);
    return (draft.detection_actions ||= { armed: own(), disarmed: own(), off: own() });
  }
  // Without `off` the server takes the choices for ones from before 0.05.37.27.
  function prepare(draft) { reports(draft).off ||= []; actions(draft).armed ||= Object.keys(TYPES).filter(t => draft.trigger_filters[t]); }
  const triggers = (draft, type) => draft.trigger_filters[type] === true;
  function isChosen(draft, type, when, value) {
    if (value === "trigger") return triggers(draft, type);
    if (value === "actions") return (actions(draft)[when] || []).includes(type);
    const reported = !(when === "armed" && triggers(draft, type)) && kinds(draft, when).includes(type);
    return reported;
  }
  const put = (list, type, on) => [...(list || []).filter(t => t !== type), ...(on ? [type] : [])];
  function choose(draft, type, when, value) {
    if (when === "armed") {
      const act = actions(draft), on = !isChosen(draft, type, when, value), was = triggers(draft, type);   // before what triggers the alarm changes
      if (value === "actions") { act.armed = put(act.armed, type, on); return; }
      draft.trigger_filters[type] = value === "trigger" && on;
      reports(draft).armed = put(kinds(draft, "armed"), type, value === "report" && on);
      if (was !== triggers(draft, type)) act.armed = put(act.armed, type, !was);
    } else {
      const lists = value === "actions" ? actions(draft) : reports(draft);
      lists[when] = put(lists[when], type, !isChosen(draft, type, when, value));
    }
  }
  const namesOf = types => types.map(t => TYPES[t]).join(", ");
  // Kinds that run actions while Armed without triggering the alarm.
  const quietKinds = draft => Object.keys(TYPES).filter(t => !triggers(draft, t) && isChosen(draft, t, "armed", "actions"));
  const quietWithout = draft => {
    const list = draft.responses?.shared?.actions || [], kinds = quietKinds(draft);
    return kinds.length && !list.some(a => a.scopes?.includes("armed_not_triggered")) ? `${namesOf(kinds)}: set to Actions without Trigger, but no action is ticked for "Armed, not triggered", so nothing runs. Tick that under "Actions".` : "";
  };
  const reported = draft => Object.keys(TYPES).filter(t => Object.keys(WHEN).some(when => isChosen(draft, t, when, "report")));

  // when: one tab of the editor (#196). Armed says what triggers the alarm; the others what is reported and what runs actions.
  function summary(draft, when) {
    if (when && when !== "armed") {
      const all = Object.keys(TYPES), report = all.filter(t => isChosen(draft, t, when, "report")), act = all.filter(t => isChosen(draft, t, when, "actions"));
      return [report.length && `Report: ${namesOf(report)}`, act.length && `Actions: ${namesOf(act)}`].filter(Boolean).join(". ") || "Nothing";
    }
    const all = Object.keys(TYPES), trigger = all.filter(t => triggers(draft, t)), report = reported(draft);
    const ignored = all.filter(t => !trigger.includes(t));
    return [
      !ignored.length ? "Trigger: anything detected" : ignored.join() === "sound" ? "Trigger: anything detected except sounds" : trigger.length ? `Trigger: ${namesOf(trigger)}` : "Nothing triggers this alarm",
      !when && report.length && `Report: ${namesOf(report)}`,
      when && (() => { const r = all.filter(t => isChosen(draft, t, "armed", "report")); return r.length && `Report: ${namesOf(r)}`; })(),
      (() => { const a = all.filter(t => isChosen(draft, t, "armed", "actions")); return a.join() !== trigger.join() && (a.length ? `Actions: ${namesOf(a)}` : "No actions"); })(),
    ].filter(Boolean).join(". ");
  }
  function reportsSummary(draft) {
    const r = draft.detection_reports || {}, to = [...(r.phones || []), ...(r.emails || [])];
    if (!reported(draft).length) return to.length ? "Nothing is set to Report" : "Off";
    if (!to.length) return "Choose who gets them";
    const limits = [r.night && "at night", r.entity && "a toggle or sensor", r.people?.length && `people ${r.people_state === "home" ? "home" : "away"}`].filter(Boolean);
    return `To ${to.map(nameOf).join(", ")}${r.emails?.length && r.email_all !== true ? ". By email only what needs checking" : ""}${r.join === "all" ? ". Everything in one report" : ""}${limits.length ? `. Only: ${limits.join(", ")}` : ""}`;
  }
  const nameOf = id => names[id] || id.replace(/^notify\.(mobile_app_)?/, "").replace(/_/g, " ").replace(/^./, c => c.toUpperCase());

  const html = () => `
    <p class="owa-muted">Trigger triggers the alarm. Report tells the people chosen under Alerts, "For what is set to Report", without triggering it. Actions runs the actions ticked for that case under "Actions". Automations can start from any detection, whatever you choose here.</p>
    <p class="owa-muted" data-when="armed">Trigger or Report, with or without Actions. Press none to do nothing. Trigger without Actions triggers the alarm with its alerts and report, but runs none of its actions.</p>
    <div data-react></div>
    <p class="owa-muted own-warn" data-react-quiet hidden></p>
    <p class="owa-muted own-warn" data-react-none hidden>Nothing is set to Trigger, so this alarm is never triggered.</p>
    <p class="owa-muted own-warn" data-react-onezone hidden>This alarm has one zone and is armed when that zone is turned on, so "Disarmed, zone on" is never used. To use it, untick "Arm when all its zones are turned on" under Automatic arming.</p>
    <p class="owa-muted own-warn" data-react-nobody hidden>Nobody gets the reports yet. Choose who does under Alerts, "For what is set to Report".</p>
    <p class="owa-muted own-warn" data-react-checked hidden>Not everything set to Report is emailed: only what needs checking, such as when everyone is out, at night or in a zone that is on. To get all of it by email, choose "Everything that is set to Report" under Alerts, "For what is set to Report".</p>`;

  function rowsHtml(draft) {
    const group = (type, when) => `<div class="owr-choice" data-when="${when}"><span class="owr-when">${WHEN[when][0]}</span><div class="owr-seg" role="group" aria-label="${esc(TYPES[type])}: ${WHEN[when][0]}">${
      WHEN[when][2].map(o => `<button type="button" data-react-type="${type}" data-react-when="${when}" value="${o}" class="${o}" aria-pressed="${isChosen(draft, type, when, o)}">${CHOICES[o]}</button>`).join("")}</div></div>`;
    return `<div class="owr-row owr-head" aria-hidden="true"><span></span>${Object.entries(WHEN).map(([when, [title, how]]) => `<span data-when="${when}">${title}<small>${how}</small></span>`).join("")}</div>`
      + Object.keys(TYPES).map(t => `<div class="owr-row"><b>${TYPES[t]}${HINTS[t] ? `<small>${HINTS[t]}</small>` : ""}</b>${Object.keys(WHEN).map(when => group(t, when)).join("")}</div>`).join("");
  }

  const reportsHtml = () => `
    <p class="owa-muted">What is set to Report under "Reacts to" goes here, whether the alarm is Armed or not, with a camera picture. The alarm is not triggered, and a phone on silent stays silent. A phone is told at once. The email comes when it is over.</p>
    <div class="owr-two">
      <fieldset class="owa-pick"><legend>Notify</legend><div class="owa-tree" data-dr-list="phones"><div class="owa-muted">Loading…</div></div></fieldset>
      <fieldset class="owa-pick"><legend>Email</legend><div class="owa-tree" data-dr-list="emails"><div class="owa-muted">Loading…</div></div></fieldset>
    </div>
    <fieldset class="owa-pick" data-dr-what><legend>Email about</legend>
      <label class="own-row"><input type="radio" name="drWhat" value="check"><span>Only what needs checking (recommended)</span></label>
      <label class="own-row"><input type="radio" name="drWhat" value="all"><span>Everything that is set to Report</span></label>
      <p class="owa-muted">The rest is in the History, and in the Alarm Summary when that is on. What needs checking is set once for the whole home, on the Reports page. Phones are told about everything that is set to Report.</p>
    </fieldset>
    <label class="owa-field" style="margin-top:14px"><span>Minutes with nothing seen before a report is sent</span><input class="owa-input" type="number" min="1" max="60" data-dr-gap></label>
    <label class="own-row"><input type="checkbox" data-dr-sofar><span>Also email what there is so far when something is still being detected after 15 minutes</span></label>
    <p class="owa-muted">The full report still follows when it is over. Untick it for one email only, which can then be over an hour after it began. Phones are told at once either way.</p>
    <fieldset class="owa-pick" data-dr-join><legend>Put in one report</legend>
      <label class="own-row"><input type="radio" name="drJoin" value="place"><span>What happens in one place (recommended)</span></label>
      <p class="owa-muted">The same zone within the minutes above, and on from there to zones near it: someone who walks through gives one report with their path, also when the zones belong to different alarms. How soon the next zone has to see something is set for the whole home on the Reports page, and is 1 minute unless you change it. Anything else is a separate report.</p>
      <label class="own-row"><input type="radio" name="drJoin" value="all"><span>Everything this alarm sees, in any zone</span></label>
      <p class="owa-muted">Until it has seen nothing for the minutes above. Fewer emails, but things that have nothing to do with each other can be in one. If it goes on for an hour, the next report begins. Phones are still alerted for each new place. Other alarms keep their own reports, so someone who gets the same detection from two alarms can get it twice, unless the other alarm already tells all the same people.</p>
    </fieldset>
    <label class="own-row"><input type="checkbox" data-dr-nearby><span>Also show what zones next to it detected</span></label>
    <p class="owa-muted">Where someone probably came from and went to, marked "Next to it", also when no alarm reports that. Untick it for a report with only what is set to Report. What another alarm reports nearby can still join it, as "Put in one report" says, and a report of several alarms has this when one of them has it ticked.</p>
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

  // panel: the whole editor. What a section is about can change in the other one. zoneCount(): zones in the alarm now.
  function wire(panel, draft, states, zoneCount) {
    const react = panel.querySelector("[data-part=filters]"), root = panel.querySelector("[data-part=detections]");
    const $ = sel => root.querySelector(sel);
    const r = reports(draft);
    const notes = () => {
      react.querySelector("[data-react-none]").hidden = Object.values(draft.trigger_filters).some(Boolean);
      const quiet = react.querySelector("[data-react-quiet]"), says = quietWithout(draft);
      quiet.textContent = says;
      quiet.hidden = !says;
      react.querySelector("[data-react-onezone]").hidden = draft.zones_arm === false || zoneCount() !== 1;
      react.querySelector("[data-react-nobody]").hidden = !reported(draft).length || !!(r.phones?.length || r.emails?.length);
      react.querySelector("[data-react-checked]").hidden = !reported(draft).length || !r.emails?.length || r.email_all === true;
    };
    react.querySelector("[data-react]").innerHTML = rowsHtml(draft);
    react.querySelector("[data-react]").onclick = e => {
      const b = e.target.closest("[data-react-type]");
      if (!b) return;
      choose(draft, b.dataset.reactType, b.dataset.reactWhen, b.value);
      for (const x of b.parentElement.children) x.setAttribute("aria-pressed", isChosen(draft, x.dataset.reactType, x.dataset.reactWhen, x.value));
      notes();
    };

    react.addEventListener("toggle", notes);

    $("[data-dr-gap]").value = r.gap_min || 5;
    $("[data-dr-sofar]").checked = r.so_far !== false;
    $("[data-dr-sofar]").onchange = e => { if (e.target.checked) delete r.so_far; else r.so_far = false; };
    $("[data-dr-nearby]").checked = r.nearby !== false;
    $("[data-dr-nearby]").onchange = e => { if (e.target.checked) delete r.nearby; else r.nearby = false; };
    $("[data-dr-gap]").onchange = e => { r.gap_min = Math.min(Math.max(Math.round(Number(e.target.value)) || 5, 1), 60); e.target.value = r.gap_min; };

    $(`[data-dr-join] [value=${r.join === "all" ? "all" : "place"}]`).checked = true;
    $("[data-dr-join]").onchange = e => { r.join = e.target.value; changed(); };

    $(`[data-dr-what] [value=${r.email_all === true ? "all" : "check"}]`).checked = true;
    $("[data-dr-what]").onchange = e => { r.email_all = e.target.value === "all"; changed(); };
    const changed = () => { notes(); root.querySelector("[data-part-summary]").textContent = reportsSummary(draft); };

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
    loadTargets(root, r, changed);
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

  return { isChosen, choose, quietWithout, prepare, html, reportsHtml, wire, summary, reportsSummary };
})();
