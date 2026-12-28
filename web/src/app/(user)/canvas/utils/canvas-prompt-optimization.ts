import { isKIESeedreamLayerDecompositionModel } from "@/lib/kie-models";

export type CanvasPromptResult = {
    intent: string;
    preserve: string[];
    prompt: string;
    question?: string;
    options?: string[];
    maskEdit?: boolean;
};

const targetSlot = "{{target}}";

export const MAX_PREPARE_PROMPT_IMAGES = 8;

export function canPreparePromptDraft(input: {
    isImageNode: boolean;
    hasImageContent: boolean;
    hasWorkflow: boolean;
    generating: boolean;
    stopping: boolean;
    channelMode: string;
    model: string;
    modelCosts?: Array<{ model: string; credits: number; resolution?: string }>;
    imageCount: number;
}) {
    return input.isImageNode && input.hasImageContent && !input.hasWorkflow && !input.generating && !input.stopping
        && input.channelMode === "remote" && Boolean(input.model)
        && input.modelCosts?.findLast(item => item.model === input.model && !item.resolution)?.credits === 0
        && input.imageCount > 0 && input.imageCount <= MAX_PREPARE_PROMPT_IMAGES;
}

// 与 handleGenerateNode 的 overwriteExisting 判断一致，决定当前图是否作为底图传给生图接口。
export function shouldAttachCurrentImageToGeneration(input: { behavior?: string; hasImageInput: boolean; isBatchRoot?: boolean; imageModel: string }) {
    return !(input.behavior === "overwrite" && !input.isBatchRoot && input.hasImageInput && !isKIESeedreamLayerDecompositionModel(input.imageModel));
}

export function promptModelSupportsVision(model: string, visionModels: string[] = []) {
    const value = model.trim().toLowerCase();
    if (visionModels.some(item => item.trim().toLowerCase() === value)) return true;
    return value === "mimo-v2.5" || /gpt-(?:4o|4\.1|5|6)|codex|(?:^|[\\/_-])o[134](?:[\\/_-]|$)|gemini|claude|qwen.*(?:vl|vision)|glm-4v|pixtral|llava|internvl|deepseek.*vl|vision/.test(value);
}

// 只替换模型明确留出的单一对象。其他问题交回模型处理。
export function resolvePromptTarget(result: CanvasPromptResult, option: string): CanvasPromptResult | undefined {
    const template = result.prompt;
    if (!result.question || !result.options?.includes(option) || /^其[他它](?:$|[（(])/.test(option.trim())) return;
    if (template.split(targetSlot).length !== 2 || !template.replace(targetSlot, "").trim()) return;
    const fill = (text: string) => text.replaceAll(targetSlot, () => option);
    return {
        intent: result.intent.includes(targetSlot) ? fill(result.intent) : result.intent + "（" + option + "）",
        preserve: result.preserve.map(fill),
        prompt: fill(template).trim(),
        maskEdit: result.maskEdit,
    };
}

export function parseCanvasPromptResult(answer: string): CanvasPromptResult {
    let value: unknown;
    try {
        const content = answer.trim().replace(/^[`]{3}(?:json)?\s*/i, "").replace(/\s*[`]{3}$/, "");
        value = JSON.parse(content);
    } catch {
        throw new Error("模型返回的内容无法读取，请重试");
    }
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("模型返回的内容不完整，请重试");
    const result = value as Record<string, unknown>;
    if (typeof result.intent !== "string" || !result.intent.trim()
        || typeof result.prompt !== "string" || !result.prompt.trim()
        || !Array.isArray(result.preserve) || !result.preserve.every(item => typeof item === "string")
        || (result.question !== undefined && typeof result.question !== "string")
        || (result.options !== undefined && (!Array.isArray(result.options) || !result.options.every(item => typeof item === "string")))
        || (result.maskEdit !== undefined && typeof result.maskEdit !== "boolean")
        || (result.prompt.includes(targetSlot) && !result.question?.trim())
        || (result.question && (!result.question.trim() || !Array.isArray(result.options) || !result.options.length
            || result.options.some(item => !item.trim() || item.includes(targetSlot))))) {
        throw new Error("模型返回的内容不完整，请重试");
    }
    return result as CanvasPromptResult;
}
