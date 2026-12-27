"use strict";
const REPO = "https://api.github.com/repos/hanklu2020/Atlas-Data";
const SP_ENDPOINT = REPO + "/contents/data/",
  SP_KEY = "atlas-sp-read-token";
class SourceError extends Error {
  constructor(status) {
    super(
      {
        401: "登入憑證無效",
        403: "權限不足或已限流",
        404: "找不到資料或缺少讀取權限",
        429: "請求過多，請稍後更新",
        408: "讀取逾時",
      }[status] || "資料服務無法使用",
    );
    this.status = status;
  }
}
async function requestJSON(url, { signal, token, body } = {}) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal?.throwIfAborted();
  signal?.addEventListener("abort", cancel, { once: true });
  const timer = setTimeout(cancel, 20000);
  try {
    const headers = {};
    if (token) {
      requireData(url.startsWith(REPO + "/"));
      headers.Authorization = "Bearer " + token;
      headers.Accept = url.startsWith(SP_ENDPOINT)
        ? "application/vnd.github.raw+json"
        : "application/vnd.github+json";
    }
    if (body && document.querySelector('[name="atlas-preview"]'))
      throw Error("驗收版僅讀取");
    if (body) headers["Content-Type"] = "application/json";
    const r = await fetch(url, {
      method: body ? "POST" : "GET",
      headers,
      body: body && JSON.stringify(body),
      signal: controller.signal,
      cache: "no-store",
      redirect: "error",
      referrerPolicy: "no-referrer",
    });
    if (!r.ok) throw new SourceError(r.status);
    return r.status === 204 ? null : await r.json();
  } catch (e) {
    if (signal?.aborted) throw signal.reason;
    if (controller.signal.aborted) throw new SourceError(408);
    throw e;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
  }
}
class DataSession {
  #token;
  lifetime = new AbortController();
  pending = new Map();
  sources = new Map();
  accepted = new Map();
  head = null;
  constructor(token) {
    this.#token = token;
  }
  get signal() {
    return this.lifetime.signal;
  }
  close() {
    this.lifetime.abort();
    this.#token = "";
    this.pending.clear();
    this.sources.clear();
    this.accepted.clear();
    this.head = null;
  }
  share(key, work) {
    this.signal.throwIfAborted();
    if (this.pending.has(key)) return this.pending.get(key);
    const job = work().finally(() => this.pending.delete(key));
    this.pending.set(key, job);
    return job;
  }
  request(url, body) {
    return requestJSON(url, { token: this.#token, signal: this.signal, body });
  }
  version(force = false) {
    if (!force && this.head?.until > Date.now())
      return Promise.resolve(this.head.sha);
    return this.share("main", async () => {
      const { sha } = await this.request(REPO + "/commits/main");
      requireData(/^[a-f0-9]{40}$/.test(sha), "版本資料無效");
      this.signal.throwIfAborted();
      this.head = { sha, until: Date.now() + 300000 };
      return sha;
    });
  }
  async read(name, sha, force) {
    const prev = this.sources.get(name);
    if (!force && prev?.sha === sha) return prev.value;
    return this.share(sha + "/" + name, async () => {
      const data = await this.request(SP_ENDPOINT + name + "?ref=" + sha);
      this.signal.throwIfAborted();
      validateSource(name, data, prev?.value);
      if (sha === this.head?.sha) this.sources.set(name, { sha, value: data });
      return data;
    });
  }
  async snapshot(key, required, optional = [], force = false) {
    const sha = await this.version(force);
    const all = [...required, ...optional];
    const values = await Promise.allSettled(
      all.map((name) => this.read(name, sha, force)),
    );
    this.signal.throwIfAborted();
    const parts = {},
      missing = [];
    for (const [i, result] of values.entries()) {
      const name = all[i];
      if (result.status === "fulfilled") parts[name] = result.value;
      else if (required.includes(name)) throw result.reason;
      else missing.push(name);
    }
    requireData(sha === this.head?.sha, "版本已更新，請重新讀取");
    const prev = this.accepted.get(key);
    if (prev && missing.some((name) => prev.parts[name]))
      return { ...prev, missing, retained: true };
    const latest = Object.fromEntries(
      Object.entries(parts)
        .filter(([, x]) => x.rows)
        .map(([name, x]) => [name, x.rows.at(-1)[0]]),
    );
    const snap = { sha, parts, latest, missing, retained: false };
    this.accepted.set(key, snap);
    return snap;
  }
}
const goldSources = [
  "gold-annual.json",
  "gold-daily.json",
  "gold-indicators.json",
];
async function goldSnapshot(session, force) {
  const snap = await session.snapshot(
    "gold",
    ["gold.json"],
    goldSources,
    force,
  );
  const labels = {
    "gold-annual.json": "年線",
    "gold-daily.json": "日線",
    "gold-indicators.json": "附圖",
  };
  const missing = snap.missing.map((k) => labels[k]).join("、");
  const history = assembleGold(snap.parts);
  return {
    history,
    indicators: snap.parts["gold-indicators.json"] || null,
    warning: missing
      ? snap.retained
        ? missing + "更新失敗 · 保留上一版至 " + history.at(-1)[0]
        : "缺少" + missing + " · 僅顯示可用資料"
      : "",
    snap,
  };
}
