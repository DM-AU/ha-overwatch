/* HA Overwatch: the phone notification settings shared by the alarm editor and the Automation Editor (D-053): who to notify,
 * critical alert, camera picture, buttons and "Send test". It edits an options object:
 * { targets: [notify action or entity], critical, picture, buttons: [kind], minutes, camera }. What they mean is in
 * server-modules/core/notify-message.js. Classic script. */
const OW_NotifyOptions = (() => {
  const MAX_BUTTONS = 3;
  const DISARMS = ["disarm_zone", "pause", "disarm_alarm"];
  const BUTTONS = { disarm_zone: "Turn the zone off", pause: "Disarm the alarm for a while", disarm_alarm: "Disarm the alarm", silence: "Silence sirens" };
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  const isPhone = t => t.startsWith("notify.mobile_app_");
  const capital = s => s.charAt(0).toUpperCase() + s.slice(1);
  const nameOf = t => _names[t] || capital(t.replace(/^notify\.(mobile_app_)?/, "").replace(/_/g, " "));

  const defaults = () => ({ targets: [], critical: false, picture: true, buttons: ["disarm_zone", "pause", "silence"], minutes: 30 });

  let _targets = [], _names = {};
  // Resolves to true when Home Assistant's list is there.
  async function load() {
    try {
      const r = await fetch(apiPath("ow/notify-targets"), { cache: "no-store" });
      if (r.ok) {
        const list = await r.json();
        _targets = list.map(t => t.id);
        _names = Object.fromEntries(list.map(t => [t.id, t.name]));
      }
    } catch {}
    return _targets.length > 0;
  }

  const check = (attrs, on, label, off) => `<label class="own-row${off ? " off" : ""}"><input type="checkbox" ${attrs} ${on ? "checked" : ""} ${off ? "disabled" : ""}><span>${label}</span></label>`;

  function targetsHtml(o) {
    const all = [...new Set([...o.targets, ..._targets])].sort((a, b) => isPhone(b) - isPhone(a) || nameOf(a).localeCompare(nameOf(b), undefined, { numeric: true }));
    const group = (title, list) => list.length ? `<div class="own-group">${title}</div>${list.map(t => check(`data-own-target value="${esc(t)}"`, o.targets.includes(t), `<span title="${esc(t)}">${esc(nameOf(t))}</span>${_targets.length && !_targets.includes(t) ? " (not in Home Assistant now)" : ""}`)).join("")}` : "";
    return group("Phones and tablets", all.filter(isPhone)) + group("Email, groups and others: words only", all.filter(t => !isPhone(t)))
      || '<p class="own-help">Nobody to notify was found. Install the Home Assistant app on a phone and sign in, then open this again.</p>';
  }

  // needsPin: an alarm that asks for a PIN, which a phone notification cannot do.
  // cameras: [{ id, name }] to choose from, or left out when the picture always comes from the zone.
  function detailsHtml(o, needsPin, cameras) {
    const allowed = kind => !(needsPin && DISARMS.includes(kind));
    const chosen = o.buttons.filter(allowed);
    return `
      ${check("data-own-critical", o.critical, "Critical alert: make a sound even when the phone is on silent or Do Not Disturb")}
      ${check("data-own-picture", o.picture, "Camera picture, and live pictures when opened on an iPhone")}
      ${cameras && o.picture ? `<label class="own-field"><span>Camera</span><select data-own-camera><option value="">The camera of the zone that started it</option>${cameras.map(c => `<option value="${esc(c.id)}" ${c.id === o.camera ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select></label>` : ""}
      <p class="own-help">The words are sent at once. The picture follows a moment later, without a second sound.</p>
      <div class="own-group">Buttons on the notification, up to three</div>
      ${Object.entries(BUTTONS).map(([kind, label]) => check(`data-own-button value="${kind}"`, chosen.includes(kind), label, !allowed(kind) || (chosen.length >= MAX_BUTTONS && !chosen.includes(kind)))).join("")}
      ${chosen.includes("pause") ? `<label class="own-field"><span>Minutes to disarm for</span><input type="number" min="1" max="1440" data-own-minutes value="${o.minutes || 30}"></label>` : ""}
      <p class="own-help">${cameras ? "These buttons need a zone or alarm to have started the automation. " : ""}${needsPin ? "This alarm asks for a PIN, which a notification cannot do, so it has no buttons to disarm or to turn the zone off. " : ""}The phone must be unlocked to use a button, and buttons stop working after 30 minutes. Tapping the notification opens Overwatch.</p>`;
  }

  /* Fills `host` and keeps it up to date. opts: options (edited in place), needsPin(), changed(),
   * cameras: [{ id, name }] to offer a choice; test() -> what else to send to /ow/notify-test, for "Send test", or left out for no test button. */
  function mount(host, opts) {
    const o = Object.assign(opts.options, { ...defaults(), ...opts.options });
    host.classList.add("own");
    host.innerHTML = `<div class="own-targets"></div><div class="own-details"></div>${opts.test ? '<button type="button" class="own-test">Send test</button> <span class="own-result" role="status"></span>' : ""}`;
    const part = c => host.querySelector(c);
    const draw = () => {
      part(".own-details").innerHTML = o.targets.length ? detailsHtml(o, !!opts.needsPin?.(), opts.cameras) : "";
      if (opts.test) part(".own-test").hidden = !o.targets.length;
    };
    const drawTargets = () => { part(".own-targets").innerHTML = targetsHtml(o); };
    drawTargets(); draw();
    load().then(found => { if (found && host.isConnected) drawTargets(); });

    host.oninput = host.onchange = e => {
      const el = e.target, d = el.dataset;
      const ticked = sel => [...host.querySelectorAll(`${sel}:checked`)].map(x => x.value);
      if ("ownMinutes" in d) o.minutes = Math.min(Math.max(Math.round(Number(el.value)) || 30, 1), 1440);
      else if (e.type === "input") return;
      else if ("ownTarget" in d) { o.targets = ticked("[data-own-target]"); draw(); }
      else if ("ownCritical" in d) o.critical = el.checked;
      else if ("ownPicture" in d) { o.picture = el.checked; draw(); host.querySelector("[data-own-picture]").focus(); }
      else if ("ownCamera" in d) o.camera = el.value;
      else if ("ownButton" in d) { o.buttons = ticked("[data-own-button]"); draw(); host.querySelector(`[data-own-button][value="${el.value}"]`).focus(); }
      opts.changed?.();
    };
    if (opts.test) part(".own-test").onclick = async e => {
      const btn = e.currentTarget, say = text => { part(".own-result").textContent = text; };
      btn.disabled = true; say("Sending…");
      try {
        const buttons = opts.needsPin?.() ? o.buttons.filter(b => !DISARMS.includes(b)) : o.buttons;
        const r = await fetch(apiPath("ow/notify-test"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...opts.test(), options: { ...o, buttons } }) });
        const data = await r.json().catch(() => ({}));
        say(r.ok ? resultText(data) : `Not sent: ${data.error || r.status}`);
      } catch { say("Not sent: Overwatch cannot be reached."); }
      btn.disabled = false;
    };
  }

  function resultText({ results, picture, live }) {
    const sent = results.filter(r => r.ok).map(r => nameOf(r.target)), failed = results.filter(r => !r.ok);
    return [
      sent.length && `Sent to ${sent.join(", ")}.`,
      ...failed.map(r => `${nameOf(r.target)} failed: ${r.error}.`),
      picture === "sent" ? "The picture was sent too." : picture === "no camera" ? "No picture: these zones have no camera." : picture && `No picture: ${picture}.`,
      picture === "sent" && live && (live.slow === "restart" ? "On an iPhone live video takes some seconds to start. Restart Home Assistant once, and the picture is there at once, followed by live pictures." : `Live video from ${live.camera} will be slow, because ${live.slow === "large" ? "only its full-size video was found" : "it has no live video in Home Assistant"}. Choose a low-res camera for it in the Zone Editor.`),
    ].filter(Boolean).join(" ");
  }

  function summary(o) {
    if (!o?.targets?.length) return "";
    const names = o.targets.map(nameOf);
    return [names.slice(0, 3).join(", ") + (names.length > 3 ? ` and ${names.length - 3} more` : ""), o.critical && "critical"].filter(Boolean).join(", ");
  }

  return { mount, load, summary, defaults, nameOf };
})();
