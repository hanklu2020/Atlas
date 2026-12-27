// contracts.js
"use strict";
const priceColumns = "date,open,high,low,close";
const breadthColumns = "date,sma20,sma50,sma200";
const firstObservation = {
  "spx.json": "1927-12-30",
  "ndx.json": "1985-10-01",
  "sox.json": "1994-05-04",
  "breadth.json": "2007-01-02",
  "ndx-breadth.json": "2006-12-29",
  "sox-breadth.json": "2007-02-20",
  "gold.json": "1960-01-01",
  "gold-annual.json": "1791-12-31",
  "gold-daily.json": "1968-04-01",
  ratio: "1960-01-01",
  yield: "2003-01-02",
  cot: "2006-06-13",
};
// Phase 0 coverage floors protect first visits without a prior snapshot.
const coverageFloor = {
  "spx.json": 24864,
  "ndx.json": 10389,
  "sox.json": 8217,
  "gold-daily.json": 14825,
  "gold.json": 803,
  "gold-annual.json": 235,
  "breadth.json": 5050,
  "ndx-breadth.json": 5016,
  "sox-breadth.json": 4995,
};
function requireData(ok, reason = "資料驗證失敗") {
  if (!ok) throw new Error(reason);
}
function validDay(s) {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = Date.parse(s);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s;
}
function validateSeries(name, rows, old, validate) {
  requireData(Array.isArray(rows) && rows.length > 0, "資料空白");
  let prev = "",
    matched = 0;
  for (const r of rows) {
    requireData(
      Array.isArray(r) && validDay(r[0]) && r[0] > prev,
      "日期錯誤、重複或未排序",
    );
    validate(r, prev);
    prev = r[0];
    if (old?.[matched]?.[0] === prev) matched++;
  }
  requireData(
    !firstObservation[name] || rows[0][0] <= firstObservation[name],
    "歷史起點縮短",
  );
  requireData(
    rows.length >= (coverageFloor[name] || 1),
    "歷史筆數短於已驗證基準",
  );
  requireData(!old || matched === old.length, "原有觀測日期遺失");
}
const positive = (x) => Number.isFinite(x) && x > 0;
function validateSource(name, j, old) {
  if (name === "gold-indicators.json") {
    requireData(j.schema === 1);
    for (const k of ["ratio", "yield", "cot"]) {
      validateSeries(k, j.series?.[k]?.rows, old?.series[k].rows, (r) => {
        requireData(r[1] === null || Number.isFinite(r[1]));
        if (k === "cot")
          requireData(
            positive(r[3]) &&
              Number.isFinite(r[2]) &&
              Number.isFinite(r[1]) &&
              Math.abs(r[1] - (100 * r[2]) / r[3]) < 0.00000051,
          );
      });
    }
    return j;
  }
  const stock = name.startsWith("stocks/");
  const breadth = name.endsWith("breadth.json");
  const gold = name.startsWith("gold");
  const cols = stock
    ? "date,close"
    : gold
      ? "date,price"
      : breadth
        ? breadthColumns
        : priceColumns;
  requireData(
    Array.isArray(j.columns) &&
      (breadth ? j.columns.slice(0, 4) : j.columns).join(",") === cols,
  );
  if (stock) requireData(j.symbol === name.slice(7, -5));
  validateSeries(name, j.rows, old?.rows, (r, prev) => {
    requireData(r.length === j.columns.length);
    if (breadth)
      requireData(
        r
          .slice(1, 4)
          .every(
            (x) => x === null || (Number.isFinite(x) && x >= 0 && x <= 100),
          ),
      );
    else if (stock || gold) {
      requireData(positive(r[1]));
      if (prev && j.symbol === "BTC-USD")
        requireData(Date.parse(r[0]) - Date.parse(prev) === 86400000);
    } else {
      const [, o, h, l, c] = r;
      requireData(
        [o, h, l, c].every(positive) &&
          l <= Math.min(o, c) &&
          h >= Math.max(o, c),
      );
    }
  });
  requireData(!j.latest || j.latest === j.rows.at(-1)[0]);
  return j;
}
function mergeSP(p, b, id = "spx") {
  const prefix = id === "spx" ? "" : id + "-";
  validateSource(id + ".json", p);
  validateSource(prefix + "breadth.json", b);
  const pm = new Map(p.rows.map((r) => [r[0], r.slice(1, 5)])),
    bm = new Map(b.rows.map((r) => [r[0], r.slice(1, 4)]));
  return [...new Set([...pm.keys(), ...bm.keys()])]
    .sort()
    .map((d) => [
      d,
      ...(pm.get(d) || [null, null, null, null]),
      ...(bm.get(d) || [null, null, null]),
    ]);
}
function assembleGold(parts) {
  const annual = parts["gold-annual.json"]?.rows || [];
  const monthly = parts["gold.json"].rows;
  const daily = parts["gold-daily.json"]?.rows || [];
  return [
    ...annual
      .filter((r) => r[0] < monthly[0][0])
      .map((r) => [...r, "年均價 · MeasuringWorth"]),
    ...monthly
      .filter(
        (r) =>
          (!daily.length || r[0] < daily[0][0]) &&
          (r[0] >= "1968-01-01" || !annual.length || r[0].endsWith("-12-01")),
      )
      .map((r) => [
        ...r,
        r[0] < "1968-01-01" ? "年度值 · World Bank" : "月均價 · World Bank",
      ]),
    ...daily.map((r) => [
      ...r,
      r[0] < "2015-01-01"
        ? "LBMA 定盤 · GoldPrice.com"
        : "日收盤 · Metals.dev / GoldPrice.com",
    ]),
  ];
}

;
// data.js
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

;
// analysis.js
"use strict";
const DAY = 86400000,
  HALVINGS = ["2012-11-28", "2016-07-09", "2020-05-11", "2024-04-20"],
  API =
    "https://community-api.coinmetrics.io/v4/timeseries/asset-metrics?assets=btc&metrics=CapMVRVCur&frequency=1d&start_time=2009-01-03&page_size=10000",
  KEY = "atlas-mvrv-v1";
const median = (a) => {
  const s = [...a].sort((x, y) => x - y),
    m = s.length >> 1;
  return s.length ? (s[m] + s[(s.length - 1) >> 1]) / 2 : null;
};
function distribution(rows, four) {
  const latest = rows.at(-1),
    cut = new Date(latest[0]);
  cut.setUTCFullYear(cut.getUTCFullYear() - 4);
  const selected = four ? rows.filter((r) => r[0] > cut.getTime()) : rows;
  const vals = selected.map((r) => r[1]),
    min = Math.min(...vals),
    max = Math.max(...vals),
    width = (max - min) / 40 || 1,
    bins = Array(40).fill(0);
  for (const v of vals)
    bins[Math.max(0, Math.min(39, Math.floor((v - min) / width)))]++;
  return {
    latest,
    selected,
    min,
    max,
    width,
    bins,
    median: median(vals),
    percent: (100 * vals.filter((v) => v <= latest[1]).length) / vals.length,
  };
}
function cycles(rows) {
  const starts = HALVINGS.map(Date.parse),
    series = starts.map((s, i) =>
      rows
        .filter((r) => r[0] >= s && r[0] < (starts[i + 1] ?? Infinity))
        .map((r) => [Math.round((r[0] - s) / DAY), r[1]]),
    ),
    maps = series.map((s) => new Map(s)),
    now = series[3].at(-1)?.[0] ?? 0,
    limit = Math.max(...series.map((s) => s.at(-1)?.[0] ?? 0)),
    mid = [];
  for (let d = 0; d <= limit; d++) {
    const values = maps
      .slice(0, 3)
      .map((m) => m.get(d))
      .filter(Number.isFinite);
    if (values.length) mid.push([d, median(values)]);
  }
  const score = maps
    .slice(0, 3)
    .map((m, i) => {
      const pairs = series[3].filter(([d]) => m.has(d) && m.get(d) > 0);
      return {
        year: HALVINGS[i].slice(0, 4),
        n: pairs.length,
        error: pairs.length
          ? (100 *
              pairs.reduce(
                (s, [d, v]) => s + Math.abs(v - m.get(d)) / m.get(d),
                0,
              )) /
            pairs.length
          : Infinity,
      };
    })
    .sort((a, b) => a.error - b.error);
  return { series, mid, now, score };
}
function mergeBreadth(files) {
  const maps = files.map((b) => {
    if (
      b.columns?.slice(0, 4).join(",") !== "date,sma20,sma50,sma200" ||
      !Array.isArray(b.rows) ||
      !b.rows.length
    )
      throw Error("Breadth 資料格式錯誤");
    let prev = "";
    const m = new Map();
    for (const r of b.rows) {
      if (
        !/^\d{4}-\d{2}-\d{2}$/.test(r[0]) ||
        r[0] <= prev ||
        r.slice(1, 4).length !== 3 ||
        r
          .slice(1, 4)
          .some((v) => v !== null && (!Number.isFinite(v) || v < 0 || v > 100))
      )
        throw Error("Breadth 資料驗證失敗");
      prev = r[0];
      m.set(r[0], r.slice(1, 4));
    }
    return m;
  });
  return [...new Set(maps.flatMap((m) => [...m.keys()]))]
    .sort()
    .map((d) => [d, ...maps.flatMap((m) => m.get(d) || [null, null, null])]);
}
function mergeCompare(files) {
  const maps = files.map(
    ([p, b], i) =>
      new Map(mergeSP(p, b, breadthIds[i]).map((r) => [r[0], [r[4], r[7]]])),
  );
  return [...new Set(maps.flatMap((m) => [...m.keys()]))]
    .sort()
    .map((d) => [
      d,
      ...maps.map((m) => m.get(d)?.[0] ?? null),
      ...maps.map((m) => m.get(d)?.[1] ?? null),
    ]);
}
function rebased(rows, range, tickers) {
  const visible = rows.filter((r) => r[0] >= range[0] && r[0] <= range[1]),
    positive = (v) => Number.isFinite(v) && v > 0,
    available = [1, 2, 3].filter((i) => visible.some((r) => positive(r[i]))),
    common = available.length
      ? visible.find((r) => available.every((i) => positive(r[i])))
      : null;
  const columns = [1, 2, 3, ...tickers.map((_, i) => 7 + i)],
    names = [...compareNames, ...tickers],
    bases = {};
  const series = columns.map((k, i) => {
    const base =
      i < 3
        ? common && positive(common[k])
          ? common
          : null
        : visible.find(
            (r) => r[0] >= (common?.[0] || range[0]) && positive(r[k]),
          );
    if (base) bases[names[i]] = base[0];
    return rows.map((r) =>
      base && r[0] >= base[0] && positive(r[k])
        ? Math.log10(r[k] / base[k])
        : null,
    );
  });
  return { series, bases, common: common?.[0] || null };
}
const returnPct = (v) => (10 ** v - 1) * 100,
  returnLabel = (v) =>
    Number.isFinite(v)
      ? (returnPct(v) > 0 ? "+" : "") +
        Number(returnPct(v).toPrecision(4)) +
        "%"
      : "—";
