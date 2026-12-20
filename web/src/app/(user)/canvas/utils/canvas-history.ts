import type { CanvasNodeData } from "../types";

/** 轮询回写只改了进度、耗时这类字段（每个节点的状态和图片都没变）时为 true。 */
export function isProgressOnlyUpdate(prev: CanvasNodeData[], next: CanvasNodeData[]) {
    return next.length === prev.length && next.every((node, index) => node === prev[index] || (node.metadata?.status === prev[index].metadata?.status && node.metadata?.content === prev[index].metadata?.content));
}
