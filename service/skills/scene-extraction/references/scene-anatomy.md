# 场景拆解字典（骨 / 脏 / 皮）

本文件是拆解参考图时的**查表工具**。三件事：**哪些是骨（不能动）、哪些是脏（必须顶替掉）、哪些是皮（必须换）**。

拆解时的铁律：**每一项都要落到原图的原文**（"左墙一扇 1.4m 宽的推拉窗"而不是"有窗户"），因为提示词只能传递你写清楚的东西。

---

## 一、拿不准时怎么判

三个问题，依次问：

1. **动了它，观众会不会觉得"这是另一个空间"？** → 会 = 骨。不会 = 继续问。
2. **它是"能读出信息"的吗？**（字、牌子、图标、产品）→ 是 = 脏（必须删掉；**产品位留空**，其余顶替）。
3. **它只是"表面与陈设"吗？**（颜色、材质、款式、摆件）→ 是 = 皮。

**误判代价**：
- 骨当皮 → 空间变形，相机一致性崩（最常见）
- 皮当骨 → 出来就是原图加了滤镜（第二常见）
- 脏当皮 → 字和 logo 全留着，等于没做

---

## 二、骨（锁死层）

### 2.1 相机层（见 `camera-lock.md`）

机位高度、俯仰角、焦距与透视、地平线百分比、消失点位置与类型、画面比例、裁切边界、景深档位与焦点平面、畸变特征。

### 2.2 结构层

| 项 | 要读出的信息 | 提示词写法 |
|---|---|---|
| 墙体与开间 | 几面墙可见、进深感、房间宽窄 | `a <shape> room with two visible walls` |
| 门洞 | 位置、数量、高度、是否拱形、有没有门 | `a doorway on the back wall, 2.1m high, open` |
| 窗 | 位置、数量、宽度、是否落地、窗台高 | `a wide window on the left wall, sill at 90cm` |
| 层高与吊顶线 | 吊顶线在画面的百分比高度 | `ceiling line at about 15% from the top` |
| 墙裙线 / 护墙板线 | 高度（cm） | `wainscot line at about 90cm, unchanged` |
| 踢脚线 | 高度、是否连续 | `skirting line at 10cm, unchanged` |
| **材质分界线** | 墙面上有几条分界、各自高度 | `all material boundaries at their original heights` |
| 梁 / 柱 / 烟道 | 位置与体量 | `a structural beam across the ceiling` |
| 家具体块 | 体量、占位（九宫格）、谁挡住谁 | 位置**可动**（一律重布），但产品留空区不许侵占 |
| 人体占位 | 包围盒位置与大小（见第五节） | `the person occupies the left third, 70% of frame height` |

### 2.3 半骨（位置锁死、款式可换）

这类东西容易搞错：**它们必须待在原处，但可以换样子**。

| 项 | 锁 | 可换 |
|---|---|---|
| 开关 / 插座 / 面板 | 位置、数量 | 面板款式与颜色 |
| 烟感 / 射灯 / 出风口 | 位置 | 外形 |
| 窗帘盒 / 罗马杆 | 位置与长度 | 材质与款式 |
| 门把手 / 合页 | 位置 | 款式 |
| 灯具位置 | 挂点位置与高度 | 灯具形态（吊灯/吸顶/壁灯可换，但**挂点不动**） |
| 画框位置 | 挂点位置与尺寸 | 画的内容与画框材质 |

> 铁律：**半骨只换"造型与材质"，不换"坐标"。** 把吊灯从中间挪到角落，就是动了骨。

---

## 三、脏（删除层：抹掉 + 顶替 + 补全）

### 3.1 通用三步

1. **抹掉**：`no <元素>` 前置写进 REMOVE 段。
2. **顶替**：说明那个位置**变成什么**（纯材质 / 同类但无品牌的道具 / 空台面）。
3. **补全**：被它遮住的背景要自然补上——`complete the occluded background naturally with matching material and lighting`。

只做第一步 = 留空洞；模型会自己编一个东西填进去，往往比原来更像广告。

### 3.2 逐类顶替表