const goldTimes = new WeakMap();
function goldAt(rows, t) {
  if (!rows.length) return null;
  if (t === null) return rows.findLast((r) => r[1] !== null) || null;
  let dates = goldTimes.get(rows);
  if (!dates) {
    dates = Float64Array.from(rows, (r) => Date.parse(r[0]));
    goldTimes.set(rows, dates);
  }
  let lo = 0,
    hi = rows.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (dates[m] <= t) lo = m + 1;
    else hi = m;
  }
  return lo ? rows[lo - 1] : null;
}
function goldValue(d, r) {
  return !r || r[1] === null
    ? "—"
    : Number(r[1]).toLocaleString("en-US", {
        maximumFractionDigits: d[0] === "Gold" ? 2 : 2,
        minimumFractionDigits: d[0] === "Gold" ? 0 : 2,
      }) + (d[1] ? " " + d[1] : "");
}
function goldDate(t) {
  return new Date(t).toISOString().slice(0, 10);
}

;
// bitcoin.js
"use strict";
const $ = (id) => document.getElementById(id),
  sources = [
    [
      "Axel Adler Jr.",
      "https://axeladlerjr.com/charts/bitcoin-mvrv-ratio/embed.html",
      "https://axeladlerjr.com/charts/bitcoin-mvrv-ratio/",
    ],
  ];
let asset = "bitcoin",
  metric = "mvrv",
  mode = "dist",
  four = true,
  rows,
  chart,
  timer,
  generation = 0;
const datasets = { mvrv: {}, aviv: {} };
const AVIV = "https://bitview.space/api/series/";
const date = (t) => new Date(t).toISOString().slice(0, 10),
  fmt = (v) => Number(v.toPrecision(4)).toString(),
  pressed = (id, v) => $(id).setAttribute("aria-pressed", String(v));
async function data(which, force = false) {
  const state = datasets[which],
    key = which === "mvrv" ? KEY : "atlas-aviv-v1";
  if (!state.rows) {
    try {
      const c = JSON.parse(localStorage.getItem(key));
      if (
        Array.isArray(c?.rows) &&
        Number.isFinite(c.stamp) &&
        c.stamp > 0 &&
        c.stamp <= Date.now() &&
        c.rows.length >= 1000 &&
        c.rows.every(
          (r, i) =>
            Number.isFinite(r[0]) &&
            positive(r[1]) &&
            (!i || r[0] > c.rows[i - 1][0]),
        )
      ) {
        state.rows = c.rows;
        state.stamp = c.stamp;
      }
    } catch {}
  }
  if (!force && state.rows && date(state.stamp) === date(Date.now()))
    return state;
  if (state.pending) return state.pending;
  const controller = (state.controller = new AbortController());
  state.pending = (async () => {
    try {
      const get = (url) => requestJSON(url, { signal: controller.signal });
      const clean = new Map();
      if (which === "aviv") {
        const [v, d] = await Promise.all([
          get(AVIV + "aviv/day1"),
          get(AVIV + "date/day1"),
        ]);
        for (let i = 0; i < v.data.length; i++) {
          const val = v.data[i],
            t = Date.parse(d.data[v.start + i - d.start]);
          if (
            typeof val === "number" &&
            Number.isFinite(val) &&
            val > 0 &&
            Number.isFinite(t) &&
            t < Date.parse(date(Date.now()))
          )
            clean.set(t, val);
        }
      } else {
        let url = API;
        const visited = new Set();
        while (url) {
          requireData(!visited.has(url));
          visited.add(url);
          requireData(
            new URL(url).origin === "https://community-api.coinmetrics.io",
          );
          const j = await get(url);
          for (const r of j.data) {
            const t = Date.parse(r.time),
              v = Number(r.CapMVRVCur);
            if (
              Number.isFinite(t) &&
              r.CapMVRVCur != null &&
              Number.isFinite(v) &&
              v > 0
            )
              clean.set(t, v);
          }
          url = j.next_page_url || null;
        }
      }
      const result = [...clean].sort((a, b) => a[0] - b[0]);
      if (result.length < 1000) throw Error("資料不足");
      controller.signal.throwIfAborted();
      requireData(
        !state.rows || state.rows.every((r) => clean.has(r[0])),
        "缺少已驗證日期",
      );
      state.rows = result;
      state.failed = false;
      state.stamp = Date.now();
      try {
        localStorage.setItem(
          key,
          JSON.stringify({ stamp: state.stamp, rows: result }),
        );
      } catch {}
      return state;
    } catch (e) {
      if (controller.signal.aborted) throw e;
      if (state.rows) {
        state.failed = true;
        return state;
      }
      throw e;
    }
  })();
  try {
    return await state.pending;
  } finally {
    if (state.controller === controller)
      state.pending = state.controller = null;
  }
}
function render() {
  if (asset !== "bitcoin" || (mode === "embed" && metric === "mvrv") || !rows)
    return;
  if (!window.echarts) {
    $("status").textContent = "圖表引擎載入失敗，請重新開啟 Atlas";
    return;
  }
  chart ??= echarts.init($("plot"));
  chart.off("click");
  $("detail").textContent = "";
  const cycleData = mode === "cycles" ? cycles(rows) : null;
  const histogram = mode === "dist" ? distribution(rows, four) : null;
  const slicedCycle = (day) =>
    cycleData.series
      .map(
        (s, i) =>
          HALVINGS[i].slice(0, 4) +
          " " +
          (s.find((p) => p[0] === day)?.[1]?.toFixed(2) ?? "—"),
      )
      .join("  ");
  const base = {
    animation: false,
    grid: { left: 48, right: 18, top: 15, bottom: 65 },
    tooltip: { trigger: "axis", confine: true },
    dataZoom: [
      { type: "inside", filterMode: "none" },
      { type: "slider", height: 18, bottom: 6, filterMode: "none" },
    ],
  };
  if (mode === "embed") {
    const latest = rows.at(-1),
      cut = new Date(latest[0]);
    cut.setUTCFullYear(cut.getUTCFullYear() - 4);
    const selected = four ? rows.filter((r) => r[0] > cut.getTime()) : rows;
    $("heading").textContent = "AVIV · Trend";
    $("summary").innerHTML =
      "<strong>AVIV " +
      fmt(latest[1]) +
      "</strong><div>" +
      date(selected[0][0]) +
      " – " +
      date(latest[0]) +
      "</div>";
    chart.setOption(
      {
        ...base,
        xAxis: { type: "time", axisLabel: { hideOverlap: true } },
        yAxis: { type: "value", name: "AVIV", min: 0 },
        series: [
          {
            name: "AVIV",
            type: "line",
            data: selected,
            showSymbol: false,
            lineStyle: { color: "#b98632", width: 1.8 },
            itemStyle: { color: "#b98632" },
            markLine: { symbol: "none", data: [{ yAxis: 1 }] },
          },
        ],
      },
      true,
    );
  } else if (mode === "dist") {
    const d = histogram,
      labels = d.bins.map((_, i) => fmt(d.min + d.width * i)),
      idx = Math.max(
        0,
        Math.min(39, Math.floor((d.latest[1] - d.min) / d.width)),
      );
    $("heading").textContent =
      metric.toUpperCase() + " · Historical Distribution";
    $("summary").innerHTML =
      "<strong>目前第 " +
      d.percent.toFixed(1) +
      " 百分位 · " +
      fmt(d.latest[1]) +
      '</strong><div class="metrics"><span>中位數 ' +
      fmt(d.median) +
      "</span><span>範圍 " +
      fmt(d.min) +
      "–" +
      fmt(d.max) +
      "</span><span>" +
      d.selected.length.toLocaleString() +
      " 天</span></div>" +
      date(d.selected[0][0]) +
      " – " +
      date(d.latest[0]);
    chart.setOption(
      {
        ...base,
        xAxis: {
          type: "category",
          data: labels,
          name: metric.toUpperCase(),
          nameLocation: "middle",
          nameGap: 27,
          axisLabel: { hideOverlap: true },
        },
        yAxis: { type: "value", name: "天數" },
        series: [
          {
            type: "bar",
            data: d.bins.map((v, i) => ({
              value: v,
              itemStyle: { color: i === idx ? "#b98632" : "#7896b7" },
            })),
            barCategoryGap: "5%",
            markLine: {
              symbol: "none",
              label: { formatter: "Now" },
              data: [{ xAxis: idx }],
            },
          },
        ],
        tooltip: {
          trigger: "axis",
          confine: true,
          formatter: (p) => {
            const i = p[0].dataIndex;
            return (
              fmt(d.min + i * d.width) +
              " – " +
              fmt(d.min + (i + 1) * d.width) +
              ": " +
              d.bins[i] +
              " 天"
            );
          },
        },
      },
      true,
    );
    chart.on("click", (p) => {
      if (p.componentType === "series")
        $("detail").textContent =
          fmt(d.min + p.dataIndex * d.width) +
          " – " +
          fmt(d.min + (p.dataIndex + 1) * d.width) +
          " · " +
          d.bins[p.dataIndex] +
          " 天";
    });
  } else {
    const c = cycleData,
      best = c.score[0];
    $("heading").textContent = metric.toUpperCase() + " · Halving Cycles";
    $("summary").innerHTML =
      "<strong>當前週期 Day " +
      c.now +
      "</strong><div>自 2024-04-20 · 最相似 " +
      (Number.isFinite(best.error)
        ? best.year + "（平均偏差 " + best.error.toFixed(1) + "%）"
        : "資料不足") +
      "</div><div>偏差＝同期日絕對相對誤差平均</div>";
    const line = (name, data, color, dash = false) => ({
      name,
      type: "line",
      data,
      showSymbol: false,
      lineStyle: {
        color,
        width: name === "2024" ? 2.4 : 1.3,
        type: dash ? "dashed" : "solid",
      },
      itemStyle: { color },
    });
    const s = [
      line("2024", c.series[3], "#b98632"),
      line("歷史中位數", c.mid, "#182334", true),
      line("2020", c.series[2], "#477ba6"),
      line("2016", c.series[1], "#778398"),
      line("2012", c.series[0], "#a9b7c9"),
    ];
    s[0].markLine = {
      symbol: "none",
      label: { formatter: "Day " + c.now },
      data: [{ xAxis: c.now }],
    };
    chart.setOption(
      {
        ...base,
        grid: { ...base.grid, top: 65 },
        legend: {
          top: 0,
          data: s.map((x) => x.name),
          textStyle: { fontSize: 11 },
        },
        xAxis: {
          type: "value",
          name: "減半後天數",
          nameLocation: "middle",
          nameGap: 27,
        },
        yAxis: { type: "value", name: metric.toUpperCase(), min: 0 },
        series: s,
      },
      true,
    );
  }
  chart.resize();
  restoreBitcoinZoom();
  chart.off("updateAxisPointer");
  chart.on("updateAxisPointer", (e) => {
    const a = e.axesInfo?.find((x) => x.axisDim === "x");
    if (!a) return;
    if (mode === "embed") {
      const r = rows.findLast((x) => x[0] <= a.value);
      if (r) $("detail").textContent = date(r[0]) + " · AVIV " + fmt(r[1]);
    } else if (mode === "cycles") {
      const day = Math.round(a.value);
      $("detail").textContent = "Day " + day + " · " + slicedCycle(day);
    } else {
      const i = Number(a.value),
        d = histogram;
      if (Number.isInteger(i) && d.bins[i] != null)
        $("detail").textContent =
          fmt(d.min + i * d.width) +
          "–" +
          fmt(d.min + (i + 1) * d.width) +
          " · " +
          d.bins[i] +
          " 天";
    }
  });
}
async function show(m, force = false) {
  showReadout(false);
  mode = m;
  const g = ++generation;
  clearTimeout(timer);
  const btc = asset === "bitcoin",
    embedded = m === "embed" && metric === "mvrv";
  for (const [name, state] of Object.entries(datasets)) {
    if (state.controller && (!btc || embedded || name !== metric)) {
      state.controller.abort();
      state.controller = state.pending = null;
    }
  }
  pressed("bitcoin", btc);
  pressed("sp500", asset === "sp500");
  pressed("energy", asset === "energy");
  pressed("gold", asset === "gold");
  $("goldRange").hidden = true;
  $("spPanel").classList.toggle("gold-view", asset === "gold");
  $("indexnav").hidden = asset !== "sp500";
  $("indexRange").hidden = asset !== "sp500";
  $("placeholder").hidden = asset !== "energy";
  $("metricnav").hidden = !btc;
  $("chartsnav").hidden = !btc;
  $("spPanel").hidden = asset !== "sp500" && asset !== "gold";
  $("footer").hidden = !btc;
  $("chart").hidden = !btc || !embedded;
  $("analysis").hidden = !btc || embedded;
  $("ranges").hidden = embedded || m === "cycles";
  pressed("mvrv", metric === "mvrv");
  pressed("aviv", metric === "aviv");
  for (const id of ["dist", "cycles", "embed"]) pressed(id, m === id);
  pressed("all", !four);
  pressed("four", four);
  $("status").textContent = "";
  if (!btc) {
    if (asset === "sp500") {
      $("spPlot").setAttribute("aria-label", "指數日 K 與市場寬度同步圖");
      return openSP(force);
    } else if (asset === "gold") return openGold(force);
    return;
  }
  if (embedded) {
    const s = sources[0];
    $("original").href = s[2];
    $("original").textContent = s[0] + " · 原始來源";
    if (force || $("chart").getAttribute("src") !== s[1]) {
      $("chart").src = s[1];
      $("status").textContent = "載入中…";
      timer = setTimeout(() => {
        if (mode === "embed")
          $("status").textContent = "若圖表空白，請重新載入";
      }, 15000);
    }
    return;
  }
  rows = null;
  chart?.clear();
  $("heading").textContent =
    metric.toUpperCase() +
    " · " +
    (m === "dist"
      ? "Historical Distribution"
      : m === "embed"
        ? "Trend"
        : "Halving Cycles");
  $("summary").textContent = "";
  $("detail").textContent = "";
  const which = metric;
  $("original").href =
    which === "mvrv"
      ? "https://coinmetrics.io/community-network-data/"
      : "https://bitview.space/";
  $("original").textContent =
    which === "mvrv"
      ? "Coin Metrics · CC BY-NC 4.0"
      : "Bitview (BRK) · CC BY 4.0";
  $("status").textContent = "載入 " + which.toUpperCase() + " 資料…";
  try {
    const s = await data(which, force);
    if (g !== generation) return;
    rows = s.rows;
    $("status").textContent =
      "資料日期 " +
      date(rows.at(-1)[0]) +
      (s.failed
        ? " · 更新失敗，保留快取"
        : date(s.stamp) !== date(Date.now())
          ? " · 快取"
          : "");
    render();
  } catch (e) {
    if (g === generation) $("status").textContent = "資料載入失敗，請重新載入";
  }
}
let lastBitcoin = "dist";
$("bitcoin").onclick = () => {
  if (asset === "bitcoin") return;
  asset = "bitcoin";
  show(lastBitcoin);
};
$("sp500").onclick = () => {
  if (asset === "sp500") return;
  if (asset === "bitcoin") lastBitcoin = mode;
  asset = "sp500";
  show(mode);
};
$("energy").onclick = () => {
  if (asset === "bitcoin") lastBitcoin = mode;
  asset = "energy";
  show(mode);
};
$("gold").onclick = () => {
  if (asset === "gold") return;
  if (asset === "bitcoin") lastBitcoin = mode;
  asset = "gold";
  show(mode);
};
for (const id of ["mvrv", "aviv"])
  $(id).onclick = () => {
    if (metric === id) return;
    metric = id;
    show(mode);
  };
