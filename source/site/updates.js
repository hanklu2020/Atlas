"use strict";
let manualSwitch = false;
function activateUpdate() {
  if (
    !waitingWorker ||
    updateBusy ||
    transientLogin() ||
    activePointers.size ||
    (!manualSwitch && !safeToSwitch()) ||
    !saveResearch()
  )
    return;
  updateBusy = true;
  waitingWorker.postMessage({ type: "ATLAS_ACTIVATE" });
  setTimeout(() => {
    updateBusy = false;
    manualSwitch = false;
  }, 15000);
}
async function checkController() {
  const info = await releaseGuard.tell("ATLAS_VERSION");
  if (info?.version === APP_VERSION && releaseGuard.ready)
    await releaseGuard.tell("READY");
  if (info?.version && info.version !== APP_VERSION) pendingReload = true;
  if (
    pendingReload &&
    !reloading &&
    !transientLogin() &&
    !activePointers.size &&
    (manualSwitch || safeToSwitch()) &&
    saveResearch()
  ) {
    reloading = true;
    location.reload();
  }
}
async function checkUpdate() {
  if (!updateRegistration) return;
  if (navigator.onLine)
    try {
      await updateRegistration.update();
    } catch {}
  waitingWorker = updateRegistration.waiting;
  activateUpdate();
}
function observeWaiting() {
  waitingWorker = updateRegistration.waiting;
  if (waitingWorker) activateUpdate();
}
async function setupUpdate() {
  if (!("serviceWorker" in navigator) || location.protocol !== "https:") return;
  navigator.serviceWorker.addEventListener("controllerchange", checkController);
  updateRegistration = await navigator.serviceWorker.register("./sw.js", {
    updateViaCache: "none",
  });
  updateRegistration.addEventListener("updatefound", () => {
    const worker = updateRegistration.installing;
    worker?.addEventListener("statechange", () => {
      if (worker.state === "installed") observeWaiting();
    });
  });
  observeWaiting();
  await navigator.serviceWorker.ready;
  await checkController();

  setInterval(() => {
    checkUpdate();
    checkController();
  }, 60000);
}
window.addEventListener("pagehide", () => {
  saveResearch();
  activateUpdate();
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    activePointers.clear();
    saveResearch();
    activateUpdate();
    checkController();
  } else {
    checkController();
    checkUpdate();
  }
});
$("versionMenu").onclick = async () => {
  const status = $("versionStatus"),
    dialog = $("versions");
  $("returnVersion").disabled = $("useVersion").disabled = true;
  status.textContent = "檢查版本中…";
  dialog.showModal();
  const info = await releaseGuard.tell("ATLAS_VERSION");
  if (!info) {
    status.textContent = "尚未取得離線版本，請保持連線並用 HTTPS 開啟。";
    return;
  }
  if (updateRegistration && navigator.onLine)
    try {
      await updateRegistration.update();
    } catch {}
  waitingWorker = updateRegistration?.waiting;
  status.textContent =
    "使用中 " +
    info.version +
    (info.previous ? " · 可復原至 " + info.previous : " · 尚無上一版") +
    (waitingWorker ? " · 新版已就緒" : "");
  $("returnVersion").disabled = !info.previous || transientLogin();
  $("useVersion").disabled = !waitingWorker || transientLogin();
};
$("returnVersion").onclick = async () => {
  if (!(await releaseGuard.rollback()))
    $("versionStatus").textContent = "無法安全回退，已保留現有版本。";
};
$("useVersion").onclick = () => {
  if (
    !waitingWorker ||
    transientLogin() ||
    activePointers.size ||
    !saveResearch()
  ) {
    $("versionStatus").textContent = "尚未能保存研究狀態，已暫停切換。";
    return;
  }
  manualSwitch = true;
  activateUpdate();
};