| 脏元素 | 识别特征 | 顶替成什么 | 提示词 |
|---|---|---|---|
| **招牌 / 门头** | 店铺门楣、灯箱、立牌 | 无字材质表皮（木饰面/微水泥/金属拉丝/布幔） | `the signboard is left blank with subtle <material> texture, no letters at all` |
| **墙面文字 / 海报** | 标语、slogan、装饰字、贴字 | 纯色墙面 / 装饰画 / 织物挂饰 | `the wall is plain <material>, the poster replaced by an abstract framed artwork with no text` |
| **产品本体** | 广告主体、脱底的产品、堆头、样品 | **一律留空**：只保留它下面的承接面，不放任何替代物（用户后期自己合产品） | `keep the cleared product area completely empty, only the bare surface remains, do not place any object, prop, decor or substitute product in it` |
| **包装 / 标签 / 价签** | 盒、瓶、吊牌、价格牌 | 素面包装 / 纯色卡纸 / 直接去掉 | `plain unbranded packaging, no label, no barcode, no price tag` |
| **促销图标 / 卖点图标** | 圆形、盾形、箭头、参数小图标 | 完全去掉（不顶替） | `no icons, no badges, no graphic elements overlaid on the scene` |
| **品牌 logo / 标识** | 衣物、器皿、家具上的小标 | 去掉或换成抽象纹理 | `no logos, no brand marks, no lettering on any object` |
| **水印 / 署名** | 角落、居中半透明文字 | 完全去掉 | `no watermark, no signature, no overlay text` |
| **二维码 / 条码** | 黑白格、竖条 | 完全去掉 | `no QR code, no barcode` |
| **屏幕 / UI** | 手机、显示器、平板的界面 | 抽象肌理 / 关闭状态 | `screens show abstract blurred texture, no icons, no UI, no readable content` |
| **贴纸 / 地贴 / 横幅** | 地面引导贴、易拉宝、挂旗 | 完全去掉，地面材质补全 | `no floor stickers, no banners, no roll-up displays` |
| **模特身上的品牌** | T 恤字、帽标、包标 | 换成同版型无字服装 | `plain unbranded garments, no printed text on clothing` |
| **可识别真人与明星** | 明确的脸 | 换人（见第五节） | `a completely different person` |
| **倒影里的脏** | 镜面、亮面地砖、玻璃柜、金属 | 倒影里也不许有字与 logo | `no text or logos reflected in mirrors, glass or glossy surfaces` |
| **字幕 / 黑边**（影视截图） | 底部字幕、左右黑边 | 去掉字幕，画面延展填满 | `no subtitles, no letterbox bars, full-frame image` |

### 3.3 禁止项全集（REMOVE 段直接抄）

```
no text of any kind, no letters, no numbers, no symbols, no signage text, no fake text, no gibberish lettering,
no logos, no brand marks, no trademarks, no watermark, no signature, no price tag, no barcode, no QR code,
no UI elements, no icons, no badges, no stickers, no banners, no subtitles,
no product of any kind, no packaging, no promotional props,
no text or logos reflected in mirrors, glass or glossy surfaces.
```

> **`no fake text` 与 `no gibberish lettering` 必须写**。模型在招牌上长字不是因为它想画字，是因为它认为"招牌上应该有字"。这两句是唯一能压住它的写法。

---

## 四、皮（放开层：必须换）

### 4.1 色调家族（选一个，写英文原词）

| 档位 | 色温 | 英文关键词 |
|---|---|---|
| 暖木奶油 | 3000–3400K | `warm color temperature, warm oak and creamy off-white palette, soft honey tones` |
| 米杏中性 | 4200–4800K | `neutral color temperature, beige and greige palette, soft natural light` |
| 冷灰莫兰迪 | 5400–5800K | `cool color temperature, muted morandi grey and sage palette, desaturated` |
| 大地侘寂 | 3400–3800K | `warm earth tones, clay terracotta sand palette, textured plaster surfaces` |
| 黑白灰极简 | 4800–5200K | `neutral color temperature, pure black white and grey palette, high contrast minimal` |
| 高饱和撞色 | 5200–5600K | `saturated bold color blocking, high chroma palette` |
| 复古胶片 | 2800–3200K | `warm vintage film tones, brown mustard and burnt orange palette, slightly faded` |
| 冷调科技蓝 | 6200–6800K | `cool color temperature, blue grey and matte metal palette, clean technical` |
| 粉调柔和 | 3800–4200K | `soft warm color temperature, powder pink and blush palette` |
| 森林绿系 | 4800–5200K | `deep forest green and walnut palette, natural materials` |

