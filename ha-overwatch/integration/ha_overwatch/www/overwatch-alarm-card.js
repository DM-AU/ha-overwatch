/* Overwatch alarm card for Home Assistant dashboards (D-043).
 * Shows chosen Overwatch alarms with their three levels (Armed, Disarmed with zones on, Disarmed with zones off, D-106),
 * their zones, "plus" timer buttons, the countdown and Stop, and a tick that
 * clears "Last triggered" everywhere. It talks only to
 * the alarm panel entities and actions in Home Assistant, so a person needs no Overwatch dashboard to use it, and
 * Home Assistant records who pressed what. The integration loads this file on every dashboard (card.py).
 *
 * type: custom:overwatch-alarm-card
 * title: Alarms                 (optional)
 * entities: [alarm_control_panel.overwatch_alarm_front_yard]
 * steps: 15, 30, 60             (optional: minutes on the plus buttons)
 * timed_disarm_only: true       (optional: leave out every button that disarms, or leaves disarmed, with no end)
 * hide_guests: true             (optional: leave out the Guests switch, D-111)
 * hide_armed, hide_disarmed_zones_on, hide_disarmed_zones_off: true   (optional: leave out that level button, #221)
 * hide_zone_list: true          (optional: leave out the list of zones)
 * hide_zone_words: true         (optional: leave the "zones on" and "zones off" words off the level buttons)
 * hide_last_triggered: true     (optional: leave out the "Last triggered" notice; an alarm triggered now still shows)
 * timer_disarm: zones_on        (optional, #222: what "Disarm for" does on this card, zones_on or zones_off;
 *                                left out, the alarm's own choice in Overwatch) */
