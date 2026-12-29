# 电商场景维度字典

> **语言铁律**：本字典的「提示词」列是英文术语对照；下发给画布的 `prompt` **一律写中文**。

本文件是「电商场景技能」的**选项字典**。所有选项都是**连续档位**（像滑杆一样从一端到另一端），不是孤立的枚举值——所以每次给用户的卡片里，档位要**按顺序排**，让用户能看出自己在往哪边调。

每一维度的两栏必须一起用：

- **档位**：给用户看的（中文，卡片 `label`）。
- **提示词**：字典里给英文术语（模型识别最稳）；落笔时翻成中文写进 prompt（见 SKILL.md 第五节第 3 条）。

## 卡片与自由输入（怎么用这份字典）

卡片每张只放 4 个最常用档位，**其余档位由用户自由输入**。所以：

1. **卡片外的档位要写进 `hint`**，档位名与本文件一字不差，并注明「直接输入即可」。
2. **用户自由输入时，先查本文件映射到最近的档位**，再把该档位要点用中文写进提示词：
   - 同义/口语 → 归到最近档：「奶茶色 / 燕麦色」→ 奶油白/奶咖；「水泥地」→ 水泥/微水泥；「毛绒绒的地毯」→ 长绒/毛绒地毯；「杂志大片感」→ 精致仪式感。
   - 组合输入 → 拆成多个维度分别取词：「中性色温 + 大地色」→ 色温取 `neutral color temperature, accurate white balance` + 调性取「大地色、赤陶与橄榄绿、自然」。
   - 数值输入 → 按 `references/camera-guide.md` 的换算表转成摄影语言（如「俯角 30°」→「相机略高于台面、向下俯角约 30 度」）。
3. **映射后必须回读一句**「你输入的是 X，我按 Y 档处理」，让用户有机会纠正。
4. **只有真的无法归类时**（自造材质、具体品牌色号、真实人物指定）才追问一次，并同时给出 2–3 个最接近的档位让用户挑。
5. **提示词里要写展开后的场景描述，不要只写档位名**（如写「奶油白与奶咖、低饱和」而不是只写「奶茶色」）；档位名只是快捷入口。

---

## 一、构图 · 产品位（本技能的第一性原理）

电商场景图**不是风景照，是给产品让位的空镜**。

### 铁律

1. **画面中心永远是「产品位」**：中心区域必须留出一块**干净、不被遮挡、不被切断**的空地，默认是画面中心一块**连续的空区**（约占画面宽高的 40%–55%）。
2. **产品位不能有东西压着**：没有道具、没有花枝、没有纹理断裂、没有强阴影盖在正中间。
3. **产品位的地面必须完整**：地平线不穿过产品位，地面纹理在产品位里连续可读（后期 P 产品才有落地的实感）。
4. **焦点落在产品位**：提示词必须写 `focus locked on the center product zone, it is the sharpest area in the frame`。**否则模型会把焦点给前景道具或背景**——这是最常见的翻车。
5. **默认只出空镜**：画面里**不出现产品本身**。用户要「带产品」时，明确告诉他要走参考图路线（`references/prompt-templates.md` 的 Product Lock），不要靠文字让模型凭空编一个产品。

### 产品位档位（卡片用这 4 个）

| 档位 | 产品位在画面哪 | 提示词（英文术语，落笔翻译成中文） | 适用 |
|---|---|---|---|
| 正中留白 | 正中心一大块空地 | `empty product zone dead center, occupying about 50% of the frame` | 默认；主图、详情页头图 |
| 偏下留白 | 中心偏下，上方多留环境 | `empty product zone in the lower center, generous headroom above` | 有背景墙 / 窗户 / 吊挂元素的场景 |
| 偏左留白 | 左中一块空地，右侧放道具 | `empty product zone on the left third, props arranged on the right` | 文案要压在右边、横向 banner |
| 偏右留白 | 右中一块空地，左侧放道具 | `empty product zone on the right third, props arranged on the left` | 文案压在左边、横向 banner |

### 留白比例档位