for (const id of ["dist", "cycles", "embed"]) $(id).onclick = () => show(id);
$("all").onclick = () => {
  four = false;
  pressed("all", true);
  pressed("four", false);
  render();
};
$("four").onclick = () => {
  four = true;
  pressed("all", false);
  pressed("four", true);
  render();
};
$("chart").addEventListener("load", () => {
  if (asset === "bitcoin" && mode === "embed" && metric === "mvrv") {
    clearTimeout(timer);
    $("status").textContent = "";
  }
});
$("reload").onclick = () => show(mode, true);
window.addEventListener("resize", () => {
  if (asset === "bitcoin" && (mode !== "embed" || metric === "aviv"))
    chart?.resize();
});
if (window.ResizeObserver)
  new ResizeObserver(() => {
    if (asset === "bitcoin" && (mode !== "embed" || metric === "aviv"))
      chart?.resize();
  }).observe($("plot"));
window.addEventListener("online", () => show(mode));

;
// charts.js
"use strict";
const views = new Map();
let activeView = null;
function fitChart() {
  if (!spChart || $("spPlot").hidden || $("spPlot").clientWidth === 0) return;
  const host = spChart.getDom();
  if (
    host.clientWidth !== spChart.getWidth() ||
    host.clientHeight !== spChart.getHeight()
  ) {
    if (asset === "gold") goldResize();
    else { spChart.resize(); setEquityLabels(); }
  }
}
function viewKey() {
  return JSON.stringify([
    activeRange(),
    rangeLocked,
    rangeLocked ? [indexCache[index]?.calendar?.length, stockGeneration] : null,
    index === "compare"
      ? [compareTickers, stockGeneration, compareSelected]
      : null,
  ]);
}
function useView(key, source) {
  const parent = $("spPlot");
  let view = views.get(key);
  if (!view) {
    const host = document.createElement("div");
    host.className = "canvas-host";
    parent.replaceChildren(host);
    view = { chart: echarts.init(host), key };
  } else if (view !== activeView) parent.replaceChildren(view.chart.getDom());
  views.delete(key);
  views.set(key, view);
  activeView = view;
  spChart = view.chart;
  if (views.size > 3) {
    const [oldKey, old] = views.entries().next().value;
    old.chart.dispose();
    views.delete(oldKey);
  }
  const reuse =
    key !== "gold" && view.source === source && view.signature === viewKey();
  if (reuse) {
    renderedDates = view.dates;
    if (key === "compare") {
      compareRows = view.compare;
      compareBases = view.bases;
    }
    fitChart();
    readAt(null);
  }
  return reuse;
}
function rememberView() {
  activeView.signature = viewKey();
  activeView.source = spRows;
  activeView.dates = renderedDates;
  if (index === "compare") {
    activeView.compare = compareRows;
    activeView.bases = compareBases;
  }
}
function releaseViews() {
  for (const view of views.values()) view.chart.dispose();
  views.clear();
  activeView = null;
  spChart = null;
  $("spPlot").replaceChildren();
}
function readAt(i) {
  if (asset !== "sp500" || !activeView || !spRows) return;
  const rows = activeView.renderRows;
  const r =
    i == null
      ? (activeView.byDay?.get(activeRange()?.[1]) ?? rows?.at(-1))
      : rows?.[i];
  if (!r) return;
  const parts = [r[0]];
  if (index === "breadth") {
    for (const [j, k] of compareNames.entries())
      parts.push(
        k +
          " " +
          r
            .slice(1 + j * 3, 4 + j * 3)
            .map(spPct)
            .join("/"),
      );
  } else if (index === "compare") {
    const names = [...compareNames, ...compareTickers];
    for (const [j, k] of names.entries()) {
      if (compareSelected[k] === false) continue;
      const base = compareBases[k],
        col = j < 3 ? j + 1 : j + 4;
      const x = activeView.byDay.get(base)?.[col];
      parts.push(
        k +
          " " +
          (x > 0 && r[col] > 0 && r[0] >= base
            ? returnLabel(Math.log10(r[col] / x))
            : "—") +
          (j < 3 ? " · " + spPct(r[4 + j]) : ""),
      );
    }
  } else {
    parts.push(
      index.toUpperCase() + " " + (r[4]?.toFixed(2) ?? "—"),
      "20/50/200D " + r.slice(5, 8).map(spPct).join("/"),
    );
    if (index === "sox" && r[5] != null) parts.push(soxQuality(r[0]));
  }
  $("readout").textContent = parts.join("  ·  ");
}
function attachReadout(rows) {
  activeView.renderRows = rows;
  activeView.byDay = new Map(rows.map((r) => [r[0], r]));
  spChart.off("updateAxisPointer");
  const view = activeView;
  spChart.on("updateAxisPointer", (e) => {
    if (view !== activeView) return;
    const value = e.axesInfo?.find((x) => x.axisDim === "x")?.value;
    if (Number.isInteger(value)) readAt(value);
  });
  readAt(null);
}
function showReadout(on) {
  $("readout").hidden = !on;
  document.querySelector("header h1").hidden = on;
  document.querySelector("header small").hidden = on;
  if (!on) $("readout").textContent = "";
}

;
// equities.js
"use strict";
let spTip = false,
  spToken = "",
  spChart,
  spRows,
  spRequest = 0,
  spTimestamp = 0,
  index = "breadth";
const indexInfo = {
  spx: {
    price: "spx.json",
    breadth: "breadth.json",
    label: "SPX",
    credit:
      "Yahoo Finance · EODHD · Investing.com · Alpaca SIP · Wikipedia-derived membership (CC BY-SA)",
  },
  ndx: {
    price: "ndx.json",
    breadth: "ndx-breadth.json",
    label: "NDX",
    credit:
      "Yahoo Finance · TradingView Pine Logs (historical) · EODHD · Alpaca SIP · thuningxu/sp500nq100",
  },
};
indexInfo.sox = {
  price: "sox.json",
  breadth: "sox-breadth.json",
  label: "SOX",
  credit:
    "Yahoo Finance · EODHD · Alpaca SIP · Nasdaq 官方快照 · SEC SOXQ / SOXX 持倉重建 · Kibot / Yahoo 2008–2010 數學重建及17檔核心近似 · 早期價格含股息調整 · 其他日期固定籃子近似",
};
const breadthIds = ["spx", "ndx", "sox"];
const independentRanges = {};
let lockedRange = null,
  rangeLocked = false,
  renderedDates = [],
  rangeApplying = false;
