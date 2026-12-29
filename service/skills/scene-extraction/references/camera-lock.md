# 相机与结构锁定指南

本文件回答一件事：**参考图里的「这台相机」怎么变成模型听得懂的提示词，以及锁不住的时候怎么加码。**

模型不理解「等效 35mm」「俯角 18°」这类数字，它只理解**摄影语言**；而它**天生想重新构图**。所以这里分两半：**A 段是"怎么描述"**，**B 段是"怎么锁住"**。两半都要写，只写 A 段等于没锁。

---

## 一、为什么文字锁不住相机（先认清上限）

| 手段 | 能锁住什么 | 锁不住什么 |
|---|---|---|
| 纯文字描述 | 大致的透视感、机位高低、地平线大概位置 | 精确的消失点位置、物体的绝对占位、裁切边界 |
| 参考图直连 | 构图、占位、空间比例、裁切 | 局部细节会被模型"重画"（材质、小物件、文字） |
| 参考图 + 负面构图指令 | 上面两项之和，且明显减少"重新构图" | 极小的漂移（几厘米级的体块位移） |
| ComfyUI 线稿 / 深度控制 | 边缘与深度关系的硬约束 | 语义（它不管你画的是什么） |

**结论：文字是"加锁 + 纠偏"，参考图才是"地基"。两者缺一，技能就只是个画风滤镜。**

必须向用户说清的一句：**做不到像素级一致，只能做到"看不见破绽的一致"，并且必须靠出图后并排校验来兜底。**

---

## 二、焦距 ⇄ 透视换算表

焦距在复刻场景里的唯一作用是**控制透视强度与空间压缩**，不是"拍多远"。

| 焦距 | 透视特征 | 典型空间 | 提示词原文 |
|---|---|---|---|
| 16–20mm | 极强汇聚、边缘严重拉伸、空间被撑大 | 大平层、展厅、超广角室内 | `ultra-wide 18mm lens, strong perspective convergence, walls converging sharply toward the vanishing point, expansive distorted space` |
| 24mm | 强透视、纵深明显、边缘轻微变形 | 客厅、店铺、样板间 | `24mm wide angle lens, strong perspective convergence, deep receding space` |
| 28–35mm | 中等透视、环境交代清楚 | 卧室、餐厅、办公区 | `35mm lens, moderate perspective convergence, natural environmental depth` |
| 50mm | 接近人眼、几乎无畸变 | 通用、人物偏多的场景 | `50mm lens, natural human-eye perspective, minimal distortion` |
| 85mm | 空间压缩、背景被拉近 | 局部特写、人物半身 | `85mm short telephoto, compressed depth, background pulled closer to the subject` |
| 105–135mm | 强压缩、几乎平面化 | 细节、窗景、远景 | `135mm telephoto, strong compression, flattened spatial layers, shallow depth of field` |

### 焦距铁律

1. **广角必写汇聚**：`strong perspective convergence`。不写这句，24mm 会变成"一个拍得比较宽的 50mm"。
2. **长焦必写压缩 + 景深**：`compressed depth` 与 `shallow depth of field` 必须同时出现，只写一个都会失效。
3. **标准焦段反而最危险**：50mm 没有明显特征，模型容易随手给你一个"更舒服的构图"——所以 50mm 档要额外靠负面构图指令压住。
4. **不要写光学黑话**（`f/2.8`、`T-stop`、`等效 35mm 全画幅`），模型会忽略或误读。写"相机语言"，不写"镜头参数表"。
5. **焦距与比例是两件事**：换了比例不等于换了焦距，别用改比例来"凑"视角。

---

## 三、机位高度与俯仰角

### 高度档位（室内场景）

