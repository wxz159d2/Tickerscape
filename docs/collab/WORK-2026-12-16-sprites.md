# 工作單：韭菜與魚的真實素材（W08g）

起因：human 在本機試用後指出，韭菜應長在後方的田裡，而且韭菜與魚都不夠真實，魚的種類也太單調。原因是兩者都由程式畫成簡單形狀，與擬真底圖不搭。

> **2026-12-16 更新**：分工調整後，本檔中由 `claude` 負責的實作（階段 3、5）改由 `antigravity` 執行，`claude` 只審查。`antigravity` 可以修改這兩款主題。順序見[持續工作單](WORK-antigravity.md) A1。

## 分工

| 負責 | 內容 |
| --- | --- |
| `antigravity` | 生成素材、去背、自我檢查。只動 `docs/design-studies/wallpaper-art/` |
| `claude` | 把素材接進主題：沿田壟種植、遠近大小、風吹、收割、魚身擺動、魚群行為、與行情連動、效能 |
| `human` | 挑選候選；素材放進 `themes/` 前逐張核准散布 |

**第一階段交件起到 W08g 完成為止，`themes/leek-field/` 與 `themes/aquarium/` 由 claude 修改。** antigravity 在這段期間不要改這兩個資料夾；30 分鐘記憶體測試只測不改，問題寫進交接紀錄。

## 順序

| 階段 | 負責 | 內容 | 何時開始 |
| --- | --- | --- | --- |
| 1 | antigravity | 試做：韭菜 3 張、魚 3 張候選 | 現在 |
| 2 | human | 各選一張 | 階段 1 交件後 |
| 3 | claude | 用選定的素材做出會動的版本，給 human 在桌布上看 | 選定後 |
| 4 | antigravity | 補齊其他生長階段與魚種 | human 認可階段 3 後 |
| 5 | claude | 接上全部素材，完成測試 | 階段 4 交件後 |

**階段 1 交件後就停下**，不要先做階段 4。效果不好時只需重做一張。

## 階段 1：試做

分支 `antigravity/W08g-sprites`，從最新 `main` 開。

### L1 韭菜：一叢成熟的韭菜

放在 `candidates/g6-leek/`（`a.webp`、`b.webp`、`c.webp`）。

- 植物是**韭菜**（*Allium tuberosum*）：葉片扁平、細長、實心，深綠色，從基部成叢長出，尖端自然下垂。不是蔥（圓管狀）、蒜苗、韭蔥（粗白莖），也不是草或稻。
- 一叢 25 到 40 片葉，有前後遮擋、長短不一、少數折彎或葉尖微黃。基部看得到短短的淡白葉鞘，底下不要有土塊或陰影。
- 正側面、平視，整叢置中，四周留空，葉尖不可被裁切。
- 光線柔和均勻，**不要**夕陽、逆光或強烈陰影。日照與漲跌色調由引擎加上。
- 三張候選是三叢不同姿態，不是同一張調色。

```text
Photorealistic botanical side view of one single clump of mature Chinese garlic chives
(Allium tuberosum), eye level, centered, full plant visible with empty margin on every side.
About thirty flat, narrow, solid strap-like dark green leaves rising from one tight base, varied
lengths, overlapping, tips arching naturally, a few leaves creased, a few tips slightly yellowed.
Short pale white-green sheaths at the base. Soft even neutral daylight, no cast shadow, fine leaf
veins, sharp focus from base to tips. Isolated on a perfectly flat solid magenta background, hex FF00FF.
No soil, no pot, no roots, no flowers, no round hollow leaves, no thick white stalk, no grass,
no text, no watermark.
```

### F1 魚：一種小型群游魚

放在 `candidates/g7-fish/`（`a.webp`、`b.webp`、`c.webp`）。

- 三張候選是三種不同的小型珊瑚礁群游魚：a 烏尾鮗類（流線、藍色、黃色條紋）、b 光鰓魚類（橢圓、青綠色）、c 花鱸類（橙粉色、尾鰭分叉）。要符合真實魚的身體比例。
- **標準側面、頭朝右、身體打直、水平**，整條魚入鏡。引擎會讓身體彎曲擺動，所以原圖不能已經彎曲或有透視。
- 背鰭、臀鰭、尾鰭自然展開且輪廓清楚，胸鰭貼近身體。看得到眼睛、鰓蓋與鱗片。
- 光線柔和均勻，不要水波光紋、藍色水下色調、氣泡或景深。水色與距離由引擎加上。