| 档位 | 产品位占画面 | 提示词（英文术语，落笔翻译成中文） |
|---|---|---|
| 宽松（默认） | 约 50% | `the product zone occupies about half of the frame, airy and uncluttered` |
| 紧凑 | 约 35% | `the product zone is about a third of the frame, tight editorial crop` |
| 大留白 | 约 65% | `the product zone dominates the center, minimal surrounding props` |

> **禁忌**：不要在提示词里写「空产品位」以外的模糊说法（如 `space for product`），模型会无视。必须写 `empty`、`unobstructed`、`clean`。

---

## 二、机位与焦距（详见 `references/camera-guide.md`）

焦距档位（连续：广角 → 长焦）：

| 档位 | 提示词关键词 | 透视效果 |
|---|---|---|
| 24mm 广角 | `24mm wide angle lens, strong perspective, deep scene, slightly exaggerated depth` | 空间感强、边缘易变形 |
| 35mm 环境 | `35mm lens, natural environmental perspective, mild depth` | 产品 + 环境兼顾 |
| 50mm 标准 | `50mm lens, natural human-eye perspective, minimal distortion` | 默认；最不失真 |
| 85mm 中长焦 | `85mm short telephoto, compressed background, shallow depth of field, creamy bokeh` | 背景压缩、虚化好 |
| 100mm 微距 | `100mm macro lens, extreme close-up, razor-thin depth of field, surface texture visible` | 特写质感 |

相机高度档位：

| 档位 | 提示词关键词 |
|---|---|
| 桌面级（低） | `camera at tabletop height, very low viewpoint near the surface` |
| 产品级（中，默认） | `camera at product height, slightly above the surface, natural eye-level of the object` |
| 人眼级（高） | `camera at standing eye level, looking down at the scene` |
| 俯拍（顶视） | `camera directly overhead, top-down flat lay view` |

> **高度与焦距要一起写**，只写高度模型会自行发挥。

---

## 三、地面材质

| 档位 | 提示词（英文术语，落笔翻译成中文） | 备注 |
|---|---|---|
| 纯色地板（默认） | `seamless solid color floor, matte finish, no pattern` | 最百搭；颜色由色调维度定 |
| 木地板 | `natural oak wood floor, visible grain, matte finish, warm tone` | 温馨、家居 |
| 大理石 | `polished white marble surface with soft grey veining, subtle reflection` | 高端、美妆 |
| 水泥 / 微水泥 | `raw concrete surface, fine matte texture, industrial` | 极简、潮牌 |
| 短绒地毯 | `short-pile wool rug, soft even texture, no pattern` | 温馨、母婴 |
| 长绒 / 毛绒地毯 | `fluffy long-pile rug, soft fibers, gentle shadows` | 高级感、秋冬 |
| 亚克力 / 亮面台 | `glossy acrylic surface with soft mirror reflection of the scene` | 数码、科技 |
| 布料 / 亚麻 | `natural linen cloth draped on the surface, soft folds` | 生活、手作 |
| 石材台面 | `rough natural stone slab, matte mineral texture` | 户外、男士 |
| 水磨石 | `terrazzo surface with fine speckled chips, matte` | 年轻、文创 |

> **地毯类必写** `no pattern, no logo`，否则模型会织出花纹抢戏。

---

## 四、环境与背景

| 档位 | 提示词（英文术语，落笔翻译成中文） |
|---|---|
| 无缝纯色背景纸（默认） | `seamless solid color backdrop, no seam line, even tone` |
| 纯色墙面 | `plain painted wall, matte, subtle falloff` |
| 拱门 / 几何墙洞 | `architectural arch opening in a plaster wall, soft curved shadow` |
| 窗帘 / 柔纱 | `sheer curtain diffusing daylight, soft fabric folds` |
| 窗外虚化 | `large window with softly blurred outdoor greenery beyond` |
| 城市虚化夜景 | `blurred city night lights in the distance, bokeh` |
| 纯黑 / 纯白影棚 | `seamless studio cyc wall, even lighting, no visible corners` |
| 自然户外 | `outdoor natural setting, soft greenery bokeh` |