const activeRange = () =>
  rangeLocked ? lockedRange : independentRanges[index];
function rangeUI() {
  const r = activeRange();
  $("indexFrom").value = r?.[0] || "";
  $("indexTo").value = r?.[1] || "";
  pressed("indexLock", rangeLocked);
  $("indexLock").innerHTML =
    '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="10" width="14" height="11" rx="2"/><path d="' +
    (rangeLocked ? "M8 10V6a4 4 0 0 1 8 0v4" : "M8 10V6a4 4 0 0 1 8 0") +
    '"/></svg>';
  $("indexLock").setAttribute(
    "aria-label",
    rangeLocked ? "解鎖時間區間" : "鎖定共用時間區間",
  );
}
function setRange(r) {
  if (rangeLocked) lockedRange = r;
  else independentRanges[index] = r;
  rangeUI();
}
// The locked calendar is a view projection, never an input to financial calculations.
function equityCalendar(parts) {
  return [...new Set(Object.values(parts).flatMap(p => p.rows.map(r => r[0])))].sort();
}
const alignedSources = new WeakMap();
function rangeRows(rows) {
  if (!activeRange())
    setRange([rows[Math.max(0, rows.length - 251)][0], rows.at(-1)[0]]);
  const r = activeRange();
  rangeUI();
  const original = new Map(rows.map(x => [x[0], x]));
  const entry = indexCache[index];
  const calendar = rangeLocked && entry?.calendar;
  const stocks = calendar ? compareTickers.flatMap(t => {
    const stock = stockData.get(t);
    return stock?.sha === entry.sha ? [...stock.prices.keys()] : [];
  }) : [];
  const dates = [...new Set([...original.keys(), ...(calendar || []), ...stocks, ...r])].sort();
  const projected = dates.map(d => original.get(d) || [d, ...Array(rows[0].length - 1).fill(null)]);
  if (calendar) alignedSources.set(projected, original);
  return dates.length === rows.length ? (calendar ? projected : rows) : projected;
}
// Missing observations remain null. Only structural dates inserted by the
// shared calendar are omitted from line geometry, so weekends don't create
// artificial breaks and original nulls still break the line.
function calendarLine(data, rows) {
  const original = alignedSources.get(rows);
  if (!original) return data;
  return rows.flatMap((r, i) => original.has(r[0]) ? [[r[0], data[i]]] : []);
}
function equityLabels(dates, range, width, boundaryGap = true) {
  const visible = dates.filter(d => d >= range[0] && d <= range[1]);
  const short = Date.parse(range[1]) - Date.parse(range[0]) < 90 * 86400000;
  const labelWidth = short ? 68 : 52;
  const count = Math.max(1, Math.floor(width / labelWidth));
  const ticks = new Set();
  for (let i = 0; i < Math.min(count, visible.length); i++) {
    const slots = Math.min(count, visible.length);
    const pos = Math.min(visible.length - 1, Math.floor((i + 0.5) * visible.length / slots));
    const fraction = boundaryGap ? (pos + 0.5) / visible.length : visible.length === 1 ? 0.5 : pos / (visible.length - 1);
    if (8 + fraction * width >= labelWidth / 2) ticks.add(visible[pos]);
  }
  return {
    interval: (_, d) => ticks.has(d),
    formatter: d => short ? d : d.slice(0, 7),
    hideOverlap: true,
    showMinLabel: true,
    showMaxLabel: true,
  };
}
function setEquityLabels() {
  if (!spChart || !renderedDates.length || !activeRange()) return;
  const layout = activeView?.axisLayout;
  if (!layout) return;
  const label = equityLabels(renderedDates, activeRange(), spChart.getWidth() - layout.inset, layout.boundaryGap);
  spChart.setOption({ xAxis: layout.visible.map(show => ({
    axisLabel: { ...label, show },
  })) }, { silent: true });
}
function rangeOption(option, rows) {
  renderedDates = rows.map(r => r[0]);
  const r = activeRange();
  for (const z of option.dataZoom) {
    z.startValue = r[0];
    z.endValue = r[1];
    if (z.type === "slider") z.showDetail = false; // full dates already shown above
  }
  // Use identical category geometry for all five locked views.
  if (rangeLocked) {
    for (const grid of option.grid) { grid.left = 8; grid.right = 60; }
    for (const axis of option.xAxis) axis.boundaryGap = true;
    for (const series of option.series)
      if (series.type === "line") series.data = calendarLine(series.data, rows);
  }
  const grid = option.grid[0];
  activeView.axisLayout = { inset: grid.left + grid.right, boundaryGap: option.xAxis[0].boundaryGap, visible: option.xAxis.map(a => a.axisLabel.show) };
  const label = equityLabels(renderedDates, r, spChart.getWidth() - grid.left - grid.right, option.xAxis[0].boundaryGap);
  for (const axis of option.xAxis) Object.assign(axis.axisLabel, label);
  return option;
}
function zoomChanged(event) {
  if (
    rangeApplying ||
    !renderedDates.length ||
    !spChart ||
    $("spPlot").hidden ||
    asset !== "sp500"
  )
    return;
  const action = event?.batch?.[0] ?? event;
  const z =
      Number.isFinite(action?.start) && Number.isFinite(action?.end)
        ? action
        : spChart.getOption().dataZoom[0],
    last = renderedDates.length - 1;
  const resolve = (v, p) =>
    typeof v === "string" && renderedDates.includes(v)
      ? v
      : Number.isFinite(v)
        ? renderedDates[Math.max(0, Math.min(last, Math.round(v)))]
        : renderedDates[
            Math.max(0, Math.min(last, Math.round((p * last) / 100)))
          ];
  const a = resolve(z.startValue, z.start),
    b = resolve(z.endValue, z.end);
  if (a && b && (a !== activeRange()?.[0] || b !== activeRange()?.[1])) {
    setRange([a, b]);
    if (index === "compare") rebaseCompare();
    setEquityLabels();
    readAt(null);
    rememberView();
  }
}
function renderRange(option, rows) {
  rangeApplying = true;
  try {
    spChart.off("datazoom", zoomChanged);
    spChart.setOption(rangeOption(option, rows), true);
    spChart.on("datazoom", zoomChanged);
    rememberView();
    attachReadout(rows);
  } finally {
    rangeApplying = false;
  }
}
$("indexLock").onclick = () => {
  if (!rangeLocked) {
    lockedRange = activeRange()?.slice() || null;
    rangeLocked = true;
  } else {
    const r = lockedRange;
    rangeLocked = false;
    if (r) independentRanges[index] = r.slice();
  }
  rangeUI();
  if (spRows && !$("spPlot").hidden) {
    if (rangeLocked) openSP();
    else drawSP();
  }
};
for (const id of ["indexFrom", "indexTo"])
  $(id).onchange = () => {
    const a = $("indexFrom").value,
      b = $("indexTo").value;
    if (!a || !b || a > b) {
      rangeUI();
      return;
    }
    setRange([a, b]);
    if (spRows && !$("spPlot").hidden) drawSP();
  };
rangeUI();
const indexCache = {};
for (const id of ["breadth", "compare", "spx", "ndx", "sox"])
  $(id).onclick = () => {
    if (index === id) return;
    ++spRequest;
    index = id;
    $("comparePanel").hidden = true;
    $("compareAdd").hidden = id !== "compare";
    renderedDates = [];
    rangeUI();
    setSPTip(false);
    setSPMeta(false);
    spRows = indexCache[id]?.rows;
    spTimestamp = indexCache[id]?.stamp || 0;
    $("spPlot").hidden = true;
    $("spButtons").hidden = true;
    $("spCredit").hidden = true;
    openSP();
  };
