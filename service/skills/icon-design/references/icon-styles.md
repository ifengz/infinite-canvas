# 图标风格清单（26 种 · 5 族）

本文件是「图标设计技能」的风格字典。**用户必须从这 26 种里选一种**；选定后，把下面的**硬特征**和**关键词**两栏**原样写进提示词**——只写风格名（如「线性风」）模型会自由发挥，出图必飘。

所有风格共用的前提：

- 背景只能是**纯白 `#FFFFFF`** 或**纯黑 `#000000`**，二选一，均匀无色差。
- 用色只有两种模式：**纯黑单色**（纯黑底自动反白为纯白）/ **多色拼色**（2–5 个纯色块平涂）。
- 任何风格都**不允许**：渐变、光影渲染、质感、投影、纹理、噪点、暗角。

## 怎么用这份清单

1. **先按用途缩范围**（见「按用途挑」），再让用户在 2–4 个候选里定。
2. 用户报风格名就够，不必背编号；报得模糊（「简约」「高级」）就退回风格卡。
3. 选定后照抄该条目的**关键词**，并把**硬特征**翻成一句风格骨架（`STYLE LOCK` 段）。
4. 命中「坑」里的条件时，必须把该条原因写进提示词禁止项。

---

## 风格不是全部：3 个可调参数

同一风格换参数就是另一套视觉，这是 Flaticon 官方指南强调的（stroke thickness / terminations / shade）。选定风格后，再定这 3 个：

| 参数 | 档位 | 提示词写法 |
|---|---|---|
| **线宽** | 极细 / 细 / 标准 / 粗 / 超粗 | `thin 2px stroke` / `standard 8px stroke` / `bold 16px stroke`（以 1024 画布计） |
| **端点与拐角** | 全圆 / 全方 / 圆头方角 | `fully rounded caps and joins` / `butt caps, sharp square corners` |
| **密度** | 极简（≤3 个元素）/ 适中 / 细节丰富 | `ultra minimal, only 3 visual elements` / `moderate detail, still readable at 32px` |

> 规则：同一套图标里这 3 个参数**必须锁死**，只换主体。这是成套图标不散架的唯一办法。
> 注意「细节丰富」与「32px 可读」互斥，用户要小尺寸就压到「极简」。

---

## 族 1｜纯线（只有线，没有填充）

### 1. 极简线性 Line / Outline　单色 ★★★★★ · 多色 ★★☆☆☆
硬特征：等宽描边、无填充、圆头端点、圆角拐角；细节靠线条表达；整体留白多。
关键词：`line icon, outline icon, uniform stroke weight, rounded caps, rounded joins, no fill, minimal, clean`
适用：UI 界面、功能入口、成套图标、文档配图
坑：线宽不统一立刻显业余——提示词必须写死线宽（如 `consistent 8px stroke weight`）。

**变体 · 黑底反白**：纯黑底时整图反白（纯白线条 + 纯黑底），这是本技能的合法形态，提示词写 `single color pure white #FFFFFF lines on pure black background #000000`，禁止项补 `no gray, no off-white, no soft glow`。
**变体 · 装饰点缀**：主形之外可加少量小实心圆点、短虚线段、小星形点缀（面积 ≤5%），写 `decorative accents: tiny solid dots and short dashed segments only, under 5% of the canvas`；占比一超就从「极简线性」滑成「扁平拼色」，必须换风格号。

### 2. 细线极简 Thin Line　单色 ★★★★★ · 多色 ★☆☆☆☆
硬特征：线宽极细（1–2px 级）、大量留白、精致克制；接近杂志/编辑排版插图；细节降到最少。
关键词：`thin line icon, hairline stroke 1px, delicate, airy, generous white space, editorial, understated`
适用：高端品牌、奢侈品、出版物、极简官网
坑：细线在深色底上容易发灰——纯黑底时必须反白为纯白并加粗半档，否则糊掉。

### 3. 圆润粗线 Rounded Bold Line　单色 ★★★★★ · 多色 ★★★☆☆
硬特征：粗描边（明显粗于极简线性）、端点全圆头、拐角全圆角、外形饱满；线条本身有重量感。
关键词：`bold rounded line icon, thick stroke, fully rounded caps and joins, chunky outline, friendly weight, no fill`
适用：App 图标、儿童、健康、社交
坑：粗线 + 复杂主体会糊成一团——主体元素数必须压到 3 个以内。

