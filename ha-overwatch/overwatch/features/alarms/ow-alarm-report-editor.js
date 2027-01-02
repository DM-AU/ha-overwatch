/* HA Overwatch: "After the triggered event" under Alerts in the alarm editor (D-054). It edits draft.report:
 * { enabled, targets: [notify entity or action], nearby: false for only the zones where it was triggered (D-138), disarmed_zones: false to leave those out,
 * area_cameras: true for a picture from the other cameras nearby, here and in the reports of what is set to Report (D-134), lead_min: minutes before the alarm that are included }. The server records and sends (server-modules/core/incident-reports.js).
 * What counts for every alarm (the largest email, the address for links) is on the Reports page, and how long reports are kept in the History (D-112).
 * Classic script; loaded before modules/ow-alarms.js, which calls it. */
const OW_AlarmReportEditor = (() => {
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  let names = {};   // target id -> name, once loaded

  const html = draft => `
      <label class="owa-row"><input type="checkbox" id="owaReport" ${draft.report?.enabled ? "checked" : ""}><span>Email a report when this alarm was triggered</span></label>
      <p class="owa-muted">It says what triggered the alarm, what was detected and when, and who disarmed it, with pictures from the cameras that saw it: when each detection starts, just before it ends, and once a minute while it goes on. The email shows a selection; the attached PDF has every picture. When it is too big to email, you get a link to it that opens in Home Assistant and needs a sign-in. It is sent when the alarm is over: just after it is disarmed, or once it has been clear for two minutes. If it is still going after 15 minutes, you get what there is so far, and the full report at the end. Alarms that are triggered together share one report.</p>
      <fieldset class="owa-pick"><legend>Send it to</legend><div class="owa-tree" id="owaReportTargets"><div class="owa-muted">Loading…</div></div></fieldset>
      <label class="owa-row" style="margin-top:10px"><input type="checkbox" id="owaReportNearby" ${draft.report?.nearby === false ? "" : "checked"}><span>Also show what other zones detected</span></label>
      <p class="owa-muted">The zones someone came through, and this alarm's other zones. Untick it for a report with only the zones where the alarm was triggered. Alarms that are triggered together share one report, which has this when one of them has it ticked.</p>
      <div data-report-nearby style="margin-left:28px" ${draft.report?.nearby === false ? "hidden" : ""}>
      <label class="owa-row"><input type="checkbox" id="owaReportDisarmed" ${draft.report?.disarmed_zones === false ? "" : "checked"}><span>Include this alarm's zones that are off</span></label>
      <p class="owa-muted">What they detected, marked as off. The report then also shows how someone got to the alarm: the zones they came through, of any alarm, on the floor plan and with a picture of each.</p>
      <label class="owa-field" style="margin-top:10px"><span>Minutes before the alarm to include from its other zones. 0 leaves out anything before the alarm, except the way someone came.</span><input id="owaReportLead" class="owa-input" type="number" min="0" max="60" value="${esc(draft.report?.lead_min ?? 1)}"></label>
      </div>
      <label class="owa-row" style="margin-top:10px"><input type="checkbox" id="owaReportAround" ${draft.report?.area_cameras ? "checked" : ""}><span>Also show the other cameras in the area</span></label>
      <p class="owa-muted">This also counts for the emails about what is set to Report. One small picture from each, at the moment the alarm is triggered or, for what is set to Report, up to three when something is detected. The area is the zone group where it was triggered, as far as this alarm covers it. After that, those cameras only take a picture when they detect something themselves.</p>
      <button type="button" class="owa-btn" id="owaReportTest" style="margin:10px 0">Send a test report</button>
      <p class="owa-muted" id="owaReportStatus" role="status"></p>`;

  function summary(draft) {
    if (!draft.report?.enabled) return "Off";
    const to = draft.report.targets || [];
    return to.length ? `To ${to.map(id => names[id] || id).join(", ")}` : "On, but choose who gets it";
  }

  const api = async (path, body) => {
    const r = await fetch(apiPath(path), body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { cache: "no-store" });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || `Overwatch answered ${r.status}`);
    return data;
  };

  async function wire(root, draft) {
    const $ = id => root.querySelector(id);
    const say = text => { $("#owaReportStatus").textContent = text; };
    const report = () => (draft.report ||= { enabled: false, targets: [] });
    $("#owaReport").onchange = e => { report().enabled = e.target.checked; };
    $("#owaReportNearby").onchange = e => { report().nearby = e.target.checked; $("[data-report-nearby]").hidden = !e.target.checked; };
    $("#owaReportDisarmed").onchange = e => { report().disarmed_zones = e.target.checked; };
    $("#owaReportAround").onchange = e => { report().area_cameras = e.target.checked; };
    $("#owaReportLead").onchange = e => {
      const min = Math.round(Number(e.target.value));
      report().lead_min = e.target.value === "" || !(min >= 0) ? 1 : Math.min(min, 60);
      e.target.value = report().lead_min;
    };
    $("#owaReportTest").onclick = async e => {
      const button = e.currentTarget;
      button.disabled = true;
      say("Taking pictures and sending…");
      try {
        const r = await api("ow/alarm-reports/test", draft);
        say(`Test report sent with ${r.pictures} picture${r.pictures === 1 ? "" : "s"}${r.pdf ? " and the PDF" : ", but without the PDF: see the add-on log"}.${r.link_note ? ` ${r.link_note}` : ""}${r.failed.length ? ` No picture from ${r.failed.join("; ")}.` : ""}`);
      } catch (err) { say(`Test not sent: ${err.message}`); }
      button.disabled = false;
    };

    let data;
    try { data = await api("ow/alarm-reports"); }
    catch (err) { $("#owaReportTargets").innerHTML = `<div class="owa-muted">Could not load the list: ${esc(err.message)}</div>`; return; }
    names = Object.fromEntries(data.targets.map(t => [t.id, t.name]));
    const chosen = draft.report?.targets || [];
    const gone = chosen.filter(id => !names[id]).map(id => ({ id, name: `${id} (not found)` }));
    const row = t => `<label class="owa-row"><input type="checkbox" data-report-to value="${esc(t.id)}" ${chosen.includes(t.id) ? "checked" : ""}><span title="${esc(t.id)}">${esc(t.name)}</span></label>`;
    const emails = data.targets.filter(t => t.email), others = data.targets.filter(t => !t.email);
    $("#owaReportTargets").innerHTML = [...gone, ...emails].map(row).join("")
      + (emails.length ? "" : '<div class="owa-muted">No email addresses found. Add Home Assistant\'s SMTP integration to get the full report with pictures.</div>')
      + (others.length ? `<details ${others.some(t => chosen.includes(t.id)) ? "open" : ""}><summary class="owa-muted">Others, which get the text without pictures</summary>${others.map(row).join("")}</details>` : "");
    root.querySelectorAll("[data-report-to]").forEach(box => {
      box.onchange = () => { report().targets = [...root.querySelectorAll("[data-report-to]:checked")].map(x => x.value); };
    });
    $("[data-part-summary]").textContent = summary(draft);

    if (data.last && !data.last.ok) say(`The last report could not be sent (${new Date(data.last.at).toLocaleString()}): ${data.last.error}${data.waiting ? " Overwatch keeps trying for a day." : ""}`);
    else if (data.last) say(`Last report sent ${new Date(data.last.at).toLocaleString()}.`);
  }

  return { html, wire, summary };
})();