try {
  spToken = localStorage.getItem(SP_KEY) || "";
} catch {}
function spLogin() {
  $("goldRange").hidden = true;
  $("comparePanel").hidden = true;
  setSPTip(false);
  setSPMeta(false);
  $("spInfo").classList.add("notice");
  $("spLogin").hidden = false;
  $("spPlot").hidden = true;
  $("spButtons").hidden = true;
  $("spCredit").hidden = true;
}
const spPct = (v) => (v === null ? "—" : v.toFixed(2) + "%");
function spOption(rs) {
  const lookup = new Map(rs.map((r, i) => [r[0], i])),
    dates = rs.map((r) => r[0]),
    log = (v) => (v === null ? null : Math.log10(v)),
    firstOHLC = rs.findIndex(
      (r) =>
        r[4] !== null && !(r[1] === r[2] && r[2] === r[3] && r[3] === r[4]),
    ),
    closeOnlyEnd = firstOHLC < 0 ? rs.length : firstOHLC,
    axis = (i) => ({
      type: "category",
      gridIndex: i,
      data: dates,
      boundaryGap: true,
      axisLabel: {
        show: i === 1,
        hideOverlap: true,
        showMinLabel: true,
        showMaxLabel: true,
        fontSize: 10,
        formatter: (v) => v.slice(0, 7),
      },
      axisTick: { show: false },
      axisPointer: { show: true },
    }),
    line = (name, k, color, width) => ({
      name,
      type: "line",
      xAxisIndex: 1,
      yAxisIndex: 1,
      data: rs.map((r) => r[k]),
      showSymbol: false,
      lineStyle: { color, width },
      itemStyle: { color },
    });
  let lines = [
    line("20D", 5, "#777d89", 1.2),
    line("50D", 6, "#315bea", 1.5),
    line("200D", 7, "#e35454", 2.4),
  ];
  lines[2].markLine = {
    silent: true,
    symbol: "none",
    label: { show: false },
    data: [
      { yAxis: 85, lineStyle: { color: "#e35454", type: "dashed" } },
      { yAxis: 50, lineStyle: { color: "#888", type: "dotted" } },
      { yAxis: 15, lineStyle: { color: "#40965b", type: "dashed" } },
    ],
  };
  return {
    animation: false,
    grid: [
      { left: 8, right: 58, top: 8, height: "60%" },
      { left: 8, right: 58, top: "67%", bottom: 33 },
    ],
    legend: {
      data: ["20D", "50D", "200D"],
      top: "63%",
      left: "center",
      itemWidth: 12,
      itemHeight: 8,
      textStyle: { fontSize: 10 },
    },
    axisPointer: { link: [{ xAxisIndex: [0, 1] }] },
    tooltip: {
      show: true,
      showContent: spTip,
      trigger: "axis",
      confine: true,
      renderMode: "html",
      enterable: true,
      hideDelay: 0,
      className: "atlas-sp-tooltip",
      extraCssText: "cursor:pointer;touch-action:manipulation;",
      axisPointer: { type: "cross" },
      formatter: (p) => {
        const d = p[0]?.axisValue,
          r = rs[lookup.get(d)];
        return r
          ? r[0] +
              (r[4] === null
                ? "<br>無價格資料"
                : lookup.get(d) < closeOnlyEnd
                  ? "<br>歷史收盤價 " + r[4].toFixed(2)
                  : "<br>O " +
                    r[1].toFixed(2) +
                    " H " +
                    r[2].toFixed(2) +
                    "<br>L " +
                    r[3].toFixed(2) +
                    " C " +
                    r[4].toFixed(2)) +
              "<br>20D " +
              spPct(r[5]) +
              " · 50D " +
              spPct(r[6]) +
              "<br>200D " +
              spPct(r[7]) +
              (index === "sox" && r[5] !== null ? "<br>" + soxQuality(d) : "")
          : "";
      },
    },
    xAxis: [axis(0), axis(1)],
    yAxis: [
      {
        type: "value",
        position: "right",
        scale: true,
        gridIndex: 0,
        min: (e) =>
          Number.isFinite(e.min) && Number.isFinite(e.max)
            ? e.min - Math.max((e.max - e.min) * 0.05, 0.002)
            : 0,
        max: (e) =>
          Number.isFinite(e.min) && Number.isFinite(e.max)
            ? e.max + Math.max((e.max - e.min) * 0.05, 0.002)
            : 1,
        splitNumber: 6,
        axisPointer: {
          label: {
            formatter: (p) =>
              Number((10 ** p.value).toPrecision(6)).toLocaleString("en-US", {
                maximumFractionDigits: 4,
              }),
          },
        },
        axisLabel: {
          fontSize: 10,
          formatter: (v) =>
            Number((10 ** v).toPrecision(4)).toLocaleString("en-US", {
              maximumFractionDigits: 4,
            }),
        },
        splitLine: { lineStyle: { color: "#e8edf3" } },
      },
      {
        position: "right",
        gridIndex: 1,
        min: 0,
        max: 100,
        interval: 25,
        axisLabel: { fontSize: 10, formatter: "{value}%" },
        splitLine: { lineStyle: { color: "#e8edf3" } },
      },
    ],
    dataZoom: [
      {
        type: "inside",
        xAxisIndex: [0, 1],
        filterMode: "filter",
        startValue: dates[Math.max(0, dates.length - 251)],
        endValue: dates.at(-1),
        zoomOnMouseWheel: true,
        moveOnMouseMove: true,
      },
      {
        type: "slider",
        xAxisIndex: [0, 1],
        filterMode: "filter",
        startValue: dates[Math.max(0, dates.length - 251)],
        endValue: dates.at(-1),
        height: 17,
        bottom: 2,
      },
    ],
    series: [
      {
        name: indexInfo[index].label,
        type: "candlestick",
        data: rs.map((r, i) =>
          r[4] === null || i < closeOnlyEnd
            ? ["-", "-", "-", "-"]
            : [log(r[1]), log(r[4]), log(r[3]), log(r[2])],
        ),
        itemStyle: {
          color: "#31947f",
          color0: "#df4848",
          borderColor: "#31947f",
          borderColor0: "#df4848",
        },
      },
      ...(closeOnlyEnd > 0
        ? [
            {
              name: "歷史收盤價",
              type: "line",
              data: rs.map((r, i) => (i <= closeOnlyEnd ? log(r[4]) : null)),
              showSymbol: false,
              connectNulls: false,
              lineStyle: { color: "#31947f", width: 1.4 },
              itemStyle: { color: "#31947f" },
            },
          ]
        : []),
      ...lines,
    ],
  };
}
document.addEventListener(
  "click",
  (e) => {
    if (e.target.closest?.(".atlas-sp-tooltip")) {
      e.preventDefault();
      e.stopPropagation();
      setSPTip(false);
    }
  },
  true,
);
function soxQuality(d, c = indexCache.sox) {
  return c?.legacy?.[d] === "common_core_proxy"
    ? "共同核心17檔近似（非完整成分股；異動日期未知；含股息調整）"
    : c?.legacy?.[d] === "year_end_basket_estimate"
      ? "2009年底21檔名單估算（非官方逐日驗證；含股息調整）"
      : c?.legacy?.[d] === "divisor_supported_estimate"
        ? "數學重建（18檔候選名單；非官方逐日驗證；含股息調整）"
        : c?.legacy?.[d] === "historical_list_estimate"
          ? "歷史成分名單估算（日期未驗證；含股息調整）"
          : c?.legacy?.[d] === "soxx_holdings"
            ? "SOXX 歷史持倉近似（非官方；含股息調整）"
            : c?.legacy?.[d] === "soxq_retrospective"
              ? "SOXQ 回溯近似（非官方；含股息調整）"
              : c?.verified?.has(d)
                ? "已驗證"
                : c?.carry?.has(d)
                  ? "近期持倉延用（未驗證）"
                  : c?.supported?.has(d)
                    ? "異動報導佐證（非官方逐日驗證）"
                    : c?.estimated?.has(d)
                      ? "異動日期估算（未驗證）"
                      : c?.rebuilt?.has(d)
                        ? "歷史重建（非逐日驗證）"
                        : "固定籃子近似";
}
function setSPTip(on) {
  if (spTip === on) return;
  spTip = on;
  pressed("spTip", on);
  if (spChart) {
    spChart.setOption({ tooltip: { showContent: on } });
    if (!on) spChart.dispatchAction({ type: "hideTip" });
  }
}
function setSPMeta(on) {
  $("spPanel").classList.toggle("show-meta", on);
  pressed("spMeta", on);
  requestAnimationFrame(fitChart);
}
$("spTip").onclick = () => setSPTip(!spTip);
$("spMeta").onclick = () =>
  setSPMeta(!$("spPanel").classList.contains("show-meta"));
function breadthOption(rs) {
  const lookup = new Map(rs.map((r, i) => [r[0], i])),
    dates = rs.map((r) => r[0]),
    names = ["S&P 500", "Nasdaq 100", "SOX"],
    periods = ["20D", "50D", "200D"],
    colors = ["#777d89", "#315bea", "#e35454"],
    widths = [1.2, 1.5, 2.4],
    grids = [
      { left: 8, right: 50, top: "8%", height: "23%" },
      { left: 8, right: 50, top: "38%", height: "23%" },
      { left: 8, right: 50, top: "68%", bottom: 33 },
    ],
    series = names.flatMap((_, i) =>
      periods.map((name, k) => ({
        name,
        type: "line",
        xAxisIndex: i,
        yAxisIndex: i,
        data: rs.map((r) => r[1 + i * 3 + k]),
        showSymbol: false,
        connectNulls: false,
        lineStyle: { color: colors[k], width: widths[k] },
        itemStyle: { color: colors[k] },
        ...(k === 2
          ? {
              markLine: {
                silent: true,
                symbol: "none",
                label: { show: false },
                data: [
                  {
                    yAxis: 85,
                    lineStyle: { color: "#e35454", type: "dashed" },
                  },
                  { yAxis: 50, lineStyle: { color: "#888", type: "dotted" } },
                  {
                    yAxis: 15,
                    lineStyle: { color: "#40965b", type: "dashed" },
                  },
                ],
              },
            }
          : {}),
      })),
    );
  const zoom = {
    xAxisIndex: [0, 1, 2],
    filterMode: "filter",
    startValue: dates[Math.max(0, dates.length - 251)],
    endValue: dates.at(-1),
  };
  return {
    animation: false,
    grid: grids,
    title: names.map((text, i) => ({
      text,
      left: 8,
      top: ["4%", "34%", "64%"][i],
      padding: 0,
      textStyle: { fontSize: 12, color: "#182334" },
    })),
    legend: {
      data: periods,
      top: 0,
      left: "center",
      itemWidth: 12,
      itemHeight: 8,
      textStyle: { fontSize: 10 },
    },
    axisPointer: { link: [{ xAxisIndex: [0, 1, 2] }] },
    tooltip: {
      show: true,
      showContent: spTip,
      trigger: "axis",
      confine: true,
      renderMode: "html",
      enterable: true,
      className: "atlas-sp-tooltip",
      axisPointer: { type: "cross" },
      formatter: (p) => {
        const d = p[0]?.axisValue,
          r = rs[lookup.get(d)];
        return r
          ? d +
              names
                .map(
                  (name, i) =>
                    "<br>" +
                    name +
                    " · " +
                    periods
                      .map((k, j) => k + " " + spPct(r[1 + i * 3 + j]))
                      .join(" · "),
                )
                .join("") +
              (r[7] !== null
                ? "<br>" + soxQuality(d, indexCache.breadth?.sox)
                : "")
          : "";
      },
    },
    xAxis: names.map((_, i) => ({
      type: "category",
      gridIndex: i,
      data: dates,
      boundaryGap: true,
      axisLabel: {
        show: i === 2,
        hideOverlap: true,
        fontSize: 10,
        formatter: (v) => v.slice(0, 7),
      },
      axisTick: { show: false },
      axisPointer: { show: true },
    })),
    yAxis: names.map((_, i) => ({
      type: "value",
      gridIndex: i,
      position: "right",
      min: 0,
      max: 100,
      interval: 25,
      axisLabel: { fontSize: 10, formatter: "{value}%" },
      splitLine: { lineStyle: { color: "#e8edf3" } },
    })),
    dataZoom: [
      {
        ...zoom,
        type: "inside",
        zoomOnMouseWheel: true,
        moveOnMouseMove: true,
      },
      { ...zoom, type: "slider", height: 17, bottom: 2 },
    ],
    series,
  };
}
function drawBreadth() {
  const names = ["SPX", "NDX", "SOX"];
  $("spLabel").textContent = "Breadth";
  $("spInfo").classList.remove("notice");
  $("spInfo").textContent = names
    .map((name, i) => {
      const r = spRows
        .filter((r) => r.slice(1 + i * 3, 4 + i * 3).some((v) => v !== null))
        .at(-1);
      return r
        ? name +
            " " +
            r[0] +
            " · " +
            r
              .slice(1 + i * 3, 4 + i * 3)
              .map(spPct)
              .join(" / ")
        : name + " —";
    })
    .join(" | ");
  $("spCredit").textContent =
    "三指數歷史 Breadth · SOX 含數學重建及共同核心近似；缺失日期不插值";
  const rr = rangeRows(spRows);
  renderRange(breadthOption(rr), rr);
  fitChart();
}
function breadthMeta(b) {
  return {
    verified: new Set(b.verified_dates || []),
    rebuilt: new Set(b.reconstructed_dates || []),
    observations: b.holdings_observations || 0,
    estimated: new Set(b.estimated_transition_dates || []),
    supported: new Set(b.event_supported_dates || []),
    carry: new Set(b.carry_forward_dates || []),
    legacy: b.legacy_dates || {},
  };
}
function drawSP() {
  if (asset !== "sp500" || !spRows) return;
  if (!window.echarts) {
    $("spInfo").textContent = "圖表引擎載入失敗";
    return;
  }
  $("spLogin").hidden = true;
  $("spPlot").hidden = false;
  $("spButtons").hidden = false;
  $("spCredit").hidden = false;
  $("compareAdd").hidden = index !== "compare";
  showReadout(true);
  const hot = useView(index, spRows);
  if (hot) {
    $("spLabel").textContent = activeView.label;
    $("spInfo").classList.remove("notice");
    $("spInfo").textContent = activeView.info;
    $("spCredit").textContent = activeView.credit;
    if (index === "compare") {
      updateCompareInfo();
      renderCompareList();
    }
    return;
  }
  if (index === "breadth") drawBreadth();
  else if (index === "compare") drawCompare();
  else {
    const label = indexInfo[index].label;
    $("spLabel").textContent = label;
    $("spInfo").classList.remove("notice");
    $("spCredit").textContent =
      indexInfo[index].credit +
      (index === "spx" ? " · 早期僅收盤價，以折線顯示" : "");
    const r = spRows.filter((x) => x[4] !== null).at(-1),
      b = spRows.filter((x) => x[5] !== null).at(-1);
    $("spInfo").textContent =
      r[0] +
      " · " +
      label +
      " " +
      r[4].toLocaleString("en-US") +
      " · Breadth " +
      b[0] +
      " · 20D " +
      spPct(b[5]) +
      " · 50D " +
      spPct(b[6]) +
      " · 200D " +
      spPct(b[7]) +
      " | " +
      label +
      " 起 " +
      spRows.find((x) => x[4] !== null)[0] +
      " · Breadth 起 " +
      spRows.find((x) => x[5] !== null)[0];
    if (index === "sox") {
      const v = indexCache.sox?.verified || new Set();
      $("spInfo").textContent +=
        " · " +
        soxQuality(b[0]) +
        " · 已驗證 " +
        v.size +
        " 日 · 重建 " +
        (indexCache.sox?.rebuilt?.size || 0) +
        " 日（異動估算 " +
        (indexCache.sox?.estimated?.size || 0) +
        " 日） · SEC 快照 " +
        (indexCache.sox?.observations || 0) +
        " 份 · 早期歷史重建／近似 " +
        Object.keys(indexCache.sox?.legacy || {}).length +
        " 日";
    }
    const rr = rangeRows(spRows);
    renderRange(spOption(rr), rr);
    fitChart();
  }
  const entry = indexCache[index];
  $("spCredit").textContent +=
    " · " +
    entry.sha.slice(0, 8) +
    " · " +
    Object.entries(entry.latest)
      .map(([k, d]) => k.replace(".json", "") + " " + d)
      .join(" / ");
  activeView.credit = $("spCredit").textContent;
  activeView.label = $("spLabel").textContent;
  activeView.info = $("spInfo").textContent;
}