| 档位 | 高度 | 视觉含义 | 提示词 |
|---|---|---|---|
| 地面级 | 0.2–0.4m | 蹲/贴地拍，前景地面主导，家具显高大 | `camera at floor level, very low viewpoint near the ground, floor dominating the foreground` |
| 坐姿级 | 0.9–1.2m | 像坐在沙发上，家具与人平齐 | `camera at seated eye level, about one meter high` |
| 桌面级 | 0.75m | 与台面同高，适合展示台面 | `camera at tabletop height, level with the surface` |
| 人眼级 | 1.5–1.7m | 最常见，站立平视 | `camera at standing eye level, about 1.6 meters high` |
| 高处级 | 2.2–3m | 俯瞰全局、能看清地面布局 | `camera elevated well above eye level, looking down into the space` |
| 顶视 | 天花板 | 平面布局感 | `camera directly overhead, top-down view, no horizon line` |

### 俯仰角档位

| 档位 | 角度 | 提示词 |
|---|---|---|
| 仰视 | −10°～−20° | `slight upward tilt, looking slightly up` |
| 水平 | 0° | `level camera angle, horizon line perfectly horizontal` |
| 微俯 | 10°–20° | `slight downward tilt about 15 degrees` |
| 中俯 | 30°–45° | `camera angled down about 35 degrees` |
| 强俯 | 60°–75° | `steep downward tilt about 70 degrees` |
| 垂直 | 90° | `camera pointing straight down, top-down view` |

### 铁律

1. **高度 + 俯仰 + 焦距三件事必须同时写**，只写一件模型自己编。
2. **室内保持相机水平时，竖线必须垂直**——这是硬特征，必写：
   `all vertical lines stay perfectly vertical, no keystone distortion, no converging verticals`
   这句话能一次性救掉"楼塌了"的画面。
3. **俯仰角改变地平线位置**：同样高度，往下压 30°，地平线会上移。所以**地平线百分比和俯仰角是同一个变量的两种写法，两个都要写，且必须互相自洽**（俯得越狠，地平线越高）。
4. **低机位**要补 `foreground floor extends toward the camera with visible texture`，否则会变成"贴着一条线"。
5. **顶视**要写 `no horizon line`，并改用大景深 + 顶光，不能沿用有地平线的模板。

---

## 四、地平线与消失点的量化写法

### 地平线（室内场景里其实是"相机高度对应的水平线"）

```
horizon line at about 62% of the frame height measured from the bottom
```

- **必须带方向 + 百分比 + 基准**（from the bottom / from the top），只写 `middle` 或 `lower third` 不够。
- 常见取值：平视 45–55%；微俯 55–65%；强俯 65–80%；低机位仰视 30–45%；顶视无地平线。
- **这一步是把"视角一致"从形容词变成数字的唯一办法**，也是同构校验时的核对基准。

### 消失点

| 透视类型 | 识别特征 | 提示词 |
|---|---|---|
| 单点透视 | 所有纵深线汇到一点（正对房间/走廊） | `single-point perspective, the vanishing point sits at about 58% of the frame width, near the horizon line` |
| 两点透视 | 两组线各汇到画外左右（斜看房间） | `two-point perspective, left and right vanishing points lie outside the frame, verticals remain vertical` |
| 三点透视 | 竖线也汇聚（大角度仰俯拍） | `three-point perspective, vertical lines converging upward, strong upward look` |

### 铁律

1. **室内场景优先要求单点或两点透视**，三点透视只出现在大角度仰俯拍；写错类型，空间会整个歪掉。
2. 必须补 `no lens distortion beyond the reference, no fisheye`，否则模型会给你加一点广角畸变。
3. 消失点位置写**画面百分比**，别写"偏左一点"。

---

## 五、负面构图指令全集（必填，分三组）

参考图直连时，模型默认动作就是"重新构图"。下面这段**原样照抄**，不要改写、不要精简：

```
CAMERA LOCK: keep the exact same camera position, camera height, lens, focal length, field of view, perspective and vanishing points as the reference image; identical framing, identical crop, identical horizon line, identical aspect ratio, identical scale of the room and of every furniture block;
do not reframe, do not crop, do not zoom in or out, do not rotate, do not tilt, do not pan, do not shift the camera, do not change the aspect ratio, do not change the field of view, do not move the vanishing point, do not re-stage or re-compose the scene, do not add or remove walls, windows or doors.
```

按需再加两组：

