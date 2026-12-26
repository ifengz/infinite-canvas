export type CanvasPromptResult = {
    intent: string;
    preserve: string[];
    prompt: string;
    question?: string;
    options?: string[];
    maskEdit?: boolean;
};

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
        || (result.question && (!Array.isArray(result.options) || !result.options.length || result.options.some(item => !item.trim())))) {
        throw new Error("模型返回的内容不完整，请重试");
    }
    return result as CanvasPromptResult;
}