;
// compare.js
"use strict";
const compareNames = ["SPX", "NDX", "SOX"],
  compareColors = ["#777d89", "#315bea", "#e35454"],
  stockColors = [
    "#149b80",
    "#a855f7",
    "#d18b22",
    "#168db6",
    "#a55376",
    "#708b27",
    "#b45b23",
    "#5378a6",
  ],
  stockData = new Map(),
  stockLoading = new Map(),
  compareSelected = {};
let compareTickers = [],
  compareRows = [],
  compareBases = {};
const tickerOK = (s) =>
  /^[A-Z][A-Z0-9.-]{0,11}$/.test(s) && !compareNames.includes(s);
try {
  compareTickers = JSON.parse(
    localStorage.getItem("atlas-compare-tickers") || "[]",
  )
    .filter(tickerOK)
    .slice(0, 8);
} catch {}
function saveTickers() {
  try {
    localStorage.setItem(
      "atlas-compare-tickers",
      JSON.stringify(compareTickers),
    );
  } catch {}
}
function comparisonRows(rows) {
  const maps = compareTickers.map((t) => stockData.get(t)?.prices || new Map()),
    base = new Map(rows.map((r) => [r[0], r]));
  return [...new Set([...base.keys(), ...maps.flatMap((m) => [...m.keys()])])]
    .sort()
    .map((d) => [
      ...(base.get(d) || [d, null, null, null, null, null, null]),
      ...maps.map((m) => m.get(d) ?? null),
    ]);
}
function comparePriceSeries(rows) {
  const b = rebased(rows, activeRange(), compareTickers);
  compareBases = b.bases;
  return [...compareNames, ...compareTickers].map((name, i) => ({
    id: "price-" + name,
    name,
    type: "line",
    xAxisIndex: 0,
    yAxisIndex: 0,
    data: b.series[i],
    showSymbol: false,
    connectNulls:
      name !== "BTC-USD" &&
      compareTickers.includes("BTC-USD") &&
      stockData.has("BTC-USD"),
    lineStyle: {
      width: 1.8,
      color: i < 3 ? compareColors[i] : stockColors[i - 3],
    },
    itemStyle: { color: i < 3 ? compareColors[i] : stockColors[i - 3] },
  }));
}
function breadthCalendarSegments(line, rows) {
  if (!compareTickers.includes("BTC-USD") || !stockData.has("BTC-USD"))
    return [line];
  const i = compareNames.indexOf(line.name),
    segments = [];
  let start = -1,
    end = -1;
  const finish = () => {
    if (start >= 0) segments.push([start, end]);
    start = end = -1;
  };
  for (let j = 0; j < rows.length; j++) {
    const r = rows[j];
    if (r[4 + i] !== null) {
      if (start < 0) start = j;
      end = j;
    } else if (r[1 + i] !== null) finish();
  }
  finish();
  return segments.length
    ? segments.map(([a, b], n) => ({
        ...line,
        id: line.id + "-" + n,
        connectNulls: true,
        data: line.data.map((v, j) => (j >= a && j <= b ? v : null)),
        markLine: n === 0 ? line.markLine : undefined,
      }))
    : [line];
}
function compareOption(rows) {
  const dateMap = new Map(rows.map((r) => [r[0], r])),
    dates = rows.map((r) => r[0]),
    names = [...compareNames, ...compareTickers],
    axis = (i) => ({
      type: "category",
      gridIndex: i,
      data: dates,
      boundaryGap: false,
      axisLabel: {
        show: i === 1,
        hideOverlap: true,
        fontSize: 10,
        formatter: (v) => v.slice(0, 7),
      },
      axisTick: { show: false },
      axisPointer: { show: true },
    }),
    zoom = { xAxisIndex: [0, 1], filterMode: "filter" },
    series = comparePriceSeries(rows);
  series[0].markLine = {
    silent: true,
    symbol: "none",
    label: { show: false },
    data: [{ yAxis: 0, lineStyle: { color: "#969ba3", type: "dotted" } }],
  };
  series.push(
    ...compareNames
      .flatMap((name, i) => ({
        id: "breadth-" + name,
        name,
        type: "line",
        xAxisIndex: 1,
        yAxisIndex: 1,
        data: rows.map((r) => r[4 + i]),
        showSymbol: false,
        connectNulls: false,
        lineStyle: { color: compareColors[i], width: 2 },
        itemStyle: { color: compareColors[i] },
        ...(i === 0
          ? {
              markLine: {
                silent: true,
                symbol: "none",
                label: { show: false },
                data: [
                  {
                    yAxis: 85,
                    lineStyle: { color: "#e35454", type: "dashed" },
                  },
                  { yAxis: 50, lineStyle: { color: "#888", type: "dotted" } },
                  {
                    yAxis: 15,
                    lineStyle: { color: "#40965b", type: "dashed" },
                  },
                ],
              },
            }
          : {}),
      }))
      .flatMap((line) => breadthCalendarSegments(line, rows)),
  );
  return {
    animation: false,
    grid: [
      { left: 8, right: 60, top: 32, height: "54%" },
      { left: 8, right: 60, top: "69%", bottom: 33 },
    ],
    title: {
      text: "Market Breadth · 200D",
      left: 8,
      top: "64%",
      textStyle: { fontSize: 11, color: "#182334" },
    },
    legend: {
      type: "scroll",
      data: names,
      selected: compareSelected,
      top: 3,
      left: 4,
      right: 4,
      itemWidth: 12,
      itemHeight: 8,
      textStyle: { fontSize: 11 },
    },
    axisPointer: { link: [{ xAxisIndex: [0, 1] }] },
    tooltip: {
      show: true,
      showContent: spTip,
      trigger: "axis",
      confine: true,
      renderMode: "html",
      enterable: true,
      className: "atlas-sp-tooltip",
      axisPointer: { type: "cross" },
      formatter: (p) => {
        const d = p[0]?.axisValue,
          r = dateMap.get(d);
        if (!r) return "";
        return (
          d +
          names
            .filter((n) => compareSelected[n] !== false)
            .map((n) => {
              const i = names.indexOf(n),
                base = compareBases[n],
                k = i < 3 ? i + 1 : i + 4,
                v = r[k],
                p0 = dateMap.get(base)?.[k];
              return (
                "<br>" +
                n +
                " " +
                (base && d >= base && v > 0 && p0 > 0
                  ? returnLabel(Math.log10(v / p0))
                  : "—") +
                (i < 3
                  ? " · 200D " + spPct(r[4 + i])
                  : base
                    ? " · 基準 " + base
                    : "")
              );
            })
            .join("") +
          (compareSelected.SOX !== false && r[6] !== null
            ? "<br>" + soxQuality(d, indexCache.compare?.sox)
            : "")
        );
      },
    },
    xAxis: [axis(0), axis(1)],
    yAxis: [
      {
        type: "value",
        gridIndex: 0,
        position: "right",
        scale: false,
        axisLabel: { fontSize: 10, formatter: returnLabel },
        axisPointer: { label: { formatter: (p) => returnLabel(p.value) } },
        splitLine: { lineStyle: { color: "#e8edf3" } },
      },
      {
        type: "value",
        gridIndex: 1,
        position: "right",
        min: 0,
        max: 100,
        interval: 25,
        axisLabel: { fontSize: 10, formatter: "{value}%" },
        splitLine: { lineStyle: { color: "#e8edf3" } },
      },
    ],
    dataZoom: [
      {
        ...zoom,
        type: "inside",
        zoomOnMouseWheel: true,
        moveOnMouseMove: true,
      },
      { ...zoom, type: "slider", height: 17, bottom: 2, showDataShadow: false },
    ],
    series,
  };
}
function rebaseCompare() {
  if (!compareRows.length || !spChart) return;
  const series = comparePriceSeries(compareRows).map(({ id, data }) => ({
    id,
    data: calendarLine(data, compareRows),
  }));
  spChart.setOption({ series }, { lazyUpdate: true });
  updateCompareInfo();
}
function updateCompareInfo() {
  $("spInfo").textContent =
    "Log 相對報酬 · " +
    Object.entries(compareBases)
      .map(([n, d]) => n + " 基準 " + d)
      .join(" · ") +
    " | 200D 市場寬度";
}
function drawCompare() {
  $("spLabel").textContent = "Compare";
  $("spInfo").classList.remove("notice");
  $("spCredit").textContent =
    "指數歷史收盤價 · 200D Breadth（SOX 含歷史重建近似） · " +
    compareTickers
      .filter((t) => stockData.has(t))
      .map((t) => t + ": " + stockData.get(t).source)
      .join(" · ");
  compareRows = rangeRows(comparisonRows(spRows));
  spChart.off("legendselectchanged");
  renderRange(compareOption(compareRows), compareRows);
  spChart.on("legendselectchanged", (e) => {
    if (index === "compare") {
      Object.assign(compareSelected, e.selected);
      renderCompareList();
    }
  });
  updateCompareInfo();
  renderCompareList();
  fitChart();
}
function compareMessage(message, link = false) {
  $("compareStatus").textContent = message;
  $("compareWorkflow").hidden = !link;
}
function renderCompareList() {
  const box = $("compareList");
  box.replaceChildren();
  for (const t of compareTickers) {
    const row = document.createElement("div"),
      label = document.createElement("span"),
      toggle = document.createElement("button"),
      remove = document.createElement("button");
    label.textContent =
      t +
      (stockData.has(t)
        ? ""
        : stockLoading.has(t)
          ? " · 下載中"
          : " · 尚無資料");
    label.style.color = stockColors[compareTickers.indexOf(t)];
    toggle.textContent = compareSelected[t] === false ? "顯示" : "隱藏";
    toggle.onclick = () => {
      compareSelected[t] = compareSelected[t] === false;
      if (index === "compare" && spRows) drawSP();
    };
    remove.textContent = "移除";
    remove.onclick = () => {
      stockData.delete(t);
      stockLoading.delete(t);
      stockGeneration++;
      compareTickers = compareTickers.filter((x) => x !== t);
      delete compareSelected[t];
      saveTickers();
      if (index === "compare" && spRows) drawSP();
    };
    row.append(label, toggle, remove);
    box.append(row);
  }
}
function loadCompareStocks(force = false) {
  for (const t of compareTickers) loadStock(t, false, force);
}
$("compareAdd").onclick = () => {
  $("comparePanel").hidden = !$("comparePanel").hidden;
  renderCompareList();
  requestAnimationFrame(() => fitChart());
};
$("compareForm").onsubmit = (e) => {
  e.preventDefault();
  const t = $("compareTicker").value.trim().toUpperCase();
  if (!tickerOK(t)) {
    compareMessage("請輸入有效的美股、ETF 或 BTC-USD 代號");
    return;
  }
  if (!compareTickers.includes(t)) {
    if (compareTickers.length >= 8) {
      compareMessage("最多同時新增 8 檔股票或 ETF");
      return;
    }
    compareTickers.push(t);
    saveTickers();
  }
  $("compareTicker").value = "";
  compareSelected[t] = true;
  drawSP();
  loadStock(t, true);
};

