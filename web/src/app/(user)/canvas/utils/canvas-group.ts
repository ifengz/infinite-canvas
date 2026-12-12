import { CanvasNodeType, type CanvasNodeData } from "../types";

export const GROUP_PADDING = 24;

type ImageResult = Omit<CanvasNodeData, "position">;

export function placeImageResults(nodes: CanvasNodeData[], sourceId: string, result?: ImageResult, children: ImageResult[] = []) {
    if (!result && !children.length) return [];
    const byId = new Map(nodes.map((node) => [node.id, node]));
    const source = byId.get(sourceId);
    if (!source) return [];
    const gap = 36;
    function freeTop(left: number, top: number, width: number, height: number) {
        const column = nodes.filter((node) => node.position.x < left + width && node.position.x + node.width > left && node.position.y + node.height + gap > top);
        for (const node of column.sort((first, second) => first.position.y - second.position.y)) {
            if (node.position.y >= top + height + gap) break;
            top = Math.max(top, node.position.y + node.height + gap);
        }
        return top;
    }

    const placed: CanvasNodeData[] = [];
    if (result) {
        const left = source.position.x + source.width + 96;
        const top = source.position.y + (source.height - result.height) / 2;
        placed.push({ ...result, position: { x: left, y: freeTop(left, top, result.width, result.height) } });
    }
    if (!children.length) return placed;
    const fresh = children.filter((child) => !byId.has(child.id));
    const parent = placed[0] || source;
    const left = parent.position.x + parent.width + 120;
    const cellWidth = Math.max(0, ...fresh.map((child) => child.width));
    const cellHeight = Math.max(0, ...fresh.map((child) => child.height));
    const rows = Math.ceil(fresh.length / 2);
    const top = rows ? freeTop(left, parent.position.y, fresh.length > 1 ? cellWidth * 2 + gap : cellWidth, rows * (cellHeight + gap) - gap) : 0;
    let index = 0;
    for (const child of children) {
        const previous = byId.get(child.id);
        if (previous) {
            placed.push({ ...child, position: previous.position, width: previous.width, height: previous.height });
            continue;
        }
        placed.push({ ...child, position: { x: left + (index % 2) * (cellWidth + gap), y: top + Math.floor(index / 2) * (cellHeight + gap) } });
        index++;
    }
    return placed;
}

export function getNodeBounds(nodes: CanvasNodeData[]) {
    return nodes.reduce(
        (bounds, node) => ({
            left: Math.min(bounds.left, node.position.x),
            top: Math.min(bounds.top, node.position.y),
            right: Math.max(bounds.right, node.position.x + node.width),
            bottom: Math.max(bounds.bottom, node.position.y + node.height),
        }),
        { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity },
    );
}

export function findGroupDropTarget(movedIds: Set<string>, nodes: CanvasNodeData[]) {
    if (nodes.some((node) => movedIds.has(node.id) && node.type === CanvasNodeType.Group)) return null;

    const movingNodes = nodes.filter((node) => movedIds.has(node.id) && node.type !== CanvasNodeType.Group);
    return [...nodes].reverse().find((group) => {
        if (group.type !== CanvasNodeType.Group || movedIds.has(group.id)) return false;
        return movingNodes.some((node) => {
            const centerX = node.position.x + node.width / 2;
            const centerY = node.position.y + node.height / 2;
            return centerX >= group.position.x && centerX <= group.position.x + group.width && centerY >= group.position.y && centerY <= group.position.y + group.height;
        });
    }) || null;
}

export function snapNodesIntoGroup(movedIds: Set<string>, nodes: CanvasNodeData[], group: CanvasNodeData) {
    const movingNodes = nodes.filter((node) => movedIds.has(node.id) && node.type !== CanvasNodeType.Group);
    if (!movingNodes.length) return nodes;

    const bounds = getNodeBounds(movingNodes);
    const left = group.position.x + GROUP_PADDING;
    const top = group.position.y + GROUP_PADDING;
    const right = group.position.x + group.width - GROUP_PADDING;
    const bottom = group.position.y + group.height - GROUP_PADDING;
    const dx = bounds.left < left ? left - bounds.left : bounds.right > right ? right - bounds.right : 0;
    const dy = bounds.top < top ? top - bounds.top : bounds.bottom > bottom ? bottom - bounds.bottom : 0;

    return nodes.map((node) => {
        if (!movedIds.has(node.id) || node.type === CanvasNodeType.Group) return node;
        return {
            ...node,
            position: { x: node.position.x + dx, y: node.position.y + dy },
            metadata: { ...node.metadata, groupId: group.id },
        };
    });
}

export function findContainingGroupId(node: CanvasNodeData, nodes: CanvasNodeData[]) {
    const centerX = node.position.x + node.width / 2;
    const centerY = node.position.y + node.height / 2;
    return [...nodes].reverse().find((group) => group.type === CanvasNodeType.Group && centerX >= group.position.x && centerX <= group.position.x + group.width && centerY >= group.position.y && centerY <= group.position.y + group.height)?.id;
}
