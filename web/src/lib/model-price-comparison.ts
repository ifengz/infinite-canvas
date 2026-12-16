import type { AdminModelPrice } from "@/services/api/admin";

export type Row = AdminModelPrice & { rowKey: string };

// 各供应商配色，与 globals.css 里的 --provider-* 变量对应。
const PROVIDER_COLORS: Record<string, string> = {
    grsai: "--provider-grsai",
    relaycore: "--provider-relaycore",
    tokenfree: "--provider-tokenfree",
    gemiaude: "--provider-gemiaude",
};

// 与 globals.css 的 --provider-* 保持一致；仅当 CSS 变量缺失或计算值 canvas 解析不了时兜底。
export const PROVIDER_FALLBACK: Record<string, string> = {
    "--provider-grsai": "#008a39",
    "--provider-relaycore": "#2389e2",
    "--provider-tokenfree": "#a17adf",
    "--provider-gemiaude": "#e96e50",
    "--provider-other": "#79818d",
};

export const PROVIDER_LABELS: Record<string, string> = {
    grsai: "grsai",
    relaycore: "relaycore",
    tokenfree: "tokenfree",
    gemiaude: "gemiaude",
};

// 各供应商单价的人民币口径，直接展示在对比图下方，避免把不同依据的数字当成同一口径对账。
export const PROVIDER_BASIS: Record<string, string> = {
    grsai: "模型页公开 ¥/张标价",
    relaycore: "快照余额价 1 CNY = 1 余额",
    tokenfree: "人工维护 $0.60/张 ÷ 10",
    gemiaude: "人工维护价",
};

// canvas 的 fillStyle 只认 rgb()/rgba()/#hex，解析不了 oklch()/lab()/color()。
export function isCanvasColor(value: string) {
    const text = value.trim().toLowerCase();
    if (!text) return false;
    return /^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(text) || text.startsWith("rgb(") || text.startsWith("rgba(");
}

export function providerColor(provider: string) {
    const key = (provider || "").trim().toLowerCase();
    if (PROVIDER_COLORS[key]) return PROVIDER_COLORS[key];
    // 未登记的供应商按名称稳定取一个色位，避免每次刷新颜色乱跳。
    const known = Object.keys(PROVIDER_COLORS);
    const hash = Array.from(key).reduce((acc, char) => acc + char.charCodeAt(0), 0);
    const pick = known[hash % known.length];
    // 必须回 CSS 变量名而不是供应商名，否则 var() 非法、条形会渲染成黑色。
    return (pick && PROVIDER_COLORS[pick]) || "--provider-other";
}

/** 把价格行按「模型」聚合，同一模型在不同供应商下的价格放在一条上对比。 */
export function buildComparison(rows: Row[]) {
    const byModel = new Map<string, Map<string, number>>();
    for (const row of rows) {
        const model = (row.model || "").trim();
        if (!model) continue;
        const provider = (row.provider || "").trim();
        if (!provider) continue;
        const price = Number(row.unitPrice);
        if (!Number.isFinite(price) || price <= 0) continue;
        const bucket = byModel.get(model) ?? new Map<string, number>();
        // 同一供应商同一模型有分辨率/质量细分时取最低价，代表「最便宜能做到的规格」。
        const current = bucket.get(provider);
        if (current === undefined || price < current) bucket.set(provider, price);
        byModel.set(model, bucket);
    }

    const providers = new Set<string>();
    for (const bucket of byModel.values()) for (const provider of bucket.keys()) providers.add(provider);

    // 只保留两个及以上供应商都有的模型，这些才是真正有对比价值的行。
    const comparable = Array.from(byModel.entries()).filter(([, bucket]) => bucket.size >= 2);
    comparable.sort((a, b) => {
        const minA = Math.min(...a[1].values());
        const minB = Math.min(...b[1].values());
        return minA - minB;
    });

    return { comparable, providers: Array.from(providers).sort() };
}
