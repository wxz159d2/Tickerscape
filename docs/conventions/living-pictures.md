# 動態圖製作流程（底圖、圖層、動態）

本文件整理 2026-12 製作五款動態主題時反覆驗證的做法。新主題、換底圖或修圖層時，照這個順序做。
手工去背與自動檢查的細節見 [layer-extraction.md](layer-extraction.md)；主題的一般規定見 [themes.md](themes.md)。

## 核心原則

1. **先分層，再動態。** 主體、前景、背景一開始就分開生成；不要等整張圖完成後才手工拆。
2. **能不拆就不拆。** 只有會自己移動，或必須擋在動態效果前面的物件才獨立成層；其餘用遮罩。
3. **邊緣有問題就重新產圖。** 修一次仍看得到邊緣，就改用生圖模型重做該圖層，不要反覆手工去邊。
4. **原畫為主，動態為輔。** 效果要順著原畫的光線、透視與筆觸，不得蓋過或扭曲主體。
5. **在真實主題裡驗收。** 以大跌畫面、100% 放大為準；去背檢查圖好看不算通過。
6. **畫質與負荷一起過關。** 量過內建顯示卡的每幀時間才算完成。

## 流程

| 步驟 | 內容 | 負責 |
| --- | --- | --- |
| 1 | 選定底圖構圖，列出會動的物件與要遮擋的物件 | human 選圖，代理列圖層 |
| 2 | 準備輸入圖與 prompt | 代理 |
| 3 | 以 4K、16:9 生圖，圖層要真正的透明背景 | human（Google AI Studio） |
| 4 | 驗收原始檔，對位、調色、縮成 2560×1440 | 代理 |
| 5 | 加上遮罩與動態 | 代理 |
| 6 | 大跌、平盤、大漲驗收並量測負荷 | 代理 |
| 7 | 打包測試版，在桌面上看動態 | human |
| 8 | 更新 `CREDITS.md`，human 核准新圖片後合併 | 代理、human |

## 一、選擇產圖方式

| 情況 | 做法 |
| --- | --- |
| 構圖正確，只有邊緣或細節不好 | **修整**：給已去背、疊在洋紅底上的圖層 |
| 移走物件後背景有缺口 | **補洞**：只把缺口塗成洋紅 |
| 物件本身的結構錯誤 | **純文字重畫**：不要附參考圖，錯誤的結構會被照抄 |
| 新增主體或前景 | **純文字生成**單一物件，背景透明 |

共通要求：

- 一個 prompt 只做一件事，每張圖開新對話。
- 不要只給整張原圖要求「拆出某一層」，構圖會被重畫。
- 寫明不要什麼：棋盤格、底色、光暈、陰影、倒影、文字、多餘物件。
- 物件要完整，四周留空；會碰到水或地面的部分也要畫完整，由我們在合成時裁切。
- 描述視角時寫清楚：哪一端在哪個角落、傾斜幾度、看得到哪一面。
- 描述結構時寫可檢查的事實，例如「兩端柱子在中線上」「座板互相平行」，不要只寫「畫正確」。

## 二、Prompt 範本

`[ ]` 內依主題替換。

**修整圖層**

```text
This is a restoration task, not a new illustration. Return this same [subject] at 4K on a fully transparent background, as a PNG with a real alpha channel.

Keep every part at the same position, size, pose and proportions in the 16:9 frame. Do not zoom in, center, crop, redraw or restyle it. Keep the same colors and the same [painting style].

Increase the fine detail only. Replace all magenta with real transparency, also in the gaps between [hair strands / legs / grass blades]. Do not paint a checkerboard, white, gray or any other background.

The edge must be complete, crisp and opaque, in its own color. No magenta or pink tint, no pale outline, no blur, no shadow, no glow.
```

**背景補洞**

```text
This is an inpainting task. The flat magenta shapes are holes in the painting. Fill only those holes and return the full opaque picture at 4K, 16:9.

Everything outside the magenta shapes must stay the same: same composition, positions, colors and brush strokes. Do not crop, shift or zoom.

Continue what is directly around each hole: [what belongs there]. Match the painted detail of the surroundings, with no blurry patches. Do not paint [the removed subject] or any new object. No magenta or pink tint may remain. No transparency.
```

**純文字生成單一物件**