> **铁律**：色温与调性**两个都要写**。只写调性，模型会跑偏成一个"氛围差不多的色"。

### 4.2 墙面

乳胶漆 `matte latex paint` / 微水泥 `seamless microcement` / 艺术涂料 `limewash finish with subtle mottling` / 木饰面 `wood veneer paneling` / 护墙板 `painted wood wainscot paneling` / 石膏线与角花 `gypsum molding and cornice` / 瓷砖 `glazed ceramic tile` / 文化砖 `exposed brick` / 石材 `stone slab facing` / 软包 `upholstered wall panel` / 裸露混凝土 `raw concrete` / 玻璃与镜面 `glass and mirror panels` / 编织藤面 `woven rattan panel`

### 4.3 地面

浅色木地板 `light oak plank floor` / 深色木地板 `dark walnut plank floor` / 鱼骨拼 `herringbone parquet` / 人字拼 `chevron parquet` / 哑光石材 `matte grey stone slab` / 大理石 `white marble with grey veining` / 微水泥 `seamless microcement floor` / 水磨石 `terrazzo with fine aggregate` / 纯色地砖 `monochrome matte tile` / 短绒地毯 `short pile rug` / 长绒地毯 `plush shaggy rug` / 黄麻地毯 `jute rug` / 镜面地砖 `polished reflective tile`（**注意：镜面会倒影，必须加倒影禁止项**）

### 4.4 装修造型

吊顶：`flat ceiling` / `stepped tray ceiling` / `exposed timber beams` / `gypsum cornice` / `wood slat ceiling` / `arched ceiling`
门洞：`square opening` / `arched doorway` / `framed door casing` / `sliding glass partition`
窗饰：`sheer linen curtains` / `wooden venetian blinds` / `roman shades` / `no curtains, bare window` / `floor-to-ceiling glazing`
柜体：`handleless flat-panel cabinets` / `shaker style framed cabinets` / `open shelving`
隔断：`glass partition` / `rattan screen` / `open arch` / `no partition`

### 4.5 家具款式（品类锁死，只换造型与风格）

**用户要的是「同一间屋子换装修」，不是换房型。所以：品类不动，造型与材质全换。**

风格词（决定选哪种家具）：现代简约 `clean-lined modern furniture` / 中古 `mid-century modern with tapered legs` / 侘寂 `raw wood and stone, irregular organic shapes` / 法式 `carved legs, curved silhouettes, tufted details` / 工业 `blackened steel and distressed leather` / 日式 `low profile wooden furniture, tatami tones` / 北欧 `light wood, wool textures, simple silhouettes` / 意式轻奢 `sleek lacquered surfaces, metal accents`

> **风格词不等于造型。** 只给"现代简约"，模型会去参考图里找那件沙发，然后把材质换个色——出来还是同一件。造型必须另写具名形态（轮廓 + 支腿/底座 + 座高或靠背，至少三个特征）。

**唯一档位：同品类换款（没有别的档）。**

| 做什么 | 含义 | 结果 |
|---|---|---|
| **同品类，换另一款** | 沙发还是沙发、边柜还是边柜，但轮廓 / 扶手 / 腿型 / 坐高 / 靠背比例 / 材质 / 五金全部不同 | 一眼能看出是另一件家具；必须写具名形态 |

- **品类是场景功能，不是造型**：把沙发换成单人椅组，餐厅就变成客厅了——这不是用户要的。**换品类必须先问用户**，不擅自做。
- **只换材质颜色**是明确的失败形态（"同一个沙发换个色"），不作为档位存在。

> **为什么"位置全开"也压不住相似度**：参考图直连时，模型对家具轮廓的先验是全图最强的，比色调和材质都难改。位置自由只解决"摆在哪"，不解决"长得像不像"。要改长相，只能靠具名形态 + "换成同品类另一款" + 反照抄负面词三件一起上。

### 4.6 软装清单（挑 3–6 件，按新风格重布）

