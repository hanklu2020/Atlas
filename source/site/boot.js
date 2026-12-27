"use strict";
// Loaded before the chart engine so a failed dependency cannot silence recovery.
const releaseGuard = (() => {
  const version = document.querySelector("[name=atlas-version]").content;
  const supported =
    "serviceWorker" in navigator && location.protocol === "https:";
  const storageKey = "atlas-research-state-v1",
    backup = storageKey + "-previous";
  let ready = false,
    failed = false;
  async function tell(type) {
    const controller = supported && navigator.serviceWorker.controller;
    if (!controller) return false;
    return new Promise((resolve) => {
      const channel = new MessageChannel();
      const timer = setTimeout(() => {
        channel.port1.close();
        resolve(false);
      }, 3000);
      channel.port1.onmessage = (event) => {
        clearTimeout(timer);
        channel.port1.close();
        resolve(event.data);
      };
      controller.postMessage({ type, version }, [channel.port2]);
    });
  }
  function read() {
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw === null) return null;
      try {
        const saved = JSON.parse(raw);
        if (saved?.schema !== 1) throw Error();
        return saved;
      } catch {
        let previous;
        try {
          previous = JSON.parse(localStorage.getItem(backup) || "null");
        } catch {}
        if (previous?.schema !== 1) {
          // Keep the unreadable input in place. A new release may understand it.
          document.getElementById("status").textContent = "研究設定無法載入";
          return null;
        }
        localStorage.setItem(storageKey, JSON.stringify(previous));
        return previous;
      }
    } catch (error) {
      if (error.name === "SecurityError") return null;
      throw error;
    }
  }
  async function fail() {
    if (failed || ready) return;
    failed = true;
    if (await tell("BOOT_FAILED")) {
      location.reload();
      return;
    }
    document.getElementById("status").textContent =
      "啟動失敗，請重新開啟 Atlas 或還原上一版";
  }
  window.addEventListener(
    "error",
    (e) => {
      if (!ready && (e.error || e.target?.tagName === "SCRIPT")) fail();
    },
    true,
  );
  const timer = setTimeout(fail, 55000);
  return {
    tell,
    read,
    fail,
    get ready() {
      return ready;
    },
    async healthy() {
      if (failed || !window.echarts || !document.getElementById("workspace"))
        return fail();
      clearTimeout(timer);
      ready = true;
      if (supported) await tell("READY");
    },
    async rollback() {
      if (!ready || !saveResearch()) return false;
      if (
        typeof activePointers !== "undefined" &&
        (activePointers.size || transientLogin())
      )
        return false;
      if (await tell("ROLLBACK")) {
        location.reload();
        return true;
      }
      return false;
    },
  };
})();
