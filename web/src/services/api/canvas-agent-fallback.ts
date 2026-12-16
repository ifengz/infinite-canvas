export type CanvasAgentFallbackError = {
    name?: string;
    status?: number;
    code?: string;
    message?: string;
};

const CONTEXT_LIMIT_PATTERN = /context_length_exceeded|maximum context|context window|prompt too long|token limit|上下文长度|上下文超限|输入过长/i;
const ENDPOINT_MISMATCH_PATTERN = /\bresponses?\b|unsupported|not\s*(found|implemented|supported)|unknown\s+(field|parameter|method|path)|invalid\s+request|不支持|未知(字段|参数|方法)|找不到|不存在/i;

export function shouldFallbackResponsesToChat(error: unknown): boolean {
    if (!error || typeof error !== "object" || (error as CanvasAgentFallbackError).name !== "CanvasAgentRequestError") return false;
    const { status, code, message } = error as CanvasAgentFallbackError;
    if (typeof status !== "number") return false;
    // 渠道级故障：限流/鉴权/维护/服务不可用，换 chat 端点仍是同一渠道，不降级。
    if ([401, 403, 408, 409, 429].includes(status) || status >= 500) return false;
    const detail = `${code || ""} ${message || ""}`;
    if (CONTEXT_LIMIT_PATTERN.test(detail)) return false;
    // 只有"接口不兼容"才降级：中转对 /responses 返回空结构或不认识该端点。
    // 流式输出后失败（输出未完成/流式未完成）不在此列：那时文本已吐给界面，重试会重复输出。
    if (/没有返回内容/.test(detail)) return true;
    if (status === 404 || status === 405) return true;
    return ENDPOINT_MISMATCH_PATTERN.test(detail);
}
