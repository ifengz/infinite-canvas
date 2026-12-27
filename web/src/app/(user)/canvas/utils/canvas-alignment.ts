import type { CanvasNodeData, Position } from "../types";
import { getNodeBounds } from "./canvas-group";

export type CanvasAlignmentGuides = {
    vertical?: number;
    horizontal?: number;
    spacing?: { axis: "x" | "y"; starts: number[]; gap: number; cross: number };
};

type Span = { start: number; end: number };
type Guide = { value: number; order: number; spans: Span[] };

export type CanvasAlignmentContext = {
    movingBounds: ReturnType<typeof getNodeBounds>;
    horizontal: Guide[][];
    vertical: Guide[][];
};

function indexGuides(nodes: CanvasNodeData[], axis: "x" | "y", size: "width" | "height") {
    return [0, 0.5, 1].map((factor, index) => {
        const guides = new Map<number, Guide>();
        nodes.forEach((node, order) => {
            const value = node.position[axis] + node[size] * factor;
            const start = axis === "x" ? node.position.y : node.position.x;
            const end = start + (axis === "x" ? node.height : node.width);
            const guide = guides.get(value);
            if (guide) guide.spans.push({ start, end });
            else guides.set(value, { value, order: order * 3 + index, spans: [{ start, end }] });
        });
        for (const guide of guides.values()) if (guide.spans.length > 1) guide.spans.sort((first, second) => first.start - second.start);
        return Array.from(guides.values()).sort((first, second) => first.value - second.value);
    });
}

export function createCanvasAlignmentContext(nodes: CanvasNodeData[], movingIds: Set<string>): CanvasAlignmentContext | null {
    const movingNodes = nodes.filter((node) => movingIds.has(node.id));
    if (!movingNodes.length) return null;
    const targets = nodes.filter((node) => !movingIds.has(node.id));
    return {
        movingBounds: getNodeBounds(movingNodes),
        vertical: indexGuides(targets, "x", "width"),
        horizontal: indexGuides(targets, "y", "height"),
    };
}

function lowerBound<T>(items: T[], value: number, read: (item: T) => number) {
    let low = 0;
    let high = items.length;
    while (low < high) {
        const middle = (low + high) >>> 1;
        if (read(items[middle]) < value) low = middle + 1;
        else high = middle;
    }
    return low;
}

function nearestGuide(groups: Guide[][], start: number, end: number, threshold: number) {
    let best: Guide | undefined;
    let delta = 0;
    let distance = threshold;
    let sameSide = false;
    function check(index: number, position: number, matching: boolean) {
        const guides = groups[index];
        const low = lowerBound(guides, position, guide => guide.value);
        for (let candidate = Math.max(0, low - 1); candidate <= low && candidate < guides.length; candidate++) {
            const guide = guides[candidate];
            const diff = guide.value - position;
            const gap = Math.abs(diff);
            if (gap < distance || (gap === distance && (!best || (matching === sameSide && guide.order < best.order)))) {
                best = guide;
                sameSide = matching;
                delta = diff;
                distance = gap;
            }
        }
    }
    if (start !== end) {
        check(0, start, true);
        check(1, (start + end) / 2, true);
        check(2, end, true);
    }
    check(0, end, false);
    check(2, start, false);
    return { delta, guide: best?.value, spans: sameSide ? best?.spans : undefined, distance };
}

function equalSpacing(spans: Span[] | undefined, start: number, size: number, threshold: number) {
    if (!spans || spans.length < 2) return;
    const index = lowerBound(spans, start, span => span.start);
    const before = spans[index - 1];
    const after = spans[index];
    let best: { delta: number; gap: number; starts: number[] } | undefined;
    function match(target: number, gap: number, first: number, second: number) {
        const delta = target - start;
        if (gap <= 0 || Math.abs(delta) > threshold || (best && Math.abs(delta) >= Math.abs(best.delta))) return;
        if ((before && target < before.end) || (after && target + size > after.start)) return;
        best = { delta, gap, starts: [first, second] };
    }
    if (before && after) {
        const gap = (after.start - before.end - size) / 2;
        match(before.end + gap, gap, before.end, after.start - gap);
    }
    if (index >= 2) {
        const previous = spans[index - 2];
        const gap = before.start - previous.end;
        match(before.end + gap, gap, previous.end, before.end);
    }
    if (index + 1 < spans.length) {
        const gap = spans[index + 1].start - after.end;
        match(after.start - gap - size, gap, after.start - gap, after.end);
    }
    return best;
}