```text
A single [object], isolated on a fully transparent background. 4K, 16:9, PNG with a real alpha channel.

View: [camera height, which end is in which corner, tilt in degrees, which side faces the viewer]. It fills about 85 percent of the picture width, with empty space on every side.

Construction: [facts that can be checked, such as symmetry, counts, what is parallel, what meets where].

Style: [painting style, light direction, color and contrast of the scene it will be placed in]. Not a photo, not a 3D render, not a cartoon.

The whole object is visible. No ground, water, reflection, shadow, people, text or logo. Crisp, opaque outline with no glow and no halo. Do not paint a checkerboard or any background color.
```

## 三、驗收與接入圖片

1. **用原始檔。** PNG 直接存到 `target/gemini-output/`。貼在對話裡的圖會被縮小並失去透明度。
2. **確認透明是真的。** 有些模型會把棋盤格畫進圖裡；疊在有顏色的底上就看得出來。
3. **確認對位。** 修整與補洞的結果必須和輸入圖零偏移。
4. **和現有版本並排比較。** 用大跌的底色放大看；只採用比較好的，不為了統一來源而降低品質。
5. **用預乘透明度縮小**，並把透明處的顏色向外延伸，避免深色或淺色細邊。
6. **配合場景調色。** 單獨生成的物件通常太亮，依原畫的平均亮度與對比調整。
7. **處理接觸面。** 船要有水線，植物要入土；接觸處稍微加深，不要露出整個底部。
8. **檢查圖層下面。** 會移動的圖層底下不得留有舊輪廓、舊顏色；要在它移到最遠時再看一次。
9. **記錄來源。** `CREDITS.md` 寫明工具、日期、做了什麼；新圖片散布前須 human 核准，並記入決策紀錄。

## 四、動態設計

- **該動的才動。** 花、荷葉、岩石、船身不可跟著水面折射變形；用遮罩排除，並把範圍略為放大。
- **水面用緩慢、橫向的長波。** 幅度小、越近越大；不要用圓形或高頻雜訊讓整片水抖動。
- **倒影只加天空的光。** 原畫已有倒影時，不要再把樹或岸邊疊一次；讀取天空遮罩時要很柔和。
- **效果在岸邊要逐漸消失。** 過渡帶要寬；大跌時同步降低亮度，否則亮色水面會在岸邊形成硬邊。
- **霧從物件後方通過。** 不要用前景霧去遮去背的瑕疵，那只會讓邊緣更明顯。
- **光點要完整淡出。** 熄滅時，翅膀、光暈、倒影都要一起消失。
- **浮動物件與水面用同一個節奏**，幅度要小；陰影與接觸線跟著移動。
- **行情變化要平滑**，大跌、平盤、大漲都要像同一個地方的不同天氣。

## 五、效能

- 霧、雲、光束、模糊等柔和效果先畫在小畫布，再放大取樣；不要逐像素計算多層雜訊。
- 圖層只包住物件所在的矩形，不用整張 2560×1440 的透明圖。
- 4K 原檔只用來製作，正式素材縮成 2560×1440 的 WebP。
- 上限與量測方式見 [performance.md](performance.md)：內建顯示卡、1920×1080，每幀 12 ms 以內，並以全解析度達標為準。要用顯示卡計時量測，不能只看 CPU 時間。

## 六、完成前檢查表

- [ ] 大跌、平盤、大漲都看過整張畫面與 100% 放大的邊緣
- [ ] 沒有淺色邊、粉紅邊、深色光暈、硬邊界或模糊補丁
- [ ] 主體結構正確：對稱、比例、接觸面、前後遮擋
- [ ] 移動的圖層移到不同位置時，底下沒有殘影
- [ ] 應該靜止的物件沒有晃動
- [ ] `scripts/check-cutout-edges.py` 通過
- [ ] 內建顯示卡的每幀時間已量測並寫進 PR
- [ ] human 在桌面上看過動態（截圖看不出水面或布料是否自然）
- [ ] `CREDITS.md` 已更新，新圖片已核准

## 七、試過但不要再用的做法

| 做法 | 問題 |
| --- | --- |
| 從完整底圖反覆手工去邊 | 成本高，細草與髮絲仍有殘邊 |
| 用霧遮住去背瑕疵 | 大跌時邊緣更明顯 |
| 用周圍顏色填補被移走的物件 | 出現模糊補丁 |
| 給結構錯誤的圖當參考，要求改正 | 模型會照抄錯誤 |
| 一個 prompt 同時要求拆層、補畫、改風格 | 構圖被重畫 |
| 把整張倒影重新算一遍蓋在原畫上 | 樹影疊到岸上，水面出現硬邊 |
