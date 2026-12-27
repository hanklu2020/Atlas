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