### 4. 双线 Double Line　★★★★☆ · 多色 ★★☆☆☆
硬特征：每根线条是「两条平行细线」或「一条线内挖空」，形成空心管状；整体像等高线或霓虹灯管。
关键词：`double line icon, hollow outline stroke, two parallel thin lines, tubular linework, even spacing, no fill`
适用：科技、音乐、夜店、潮流视觉
坑：双线间距不统一会像重影——写 `consistent 4px gap between parallel lines`。

### 5. 虚线点线 Dotted / Dashed　★★★★☆ · 多色 ★☆☆☆☆
硬特征：轮廓由等长虚线段或等距圆点构成；可有「实线主形 + 虚线辅助」的搭配；节奏感强。
关键词：`dotted line icon, dashed stroke, evenly spaced round dots, consistent gap rhythm, no solid outline`
适用：流程、路径、占位、加载、地图
坑：点距不匀会像打印机漏墨——写 `perfectly even dot spacing`。

### 6. 排线线刻 Hatching / Engraving　★★★★★ · 多色 ★★☆☆☆
硬特征：用平行排线/交叉排线表现明暗与体积，类似铜版画、木刻、钞票雕刻；无实心块，全靠线的疏密。
关键词：`engraving style icon, fine parallel hatching lines, cross-hatching for shading, woodcut, line-formed volume, no solid fill`
适用：复古、高端、酒标、出版物、证书
坑：模型容易改成「素描涂抹」——写 `precise parallel hatching lines, no smudging, no pencil texture`。

## 族 2｜纯面（只有块面，没有描边）

### 7. 实心填充 Solid / Glyph　★★★★★ · 多色 ★★★★☆
硬特征：单色实心剪影，以块面为主；内部细节靠**镂空**（露出背景色）表达；外形高度概括。
关键词：`solid glyph icon, filled silhouette, negative space cutouts, bold shapes, no outline stroke, high recognizability`
适用：电商小图标、小尺寸场景（16–32px）、工具栏
坑：细节一多就成一团黑块——写 `simplify to essential silhouette`。

### 8. 剪影极简 Silhouette　★★★★★ · 多色 ★☆☆☆☆
硬特征：比实心填充更狠，**完全不做内部镂空**，只有一个干净的外轮廓剪影；靠外形辨识。
关键词：`pure silhouette icon, single solid shape, no internal cutouts, no interior detail, flat black shape, instantly recognizable outline`
适用：地图标记、极简标识、儿童认知、大尺寸背景图形
坑：剪影一旦认不出就是废图——主体必须选轮廓辨识度高的（剪刀、瓶子、钥匙），别选「空气净化器」这类方盒子。

### 9. 负空间 Negative Space　★★★★★ · 多色 ★★☆☆☆
硬特征：主体与镂空互相成就（箭头藏在字母里、杯子把手兼作蒸汽）；一眼看到主体、再看发现巧思。
关键词：`negative space icon, clever use of cutout, figure-ground illusion, minimal solid shapes, single continuous form, high concept`
适用：品牌标识、封面、需要记忆点的图标
坑：AI 很难一次做对巧思——必须**用文字把负空间关系讲清楚**（`the gap between the two shapes forms an arrow`），并接受多轮重出。

### 10. 几何构成 Geometric　★★★★★ · 多色 ★★★★★
硬特征：圆、方、三角、弧等**基本形**拼合；硬边直角或统一标准圆角；结构对称、秩序感强；不追求写实比例。
关键词：`geometric icon, constructed from basic shapes, circles squares triangles, hard edges, precise symmetry, bauhaus, constructivist`
适用：品牌 / LOGO、科技类、数据后台
坑：容易做成「随机几何拼贴」——指定构成逻辑（如 `built on a circular grid`）。

### 11. 圆润友好 Rounded / Soft　★★★★★ · 多色 ★★★★★
硬特征：超椭圆 / 大圆角外形，粗线条或饱满实心块，端点全圆头，无尖角；比例偏「矮胖可爱」。
关键词：`rounded soft icon, superellipse, thick strokes, fully rounded caps, no sharp corners, friendly, chubby proportions`
适用：App 图标、生活服务、母婴、社交
坑：圆角半径不统一会显得随意——约定 `corner radius = 1/4 of the shape height`。