;
// gold.js
"use strict";
const GOLD_RANGE_KEY = "atlas-gold-range-v1",
  goldPresets = {
    ALL: null,
    1971: "1971-08-15",
    2003: "2003-01-02",
    2006: "2006-06-13",
  };
let goldRows = null,
  goldIndicators = null,
  goldIndicatorStale = false,
  goldZoom = null,
  goldStamp = 0,
  goldRequest = 0,
  goldDefs = [],
  goldBounds = [],
  goldCursor = null,
  goldPeriod = "1971";
try {
  const saved = JSON.parse(localStorage.getItem(GOLD_RANGE_KEY));
  if (saved && Object.hasOwn(goldPresets, saved.period))
    goldPeriod = saved.period;
  else if (
    saved?.period === "custom" &&
    Array.isArray(saved.range) &&
    saved.range.length === 2 &&
    saved.range.every(Number.isFinite) &&
    saved.range[0] < saved.range[1]
  ) {
    goldPeriod = "custom";
    goldZoom = saved.range;
  }
} catch {}
function saveGoldRange() {
  try {
    localStorage.setItem(
      GOLD_RANGE_KEY,
      JSON.stringify({ period: goldPeriod, range: goldZoom }),
    );
  } catch {}
}
function goldPreset(period) {
  goldPeriod = period;
  goldZoom = null;
  goldCursor = null;
  saveGoldRange();
  drawGold();
}
for (const b of $("goldRange").querySelectorAll("button"))
  b.onclick = () => goldPreset(b.dataset.period);
function goldRangeUI() {
  for (const b of $("goldRange").querySelectorAll("button"))
    b.setAttribute("aria-pressed", String(b.dataset.period === goldPeriod));
}
function goldLayout(h) {
  const top = 20,
    bottom = 48,
    gap = 23,
    space = Math.max(4, h - top - bottom - gap * 3);
  let y = top;
  return [0.35, 0.22, 0.21, 0.22].map((r, i) => {
    const g = { left: 8, right: 58, top: y, height: space * r };
    y += g.height + gap;
    return g;
  });
}
function goldTitles(t, grids) {
  return goldDefs.map((d, i) => {
    const r = goldAt(d[2], t),
      date = t !== null && r ? " · " + r[0] : "";
    return {
      id: "gold-title-" + i,
      text: (i === 0 ? "" : d[0] + "  ") + goldValue(d, r) + date,
      left: 8,
      top: grids[i].top - 18,
      padding: 0,
      textStyle: { fontSize: 10, color: "#182334" },
    };
  });
}
function goldHeader(t) {
  $("spLabel").textContent = "Gold · USD/oz";
}
function goldPointerChanged(e) {
  if (asset !== "gold" || !goldDefs.length) return;
  const a = e.axesInfo?.find((x) => x.axisDim === "x");
  if (!a || !Number.isFinite(a.value)) return;
  const t = Math.floor(a.value / 86400000) * 86400000;
  if (t === goldCursor) return;
  goldCursor = t;
  goldHeader(t);
  spChart.setOption({ title: goldTitles(t, goldLayout(spChart.getHeight())) });
}
function goldResize() {
  if (!spChart || asset !== "gold" || !goldDefs.length || $("spPlot").hidden)
    return;
  spChart.resize();
  const grids = goldLayout(spChart.getHeight());
  spChart.setOption({ grid: grids, title: goldTitles(goldCursor, grids) });
}
function drawGold() {
  if (asset !== "gold" || !goldRows) return;
  if (!window.echarts) {
    $("spInfo").textContent = "圖表引擎載入失敗";
    return;
  }
  $("spLogin").hidden = true;
  $("spPlot").hidden = false;
  $("spButtons").hidden = false;
  $("spCredit").hidden = false;
  $("goldRange").hidden = false;
  $("compareAdd").hidden = true;
  goldRangeUI();
  goldCursor = null;
  const last = goldRows.at(-1);
  $("spInfo").classList.toggle("notice", !goldIndicators || goldIndicatorStale);
  $("spInfo").textContent =
    goldIndicatorStale && goldIndicators
      ? "附圖更新失敗 · 保留上一版"
      : goldIndicators
        ? goldRows[0][0].slice(0, 4) +
          " – " +
          last[0] +
          " · USD " +
          last[1].toLocaleString("en-US")
        : "附圖尚未取得 · 主圖仍可使用";
  goldDefs = [
    ["Gold", "USD/oz", goldRows, "#b98632", null],
    ...[
      ["ratio", "Gold / CPI", "", "#b98632"],
      ["yield", "10Y Real Yield", "%", "#447eb6"],
      ["cot", "COT Managed Money", "% OI", "#7865b0"],
    ].map(([k, n, u, c]) => [
      n,
      u,
      goldIndicators?.series[k]?.rows || [],
      c,
      goldIndicators?.series[k],
    ]),
  ];
  goldHeader(null);
  $("spCredit").textContent =
    goldDefs
      .slice(1)
      .map((d, i) => {
        const r = goldAt(d[2], null),
          raw =
            goldIndicators?.sources?.[i === 2 ? "cftc_page_0.json" : "fred.zip"]
              ?.last_modified,
          updated =
            raw && Number.isFinite(Date.parse(raw))
              ? " · 來源檔更新 " + goldDate(Date.parse(raw))
              : "";
        return (
          d[0] +
          ": " +
          (r ? r[0] : "無資料") +
          (d[4]?.publication_date
            ? " · 公布 " + d[4].publication_date
            : updated + " · 公布未核實")
        );
      })
      .join("；") +
    "。歷史觀測圖（非即時回測），游標顯示各序列在所選日期或之前最近觀測值，不作插值；Gold: MeasuringWorth / World Bank / GoldPrice.com / Metals.dev；Gold/CPI: World Bank + FRED CPIAUCNS（2025/10 缺值）；10Y: FRED DFII10；COT: CFTC 088691 Futures Only，2009 前為事後回填。";
  useView("gold", goldRows);
  if (goldWarning) notice(goldWarning);
  $("spCredit").textContent += " · " + goldVersion.slice(0, 8);
  spChart.off("datazoom", zoomChanged);
  spChart.off("datazoom", goldZoomChanged);
  spChart.off("updateAxisPointer", goldPointerChanged);
  spChart.resize();
  const min = Date.parse(goldRows[0][0]),
    max = Math.max(
      Date.parse(last[0]),
      ...goldDefs.flatMap((d) =>
        d[2].length ? [Date.parse(d[2].at(-1)[0])] : [],
      ),
    );
  goldBounds = [min, max];
  const preset = goldPresets[goldPeriod],
    range =
      goldPeriod === "custom" && goldZoom
        ? goldZoom
        : [preset ? Date.parse(preset) : min, max];
  const start = Math.max(min, Math.min(range[0], max - 86400000)),
    end = Math.min(max, Math.max(start + 86400000, range[1])),
    grids = goldLayout(spChart.getHeight());
  const option = {
    animation: false,
    useUTC: true,
    title: goldTitles(null, grids),
    grid: grids,
    axisPointer: { link: [{ xAxisIndex: "all" }], label: { show: false } },
    tooltip: {
      trigger: "axis",
      axisPointer: { type: "line", snap: false },
      confine: true,
      showContent: spTip,
      formatter: (p) => {
        const t = Number(p[0]?.axisValue);
        if (!Number.isFinite(t)) return "";
        return (
          goldDate(t) +
          "<br>" +
          goldDefs
            .map((d) => {
              const r = goldAt(d[2], t);
              return d[0] + " · " + goldValue(d, r) + (r ? " · " + r[0] : "");
            })
            .join("<br>")
        );
      },
    },
    xAxis: goldDefs.map((_, i) => ({
      type: "time",
      gridIndex: i,
      min,
      max,
      axisLine: { onZero: false },
      axisLabel: { show: i === 3, hideOverlap: true, fontSize: 10, margin: 5 },
      axisTick: { show: i === 3 },
      splitLine: { show: false },
      axisPointer: { show: true, snap: false },
    })),
    yAxis: goldDefs.map((_, i) => ({
      gridIndex: i,
      type: i === 0 ? "log" : "value",
      position: "right",
      scale: true,
      splitNumber: i === 0 ? 4 : 2,
      axisLabel: {
        fontSize: 10,
        formatter: (v) =>
          Number(v).toLocaleString("en-US", { maximumFractionDigits: 2 }),
      },
    })),
    dataZoom: [
      {
        type: "inside",
        xAxisIndex: [0, 1, 2, 3],
        filterMode: "filter",
        startValue: start,
        endValue: end,
      },
      {
        type: "slider",
        xAxisIndex: [0, 1, 2, 3],
        height: 15,
        bottom: 5,
        left: 8,
        right: 58,
        showDetail: false,
        filterMode: "filter",
        startValue: start,
        endValue: end,
      },
    ],
    series: goldDefs.map((d, i) => ({
      name: d[0],
      type: "line",
      xAxisIndex: i,
      yAxisIndex: i,
      data: d[2],
      encode: { x: 0, y: 1 },
      showSymbol: false,
      connectNulls: false,
      lineStyle: { color: d[3], width: 1.4 },
      itemStyle: { color: d[3] },
    })),
  };
  spChart.setOption(option, true);
  spChart.on("datazoom", goldZoomChanged);
  spChart.on("updateAxisPointer", goldPointerChanged);
}
function goldZoomChanged(event) {
  if (asset !== "gold" || !goldBounds.length) return;
  const action = event?.batch?.[0] ?? event;
  const z =
    Number.isFinite(action?.start) && Number.isFinite(action?.end)
      ? action
      : spChart?.getOption().dataZoom?.[0];
  if (!z) return;
  const [min, max] = goldBounds,
    span = max - min;
  goldZoom = [min + (span * z.start) / 100, min + (span * z.end) / 100];
  goldPeriod = "custom";
  goldCursor = null;
  goldRangeUI();
  saveGoldRange();
  goldHeader(null);
  spChart.setOption({
    title: goldTitles(null, goldLayout(spChart.getHeight())),
  });
}

