# 提示词工厂（六段骨架 + 四种模板）

**先用哪个**：
- 用户用 **GPT / gpt-image 系** → 模板 **A''**（一·六，肯定句版）。它否定句服从度低、天生保守，写法必须单独调。
- 用户用 **banana / 其他模型** → 模板 **A'**（一·五，目标画面描述式），成功率高过按段拆写的模板 A。
- **两段式（B1 + B2）只在用户主动要求时才用**，不主动推荐；"一次出但要稳"的正确解法是 `count: 2` 出两张挑一张。
- A 模板（一、纯操作式六段）只在"只有删、没有换皮"或需要逐段对齐检查时用。

三种以上，没有第五种写法。

本文件是**唯一需要原样照抄的地方**。段序不能改，段名不能省——段序本身就是给模型的优先级：**先锁相机，再锁结构，再删脏，再顶替，最后才换皮**。顺序一乱，模型会先换皮再"顺手"重排空间。

> 注意：**段序是给"分段式提示词"的纪律**。单段一次出时，删与换会被压成两句独立断言（见模板 A'），但**相机与结构仍然排在最前**，这条不许破。

```
① REFERENCE LOCK   相机锁（直连参考图时必填）
② STRUCTURE LOCK   结构锁（墙 / 线 / 体块）
③ REMOVE           删（含 no fake text）
④ REPLACE          顶替 + 补全被遮挡的背景
⑤ RESTYLE          换皮（色调 / 材质 / 装修 / 软装 / 光照）
⑥ KEEP             保持项（曝光 / 光位 / 景深）
⑦ NO EMBELLISHMENT 禁止自动美化（必填，最容易被漏）
⑦' PERSON          人物段（可选，原图有人才加）
```

> 六段是骨架，**⑦ NO EMBELLISHMENT 与 ⑦' PERSON 都是"必写/按需写"的尾巴**，不是可选的润色。

---

## 一、模板 A · 单段（一次出图）

```
REFERENCE LOCK: keep the exact same camera position, camera height, lens, focal length, field of view, perspective and vanishing points as the reference image; identical framing, identical crop, identical horizon line at about <xx>% of the frame height measured from the bottom, identical aspect ratio <x:x>, identical scale of the room and of every furniture block; <single-point / two-point> perspective with the vanishing point <位置>; all vertical lines stay perfectly vertical, no keystone distortion, no lens distortion, no fisheye;
do not reframe, do not crop, do not zoom in or out, do not rotate, do not tilt, do not pan, do not shift the camera, do not change the aspect ratio, do not move the vanishing point, do not re-stage or re-compose the scene, do not add or remove walls, windows or doors.

STRUCTURE LOCK: <房间类型与开间>, <窗/门的位置与数量>, ceiling line at about <xx>% of the frame height from the top, wainscot line at about <xx>cm, skirting line at <xx>cm, every material boundary stays at its original height and position; <家具 1> at <位置>, <家具 2> at <位置>——位置按重布写新位置（品类不变）。

REMOVE: no text of any kind, no letters, no numbers, no symbols, no signage text, no fake text, no gibberish lettering, no logos, no brand marks, no trademarks, no watermark, no signature, no price tag, no barcode, no QR code, no UI elements, no icons, no badges, no stickers, no banners, no subtitles, no product of any kind, no packaging, no promotional props, no text or logos reflected in mirrors, glass or glossy surfaces.

REPLACE: <非产品类脏元素各自变成什么>; the cleared product area is left **completely empty** — only the bare countertop / shelf / floor remains, continuous and clean with correct perspective and natural contact lighting, no substitute object, no decor, no prop; the background occluded by the removed objects is completed naturally with matching material and lighting.

RESTYLE: <色温 + 调性>, <墙面材质>, <地面材质>, <装修造型>, <家具款式>, <软装清单>, <光照方案>.

KEEP: identical exposure and contrast structure as the reference, identical light direction and shadow direction, identical depth of field and focus plane, identical person silhouette if present.

NO EMBELLISHMENT: do not add decorative elements beyond those specified, do not add extra plants, props, light flares or sparkles; subtle natural surface imperfections only.
```

