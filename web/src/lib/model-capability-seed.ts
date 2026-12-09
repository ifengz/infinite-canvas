// 模型用途说明的种子数据，依据各模型公开资料整理。
// 只在后台点「AI 预填」时写入空的说明，不覆盖人工修改过的内容。
// 维度：精修 / 一致性 / 速度 / 分辨率 / 相比上一代的迭代，均为公开资料可查的事实。
// 不含价格与"质量高"这类无决策价值的描述。
export const MODEL_DESCRIPTION_SEED: Record<string, string> = {
    // GPT-Image 2.5：官方分 Flare（默认档）与 Sunburst（精细档）
    "gpt-image-2.5": "2.5 默认档，速度优先，多轮编辑细节稳定",
    "gpt-image-2-5": "2.5 默认档，速度优先，多轮编辑细节稳定",
    "gpt-image-2-5-flare": "2.5 快速档，延迟较上代最多降 50%，适合批量出图与快速迭代",
    "gpt-image-2.5-flare": "2.5 快速档，延迟较上代最多降 50%，适合批量出图与快速迭代",
    "gpt-image-2.5-flar": "2.5 快速档，延迟较上代最多降 50%，适合批量出图与快速迭代",
    "gpt-image-2-5-sunburst": "2.5 精细档，牺牲速度换精度，多轮编辑守住细节",
    "gpt-image-2.5-sunburst": "2.5 精细档，牺牲速度换精度，多轮编辑守住细节",

    // GPT-Image 2.6：三个版本定位不同——基础版默认快速、flare 更快量产、sunburst 精修
    "gpt-image-2.6": "2.6 标准版，速度较 2.5 再快约 50%，新增复杂度三档、标记引导编辑与 SVG/GIF 输出",
    "gpt-image-2-6": "2.6 标准版，速度较 2.5 再快约 50%，新增复杂度三档、标记引导编辑与 SVG/GIF 输出",
    "gpt-image-2-6-flare": "2.6 极速档，低画质约 6 秒一张，适合打草稿、跑量、批量出图",
    "gpt-image-2.6-flare": "2.6 极速档，低画质约 6 秒一张，适合打草稿、跑量、批量出图",
    "gpt-image-2-6-sunburst": "2.6 精修档，细节与角色产品一致性更强，适合产品精修与多轮修改",
    "gpt-image-2.6-sunburst": "2.6 精修档，细节与角色产品一致性更强，适合产品精修与多轮修改",

    // GPT-Image 1 / 4o 原生图像：支持编辑、局部重绘、透明背景、文字渲染
    "gpt-image-1": "支持局部编辑与透明背景，文字排版较稳",

    // Nano Banana 2 (Gemini 3.1 Flash Image)：Flash 速度 + Pro 级世界知识与推理
    "nano-banana-2": "Flash 速度兼顾 Pro 级世界知识，最多 5 角色一致、14 物体忠实，支持 512px–4K",
    "nano-banana-2.1": "2 的迭代版，速度与一致性延续 2 的定位，成本低于 Pro",
    "nano-banana-2-lite": "2 的轻量版，速度最快、成本最低，适合跑量与草图",
    "nano-banana-2-fast": "2 的快速版，主打低延迟出图，适合高频迭代",
    "nano-banana": "初代，快速生成与编辑，指令理解准",

    // Nano Banana Pro：事实准确性优先，适合需要真实细节的任务
    "nano-banana-pro": "工作室级控制与事实准确性，适合知识图解、真实细节，速度慢于 2",
};

// 模型名带后缀时（如 gpt-image-2.5-flare），逐级剥离后缀找出基础模型的说明。
// 只按 "-" 分段，从长到短尝试，命中即返回。
export function findModelDescription(model: string, descriptions: Record<string, string>): string {
    if (!model) return "";
    const direct = descriptions[model]?.trim();
    if (direct) return direct;
    const seedExact = MODEL_DESCRIPTION_SEED[model]?.trim();
    if (seedExact) return seedExact;
    const parts = model.split("-");
    for (let end = parts.length - 1; end > 0; end -= 1) {
        const candidate = parts.slice(0, end).join("-");
        const text = descriptions[candidate]?.trim() || MODEL_DESCRIPTION_SEED[candidate]?.trim();
        if (text) return text;
    }
    return "";
}
