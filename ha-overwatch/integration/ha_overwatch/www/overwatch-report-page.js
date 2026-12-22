/* HA Overwatch: the page that an incident report's download link opens in Home Assistant (D-057, report.py).
 * Home Assistant has asked for a sign-in before this loads. The file's address is signed when the button is pressed. */
class OverwatchReportPage extends HTMLElement {
  set hass(hass) {
    this._hass = hass;
    if (!this.shadowRoot) this._draw();
  }

  _draw() {
    this.attachShadow({ mode: "open" }).innerHTML = `
      <style>
        :host { display: block; min-height: 100%; background: var(--primary-background-color, #fafafa); color: var(--primary-text-color, #17191c); }
        main { max-width: 480px; margin: 0 auto; padding: 48px 24px; font: 16px/1.5 var(--mdc-typography-font-family, Roboto, Arial, sans-serif); }
        h1 { font-size: 24px; line-height: 1.3; margin: 0 0 8px; }
        p { margin: 0 0 24px; color: var(--secondary-text-color, #555b61); }
        button { font: inherit; font-weight: 500; min-height: 48px; padding: 0 24px; border: 0; border-radius: 8px; background: #b3141d; color: #fff; cursor: pointer; }
        button:disabled { opacity: .6; }
        button:focus-visible { outline: 3px solid var(--primary-color, #03a9f4); outline-offset: 2px; }
        [role=status] { margin-top: 20px; min-height: 24px; }
      </style>
      <main>
        <h1>Incident report</h1>
        <p>The full report from HA Overwatch, with every picture.</p>
        <button type="button">Download the PDF</button>
        <div role="status"></div>
      </main>`;
    this.shadowRoot.querySelector("button").addEventListener("click", () => this._download());
  }

  async _download() {
    const button = this.shadowRoot.querySelector("button"), status = this.shadowRoot.querySelector("[role=status]");
    const [incident, name = "report"] = location.pathname.split("/overwatch-report/")[1]?.split("/") || [];
    if (!incident) { status.textContent = "This link is not complete. Open it again from the email."; return; }
    button.disabled = true;
    status.textContent = "Getting the report…";
    try {
      const { path } = await this._hass.callWS({ type: "auth/sign_path", path: `/api/ha_overwatch/report/${incident}/${name}`, expires: 300 });
      const url = this._hass.hassUrl ? this._hass.hassUrl(path) : path;
      const found = await fetch(url, { method: "HEAD" });
      if (found.status === 404) throw new Error("This report is no longer kept.");
      if (!found.ok) throw new Error(`Home Assistant answered ${found.status}.`);
      // As Home Assistant's own downloads do, so that its phone apps handle it too.
      const link = document.createElement("a");
      link.href = url;
      link.download = "";
      this.shadowRoot.append(link);
      link.click();
      link.remove();
      status.textContent = "The download has started.";
    } catch (err) {
      status.textContent = `The report could not be opened. ${err.message || ""}`;
    }
    button.disabled = false;
  }
}
if (!customElements.get("overwatch-report-page")) customElements.define("overwatch-report-page", OverwatchReportPage);
