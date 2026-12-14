# 資料源轉接器介面（草案 v0）

每個資料源實作同一個 trait，資料中樞只透過它取得報價。

```rust
#[async_trait]
pub trait ProviderAdapter: Send + Sync {
    fn id(&self) -> &'static str;                  // "twelvedata"、"finnhub"、"binance"…
    fn markets(&self) -> &[Market];                 // 涵蓋的市場
    fn needs_key(&self) -> bool;
    fn rate_limit(&self) -> RateLimit;              // 每分鐘、每日上限
    async fn test(&self, key: Option<&Secret>) -> Result<ProviderTestResult, AdapterError>;
    async fn search(&self, query: &str) -> Result<Vec<AssetInfo>, AdapterError>;
    async fn subscribe(&self, assets: &[AssetId], tx: QuoteSender) -> Result<SubscriptionHandle, AdapterError>;
}

pub struct Quote {
    pub asset: AssetId,        // "TWSE:2330"、"NASDAQ:AAPL"、"BINANCE:BTCUSDT"、"FX:USDTWD"
    pub price: Decimal,
    pub change_pct: f64,       // 相對前一交易日收盤
    pub volume: Option<f64>,
    pub ts: i64,               // 毫秒
    pub delayed: bool,
}
```

規則：
- 轉接器不得把 Key 寫進日誌或錯誤訊息。
- 支援 WebSocket 的資料源優先用推播；否則依 `rate_limit` 輪詢。
- 標的代號一律轉成 `交易所:代號` 的統一格式。
- 每個轉接器附錄製好的回應檔供測試（`crates/providers/tests/fixtures/<id>/`）。