```text
Photorealistic scientific side profile of one single <SPECIES>, exact lateral view, head facing
right, body perfectly straight and horizontal, entire fish visible with empty margin on every side.
Accurate anatomy, dorsal, anal and tail fins naturally spread with clean edges, pectoral fin close
to the body, detailed eye, gill cover and fine scales. Soft even neutral studio light, natural
colors, sharp focus from head to tail. Isolated on a perfectly flat solid magenta background,
hex FF00FF. No water, no bubbles, no caustics, no shadow, no blue tint, no perspective, no second
fish, no text, no watermark.
```

`<SPECIES>` 依序填入：`blue-and-yellow fusilier (Caesio teres)`、`blue-green chromis (Chromis viridis)`、`female sea goldie anthias (Pseudanthias squamipinnis)`。

### 檔案規格

- 去背後的透明 WebP，sRGB，**非預乘透明**（straight alpha），清除 EXIF。
- 韭菜高 1024 px，魚長 1024 px，裁到主體後四周各留 16 px 透明邊。每張 300 KB 以內。
- 完全透明的像素，顏色要向外延伸主體邊緣的顏色，避免縮小後出現洋紅或黑色邊線。
- 背景若與主體顏色衝突，可改用別的純色，記在 `CREDITS.md`。
- 原始 PNG 母檔留在本機 `art-masters/`，不提交。

### 交件前自我檢查

每個項目附一張 `check.webp`，把三張候選各放在以下背景上：

- [ ] 純白、純黑、中灰：邊緣沒有洋紅、白邊或鋸齒，葉片之間與魚鰭之間的空隙確實透明。
- [ ] 主題底圖，以**實際顯示大小**擺放（1920×1080 畫面中，韭菜高約 40、80、160 px；魚長約 40、90、180 px）：縮小後仍認得出是韭菜、是魚。
- [ ] 檢視 200%：沒有多出來的魚鰭、重複的眼睛、斷掉或飄浮的葉片。
- [ ] 不合格的候選重做，不要用修圖遮掩。

### 交件

- 每個資料夾的 `CREDITS.md` 記錄工具與版本、日期、完整 prompt、後製步驟、使用條款連結。
- 素材須為原創生成，不得把網路圖片或他人照片當作輸入。
- 開 PR，附兩張 `check.webp`，請 human 各選一張。更新看板與 `HANDOFF.md`。不要寫入本機路徑。

## 階段 4：補齊（human 認可階段 3 後才開始）

規格與階段 1 相同，風格與選定的素材一致。數量可能依階段 3 的結果調整，以當時的交接紀錄為準。

| 項目 | 內容 |
| --- | --- |
| L2 成熟叢 | 再 3 叢不同姿態，避免重複感 |
| L3 幼苗 | 2 叢，葉少而短 |
| L4 成長中 | 2 叢，約成熟的六成高 |
| L5 收割後短茬 | 2 叢，離地約 3 公分整齊切口 |
| F2 小型群游魚 | 階段 1 未選上的 2 種，修到可用 |
| F3 中型魚 | 2 種，三兩同行，例如蝶魚類與刺尾鯛類 |
| F4 大魚 | 1 種，偶爾經過，例如石斑類或鰺類；長 2048 px，每張 600 KB 以內 |

## 階段 3 與 5：claude 的完成條件

- [ ] 韭菜沿後方梯田的田壟成排生長，越遠越小、越淡；前景不再被葉片擋住，上方三分之一保持單純。
- [ ] 生長、收割、風與日照仍由既有的視覺參數與事件控制；不更改已發布的參數名稱。
- [ ] 葉片從基部固定、往葉尖彎曲；相鄰的叢不同步。
- [ ] 魚身由頭到尾擺動，轉身時看不出是平面圖片；若做不到，提出改用 3D 模型的比較給 human。
- [ ] 小型魚成群、中型魚三兩同行、大魚偶爾經過；行情平靜與劇烈時看得出差別。
- [ ] 五種解析度（含直式）、30 fps、老闆鍵 100 毫秒內凍結，都實測並附截圖。
