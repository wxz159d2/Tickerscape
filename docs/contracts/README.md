# 介面契約

核心（Rust，`claude` 負責）與介面、主題（`antigravity` 負責）之間的邊界，以本資料夾為準。雙方各自依契約開發，可並行而不互相等待。

| 契約 | 邊界 | 狀態 |
| --- | --- | --- |
| [theme-protocol.md](theme-protocol.md) | 核心 → 主題沙盒的訊息 | 草案 |
| [ipc.md](ipc.md) | 設定介面 ↔ Rust 核心的 command 與事件 | 草案 |
| [provider-adapter.md](provider-adapter.md) | 資料中樞 ↔ 各資料源轉接器 | 草案 |
| [layer-pack.md](layer-pack.md) | 圖層工坊素材規格與 layers.json（匯入器 ↔ layered-scene 主題） | 草案 |

狀態：`草案`（可自由修改）→ `審閱中`（雙方代理確認中）→ `stable`（只能向後相容地擴充）。
變更規則見 AGENTS.md 第 5 節。