### 12. 低多边形 Low-poly　★★★☆☆ · 多色 ★★★★★
硬特征：由大小不一的三角形/多边形平面拼成，硬边、无曲线；像折纸或 3D 模型的线框面。
关键词：`low poly icon, faceted triangular planes, hard straight edges, flat color facets, no curves, geometric tessellation`
适用：科技、游戏、加密、数据
坑：单色下相邻面会糊成一片——必须写 `separate adjacent facets with thin negative-space gaps`。

## 族 3｜线 + 面（描边与填充同时出现）

### 13. 线面结合 Line + Fill　★★★★★ · 多色 ★★★★☆
硬特征：主轮廓等宽描边，局部（按钮、底座、高光面）用实心色块；单色时线与面同色，多色时分工不同色。
关键词：`line and fill icon, outline with partial solid fill, uniform stroke, flat solid accents, two-tone structure`
适用：功能说明图标、成套 UI 图标、详情页卖点图标
坑：线与面比例失衡会显脏——约定「线为主、面为点缀，实心面积不超过整体 30%」。

### 14. 描边填色 Lineal Color　★★★★☆ · 多色 ★★★★★
硬特征：**先有完整描边骨架，再在描边内部平涂色块**；描边本身也是纯色（常为深色）。这是 Flaticon 最主流的彩色风格。
关键词：`lineal color icon, colored outline with flat color fill, visible stroke skeleton, flat solid colors inside, clean boundary, no gradient`
适用：成套彩色图标、产品功能页、教育、健康
坑：填色一旦溢出描边就崩——写 `fill stays strictly inside the outline, no color bleeding`。

### 15. 双色调 Dualtone　单色 ★☆☆☆☆ · 多色 ★★★★★
硬特征：同一色相的两个明度档（深色 + 浅色）分工：深色画主要结构，浅色做块面/背景衬块。
关键词：`duotone icon, two shades of one hue, dark base color with light accent blocks, flat two-tone, no gradient`
适用：企业官网、SaaS、仪表盘
坑：**单色模式禁用**——双色调的本质就是两档色，压成纯黑就退化成「线面结合」，此时应改选 13。

### 16. 粗描边卡通 Bold Cartoon　★★★☆☆ · 多色 ★★★★★
硬特征：粗黑（或粗白）描边 + 平涂色块，描边宽度明显大于线性风；造型卡通化、圆润、略带夸张。
关键词：`bold cartoon icon, thick black outline, flat color fill, chunky shapes, playful, cartoon style, no shading`
适用：贴纸、游戏、社群、儿童、活动
坑：描边里再套渐变或高光就跑偏——写 `flat fill only, no highlight, no gradient inside the outline`。

## 族 4｜平面多色（色块拼合为主）

### 17. 扁平拼色 Flat Color　★★☆☆☆ · 多色 ★★★★★
硬特征：2–5 个纯色块平铺拼合，无描边或极细描边；色块边界清晰、无过渡；形状概括。
关键词：`flat color icon, 2 to 5 solid color blocks, hard color boundaries, no gradient, no outline or hairline outline, flat design`
适用：App、官网、演示文稿、信息图
坑：Flaticon 的 Gradient 风格从这里长出来，模型会自动加渐变——禁止项必须写死 `no gradient, hard edges between color blocks only`。

### 18. 剪纸拼贴 Paper-cut / Collage　★★★★☆ · 多色 ★★★★★
硬特征：像彩色纸片裁剪后层叠粘贴，边缘硬朗、可有轻微错位与投影**但投影必须是纯色硬边**（不是模糊阴影）。
关键词：`paper cutout icon, layered flat paper shapes, hard cut edges, solid color layers, offset solid-color shadow, no soft shadow`
适用：儿童、教育、文创、节日、手账
坑：「投影」是唯一允许的类阴影元素，且必须是纯色硬边块——写 `hard-edged solid shadow block, not a blurred shadow`。

### 19. 等距立体 Isometric / 2.5D　★★☆☆☆ · 多色 ★★★★★
硬特征：30°/45° 等距视角，无透视收缩；用**平面色块**区分顶面 / 正面 / 侧面；不加光影、不加渐变。
关键词：`isometric icon, 30 degree axonometric, no perspective, flat color faces, top front side planes, no shading, no lighting`
适用：科技、数据、SaaS 后台、技术文档
坑：模型极易自动加光影与渐变——写死 `no shading, no gradient, no lighting, flat color blocks only`。

