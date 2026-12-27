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