---

## 一·五、模板 A' · 单段一次出（目标画面描述式，优先试这个）

**为什么值得先试**：两段式的稳，来自「一次只干一件事」。但模型真正擅长的是**画一张符合描述的图**，不是**执行一串操作**。所以单段失败往往不是"删不干净"，而是提示词还停在操作语言上。

把「先删掉 X，再把 Y 换成 Z」改写成「这张图里有什么、没有什么」，一次出的成功率会明显抬上去：

| 操作语言（两段思维） | 成片语言（单段思维） |
|---|---|
| `REMOVE: no text, no product...` | `NOTHING ELSE IS IN THE FRAME: ...`（描述空白，不描述删除动作） |
| `REPLACE: the product becomes a linen throw` | `the countertop is bare and clean, no object stands on it` |
| `RESTYLE: walls in microcement...` | `THE RESULT IS THIS ROOM, RESTYLED: ...`（先给整张图的调子，再落材质） |

```
KEEP THE FRAME: keep the exact same camera position, camera height, lens, focal length, perspective, vanishing points, framing, crop, horizon line at about <xx>% of the frame height from the bottom and the same aspect ratio <x:x> as the reference image; all vertical lines stay perfectly vertical; do not reframe, do not crop, do not zoom, do not rotate, do not shift the camera, do not change the aspect ratio, do not move the vanishing point; keep the same time of day as the reference — <daytime with bright daylight through the window / night-time lit by warm artificial light with dark or city-lit windows / overcast daylight with soft shadowless light> — the same window brightness, the same shadow length and the same balance between daylight and interior light.

THE RESULT IS THIS ROOM, RESTYLED: <色温 + 调性 + 三个主材质，一句话定调>. Walls in <墙面材质>, floor in <地面材质>, <装修造型>, <软装>. Furniture: <具名形态，至少三个特征：轮廓 + 支腿/底座 + 座高或靠背>. Light: <光源方向与质感，不改昼夜>.

NOTHING ELSE IS IN THE FRAME: the <台面 / 层板 / 地面> where the products stood is bare — a clean, continuous, naturally lit surface with nothing standing on it, no object, no prop, no decor, no substitute product; no text, no letters, no numbers, no signage, no logos, no brand marks, no watermark, no price tags, no stickers, no icons, no UI, no fake text, anywhere in the image, and none reflected in mirrors, glass or glossy surfaces.

Same room, same camera, same geometry — only the surfaces, colours and furnishings have changed.
```

**单段必须让掉的三样**（掂量清楚再选）：
1. **幅度**：重度改造（整套装修体系换掉）单段最容易把骨带漂，单段上限取「中度」。
2. **留空区的干净度**：产品多、占比大时，单段容易在空位又长出个东西——这类交给两段，别硬刚。
3. **人物**：单段里同时换人物 + 换皮 + 留空，三件事抢注意力，人物必崩。有人物时优先两段。

**单段失败了改哪一句**（别整篇重写）：

| 现象 | 补这一句 |
|---|---|
| 产品在原位换成别的物体 | `NOTHING ELSE…` 段里把留空区写成**具体物件描述**：`a bare stone countertop with a soft contact shadow`，并加 `no object of any kind on it` |
| 骨漂了（构图/地平线变了） | `KEEP THE FRAME` 段加 `identical framing, identical crop`，并把 `do not reframe` 挪到第一行 |
| 换皮没换到位 | `THE RESULT IS…` 段把三个主材质写具体，别写 `modern style` 这种抽象词 |
| 冒出字 / logo | `NOTHING ELSE…` 段把文字禁令**提到分句最前面**，且加 `no fake text` |
| 只删了没换皮 / 只换了没删 | 说明两件事在一个句子里打起来了 → 拆成 `THE RESULT` 与 `NOTHING ELSE` 两个独立段，各给一句完整断言 |
| 家具还是原图那件 | 风格词换不出形状 → `THE RESULT` 段的 Furniture 改成具名形态（三个特征），加家具组负面词，`count: 2` 重出 |
| 白天变夜晚 / 阴天变黄昏 | 时段句被"氛围光"挤掉了 → `KEEP THE FRAME` 末尾把时段句**提到分号后第一句**，并加时段组负面词 |

