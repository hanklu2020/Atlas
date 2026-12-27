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
