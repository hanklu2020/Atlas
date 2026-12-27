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