(() => {
  const TYPE = "overwatch-alarm-card";
  const GUESTS = "switch.overwatch_guests";
  const DEFAULT_STEPS = [15, 30, 60];
  const STATES = {
    disarmed:            { label: "Disarmed",  tone: "off",   icon: "mdi:shield-off" },
    armed_away:          { label: "Armed",     tone: "on",    icon: "mdi:shield-lock" },
    armed_custom_bypass: { label: "Partial",   tone: "part",  icon: "mdi:shield-half-full" },
    arming:              { label: "Arming",    tone: "part",  icon: "mdi:shield-sync" },
    pending:             { label: "Pending",   tone: "pend",  icon: "mdi:shield-alert" },
    triggered:           { label: "Triggered", tone: "alert", icon: "mdi:bell-ring" },
  };
  const FAULT = { label: "Fault", tone: "fault", icon: "mdi:shield-alert" };
  // What triggered an alarm, most urgent first.
  const TRIGGERS = {
    smoke:   ["Smoke", "mdi:smoke-detector-variant-alert"],
    gas:     ["Gas", "mdi:molecule-co"],
    person:  ["Person", "mdi:walk"],
    vehicle: ["Vehicle", "mdi:car"],
    door:    ["Door open", "mdi:door-open"],
    window:  ["Window open", "mdi:window-open-variant"],
    animal:  ["Animal", "mdi:paw"],
    motion:  ["Motion", "mdi:motion-sensor"],
    sound:   ["Sound", "mdi:ear-hearing"],
  };
  const TRIGGER_ORDER = Object.keys(TRIGGERS);
  const MAX_TRIGGERS = 5;
  const FADE_MS = 500;
  const LIST_MAX = 6;   // more zones than this open as a pop-up
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  // Who set a timer, in a colour of its own (D-107 chart, "Who set it"): Home Assistant always the same, any other name
  // always the same of five, none of them a colour that says something about alarms or zones.
  const WHO_HA = "#3949ab", WHO_COLOURS = ["#7b1fa2", "#00695c", "#ad1457", "#6d4c41", "#827717"];
  const whoColour = name => {
    const n = String(name).trim().toLowerCase();
    if (n === "home assistant") return WHO_HA;
    let h = 0;
    for (const c of n) h = (h * 31 + c.codePointAt(0)) >>> 0;
    return WHO_COLOURS[h % WHO_COLOURS.length];
  };
  const whoChip = name => `<span class="who" style="--who:${whoColour(name)}">${esc(name)}</span>`;

  const parseSteps = value => {
    const list = (Array.isArray(value) ? value : String(value ?? "").split(/[\s,]+/))
      .map(Number).filter(n => Number.isInteger(n) && n >= 1 && n <= 1440);
    return list.length ? list.slice(0, 6) : DEFAULT_STEPS;
  };
  const stepLabel = min => (min >= 60 && min % 60 === 0 ? `+${min / 60} h` : `+${min} m<span class="unit">in</span>`);
  /* Countdowns end at a time on Home Assistant's clock, and the clock of this device can be wrong, by months after a flat
   * battery. So the difference is measured, from the Date header of this file (whole seconds, so a small one is ignored). It is
   * measured again when the device's clock was changed or the device slept. */
  const CLOCK_URL = "/ha_overwatch/overwatch-alarm-card.js";
  let clockOffset = 0, clockBase = null, clockAsked = -Infinity;
  const now = () => Date.now() + clockOffset;
  async function checkClock(changed) {
    const base = Date.now() - performance.now();   // stays the same while the clock runs normally
    if ((clockBase !== null && Math.abs(base - clockBase) < 2000) || performance.now() - clockAsked < 30000) return;
    clockAsked = performance.now();
    try {
      const sent = Date.now();
      const r = await fetch(`${CLOCK_URL}?clock=${sent}`, { cache: "no-store" });   // a new address each time, so no cache answers
      r.body?.cancel();
      const took = performance.now() - clockAsked, server = Date.parse(r.headers.get("Date"));
      if (!Number.isFinite(server) || took > 5000) return;   // asked again later
      const offset = server + 500 - (sent + took / 2);
      clockOffset = Math.abs(offset) > 3000 ? offset : 0;
      clockBase = base;
      changed();
    } catch { /* no connection: asked again later */ }
  }

  const timeLeft = endsAt => {
    const s = Math.max(0, Math.ceil((Date.parse(endsAt) - now()) / 1000));
    const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, two = n => String(n).padStart(2, "0");
    return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
  };
  const zonesText = zones => {
    const on = zones.filter(z => z.on).length, all = zones.length === 1 ? "1 zone" : `All ${zones.length} zones`;
    return on === zones.length ? `${all} on` : on ? `${on} of ${zones.length} zones on, ${zones.length - on} off` : `${all} off`;
  };
  const alarmName = (st, id) => (st?.attributes.friendly_name || id).replace(/^.*?Alarm: /, "");
  const isOverwatchPanel = st => st.entity_id.startsWith("alarm_control_panel.overwatch_alarm_");

  const STYLE = `
    /* Fixed colours, dark enough for the white text in every theme. */
    .on { --tone: #c62828; } .alert { --tone: #d50000; } .part, .pend { --tone: #b45309; } .off { --tone: #2e7d32; } .fault { --tone: #b45309; }
    ha-card { padding: 8px 0; }
    .title { padding: 2px 14px 8px; font-size: 18px; line-height: 1.2; color: var(--ha-card-header-color, var(--primary-text-color)); }
    .alarm { margin: 0 8px; border: 2px solid var(--tone); border-radius: 12px; overflow: hidden; container-type: inline-size; }
    .alarm + .alarm { margin-top: 8px; }
    .band { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 8px; padding: 6px 10px; background: var(--tone); color: #fff; }
    .band ha-icon { --mdc-icon-size: 24px; }
    .name { flex: 1 1 110px; min-width: 0; font-size: 18px; line-height: 1.2; font-weight: 700; overflow-wrap: anywhere; }
    .state { font-size: 18px; line-height: 1.2; font-weight: 800; }
    .detail { flex: 1 0 100%; font-size: 14px; }
    .alert .band { animation: flash 1.2s steps(2, jump-none) infinite; --dark: #7f0000; }
    .pend .band { animation: flash 1.2s steps(2, jump-none) infinite; --dark: #7c2d12; }
    @keyframes flash { to { background: var(--dark); } }
    @media (prefers-reduced-motion: reduce) { .alert .band, .pend .band { animation: none; } .last { transition: none; } }
    .body { display: flex; flex-direction: column; gap: 6px; padding: 8px; }
    .reasons { list-style: none; margin: 0; padding: 0; }
    .reasons li { display: flex; align-items: center; gap: 10px; padding: 3px 0; }
    .reasons ha-icon { --mdc-icon-size: 26px; color: var(--error-color); }
    .reasons b { display: block; font-size: 16px; line-height: 1.25; overflow-wrap: anywhere; }
    .reasons span { font-size: 13px; color: var(--secondary-text-color); overflow-wrap: anywhere; }
    .levels { display: flex; gap: 6px; }
    /* Greys that stand out from the card in any theme; a theme's own background colours may not. */
    button { min-height: 44px; padding: 0 6px; border: 1px solid rgba(127,127,127,0.7); border-radius: 8px;
      background: rgba(127,127,127,0.22); color: var(--primary-text-color); font: inherit; font-size: 14px; font-weight: 600; cursor: pointer; }
    button:disabled { opacity: 0.5; cursor: default; }
    button:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }
    /* A border in the colour of the state the press leads to, filled for the level it is on. The label has the colour of its zones. */
    .levels button { flex: 1 1 0; min-width: 0; min-height: 54px; padding: 4px 2px; border: 2px solid #66bb6a; font-size: 16px; font-weight: 800; line-height: 1.2; }
    .levels .arm { border-color: #ff6b61; }
    .levels [aria-pressed="true"] { background: #2e7d32; border-color: var(--primary-text-color); color: #fff; }
    .levels .arm[aria-pressed="true"] { background: #c62828; }
    .levels span { display: block; width: fit-content; margin: 3px auto 0; padding: 1px 8px; border-radius: 9px; font-size: 12px; font-weight: 600; white-space: nowrap; color: #fff; }
    .zon { background: #1f6fb5; } .zoff { background: #555a60; } .zfault { background: #b45309; } .zfault:disabled { opacity: 1; }
    .ask { display: flex; flex-direction: column; gap: 6px; padding: 10px; border: 2px solid #b45309; border-radius: 8px; font-size: 14px; overflow-wrap: anywhere; }
    .ask b { font-size: 16px; }
    .ask .yes { background: #c62828; border-color: #ff6b61; color: #fff; }
    .list { display: flex; justify-content: space-between; align-items: center; gap: 8px; padding: 0 12px; text-align: left; }
    .zone { display: flex; align-items: center; gap: 10px; min-height: 48px; font-size: 15px; }
    .zone > span { flex: 1; min-width: 0; overflow-wrap: anywhere; }
    .zone button { flex: none; width: 76px; color: #fff; }
    dialog { box-sizing: border-box; width: min(460px, calc(100vw - 24px)); max-height: calc(100vh - 24px); padding: 0 16px 16px; border: 1px solid var(--divider-color);
      border-radius: 14px; background: var(--ha-card-background, var(--card-background-color)); color: var(--primary-text-color); }
    dialog::backdrop { background: rgba(0,0,0,0.65); }
    dialog header { position: sticky; top: 0; display: flex; align-items: center; gap: 12px; padding: 12px 0; background: inherit; }
    dialog h2 { flex: 1; min-width: 0; margin: 0; font-size: 18px; overflow-wrap: anywhere; }
    dialog header button { padding: 0 16px; }
    .both { display: flex; gap: 8px; margin: 10px 0; }
    .both button { flex: 1; }
    .floor { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--divider-color); font-size: 16px; font-weight: 700; }
    .floor button { padding: 0 12px; }
    .steps { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
    .steps button { flex: 1 1 auto; white-space: nowrap; }
    .steps .stay { flex: 0 1 44px; --mdc-icon-size: 22px; }
    .stop, .stay { border-color: var(--primary-color); }
    .prompt { font-size: 13px; color: var(--secondary-text-color); }
    /* "+15 m" where "+15 min" would push a button to a second line. */
    @container (max-width: 340px) { .unit { display: none; } }
    .running { min-width: 0; display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-start; gap: 2px 10px; color: var(--secondary-text-color); font-size: 13px; line-height: 1.3; }
    .by { min-width: 0; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .who { display: inline-block; max-width: 100%; padding: 1px 8px; border-radius: 999px; background: var(--who); color: #fff; font-weight: 600; vertical-align: baseline; }
    .running b { font-size: 28px; line-height: 1.2; color: var(--primary-text-color); font-variant-numeric: tabular-nums; }
    /* Disarmed for now: the time, or the open door that it waits for, which has to be seen from across the room. */
    .timed, .wait { padding: 6px 10px; border: 2px solid var(--primary-color); border-radius: 8px; }
    .wait { flex-wrap: nowrap; gap: 10px; border-color: #b45309; background: #b45309; color: #fff; }
    .wait ha-icon { flex: none; --mdc-icon-size: 34px; }
    .wait div { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; overflow-wrap: anywhere; }
    .wait strong { font-size: 20px; line-height: 1.2; }
    .wait div > span { font-size: 16px; }
    .wait em { font-style: normal; font-weight: 800; }
    .wait .by { font-size: 13px; white-space: normal; }
    .open { font-size: 13px; }
    .last { display: flex; align-items: center; gap: 8px; padding-top: 4px; border-top: 1px solid var(--divider-color); font-size: 13px; line-height: 1.35;
      color: var(--secondary-text-color); overflow-wrap: anywhere; transition: opacity ${FADE_MS}ms; }
    .last div { flex: 1; min-width: 0; }
    .last b { color: var(--primary-text-color); }
    .last.gone { opacity: 0; }
    /* A tick box to look at, with room around it for a finger. */
    .last button { flex: none; width: 44px; min-height: 40px; padding: 0; border: 0; background: none; }
    .last button ha-icon { --mdc-icon-size: 20px; display: inline-flex; padding: 2px; border: 2px solid var(--secondary-text-color); border-radius: 6px; color: var(--secondary-text-color); }
    .last.gone button ha-icon { background: #2e7d32; border-color: #66bb6a; color: #fff; }
    .guests { padding: 4px 12px 12px; border-top: 1px solid var(--divider-color); }
    .guests small { display: block; color: var(--secondary-text-color); }
    .guests .steps { margin-top: 6px; }
    .guests .until { display: flex; gap: 8px; margin-top: 8px; }
    .guests .until input { flex: 1; min-width: 0; min-height: 44px; box-sizing: border-box; padding: 0 8px; border: 1px solid var(--divider-color); border-radius: 8px; background: var(--card-background-color); color: var(--primary-text-color); font: inherit; }
    .empty { padding: 16px; color: var(--secondary-text-color); }`;

  class OverwatchAlarmCard extends HTMLElement {
    static getConfigForm() {
      const labels = { title: "Title", entities: "Alarms", steps: "Plus buttons, in minutes", timed_disarm_only: "Only disarm for a set time", hide_guests: "Hide the Guests switch",
        timer_disarm: "Disarm for: zones", hide_armed: "Hide the Armed button", hide_disarmed_zones_on: "Hide Disarmed, zones on", hide_disarmed_zones_off: "Hide Disarmed, zones off",
        hide_zone_list: "Hide the zone list", hide_zone_words: "Hide \"zones on\" and \"zones off\" on the buttons",
        hide_last_triggered: "Hide \"Last triggered\"" };
      const help = {
        steps: "Up to six, such as 15, 30, 60",
        hide_guests: "It shows once an alarm has automatic rules, because until then it changes nothing.",
        timed_disarm_only: "Hides the Disarmed buttons of an alarm that is Armed, and Stay Disarmed, so the alarm always arms again. This changes this card only: people can still disarm elsewhere in Home Assistant.",
        timer_disarm: "What the plus buttons do to the zones when they disarm an Armed alarm. Left empty, each alarm's own choice in Overwatch (Disarm for).",
        hide_zone_list: "People can then switch single zones only elsewhere.",
        hide_last_triggered: "The notice of the last time an alarm was triggered. An alarm that is Pending or Triggered now still shows that.",
      };
      return {
        schema: [
          { name: "title", selector: { text: {} } },
          { name: "entities", required: true, selector: { entity: { multiple: true, filter: { integration: "ha_overwatch", domain: "alarm_control_panel" } } } },
          { name: "steps", selector: { text: {} } },
          { name: "timed_disarm_only", selector: { boolean: {} } },
          { name: "hide_guests", selector: { boolean: {} } },
          { name: "timer_disarm", selector: { select: { mode: "dropdown", options: [
            { value: "zones_off", label: "Turn the zones off" }, { value: "zones_on", label: "Leave the zones on" }] } } },
          { name: "hide_armed", selector: { boolean: {} } },
          { name: "hide_disarmed_zones_on", selector: { boolean: {} } },
          { name: "hide_disarmed_zones_off", selector: { boolean: {} } },
          { name: "hide_zone_list", selector: { boolean: {} } },
          { name: "hide_zone_words", selector: { boolean: {} } },
          { name: "hide_last_triggered", selector: { boolean: {} } },
        ],
        computeLabel: s => labels[s.name],
        computeHelper: s => help[s.name],
      };
    }

    static getStubConfig(hass) {
      const first = Object.values(hass.states).find(isOverwatchPanel);
      return { title: "Alarms", entities: first ? [first.entity_id] : [], steps: DEFAULT_STEPS.join(", ") };
    }

    setConfig(config) {
      if (config.entities !== undefined && !Array.isArray(config.entities)) throw new Error("entities must be a list of Overwatch alarm panels");
      this._config = config;
      this._steps = parseSteps(config.steps);
      this._busy = new Map();    // entity id -> its state object when Arm, Disarm, Stop or Stay was pressed
      this._adding = new Map();  // entity id -> { min, ends }: time pressed but not yet in the countdown
      this._acked = new Map();   // entity id -> the time of the "Last triggered" notice that was ticked
      this._open = new Set();    // entity ids whose zones are listed in the card
      this._asking = null;       // entity id: asked what to do with the zones that are off
      this._popup = null;        // entity id whose zones are in the pop-up
      this._key = null;
      this._render();
    }

    // The zones of an alarm, each with its switch in Home Assistant. Empty until Home Assistant has restarted after the update.
    _zones(id) {
      return (this._hass.states[id]?.attributes.zones || []).map(z => ({ ...z, state: this._hass.states[z.entity_id]?.state, on: this._hass.states[z.entity_id]?.state === "on" }));
    }

    set hass(hass) {
      this._hass = hass;
      this._render();
    }

    connectedCallback() {
      this._ticker = setInterval(() => this._tick(), 1000);
      this._tick();
    }
    disconnectedCallback() { clearInterval(this._ticker); }

    getCardSize() { return 1 + 2 * (this._config?.entities?.length || 1); }
    getGridOptions() { return { columns: 12, min_columns: 6 }; }

    _tick() {
      checkClock(() => { if (this.isConnected) this._tick(); });
      this.shadowRoot?.querySelectorAll("[data-ends]").forEach(el => { el.textContent = timeLeft(el.dataset.ends); });
    }

    _render() {
      if (!this._hass || !this._config) return;
      const ids = this._config.entities || [];
      for (const [id, before] of this._busy) if (this._hass.states[id] !== before) this._busy.delete(id);
      for (const [id, add] of this._adding) if ((this._hass.states[id]?.attributes.timer_ends_at ?? null) !== add.ends) this._adding.delete(id);
      // Home Assistant sets hass on every change of any entity: draw only when one of ours changed.
      const guests = this._hass.states[GUESTS];
      const key = JSON.stringify([guests?.state, guests?.attributes, this._choosing, ids.map(id => [this._hass.states[id]?.state, this._hass.states[id]?.attributes, this._zones(id).map(z => z.state)]), [...this._open], this._asking, this._popup, [...this._busy.keys()], [...this._adding], [...this._acked]]);
      if (key === this._key) return;
      this._key = key;
      if (!this.shadowRoot) {
        this.attachShadow({ mode: "open" });
        this.shadowRoot.innerHTML = `<style>${STYLE}</style><div></div><dialog aria-labelledby="zones-title"></dialog>`;
        this.shadowRoot.addEventListener("click", e => this._press(e.target.closest("button")));
        this.shadowRoot.querySelector("dialog").addEventListener("close", () => { this._popup = null; this._render(); });
      }
      const focus = this.shadowRoot.activeElement?.dataset;
      this.shadowRoot.querySelector("div").innerHTML = `<ha-card>
          ${this._config.title ? `<div class="title" role="heading" aria-level="2">${esc(this._config.title)}</div>` : ""}
          ${ids.map(id => this._alarm(id)).join("") || `<div class="empty">Choose one or more Overwatch alarms in this card's settings.</div>`}
          ${this._guests()}
        </ha-card>`;
      const dialog = this.shadowRoot.querySelector("dialog");
      if (this._popup) {
        dialog.innerHTML = this._popupHtml(this._popup);
        if (!dialog.open) dialog.showModal();
      } else if (dialog.open) dialog.close();
      if (focus?.act) [...this.shadowRoot.querySelectorAll(`button[data-act="${focus.act}"]`)].find(b => b.dataset.id === focus.id && b.dataset.min === focus.min && b.dataset.zone === focus.zone)?.focus();
    }

    // One switch for the whole home, with a time at which it ends (D-111).
    _guests() {
      const st = this._hass.states[GUESTS];
      if (!st || this._config.hide_guests === true || (st.state !== "on" && !st.attributes.used)) return "";
      const on = st.state === "on", known = on || st.state === "off", until = st.attributes.until;
      const day = until && new Date(until).toDateString() !== new Date(now()).toDateString() ? ` ${new Date(until).toLocaleDateString(this._hass.locale?.language, { weekday: "long", day: "numeric", month: "short" })}` : "";
      const pick = (value, label) => `<button type="button" data-act="guests" data-id="${GUESTS}" data-min="${value}">${label}</button>`;
      return `<div class="guests"><div class="zone"><span><b>Guests</b>${on ? `<small>${until ? `Until ${esc(this._clock(until) + day)}` : "Until you turn it off"}</small>` : ""}</span><button type="button" class="${on ? "zon" : "zoff"}"
          data-act="guests" data-id="${GUESTS}" data-min="${on ? "off" : "on"}" aria-label="Guests is ${on ? "on, turn it off" : "off, turn it on"}" ${known ? "" : "disabled"}>${on ? "On" : known ? "Off" : "Fault"}</button></div>
        ${on ? `<div class="steps">${pick("3h", "3 hours")}${pick("tonight", "Tonight")}${pick("tomorrow", "Tomorrow")}${pick("choose", "Choose")}</div>
          ${this._choosing ? `<div class="until"><input type="datetime-local" aria-label="Guests until">${pick("set", "Set")}</div>` : ""}` : ""}</div>`;
    }

    _setGuests(choice) {
      if (choice === "choose") { this._choosing = !this._choosing; return this._render(); }
      const until = choice === "set" ? this.shadowRoot.querySelector(".until input").value : choice;
      if (!until || (until !== "on" && until !== "off" && this._missing("guests_until"))) return;
      this._choosing = false;
      const call = until === "on" || until === "off" ? ["switch", `turn_${until}`, {}] : ["ha_overwatch", "guests_until", { until }];
      this._hass.callService(...call, { entity_id: GUESTS }).catch(() => {}); // shows its own error message
      this._render();
    }

    _zoneRow(id, z) {
      const known = z.state === "on" || z.state === "off";
      return `<div class="zone"><span>${esc(z.name)}</span><button type="button" class="${z.on ? "zon" : known ? "zoff" : "zfault"}" data-id="${esc(id)}" data-act="zone" data-min="" data-zone="${esc(z.entity_id)}"
        aria-label="${esc(z.name)} is ${z.on ? "on, turn it off" : "off, turn it on"}" ${known ? "" : "disabled"}>${z.on ? "On" : known ? "Off" : "Fault"}</button></div>`;
    }

    _popupHtml(id) {
      const zones = this._zones(id), floors = [...new Set(zones.map(z => z.floor))];
      const all = (on, floor, label) => `<button type="button" data-id="${esc(id)}" data-act="zones" data-min="${on ? "on" : "off"}" data-zone="${esc(floor ?? "*")}">${label}</button>`;
      return `<header><h2 id="zones-title">${esc(alarmName(this._hass.states[id], id))} zones</h2><button type="button" data-act="close" data-id="${esc(id)}" data-min="">Close</button></header>
        <div>${zonesText(zones)}</div>
        <div class="both">${all(true, null, "Turn all on")}${all(false, null, "Turn all off")}</div>
        ${floors.map(floor => {
          const own = zones.filter(z => z.floor === floor), off = own.some(z => !z.on);
          return (floors.length > 1 ? `<div class="floor"><span>${esc(floor || "Other zones")}</span>${all(off, floor, off ? "Turn all on" : "Turn all off")}</div>` : "") + own.map(z => this._zoneRow(id, z)).join("");
        }).join("")}`;
    }

    _alarm(id) {
      const st = this._hass.states[id];
      const known = STATES[st?.state];
      if (!known) {
        return this._shell(id, FAULT, st ? "Overwatch is not answering, so this alarm can't be changed now." : "This alarm was not found. It may have been renamed.");
      }
      const a = st.attributes, off = st.state === "disarmed", zonesOff = a.disarmed_zones || [];
      const lock = this._busy.has(id) ? "disabled" : "";
      const button = (act, label, cls = "", min = "", says = "") =>
        `<button type="button" class="${cls}" data-id="${esc(id)}" data-act="${act}" data-min="${min}" ${says ? `title="${says}" aria-label="${says}"` : ""} ${lock}>${label}</button>`;
      const detail = a.partial ? `${zonesOff.length} zone${zonesOff.length === 1 ? "" : "s"} off: ${zonesOff.join(", ")}` : "";
      const timer = a.timer && a.timer_ends_at;
      const adding = this._adding.get(id);
      const timedOnly = this._config.timed_disarm_only === true;
      const zones = this._zones(id);
      const level = !off ? "armed" : zones.some(z => z.on) ? "zones_on" : "zones_off";
      const cfg = this._config, words = cfg.hide_zone_words !== true;
      // Without the words, the two Disarmed buttons still need telling apart: their name says it.
      const levelButton = (value, word, zonesOn) => `<button type="button" class="${value === "armed" ? "arm" : ""}" data-id="${esc(id)}" data-act="level" data-min="${value}"
        aria-pressed="${level === value}" ${words ? "" : `aria-label="${word}${value === "armed" ? "" : `, zones ${zonesOn ? "on" : "off"}`}"`} ${lock}>${word}${words ? `<span class="${zonesOn ? "zon" : "zoff"}">zones ${zonesOn ? "on" : "off"}</span>` : ""}</button>`;
      // On a card that disarms only for a set time, the Disarmed levels are there once the alarm is Disarmed.
      // Each button can be left out of the card (#221).
      const levels = (cfg.hide_armed === true ? "" : levelButton("armed", "Armed", true))
        + (timedOnly && !off ? "" : (cfg.hide_disarmed_zones_on === true ? "" : levelButton("zones_on", "Disarmed", true)) + (cfg.hide_disarmed_zones_off === true ? "" : levelButton("zones_off", "Disarmed", false)));
      const zonesOffNow = zones.filter(z => !z.on);
      const ask = this._asking === id && off && zonesOffNow.length ? `<div class="ask" role="group" aria-label="Zones that are off"><b>${zonesOffNow.length} zone${zonesOffNow.length === 1 ? " is" : "s are"} off</b><div>${esc(zonesOffNow.map(z => z.name).join(", "))}</div>
          ${button("ask", `Turn ${zonesOffNow.length === 1 ? "it" : "them"} on and arm`, "yes", "armed")}${button("ask", `Arm and leave ${zonesOffNow.length === 1 ? "it" : "them"} off (Partial)`, "", "partial")}${button("ask", "Cancel", "", "no")}</div>` : "";
      const listed = this._open.has(id) && zones.length <= LIST_MAX;
      const list = zones.length && cfg.hide_zone_list !== true ? `<button type="button" class="list" data-id="${esc(id)}" data-act="list" data-min="" ${zones.length > LIST_MAX ? `aria-haspopup="dialog"` : `aria-expanded="${listed}"`}><span>${zonesText(zones)}</span><span>${zones.length > LIST_MAX ? "Choose" : listed ? "Hide" : "Show"}</span></button>
          ${listed ? `<div>${zones.map(z => this._zoneRow(id, z)).join("")}</div>` : ""}` : "";
      // Stopping a countdown to arm would leave the alarm Disarmed with no end.
      const canStop = timer && !(timedOnly && a.timer === "arm");
      const countdown = (label, endsAt, by = "") =>
        `<div class="running"><span>${label}</span><b data-ends="${esc(endsAt)}">${timeLeft(endsAt)}</b>${by ? `<span class="by">${by}</span>` : ""}</div>`;
      const setBy = a.timer_started_by ? `<span class="by">set by ${whoChip(a.timer_started_by)}</span>` : "";
      const running = timer && a.timer_waiting_for
        ? `<div class="running wait"><ha-icon icon="mdi:door-open"></ha-icon><div><strong>${esc(a.timer_waiting_open || `Until ${a.timer_waiting_for}`)}</strong><span>Arms <em>${esc(a.timer_minutes_after)} min</em> after ${esc(a.timer_waiting_then || "that")}</span>${adding ? `<span class="by">Adding ${adding.min} min…</span>` : setBy}</div></div>`
        : timer
        ? countdown(a.timer === "disarm" ? "Arms again in" : "Arms in", a.timer_ends_at,
          adding ? `Adding ${adding.min} min…` : a.timer_started_by ? `set by ${whoChip(a.timer_started_by)}` : "").replace('class="running"', `class="running${a.timer === "disarm" ? " timed" : ""}"`)
        : adding ? `<div class="running">Setting ${adding.min} min…</div>` : "";
      return this._shell(id, known, detail, `
          ${a.arming_ends_at ? countdown("Time to leave", a.arming_ends_at) : ""}
          ${a.not_watched?.length ? `<div class="open">Not watched until closed: ${esc(a.not_watched.join(", "))}</div>` : ""}
          ${a.pending_ends_at ? countdown("Triggered in", a.pending_ends_at) : ""}
          ${st.state === "triggered" || st.state === "pending" ? this._reasons(a.triggered_by) : ""}
          ${levels ? `<div class="levels">${levels}</div>` : ""}
          ${ask}
          ${running}
          <div class="steps">
            ${timer ? "" : `<span class="prompt">${off ? "Arm in" : "Disarm for"}</span>`}
            ${this._steps.map(min => button("add", stepLabel(min), "", min)).join("")}
            ${timer && a.timer === "disarm" && !timedOnly ? button("stay", `<ha-icon icon="mdi:infinity"></ha-icon>`, "stay", "", "Stay Disarmed with no timer") : ""}
            ${canStop ? button("stop", "Stop", "stop") : ""}
          </div>
          ${list}
          ${st.state === "triggered" || st.state === "pending" || cfg.hide_last_triggered === true ? "" : this._last(id, a.last_triggered, button)}`);
    }

    // What triggered the alarm last, until someone ticks it here or dismisses it on an Overwatch dashboard.
    _last(id, last, button) {
      if (!last?.at || this._acked.get(id) === last.at) return "";
      const at = new Date(last.at);
      const day = at.toDateString() === new Date(now()).toDateString() ? ""
        : `${at.toLocaleDateString(this._hass.locale?.language, { weekday: "short", day: "numeric", month: "short" })}, `;
      const why = [...new Set((last.reasons || []).map(r => `${(TRIGGERS[r.type] || ["Detection"])[0]} in ${r.zone}`))].join(", ");
      return `<div class="last"><div><b>Last triggered ${esc(day + this._clock(at))}</b>${last.count > 1 ? ` (${Number(last.count)} times)` : ""}<br>${esc(why)}</div>
        ${button("ack", `<ha-icon icon="mdi:check"></ha-icon>`, "", "", "Acknowledge: hide this on every dashboard until it is triggered again")}</div>`;
    }

    // The card's own choice for "Disarm for" (#222), or none: the alarm's own.
    _timerLevel() {
      const level = this._config.timer_disarm;
      return level === "zones_on" || level === "zones_off" ? level : null;
    }

    _restartNeeded() {
      this.dispatchEvent(new CustomEvent("hass-notification", { bubbles: true, composed: true,
        detail: { message: "Overwatch was updated. Restart Home Assistant once to use this button." } }));
      return true;
    }

    // After an update Home Assistant serves the new card at once, but knows new actions only after a restart.
    _missing(service) {
      const known = this._hass.services;
      if (!known || known.ha_overwatch?.[service]) return false;
      return this._restartNeeded();
    }

    // Fades the notice out here at once; Home Assistant's answer then clears it on every dashboard.
    async _acknowledge(btn, id) {
      const at = this._hass.states[id]?.attributes.last_triggered?.at;
      if (!at || this._acked.get(id) === at || this._missing("acknowledge_trigger")) return;
      const showAgain = () => { if (this._acked.get(id) === at) { this._acked.delete(id); this._render(); } };
      this._acked.set(id, at);
      btn.closest(".last").classList.add("gone");
      setTimeout(() => this._render(), FADE_MS);
      setTimeout(showAgain, 10000);   // only shows if it was not cleared after all
      try {
        await this._hass.callService("ha_overwatch", "acknowledge_trigger", {}, { entity_id: id }); // shows its own error message
      } catch (e) { showAgain(); }
    }

    _clock(time) {
      const format = this._hass.locale?.time_format;
      return new Date(time).toLocaleTimeString(this._hass.locale?.language,
        { hour: "numeric", minute: "2-digit", ...(format === "12" || format === "24" ? { hour12: format === "12" } : {}) });
    }

    _reasons(list) {
      const rows = [...(list || [])].sort((x, y) =>
        TRIGGER_ORDER.indexOf(x.type) - TRIGGER_ORDER.indexOf(y.type) || Date.parse(x.since) - Date.parse(y.since));
      if (!rows.length) return "";
      return `<ul class="reasons">
        ${rows.slice(0, MAX_TRIGGERS).map(r => {
          const [what, icon] = TRIGGERS[r.type] || ["Triggered", "mdi:alert"];
          return `<li><ha-icon icon="${icon}"></ha-icon><div><b>${what} in ${esc(r.zone)}</b>
            <span>${esc(r.name)}${r.since ? `, since ${esc(this._clock(r.since))}` : ""}</span></div></li>`;
        }).join("")}
        ${rows.length > MAX_TRIGGERS ? `<li>and ${rows.length - MAX_TRIGGERS} more</li>` : ""}
      </ul>`;
    }

    _shell(id, look, detail, body) {
      const name = esc(alarmName(this._hass.states[id], id));
      return `
        <div class="alarm ${look.tone}" role="group" aria-label="${name}">
          <div class="band">
            <ha-icon icon="${look.icon}"></ha-icon>
            <div class="name">${name}</div>
            <div class="state">${look.label}</div>
            ${detail ? `<div class="detail">${esc(detail)}</div>` : ""}
          </div>
          ${body ? `<div class="body">${body}</div>` : ""}
        </div>`;
    }

    async _press(btn) {
      if (!btn || btn.disabled) return;
      const { id, act, min } = btn.dataset;
      if (act === "close") return this.shadowRoot.querySelector("dialog").close();
      if (act === "list") {
        if (this._zones(id).length > LIST_MAX) this._popup = id;
        else if (!this._open.delete(id)) this._open.add(id);
        return this._render();
      }
      if (act === "guests") return this._setGuests(min);
      if (act === "zone" || act === "zones") return this._switchZones(id, btn.dataset.zone, act === "zones" ? min : null);
      if (act === "level" || act === "ask") return this._level(id, act, min);
      return this._send(btn, id, act, min);
    }

    // One zone the other way, or every zone of a floor ("*": of the alarm) on or off.
    _switchZones(id, which, to) {
      const zones = this._zones(id), own = to ? zones.filter(z => which === "*" || z.floor === which) : zones.filter(z => z.entity_id === which);
      const on = to ? to === "on" : !own[0]?.on, change = own.filter(z => z.on !== on).map(z => z.entity_id);
      if (change.length) this._hass.callService("switch", on ? "turn_on" : "turn_off", {}, { entity_id: change }).catch(() => {}); // shows its own error message
    }

    _level(id, act, level) {
      const st = this._hass.states[id], off = st.state === "disarmed", zones = this._zones(id), on = zones.filter(z => z.on).length;
      const some = on && on < zones.length;
      if (act === "level" && level === "armed" && off && some) { this._asking = id; return this._render(); }
      this._asking = null;
      this._render();
      if (level === "no") return;
      if (act === "level" && (level === "armed" ? !off && st.state !== "armed_custom_bypass" : off && zones.length && (level === "zones_on" ? on === zones.length : !on))) return;   // it is so already
      // Home Assistant's own actions where they do the same: they also work before the restart after an update.
      if (level === "armed") return this._send(null, id, "arm");
      if (level === "zones_off" && (!off || !zones.length)) return this._send(null, id, "disarm");
      return this._send(null, id, "level", level);
    }

    async _send(btn, id, act, min) {
      if (act === "ack") return this._acknowledge(btn, id);
      const [domain, service, data] = {
        arm:    ["alarm_control_panel", "alarm_arm_away"],
        disarm: ["alarm_control_panel", "alarm_disarm"],
        add:    ["ha_overwatch", "add_alarm_time", { minutes: Number(min), ...(this._timerLevel() ? { level: this._timerLevel() } : {}) }],
        level:  ["ha_overwatch", "set_alarm_level", { level: min }],
        stop:   ["ha_overwatch", "stop_alarm_timer"],
        stay:   ["ha_overwatch", "stay_disarmed"],
      }[act];
      if (domain === "ha_overwatch" && this._missing(service)) return;
      if (act === "add" && this._timerLevel() && !this._hass.services?.ha_overwatch?.add_alarm_time?.fields?.level) return this._restartNeeded();
      // Plus buttons stay usable, so time can be added with quick taps. The others wait for the alarm to answer.
      const before = this._hass.states[id];
      let done;
      if (act === "add") {
        const add = this._adding.get(id) || { min: 0, ends: before.attributes.timer_ends_at ?? null };
        this._adding.set(id, { ...add, min: add.min + Number(min) });
        clearTimeout(this._addingTimeout);
        this._addingTimeout = setTimeout(() => { this._adding.clear(); this._render(); }, 6000);
        done = () => this._adding.delete(id);
      } else {
        this._busy.set(id, before);
        done = () => { if (this._busy.get(id) === before) this._busy.delete(id); };
        setTimeout(() => { done(); this._render(); }, 2500);
      }
      this._render();
      try {
        await this._hass.callService(domain, service, data || {}, { entity_id: id }); // shows its own error message
      } catch (e) {
        done();
        this._render();
      }
    }
  }

  // Home Assistant replaces window.customElements while it starts and forgets cards defined before that, so wait
  // for its own element first.
  customElements.whenDefined("home-assistant").then(() => {
    if (!window.customElements.get(TYPE)) window.customElements.define(TYPE, OverwatchAlarmCard);
  });
  window.customCards = window.customCards || [];
  if (!window.customCards.some(c => c.type === TYPE)) {
    window.customCards.push({ type: TYPE, name: "Overwatch alarms", description: "Arm, disarm and timers for HA Overwatch alarms", preview: true });
  }
})();
