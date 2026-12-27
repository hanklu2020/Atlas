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
