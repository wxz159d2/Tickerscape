# 資料源轉接器介面（草案 v0）

每個資料源實作同一個 trait，資料中樞只透過它取得報價。

```rust
#[async_trait]
pub trait ProviderAdapter: Send + Sync {
    fn id(&self) -> &'static str;                  // "finnhub"、"binance"、"shioaji"…
    fn markets(&self) -> &[Market];                 // 涵蓋的市場
    fn exchanges(&self) -> &[&'static str];       // 負責的標的前綴，例如 ["BINANCE"]；資料中樞依此分派標的
    fn needs_key(&self) -> bool;
    fn needs_secret(&self) -> bool;               // Key 另附 Secret 時為 true；兩者合成 "<key>:<secret>" 交給轉接器。預設 false
    fn set_key(&self, key: Option<Secret>);        // 核心交付已存的 Key，移除時為 None；預設不做事
    fn license(&self) -> LicenseInfo;              // 授權等級與使用者須知，見 docs/data-sources.md
    fn rate_limit(&self) -> RateLimit;              // 每分鐘、每日上限
    async fn test(&self, key: Option<&Secret>) -> Result<ProviderTestResult, AdapterError>;
    async fn search(&self, query: &str) -> Result<Vec<AssetInfo>, AdapterError>;
    async fn unknown_assets(&self, assets: &[AssetId]) -> Result<Vec<AssetId>, AdapterError>; // 資料源沒有的標的；預設為空（無法判斷）
    async fn subscribe(&self, assets: &[AssetId], tx: QuoteSender) -> Result<SubscriptionHandle, AdapterError>;
}

pub enum LicenseTier {
    ExplicitlyAllowed, // A：條款明文允許用於第三方軟體
    PublicData,        // B：公開行情，免帳號免 Key
    PersonalUse,       // C：限個人使用，未取得書面確認
}

pub struct LicenseInfo {
    pub tier: LicenseTier,
    pub needs_brokerage_account: bool,  // 是否需在券商開戶
    pub delayed: bool,                  // 預設方案是否為延遲行情
    pub attribution: Option<&'static str>, // 必須顯示的資料來源字樣（若條款要求）
    pub terms_url: &'static str,        // 資料商條款連結
    pub verified_on: &'static str,      // 最後查證日期，例如 "2026-12-14"
}

pub struct Quote {
    pub asset: AssetId,        // "TWSE:2330"、"NASDAQ:AAPL"、"BINANCE:BTCUSDT"、"FX:USDTWD"
    pub price: Decimal,
    pub change_pct: f64,       // 相對前一交易日收盤
    pub volume: Option<f64>,       // 資料源原樣，只供顯示；不同資料源意思不同，訊號不得使用
    pub ts: i64,               // 毫秒
    pub delayed: bool,
    pub day_high: Option<Decimal>, // 本交易時段至今最高價；加密貨幣為 24 小時（決策 0022）
    pub day_low: Option<Decimal>,  // 同上，最低價
    pub volume_delta: Option<f64>, // 從上一筆報價到這一筆之間新增的成交量，單位同資料源（決策 0023）
    pub volume_is_ticks: bool,     // true：volume_delta 是報價更新次數，不是成交量（外匯）
}
```

規則：
- 轉接器不得把 Key 寫進日誌或錯誤訊息。
- `volume_delta` 由轉接器依資料源形式換算：當日累計量取相鄰兩筆的差（第一筆與累計變小時填 `None`）；逐筆成交把這次報價涵蓋的成交量全部加總（合併多筆成交時不得只留最後一筆的量）；分鐘 K 線取同一根 K 線內的增量。沒有成交量但會推播報價的資料源（OANDA）每次價格更新填 1 並設 `volume_is_ticks = true`；輪詢型資料源不得這樣填。不得為了成交量額外呼叫 REST 端點；同一條連線多訂一個頻道可以。
- `day_high`、`day_low` 只在資料源的回應本身帶有時填入，而且兩者要一起給；只有逐筆成交的推播填 `None`，由訊號引擎沿用上一次的區間並以之後的成交價擴大。不得為了取得高低價額外呼叫端點。
- `license()` 的內容必須與 `docs/data-sources.md` 一致；條款變動時兩邊一起改。
- 「不支援」等級的資料源不得實作轉接器。
- **本機服務型轉接器**（例如 Shioaji）：資料源本身是使用者電腦上的官方服務（`shioaji server start`，localhost 的 REST + SSE）。轉接器負責偵測服務是否安裝、啟動與健康檢查，`test()` 要回報「未安裝」「未登入」「未完成永豐簽署或模擬測試」等可讀狀態；連接埠被其他程式占用時視為服務未啟動。由 Tickerscape 代管的服務（決策 0013，`crates/service`）必須隨程式結束，並一律要求驗證身分；服務的輸出可能含有 Key，不得寫進日誌。
- 對可以下單的券商介面，轉接器只能呼叫行情相關端點，不得呼叫下單、帳務端點。
- 支援 WebSocket 的資料源優先用推播；否則依 `rate_limit` 輪詢。
- 標的代號一律轉成 `交易所:代號` 的統一格式。台股上市為 `TWSE:2330`、上櫃為 `TPEX:6488`，指數用交易所的指數代號，例如 `TWSE:IX0001`（加權指數）、`TPEX:IX0043`（櫃買指數）。沒有單一交易所的商品用中性前綴：外匯 `FX:USDTWD`、貴金屬現貨 `SPOT:XAUUSD`（金屬代號 + 計價幣別），讓主要來源與備援來源共用同一個代號。
- 美股前綴為 `NASDAQ`、`NYSE`、`AMEX`、`ARCA`、`CBOE`。搜尋結果使用實際掛牌的交易所；使用者手動輸入時，只要代號存在就接受其中任一前綴。
- Key 只能放在標頭。資料源規定必須放在網址時（例如 Finnhub 的 WebSocket），日誌與錯誤只記錯誤種類，不記原文。
- 每個轉接器附錄製好的回應檔供測試（`crates/providers/tests/fixtures/<id>/`）。