---

## 一·六、GPT / gpt-image 系的单段写法（用户用 GPT 模型时看这节）

**两个特性决定了它要另写一套**：

1. **否定句服从度低**：`no text, no product, no logo` 这种堆叠，GPT 系经常"记住名词、忽略否定"，反而更容易长出那些东西。**要改成肯定描述**：不写"不要文字"，写"表面是干净无标记的"。
2. **倾向最小改动**：编辑模式下它天生保守——这正是"家具只换了颜色、轮廓照旧"的原因。必须**显式要求重做**，并把新形态写出来，否则它默认沿用原物体。

### 否定句 → 肯定句改写表

| 别写 | 改成 |
|---|---|
| `no text, no letters, no numbers` | `plain unmarked surfaces, blank walls, uniform colour blocks — no lettering anywhere`（肯定在前，否定只在句尾补一次） |
| `no product, no packaging` | `the countertop is bare and clean, an empty surface` |
| `no logo, no brand mark` | `every object is unbranded with a uniform matte finish` |
| `do not change the camera` | `keep the identical camera position, framing and crop` |
| `do not add plants or props` | `the surfaces are clear and uncluttered` |
| `do not copy the furniture` | `the furniture is a completely different design: a low-back modular sofa with slim metal legs, no armrests, 40cm seat height` |

### 三条硬规则

- **一句一个动作**，句号断开；不要用一长串 `and` 把五件事串一起。
- **目标画面放前面，禁令放后面**（GPT 对开头权重高，对结尾的否定权重低）。
- **总长控制在 1200–1800 字符**；超了先删重复的否定句，别删形态描述。

### 让 GPT 别那么保守的三句（编辑模式下必加）

- `Redesign this piece completely — it should not resemble the original furniture in shape.`
- `Replace, do not repaint.`
- `The result should read as a different room shot from the same camera position.`

### 模板 A''（GPT 版，直接套）

```
Edit the reference image into a different interior, keeping the camera and the room's geometry exactly as they are.

Camera and geometry: identical camera position, identical lens and perspective, identical framing and crop, identical horizon height, same aspect ratio. Keep the exact same time of day — <daytime with the same window brightness and shadow direction / night with the same warm practical lights and dark windows>.

What changes: the room is restyled in <色调家族，一句话>. Walls become <材质>, floor becomes <材质>, <装修造型>. The furniture is redesigned, not repainted: <具名形态，三个特征>. The decor is <软装清单>.

What stays empty: the <台面 / 层板 / 地面> where the products stood is a bare, clean, continuous surface with a soft contact shadow and nothing standing on it.

Surfaces are plain and unmarked throughout — blank walls, uniform colour blocks, no lettering, no signage, no logos, no watermarks, no stickers, no UI, and no text reflected in mirrors or glass. Do not recreate any product, prop or decorative item that was not listed above.
```

> 最后一行的 `Do not recreate…` 是少数**必须用否定**的地方——它防的是"模型自发补全原图物件"，而这恰好是 GPT 最爱的动作。

> **一次出两张挑一张**：GPT 出图慢但一致性较好，`count: 2` 出两张挑一张，比走两段便宜，也不会把步骤拆开。脏元素多的时候优先用它，而不是拆两段。

---

## 二、模板 B1 · 两段式第一段（清洗，只删不换皮）

**这一段唯一的任务：把脏元素顶替干净，其余一模一样。** 别在这一段企图换皮，否则两段式白做。