装饰画 `abstract framed artwork` / 挂镜 `round wall mirror` / 落地灯 `floor lamp with fabric shade` / 吊灯 `pendant light` / 台灯 `table lamp` / 绿植 `potted olive tree` `monstera` `dried branches in a vase` / 织物 `linen throw` `wool blanket in a basket` / 摆件 `ceramic vessels` `stone sculpture` / 地毯 `area rug` / 香氛 `scented candle` / 书刊 `stack of books` / 托盘 `wooden tray`

> **软装一律按「新风格重布」执行**（没有档位可选）：
> - 位置自由、**数量可增可减**（三件变两件、变五件都行）、品类不变，只保住墙地分界、门窗洞、层高与吊顶线。相当于把软装当新房间重新陈设。
> - 增减的两条底线：新增的家具与装饰不许挡住门窗洞、吊顶线与主要结构线；产品留空区里不许放任何东西。
> - 但**软装的品类也不许跨出场景功能**：客厅还是客厅的软装，不要把绿植换成雕像、把装饰画换成电视。
> - 用户如果明确说"位置别动，只换款"，就照他说的原位换款——**这是用户的例外，不是默认**。
>
> **只有一处不可让：产品留空区。** 家具摆放、装饰陈设都不许挪进这块区域、不许在里面放任何东西——它是留给用户后期合成产品的。

### 4.7 光照

**这一节要拆成两层：时段是骨（锁死），光照表现是皮（可改）。**

**时段（锁死，绝不许改）**——只看画面证据，判断后写进 `KEEP` 段：

| 时段 | 画面证据 | 提示词 |
|---|---|---|
| 白天 · 自然光 | 窗外亮、窗光为主、阴影偏冷、室内靠窗更亮 | `daytime, bright daylight coming through the window` |
| 白天 · 阴天漫射 | 无硬阴影、明暗过渡柔、天花板发灰 | `overcast daylight, soft shadowless illumination` |
| 黄昏 | 低色温侧光、长阴影、天空有暖色梯度 | `late afternoon golden light, long soft shadows` |
| 夜晚 · 人工光 | 窗外黑或城市灯、室内灯为主、局部明暗 | `night-time interior lit by warm artificial light, dark or city-lit windows` |
| 混光 | 白天窗光 + 室内灯同时存在 | `mixed daylight and interior artificial light` |

**光照表现（可改）**——光位、色温冷暖、明暗对比、光源类型、装饰性光斑：

光位：`light from the left window` / `backlit from behind the window` / `light from front-left 45 degrees` / `overhead soft light` / `soft rim light from the right`

类型：`natural daylight only` / `mixed daylight and warm interior lamps` / `studio softbox lighting` / `hard directional sunlight` / `soft diffused light, minimal shadows`

> **铁律一（时段）**：静物与室内场景里，**时段是骨不是皮**。白天改夜晚（或反之），阴影方向、阴影长度、窗外亮度三处会同时错——相机再准也白搭。**禁止"加一点黄昏氛围光""加点夜晚氛围"这类微调**，那已经是换时段了，只是幅度小一点。原图是阴天平光时，也不许加侧逆光。
>
> **铁律二（光照三件套）**：改光照，**阴影方向、阴影长度、高光位置三件必须一起改**，否则画面会"贴合"得很塑料。若沿用原光位，必须显式写 `keep the same light direction and shadow direction as the reference`。

---

## 五、人物替换

### 5.1 包围盒（Bounding Box）先量出来

拆解时必须读出四个数，写进拆解表并进提示词：

1. **水平位置**：九宫格哪一格，或占画面宽度的百分比区间（如"横向 8%–38%"）
2. **垂直范围**：头顶在画面高度的百分之几、脚在百分之几（如"头顶 12%、脚 88%"）
3. **占画面比例**：约百分之多少的高度
4. **遮挡关系**：挡在什么前面、被什么挡住、有没有被画框裁切（裁在哪）

```
the person occupies the left third of the frame, from about 12% to 88% of the frame height, standing in front of the sofa, the lower body partially cropped by the frame edge
```

### 5.2 三换 / 三锁

| 换（必须） | 锁（必须） |
|---|---|
| 脸与五官、发型、肤色（默认欧美白人） | 站位、包围盒、占画面比例 |
| 服装款式与颜色、配饰、姿势（重心 / 手 / 持物 / 朝向） | 姿态族（站/坐/蹲/倚靠不换） |
| 持物（可换成同类不同款的物件） | 遮挡关系、裁切位置、景深等级 |

