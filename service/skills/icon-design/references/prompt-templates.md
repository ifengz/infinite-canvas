# 图标提示词模板

本文件是「图标设计技能」的提示词工厂。**所有提示词都必须按这里的骨架写**，不要临场发挥。

图标提示词与普通出图提示词最大的区别：**图标是约束驱动的，不是氛围驱动的。** 每一条约束（背景、用色、线宽、留白、禁止项）都必须显式写出来，模型不会自己遵守。

---

## 一、骨架公式（七段，缺一不可）

```
[1 主体] + [2 风格] + [3 几何规则] + [4 用色] + [5 构图与留白] + [6 背景] + [7 禁止项]
```

| 段 | 写什么 | 示例 |
|---|---|---|
| 1 主体 | 一个具体名词，可带 1 个限定 | `a coffee cup`、`a shopping cart`、`a cloud with an upload arrow` |
| 2 风格 | 风格名 + 该风格的硬特征（查 `references/icon-styles.md`） | `minimal line icon, outline only, no fill` |
| 3 几何规则 | 线宽 / 圆角 / 端点 / 视角 / 网格 | `uniform 8px stroke weight, rounded caps and joins, built on a circular grid` |
| 4 用色 | 单色或拼色 + **色值** | `single color pure black #000000` / `3 flat colors: red #E63946, navy #1D3557, white #FFFFFF` |
| 5 构图 | 居中 + 留白比例 + 单图标 | `centered, 15% empty margin on all sides, one single icon only` |
| 6 背景 | **纯白或纯黑 + 色值** | `pure white background #FFFFFF` / `pure black background #000000` |
| 7 禁止项 | 见下方负向词清单 | `no gradient, no shadow, no texture, no text` |

> **顺序不要乱**：先讲主体和风格，再讲约束，最后收禁止项。把禁止项写在最前面会让模型抓不住重点。

---

## 二、四种基础模板

### 模板 A · 单色 · 纯白底（默认）

```
minimal <风格> icon of <主体>, single color pure black #000000, <几何规则>, no fill, centered composition with 15% empty margin, one single icon only, pure white background #FFFFFF, flat vector style, crisp clean edges, high contrast, no gradient, no shadow, no highlight, no texture, no text, no border frame
```

**实例**（极简线性 · 咖啡杯）：

```
minimal line icon of a coffee cup, single color pure black #000000, uniform 8px stroke weight, rounded caps and rounded joins, no fill, centered composition with 15% empty margin, one single icon only, pure white background #FFFFFF, flat vector style, crisp clean edges, high contrast, no gradient, no shadow, no highlight, no texture, no text, no border frame
```

### 模板 B · 单色 · 纯黑底（自动反白）

> 深底 + 单色 → **颜色段改为纯白 `#FFFFFF`**，这是硬规则，不要问用户第二遍。

```
minimal <风格> icon of <主体>, single color pure white #FFFFFF, <几何规则>, no fill, centered composition with 15% empty margin, one single icon only, pure black background #000000, flat vector style, crisp clean edges, high contrast, no gradient, no glow, no texture, no text, no border frame
```

**实例**（实心填充 · 云端上传）：

```
solid glyph icon of a cloud with an upload arrow, single color pure white #FFFFFF, simplified essential silhouette, negative space cutouts for inner detail, centered composition with 15% empty margin, one single icon only, pure black background #000000, flat vector style, crisp clean edges, high contrast, no gradient, no glow, no texture, no text, no border frame
```

### 模板 C · 多色拼色（2–5 色平涂）

```
flat multi-color icon of <主体>, exactly <N> flat colors only (<色名 #色值>, <色名 #色值>, <色名 #色值>), solid color blocks with clean boundaries, <风格特征>, <几何规则>, centered composition with 15% empty margin, one single icon only, pure <白/黑> background #<FFFFFF/000000>, flat vector illustration, crisp edges, no gradient, no shading, no lighting, no transparency, no shadow, no texture, no text, no border frame
```

**实例**（几何构成 · 火箭 · 3 色 · 纯白底）：

```
flat multi-color icon of a rocket, exactly 3 flat colors only (red #E63946, navy #1D3557, white #FFFFFF), solid color blocks with clean boundaries, constructed from basic geometric shapes, hard edges with uniform corner radius, centered composition with 15% empty margin, one single icon only, pure white background #FFFFFF, flat vector illustration, crisp edges, no gradient, no shading, no lighting, no transparency, no shadow, no texture, no text, no border frame
```

**配色约定**（用户没给品牌色时按语义配，并在方案里写出色值）：

| 主体语义 | 建议色组（纯色块） |
|---|---|
| 咖啡 / 烘焙 / 复古 | 棕 `#6F4E37` + 米 `#F2E3C6` + 深棕 `#3E2723` |
| 科技 / 数据 / 云 | 蓝 `#1D3557` + 亮蓝 `#457B9D` + 白 `#FFFFFF` |
| 生鲜 / 健康 / 环保 | 绿 `#2A9D8F` + 浅绿 `#A8DADC` + 白 `#FFFFFF` |
| 促销 / 警示 / 食品 | 红 `#E63946` + 黄 `#FFB703` + 白 `#FFFFFF` |
| 美妆 / 母婴 / 温柔 | 粉 `#F4A6B8` + 米 `#FFF1E6` + 深灰 `#4A4A4A` |
| 金融 / 商务 / 稳重 | 深蓝 `#14213D` + 金 `#D4A017` + 白 `#FFFFFF` |