```
REFERENCE LOCK: keep the exact same camera position, camera height, lens, focal length, field of view, perspective, vanishing points, framing, crop, horizon line and aspect ratio as the reference image;
do not reframe, do not crop, do not zoom, do not rotate, do not shift the camera, do not re-compose the scene.

STRUCTURE LOCK: all walls, openings, windows, doors, ceiling line, wainscot line, skirting line and every material boundary stay at exactly the same height and position; the same furniture volumes stay at the same places with the same occlusion relationships.

REMOVE: <第三节全家桶，原样抄>

REPLACE: <非产品类脏元素各自变成什么>; the cleared product area is left **completely empty** — only the bare countertop / shelf / floor remains, continuous and clean with correct perspective and natural contact lighting, no substitute object, no decor, no prop; the background occluded by the removed objects is completed naturally with matching material and lighting.

KEEP: this is a cleanup pass only — the colors, materials, furniture, decor and lighting stay exactly the same as the reference; do not restyle, do not recolor, do not brighten or darken, do not add anything new.

NO EMBELLISHMENT: do not add decorative elements beyond those specified, do not add extra plants, props, light flares or sparkles.
```

**验收标准**：和原图并排，除了脏元素没了，**其他应该像同一张照片**。达不到就重出，别急着进第二段。

---

## 三、模板 B2 · 两段式第二段（换皮，骨全不动）

这一段把**清洗结果**当作参考图连进去。段名复用，但 `KEEP` 段改成"只保住结构"，`RESTYLE` 段才是主角。

```
REFERENCE LOCK: keep the exact same camera position, camera height, lens, focal length, field of view, perspective, vanishing points, framing, crop, horizon line and aspect ratio as the reference image;
do not reframe, do not crop, do not zoom, do not rotate, do not shift the camera, do not re-stage or re-compose the scene.

STRUCTURE LOCK: <同第一段的结构描述，一字不改>; the geometry of the room, the walls and openings remain exactly as in the reference; furniture and decor follow the chosen layout tier.

SOFT REMOVE: still no text of any kind, no letters, no logos, no brand marks, no watermark, no icons, no UI, no product of any kind, no fake text.

RESTYLE: <色温 + 调性>, <墙面材质>, <地面材质>, <装修造型>, <家具款式>, <软装清单>, <光照方案>; all of these replace the reference materials while keeping their boundaries and volumes in place.

KEEP: identical camera and room geometry, identical exposure and contrast structure, identical depth of field and focus plane; the cleared product area stays empty and untouched.

NO EMBELLISHMENT: do not add decorative elements beyond those specified, do not add extra plants, props, light flares or sparkles.
```

> **第二段为什么要再禁一次文字**：换皮时模型会顺手"补"上它认为该有的招牌文字。每段都要禁，不是只第一段禁。

---

## 四、负向词全集（按组取用，别一股脑堆）

| 组 | 词 | 用在哪 |
|---|---|---|
| **文字组** | `no text of any kind, no letters, no numbers, no symbols, no signage text, no fake text, no gibberish lettering, no subtitles` | 每段必写 |
| **品牌组** | `no logos, no brand marks, no trademarks, no watermark, no signature` | 每段必写 |
| **产品组** | `no product of any kind, no packaging, no promotional props, no price tag, no barcode, no QR code` | 有产品时 |
| **留空组** | `keep the cleared product area completely empty, do not place any object, prop, decor or substitute product in it, the surface must read as a real empty surface` | 原图有产品时**必写**，每组都写 |
| **界面组** | `no UI elements, no icons, no badges, no stickers, no banners, no screens with readable content` | 有屏幕/贴纸时 |
| **构图组** | `do not reframe, do not crop, do not zoom, do not rotate, do not tilt, do not pan, do not shift the camera, do not change the aspect ratio, do not move the vanishing point` | 参考图直连时必写 |
| **结构组** | `do not add or remove walls, windows or doors; do not change the ceiling height; do not change the number of windows; keep every material boundary at its original height` | 改造幅度大时 |
| **时段组** | `do not change the time of day, do not turn daylight into night or night into daylight, do not turn an overcast scene into sunset light, do not add golden-hour light, keep the same window brightness` | **每段必写**（时段是骨，不是皮） |
| **家具组** | `do not copy the furniture design from the reference image, the new furniture must have a different silhouette, different proportions and different leg details, not a recoloured version of the original furniture` | **每段必写**（家具照抄是本技能头号翻车） |
| **倒影组** | `no text or logos reflected in mirrors, glass or glossy surfaces` | 有镜面/亮面时必写 |
| **美化组** | `do not add decorative elements beyond those specified, do not add extra plants, props, light flares or sparkles, do not over-retouch, do not beautify` | 每段必写 |
| **人物组** | `do not keep the original body pose, do not change the person's position, scale or posture category; no plastic skin, no distorted hands, no extra fingers` | 有人物时 |
| **画质组** | `no lens distortion, no fisheye, no keystone distortion, no warped straight lines, no blur, no oversaturation` | 校验不过时 |

