import type { CanvasNodeData } from "../types";

const externalImage = (url?: string) => /^https?:\/\//i.test(url || "");
/** 服务端文件地址里的对象 ID；不是服务端文件地址时为空。 */
export const objectId = (url: string) => /^\/api\/files\/([^/?#]+)\/content$/.exec(url)?.[1];

/** 已完成却还指着上游外链、又没有转存的节点（含图层）：上游链接是临时的，等归档就绪后要换成服务端地址。调用方先筛好图片节点。 */
export function needsArchiveRepair(node: CanvasNodeData) {
    const metadata = node.metadata || {};
    if (metadata.status !== "success" || !metadata.imageTaskId || metadata.workflowRef) return false;
    return (externalImage(metadata.content) && !metadata.storageKey) || (metadata.layers || []).some((layer) => externalImage(layer.content) && !layer.storageKey);
}

/** 任务结果去重后的链接，以及每个原始位置落在去重列表里的下标（空链接为 -1）：去重会让列表变短，按下标的配对必须经它换算。 */
export function taskImageURLs(task: { url?: string; image_url?: string; image_urls?: string[] }) {
    const urls: string[] = [];
    const indexes = [...(task.image_urls || []), task.image_url || task.url || ""].map((value) => {
        const url = value.trim();
        let index = urls.indexOf(url);
        if (url && index < 0) {
            urls.push(url);
            index = urls.length - 1;
        }
        return index;
    });
    return { urls, indexes };
}

/** 「上游原链接 → 服务端地址」。接口带回的原链接和结果地址按下标对应，要经去重下标换算；字节相同的结果会归档成同一个对象，所以是多对一。 */
export function repairedImageURLs(task: { url?: string; image_url?: string; image_urls?: string[]; source_urls?: string[] }, final: string[]) {
    const { urls, indexes } = taskImageURLs(task);
    const repaired: Record<string, string> = {};
    (task.source_urls || []).forEach((source, index) => {
        const target = final[indexes[index]];
        if (target && objectId(target)) repaired[source] = target;
    });
    // 没有归档、这次由前端转存成功的外链结果。
    urls.forEach((url, index) => {
        const target = final[index];
        if (externalImage(url) && target && objectId(target)) repaired[url] = target;
    });
    return repaired;
}

/** 把节点和图层里的旧外链换成服务端地址；一处都没换时返回原数组，免得白占一条撤销记录。 */
export function replaceArchivedImages(nodes: CanvasNodeData[], repaired: Readonly<Record<string, string>>) {
    let changed = false;
    const swap = (url?: string) => {
        const next = url ? repaired[url] : undefined;
        if (next) changed = true;
        return next;
    };
    const next = nodes.map((node) => {
        const metadata = node.metadata;
        const content = swap(metadata?.content);
        const swapped = metadata?.layers?.map((layer) => {
            const nextContent = swap(layer.content);
            return nextContent ? { ...layer, content: nextContent, storageKey: `server:${objectId(nextContent)}` } : layer;
        });
        // 没有图层被换时保留原数组，免得无关的图层组节点跟着重渲染。
        const layers = swapped?.some((layer, index) => layer !== metadata?.layers?.[index]) ? swapped : undefined;
        return content || layers
            ? { ...node, metadata: { ...metadata, ...(content ? { content, storageKey: `server:${objectId(content)}` } : {}), ...(layers ? { layers } : {}) } }
            : node;
    });
    return changed ? next : nodes;
}
