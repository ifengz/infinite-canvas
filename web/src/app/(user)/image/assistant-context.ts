export type AssistantFocusSnapshot = {
    groupId: string;
    prompt: string;
    model: string;
    size?: string;
    quality?: string;
    status: string;
    imageIndex: number;
    imageCount: number;
    imageId?: string;
    hasImage: boolean;
};

const SETTINGS_KEY = "infinite-canvas:image-assistant-settings-v1";
export type AssistantSettings = { textApiMode: "chat" | "responses"; attachCurrent: boolean };

export function readAssistantSettings(): AssistantSettings {
    try {
        const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}");
        return { textApiMode: raw.textApiMode === "responses" ? "responses" : "chat", attachCurrent: raw.attachCurrent !== false };
    } catch {
        return { textApiMode: "chat", attachCurrent: true };
    }
}

export function writeAssistantSettings(patch: Partial<AssistantSettings>) {
    const next = { ...readAssistantSettings(), ...patch };
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(next)); } catch { /* 隐私模式下忽略持久化失败 */ }
    return next;
}

const ASSISTANT_TOOL_NAMES = new Set(["present_choices", "suggest_prompt", "generate_image", "read_skill_file"]);

export function parseWorkbenchReply(content: string): { reply: string; calls: Array<{ id: string; name: string; arguments: Record<string, unknown> }> } {
    const start = content.indexOf("{");
    const end = content.lastIndexOf("}");
    if (start >= 0 && end > start) {
        try {
            const payload = JSON.parse(content.slice(start, end + 1));
            if (payload && typeof payload === "object" && Array.isArray(payload.actions)) {
                const calls = payload.actions
                    .filter((item: unknown) => item !== null && typeof item === "object" && !Array.isArray(item))
                    .map((item: Record<string, unknown>) => ({
                        id: typeof item.id === "string" && item.id ? item.id : crypto.randomUUID(),
                        name: String(item.tool || item.name || ""),
                        arguments: item.arguments && typeof item.arguments === "object" && !Array.isArray(item.arguments) ? item.arguments as Record<string, unknown> : {},
                    }))
                    .filter((item: { name: string }) => ASSISTANT_TOOL_NAMES.has(item.name));
                return { reply: typeof payload.reply === "string" ? payload.reply : "", calls };
            }
        } catch { /* 非工具 JSON 按普通文本处理 */ }
    }
    return { reply: content, calls: [] };
}

export function pickAssistantReferenceIds(mentionedIds: string[], attachCurrent: boolean, focusImageId?: string) {
    if (mentionedIds.length) return { ids: mentionedIds, usedCurrent: false };
    if (attachCurrent && focusImageId) return { ids: [focusImageId], usedCurrent: true };
    return { ids: [], usedCurrent: false };
}

export function buildAssistantContext(input: {
    focus: AssistantFocusSnapshot | null;
    attachCurrentImage: boolean;
    mentionedLabels: string[];
    composerPrompt: string;
    size: string;
    quality: string;
    model: string;
    modelLabel: string;
    count: number;
}) {
    return JSON.stringify({
        说明: "这是生图工作台，不是画布。你只能看到用户在输入框用 @ 显式选择的图片、当前默认附带图片（attachCurrentImage=true 且无 @ 图片时），以及这里的文字元数据；未被选择的其他历史图你看不到，不要假装看过。",
        当前看图区图片: input.focus
            ? {
                  prompt: input.focus.prompt,
                  model: input.focus.model,
                  size: input.focus.size,
                  status: input.focus.status,
                  第几张: input.focus.hasImage ? `${input.focus.imageIndex + 1}/${input.focus.imageCount}` : "无图",
                  本次是否默认附带: input.attachCurrentImage && !input.mentionedLabels.length && Boolean(input.focus.imageId),
              }
            : null,
        "本次用户@选择的图片标签": input.mentionedLabels,
        "输入框当前草稿_仅供参考": input.composerPrompt || undefined,
        默认生图参数: { 模型: input.modelLabel || input.model, 尺寸: input.size, 画质: input.quality, 张数: input.count },
    });
}