---

## 五、色调与色温（连续滑杆）

### 色温档位

| 档位 | 提示词（英文术语，落笔翻译成中文） | 色温参考 |
|---|---|---|
| 极暖 | `very warm color temperature, golden amber cast` | 约 2800–3200K |
| 暖 | `warm color temperature, soft golden light` | 约 3500–4000K |
| 中性 | `neutral color temperature, accurate white balance` | 约 5000–5500K |
| 冷 | `cool color temperature, clean bluish daylight` | 约 6000–7000K |
| 极冷 | `very cool color temperature, icy blue cast` | 约 8000K+ |

### 调性档位

| 档位 | 提示词（英文术语，落笔翻译成中文） |
|---|---|
| 奶油白 / 奶咖 | `creamy off-white and latte beige palette, soft and airy` |
| 米杏暖调 | `beige and warm sand palette, cozy` |
| 莫兰迪灰调 | `muted morandi grey palette, low saturation, elegant` |
| 大地色 | `earth tones, terracotta and olive, natural` |
| 黑白灰极简 | `monochrome black white grey palette, high contrast` |
| 高饱和撞色 | `vivid saturated color blocking, bold contrast` |
| 粉调少女 | `soft pink and blush palette, delicate` |
| 冷调科技蓝 | `cool blue and steel grey palette, clean tech` |

> **色调与色温是两回事**：色调决定画面里有哪些颜色，色温决定这些颜色偏黄还是偏蓝。两个都要写进提示词。

---

## 六、时段与光照

| 档位 | 提示词（英文术语，落笔翻译成中文） | 光位建议 |
|---|---|---|
| 清晨 | `early morning light, soft long shadows, fresh cool-warm mix` | 侧逆光 |
| 正午 | `bright midday light, crisp short shadows, high contrast` | 顶光 |
| 午后 | `warm afternoon light, medium shadows` | 侧光 |
| 黄金时刻 | `golden hour sunlight, warm low-angle glow, long soft shadows` | 侧逆光 |
| 蓝调时刻 | `blue hour ambient light, deep blue sky, minimal shadows` | 环境光 |
| 夜晚 · 暖灯 | `night scene lit by warm practical lamps, cozy pools of light` | 点光源 |
| 夜晚 · 霓虹 | `night scene with neon accent lighting, colored glow, wet reflections` | 多色点光 |
| 棚拍柔光 | `professional studio softbox lighting, even wrap-around light, controlled shadows` | 正前 + 顶 |
| 棚拍硬光 | `studio hard light, defined crisp shadow edges, high contrast` | 单侧硬光 |

### 光位档位（与时段叠加使用）

| 档位 | 提示词（英文术语，落笔翻译成中文） |
|---|---|
| 左前 45° | `key light from front-left at 45 degrees` |
| 右前 45° | `key light from front-right at 45 degrees` |
| 正前 | `flat frontal lighting, minimal shadow` |
| 顶光 | `overhead lighting, shadow falling directly below` |
| 逆光 / 侧逆 | `backlight / rim light, glowing edge, soft flare` |
| 窗光 | `soft directional window light from the side` |

> **光位决定阴影方向**，阴影必须落在**产品位之外或产品位边缘**，不能整块盖在产品位正中——提示词里写 `shadows fall outside the center product zone`。

---

## 七、风格档位（极简 ⇄ 温馨，连续）

| 档位 | 提示词（英文术语，落笔翻译成中文） |
|---|---|
| 极简（左端） | `minimalist composition, very few props, negative space, clean geometry` |
| 现代简约 | `modern minimal styling, one or two sculptural props, restrained palette` |
| 生活感 | `lived-in lifestyle styling, natural everyday objects, casual arrangement` |
| 温馨（中偏右） | `cozy warm styling, layered textiles, soft textures, homely` |
| 精致仪式感 | `refined editorial styling, curated props, deliberate symmetry, premium` |
| 复古怀旧 | `vintage retro styling, aged wood, film-like warm tones, nostalgic props` |
| 自然侘寂 | `wabi-sabi natural styling, raw materials, imperfect organic shapes` |
| 潮流年轻 | `trendy youthful styling, bold graphic props, playful color pops` |

