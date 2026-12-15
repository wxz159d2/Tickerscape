# 生圖任務單（W08c，負責：antigravity）

分工：antigravity 產生**靜態底圖與圖層**；claude 的引擎負責**會動的部分**（雨、景深、流體、光、漲跌調光）。所以圖裡不要畫雨滴、模糊、光暈或動態效果，引擎會加。

## 共通規則

- 原創構圖。不得使用參考作品的圖片當輸入，prompt 不得出現畫師、作品、角色或品牌名稱。
- 圖中不得有文字、數字、Logo、浮水印、箭頭、圖表。招牌只能是純色光條或抽象圖形。
- 不得有真實人物。地標以虛構為主，不要畫成可辨識的真實建築。
- 尺寸 3840×2160；模型輸出不足時可放大，但不得有塗抹感或重複紋理。
- 每個項目先出 **3 張候選**，human 挑選後才做定稿。
- 候選放 `docs/design-studies/wallpaper-art/candidates/<項目>/a.webp`、`b.webp`、`c.webp`，長邊 1920，每張 600 KB 以內。定稿才放進主題資料夾。
- 每張圖在同資料夾的 `CREDITS.md` 記錄：工具與模型版本、日期、完整 prompt、後製步驟、該工具輸出內容的使用條款連結。條款是否允許隨開源專案再散布，由 human 確認。

## 項目（依優先順序）

### G1 雨窗夜城底圖（單張）

引擎會把亮點變成散景、依上漲家數關掉部分窗燈，並在道路上加車流。因此：

- 清晰對焦、乾淨的夜間街景，**不要**雨、霧、散景、車燈。
- 單點透視的大街，消失點在畫面水平 50–60%、由下往上 35–42% 處；道路空曠、路面潮濕反光。
- 窗戶要小、多、各自分離，背景牆面要暗；每戶亮度與色溫不同。
- 中性的藍紫夜色，不要強烈晚霞或冷藍，漲跌色調由引擎決定。天空不可純黑，要有雲層層次。
- 上方三分之一保持單純，給桌面圖示用。

```text
Wide establishing view down a long city avenue at night after rain, one-point perspective,
vanishing point slightly right of center at lower-middle height. Dense fictional high-rises on both
sides with hundreds of small separate lit windows in varied warm and cool tones against dark facades.
A few plain vertical neon light bars in pink, cyan and violet, with no lettering. Empty wet asphalt
reflecting the lights. Neutral indigo night sky with soft layered clouds, calm upper third.
Everything in sharp focus, deep shadows, rich detail, cinematic realism, 16:9, 4K.
No people, no cars, no text, no numbers, no logos, no signs with writing, no rain, no fog, no blur,
no lens flare.
```

**自我檢查**：用 Edge 或 Chrome 開啟 `docs/design-studies/wallpaper-art/index.html`，把圖拖進頁面，在道路盡頭雙擊加上車流，再切換大跌、平盤、大漲。三種情境都好看才交付，並附三張截圖。

### G2 韭菜田（圖層包）

黃昏逆光的韭菜田：遠山、薄霧、田埂，前景是失焦的葉片。草浪由引擎畫，所以中景田地只需要土壤與基底色。依 [layer-pack.md](../../contracts/layer-pack.md) 交付：`00-background`（天空，另附 `.up` 晴朗金色、`.down` 陰鬱灰藍）、`10-far`（遠山）、`20-mid`（田地）、`40-near`（前景葉片）。

### G3 水族箱（圖層包）

改為深海礁岩：`00-background`（由上而下變深的海水，不要畫光束）、`10-far`（遠處礁岩剪影）、`20-mid`（珊瑚）、`40-near`（前景失焦的海草與岩石）。魚、光束、氣泡由引擎畫。

### G4 插畫風主題（圖層包，原創）

對應 human 喜歡的插畫方向，重點是單一焦點、大片留白、限制色盤、一個明確光源。先各出 3 張完整構圖的候選，選定後才拆圖層：

- **星夜湖畔**：湖邊小屋亮著一扇窗，滿天星河倒映水面。
- **螢光池**：一隻小狐狸坐在發出微光的水池中央石頭上，四周是暗色蓮葉。（不要用黑貓，避免與參考作品相似。）

### G5 動漫水彩金箔風（圖層包，原創）

對應 human 提供之動漫水彩風格參考，**僅萃取視覺語言**（不輸入參考圖、不使用任何既有作品／角色／畫師名稱）：細緻日系手繪墨線、透明水彩暈染、暖金箔撒點與深靛藍夜色對比、淡紫藍花叢與飄散花瓣。先出 3 張原創完整構圖候選，選定後拆圖層：

- **原創構圖方向**：靜謐花丘或微風山坡上的一位原創旅人（披深墨綠或象牙白斗篷、手持星光提燈或枝花，側影／背影不搶焦點），畫面左側透出暖金箔暈染、右側為深靛藍夜色與淡紫藍花叢，上方保留乾淨空間給桌面圖示。
- **圖層拆法（選定後）**：`00-background`（水彩紙紋與金箔／深靛藍暈染，另附 `.up` 暖金箔較盛、`.down` 深靛藍夜色較深）、`20-mid`（淡紫藍花叢與花丘）、`30-subject`（原創旅人與提燈，含輕微呼吸與衣襬 `mesh-wave`）、`50-fx`（飄散淡紫藍花瓣與金箔微粒，或由引擎即時繪製花瓣與金箔粒子）。
- **與行情連動**：`mood` 控制暖金箔 ↔ 深靛藍比例，`wind` 控制花瓣與衣襬擺動，`light` 控制金箔光點與提燈亮度，`freeze` 定格為平靜均勻的水彩插畫。

```text
Original Japanese anime watercolor and fine ink illustration for a widescreen desktop wallpaper,
16:9. Delicate hand-drawn ink linework with soft translucent watercolor washes, textured cold-press
paper grain, and subtle metallic gold-leaf speckles. Warm luminous gold-leaf wash glowing softly on
the left side transitioning into a deep midnight-indigo ink wash on the right. A cluster of pale
periwinkle-blue five-petal blossoms framing the right edge. A solitary original fantasy traveler
wearing an ivory and dark-teal cloak (seen in serene side-profile holding a small brass lantern,
facing the breeze) positioned in the lower-middle foreground. Calm uncluttered upper third for
desktop icons. Original character design, poetic tranquil mood, rich watercolor pigment blooms.
Strictly NO text, NO numbers, NO logos, NO watermarks, NO existing anime characters, NO horns,
NO magic staff, NO reference-image copying.
```

## 交付

- 分支 `antigravity/W08c-generated-art`，從最新 `main` 開，PR 直接對 `main`。
- 先交 **G1 的 3 張候選**就停下，等 human 挑選，再做後面的項目。
- 依 AGENTS.md 更新看板與 `HANDOFF.md`。