**用法**：只取对应的组拼进 `REMOVE` / `KEEP` 段，**不要全文无脑堆**——堆太多模型会稀释每一条的权重，反而更好编。

### 软装与家具位置的写法（只有一个档：重布）

不用选档，`RESTYLE` 段固定补这句：

`the furniture and decor are re-styled from scratch in the new style, positions and counts may change freely — pieces may be added, removed or replaced — but every item keeps its category`

再配这句负面词：`do not place any object in the cleared product area`

> **不可漏**：产品留空区是保护区——家具与装饰都不许挪进去、不许在里面放东西。用户明确说"位置别动"时，才改写成 `the furniture and decor stay in their original positions and counts, only their style and material change`。

### 家具造型的写法（只有一个档：同品类换款）

`RESTYLE` 段固定补这句：

`the furniture is a completely different design in the same category: a different silhouette, different arms, different legs, a different seat height and a different back profile`

再配家具组负面词。

> **品类不许变**。沙发还是沙发、柜还是柜。模型对家具轮廓的先验是参考图里最强的，所以品类不变时更要靠具名形态（≥3 个特征）+ 反照抄负面词压。
> 只有用户主动说"可以换品类"时才改：`the seating is now a pair of single lounge chairs and a low bench instead of a sofa; the closed sideboard is now an open steel shelving unit`。

**为什么"现代简约沙发"没用**：风格词不含形状信息，模型只能回退到参考图的轮廓，产出一件"换了个颜色的同一张沙发"。要换形状，必须把形状写出来。

### 具名形态速查（照结构写，别照风格写）

| 品类 | 别写这种（风格词） | 换成这种（形态） |
|---|---|---|
| 沙发 | "布艺三人沙发""简约沙发" | `low-back modular sofa on a slim black metal base, deep seat, no armrests` / `curved boucle loveseat on a single solid plinth, rounded back` / `slipcovered sofa with one long seat cushion and no visible legs` |
| 单椅 | "现代单椅""休闲椅" | `sling lounge chair on a wooden frame with a canvas seat` / `moulded shell chair on four splayed steel legs` / `woven rattan armchair with a loose linen cushion` |
| 柜 / 边柜 | "简约边柜""电视柜" | `open steel shelving unit with five thin shelves` / `fluted-front low cabinet on a recessed plinth` / `wall-hung floating cabinet with push-to-open doors` |
| 桌 | "简约茶几""餐桌" | `oval travertine coffee table on a heavy cylindrical base` / `thin glass top on a blackened steel frame` / `solid oak plank table with tapered turned legs` |
| 床 | "简约双人床" | `platform bed with a wide upholstered headboard and no footboard` / `metal frame bed with a slatted headboard` / `low wooden bed with a padded linen surround` |

> 硬规则：**每件家具至少写 3 个形态特征（轮廓 + 支腿/底座 + 座高或靠背）**。少于 3 个，模型会回退到参考图那件的形状。

