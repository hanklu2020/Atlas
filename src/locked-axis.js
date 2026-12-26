"use strict";
// One calendar per locked session. Pass only validated, same-revision dates.
// Build options from align() before constructing ECharts series. Never use
// aligned display rows as statistical inputs. Recreate on revision/ticker change.
function createLockedAxis(calendars, range, width) {
  const [start, end] = range;
  if (!start || !end || start > end) throw RangeError("Invalid date range");
  const union = new Set([start, end]);
  for (const dates of calendars) for (const date of dates) union.add(date);
  const dates = Array.from(union).sort();
  const first = dates.indexOf(start), last = dates.indexOf(end);
  const span = last - first;
  const left = 8, right = 60;
  const dayMode = Date.parse(end) - Date.parse(start) < 120 * 86400000;
  const label = date => dayMode ? date : date.slice(0, 7);
  const count = Math.min(span + 1, Math.max(1,
    Math.floor((width - left - right) / (dayMode ? 76 : 58))));
  // Use interior tick centers so the label bounding boxes stay inside the plot.
  const ticks = new Set();
  for (let i = 0; i < count; i++) {
    const index = first + Math.floor((span + 1) * (i + 0.5) / count);
    const margin = Math.min(index - first + 0.5, last - index + 0.5);
    if (margin * (width - left - right) / (span + 1) < (dayMode ? 34 : 25)) continue;
    ticks.add(dates[index]);
  }
  if (!ticks.size) ticks.add(dates[first + Math.floor(span / 2)]);
  function align(rows) {
    const map = new Map(rows.map(row => [row[0], row]));
    if (!rows.length || map.size !== rows.length || rows.some(r => !union.has(r[0])))
      throw Error("Unexpected calendar");
    const blank = Array(rows[0].length - 1).fill(null);
    return dates.map(date => map.get(date) || [date, ...blank]);
  }
  function configure(option) {
    for (const grid of [].concat(option.grid))
      Object.assign(grid, {left, right, containLabel: false});
    for (const axis of [].concat(option.xAxis)) {
      axis.data = dates.slice();
      axis.boundaryGap = true;
      axis.axisLabel = {...axis.axisLabel, fontSize: 10, hideOverlap: true,
        showMinLabel: null, showMaxLabel: null,
        interval: (_, date) => ticks.has(date), formatter: label};
    }
    for (const z of [].concat(option.dataZoom))
      Object.assign(z, {startValue: start, endValue: end});
    return option;
  }
  return {dates, ticks, align, configure};
}
