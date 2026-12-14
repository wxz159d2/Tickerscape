# 圖層包規格（草案 v0）

圖層工坊（F13）把使用者自己的圖片拆成多層透明素材，再組成會動的桌布。本檔規定**素材要長什麼樣子**（給 AI 模型的 prompt 照這個寫）與 **`layers.json` 的格式**（給匯入器與 `layered-scene` 主題）。素材怎麼產生不限：Nano Banana 3、未來其他模型、Photoshop 手工分層都可以，只要符合本規格。

決策見 [0006](../decisions/0006-layer-studio.md)。負責：匯入與驗證在核心（`claude`），工坊介面與 `layered-scene` 主題在前端（`antigravity`）。

## 1. 素材規格

| 項目 | 規定 |
| --- | --- |
| 檔案格式 | PNG，RGBA 8 位元，sRGB |
| 畫布 | 所有圖層**同一尺寸、同一原點對齊**，不得裁切或位移。建議 3840×2160（16:9）；最小 1920×1080；超寬螢幕可用 5120×1440 |
| 圖層數 | 2 到 8 層 |
| 背景層 | 必須完全不透明，並填滿整張畫布 |
| 其他圖層 | 背景透明；物件邊緣保留自然的半透明（頭髮、葉子），不要硬邊去背 |
| 遮擋補完 | 被前景擋住的部分要補畫完整，讓圖層移動時不露出破洞 |
| 安全區 | 重要內容放在中央 90% 範圍內；四周 5% 會因視差位移而被裁掉 |
| 禁止內容 | 不得含文字、數字、Logo、浮水印，以免破壞隱身效果 |
| 單檔大小 | 每層不超過 32 MB；全部不超過 128 MB |

### 圖層角色

由後到前排列。匯入器依檔名前綴自動指派角色，使用者可在工坊中修改。

| 角色 | 檔名前綴 | 意義 | 預設深度 |
| --- | --- | --- | --- |
| `background` | `00-background` | 天空、遠景，完全不透明 | 0.0 |
| `far` | `10-far` | 遠山、遠方建築 | 0.2 |
| `mid` | `20-mid` | 中景 | 0.45 |
| `subject` | `30-subject` | 主體：人物、動物、主建築 | 0.65 |
| `near` | `40-near` | 前景：近處的草、樹枝、窗框 | 0.9 |
| `fx` | `50-fx` | 疊加效果：光暈、霧、雨，可半透明 | 1.0 |

同一角色可有多層，以 `-a`、`-b` 區分，例如 `20-mid-a.png`。

### 心情變體（選用）

同一圖層可額外提供漲、跌兩種版本，例如晴天的天空與陰天的天空。主題依 `mood` 參數在三者之間交叉淡化。變體的尺寸與對齊必須與原圖層完全相同。

檔名：`00-background.up.png`、`00-background.down.png`。

### 權重圖（選用）

灰階 PNG，與圖層同尺寸，白色代表可動、黑色代表固定，用來做 Live2D 式的網格變形，例如樹幹不動、樹梢搖擺。檔名：`30-subject.weight.png`。沒有權重圖時，以錨點為圓心，距離越遠擺動越大。

## 2. `layers.json`

匯入後由工坊產生，存在主題包根目錄，與素材放在一起。

```ts
interface LayerPack {
  version: 0;
  canvas: { width: number; height: number };
  source?: { tool: string; note?: string };   // 例如 "nano-banana-3"，僅供紀錄
  layers: Layer[];                            // 由後到前
}

interface Layer {
  id: string;                    // 檔名去掉副檔名，例如 "20-mid-a"
  file: string;
  role: "background" | "far" | "mid" | "subject" | "near" | "fx";
  depth: number;                 // 0..1，越大越靠近觀看者，視差位移越大
  pivot: [number, number];       // 0..1，相對於畫布，擺動與縮放的中心
  variants?: { up?: string; down?: string };
  weight?: string;               // 權重圖檔名
  blend?: "normal" | "screen" | "multiply" | "add";
  motions: Motion[];
}

interface Motion {
  type: "sway" | "breathe" | "float" | "drift" | "flicker" | "mesh-wave";
  amplitude: number;             // 0..1，基準強度
  period_s: number;              // 週期秒數
  drive?: Param;                 // 由哪個視覺參數放大或縮小這個動作
}

type Param = "energy" | "mood" | "wind" | "light" | "weather" | "calm";
```

### 動作類型

| 類型 | 效果 |
| --- | --- |
| `sway` | 以錨點為軸左右擺動（樹、草、頭髮） |
| `breathe` | 以錨點為中心輕微縮放（人物、動物呼吸） |
| `float` | 上下漂浮（雲、船、氣球） |
| `drift` | 緩慢水平平移並循環（雲、霧） |
| `flicker` | 亮度閃爍（燈火、星光） |
| `mesh-wave` | 依權重圖做網格波動，產生 Live2D 式的柔軟變形（旗子、水面、布料） |