**还压不住怎么办**（按顺序试）：
1. 出 2 张挑 1 张，用 `count: 2`；
2. 参考图换成**线稿 / 深度图**再生成：几何还在，家具的"长相"先验被削掉——这是唯一从根上断开照抄的手段，见 `references/camera-lock.md` 的 ComfyUI 方案；
3. 换品类**必须用户点头**（"沙发换成单人椅组可以吗"），不擅自做。

---

## 五、参数建议

| 项 | 建议 | 理由 |
|---|---|---|
| `aspectRatio` | **跟随原图** | 改比例 = 改裁切 = 改构图 |
| `resolution` | `2K`（试稿 `1K`） | 结构细节要看得出有没有漂 |
| `quality` | `high` | 结构保真优先 |
| `count` | `1` | 一张一张试，出 4 张同图副本没意义 |
| 服务商 / 模型 | `gpt` / `banana` 优先 | 这两类参考图跟随明显更强 |
| ComfyUI | 仅在追求严丝合缝时 | 需要线稿 / 深度工作流，链路更长 |
| 参考图连接 | 必须直连生成节点 | 不连 = 全靠文字 = 锁不住 |

---

## 六、完整填段示例

**场景**：电商合成图，4:5，35mm，单点透视，左墙落地窗，右三分之一三人沙发，右角落地灯，桌上有产品与价签，门楣有招牌文字，原色调暖木奶油。**改造**：冷灰莫兰迪，中度。

```
REFERENCE LOCK: keep the exact same camera position, camera height, lens, focal length, field of view, perspective and vanishing points as the reference image; identical framing, identical crop, identical horizon line at about 58% of the frame height measured from the bottom, identical aspect ratio 4:5, identical scale of the room and of every furniture block; single-point perspective with the vanishing point slightly left of center; all vertical lines stay perfectly vertical, no keystone distortion, no lens distortion, no fisheye;
do not reframe, do not crop, do not zoom in or out, do not rotate, do not tilt, do not shift the camera, do not change the aspect ratio, do not move the vanishing point, do not re-stage or re-compose the scene, do not add or remove walls, windows or doors.

STRUCTURE LOCK: a living room with one floor-to-ceiling window on the left wall and one open doorway at the back right, ceiling line at about 14% of the frame height from the top, wainscot line at about 90cm, skirting line at 10cm, every material boundary stays at its original height; a three-seat sofa on the right third facing the window, a low coffee table in front of it, a floor lamp in the back right corner（重布档：位置可重排，品类不变）.

REMOVE: no text of any kind, no letters, no numbers, no symbols, no signage text, no fake text, no gibberish lettering, no logos, no brand marks, no trademarks, no watermark, no signature, no price tag, no barcode, no QR code, no UI elements, no icons, no badges, no stickers, no banners, no subtitles, no product of any kind, no packaging, no promotional props, no text or logos reflected in mirrors, glass or glossy surfaces.

REPLACE: the signboard above the doorway is left blank with a subtle limewash texture; the price tag area becomes plain matte tabletop; **the cleared product area on the coffee table stays completely empty — the tabletop surface continues cleanly with correct perspective and natural contact lighting, no substitute object, no decor, no prop, nothing is placed there**; the background occluded by the removed products is completed naturally with matching material and lighting.

RESTYLE: cool color temperature about 5600K, muted morandi grey and sage palette, desaturated; walls in seamless microcement keeping the wainscot line; floor in matte grey stone slab; sheer linen curtains replacing the original blinds; clean-lined modern sofa in stone grey linen; abstract framed artwork and a potted olive branch replacing the original decor; soft diffused daylight from the left window.

KEEP: identical exposure and contrast structure as the reference, identical light direction and shadow direction, identical depth of field and focus plane.

NO EMBELLISHMENT: do not add decorative elements beyond those specified, do not add extra plants, props, light flares or sparkles; subtle natural surface imperfections only.
```

**同一条示例的 `RESTYLE` 换成另一个方向**（只改这一行，其余原样）：

