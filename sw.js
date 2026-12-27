const RELEASE = {
  "files": {
    "atlas.js?v=1.0.0": "sha384-IbiaXtKqKRO9uTke13Z0V9JGPoedNKN6z7iudkRS08FihLvu6J96tlUDsbCrzE23",
    "boot.js?v=1.0.0": "sha384-QykrXyBVix+8MUevfV5jRpYi7PTAH3UPN+GqkUFRuBMWL/p8UTRDJdRvGpRrhZuE",
    "icon-192.png": "sha384-U3+wiKB0ic3zHGnf1Ah4RJj0RNQOh5EwDkrPBCFnxpd6HkNejw8hDESmBwiC3O/N",
    "icon-512.png": "sha384-g8CW4cHH/MCfNNWiDBRGMigww3AVQMeKYJLysKcCFftXKSZu5n8P1qSuafTqtfEh",
    "manifest.webmanifest": "sha384-kaE3szhjEsx52pj5nmjpxUMIrKV3YM1k2V8IIOa8ohONnPGkZhRxbdwZk9lzzF9N",
    "style.css?v=1.0.0": "sha384-5z88bht9GYN4bVPJwM4OCHKITROqlWzFhZB7p/wJ31efQ8s4Xycz8WSJ2ta0kEdC",
    "https://cdn.jsdelivr.net/npm/echarts@5.6.0/dist/echarts.min.js": "sha384-pPi0zxBAoDu6+JXW/C68UZLvBUUtU+7zonhif43rqj7pxsGyqyqzcian2Rj37Rss",
    "index.html": "sha384-ei9JPgT/04H8gOdGaIZOOMjONajUKef7kKyuzlmuLntTBhwAHi9ait/yP90obC0W"
  },
  "version": "1.0.0",
  "engine": "https://cdn.jsdelivr.net/npm/echarts@5.6.0/dist/echarts.min.js",
  "id": "1.0.0-357ba58ecba52404"
};
"use strict";
// RELEASE is injected by release.py. A failed install only deletes its own staging cache.
const ROOT = self.registration.scope;
const path = (name) => new URL(name, ROOT).href;
const prefix = "atlas-v1-" + new URL(ROOT).pathname + "-";
const stateKey = path(".atlas-active");
const meta = () => caches.open(prefix + "control");
const cache = prefix + RELEASE.id;
async function state() {
  const record = await (await meta()).match(stateKey);
  return record ? record.json() : {};
}
async function commit(next) {
  await (await meta()).put(stateKey, Response.json(next));
}
async function install() {
  const active = await state();
  if (
    active.version === RELEASE.version ||
    active.oldVersion === RELEASE.version ||
    (active.blocked || []).includes(RELEASE.version)
  )
    throw Error("Reuse of published version");
  if (await caches.has(cache)) {
    const prior = await state();
    if ([prior.current, prior.previous].includes(cache))
      throw Error("Use a fresh release version");
    await caches.delete(cache);
  }
  const target = await caches.open(cache);
  try {
    for (const [name, integrity] of Object.entries(RELEASE.files)) {
      const url = path(name);
      const response = await fetch(url, {
        cache: "reload",
        integrity,
        credentials: "omit",
        mode: "cors",
        redirect: "error",
      });
      if (!response.ok) throw Error("Incomplete release");
      await target.put(url, response);
    }
  } catch (error) {
    await caches.delete(cache);
    throw error;
  }
}
self.addEventListener("install", (e) => e.waitUntil(install()));
async function activate() {
  const prior = await state();
  let previous = prior.healthy ? prior.current : prior.previous;
  let oldVersion = prior.healthy ? prior.version : prior.oldVersion;
  if (
    !previous &&
    (await caches.has("atlas-release-0.2.0")) &&
    (await caches.match(path("index.html"), {
      cacheName: "atlas-release-0.2.0",
    }))
  ) {
    previous = "atlas-release-0.2.0";
    oldVersion = "0.2.0";
  }
  await commit({
    current: cache,
    version: RELEASE.version,
    previous,
    oldVersion,
    healthy: false,
    blocked: prior.blocked || [],
  });
  await self.clients.claim();
}
self.addEventListener("activate", (e) => e.waitUntil(activate()));
async function handleMessage(e) {
  const { type, version } = e.data || {},
    reply = (value) => e.ports[0]?.postMessage(value);
  if (type === "ATLAS_ACTIVATE") return self.skipWaiting();
  const s = await state();
  if (type === "ATLAS_VERSION")
    return reply({
      version: s.version,
      previous: s.oldVersion || null,
      healthy: !!s.healthy,
    });
  if (version !== s.version) return reply(false);
  if (type === "READY") {
    if (!s.healthy) {
      await commit({ ...s, healthy: true });
      for (const k of await caches.keys()) {
        if (
          k.startsWith(prefix) &&
          ![prefix + "control", s.current, s.previous].includes(k) &&
          !self.registration.installing &&
          !self.registration.waiting
        )
          await caches.delete(k);
      }
    }
    return reply(true);
  }
  if (type === "ROLLBACK" || (type === "BOOT_FAILED" && !s.healthy)) {
    if (
      !s.previous ||
      !(await caches.match(path("index.html"), { cacheName: s.previous }))
    )
      return reply(false);
    // The deployment may still point at the failed (or manually rejected)
    // release. Never retry that version after a successful rollback.
    await commit({
      current: s.previous,
      version: s.oldVersion,
      healthy: true,
      blocked: [...new Set([...(s.blocked || []), s.version])],
    });
    return reply(true);
  }
  reply(false);
}
let messages = Promise.resolve();
self.addEventListener("message", (e) => {
  messages = messages.catch(() => {}).then(() => handleMessage(e));
  e.waitUntil(messages);
});
self.addEventListener("fetch", (e) => {
  const r = e.request;
  if (r.method !== "GET" || r.headers.has("authorization")) return;
  const u = new URL(r.url);
  const nav =
    r.mode === "navigate" &&
    [ROOT, path("index.html")].includes(u.origin + u.pathname);
  const local = r.url.startsWith(ROOT);
  if (!nav && !local && r.url !== RELEASE.engine) return;
  if (local && !nav && !/\.(js|css|webmanifest|png)$/.test(u.pathname)) return;
  e.respondWith(
    (async () => {
      const s = await state(),
        key = nav ? path("index.html") : r.url;
      for (const k of [s.current, s.previous]) {
        if (!k) continue;
        const hit = await caches.match(key, { cacheName: k });
        if (hit) return hit;
        if (nav) break;
      }
      return Response.error();
    })(),
  );
});
