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
