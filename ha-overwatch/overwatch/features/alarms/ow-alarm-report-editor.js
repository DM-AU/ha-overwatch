/* HA Overwatch: the "Incident report by email" section of the alarm editor (D-054). It edits draft.report:
 * { enabled, targets: [notify entity or action], disarmed_zones: false to leave those out }. The server records and sends (server-modules/core/incident-reports.js).
 * How long pictures are kept is one setting for every alarm, saved as soon as it is changed.
 * Classic script; loaded before modules/ow-alarms.js, which calls it. */
const OW_AlarmReportEditor = (() => {
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  let names = {};   // target id -> name, once loaded

  const html = draft => `
      <label class="owa-row"><input type="checkbox" id="owaReport" ${draft.report?.enabled ? "checked" : ""}><span>Email a report when this alarm has gone off</span></label>
      <p class="owa-muted">It says what set the alarm off, what was detected and when, and who disarmed it, with camera pictures from those zones. The same report is attached as a PDF. It is sent when the alarm is over: just after it is disarmed, or once it has been clear for two minutes. If it is still going after 15 minutes, you get what there is so far, and the full report at the end. Alarms that go off together share one report.</p>
      <fieldset class="owa-pick"><legend>Send it to</legend><div class="owa-tree" id="owaReportTargets"><div class="owa-muted">Loading…</div></div></fieldset>
      <label class="owa-row" style="margin-top:10px"><input type="checkbox" id="owaReportDisarmed" ${draft.report?.disarmed_zones === false ? "" : "checked"}><span>Include this alarm's disarmed zones</span></label>
      <p class="owa-muted">What they detected from 5 minutes before the alarm went off until it is over, marked as disarmed. Camera pictures are only from when it went off.</p>
      <label class="owa-field" style="margin-top:10px"><span>Days to keep the pictures and PDFs, for every alarm</span><input id="owaReportDays" class="owa-input" type="number" min="1" max="365" disabled></label>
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
    $("#owaReportTest").onclick = async e => {
      const button = e.currentTarget;
      button.disabled = true;
      say("Taking pictures and sending…");
      try {
        const r = await api("ow/alarm-reports/test", draft);
        say(`Test report sent with ${r.pictures} picture${r.pictures === 1 ? "" : "s"}${r.pdf ? " and the PDF" : ", but without the PDF: see the add-on log"}.${r.failed.length ? ` No picture from ${r.failed.join("; ")}.` : ""}`);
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

    const days = $("#owaReportDays");
    days.value = data.keep_days;
    days.disabled = false;
    days.onchange = async () => {
      try { await api("ow/alarm-reports", { keep_days: days.value }); say(`Pictures and PDFs are kept for ${days.value} days.`); }
      catch (err) { say(`Not saved: ${err.message}`); }
    };
    if (data.last && !data.last.ok) say(`The last report could not be sent (${new Date(data.last.at).toLocaleString()}): ${data.last.error}${data.waiting ? " Overwatch keeps trying for a day." : ""}`);
    else if (data.last) say(`Last report sent ${new Date(data.last.at).toLocaleString()}.`);
  }

  return { html, wire, summary };
})();