**比例组**（要改用途比例时）
```
do not stretch, do not squeeze, do not change the proportions of objects
```

**结构组**（脏元素删得多、或改造幅度大时）
```
the walls, openings, ceiling line, wall panel line, skirting line and every material boundary stay at exactly the same height and position as the reference; the same furniture volumes stay at the same places with the same occlusion relationships.
```

---

## 六、STRUCTURE LOCK 段模板（填空用）

```
STRUCTURE LOCK: <房间类型与开间>, <窗/门的位置与数量>, ceiling line at about <xx>% of the frame height,
wall panel / wainscot line at about <xx>cm, skirting line at <xx>cm, all material boundaries at their original heights;
<主要家具 1> occupies the <位置>, <主要家具 2> occupies the <位置>, occlusion order unchanged.
```

示例：

```
STRUCTURE LOCK: a living room with one wide window on the left wall and one doorway at the back right, ceiling line at about 15% of the frame height from the top, wainscot line at about 90cm, skirting line at 10cm, all material boundaries at their original heights; a three-seat sofa occupies the right third facing the window, a low coffee table sits in front of it, a floor lamp stands in the back left corner, occlusion order unchanged.
```

**注意**：这一段写的是"骨"的**位置与高度**，不写材质。材质一律放到 `RESTYLE` 段。混着写，模型会把线一起改掉。

---

## 七、跨比例怎么办（用户要的用途比例 ≠ 原图比例）

改了比例 = 改了裁切 = 改了构图。三条路，按优先级给用户：

| 方案 | 做法 | 代价 |
|---|---|---|
| **A. 出原比例，后期裁（推荐）** | 生成时用原图比例，构图最准；拿到图后再按用途裁切 | 需要后期一步 |
| **B. 生成时用目标比例 + 参考图** | 模型会扩边或压缩，构图必然漂移 | 必须提前告知"会漂"，并在校验时容差放宽 |
| **C. 双出** | 一个节点出原比例（准），一个节点出目标比例（能用） | 费用翻倍 |

**默认走 A**，除非用户明确说"必须一次出成目标比例"。不要为了省事把 4:5 改成 1:1——那等于换了一台相机。

---

## 八、相机体检表（出图后逐项核对）

| 项 | 合格 | 不合格的信号 | 加码手段 |
|---|---|---|---|
| **时段** | 白天/夜晚/阴天/黄昏与原图同一大类，窗外亮度与室内明暗关系一致 | 白天出成夜景或阴天出成黄昏；窗外本该发黑却发亮；阴影方向与窗位对不上 | **最先修的一项**：把时段句挪到 `KEEP` 段第一句 + 时段组负面词 |
| 消失点 | 与原图重合 | 纵深线的汇聚点明显偏移、空间"转了个角" | 补 `CAMERA LOCK` 段 + 写死百分比 |
| 地平线 | 百分比一致 | 地面占比明显变多或变少 | 写 `horizon at about xx% from the bottom` |
| 竖线 | 全部垂直 | 墙、门框、柜体歪斜 | 写 `all vertical lines stay perfectly vertical, no keystone distortion` |
| 透视强度 | 与原图同类 | 广角变标准、标准变长焦 | 焦距段换成"特征描述"而非数字 |
| 比例 | 与原图一致 | 画面被拉宽或压扁 | 检查 `aspectRatio` 是否被改 |
| 结构 | 门窗洞、吊顶线、墙裙线位置一致 | 门变高、吊顶压低、墙裙升高 | 补 `STRUCTURE LOCK` 段 |
| 建筑体块 | 墙、门窗洞、吊顶线的位置与走向一致（家具位置自由，不在本项判定） | 墙体挪了、窗数变了 → 补结构组负面指令 |
| 裁切 | 边缘被切掉的物体与原图相同 | 多了半张椅子、少了半扇窗 | 补 `identical crop` |
| 畸变 | 无鱼眼、无桶形 | 直线变弧 | 补 `no lens distortion, no fisheye` |

**判定原则**：一次只改一项、只重出一张，**别同时改五处**——那样即使出对了也不知道是哪句起了作用。
