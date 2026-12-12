import { CanvasNodeType, type CanvasNodeData } from "../types";

export function rememberPrompt<Item extends { id: string }>(list: Item[], item: Item) {
    return [item, ...list.filter((entry) => entry.id !== item.id)];
}

export function currentRetry(target: CanvasNodeData, nodes: CanvasNodeData[]) {
    const node = nodes.find((item) => item.id === target.id);
    const metadata = node?.metadata;
    if (!metadata || (metadata.status !== "error" && metadata.status !== "stopped")) return;
    if (metadata.status === target.metadata?.status && metadata.clientTaskId === target.metadata.clientTaskId && metadata.startedAt === target.metadata.startedAt) return node;
}

export function canvasWorks(nodes: CanvasNodeData[]) {
    return nodes.filter(({ type, metadata }) => {
        if (!metadata || metadata.isBatchRoot) return false;
        if (type === CanvasNodeType.Image || type === CanvasNodeType.Panorama) return metadata.generationType || metadata.imageTaskId || metadata.imageTaskResultId;
        if (type === CanvasNodeType.Video) return metadata.videoTaskId || metadata.videoTaskVideoId;
        if (type === CanvasNodeType.Audio) return metadata.audioTaskId || metadata.audioTaskResultId;
        return false;
    }).sort((first, second) => (second.metadata?.startedAt ?? 0) - (first.metadata?.startedAt ?? 0));
}

export function groupWorks(works: CanvasNodeData[]) {
    const groups = new Map<string, CanvasNodeData[]>();
    for (const node of works) {
        const key = node.metadata?.batchRootId || node.id;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key)!.push(node);
    }
    return Array.from(groups.values());
}

export const WORK_PAGE_SIZE = 36;

export function workPage(works: CanvasNodeData[], page: number) {
    const current = Math.max(1, Math.min(page, Math.ceil(works.length / WORK_PAGE_SIZE)));
    const start = (current - 1) * WORK_PAGE_SIZE;
    let offset = 0;
    const sections = [];
    for (const group of groupWorks(works)) {
        if (offset >= start + WORK_PAGE_SIZE) break;
        if (offset + group.length > start) sections.push({ group, visible: group.slice(Math.max(0, start - offset), start + WORK_PAGE_SIZE - offset) });
        offset += group.length;
    }
    return { current, sections };
}

export function workStatus(node: CanvasNodeData) {
    switch (node.metadata?.status) {
        case "loading": return "生成中";
        case "stopping": return "停止中";
        case "stopped": return "已停止";
        case "error": return "失败";
        case "success": return node.metadata.content ? "已完成" : "缺少内容";
        default: return "未开始";
    }
}