> **注意**：色组里若含纯白 `#FFFFFF` 而背景也是纯白，白色块会消失——白底时把白色块换成浅灰以外的**明确色块**（如米色 / 浅蓝），或把背景改成纯黑。黑底同理。

### 模板 D · App 图标（带圆角方形底衬）

App 图标需要底衬时，底衬**属于图标本体**，不算背景：

```
app icon of <主体>, rounded square base plate in <纯黑 #000000 / 纯白 #FFFFFF>, <主体> drawn in <反色 / 多色>, <风格特征>, centered with even padding inside the plate, pure <反色> background #<FFFFFF/000000>, flat vector, crisp edges, no gradient, no shadow, no gloss, no texture, no text
```

**底衬铁律**：底衬颜色必须与画布背景**反色**（白底 → 黑底衬，黑底 → 白底衬），否则底衬和背景同色就看不见了。多色模式下底衬若用彩色，它**计入 5 色上限**。

---

## 三、成套图标：锁定段 + 变量段

做一套 N 个图标时，**风格骨架必须一字不差地复制到每一个提示词里**，只替换主体。这是成套图标不跑偏的唯一办法。

### 锁定段（STYLE LOCK，每个图标都带）

```
STYLE LOCK: <风格名> icon set, <单色 纯黑 #000000 / 多色 N 色 具体色值>, <统一线宽>, <统一圆角与端点>, <统一视角>, <统一细节密度>, centered with 15% empty margin, pure <白/黑> background #<FFFFFF/000000>, flat vector, crisp edges, no gradient, no shadow, no texture, no text
```

### 变量段（SUBJECT，逐个替换）

```
SUBJECT: <该图标的主体>
```

### 成套实例（4 个 · 极简线性 · 纯黑单色 · 纯白底）

```
STYLE LOCK: minimal line icon set, single color pure black #000000, uniform 8px stroke weight, rounded caps and rounded joins, no fill, geometric simplified shapes with equal visual weight, centered with 15% empty margin, pure white background #FFFFFF, flat vector, crisp edges, no gradient, no shadow, no texture, no text
SUBJECT: a coffee cup
```

把 `SUBJECT` 依次换成 `a shopping cart` / `a gift box` / `a credit card`，其余**一字不改**。

### 成套一致性检查表（生成后逐个核对）

| 检查项 | 合格标准 |
|---|---|
| 线宽 / 块面厚度 | 目视一致，无明显粗细差 |
| 圆角与端点 | 统一圆头圆角，无混用 |
| 视角 | 全部正视，或全部等距，不混 |
| 视觉重量 | 各图标墨量相当，没有一个大一个小 |
| 留白 | 四周留白目视一致 |
| 背景纯度 | 全部纯白或全部纯黑，无色差与暗角 |
| 色数 | 单色模式每张都只有 1 色；多色模式每张色数一致 |

**发现跑偏**：指出**具体是哪一项不一致**（如「第 3 张的线宽明显粗于其余三张」），给出修正后的完整提示词，再问用户是否重出（重出要**再次确认费用**）。

---

## 四、负向词清单（禁止项）

按模式取用，**不要一股脑全塞**，只写与本图风险相关的。

**通用禁止（几乎每张都要）**

```
no gradient, no shadow, no drop shadow, no inner shadow, no highlight, no glow, no bevel, no emboss, no texture, no paper texture, no noise, no grain, no vignette, no text, no letters, no numbers, no watermark, no signature, no border frame, no multiple icons, no icon grid
```

**背景相关（高优先级）**

```
no gradient background, no gray background, no off-white background, no beige background, no colored background, no transparent background, no checkered background, no scene background, no mockup, no hand holding the icon
```

**质感 / 风格越界**

```
no 3D render, no clay, no plastic, no glass, no metal, no reflection, no photorealistic, no photo, no watercolor, no oil paint, no brush texture, no sketch shading, no isometric lighting
```

**多色模式追加**

```
no more than <N> colors, no color blending, no color gradient between shapes, no semi-transparent overlap
```

**单色模式追加**

```
single color only, no grayscale, no tonal variation, no second color, no duotone
```

---

## 五、参数建议

| 参数 | 建议值 | 理由 |
|---|---|---|
| `aspectRatio` | **`1:1`**（强制） | 图标必须是正方形；覆盖「默认自动比例技能」的 `auto` |
| `resolution` | `2K` 优先，试稿用 `1K` | 图标边缘要锐利，2K 更耐放大 |
| `quality` | `high` | 边缘与色块边界更干净 |
| `count` | `1` | 一个图标一个节点；`count` 只会出同图多张，不能凑成套 |

## 六、按服务商微调

- **英文关键词对多数模型更稳**：上面的模板就是英文骨架，直接用。
- **中文语境的模型**：可保留主体与风格的中文描述，但**色值、`no gradient` / `no shadow` 这类禁止项仍建议保留英文**——否定词用英文更不容易被忽略。
- **ComfyUI 工作流**：若工作流里已经写死了背景或风格，提示词**只写主体与差异部分**，避免与工作流打架；此时把背景与用色约束交给工作流，并在汇总里说明。
- **不要在同一次成套任务里换服务商或模型**——换模型等于换画风，一套图标会散。