### 20. 折纸面块 Origami　★★★☆☆ · 多色 ★★★★☆
硬特征：全部由直边三角形/四边形折叠面构成，有明确的「折痕」分界；比低多边形更强调「纸张折叠」的秩序。
关键词：`origami icon, folded paper planes, crisp crease lines, flat polygon facets, no curves, no shading, solid color faces`
适用：金融、物流、科技、教育
坑：折痕方向混乱会像碎玻璃——指定 `each crease separates two different flat colors`。

### 21. 像素风 Pixel Art　★★★★☆ · 多色 ★★★★☆
硬特征：可见方格像素块，硬边无抗锯齿感，有限调色板，造型做减法；边缘呈阶梯状。
关键词：`pixel art icon, 8-bit, visible square pixels, hard edges, limited palette, retro game style, no anti-aliasing`
适用：游戏、复古、潮流周边、社群
坑：像素尺寸不一致会像「马赛克滤镜」——写 `consistent pixel grid`。

### 22. 复古标签 Vintage Label　★★★★☆ · 多色 ★★★★☆
硬特征：1950s–70s 商业标签/包装风，粗壮衬线或手写体感的几何字块，外框常有双线或角标；配色复古（砖红/芥末黄/墨绿）。
关键词：`vintage label icon, retro badge, thick slab letterforms, double-line border, 1970s packaging, flat solid colors, no texture`
适用：咖啡、精酿、户外、复古品牌
坑：极易生成做旧纹理与纸张颗粒——写 `clean solid colors, no paper grain, no distress texture, no aging`。

## 族 5｜气质与手作

### 23. 徽章贴纸 Badge / Sticker　★★★★☆ · 多色 ★★★★★
硬特征：主体外圈一圈等宽描边（贴纸边），内部色块鲜明；可含圆形或盾形底衬；外形饱满闭合。
关键词：`sticker icon, thick uniform outline around the whole shape, bold flat colors, die-cut sticker look, badge, closed silhouette`
适用：贴纸、徽章、活动标识、表情、周边
坑：外描边粗细不均或断开——写 `continuous uniform outer outline, fully closed shape`。

### 24. 手绘涂鸦 Hand-drawn / Doodle　★★★★☆ · 多色 ★★★☆☆
硬特征：手绘感线条，笔触粗细统一但有轻微自然抖动；造型略夸张、不追求对称；单色时像马克笔勾线。
关键词：`hand-drawn doodle icon, sketchy marker lines, slightly irregular strokes, consistent line weight, playful, flat fill only`
适用：生活、亲子、教育、手账、内容社区
坑：容易滑向水彩/铅笔/油画——写 `flat solid fill, no watercolor, no paint texture, no pencil shading`。

### 25. 东方印章 Chinese Seal　★★★★★ · 多色 ★★★★☆
硬特征：方正或圆形印面，块面化构成（朱文 = 底实字虚，白文 = 底虚字实），边缘可轻微斑驳但**不可有纹理噪点**；线条方直、转折硬朗。
关键词：`chinese seal stamp icon, square seal, blocky strokes, hard angular turns, flat solid color blocks, balanced negative space, no texture`
适用：中国风、文化、礼品、茶酒、国潮
坑：模型会自动加做旧纹理与纸张质感——写 `no texture, no paper grain, no aging effect, clean solid color blocks`。

### 26. 弹性有机 Blob / Organic　★★★★★ · 多色 ★★★★☆
硬特征：超椭圆/不规则圆润「水滴块」，边界流畅无极小拐角；像橡皮泥捏出来的柔和体块；可有内部挖孔。
关键词：`organic blob icon, smooth amoeba-like rounded forms, no sharp corners, fluid silhouette, soft but flat, solid color shape`
适用：健康、生活方式、AI 产品、音乐、社交
坑：过软会失去主题——主体轮廓必须保留一个可辨识的记号（杯柄、瓶口、天线的直角）。

---

## 速查 · 按用途挑

