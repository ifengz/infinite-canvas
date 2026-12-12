import assert from "node:assert/strict";
import { accessSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const category = "电商创意库";
const materials = [
    ["通用", "按参考照片还原原色、反光与纹理，保留商品印字，不做过度磨皮。"],
    ["拉丝金属", "让长条柔光沿拉丝方向掠过，控制高光宽度，保持金属棱角、接缝与铭牌清晰。"],
    ["透明玻璃", "用两侧黑旗勾出透明边缘，透过玻璃仍能看到真实折射；不添加液体、气泡或虚构刻度。"],
    ["哑光塑料", "用大面积柔光控制壳体亮度，显示注塑细纹与拼接缝，不把哑光表面渲染成亮漆。"],
    ["天然木纹", "以中性斜光呈现导管纹理，保持同一块木料的纹路走向、色差和自然结疤。"],
    ["皮革", "用侧上方柔光表现皮面颗粒和压线深度，逐一保留缝线、折角和五金原色。"],
    ["纺织面料", "用低角度漫射光区分经纬和接缝，保持垂坠感，避免过锐产生摩尔纹或改变织法。"],
    ["釉面陶瓷", "利用弧形反光描述曲率，保留釉色、口沿厚度和底足，避免反光盖住花纹。"],
    ["镜面抛光", "以明暗反光板分离轮廓，保留镜面的连续映射，避免出现摄影棚、摄影师或设备倒影。"],
    ["纸质包装", "校正盒面透视，保留纸纤维、压痕与原有排版；不重绘标签、条码或包装上的小字。"],
];

const groups = [
    ["Amazon 主图", "1:1 纯白底 RGB(255,255,255)，商品完整且最长边占画幅约 85% 至 95%，不加文字、道具、边框或水印。", [
        ["正面白底 · 单品", "guide-front", "平视正面拍摄单件实物，几何中心对齐，左右留白均衡，检查浅色边缘没有被抠除。"],
        ["侧面白底 · 结构", "guide-side", "依据已有斜侧实拍角度呈现厚度和侧面结构，校正垂直线，不推测被遮挡的背面。"],
        ["套装展示 · 全家福", "guide-mint", "严格按随附清单和实拍数量摆放，主件居中，配件按尺寸递减排齐且互不遮挡；缺清单时仅保留实拍内容。"],
    ]],
    ["Amazon 副图", "1:1 商品副图，仅预留后期标注空间，不直接绘制文字、数字或认证。", [
        ["经典款 · 卖点海报", "commerce-studio", "象牙色背景，商品略向左倾，柔和侧光，左上留一个短标题位，以单一可见细节作为卖点。", 2],
        ["尺寸 · 三视图", "guide-side", "按提供的正面、侧面和俯视照片等比例对齐基线，四周留尺寸线位置；只使用已提供的视角，不推算尺寸。"],
        ["功能 · 操作步骤", "guide-front", "从使用说明和实拍中选取连续操作，按从左到右排列同一机位的起始、操作和完成状态，不虚构动作。"],
        ["选购 · 版本对比", "guide-mint", "将提供的两款实物置于等宽左右分栏，同光源、同角度、同尺度，底部留说明区；不加入竞品或性能排名。"],
        ["细节 · 局部放大", "commerce-paper", "左侧完整产品，右侧用同一实拍的局部裁切呈现最有辨识度的部位，保持两处图案与纹理一一对应。"],
    ]],
    ["Amazon A+", "横向 A+ 详情模块，移动端裁切安全区内保留关键细节，不生成营销文案、价格或评价。", [
        ["品牌故事 · 系列视觉", "commerce-blue", "使用品牌参考色与细密轨迹线，产品占右侧三分之一，左侧留连续浅净区域供后期排版。"],
        ["质感细节 · 材质特写", "commerce-paper", "以商品侧面为主体，银灰色褶面背景，微距侧光呈现真实纹理，右侧留说明区。", 3],
        ["模块详情 · 三联画", "guide-side", "从同一商品实拍截取整体、结构、收边三个层次，三栏等高等距，统一白平衡并各留一行说明位。"],
        ["使用体验 · 环境横幅", "commerce-mist", "依据实际用途还原使用环境，左侧主体与接触面清晰，右侧延展环境虚化为留白，保持比例可信。"],
    ]],
    ["独立站 Banner", "独立站首屏横幅，16:9 构图，关键商品区域兼顾移动端裁切，文案和按钮由网页叠加。", [
        ["旅行系列 · 首页横幅", "commerce-mist", "商品置于右侧前景，远景是清晨薄雾中的青绿山谷，左半边保留干净的浅色天空。", 1],
        ["新品发布 · 视觉主图", "commerce-blue", "深蓝背景搭配细密白色几何线条，单品轻微旋转靠右，线条从后方环绕且不穿过产品。", 4],
        ["常青系列 · 品牌橱窗", "commerce-studio", "暖白无缝背景，中央偏左放商品，右侧用一道柔和窗影拉开层次，留出深色标题区域。"],
        ["秋冬上新 · 陈列台", "guide-side", "用浅砂色台面和远处暖灰织物营造秋冬氛围，主体立于右侧低台，避开左侧导航与标题区域。"],
        ["节日礼遇 · 礼赠季", "guide-mint", "俯视米色纸面，边缘一条细缎带引导视线至中间商品，不包裹产品，不暗示附赠礼盒或折扣。"],
    ]],
    ["产品场景图", "4:5 生活方式摄影，按实物尺度设置接触面与投影，道具退到焦外，不暗示额外功能。", [
        ["居家 · 晨间窗台", "commerce-studio", "浅木窗台上居中摆放，纱帘散射清晨光线，边缘投下很淡的窗框影子。"],
        ["户外 · 山野营地", "commerce-mist", "在干燥的露营桌近端拍摄，背景是虚化树林与薄雾，避免涉水或极限环境。"],
        ["办公 · 桌面秩序", "guide-side", "斜俯拍整洁工作台，以虚化键盘边缘作尺度参照，桌面走线不与商品相连。"],
        ["日常 · 出门随行", "guide-mint", "俯拍玄关台面，随身物品沿对角线疏落排布，商品留出独立负空间，不强行塞入包内。"],
        ["旅行 · 酒店一隅", "commerce-paper", "在窗边行李架旁的台面拍摄，以浅色墙面与远处城市剪影分出远近，主体轮廓清楚。"],
        ["周末 · 街角咖啡", "guide-front", "自然侧逆光，圆桌边缘形成弧线，远处座椅柔焦，主商品放在清晰焦平面。"],
    ]],
    ["高端产品摄影", "4:3 商业静物摄影，忠于原始材质、造型与色彩，不添加标语。", [
        ["材质 · 掠射光", "commerce-paper", "以窄条灯掠过结构转折，控制高光不过曝，主体与银灰背景分离，保留细小表面起伏。"],
        ["光影 · 建筑切面", "commerce-studio", "用遮光板在暖灰背景投出斜向硬边，主体单独柔光补亮，投影方向统一。"],
        ["微距 · 工艺收口", "guide-side", "微距镜头正对连接处，使用焦点堆叠保持前后接缝连续，禁止补画参考图中分辨不出的结构。"],
        ["悬浮 · 平衡构图", "commerce-blue", "单品悬于无缝背景前，下方留一处疏淡投影表现高度，轻微旋转，去除支撑物且不拆解产品。"],
    ]],
    ["社媒广告", "社媒商品广告静帧，主体清楚，不生成平台界面、折扣、评价或水印。", [
        ["Meta · 信息流首图", "commerce-blue", "4:5 画幅，使用品牌色块衬托中央单品，前景细线引导至核心细节，顶部留短标题区。"],
        ["TikTok · 开场封面", "guide-front", "9:16 画幅，近景斜向构图放大辨识度最高的部位，避开右侧操作区与底部字幕区。"],
        ["Pinterest · 灵感收藏", "commerce-mist", "2:3 竖构图，用同色系环境与材质样本做风格搭配，商品位于上三分点，下方留呼吸空间。"],
        ["Meta · 轮播首卡", "commerce-studio", "1:1 画幅，产品完整偏左，背景弧线延伸至右边缘供下一卡衔接，禁止裁切商品。"],
    ]],
    ["产品视频", "以参考图为首帧制作产品视频，所有镜头保持同一 SKU、比例、标志和材质，无字幕和虚构功能。", [
        ["分镜 · 三段叙事", "commerce-mist", "16:9 共 9 秒，0 至 3 秒交代环境，3 至 6 秒缓推到实拍细节，6 至 9 秒切回完整单品，末尾静止一秒。"],
        ["展示 · 缓慢环绕", "guide-side", "1:1 共 6 秒，固定商品，镜头从正面缓慢滑向已提供的侧面角度；只有单视图时仅做平面推近，末帧平稳停住。"],
        ["广告 · 节奏短片", "commerce-blue", "9:16 共 8 秒，前两秒用局部吸引注意，随后四秒展示一个有实拍依据的动作，最后两秒定格完整产品，底部留白。"],
    ]],
];

const rows = groups.flatMap(([group, direction, briefs]) => briefs.flatMap(([title, cover, brief, rank]) => {
    accessSync(new URL(`../public/${cover}.webp`, import.meta.url));
    return materials.map(([material, lighting]) => {
        const tags = [group, material];
        if (rank && material === "通用") tags.push("精选", `精选${rank}`);
        return {
            id: `commerce:${title}:${material}`,
            title: material === "通用" ? title : `${title} · ${material}`,
            cover_url: `/${cover}.webp`,
            prompt: `以提供的商品实拍为准，不改变外观、配件或数量。${direction}${brief}${lighting}`,
            tags: JSON.stringify(tags), category, preview: brief,
        };
    });
}));

assert.deepEqual(groups.map(([name]) => rows.filter(row => JSON.parse(row.tags)[0] === name).length), [30, 50, 40, 50, 60, 40, 40, 30]);
for (const field of ["id", "title", "prompt"]) assert.equal(new Set(rows.map(row => row[field])).size, 340);
assert.equal(rows.filter(row => JSON.parse(row.tags).includes("精选")).length, 4);
if (process.argv[2] !== "--apply-local") {
    console.log(`已校验 ${rows.length} 条模板。使用 --apply-local 写入本地开发库。`);
    process.exit(0);
}

const path = new URL("../../data/infinite-canvas.db", import.meta.url);
accessSync(path);
const db = new DatabaseSync(path);
const now = new Date().toISOString();
db.exec("BEGIN IMMEDIATE");
try {
    const setting = db.prepare("SELECT value FROM settings WHERE key = 'prompt-sources'").get();
    const config = setting ? JSON.parse(setting.value) : {};
    config.customSources ??= [];
    const source = config.customSources.find(item => item.category === category);
    if (source) {
        assert(source.enabled && !source.remote && !source.sourceUrl, "已有来源已停用或为远程来源");
    } else {
        config.customSources.push({ category, name: category, enabled: true, remote: false, updatedAt: now });
        db.prepare(`INSERT INTO settings (key,value,created_at,updated_at) VALUES ('prompt-sources',?,?,?)
            ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at`).run(JSON.stringify(config), now, now);
    }
    const read = db.prepare("SELECT id,title,cover_url,prompt,tags,category,preview FROM prompts WHERE id=?");
    const insert = db.prepare(`INSERT INTO prompts (id,title,cover_url,prompt,tags,category,preview,created_at,updated_at)
        VALUES ($id,$title,$cover_url,$prompt,$tags,$category,$preview,$now,$now)`);
    let added = 0;
    for (const row of rows) {
        const existing = read.get(row.id);
        if (!existing) {
            insert.run({ ...row, now });
            added++;
        }
        assert.deepEqual({ ...(existing ?? read.get(row.id)) }, row, `模板冲突：${row.id}`);
    }
    db.exec("COMMIT");
    console.log({ added, unchanged: rows.length - added });
} finally {
    db.close();
}