export function calculateCanvasAlignment(
    context: CanvasAlignmentContext | null,
    rawOffset: Position,
    threshold: number,
    previous?: { offset: Position; guides: CanvasAlignmentGuides },
) {
    if (!context) return { offset: rawOffset, guides: {} as CanvasAlignmentGuides };

    // 已吸附的轴多留 3 个屏幕像素，避免在 7px 边界来回跳动。
    if (previous) {
        const { offset, guides } = previous;
        const release = threshold * 10 / 7;
        const holdX = guides.vertical !== undefined || guides.spacing?.axis === "x";
        const holdY = guides.horizontal !== undefined || guides.spacing?.axis === "y";
        rawOffset = {
            x: holdX && Math.abs(rawOffset.x - offset.x) <= release ? offset.x : rawOffset.x,
            y: holdY && Math.abs(rawOffset.y - offset.y) <= release ? offset.y : rawOffset.y,
        };
    }

    const { left, top, right, bottom } = context.movingBounds;
    const vertical = nearestGuide(context.vertical, left + rawOffset.x, right + rawOffset.x, threshold);
    const horizontal = nearestGuide(context.horizontal, top + rawOffset.y, bottom + rawOffset.y, threshold);
    const offset = { x: rawOffset.x + vertical.delta, y: rawOffset.y + horizontal.delta };
    const guides: CanvasAlignmentGuides = { vertical: vertical.guide, horizontal: horizontal.guide };
    const row = equalSpacing(horizontal.spans, left + rawOffset.x, right - left, vertical.distance);
    const column = equalSpacing(vertical.spans, top + rawOffset.y, bottom - top, horizontal.distance);
    if (row && (!column || Math.abs(row.delta) <= Math.abs(column.delta))) {
        offset.x = rawOffset.x + row.delta;
        guides.vertical = undefined;
        guides.spacing = { ...row, axis: "x", cross: (top + bottom) / 2 + offset.y };
    } else if (column) {
        offset.y = rawOffset.y + column.delta;
        guides.horizontal = undefined;
        guides.spacing = { ...column, axis: "y", cross: (left + right) / 2 + offset.x };
    }
    return { offset, guides };
}

export function alignResize(context: CanvasAlignmentContext | null, width: number, height: number, fromLeft: boolean, fromTop: boolean, ratio: number, threshold: number) {
    const guides: CanvasAlignmentGuides = {};
    if (!context) return { width, height, guides };
    const { left, top, right, bottom } = context.movingBounds;
    const edgeX = fromLeft ? right - width : left + width;
    const edgeY = fromTop ? bottom - height : top + height;
    const vertical = nearestGuide(context.vertical, edgeX, edgeX, ratio ? Math.min(1, ratio) * threshold : threshold);
    const horizontal = nearestGuide(context.horizontal, edgeY, edgeY, ratio ? Math.min(1, 1 / ratio) * threshold : threshold);
    const nextWidth = width + (fromLeft ? -vertical.delta : vertical.delta);
    const nextHeight = height + (fromTop ? -horizontal.delta : horizontal.delta);
    const snapWidth = vertical.guide !== undefined && nextWidth >= 220 && (!ratio || nextWidth / ratio >= 160);
    const snapHeight = horizontal.guide !== undefined && nextHeight >= 160 && (!ratio || nextHeight * ratio >= 220);
    if (snapWidth && (!ratio || !snapHeight || vertical.distance <= horizontal.distance * ratio)) {
        width = nextWidth;
        if (ratio) height = width / ratio;
        guides.vertical = vertical.guide;
    }
    if (snapHeight && (!ratio || guides.vertical === undefined || Math.abs(height - nextHeight) < 1e-6)) {
        height = nextHeight;
        if (ratio) width = height * ratio;
        guides.horizontal = horizontal.guide;
    }
    return { width, height, guides };
}