| 用途 | 首选 | 备选 |
|---|---|---|
| UI 界面 / 功能入口 | 1 极简线性 | 7 实心填充、13 线面结合 |
| App / 应用图标 | 3 圆润粗线、11 圆润友好 | 10 几何构成、16 粗描边卡通 |
| 品牌 / LOGO 标识 | 10 几何构成 | 9 负空间、25 东方印章 |
| 电商 / 详情页小图标 | 7 实心填充 | 14 描边填色、23 徽章贴纸 |
| 小尺寸（16–32px） | 7 实心填充 | 8 剪影极简、1 极简线性 |
| 贴纸 / 徽章 / 表情 | 23 徽章贴纸 | 16 粗描边卡通、22 复古标签 |
| 科技 / 数据 / 后台 | 19 等距立体 | 12 低多边形、20 折纸面块 |
| 潮流 / 游戏 / 复古 | 21 像素风、22 复古标签 | 16 粗描边卡通、6 排线线刻 |
| 生活 / 亲和 / 母婴 | 24 手绘涂鸦、26 弹性有机 | 11 圆润友好 |
| 中国风 / 文化 / 礼品 | 25 东方印章 | 9 负空间、6 排线线刻 |
| 高端 / 出版物 | 2 细线极简 | 6 排线线刻、8 剪影极简 |
| 节日 / 文创 / 儿童 | 18 剪纸拼贴 | 24 手绘涂鸦、11 圆润友好 |
| 企业 / SaaS 成套 | 15 双色调 | 14 描边填色、13 线面结合 |

## 速查 · 单色适配

★★★★★ 1 极简线性、2 细线极简、3 圆润粗线、6 排线线刻、7 实心填充、8 剪影极简、9 负空间、10 几何构成、11 圆润友好、13 线面结合、25 东方印章、26 弹性有机
★★★★☆ 4 双线、5 虚线点线、14 描边填色、21 像素风、22 复古标签、23 徽章贴纸、24 手绘涂鸦
★★★☆☆ 12 低多边形、16 粗描边卡通、20 折纸面块
★★☆☆☆ 17 扁平拼色、19 等距立体
★☆☆☆☆ 15 双色调（单色禁用，改用 13）

> 规则：单色模式选到 ★★★ 及以下时，提示词必须写入「用负空间细线分隔相邻面」，并在方案里向用户说明这一点。★☆☆ 的直接劝退并给替代。

---

## 禁用与改造

用户点名这些时，**不要硬做**，说明原因并给替代：

| 用户可能说的 | 为什么做不了 | 替代 |
|---|---|---|
| 渐变 / 渐变霓虹 / Gradient（Flaticon 有，但本技能禁用） | 渐变是连续色阶，违反「纯色块平涂」 | 17 扁平拼色（改成硬边双色块） |
| 3D 渲染 / 黏土 / 毛绒 / 玻璃拟态 | 需要光照、半透明、模糊 | 19 等距立体（纯色块版）、12 低多边形 |
| 新拟态 Neumorphism / 拟物 | 靠柔和阴影塑造凹凸 | 13 线面结合 |
| 金属 / 宝石 / 液态质感 | 需要反光与渐变 | 10 几何构成、7 实心填充 |
| 水彩 / 油画 / 笔刷肌理 | 需要纹理与混色 | 24 手绘涂鸦（平涂版） |
| 照片拼贴 / 实拍元素 | 违反矢量图标定义与背景铁律 | 7 实心填充 |
| 做旧 / 斑驳 / 纸张纹理 | 违反「无纹理」 | 22 复古标签（无纹理版） |

## 与 Flaticon 官方 6 大风格的对照

Flaticon 官方指南只列 6 种（其余是这 6 种的变化），对应关系：

| Flaticon 官方 | 本清单 | 说明 |
|---|---|---|
| Black outline | 1 极简线性 / 3 圆润粗线 / 4 双线 / 5 虚线点线 | 差别在**线宽**与**端点**（官方强调的 variation 轴） |
| Black filled | 7 实心填充 / 8 剪影极简 | 官方 filled 含负空间镂空；要更狠的纯剪影用 8 |
| Hand drawn | 24 手绘涂鸦 | 差别在笔触抖动幅度与填色 |
| Gradient | — **本技能禁用** | 与纯色块铁律冲突，落到 17 扁平拼色 |
| Lineal Color | 14 描边填色 | 描边骨架 + 平涂填色 |
| Flat | 17 扁平拼色 | 官方强调「flat 不是单一色相，是不同纯色块组合」 |

> 结论：Flaticon 的 6 大风格里，**5 个能直接落地，Gradient 必须改造成硬边拼色**。本清单的另外 20 种是从这 6 种往下拆出的可控变体（外加低多边形、折纸、像素、复古标签等平面插画支系），目的是让「风格」这件事可以被写进提示词，而不是靠形容词。

---

## 用 `read_skill_file` 取本文件

用户在对话里要「看全部风格」时：

```
read_skill_file({ "skillId": "<当前激活的技能 ID>", "path": "references/icon-styles.md" })
```

然后把速查表列给他（**不要**把整份文件原文贴出来，只列风格名 + 一句话特征 + 单色是否可行）。