## 3. `layered-scene` 主題的視覺參數

圖層工坊產出的主題包都使用內建的 `layered-scene` 主題執行。它在 manifest 宣告以下參數，使用者用一般的映射編輯器把訊號綁到這些參數：

| 參數 | 0 | 1 | 預設綁定建議 |
| --- | --- | --- | --- |
| `mood` | 下跌變體 | 上漲變體（0.5 為原圖） | 追蹤清單平均漲跌幅 |
| `energy` | 幾乎靜止 | 動作幅度加倍 | 波動率 |
| `wind` | 無風 | 強風（`sway`、`drift` 加速） | 成交量比 |
| `light` | 昏暗 | 明亮 | 上漲檔數比例 |
| `weather` | 晴 | 霧、雨（`fx` 層加強） | 投資組合損益（反向） |
| `calm` | 正常 | 所有動作趨近停止 | 休市時段 |

此外整體畫面隨滑鼠或時間做輕微視差（依 `depth`），老闆鍵 `freeze` 時停在 `mood = 0.5` 的原圖。

## 4. 匯入驗證

匯入器（核心）逐項檢查，任何一項不過就列出原因，不自動修正：

1. 所有圖層尺寸一致，且不小於 1920×1080。
2. 恰有一個 `background` 層，且 alpha 全為 255（容許 0.1% 誤差）。
3. 其他圖層至少有 5% 透明像素（否則可能是模型沒有去背）。
4. 變體與權重圖尺寸與原圖層相同。
5. 清除 EXIF、GPS 等中繼資料後才寫進主題包。匯出時一律轉成 8 位元 RGBA 並標記 sRGB；權重圖轉成 8 位元灰階。

匯入器以 `Problem` 回報，介面依 `code` 顯示五語系訊息（字串鍵建議 `layerStudio.problem.<code>`）：

| `code` | 其他欄位 | 意思 |
| --- | --- | --- |
| `unrecognized_name` | `file` | 檔名不符合 `NN-角色` 格式 |
| `not_png` | `file`、`reason` | 不是可讀的 PNG |
| `too_many_pixels` | `file`、`width`、`height` | 超過 8K（7680×4320），不解碼 |
| `not_srgb` | `file` | 內嵌非 sRGB 的色彩描述檔 |
| `file_too_large` | `file`、`bytes` | 單檔超過 32 MB |
| `pack_too_large` | `bytes` | 全部超過 128 MB |
| `too_few_layers` / `too_many_layers` | `count` | 圖層數不在 2 到 8 之間 |
| `no_background` / `multiple_backgrounds` | — | 背景層不是恰好一個 |
| `too_small` | `width`、`height` | 畫布小於 1920×1080 |
| `size_mismatch` | `file`、`width`、`height` | 與畫布尺寸不同 |
| `background_not_opaque` | `file`、`ratio` | 背景有透明像素 |
| `layer_not_transparent` | `file`、`ratio` | 透明像素不到 5%，可能沒去背 |
| `orphan_file` | `file` | 變體或權重圖找不到對應圖層 |

實作：`crates/layerpack`（`inspect_dir`、`export_pack`）。

## 5. Prompt 範本

工坊依使用者選的圖層數與風格產生 prompt，五語系介面都提供，但送給模型的 prompt 一律用英文（目前影像模型對英文指令最穩定）。範本放在 `packages/theme-sdk/layer-prompts/`，可由社群改進。基本範本：

```text
Split the attached image into {N} separate layers for a parallax live wallpaper.
Output each layer as its own PNG at exactly {W}x{H} pixels, all aligned to the same canvas.
Layers, from back to front: {ROLE_LIST}.
- Layer 1 (background) must be fully opaque and fill the whole canvas.
- All other layers must have a transparent background with soft, natural edges.
- Repaint any area hidden behind a front layer so that nothing is missing when layers move.
- Keep the original style, lighting and composition. Do not add text, numbers, logos or watermarks.
- Keep important content inside the central 90% of the canvas.
Name the files {FILE_NAMES}.
```

心情變體的範本：

```text
Using the attached layer, create two variants with identical size, framing and alignment:
"{ID}.up.png": the same scene in a brighter, warmer, optimistic mood.
"{ID}.down.png": the same scene in a darker, cooler, overcast mood.
Change only lighting, color and weather. Do not move, add or remove any object.
```

## 待決

- 是否支援 SVG 圖層（Nano Banana 3 據報可輸出分層 SVG），或一律要求 PNG。
- 圖層數上限 8 是否足夠。
- 選用的「API 模式」：`ImageModelAdapter` 介面待 v1.1 設計，見決策 0006。
