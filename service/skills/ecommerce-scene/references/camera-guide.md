# 机位 · 焦距 · 构图指南

本文件回答一件事：**用户说的「焦距」「相机高度」「俯仰」怎么变成模型听得懂的提示词。**

模型不理解「45° 俯角」「等效 85mm」这类数字，只理解**摄影语言**。所以每一档都要翻译成 `camera ...` 开头的英文短语，并且**高度 + 焦距 + 俯仰三件事必须同时写**——只写一件，模型必然自由发挥。

> **用法**：本文件的英文短语是**术语对照表**（英文术语模型识别最稳）；但最终下发给画布的 `prompt` **写中文**——把这里的短语翻成中文落笔，语义一一对应即可。

---

## 一、焦距 ⇄ 透视效果换算表

焦距在提示词里唯一的作用是**控制透视与空间压缩**，不是控制「拍多远」。

| 焦距 | 透视特征 | 术语对照 | 适合的产品 |
|---|---|---|---|
| 24mm | 强透视、空间纵深大、边缘易拉伸变形 | `24mm wide angle lens, strong perspective, expansive space, deep receding floor` | 大件家居、需要「空间感」的场景 |
| 35mm | 轻透视、产品与环境兼顾 | `35mm lens, natural environmental perspective, mild depth` | 场景化生活图、带人物 |
| 50mm | 最接近人眼、几乎无畸变 | `50mm lens, natural human-eye perspective, minimal distortion` | **默认**；所有产品的安全档 |
| 85mm | 背景压缩、主体突出、虚化柔 | `85mm short telephoto, compressed background, shallow depth of field, creamy bokeh` | 主图、需要干净背景 |
| 100mm 微距 | 极浅景深、质感可见 | `100mm macro lens, extreme close-up, razor-thin depth of field, surface texture visible` | 美妆、首饰、材质特写 |
| 135mm 长焦 | 极强压缩、背景几乎压平、虚化最柔 | `135mm telephoto lens, strong background compression, very shallow depth of field, smooth bokeh` | 首饰、香水、需要极致干净背景 |

> **自由输入**：卡片只放 24/35/50/85mm 四档，**100mm 微距与 135mm 长焦由用户直接输入**（`hint` 里已注明）。用户说别的数值（如「70mm」）→ 就近归到 50mm 或 85mm 并回读确认。

### 焦距铁律

1. **微距（100mm）时产品位必须缩小**：微距意味着画面被产品填满，但本技能的产品位是空的——所以微距档要配**留白紧凑**或**改成材质特写背景**（地面材质当主角）。选了微距 + 宽松留白 → 提示助手说明这是矛盾组合。
2. **广角（24mm）不要配顶视**：顶视 + 广角会让边缘道具严重变形。
3. **85mm 以上必写** `shallow depth of field`，否则模型会给出全景深，压缩感就没了。
4. **不要写「焦距数值」以外的光学黑话**（如 `f/1.8`、`T-stop`），模型会忽略或误读。

---

## 二、机位高度 ⇄ 俯仰角

| 档位 | 视觉含义 | 术语对照 |
|---|---|---|
| 桌面级（低机位） | 相机几乎贴桌面，产品显得**高大、有存在感**，能看到地面延伸 | `camera at tabletop height, very low viewpoint close to the surface, floor extending toward the viewer` |
| 产品级（中机位，默认） | 相机略高于产品底面，最自然的商品视角 | `camera at product height, slightly above the surface, natural product-level view` |
| 人眼级（高机位） | 像人站着低头看桌面，能看到台面布局 | `camera at standing eye level looking down at the scene, visible surface layout` |
| 俯拍（顶视） | 正上方垂直向下，平面设计感、适合平铺 | `camera directly overhead, top-down flat lay view, no perspective distortion` |

### 俯仰角的三档口语说法（卡片里可直接用）

- **平视**（相机与产品同高）→ `level camera angle, horizon line at mid-frame`
- **微俯 30°–45°** → `camera angled down about 45 degrees, gentle downward tilt`
- **强俯 60°–90°** → `camera angled steeply downward, near top-down view`

### 用户自由输入「高度 + 俯仰角」怎么换算

卡片只放 4 个机位档，**用户可以直接输入任意高度与俯仰角**（`hint` 里已注明）。换算规则：

| 用户输入 | 换算成提示词 |
|---|---|
| 「略低机位」「比桌面高一点点」 | `camera slightly above tabletop height, low viewpoint` |
| 「产品一半高」「半身高机位」 | `camera at half product height, low three-quarter view` |
| 「俯角 30°」「稍微往下压一点」 | `camera angled down about 30 degrees, gentle downward tilt` |
| 「俯角 60°」「压得很低往下看」 | `camera angled down about 60 degrees, steep downward tilt` |
| 「90° 垂直往下」「正俯视」 | `camera directly overhead, top-down flat lay view, no perspective distortion` |
| 「仰视」「从下往上看」 | `camera below product height, slight upward tilt`（电商少用，会显产品压迫） |

**必须同时写三件事**：机位高度 + 俯仰角 + 焦距（见本文件开头）。只写角度不写高度，模型会自己编一个高度。

### 机位铁律

1. **低机位 + 地面材质必须有延伸感**：写 `floor extends into the foreground, visible texture leading lines`，否则低机位会变成「贴着一条线」。
2. **顶视时地平线消失**：不要写 `horizon`，改 `no horizon line, flat lay composition`。
3. **机位高度和光位要匹配**：顶视 + 侧逆光会出诡异影子，顶视优先配 `overhead soft light, shadow directly beneath props`。
4. **低机位时产品位要防遮挡**：前景地面会「抬高」，写 `the foreground floor stays clean and unobstructed`。

