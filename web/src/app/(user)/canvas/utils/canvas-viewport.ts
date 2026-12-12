import type { Position, ViewportTransform } from "../types";

/** 视口外预留挂载的边距（屏幕像素）。 */
export const CULL_PADDING = 280;

/**
 * 把连续变化的视口量化成关键字：关键字不变时依赖它的裁剪不重算。
 * 平移每半格边距进一档；缩放按比例分档——留白是屏幕像素，缩小时可见的世界范围按比例变大，固定步长在低缩放下会让留白不够用。
 */
export function canvasCullKey({ x, y, k }: ViewportTransform) {
    return `${Math.round(x / (CULL_PADDING / 2))}:${Math.round(y / (CULL_PADDING / 2))}:${Math.round(Math.log(k) / Math.log(1.025))}`;
}

/** 视口覆盖的世界坐标范围，四周各扩 CULL_PADDING。 */
export function canvasViewRect(viewport: ViewportTransform, width: number, height: number) {
    const { x, y, k } = viewport;
    const padding = CULL_PADDING / k;
    return { left: -x / k - padding, top: -y / k - padding, right: -x / k + width / k + padding, bottom: -y / k + height / k + padding };
}

const visibleCache = new WeakMap<object, { deps: unknown[]; ids: string[] }>();

/**
 * 视口内（含留白）的节点 id。裁剪范围仍按量化后的视口算，但集合没变时返回同一个数组：
 * 订阅它的页面只在“看得见的节点”真的变了时重渲染，平移跨过档位而集合没变（比如整张图都在视野里）不算。
 */
export function canvasVisibleNodeIds<T extends { id: string; position: Position; width: number; height: number }>(nodes: T[], hiddenIds: ReadonlySet<string>, viewport: ViewportTransform, width: number, height: number): string[] {
    const deps = [hiddenIds, canvasCullKey(viewport), width, height];
    const cached = visibleCache.get(nodes);
    if (cached && deps.every((value, index) => value === cached.deps[index])) return cached.ids;
    const { left, top, right, bottom } = canvasViewRect(viewport, width, height);
    const next = nodes.filter((node) => !hiddenIds.has(node.id) && node.position.x + node.width > left && node.position.x < right && node.position.y + node.height > top && node.position.y < bottom).map((node) => node.id);
    // 换了档位但集合没变（比如整张图都在视野里）：继续用原来的数组
    const ids = cached && cached.ids.length === next.length && next.every((id, index) => id === cached.ids[index]) ? cached.ids : next;
    visibleCache.set(nodes, { deps, ids });
    return ids;
}
