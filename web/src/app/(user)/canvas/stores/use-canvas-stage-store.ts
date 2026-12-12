import { create } from "zustand";

import type { Position, SelectionBox, ViewportTransform } from "../types";

type CanvasStageStore = {
    /** 实时视口。平移缩放每帧都变，放在 React 渲染树之外，只有世界层等少数订阅者跟着重渲染。 */
    viewport: ViewportTransform;
    /** 拖拽中的节点位置，只影响被拖动的节点和连线；松手后写回 nodes 并清空。 */
    dragPositions: Readonly<Record<string, Position>>;
    /** 拉连线时的指针位置（世界坐标），只有临时连线重渲染。 */
    connectionCursor: Position;
    /** 框选矩形，每帧都在变，由选框组件自己订阅。 */
    selectionBox: SelectionBox | null;
    /** 空格/中键平移进行中。 */
    panning: boolean;
    /** 悬停中的节点。放在这里而不是页面 state：悬停换节点时只有相关的几个节点和连线重渲染，页面不跟着重渲染。 */
    hoveredNodeId: string | null;
    setViewport: (viewport: ViewportTransform) => void;
    setDragPositions: (positions: Readonly<Record<string, Position>>) => void;
    setConnectionCursor: (position: Position) => void;
    setSelectionBox: (box: SelectionBox | null) => void;
    setPanning: (panning: boolean) => void;
    setHoveredNodeId: (nodeId: string | null) => void;
    /** 调整大小中的节点尺寸预览，同一时间只有一个节点在调整；松手后写回 nodes 并清空。 */
    resizePreview: { nodeId: string; width: number; height: number; position: Position } | null;
    setResizePreview: (preview: CanvasStageStore["resizePreview"]) => void;
};

export const useCanvasStageStore = create<CanvasStageStore>((set) => ({
    viewport: { x: 0, y: 0, k: 1 },
    dragPositions: {},
    connectionCursor: { x: 0, y: 0 },
    selectionBox: null,
    panning: false,
    hoveredNodeId: null,
    resizePreview: null,
    setViewport: (viewport) => set({ viewport }),
    setDragPositions: (dragPositions) => set({ dragPositions }),
    setConnectionCursor: (connectionCursor) => set({ connectionCursor }),
    setSelectionBox: (selectionBox) => set({ selectionBox }),
    setPanning: (panning) => set({ panning }),
    setHoveredNodeId: (hoveredNodeId) => set({ hoveredNodeId }),
    setResizePreview: (resizePreview) => set({ resizePreview }),
}));
