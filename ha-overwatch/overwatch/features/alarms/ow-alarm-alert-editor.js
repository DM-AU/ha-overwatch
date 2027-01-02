/* HA Overwatch: the "When it is triggered" part of Alerts in the alarm editor (D-053). It edits draft.alert; the settings themselves are
 * features/notifications/ow-notify-options.js, shared with the Automation Editor. Classic script; loaded before
 * modules/ow-alarms.js, which calls it. */
const OW_AlarmAlertEditor = (() => {
  // An alarm may also have its own Notify action, which would tell people twice.
  const hasNotifyAction = draft => (draft.responses?.shared?.actions || []).filter(a => a.scopes.includes("triggered_armed")).some(a => (a.type === "notify" && a.targets?.length || a.type === "set" && OW_ActionSets.steps(a).some(s => s.type === "notify")));
  const TWICE = 'This alarm also has a Notify action under "Actions", so the same people may be told twice. Remove that one if you no longer need it.';

  const html = () => `
    <p class="owa-muted">Tells people the moment this alarm is triggered: what was detected, where and when. Choose who to notify; with nobody chosen, no alert is sent.</p>
    <p class="owa-muted own-warn" id="owaAlertTwice" hidden>${TWICE}</p>
    <div id="owaAlert"></div>`;

  function wire(root, draft, zoneIds) {
    const alert = draft.alert || {};
    const twice = () => { root.querySelector("#owaAlertTwice").hidden = !(alert.targets?.length && hasNotifyAction(draft)); };
    const mount = () => OW_NotifyOptions.mount(root.querySelector("#owaAlert"), {
      options: alert,
      needsPin: () => !!draft.ask_pin,
      changed: () => { draft.alert = alert; twice(); },
      test: () => ({ name: draft.name, zone_ids: zoneIds() }),
    });
    // Drawn on opening, so it follows the PIN setting and actions changed above.
    if (root.open) mount();
    root.addEventListener("toggle", () => { if (root.open) { mount(); twice(); } });
    twice();
  }

  const summary = draft => OW_NotifyOptions.summary(draft.alert) || "Nobody is alerted";

  return { html, wire, summary };
})();
