import type { CanvasNodeLayer } from "../types";

/** 透明棋盘格背景：中性灰，浅色深色主题都适用。 */
export const CANVAS_LAYER_CHECKER = {
    backgroundImage:
        "linear-gradient(45deg, rgba(128,128,128,.22) 25%, transparent 25%, transparent 75%, rgba(128,128,128,.22) 75%), linear-gradient(45deg, rgba(128,128,128,.22) 25%, transparent 25%, transparent 75%, rgba(128,128,128,.22) 75%)",
    backgroundPosition: "0 0, 8px 8px",
    backgroundSize: "16px 16px",
};

// 图层预览挂在自己节点的预览 key 下面，项目打开时按前缀清理未使用预览才能一并覆盖
export function canvasLayerPreviewKey(projectId: string, nodeId: string, layerId: string) {
    return `canvas-node:${projectId}:${nodeId}:${layerId}`;
}

export type CanvasLayerImage = { content: string; storageKey?: string; width?: number; height?: number };

/** 把拆层结果（模型按自后向前返回，即自下而上）写成图层；底层是不透明背景板，模型不给层名时按序号命名。 */
export function buildCanvasNodeLayers(images: CanvasLayerImage[], titles?: string[]): CanvasNodeLayer[] {
    return images.map((image, index) => ({
        id: `layer-${index}`,
        title: titles?.[index] || (index === 0 ? "背景" : `图层 ${index}`),
        content: image.content,
        storageKey: image.storageKey,
        visible: true,
        naturalWidth: image.width,
        naturalHeight: image.height,
    }));
}

export function toggleCanvasNodeLayer(layers: CanvasNodeLayer[], layerId: string, visible: boolean) {
    return layers.map((layer) => (layer.id === layerId ? { ...layer, visible } : layer));
}

/** 1 往上（顶层）移动，-1 往下；已经到头时原样返回。 */
export function moveCanvasNodeLayer(layers: CanvasNodeLayer[], layerId: string, direction: -1 | 1) {
    const index = layers.findIndex((layer) => layer.id === layerId);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= layers.length) return layers;
    const next = [...layers];
    [next[index], next[target]] = [next[target], next[index]];
    return next;
}