;
// research.js
"use strict";
let session = spToken ? new DataSession(spToken) : null,
  stockGeneration = 0,
  goldWarning = "",
  goldVersion = "";
function resetSession() {
  session?.close();
  session = null;
  spToken = "";
  ++spRequest;
  ++goldRequest;
  releaseViews();
  stockData.clear();
  stockLoading.clear();
  stockGeneration++;
  spRows = goldRows = goldIndicators = null;
  spTimestamp = goldStamp = 0;
  goldIndicatorStale = false;
  goldCursor = null;
  goldWarning = goldVersion = "";
  goldDefs = [];
  goldBounds = [];
  compareRows = [];
  compareBases = {};
  renderedDates = [];
  for (const key of Object.keys(indexCache)) delete indexCache[key];
  for (const id of [
    "readout",
    "spCredit",
    "spLabel",
    "compareList",
    "compareStatus",
    "spInfo",
  ])
    $(id).replaceChildren();
  $("compareTicker").value = "";
  $("spToken").value = "";
  $("spPlot").hidden = true;
  showReadout(false);
  try {
    localStorage.removeItem(SP_KEY);
  } catch {}
}
$("spConnect").onclick = () => {
  const token = $("spToken").value.trim();
  if (!token.startsWith("github_pat_")) {
    $("spInfo").textContent = "請使用 Fine-grained token";
    return;
  }
  resetSession();
  spToken = token;
  session = new DataSession(token);
  try {
    if ($("spRemember").checked) localStorage.setItem(SP_KEY, token);
  } catch {}
  if (asset === "gold") openGold(true);
  else openSP(true);
};
$("spDisconnect").onclick = () => {
  resetSession();
  $("spInfo").textContent = "已登出";
  spLogin();
};
function notice(text) {
  $("spInfo").classList.add("notice");
  $("spInfo").textContent = text;
}
function snapshotEquities(key, parts) {
  const ids = indexInfo[key] ? [key] : breadthIds;
  const files = ids.map((id) => [
    parts[indexInfo[id].price],
    parts[indexInfo[id].breadth],
  ]);
  const sox = parts[indexInfo.sox.breadth];
  const quality = sox ? breadthMeta(sox) : {};
  const rows =
    key === "compare"
      ? mergeCompare(files)
      : key === "breadth"
        ? mergeBreadth(files.map((f) => f[1]))
        : mergeSP(...files[0], key);
  return { rows, sox: quality, ...quality };
}
function paintEquities(key, entry, force) {
  spRows = entry.rows;
  spTimestamp = entry.stamp;
  drawSP();
  if (key === "compare") loadCompareStocks(force);
}
async function openSP(force = false) {
  ++goldRequest;
  const s = session,
    key = index,
    id = ++spRequest;
  for (const k of ["breadth", "compare", ...breadthIds]) pressed(k, key === k);
  if (!s) {
    spLogin();
    return;
  }
  const prev = indexCache[key];
  if (!force && prev && (!rangeLocked || prev.calendar) && prev.sha === s.head?.sha && s.head.until > Date.now())
    return paintEquities(key, prev, false);
  if (!prev) {
    $("spPlot").hidden = true;
    $("spCredit").hidden = true;
    showReadout(false);
  }
  notice("讀取私人資料…");
  const valid = () =>
    session === s && spRequest === id && asset === "sp500" && index === key;
  try {
    const keys = rangeLocked ? breadthIds : indexInfo[key] ? [key] : breadthIds;
    const paths = keys.flatMap((k) =>
      key === "breadth" && !rangeLocked
        ? [indexInfo[k].breadth]
        : [indexInfo[k].price, indexInfo[k].breadth],
    );
    const snap = await s.snapshot(key, paths, [], force);
    if (!valid()) return;
    const entry = {
      ...snapshotEquities(key, snap.parts),
      calendar: paths.length === 6 ? equityCalendar(snap.parts) : null,
      stamp: Date.now(),
      sha: snap.sha,
      latest: snap.latest,
    };
    indexCache[key] = entry;
    if (key === "compare" && prev?.sha !== entry.sha) {
      stockData.clear();
      stockGeneration++;
    }
    paintEquities(key, entry, force);
  } catch (e) {
    if (!valid()) return;
    if (prev) paintEquities(key, prev, false);
    else spLogin();
    notice("更新失敗 · " + e.message + (prev ? " · 顯示上一版" : ""));
  }
}
async function openGold(force = false) {
  ++spRequest;
  const id = ++goldRequest,
    s = session;
  $("goldRange").hidden = true;
  $("comparePanel").hidden = true;
  $("compareAdd").hidden = true;
  setSPTip(false);
  setSPMeta(false);
  showReadout(false);
  $("spPlot").setAttribute("aria-label", "黃金歷史美元價格與三項指標");
  if (!s) {
    spLogin();
    return;
  }
  if (!force && goldRows && Date.now() - goldStamp < 3600000) return drawGold();
  if (activeView?.key !== "gold") $("spPlot").hidden = true;
  $("spLogin").hidden = true;
  notice("讀取黃金歷史資料…");
  const valid = () => s === session && id === goldRequest && asset === "gold";
  try {
    const result = await goldSnapshot(s, force);
    if (!valid()) return;
    goldRows = result.history;
    goldIndicators = result.indicators;
    goldWarning = result.warning;
    goldVersion = result.snap.sha;
    goldIndicatorStale = result.snap.missing.includes("gold-indicators.json");
    goldStamp = goldWarning ? 0 : Date.now();
    drawGold();
  } catch (e) {
    if (!valid()) return;
    if (goldRows) drawGold();
    else spLogin();
    notice(
      "更新失敗 · " +
        e.message +
        (goldRows ? " · 保留至 " + goldRows.at(-1)[0] : ""),
    );
  }
}
async function loadStock(t, request = false, force = false) {
  const s = session,
    entry = indexCache.compare;
  if (
    !s ||
    !entry ||
    stockLoading.has(t) ||
    (!force && stockData.get(t)?.sha === entry.sha)
  )
    return;
  const task = {};
  stockLoading.set(t, task);
  renderCompareList();
  const current = () =>
    session === s &&
    stockLoading.get(t) === task &&
    compareTickers.includes(t) &&
    indexCache.compare === entry;
  try {
    let data;
    try {
      data = await s.read(
        "stocks/" + encodeURIComponent(t) + ".json",
        entry.sha,
        force,
      );
    } catch (e) {
      if (!current() || e.status !== 404 || !request) throw e;
      if (document.querySelector('[name="atlas-preview"]')) {
        compareMessage(t + " 尚未快取 · 驗收版僅讀取");
        return;
      }
      // Confirm repository read access before requesting an on-demand download.
      await s.read("spx.json", entry.sha, true);
      if (!current()) return;
      await s.request(
        REPO + "/actions/workflows/update-compare-stocks.yml/dispatches",
        { ref: "main", inputs: { symbol: t } },
      );
      if (!current()) return;
      compareMessage(t + " 已提交下載，等待一致版本…");
      for (let n = 0; n < 24 && current(); n++) {
        await new Promise((resolve) => setTimeout(resolve, 5000));
        if (!current()) return;
        if ((await s.version(true)) !== entry.sha) {
          if (current() && asset === "sp500" && index === "compare") {
            stockLoading.delete(t);
            await openSP();
            await loadStock(t, false);
          }
          return;
        }
      }
      if (current()) compareMessage(t + " 尚未就緒，請稍後更新", true);
      return;
    }
    if (current()) {
      stockData.set(t, {
        prices: new Map(data.rows),
        source: String(data.source || "歷史收盤價"),
        sha: entry.sha,
      });
      stockGeneration++;
      if (request) compareMessage(t + " 已加入");
    }
  } catch (e) {
    if (current()) compareMessage(t + " · " + e.message, true);
  } finally {
    if (stockLoading.get(t) === task) {
      stockLoading.delete(t);
      if (s === session && asset === "sp500" && index === "compare" && spRows) {
        if (entry !== indexCache.compare) loadStock(t);
        drawSP();
        renderCompareList();
      } else if (s === session && rangeLocked && asset === "sp500" && spRows && stockData.get(t)?.sha === indexCache[index]?.sha) {
        drawSP();
      }
    }
  }
}

;
// state.js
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

;
// updates.js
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

;
// main.js
"use strict";
$("spRefresh").onclick = () =>
  asset === "gold" ? openGold(true) : openSP(true);
$("spReset").onclick = () => {
  if (asset === "gold") {
    goldPreset("ALL");
    return;
  }
  if (spRows) {
    setRange([spRows[0][0], spRows.at(-1)[0]]);
    drawSP();
  }
};
if (window.ResizeObserver)
  new ResizeObserver(() => {
    if (asset === "gold") goldResize();
    else if (asset === "sp500") fitChart();
  }).observe($("spPlot"));
restoreResearch();
show(mode)
  .then(() => {
    if (
      window.echarts &&
      (asset !== "bitcoin" || !rows || chart?.getWidth() > 0)
    )
      releaseGuard.healthy();
    else releaseGuard.fail();
  })
  .catch(releaseGuard.fail);
setupUpdate().catch(() => {});

;
