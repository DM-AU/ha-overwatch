/* HA Overwatch: makeDraggable, the shared helper that lets a floating panel be dragged by its
 * title bar and remembers where it was left. Used by Settings, the zone editor, the log and others. */

function makeDraggable(panel, titlebar, storageKey) {
  if (!panel || !titlebar) return () => {};

  let drag = { active: false, ox: 0, oy: 0 };
  let pos  = { x: null, y: null };

  function applyPos(x, y) {
    // Clamp to viewport
    x = Math.max(0, Math.min(window.innerWidth  - 60, x));
    y = Math.max(0, Math.min(window.innerHeight - 60, y));
    pos.x = x; pos.y = y;
    panel.style.position = "fixed";
    panel.style.left     = x + "px";
    panel.style.top      = y + "px";
    panel.style.right    = "unset";
    panel.style.bottom   = "unset";
    if (storageKey) {
      localStorage.setItem(storageKey + "_x", x);
      localStorage.setItem(storageKey + "_y", y);
    }
  }

  function restorePos() {
    if (!storageKey || isPhone()) return;
    const sx = localStorage.getItem(storageKey + "_x");
    const sy = localStorage.getItem(storageKey + "_y");
    if (sx !== null && sy !== null) applyPos(Number(sx), Number(sy));
  }

  titlebar.style.cursor = "grab";

  titlebar.addEventListener("pointerdown", e => {
    if (isPhone() || e.target.closest("button, input, select, textarea")) return;   // a phone shows it over the whole screen
    drag.active = true;
    const rect = panel.getBoundingClientRect();
    drag.ox = e.clientX - rect.left;
    drag.oy = e.clientY - rect.top;
    titlebar.setPointerCapture(e.pointerId);
    titlebar.style.cursor = "grabbing";
    e.preventDefault();
  });

  titlebar.addEventListener("pointermove", e => {
    if (!drag.active) return;
    applyPos(e.clientX - drag.ox, e.clientY - drag.oy);
  });

  titlebar.addEventListener("pointerup", () => {
    drag.active = false;
    titlebar.style.cursor = "grab";
  });

  restorePos();
  return restorePos;
}