### 5.3 人物段模板

```
PERSON: keep the person's position, scale, silhouette bounding box and occlusion exactly as in the reference, the posture category stays the same;
change the body pose within that category: a different weight shift, a different arm position, a different hand gesture, a different head turn;
replace with a completely different person, a Caucasian, <年龄段> <性别>, different face, different hairstyle, completely different clothing in <颜色与款式>, holding <持物或无所持>,
natural skin texture, no plastic skin, no over-retouching, anatomically correct hands, five fingers, the person is not more in focus than the room.
```

### 5.4 人种

默认 **`Caucasian / European`**，不问、不预设其他。

用户明确说了就按他说的换：`East Asian` / `Black / African descent` / `Latina` / `South Asian` / `Middle Eastern` / `mixed ethnicity`。**没说的永远按欧美白人。**

### 5.5 翻车防护

- **姿势要换，但只在包围盒里换**：换重心、换手部动作、换持物、换头朝向都可以；站→坐会让包围盒彻底变化，等于改了构图。用户坚持时，说明"这属于换构图而不是换皮"，让他二选一。
- **露脸必写皮肤约束**，否则蜡像脸。
- **手最容易崩**：持物的人物尤其要写 `anatomically correct hands, five fingers, natural hand pose`。
- **人物不许比场景更清晰**：写 `the person is not more in focus than the room`，否则虚化等级变了。
- **原图无人 → 不加人**。加人 = 换构图重心。

---

## 六、不同原图类型的差异处理

| 原图类型 | 特征 | 处理重点 |
|---|---|---|
| **实拍场景照** | 脏元素少，光影自然，有真实瑕疵 | 主要工作是换皮；保留原有的"不完美"（轻微倾斜、杂物感），别把画面美化成渲染图 |
| **电商合成图** | 产品脱底漂浮、贴纸与卖点文字多、阴影不自然、有白边 | **脏元素最多，强烈建议两段式**；先清洗得到干净底版，再换皮；漂浮产品删掉后地面/台面要自然补全，且该位置保持空置 |
| **3D 渲染图** | 材质均匀、光影过于完美、无噪点 | 换皮时加一点真实感：`subtle surface imperfections, natural light falloff, slight film grain`；否则出来还是渲染味 |
| **影视截图** | 可能有字幕、黑边、运动模糊、色偏 | 字幕与黑边必须删；`no subtitles, no letterbox bars, full-frame image`；色偏要一并校正 |
| **手机 / 屏幕截图** | UI 元素、状态栏、弹窗 | UI 属于脏元素，全部顶替成抽象肌理；比例通常非标准，注意核对 |
| **海报 / 详情页长图** | 多区块拼接、有分割线与色块 | 只能提取其中**单一场景区块**；整张长图不适合本技能（说明并请用户框选区域） |

---

## 七、拆解表模板（阶段 1 直接套用）

```
【相机】机位 xx｜俯仰 xx°｜焦距 xxmm｜地平线 xx%｜透视 单点/两点｜比例 x:x
【时段】白天/夜晚/阴天/黄昏/混光｜证据：<窗外亮度、阴影软硬>
【结构】开间 xx｜门窗 xx｜吊顶线 xx%｜墙裙 xxcm｜踢脚 xxcm｜材质分界 xx 条
【体块】<结构：墙 / 门窗洞 / 吊顶线>｜<家具1> 占位（可动）｜<家具2> 占位（可动）
【脏】招牌 x 处→<顶替>｜文字 x 处→<顶替>｜logo x 处→<顶替>｜倒影 x 处
【产品位】① <产品名>｜<形选框位置 高度%>｜<载体面>｜占画面 x%｜光向｜**留空**
【皮】现状：<色调>
     改造：色调→<新家族>｜墙面→<新材质>｜地面→<新材质>｜软装→<新清单>｜光照→<新方案，不改时段>
【人物】有/无｜人数｜包围盒 xx｜姿态族 xx｜具体姿势 xx｜露脸 是/否｜裁切 是/否｜替换为 <人种+服装+新姿势>
```
