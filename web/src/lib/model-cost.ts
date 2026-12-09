import type { AdminModelCost, AdminModelPrice } from "@/services/api/admin";
import { useConfigStore } from "@/stores/use-config-store";

export type ImageCost = {
    unitPriceCNY: number;
    totalCNY: number;
    credits: number;
    provider: string;
};

function normalizeResolution(size: string, quality: string): string {
    const value = size.trim().toUpperCase();
    const dimensions = value.match(/(\d+)\s*[X×]\s*(\d+)/);
    if (dimensions) {
        const longest = Math.max(Number(dimensions[1]), Number(dimensions[2]));
        if (longest >= 3000) return "4K";
        if (longest >= 1500) return "2K";
        return "1K";
    }
    if (value.includes("4K")) return "4K";
    if (value.includes("2K")) return "2K";
    const normalizedQuality = quality.trim().toLowerCase();
    if (normalizedQuality === "high") return "4K";
    if (normalizedQuality === "medium") return "2K";
    if (normalizedQuality === "low") return "1K";
    return "1K";
}

function normalizeQuality(value: string): string {
    const quality = value.trim().toLowerCase();
    return quality === "auto" ? "" : quality;
}

function priceKey(model: string, resolution: string, quality: string) {
    return `${model}|${resolution}|${quality}`;
}

export function findModelPrice(model: string, provider: string, size: string, quality: string, prices: AdminModelPrice[] = []): AdminModelPrice | null {
    const targetModel = model.trim();
    if (!targetModel) return null;
    const targetProvider = provider.trim().toLowerCase();
    const resolution = normalizeResolution(size, quality);
    const targetQuality = normalizeQuality(quality);
    const candidates = prices.filter((item) => item.model.trim() === targetModel && (!targetProvider || (item.provider || "").trim().toLowerCase() === targetProvider));
    const keys = [
        priceKey(targetModel, resolution, targetQuality),
        priceKey(targetModel, resolution, ""),
        priceKey(targetModel, "", targetQuality),
        priceKey(targetModel, "", ""),
    ];
    for (const key of keys) {
        const match = candidates.find((item) => priceKey(targetModel, (item.resolution || "").trim().toUpperCase(), normalizeQuality(item.quality || "")) === key);
        if (match) return match;
    }
    return null;
}

function findModelCredits(model: string, size: string, costs: AdminModelCost[] = []): number {
    const targetModel = model.trim();
    if (!targetModel) return 0;
    const resolution = normalizeResolution(size, "").toLowerCase().replace(/k$/, "");
    let fallback = 0;
    for (const item of costs) {
        if ((item.model || "").trim() !== targetModel) continue;
        const itemResolution = (item.resolution || "").trim().toLowerCase().replace(/p$/, "").replace(/k$/, "");
        if (!itemResolution) {
            fallback = item.credits || 0;
            continue;
        }
        if (itemResolution === resolution) return item.credits || 0;
    }
    return fallback;
}

export function resolveImageCost(model: string, size: string, quality: string, count: number, provider = "", channelId = ""): ImageCost | null {
    const modelChannel = useConfigStore.getState().publicSettings?.modelChannel;
    const channels = modelChannel?.channels || [];
    const channel = channelId ? channels.find((item) => item.id === channelId) : channels.find((item) => item.models.includes(model));
    const resolvedProvider = provider || channel?.costProvider || "";
    const price = findModelPrice(model, resolvedProvider, size, quality, modelChannel?.modelPrices || []);
    if (!price) return null;
    const unitPriceCNY = Number(price.unitPrice) || 0;
    return {
        unitPriceCNY,
        totalCNY: unitPriceCNY * (Number(count) || 0),
        credits: findModelCredits(model, size, modelChannel?.modelCosts || []),
        provider: (price.provider || "").trim(),
    };
}

export function formatImageCost(cost: ImageCost | null | undefined) {
    if (!cost) return "";
    const unit = cost.unitPriceCNY > 0 ? `¥${cost.unitPriceCNY.toFixed(4).replace(/0+$/, "").replace(/\.$/, "")}/张` : "";
    const total = cost.totalCNY > 0 ? `本次 ¥${cost.totalCNY.toFixed(4).replace(/0+$/, "").replace(/\.$/, "")}` : "";
    return [unit, total].filter(Boolean).join(" · ");
}
