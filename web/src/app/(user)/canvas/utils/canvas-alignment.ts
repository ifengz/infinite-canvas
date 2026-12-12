import type { CanvasNodeData, Position } from "../types";
import { getNodeBounds } from "./canvas-group";

export type CanvasAlignmentGuides = {
    vertical?: number;
    horizontal?: number;
};

type Guide = { value: number; order: number };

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
            if (!guides.has(value)) guides.set(value, { value, order: order * 3 + index });
        });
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

function nearestGuide(groups: Guide[][], positions: number[], threshold: number) {
    let best: Guide | undefined;
    let delta = 0;
    let distance = threshold;
    for (const [index, guides] of groups.entries()) {
        const position = positions[index];
        let low = 0;
        let high = guides.length;
        while (low < high) {
            const middle = (low + high) >>> 1;
            if (guides[middle].value < position) low = middle + 1;
            else high = middle;
        }
        for (let candidate = Math.max(0, low - 1); candidate <= low && candidate < guides.length; candidate++) {
            const guide = guides[candidate];
            const diff = guide.value - position;
            const gap = Math.abs(diff);
            if (gap < distance || (gap === distance && (!best || guide.order < best.order))) {
                best = guide;
                delta = diff;
                distance = gap;
            }
        }
    }
    return { delta, guide: best?.value };
}

export function calculateCanvasAlignment(context: CanvasAlignmentContext | null, rawOffset: Position, threshold: number) {
    if (!context) return { offset: rawOffset, guides: {} as CanvasAlignmentGuides };

    const { left, top, right, bottom } = context.movingBounds;
    const movingX = [left + rawOffset.x, (left + right) / 2 + rawOffset.x, right + rawOffset.x];
    const movingY = [top + rawOffset.y, (top + bottom) / 2 + rawOffset.y, bottom + rawOffset.y];
    const vertical = nearestGuide(context.vertical, movingX, threshold);
    const horizontal = nearestGuide(context.horizontal, movingY, threshold);
    return {
        offset: { x: rawOffset.x + vertical.delta, y: rawOffset.y + horizontal.delta },
        guides: { vertical: vertical.guide, horizontal: horizontal.guide },
    };
}
