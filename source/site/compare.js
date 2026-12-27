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
