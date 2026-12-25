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

/** Firefox 的滚轮按“行”或“页”上报（一格约 3 行），Chrome 按像素（一格约 100 像素）：统一换算成像素，缩放步长才一致。 */
export function wheelDeltaPixels(deltaY: number, deltaMode: number) {
    return deltaY * (deltaMode === 1 ? 40 : deltaMode === 2 ? 800 : 1);
}

// shortcut: 触控板双指斜滑（带横向分量）或非整数像素步长判为平移；纯垂直整数小步长的顺滑鼠标仍按滚轮缩放，误判多时再提供模式开关。
export function isTrackpadPanWheel(event: { deltaX: number; deltaY: number; deltaMode: number; ctrlKey: boolean }) {
    return !event.ctrlKey && event.deltaMode === 0 && (event.deltaX !== 0 || (event.deltaY !== 0 && !Number.isInteger(event.deltaY)));
}

/** 缩放平滑插值的一步：未收敛返回下一帧视口，收敛后返回 null（调用方直接落到 target 并停循环）。 */
export function stepViewportZoom(current: ViewportTransform, target: ViewportTransform, factor = 0.24): ViewportTransform | null {
    if (Math.abs(target.k - current.k) < target.k * 0.001 && Math.abs(target.x - current.x) < 0.5 && Math.abs(target.y - current.y) < 0.5) return null;
    return {
        x: current.x + (target.x - current.x) * factor,
        y: current.y + (target.y - current.y) * factor,
        k: current.k + (target.k - current.k) * factor,
    };
}

const visibleCache = new WeakMap<object, { deps: unknown[]; ids: string[]; rect: ReturnType<typeof canvasViewRect>; scale: number }>();

/**
 * 视口内（含留白）的节点 id。裁剪范围仍按量化后的视口算，但集合没变时返回同一个数组：
 * 订阅它的页面只在“看得见的节点”真的变了时重渲染，平移跨过档位而集合没变（比如整张图都在视野里）不算。
 */
export function canvasVisibleNodeIds<T extends { id: string; position: Position; width: number; height: number }>(nodes: T[], hiddenIds: ReadonlySet<string>, viewport: ViewportTransform, width: number, height: number, panning = false): string[] {
    const deps = [hiddenIds, canvasCullKey(viewport), width, height, panning];
    const cached = visibleCache.get(nodes);
    if (cached && deps.every((value, index) => value === cached.deps[index])) return cached.ids;
    const rect = canvasViewRect(viewport, width, height);
    const padding = CULL_PADDING / viewport.k;
    const zoomedOut = viewport.k < 1;
    if (cached && cached.deps[0] === hiddenIds && cached.deps[2] === width && cached.deps[3] === height && (panning || (zoomedOut && cached.scale < 1 && !cached.deps[4]))) {
        const previous = cached.rect;
        const inset = padding / 2;
        const ratio = viewport.k / cached.scale;
        if (ratio >= 0.8 && ratio <= 1.25 && rect.left + padding >= previous.left && rect.right - padding <= previous.right && rect.top + inset >= previous.top && rect.bottom - inset <= previous.bottom) return cached.ids;
    }
    if (zoomedOut) {
        const extra = padding / 2 + 1 / viewport.k;
        rect.left -= extra;
        rect.right += extra;
    }
    if (panning && cached && cached.deps[0] === hiddenIds && cached.scale === viewport.k) {
        const previous = cached.rect;
        rect.left = Math.max(rect.left - padding, Math.min(previous.left, rect.left));
        rect.right = Math.min(rect.right + padding, Math.max(previous.right, rect.right));
        rect.top = Math.max(rect.top - padding, Math.min(previous.top, rect.top));
        rect.bottom = Math.min(rect.bottom + padding, Math.max(previous.bottom, rect.bottom));
    }
    const { left, top, right, bottom } = rect;
    const next: string[] = [];
    for (const node of nodes) {
        if (!hiddenIds.has(node.id) && node.position.x + node.width > left && node.position.x < right && node.position.y + node.height > top && node.position.y < bottom) next.push(node.id);
    }
    // 换了档位但集合没变（比如整张图都在视野里）：继续用原来的数组
    const ids = cached && cached.ids.length === next.length && next.every((id, index) => id === cached.ids[index]) ? cached.ids : next;
    visibleCache.set(nodes, { deps, ids, rect, scale: viewport.k });
    return ids;
}