---

## 三、焦点与景深

电商场景图**焦点必须在产品位**，这是硬指标。

### 提示词三段式

```
focus locked on the center product zone, it is the sharpest area in the frame,
+ 景深档位
+ props and background are softer than the product zone
```

> 落笔时写中文：「焦点锁定在中心产品位，是画面中最清晰的区域……道具与背景都比产品位更虚」。

### 景深档位

| 档位 | 术语对照 | 效果 |
|---|---|---|
| 大景深 | `deep depth of field, most of the scene in focus` | 空间交代清楚，适合场景图 |
| 中景深（默认） | `moderate depth of field, background gently soft` | 平衡 |
| 浅景深 | `shallow depth of field, background heavily blurred, creamy bokeh` | 产品突出，适合主图 |

### 焦点铁律

1. **必须写「最清晰的是产品位」**，否则模型把焦点给前景道具（出现率最高的翻车）。
2. **浅景深时产品位的地面纹理仍要可读**：写 `the floor texture inside the product zone stays readable`。
3. **不要写 `bokeh everywhere`**：整张糊掉就没有落地感了。
4. **顶视平铺时用大景深**：平铺图的魅力在于所有道具都清楚。

---

## 四、构图规则

### 三分法 vs 中心构图

本技能**默认中心构图**（产品位在正中），因为产品位需要在画面中心。但两个变体可选：

| 构图 | 术语对照 |
|---|---|
| 中心构图（默认） | `centered symmetrical composition, the empty product zone dead center` |
| 三分构图 | `rule of thirds composition, product zone on a third line` |
| 对称仪式感 | `perfectly symmetrical composition, mirrored props left and right` |
| 对角线引导 | `diagonal leading lines on the floor pointing toward the product zone` |

### 引导线（低机位与长焦时特别有用）

```
diagonal floor texture lines leading the eye toward the center product zone
```

引导线必须**指向产品位**，不能穿过产品位（写 `leading lines converge toward, not across, the product zone`）。

### 地平线位置

| 位置 | 术语对照 | 适用 |
|---|---|---|
| 上三分之一（默认） | `horizon line placed in the upper third` | 地面占比大，产品位空间足 |
| 正中 | `horizon line at mid-frame` | 平视、对称场景 |
| 无地平线 | `no horizon line, seamless backdrop` | 影棚无缝纸、顶视 |

---

## 五、成套镜头（同一场景多机位）

用户要「同一场景出几张不同角度」时，**场景骨架必须一字不改**，只换机位段。

### 场景锁段（同一场景多机位时，这段一字不改）

```
场景锁：<地面材质>，<环境背景>，<色调与色温>，<时段与光位>，<风格档位>，<道具清单>，
画面正中是空白产品位、约占画面一半，所有道具都在产品位之外，
焦点锁定在中心产品位，画面中不出现产品，无文字、无标志、无水印
```

### 机位段（逐个替换）

```
机位：<焦距>，<机位高度>，<俯仰角>，<景深>
```

### 成套实例（同一场景 3 个机位）

```
场景锁：天然橡木地板，暖米色无缝背景，暖色调，奶油白色调，黄金时刻阳光、阴影柔和拉长，温馨生活化布置，右侧一只陶瓷花瓶与一块叠好的亚麻布，画面正中是空白产品位、约占画面一半，所有道具都在产品位之外，焦点锁定在中心产品位，画面中不出现产品，无文字、无标志、无水印
机位：50mm 镜头、人眼自然视角、畸变极小，相机在产品高度、略高于台面，向下俯角约 45 度，中等景深
```

另两个机位只改「机位」段：

- `机位：85mm 中长焦、背景压缩感，浅景深、背景奶油般虚化，相机在产品高度、水平视角，背景重度虚化`
- `机位：24mm 广角镜头、强透视，地面向画面前方延伸，相机在台面高度、极低视角，地面延伸进前景，大景深`

### 成套一致性检查表（生成后逐张核对）

| 检查项 | 合格标准 |
|---|---|
| 地面材质 | 三张是同一块地面，纹理走向一致 |
| 色调与色温 | 三张色温一致，没有一张偏黄一张偏蓝 |
| 光位与阴影方向 | 三张阴影方向一致 |
| 道具 | 三张道具种类一致（机位不同导致位置变化是正常的） |
| 产品位 | 三张中心都留出干净空地 |
| 焦点 | 三张最清晰的都是中心产品位 |
| 背景 | 三张背景是同一个背景 |

**发现跑偏**：指出**具体哪一项不一致**（如「第 2 张背景从米色变成了灰蓝色」），给出修正后的完整提示词，问用户是否重出（**重出前再确认一次费用**）。

---

## 六、机位组合的禁忌表

| 组合 | 问题 | 处理 |
|---|---|---|
| 24mm 广角 + 顶视 | 边缘道具严重变形 | 换 50mm 或放弃顶视 |
| 100mm 微距 + 宽松留白 | 微距要贴满画面，留白却要空——自相矛盾 | 改成「材质特写」或把留白调紧凑 |
| 低机位 + 无缝背景纸 | 低机位看不到背景纸的「无缝」特性，还容易穿帮 | 换成有纵深的背景（墙 / 窗外） |
| 顶视 + 侧逆光 | 阴影方向诡异 | 顶视配 `overhead soft light` |
| 浅景深 + 强俯视平铺 | 平铺图糊掉一半 | 顶视用大景深 |
| 人物 + 极简风格 | 人物会填掉大量负空间 | 改成「局部入镜（只露手）」或换风格档位 |
| 硬光 + 浅色纯色地板 | 阴影边缘太抢戏 | 硬光配深色地面，或改柔光 |
