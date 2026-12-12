import { memo } from "react";
import type { MouseEvent as ReactMouseEvent } from "react";

import { canvasThemes } from "@/lib/canvas-theme";
import { useThemeStore } from "@/stores/use-theme-store";
import { useCanvasStageStore } from "../stores/use-canvas-stage-store";
import type { CanvasConnection, CanvasNodeData, ConnectionHandle } from "../types";

export const ConnectionPath = memo(function ConnectionPath({
    connection,
    from,
    to,
    active,
    onSelect,
    onContextMenu,
}: {
    connection: CanvasConnection;
    from: CanvasNodeData;
    to: CanvasNodeData;
    active: boolean;
    onSelect: (connectionId: string) => void;
    onContextMenu?: (event: ReactMouseEvent<SVGPathElement>, connectionId: string) => void;
}) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    // 端点在拖拽或调整大小中时位置和尺寸来自舞台 store，只有连着当前节点的连线会重渲染。
    const fromPreview = useCanvasStageStore((state) => (state.resizePreview?.nodeId === from.id ? state.resizePreview : null));
    const toPreview = useCanvasStageStore((state) => (state.resizePreview?.nodeId === to.id ? state.resizePreview : null));
    const fromDrag = useCanvasStageStore((state) => state.dragPositions[from.id]);
    const toDrag = useCanvasStageStore((state) => state.dragPositions[to.id]);
    // 悬停高亮由连线自己订阅：悬停换节点时只有连着的那几条重渲染，页面不跟着重渲染。
    const hoverActive = useCanvasStageStore((state) => state.hoveredNodeId === from.id || state.hoveredNodeId === to.id);
    const highlighted = active || hoverActive;
    const fromPosition = fromPreview?.position ?? fromDrag ?? from.position;
    const toPosition = toPreview?.position ?? toDrag ?? to.position;
    const startX = fromPosition.x + (fromPreview ?? from).width;
    const startY = fromPosition.y + (fromPreview ?? from).height / 2;
    const endX = toPosition.x;
    const endY = toPosition.y + (toPreview ?? to).height / 2;
    const dx = Math.abs(endX - startX);
    const curvature = Math.max(dx * 0.5, 50);
    const pathD = `M ${startX} ${startY} C ${startX + curvature} ${startY}, ${endX - curvature} ${endY}, ${endX} ${endY}`;

    return (
        <g>
            <path
                data-connection-id={connection.id}
                d={pathD}
                stroke="transparent"
                strokeWidth="16"
                fill="none"
                style={{ cursor: "pointer", pointerEvents: "stroke" }}
                onClick={(event) => {
                    event.stopPropagation();
                    onSelect(connection.id);
                }}
                onContextMenu={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    onContextMenu?.(event, connection.id);
                }}
            />
            <path
                d={pathD}
                stroke={highlighted ? theme.node.activeStroke : theme.node.muted}
                strokeWidth={highlighted ? 3 : 2}
                strokeOpacity={highlighted ? 1 : 0.82}
                fill="none"
                style={{ filter: highlighted ? `drop-shadow(0 0 8px ${theme.node.activeStroke}66)` : undefined, pointerEvents: "none" }}
            />
        </g>
    );
});

export function ActiveConnectionPath({ node, handle, target }: { node?: CanvasNodeData; handle: ConnectionHandle; target?: CanvasNodeData }) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const mouseWorld = useCanvasStageStore((state) => state.connectionCursor);
    if (!node) return null;

    const startX = handle.handleType === "source" ? node.position.x + node.width : mouseWorld.x;
    const startY = handle.handleType === "source" ? node.position.y + node.height / 2 : mouseWorld.y;
    const endX = handle.handleType === "source" ? mouseWorld.x : node.position.x;
    const endY = handle.handleType === "source" ? mouseWorld.y : node.position.y + node.height / 2;
    const snappedStartX = handle.handleType === "target" && target ? target.position.x + target.width : startX;
    const snappedStartY = handle.handleType === "target" && target ? target.position.y + target.height / 2 : startY;
    const snappedEndX = handle.handleType === "source" && target ? target.position.x : endX;
    const snappedEndY = handle.handleType === "source" && target ? target.position.y + target.height / 2 : endY;
    const distance = Math.abs(snappedEndX - snappedStartX);
    const pathD = `M ${snappedStartX} ${snappedStartY} C ${snappedStartX + distance * 0.5} ${snappedStartY}, ${snappedEndX - distance * 0.5} ${snappedEndY}, ${snappedEndX} ${snappedEndY}`;

    return <path d={pathD} stroke={theme.node.activeStroke} strokeWidth="2" fill="none" strokeDasharray="5,5" />;
}
