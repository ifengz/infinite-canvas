// 模型用途说明的种子数据，依据各模型公开资料整理。
// 只在后台点「AI 预填」时写入空的说明，不覆盖人工修改过的内容。
// 维度：速度定位 / 精度定位 / 擅长场景，均为可区分的事实，不含价格与"质量高"这类无决策价值的描述。
export const MODEL_DESCRIPTION_SEED: Record<string, string> = {
    // GPT-Image 2.5：官方分 Flare（默认、速度快）与 Sunburst（慢、精度高）两档
    "gpt-image-2.5": "默认档，速度优先，适合快速出图",
    "gpt-image-2-5": "默认档，速度优先，适合快速出图",
    "gpt-image-2-5-flare": "速度优先，适合批量出图与快速迭代",
    "gpt-image-2.5-flare": "速度优先，适合批量出图与快速迭代",
    "gpt-image-2-5-sunburst": "精度优先，多轮编辑细节稳，单张更慢",
    "gpt-image-2.5-sunburst": "精度优先，多轮编辑细节稳，单张更慢",
    "gpt-image-2.5-flar": "速度优先，适合批量出图与快速迭代",

    // GPT-Image 2.6：速度较上代提升，新增 GIF/SVG 输出、3 档复杂度、一致性增强
    "gpt-image-2.6": "速度较上代快，支持 GIF/SVG 输出与角色产品一致性",
    "gpt-image-2-6-flare": "快速档，适合草稿迭代、试方向、批量出图",
    "gpt-image-2.6-flare": "快速档，适合草稿迭代、试方向、批量出图",
    "gpt-image-2-6-sunburst": "精修档，细节与多轮编辑一致性更好，更慢",
    "gpt-image-2.6-sunburst": "精修档，细节与多轮编辑一致性更好，更慢",

    // GPT-Image 1 / 4o 原生图像：支持编辑、局部重绘、透明背景、文字渲染
    "gpt-image-1": "支持局部编辑与透明背景，文字排版较稳",

    // Nano Banana 2 (Gemini 3.1 Flash Image)：快、角色一致性、4K、多主体
    "nano-banana-2": "快速生成，最多 5 角色一致、14 物体忠实呈现，支持 4K",
    "nano-banana": "快速生成与编辑，指令理解准",

    // Nano Banana Pro：事实准确性优先，适合需要真实细节的任务
    "nano-banana-pro": "事实准确性优先，适合知识类图解与真实细节",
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
