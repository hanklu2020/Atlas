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
