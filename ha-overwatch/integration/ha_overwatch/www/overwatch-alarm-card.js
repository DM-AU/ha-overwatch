/* Overwatch alarm card for Home Assistant dashboards (D-043).
 * Shows chosen Overwatch alarms with Arm / Disarm, "plus" timer buttons, the countdown and Stop. It talks only to
 * the alarm panel entities and actions in Home Assistant, so a person needs no Overwatch dashboard to use it, and
 * Home Assistant records who pressed what. The integration loads this file on every dashboard (card.py).
 *
 * type: custom:overwatch-alarm-card
 * title: Alarms                 (optional)
 * entities: [alarm_control_panel.overwatch_alarm_front_yard]
 * steps: 15, 30, 60             (optional: minutes on the plus buttons)
 * timed_disarm_only: true       (optional: leave out every button that disarms, or leaves disarmed, with no end) */
(() => {
  const TYPE = "overwatch-alarm-card";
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
  // What set an alarm off, most urgent first.
  const TRIGGERS = {
    smoke:   ["Smoke", "mdi:smoke-detector-variant-alert"],
    gas:     ["Gas", "mdi:molecule-co"],
    person:  ["Person", "mdi:walk"],
    vehicle: ["Vehicle", "mdi:car"],
    door:    ["Door open", "mdi:door-open"],
    window:  ["Window open", "mdi:window-open-variant"],
    animal:  ["Animal", "mdi:paw"],
    motion:  ["Motion", "mdi:motion-sensor"],
  };
  const TRIGGER_ORDER = Object.keys(TRIGGERS);
  const MAX_TRIGGERS = 5;
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

  const parseSteps = value => {
    const list = (Array.isArray(value) ? value : String(value ?? "").split(/[\s,]+/))
      .map(Number).filter(n => Number.isInteger(n) && n >= 1 && n <= 1440);
    return list.length ? list.slice(0, 6) : DEFAULT_STEPS;
  };
  const stepLabel = min => (min >= 60 && min % 60 === 0 ? `+${min / 60} h` : `+${min} min`);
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
  const alarmName = (st, id) => (st?.attributes.friendly_name || id).replace(/^.*?Alarm: /, "");
  const isOverwatchPanel = st => st.entity_id.startsWith("alarm_control_panel.overwatch_alarm_");

  const STYLE = `
    /* Fixed colours, dark enough for the white text in every theme. */
    .on { --tone: #c62828; } .alert { --tone: #d50000; } .part, .pend { --tone: #b45309; } .off { --tone: #2e7d32; } .fault { --tone: #5f6368; }
    ha-card { padding-bottom: 12px; }
    ha-card:not([header]) { padding-top: 12px; }
    .alarm { margin: 0 12px; border: 2px solid var(--tone); border-radius: 14px; overflow: hidden; }
    .alarm + .alarm { margin-top: 12px; }
    .band { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; padding: 12px 14px; background: var(--tone); color: #fff; }
    .band ha-icon { --mdc-icon-size: 34px; }
    .name { flex: 1 1 130px; min-width: 0; font-size: 22px; line-height: 1.2; font-weight: 700; overflow-wrap: anywhere; }
    .state { font-size: 22px; line-height: 1.2; font-weight: 800; }
    .detail { flex: 1 0 100%; font-size: 15px; }
    .alert .band { animation: flash 1.2s steps(2, jump-none) infinite; --dark: #7f0000; }
    .pend .band { animation: flash 1.2s steps(2, jump-none) infinite; --dark: #7c2d12; }
    @keyframes flash { to { background: var(--dark); } }
    @media (prefers-reduced-motion: reduce) { .alert .band, .pend .band { animation: none; } }
    .body { padding: 12px 14px; }
    .reasons { list-style: none; margin: 0 0 12px; padding: 0; }
    .reasons li { display: flex; align-items: center; gap: 12px; padding: 6px 0; }
    .reasons ha-icon { --mdc-icon-size: 30px; color: var(--error-color); }
    .reasons b { display: block; font-size: 18px; line-height: 1.25; overflow-wrap: anywhere; }
    .reasons span { font-size: 14px; color: var(--secondary-text-color); overflow-wrap: anywhere; }
    .main { display: flex; gap: 8px; }
    /* Greys that stand out from the card in any theme; a theme's own background colours may not. */
    button { min-height: 48px; padding: 0 14px; border: 1px solid rgba(127,127,127,0.7); border-radius: 10px;
      background: rgba(127,127,127,0.22); color: var(--primary-text-color); font: inherit; font-weight: 600; cursor: pointer; }
    button:disabled { opacity: 0.5; cursor: default; }
    button:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }
    /* The colour of the state the press leads to. */
    .main button { flex: 1; min-height: 60px; border: 2px solid; font-size: 20px; font-weight: 800; color: #fff; display: flex; align-items: center; justify-content: center; gap: 10px; }
    .main button ha-icon { --mdc-icon-size: 28px; }
    .main .arm { background: #c62828; border-color: #ff6b61; }
    .main .disarm { background: #2e7d32; border-color: #66bb6a; }
    .steps { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 6px; }
    .steps button { flex: 1 1 72px; white-space: nowrap; }
    .stop { border-color: var(--primary-color); }
    .prompt { margin-top: 12px; font-size: 13px; color: var(--secondary-text-color); }
    .running { margin-top: 12px; text-align: center; color: var(--secondary-text-color); font-size: 14px; }
    .open { margin: 0 0 12px; font-size: 14px; }
    .entry { margin: 0 0 12px; }
    .last { display: flex; align-items: center; gap: 10px; margin-top: 12px; padding-top: 10px; border-top: 1px solid var(--divider-color); font-size: 14px; color: var(--secondary-text-color); overflow-wrap: anywhere; }
    .last ha-icon { --mdc-icon-size: 22px; flex-shrink: 0; }
    .last b { color: var(--primary-text-color); }
    .running b { display: block; font-size: 40px; line-height: 1.2; color: var(--primary-text-color); font-variant-numeric: tabular-nums; }
    .stay { display: block; margin: 4px auto 0; border: 0; background: none; font-weight: 400; text-decoration: underline; }
    .empty { padding: 16px; color: var(--secondary-text-color); }`;

  class OverwatchAlarmCard extends HTMLElement {
    static getConfigForm() {
      const labels = { title: "Title", entities: "Alarms", steps: "Plus buttons, in minutes", timed_disarm_only: "Only disarm for a set time" };
      const help = {
        steps: "Up to six, such as 15, 30, 60",
        timed_disarm_only: "Hides Disarm and Stay Disarmed, so the alarm always arms again. This changes this card only: people can still disarm elsewhere in Home Assistant.",
      };
      return {
        schema: [
          { name: "title", selector: { text: {} } },
          { name: "entities", required: true, selector: { entity: { multiple: true, filter: { integration: "ha_overwatch", domain: "alarm_control_panel" } } } },
          { name: "steps", selector: { text: {} } },
          { name: "timed_disarm_only", selector: { boolean: {} } },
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
      this._key = null;
      this._render();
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
      const key = JSON.stringify([ids.map(id => [this._hass.states[id]?.state, this._hass.states[id]?.attributes]), [...this._busy.keys()], [...this._adding]]);
      if (key === this._key) return;
      this._key = key;
      if (!this.shadowRoot) {
        this.attachShadow({ mode: "open" });
        this.shadowRoot.addEventListener("click", e => this._press(e.target.closest("button")));
      }
      const focus = this.shadowRoot.activeElement?.dataset;
      this.shadowRoot.innerHTML = `<style>${STYLE}</style>
        <ha-card ${this._config.title ? `header="${esc(this._config.title)}"` : ""}>
          ${ids.map(id => this._alarm(id)).join("") || `<div class="empty">Choose one or more Overwatch alarms in this card's settings.</div>`}
        </ha-card>`;
      if (focus?.act) this.shadowRoot.querySelector(`button[data-id="${focus.id}"][data-act="${focus.act}"][data-min="${focus.min || ""}"]`)?.focus();
    }

    _alarm(id) {
      const st = this._hass.states[id];
      const known = STATES[st?.state];
      if (!known) {
        return this._shell(id, FAULT, st ? "Overwatch is not answering, so this alarm can't be changed now." : "This alarm was not found. It may have been renamed.");
      }
      const a = st.attributes, off = st.state === "disarmed";
      const lock = this._busy.has(id) ? "disabled" : "";
      const button = (act, label, cls = "", min = "") =>
        `<button type="button" class="${cls}" data-id="${esc(id)}" data-act="${act}" data-min="${min}" ${lock}>${label}</button>`;
      const detail = a.partial ? `Not armed: ${(a.disarmed_zones || []).join(", ")}` : "";
      const timer = a.timer && a.timer_ends_at;
      const adding = this._adding.get(id);
      const timedOnly = this._config.timed_disarm_only === true;
      const main = (off || st.state === "armed_custom_bypass" ? button("arm", `<ha-icon icon="mdi:shield-lock"></ha-icon>Arm`, "arm") : "")
        + (off || timedOnly ? "" : button("disarm", `<ha-icon icon="mdi:shield-off"></ha-icon>Disarm`, "disarm"));
      // Stopping a countdown to arm would leave the alarm Disarmed with no end.
      const canStop = timer && !(timedOnly && a.timer === "arm");
      const by = a.timer_started_by ? `<div>Started by ${esc(a.timer_started_by)}</div>` : "";
      return this._shell(id, known, detail, `
          ${a.arming_ends_at ? `<div class="running entry">Time to leave<b data-ends="${esc(a.arming_ends_at)}">${timeLeft(a.arming_ends_at)}</b></div>` : ""}
          ${a.not_watched?.length ? `<div class="open">Not watched until closed: ${esc(a.not_watched.join(", "))}</div>` : ""}
          ${a.pending_ends_at ? `<div class="running entry">The alarm goes off in<b data-ends="${esc(a.pending_ends_at)}">${timeLeft(a.pending_ends_at)}</b></div>` : ""}
          ${st.state === "triggered" || st.state === "pending" ? this._reasons(a.triggered_by) : ""}
          ${main ? `<div class="main">${main}</div>` : ""}
          ${timer
            ? `<div class="running">${a.timer === "disarm" ? "Disarmed, arms again in" : "Arms in"}<b data-ends="${esc(a.timer_ends_at)}">${timeLeft(a.timer_ends_at)}</b>${adding ? `<div>Adding ${adding.min} min…</div>` : by}</div>`
            : adding ? `<div class="prompt">Setting ${adding.min} min…</div>`
            : `<div class="prompt">${off ? "Arm in" : "Disarm for"}</div>`}
          <div class="steps">
            ${this._steps.map(min => button("add", stepLabel(min), "", min)).join("")}
            ${canStop ? button("stop", "Stop", "stop") : ""}
          </div>
          ${timer && a.timer === "disarm" && !timedOnly ? button("stay", "Stay Disarmed with no timer", "stay") : ""}
          ${st.state === "triggered" || st.state === "pending" ? "" : this._last(a.last_triggered)}`);
    }

    // What set the alarm off last. It goes away when someone dismisses it on an Overwatch dashboard.
    _last(last) {
      if (!last?.at) return "";
      const at = new Date(last.at);
      const day = at.toDateString() === new Date(now()).toDateString() ? ""
        : `${at.toLocaleDateString(this._hass.locale?.language, { weekday: "short", day: "numeric", month: "short" })}, `;
      const why = [...new Set((last.reasons || []).map(r => `${(TRIGGERS[r.type] || ["Trigger"])[0]} in ${r.zone}`))].join(", ");
      return `<div class="last"><ha-icon icon="mdi:history"></ha-icon><div><b>Last triggered ${esc(day + this._clock(at))}</b>${last.count > 1 ? ` (${Number(last.count)} times)` : ""}<br>${esc(why)}</div></div>`;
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
      const [domain, service, data] = {
        arm:    ["alarm_control_panel", "alarm_arm_away"],
        disarm: ["alarm_control_panel", "alarm_disarm"],
        add:    ["ha_overwatch", "add_alarm_time", { minutes: Number(min) }],
        stop:   ["ha_overwatch", "stop_alarm_timer"],
        stay:   ["ha_overwatch", "stay_disarmed"],
      }[act];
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
