"use strict";
// Gesture boundary: native page zoom/double tap suppressed without canceling chart pointer/touch streams.
const nativeShell = $("appShell");
for (const type of ["gesturestart", "gesturechange", "gestureend"])
  nativeShell.addEventListener(
    type,
    (e) => {
      if (e.cancelable) e.preventDefault();
    },
    { passive: false },
  );
nativeShell.addEventListener("contextmenu", (e) => {
  if (!e.target.closest("input,textarea,a") && e.cancelable) e.preventDefault();
});
// One viewport authority. No fixed status-bar padding or screen-height expansion.
const viewport = window.visualViewport;
let viewportFrame = 0,
  viewportHeight = 0;
function syncViewport() {
  const editing = document.activeElement?.matches("input,textarea,select");
  if (viewport && Math.abs(viewport.scale - 1) > 0.01) return; // Chart gestures must not resize the shell.
  const height = Math.floor(
    viewport?.height ||
      document.documentElement.clientHeight ||
      window.innerHeight,
  );
  if (height > 0 && height !== viewportHeight) {
    viewportHeight = height;
    nativeShell.style.setProperty("--atlas-viewport-height", height + "px");
  }
  if (!editing && (window.scrollX || window.scrollY)) window.scrollTo(0, 0);
}
function queueViewport() {
  if (viewportFrame) return;
  viewportFrame = requestAnimationFrame(() => {
    viewportFrame = 0;
    syncViewport();
  });
}
for (const type of ["resize", "orientationchange", "pageshow", "focus"])
  window.addEventListener(type, queueViewport, { passive: true });
viewport?.addEventListener("resize", queueViewport, { passive: true });
viewport?.addEventListener("scroll", queueViewport, { passive: true });
nativeShell.addEventListener("focusin", queueViewport);
nativeShell.addEventListener("focusout", queueViewport);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") queueViewport();
});
syncViewport();
queueViewport();
// Seamless Update: persist only UI state; never persist tokens or private financial observations here.
const STATE_KEY = "atlas-research-state-v1",
  APP_VERSION = document.querySelector("[name=atlas-version]").content;
let pendingBitcoinZoom = null;
const validRange = (r) =>
  Array.isArray(r) && r.length === 2 && r.every(validDay) && r[0] <= r[1];
function restoreResearch() {
  try {
    const s = releaseGuard.read();
    if (!s || s.schema !== 1) return;
    if (["bitcoin", "sp500", "energy", "gold"].includes(s.asset))
      asset = s.asset;
    if (["mvrv", "aviv"].includes(s.metric)) metric = s.metric;
    if (["dist", "cycles", "embed"].includes(s.mode))
      mode = lastBitcoin = s.mode;
    if (typeof s.four === "boolean") four = s.four;
    if (["breadth", "compare", "spx", "ndx", "sox"].includes(s.index))
      index = s.index;
    for (const k of ["breadth", "compare", "spx", "ndx", "sox"])
      if (validRange(s.ranges?.[k])) independentRanges[k] = s.ranges[k];
    if (validRange(s.lockedRange)) {
      lockedRange = s.lockedRange;
      rangeLocked = s.rangeLocked === true;
    }
    for (const k of [...compareNames, ...compareTickers])
      if (typeof s.selected?.[k] === "boolean")
        compareSelected[k] = s.selected[k];
    if (
      asset === "bitcoin" &&
      Array.isArray(s.zoom) &&
      s.zoom.length === 2 &&
      s.zoom.every((v) => Number.isFinite(v) && v >= 0 && v <= 100) &&
      s.zoom[0] < s.zoom[1]
    )
      pendingBitcoinZoom = {
        key: [metric, mode, four].join("|"),
        range: s.zoom,
      };
    rangeUI();
  } catch (e) {
    releaseGuard.fail();
    throw e;
  }
}
function restoreBitcoinZoom() {
  if (!pendingBitcoinZoom || !chart) return;
  const saved = pendingBitcoinZoom;
  pendingBitcoinZoom = null;
  if (saved.key !== [metric, mode, four].join("|")) return;
  const [start, end] = saved.range;
  chart.dispatchAction({ type: "dataZoom", start, end });
}
function saveResearch() {
  if (!releaseGuard.ready) return false;
  try {
    let zoom =
      pendingBitcoinZoom?.key === [metric, mode, four].join("|")
        ? pendingBitcoinZoom.range
        : null;
    if (
      asset === "bitcoin" &&
      rows &&
      !(mode === "embed" && metric === "mvrv")
    ) {
      const z = chart?.getOption()?.dataZoom?.[0];
      if (Number.isFinite(z?.start) && Number.isFinite(z?.end))
        zoom = [z.start, z.end];
    }
    const previous = localStorage.getItem(STATE_KEY);
    if (previous && JSON.parse(previous)?.schema !== 1) return false;
    if (previous && previous !== localStorage.getItem(STATE_KEY + "-previous"))
      localStorage.setItem(STATE_KEY + "-previous", previous);
    localStorage.setItem(
      STATE_KEY,
      JSON.stringify({
        schema: 1,
        asset,
        metric,
        mode: asset === "bitcoin" ? mode : lastBitcoin,
        four,
        index,
        ranges: independentRanges,
        lockedRange,
        rangeLocked,
        selected: compareSelected,
        zoom,
      }),
    );
    return true;
  } catch {
    return false;
  }
}
let updateRegistration = null,
  waitingWorker = null,
  updateBusy = false,
  latestActivity = Date.now(),
  activePointers = new Set(),
  activityTimer = 0,
  pendingReload = false,
  reloading = false;
function recordActivity() {
  latestActivity = Date.now();
  clearTimeout(activityTimer);
  activityTimer = setTimeout(saveResearch, 1000);
}
for (const event of [
  "pointerdown",
  "pointermove",
  "pointerup",
  "pointercancel",
  "wheel",
  "keydown",
  "click",
  "touchstart",
  "touchend",
])
  nativeShell.addEventListener(
    event,
    (e) => {
      if (event === "pointerdown") activePointers.add(e.pointerId);
      if (event === "pointerup" || event === "pointercancel")
        activePointers.delete(e.pointerId);
      recordActivity();
    },
    { passive: true, capture: true },
  );
function safeToSwitch() {
  return (
    document.visibilityState === "hidden" ||
    (!activePointers.size &&
      !document.activeElement?.matches("input,textarea,select") &&
      Date.now() - latestActivity >= 60000 &&
      asset !== "bitcoin" &&
      $("spPlot").hidden)
  );
}
function transientLogin() {
  try {
    return !!spToken && localStorage.getItem(SP_KEY) !== spToken;
  } catch {
    return !!spToken;
  }
}
