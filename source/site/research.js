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