> 卡片只放 4 格 → 放**极简 / 现代简约 / 生活感 / 温馨**这四档（用户需求里点了名的两端 + 中间两档），其余 4 档写进 `hint` 让用户直接说。

---

## 八、道具（按风格配，不单独发卡）

**默认给 2–4 件，且全部放在产品位之外**。用户没说 → 由 Agent 按风格档位选，并在方案里列出来让用户核对。

| 风格 | 道具池 |
|---|---|
| 极简 | 几何石膏块、单支干花、亚克力方柱、单块石材 |
| 现代简约 | 陶瓷花瓶、书本堆叠、金属托盘、香薰 |
| 生活感 | 玻璃杯、棉麻布、木勺、绿植小盆栽 |
| 温馨 | 针织毛毯、蜡烛、木质托盘、干花束 |
| 精致仪式感 | 大理石托盘、丝带、玻璃罩、香槟杯 |
| 复古怀旧 | 旧书、黄铜器皿、胶卷相机、藤编篮 |
| 自然侘寂 | 原木桩、干枝、粗陶罐、天然石块 |
| 潮流年轻 | 亚克力板、彩色几何道具、充气气球、贴纸墙 |

**道具铁律**：

- 道具**不许压在产品位上**，提示词写 `all props placed outside the center product zone`。
- 道具**不许比产品位更抢焦**，提示词写 `props are secondary, slightly out of focus`。
- 道具**不许出现品牌 logo / 文字**，提示词写 `no logos, no text, no brand marks on props`。

---

## 九、人物（连续档位）

### 是否带人物

| 档位 | 提示词（英文术语，落笔翻译成中文） |
|---|---|
| 不带人物（默认） | `no people, empty scene, product zone only` |
| 局部入镜（手 / 脚） | `only a hand entering the frame, rest of the body out of frame` |
| 虚化背景人物 | `a person in the background, heavily blurred, not identifiable` |
| 人物持物入镜 | `a person holding the product, face out of frame or cropped` |

### 人物属性档位（选了带人物才问）

| 维度 | 档位与提示词 |
|---|---|
| 性别 | 女 `female` / 男 `male` / 不限 `gender-neutral, androgynous` |
| 年龄段 | 儿童 `child` / 青年 `young adult, 20s` / 中年 `middle-aged, 40s` / 老年 `senior` |
| 人种 | 东亚 `East Asian` / 欧美白人 `Caucasian` / 非裔 `Black` / 拉丁 `Latina/Latino` / 南亚 `South Asian` / 不限 `diverse` |
| 露脸 | 不露脸 `face not visible, cropped or turned away` / 侧脸 `profile view, partially visible` / 露脸 `face visible, natural expression` |
| 穿着 | 简约中性色 `simple neutral clothing` / 居家休闲 `casual loungewear` / 通勤 `smart casual` / 与产品同色系 `outfit matching the product palette` |

**人物铁律**：

- 人物**永远不能比产品位抢焦**：`the person is secondary and softly out of focus`。
- 露脸时必须写 `natural skin texture, no plastic skin, no over-retouching`，否则出来是蜡像脸。
- 人物的**手**最容易穿帮：写 `anatomically correct hands, five fingers`。
- 人物**不遮挡产品位**：`the person never overlaps the center product zone`。

---

## 十、输出比例（按用途定）

| 用途 | 比例 | 说明 |
|---|---|---|
| 主图 | `1:1` | 方图，平台主图标准 |
| 详情页 | `3:4` 或 `9:16` | 竖版长图，手机端 |
| 店铺首页 / banner | `16:9` | 横版 |
| 手机开屏 / 短视频封面 | `9:16` | 全屏竖版 |
| 海报 | `2:3` | 竖版印刷感 |

> 本技能**不强制**比例（不同于图标技能）。用户没说 → 按用途推：主图 `1:1`、详情页 `3:4`、banner `16:9`，并在汇总里写明「按用途推的，要改直接说」。