```
RESTYLE: warm earth tones about 3600K, clay terracotta sand palette, textured plaster surfaces; walls in limewash with irregular mottling; floor in warm travertine stone; exposed timber beams on the ceiling; rattan screen and low wooden furniture in wabi-sabi style; dried branches in a clay vase; warm afternoon sunlight raking from the left window.
```

> 这就是"同一张参考图出多个改造方向"的正确做法：**锁段一字不改，只换 RESTYLE 段**。和电商场景技能的 `SCENE LOCK` + `CAMERA` 是同一个思路，只是这次被锁的是骨、被换的是皮。

---

## 七、写完之后自检（发出去之前逐条过）

- [ ] ① REFERENCE LOCK 里有：**地平线百分比 + 比例 + 竖线垂直 + 构图组负面词**
- [ ] ② STRUCTURE LOCK 里有：**吊顶线 / 墙裙线 / 踢脚线 / 材质分界"不动"**，且**不含材质描述**
- [ ] ③ REMOVE 里有：`no fake text` 与 `no gibberish lettering`
- [ ] ③ REMOVE 里有：倒影禁止（有镜面 / 亮面时）
- [ ] ④ REPLACE 里：**非产品类脏元素逐一点名了顶替物**，并写了补全被遮挡背景
- [ ] ④ REPLACE 里：**原图有产品 → 必写产品位留空句**（`the cleared product area is left completely empty`）+ 留空组负面词
- [ ] ⑤ RESTYLE 里：**色温与调性两个都写了**，皮的三项（色调 / 材质 / 家具造型）都改了，**软装重布那句与同品类换款那句都补上了**
- [ ] ⑥ KEEP 里：有 `identical exposure and contrast structure`
- [ ] ⑦ NO EMBELLISHMENT 存在
- [ ] 有人物 → ⑦' PERSON 里：包围盒 + 姿态族 + **姿势已换（重心/手/持物/朝向）** + 换脸换装换肤色 + 手部皮肤约束
- [ ] 段序没乱（锁 → 删 → 顶替 → 换皮 → 保持 → 禁美化）
- [ ] **时段句已写进 KEEP 段**（白天 / 夜晚 / 阴天 / 黄昏 + 窗外亮度），且没有被"氛围光"挤掉
- [ ] **时段组负面词已写**（`do not change the time of day`）
- [ ] 每件主要家具都有 **≥ 3 个形态特征**（轮廓 + 支腿/底座 + 座高或靠背），不是"简约""现代"这类风格词
- [ ] 家具是**同品类换款**（品类没变）+ **家具组负面词已写**

---

## 八、翻车 → 改哪一句

| 现象 | 不是重写整段，而是补这一句 |
|---|---|
| 画面被重新构图 | ① 的构图组负面词 + 地平线百分比 |
| 空间变宽 / 变窄 | ① `identical scale of the room and of every furniture block` |
| 门变高、吊顶压低 | ② `every material boundary stays at its original height` |
| 竖线歪了 | ① `all vertical lines stay perfectly vertical, no keystone distortion` |
| 招牌长字 | ③ `no fake text, no gibberish lettering` |
| 删完留白块 | ④ `complete the occluded background naturally` + `an empty but naturally lit surface, not a blank white patch` |
| 产品位又冒出个东西 | ④ 写留空句 + 负面词 `do not place any object, prop, decor or substitute product in the cleared area` |
| 产品位被家具压住 | ⑤ 家具与软装先按新布局摆，再清出留空区，并补 `do not place any object in the cleared product area` |
| 倒影里有字 | ③ 倒影组 |
| 还是原图加了滤镜 | ⑤ 补第二个与第三个改动项（材质 + 软装） |
| 整体变亮、空间感断 | ⑥ `identical exposure and contrast structure` |
| 多出绿植 / 光斑 | ⑦ `do not add decorative elements beyond those specified` |
| 人物位移，或姿势与原来一模一样 | ⑦' 包围盒 + 姿态族 + 姿势写法（重心/手/持物/朝向各要换） |
| 蜡像脸 / 手崩 | ⑦' 皮肤与手部约束 |
