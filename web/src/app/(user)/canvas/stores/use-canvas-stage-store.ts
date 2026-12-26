import { useCallback, useSyncExternalStore } from "react";
import type { CanvasAlignmentGuides } from "../utils/canvas-alignment";
import { create, useStore } from "zustand";

import type { Position, SelectionBox, ViewportTransform } from "../types";

export type NodeResizeSize = { width: number; height: number; position: Position };

/** 读取某个节点的尺寸预览：批量缩放时取 sizes 里的那份，单节点缩放时取预览本身。 */
export function getResizeSizeFor(state: Pick<CanvasStageStore, "resizePreview">, nodeId: string): NodeResizeSize | null {
    const preview = state.resizePreview;
    if (!preview) return null;
    return preview.sizes?.[nodeId] ?? (preview.nodeId === nodeId ? preview : null);
}

type CanvasStageStore = {
    /** 实时视口。平移缩放每帧都变，放在 React 渲染树之外，只有世界层等少数订阅者跟着重渲染。 */
    viewport: ViewportTransform;
    /** 拖拽中的节点位置，只影响被拖动的节点和连线；松手后写回 nodes 并清空。 */
    dragPositions: Readonly<Record<string, Position>>;
    alignmentGuides?: CanvasAlignmentGuides;
    /** 拉连线时的指针位置（世界坐标），只有临时连线重渲染。 */
    connectionCursor: Position;
    /** 框选矩形，每帧都在变，由选框组件自己订阅。 */
    selectionBox: SelectionBox | null;
    /** 空格/中键平移进行中。 */
    panning: boolean;
    draggingNode: boolean;
    /** 悬停中的节点。放在这里而不是页面 state：悬停换节点时只有相关的几个节点和连线重渲染，页面不跟着重渲染。 */
    hoveredNodeId: string | null;
    setViewport: (viewport: ViewportTransform) => void;
    setDragPositions: (positions: Readonly<Record<string, Position>>, alignmentGuides?: CanvasAlignmentGuides) => void;
    setConnectionCursor: (position: Position) => void;
    setSelectionBox: (box: SelectionBox | null) => void;
    setPanning: (panning: boolean) => void;
    setHoveredNodeId: (nodeId: string | null) => void;
    /** 调整大小中的节点尺寸预览：nodeId/width/height/position 是被拖节点的实时值；批量缩放时 sizes 存所有选中节点的目标尺寸。松手后写回 nodes 并清空。 */
    resizePreview: (NodeResizeSize & { nodeId: string; sizes?: Readonly<Record<string, NodeResizeSize>> }) | null;
    setResizePreview: (preview: CanvasStageStore["resizePreview"], alignmentGuides?: CanvasAlignmentGuides) => void;
};

export const useCanvasStageStore = create<CanvasStageStore>((set) => ({
    viewport: { x: 0, y: 0, k: 1 },
    dragPositions: {},
    connectionCursor: { x: 0, y: 0 },
    selectionBox: null,
    panning: false,
    draggingNode: false,
    hoveredNodeId: null,
    resizePreview: null,
    setViewport: (viewport) => set({ viewport }),
    setDragPositions: (dragPositions, alignmentGuides) => set({ dragPositions, alignmentGuides }),
    setConnectionCursor: (connectionCursor) => set({ connectionCursor }),
    setSelectionBox: (selectionBox) => set({ selectionBox }),
    setPanning: (panning) => set({ panning }),
    setHoveredNodeId: (hoveredNodeId) => set({ hoveredNodeId }),
    setResizePreview: (resizePreview, alignmentGuides) => set({ resizePreview, alignmentGuides }),
}));

const isCompact = (state: CanvasStageStore) => state.viewport.k < 0.4;

type NodeStage = Pick<CanvasStageStore, "hoveredNodeId" | "resizePreview">;

const dragListeners = new Map<string, Set<() => void>>();

export function subscribeNodeDrag(id: string, notify: () => void) {
    const listeners = dragListeners.get(id) ?? new Set<() => void>();
    listeners.add(notify);
    dragListeners.set(id, listeners);
    return () => {
        listeners.delete(notify);
        if (!listeners.size) dragListeners.delete(id);
    };
}

export function useNodeDragPosition(id?: string) {
    const subscribe = useCallback((notify: () => void) => id === undefined ? () => {} : subscribeNodeDrag(id, notify), [id]);
    return useSyncExternalStore(subscribe, () => id === undefined ? undefined : useCanvasStageStore.getState().dragPositions[id], () => undefined);
}

type NodeListener = (state: CanvasStageStore, previous: CanvasStageStore) => void;
const nodeListeners = new Set<NodeListener>();
const nodeStage = {
    getState: useCanvasStageStore.getState,
    getInitialState: useCanvasStageStore.getInitialState,
    subscribe(listener: NodeListener) {
        nodeListeners.add(listener);
        return () => { nodeListeners.delete(listener); };
    },
};

useCanvasStageStore.subscribe((state, previous) => {
    if (state.dragPositions !== previous.dragPositions) {
        const ids = new Set([...Object.keys(previous.dragPositions), ...Object.keys(state.dragPositions)]);
        for (const id of ids) {
            if (state.dragPositions[id] !== previous.dragPositions[id]) dragListeners.get(id)?.forEach((notify) => notify());
        }
    }
    if (state.hoveredNodeId === previous.hoveredNodeId && state.resizePreview === previous.resizePreview && isCompact(state) === isCompact(previous)) return;
    nodeListeners.forEach((listener) => listener(state, previous));
});

export function useNodeStage<Value>(select: (state: NodeStage) => Value) {
    return useStore(nodeStage, select);
}

export function useCompactViewport(enabled = true) {
    return useStore(nodeStage, (state) => enabled && isCompact(state));
}
