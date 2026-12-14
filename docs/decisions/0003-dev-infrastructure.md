# 0003 macOS 驗證、簽章、標的上限、自動更新

- 狀態：已採納
- 日期：2026-12-14
- 提出者：claude
- 核准：human

## 背景

開發團隊沒有 Mac，但已決定 Windows 與 macOS 同步首發；另有簽章時機、免費版限制、更新來源需要先定，才能建立專案骨架（S03）。

## 決定

1. **macOS 驗證**：安裝檔一律由 GitHub Actions 的 macOS 環境建置；實機驗證在需要時租用雲端 Mac（MacinCloud 或 AWS EC2 Mac）。
2. **簽章**：開發期間不簽章；首發前申請 Apple Developer 帳號（每年 99 美元）與 Windows 程式碼簽章服務。
3. **標的上限**：MVP 即實施免費版 1 組追蹤清單、最多 5 檔；Pro（v1.1）無上限。（已被 0005 取消）
4. **自動更新**：使用 GitHub Releases 存放安裝檔與 Tauri 更新資訊。私有庫的 Release 一般使用者無法下載，因此公開發布前須將儲存庫轉為公開。

## 影響

- S03：CI 需包含 Windows 與 macOS 建置；更新器設定指向 GitHub Releases。
- W09：標的管理需實作 5 檔上限與提示。
- W12：簽章步驟在首發前才接上。
- 新增任務 S05（租雲端 Mac 驗證）、S06（申請簽章帳號）。
