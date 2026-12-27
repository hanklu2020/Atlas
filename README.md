# Atlas

**Atlas 是一個給 iPhone 使用的個人投資研究儀表板（PWA）。** 它把比特幣、美股指數、黃金的長期歷史數據和鏈上／市場指標，放在同一個能加到主畫面的 App 裡，方便用手機做跨資產的週期與估值研究。

目前版本：**1.0.0**

## 核心目的

- **跨資產研究**：用同一套操作（縮放、拖曳、游標查值、區間切換）比較不同市場。
- **長週期視角**：重點是多年以上的歷史週期、估值位置與分佈，不是即時交易或短線行情。
- **資料透明**：每張圖都標示資料來源、觀測日期與公布日期；缺值不插值，回填資料會另外註明。
- **原生 App 體驗**：從 Safari「加入主畫面」後全螢幕執行，手勢與 iOS 安全區域都經過處理。

> Atlas 是研究與觀察工具，不提供投資建議，也不是即時回測系統。

## 功能模組

| 模組 | 內容 |
| --- | --- |
| **Bitcoin** | MVRV、AVIV、Halving Cycles；可切換外部嵌入圖表與內建分析（區間分佈、中位數、範圍） |
| **美股指數** | S&P 500 / Nasdaq 100 / SOX，提供歷史價格、Breadth（成分股市場寬度）、Compare（個股比較），鎖定後五個分頁共享交易日／比較資產日期座標 |
| **黃金** | 金價（1971 / 2003 / 2006 / ALL 區間）並列附圖：Gold/CPI、10Y 實質利率（FRED DFII10）、CFTC COT 持倉 |
| **電能** | 規劃中（目前為佔位頁） |

## 核心技術

- **模組化靜態前端**：原始碼位於 `source/site/`，使用標準 Python 建置成 `atlas.js` 等靜態資源；無額外框架或伺服器依賴。
- **圖表引擎**：[Apache ECharts 5.6](https://echarts.apache.org/) 從 jsDelivr 載入，並用 SRI（Subresource Integrity）驗證檔案完整性；多軸同步的時間序列圖、`dataZoom`、連動游標都由它實作。
- **PWA 外殼**：`manifest.webmanifest` 加上 `sw.js` Service Worker。
  - **版本化快取**：完整資源清單由單一版本來源產生；安裝時驗證各資源完整性，失敗不啟用。保留上一健康版本，並提供啟動失敗自動復原與人工回退。
  - **無縫更新**：新版本會在背景安裝，再由頁面觸發 `ATLAS_ACTIVATE` 切換。
  - **安全邊界**：只快取 App 外殼和圖表引擎，**不快取**任何需驗證的資料或外部圖表請求。
- **私有資料集**：美股和黃金資料放在私有 repo `hanklu2020/Atlas-Data`，透過 GitHub REST API（`contents/data/`）讀取。
  - 使用者需自行提供 **Fine-grained Personal Access Token**（`github_pat_…`），可選擇只存在本機 `localStorage`。
  - 公開原始碼和快取中都不包含任何憑證或觀測資料。
  - 個股比較資料由 Atlas-Data 的 **GitHub Actions** workflow（`update-compare-stocks.yml`）按需更新。
- **公開資料來源**：Coin Metrics Community API、bitview.space、Axel Adler Jr. 嵌入圖（Bitcoin）；FRED、World Bank、CFTC、MeasuringWorth 等（黃金）。
- **行動端手勢管理**：阻擋原生頁面縮放與雙擊縮放，但不影響圖表的觸控事件；依 `visualViewport` 自適應高度。
- **狀態保存**：使用者的研究狀態（資產、指標、區間）存在 `localStorage`（`atlas-research-state-v1`）。

## 檔案結構

```
index.html             App 外殼
atlas.js / boot.js     已建置的模組與啟動保護
style.css              App 樣式
source/                可重複建置的原始碼
sw.js                  Service Worker（版本化快取與更新）
manifest.webmanifest   PWA 設定
icon-192.png / icon-512.png
```

## 部署與使用

1. 在 repo 設定啟用 **GitHub Pages**（main 分支 / root）。
2. 用 iPhone Safari 開啟 Pages 的 HTTPS 網址，點「分享 › 加入主畫面」。
3. 美股和黃金模組需要輸入有 `Atlas-Data` 讀取權限的 Fine-grained token。
4. 發布新版本時更新 `source/VERSION`，執行 `python source/release.py`，驗證後將 `source/dist/` 中完整的 8 個靜態資源同步至 repo root。不得提交資料集、憑證、私人測試輸出。
