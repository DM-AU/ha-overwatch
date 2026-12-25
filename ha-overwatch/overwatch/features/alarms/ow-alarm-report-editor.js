/* HA Overwatch: the "Incident report by email" section of the alarm editor (D-054). It edits draft.report:
 * { enabled, targets: [notify entity or action], disarmed_zones: false to leave those out,
 * area_cameras: true for a picture from the other cameras nearby when the alarm is triggered, lead_min: minutes before the alarm that are included }. The server records and sends (server-modules/core/incident-reports.js).
 * How long pictures are kept, the largest email and the address for links are settings for every alarm, saved as soon as they are changed.
 * Classic script; loaded before modules/ow-alarms.js, which calls it. */
const OW_AlarmReportEditor = (() => {
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  let names = {};   // target id -> name, once loaded

  const html = draft => `
      <label class="owa-row"><input type="checkbox" id="owaReport" ${draft.report?.enabled ? "checked" : ""}><span>Email a report when this alarm has gone off</span></label>
      <p class="owa-muted">It says what set the alarm off, what was detected and when, and who disarmed it, with pictures from the cameras that saw it: when each detection starts, just before it ends, and once a minute while it goes on. The email shows a selection; the attached PDF has every picture. When it is too big to email, you get a link to it that opens in Home Assistant and needs a sign-in. It is sent when the alarm is over: just after it is disarmed, or once it has been clear for two minutes. If it is still going after 15 minutes, you get what there is so far, and the full report at the end. Alarms that go off together share one report.</p>
      <fieldset class="owa-pick"><legend>Send it to</legend><div class="owa-tree" id="owaReportTargets"><div class="owa-muted">Loading…</div></div></fieldset>
      <label class="owa-row" style="margin-top:10px"><input type="checkbox" id="owaReportDisarmed" ${draft.report?.disarmed_zones === false ? "" : "checked"}><span>Include this alarm's disarmed zones</span></label>
      <p class="owa-muted">What they detected, marked as disarmed. The report then also shows how someone got to the alarm: the zones they came through, of any alarm, on the floor plan and with a picture of each.</p>
      <label class="owa-row" style="margin-top:10px"><input type="checkbox" id="owaReportAround" ${draft.report?.area_cameras ? "checked" : ""}><span>Also show the other cameras in the area</span></label>
      <p class="owa-muted">One small picture from each, at the moment the alarm is triggered. The area is the zone group where it was triggered, as far as this alarm covers it. After that, those cameras only take a picture when they detect something themselves.</p>
      <label class="owa-field" style="margin-top:10px"><span>Minutes before the alarm to include from its other zones. 0 leaves out anything before the alarm, except the way someone came.</span><input id="owaReportLead" class="owa-input" type="number" min="0" max="60" value="${esc(draft.report?.lead_min ?? 1)}"></label>
      <label class="owa-field" style="margin-top:10px"><span>Days to keep the pictures and PDFs, for every alarm</span><input id="owaReportDays" class="owa-input" type="number" min="1" max="365" disabled></label>
      <label class="owa-field" style="margin-top:10px"><span>Largest email in MB, for every alarm. A bigger report is sent as a link. Gmail accepts 25 MB, many others 20.</span><input id="owaReportMax" class="owa-input" type="number" min="5" max="50" disabled></label>
      <label class="owa-field" style="margin-top:10px"><span>Address of Home Assistant for that link, if it is not the one in Home Assistant's own settings</span><input id="owaReportLink" class="owa-input" type="url" placeholder="https://home.example.com" disabled></label>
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

    const setting = (id, key, saved) => {
      const input = $(id);
      input.value = data[key];
      input.disabled = false;
      input.onchange = async () => {
        try { input.value = (await api("ow/alarm-reports", { [key]: input.value }))[key]; say(saved(input.value)); }
        catch (err) { say(`Not saved: ${err.message}`); }
      };
    };
    setting("#owaReportDays", "keep_days", v => `Pictures and PDFs are kept for ${v} days.`);
    setting("#owaReportMax", "max_email_mb", v => `Reports up to ${v} MB are emailed whole.`);
    setting("#owaReportLink", "link_url", v => v ? `Links go to ${v}.` : "Links go to the address in Home Assistant's settings.");
    if (data.last && !data.last.ok) say(`The last report could not be sent (${new Date(data.last.at).toLocaleString()}): ${data.last.error}${data.waiting ? " Overwatch keeps trying for a day." : ""}`);
    else if (data.last) say(`Last report sent ${new Date(data.last.at).toLocaleString()}.`);
  }

  return { html, wire, summary };
})();
