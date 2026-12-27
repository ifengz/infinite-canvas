export type CanvasPromptResult = {
    intent: string;
    preserve: string[];
    prompt: string;
    question?: string;
    options?: string[];
    maskEdit?: boolean;
};

const targetSlot = "{{target}}";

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
