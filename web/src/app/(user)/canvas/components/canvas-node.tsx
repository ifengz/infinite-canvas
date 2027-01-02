"use client";

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import dynamic from "next/dynamic";
import { useParams } from "next/navigation";
import { Tooltip } from "antd";
import { ChevronRight, CirclePlay, Image as ImageIcon, ImageOff, Maximize2, Music2, Pause, Play, RefreshCw, Settings, Star, Video, X } from "lucide-react";

import { canvasThemes } from "@/lib/canvas-theme";
import { imagePreviewLongEdge } from "@/lib/image-thumbnail";
import { formatBytes, formatDuration } from "@/lib/image-utils";
import { DESKTOP_LAYERS } from "@/lib/kie-models";
import { retryImageWithProxy } from "@/services/image-storage";
import { useThemeStore } from "@/stores/use-theme-store";
import { markGuideStep, useCanvasGuide, useGuideProgress } from "../stores/use-canvas-guide";
import { getResizeSizeFor, subscribeNodeDrag, useCanvasStageStore, useCompactViewport, useNodeDragPosition, useNodeStage, type NodeResizeSize } from "../stores/use-canvas-stage-store";
import { useImagePreview } from "../utils/use-image-preview";
import { LayerStackContent } from "./canvas-layer-node-content";
import { CanvasResourceMentionTextarea } from "./canvas-resource-mention-textarea";
import { NODE_DEFAULT_SIZE } from "../constants";
import { CanvasNodeType, type CanvasNodeData, type Position, type ViewportTransform } from "../types";
import { canvasDockSpace, clampOverlayCenter, editorMaxHeight, editorOffset, useOverlaySize } from "../utils/canvas-overlay";
import { alignResize, type CanvasAlignmentContext } from "../utils/canvas-alignment";
import { isCanvasImageNodeType } from "../utils/canvas-panorama";
import type { CanvasResourceReference } from "../utils/canvas-resource-references";

type ResizeCorner = "top-left" | "top-right" | "bottom-left" | "bottom-right";
const selectionBlue = "#2f80ff";
const CanvasPanoramaViewer = dynamic(() => import("./canvas-panorama-viewer"), { ssr: false, loading: () => null });

type CanvasNodeProps = {
    data: CanvasNodeData;
    viewportSize: { width: number; height: number };
    isSelected: boolean;
    isRelated: boolean;
    isFocusRelated: boolean;
    /** 每个节点连着的节点，用来算悬停高亮。 */
    relatedIdsByNodeId: ReadonlyMap<string, ReadonlySet<string>>;
    isConnectionTarget: boolean;
    isConnecting: boolean;
    referenceSelectionState?: "target" | "disabled" | "available";
    showPanel: boolean;
    showImageInfo: boolean;
    mentionReferences?: CanvasResourceReference[];
    /** 面板打开时由页面算好的内容；每次页面渲染都是新元素，所以只有这一个节点跟着重渲染。 */
    panel?: ReactNode;
    nodeContent?: ReactNode;
    batchCount?: number;
    groupChildCount?: number;
    isGroupDropTarget?: boolean;
    batchExpanded?: boolean;
    batchClosing?: boolean;
    batchOpening?: boolean;
    batchRecovering?: boolean;
    batchMotion?: { x: number; y: number; index: number };
    onMouseDown: (event: React.MouseEvent, nodeId: string) => void;
    getAlignmentContext: (movingIds: Set<string>) => CanvasAlignmentContext | null;
    /** 多选缩放时返回所有选中节点快照（至少两个时才算批量）。稳定引用，读 ref。 */
    getResizeTargets: () => CanvasNodeData[];
    onHoverStart: (nodeId: string) => void;
    onHoverEnd: (nodeId: string) => void;
    onConnectStart: (event: React.MouseEvent, nodeId: string, handleType: "source" | "target") => void;
    onResize: (nodeId: string, width: number, height: number, position?: Position, loadedNode?: CanvasNodeData) => void;
    onContentChange: (nodeId: string, content: string) => void;
    onTitleChange: (nodeId: string, title: string) => void;
    onToggleBatch?: (nodeId: string) => void;
    onToggleLayerPanel?: (nodeId: string, open: boolean) => void;
    onSetBatchPrimary?: (node: CanvasNodeData) => void;
    onRetry?: (node: CanvasNodeData) => void;
    onConvertDraft?: (node: CanvasNodeData) => Promise<void>;
    isConvertingDraft?: boolean;
    onViewImage?: (node: CanvasNodeData) => void;
    onSelectReference?: (nodeId: string) => void;
    onContextMenu: (event: React.MouseEvent, nodeId: string) => void;
};

type NodeContentRendererProps = {
    node: CanvasNodeData;
    theme: (typeof canvasThemes)[keyof typeof canvasThemes];
    isSelected: boolean;
    isEditingContent: boolean;
    textareaRef: React.RefObject<HTMLTextAreaElement | null>;
    isBatchRoot: boolean;
    batchCount: number;
    batchExpanded: boolean;
    batchOpening: boolean;
    batchRecovering: boolean;
    nodeContent?: ReactNode;
    // 低缩放下且未悬停/选中：只渲染轻量内容
    compact?: boolean;
    onResize: CanvasNodeProps["onResize"];
    onContentChange: (nodeId: string, content: string) => void;
    onStopEditing: () => void;
    mentionReferences: CanvasResourceReference[];
    onRetry?: (node: CanvasNodeData) => void;
    onConvertDraft?: (node: CanvasNodeData) => Promise<void>;
    isConvertingDraft?: boolean;
    onViewImage?: (node: CanvasNodeData) => void;
    onToggleBatch?: () => void;
    onToggleLayerPanel?: () => void;
    panelOpen?: boolean;
    onSetBatchPrimary?: () => void;
    onMoveStart?: (event: React.MouseEvent<HTMLButtonElement>) => void;
};

const skipPanelSubscription = () => () => {};

function canInlineText(data: CanvasNodeData) {
    if (data.type !== CanvasNodeType.Text || data.metadata?.status || data.metadata?.layers?.length) return false;
    const label = data.metadata?.content || "双击编辑文字";
    const fontSize = data.metadata?.fontSize || 14;
    // 等宽字体的 ASCII 字符按 0.8em 留量，其余文字按全角宽度估计。
    const width = label.length * fontSize * (/^[ -~]+$/.test(label) ? 0.8 : 1);
    return width + 40 <= data.width && 2 * fontSize + 40 <= data.height && !/[\r\n\t]/.test(label);
}

// 独立的短文本和普通图片在交互时才挂载编辑控件和舞台订阅。
export const CanvasNode = React.memo(function CanvasNode(props: CanvasNodeProps) {
    const { data } = props;
    const [interactive, setInteractive] = useState(false);
    const meta = data.metadata;
    // 外链保留同一个 ImageContent，避免悬停反复触发原图、代理重试。
    const simpleImage = data.type === CanvasNodeType.Image && meta?.content && /^(?:blob:|data:image\/|\/(?!\/))/.test(meta.content) &&
        (!meta.status || meta.status === "success") &&
        !meta.isBatchRoot && !meta.batchRootId && !meta.layers?.length && !props.showImageInfo;
    if ((!simpleImage && !canInlineText(data)) || interactive || props.isSelected || props.isFocusRelated || props.isConnecting ||
        props.referenceSelectionState || props.showPanel || props.relatedIdsByNodeId.has(data.id) || meta?.groupId) {
        return <InteractiveNode {...props} setInteractive={setInteractive} />;
    }
    if (simpleImage) {
        return (
            <div
                data-node-id={data.id}
                data-idle-title={data.title || "未命名节点"}
                className="node-element absolute z-10 select-none rounded-3xl border"
                style={{ left: data.position.x, top: data.position.y, width: data.width, height: data.height, borderColor: "var(--canvas-image-border)" }}
                onMouseEnter={() => { setInteractive(true); props.onHoverStart(data.id); }}
                onMouseDown={(event) => props.onMouseDown(event, data.id)}
                onDoubleClick={(event) => { event.stopPropagation(); props.onViewImage?.(data); }}
                onContextMenu={(event) => props.onContextMenu(event, data.id)}
            >
                <ImageContent node={data} isBatchRoot={false} batchCount={0} batchExpanded={false} batchOpening={false} batchRecovering={false} onResize={props.onResize} />
            </div>
        );
    }
    const fontSize = data.metadata?.fontSize || 14;
    return (
        <div
            data-node-id={data.id}
            data-idle-title={data.title || "未命名节点"}
            data-inline-text=""
            className="node-element absolute z-10 select-none whitespace-pre-wrap rounded-3xl border-2 p-4 font-mono"
            style={{
                left: data.position.x, top: data.position.y, width: data.width, height: data.height,
                fontSize, lineHeight: Math.round(fontSize * 1.65) + "px",
                color: data.metadata?.content ? undefined : "var(--canvas-text-placeholder)",
            }}
            onMouseEnter={() => { setInteractive(true); props.onHoverStart(data.id); }}
            onMouseDown={(event) => props.onMouseDown(event, data.id)}
            onContextMenu={(event) => props.onContextMenu(event, data.id)}
        >
            {data.metadata?.content || "双击编辑文字"}
        </div>
    );
});

function InteractiveNode({
    setInteractive,
    data,
    viewportSize,
    isSelected,
    isRelated: isSelectionRelated,
    isFocusRelated,
    relatedIdsByNodeId,
    isConnectionTarget,
    isConnecting,
    referenceSelectionState,
    showPanel,
    showImageInfo,
    mentionReferences = [],
    panel,
    nodeContent,
    batchCount = 0,
    groupChildCount = 0,
    isGroupDropTarget = false,
    batchExpanded = false,
    batchClosing = false,
    batchOpening = false,
    batchRecovering = false,
    batchMotion,
    onMouseDown,
    onHoverStart,
    onHoverEnd,
    onConnectStart,
    getAlignmentContext,
    getResizeTargets,
    onResize,
    onContentChange,
    onTitleChange,
    onToggleBatch,
    onToggleLayerPanel,
    onSetBatchPrimary,
    onRetry,
    onConvertDraft,
    isConvertingDraft,
    onViewImage,
    onSelectReference,
    onContextMenu,
}: CanvasNodeProps & { setInteractive: (active: boolean) => void }) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const { ref: panelRef, size: panelSize } = useOverlaySize<HTMLDivElement>(showPanel ? data.id : false);
    // 拖拽和调整大小中的位置来自舞台 store：每帧只有当前节点重渲染，页面不用跟着渲染。
    const dragPosition = useNodeDragPosition(showPanel ? data.id : undefined);
    const elementRef = useRef<HTMLDivElement>(null);
    React.useLayoutEffect(() => {
        const element = elementRef.current;
        if (!element || showPanel) return;
        const syncPosition = () => {
            const moved = useCanvasStageStore.getState().dragPositions[data.id];
            element.style.translate = moved ? `${moved.x - data.position.x}px ${moved.y - data.position.y}px` : "";
        };
        syncPosition();
        const unsubscribe = subscribeNodeDrag(data.id, syncPosition);
        return () => {
            unsubscribe();
            element.style.translate = "";
        };
    }, [data.id, data.position, showPanel]);
    const resizeSize = useNodeStage((state) => getResizeSizeFor(state, data.id));
    const position = resizeSize?.position ?? dragPosition ?? data.position;
    const nodeWidth = resizeSize?.width ?? data.width;
    const nodeHeight = resizeSize?.height ?? data.height;
    const contentNode = useMemo(() => nodeWidth === data.width && nodeHeight === data.height ? data : { ...data, width: nodeWidth, height: nodeHeight }, [data, nodeHeight, nodeWidth]);
    // 面板贴边收拢的位置依赖视口。平移期间沿用平移开始前的视口：跟着每帧改 left 会让浏览器每帧重算整页的合成层，开销和节点数成正比；平移结束后再收拢。
    const settledPanelViewport = useRef<ViewportTransform | null>(null);
    const panelViewport = React.useSyncExternalStore(showPanel ? useCanvasStageStore.subscribe : skipPanelSubscription, () => {
        if (!showPanel) return null;
        const state = useCanvasStageStore.getState();
        if (!state.panning) settledPanelViewport.current = state.viewport;
        return settledPanelViewport.current;
    }, () => null);
    const promptPanel = (!data.metadata?.layers?.length || Boolean(data.metadata?.pixelEditComposite)) && data.type !== CanvasNodeType.Config;
    const panelBottom = panelViewport ? panelViewport.y + (position.y + nodeHeight) * panelViewport.k : 0;
    const desktopPanel = data.metadata?.model === DESKTOP_LAYERS && Boolean(data.metadata.layers?.length) && !data.metadata.pixelEditComposite;
    const panelOffset = (promptPanel || desktopPanel) && panelViewport ? editorOffset(panelBottom, viewportSize) : "0px";
    let panelLeft: string | number = "50%";
    if (panelViewport && panelSize.width) {
        const { x, k } = panelViewport;
        let center = x + (position.x + nodeWidth / 2) * k;
        if (desktopPanel && panelBottom + panelSize.height > viewportSize.height - canvasDockSpace(viewportSize.width)) {
            // 下方放不下时贴到较宽的一侧，给图层显隐和排序留出空间。
            const side = center <= viewportSize.width / 2 ? 1 : -1;
            center += side * ((nodeWidth * k + panelSize.width) / 2 + 12);
        }
        panelLeft = (clampOverlayCenter(center, panelSize.width, viewportSize.width) - x) / k - position.x;
    }
    const [isEditingContent, setIsEditingContent] = useState(false);
    const [isEditingTitle, setIsEditingTitle] = useState(false);
    const [titleDraft, setTitleDraft] = useState(data.title || "");
    const isGroup = data.type === CanvasNodeType.Group;
    const hasImageContent = isCanvasImageNodeType(data.type) && Boolean(data.metadata?.content);
    const hasVideoContent = data.type === CanvasNodeType.Video && Boolean(data.metadata?.content);
    const hasAudioContent = data.type === CanvasNodeType.Audio && Boolean(data.metadata?.content);
    const isBatchRoot = isCanvasImageNodeType(data.type) && Boolean(data.metadata?.isBatchRoot) && batchCount > 1;
    const isBatchChild = isCanvasImageNodeType(data.type) && Boolean(data.metadata?.batchRootId);
    // 悬停高亮在节点内部订阅舞台 store：悬停换节点时只有相关的几个节点重渲染，页面不跟着重渲染。
    const hovered = useNodeStage((state) => state.hoveredNodeId === data.id);
    const isHoverRelated = useNodeStage((state) => relatedIdsByNodeId.get(state.hoveredNodeId ?? "")?.has(data.id) === true);
    const isRelated = isSelectionRelated || isHoverRelated;
    const isActive = isConnectionTarget || isSelected || isFocusRelated || hovered;
    // 缩得很小时节点上的文字和手柄都看不清：没被悬停或选中的节点只保留内容本身，上千个节点同屏时轻得多。
    const shortText = canInlineText(data);
    const plainImage = data.type === CanvasNodeType.Image && hasImageContent && !isBatchRoot && !isBatchChild && !data.metadata?.layers?.length;
    const idle = !isActive && !isConnecting && !isEditingContent && !isEditingTitle && !referenceSelectionState && !showPanel && !resizeSize;
    const idlePreview = idle && !isRelated && (shortText || plainImage);
    const compactViewport = useCompactViewport(!idlePreview);
    const compact = idlePreview || (compactViewport && idle);
    const fontSize = data.metadata?.fontSize || 14;
    const label = data.type === CanvasNodeType.Text ? data.metadata?.content || "双击编辑文字" : "";
    const activeBorder = isSelected || isConnectionTarget ? selectionBlue : `${selectionBlue}80`;
    const imageBorderColor = isActive ? activeBorder : isRelated ? theme.node.related : theme.node.faint;
    // 蓝边只出现在少数高亮节点：仅这些节点订阅缩放，用 1/k 补偿边宽；其余节点 selector 恒为 1，缩放时不重渲染。
    const edgeScale = useCanvasStageStore((state) => isActive || isRelated || isGroupDropTarget ? 1 / state.viewport.k : 1);
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const titleInputRef = useRef<HTMLInputElement>(null);
    const resizeRef = useRef({
        isResizing: false,
        alignment: null as CanvasAlignmentContext | null,
        corner: "bottom-right" as ResizeCorner,
        startX: 0,
        startY: 0,
        startLeft: 0,
        startTop: 0,
        startWidth: 0,
        startHeight: 0,
        keepRatio: false,
        ratio: 1,
    });

    useLayoutEffect(() => {
        const { naturalWidth, naturalHeight, clientTaskId, isBatchRoot, batchRootId } = data.metadata || {};
        if ((data.type === CanvasNodeType.Image || data.type === CanvasNodeType.Video) && clientTaskId && !isBatchRoot && !batchRootId && naturalWidth && naturalHeight) resizeRef.current.ratio = naturalWidth / naturalHeight;
    }, [data.type, data.metadata?.clientTaskId, data.metadata?.isBatchRoot, data.metadata?.batchRootId, data.metadata?.naturalWidth, data.metadata?.naturalHeight]);

    useEffect(() => {
        setTitleDraft(data.title || "");
    }, [data.title]);

    useEffect(() => {
        if (!isEditingTitle) return;
        titleInputRef.current?.focus();
        titleInputRef.current?.select();
    }, [isEditingTitle]);

    const finishTitleEditing = useCallback(() => {
        const title = titleDraft.trim() || data.title || "未命名节点";
        setTitleDraft(title);
        setIsEditingTitle(false);
        if (title !== data.title) onTitleChange(data.id, title);
    }, [data.id, data.title, onTitleChange, titleDraft]);

    useEffect(() => {
        if (!isEditingTitle) return;
        const handleOutsidePointerDown = (event: PointerEvent) => {
            const target = event.target;
            if (target instanceof Node && titleInputRef.current?.contains(target)) return;
            finishTitleEditing();
        };
        window.addEventListener("pointerdown", handleOutsidePointerDown, true);
        return () => window.removeEventListener("pointerdown", handleOutsidePointerDown, true);
    }, [finishTitleEditing, isEditingTitle]);

    useEffect(() => {
        const textarea = textareaRef.current;
        if (!textarea) return;
        const handleWheel = (event: WheelEvent) => event.stopPropagation();
        textarea.addEventListener("wheel", handleWheel, { passive: false });
        return () => textarea.removeEventListener("wheel", handleWheel);
    }, [data.type, isEditingContent]);

    useEffect(() => {
        if (!isEditingContent) return;
        const textarea = textareaRef.current;
        textarea?.focus();
        textarea?.setSelectionRange(textarea.value.length, textarea.value.length);
    }, [isEditingContent]);

    useEffect(() => {
        if (!isEditingContent) return;

        const handleOutsidePointerDown = (event: PointerEvent) => {
            const target = event.target;
            if (!(target instanceof Node)) return;
            if (isEditingContent && textareaRef.current?.contains(target)) return;

            setIsEditingContent(false);
        };

        window.addEventListener("pointerdown", handleOutsidePointerDown, true);
        return () => window.removeEventListener("pointerdown", handleOutsidePointerDown, true);
    }, [isEditingContent]);

    const resizeFrameRef = useRef<number | null>(null);
    const resizePointerRef = useRef({ x: 0, y: 0, altKey: false });
    const resizeResultRef = useRef<{ width: number; height: number; position: Position; sizes?: Readonly<Record<string, NodeResizeSize>> } | null>(null);
    // 调整大小过程中只更新舞台 store 里的预览（本节点和相连的连线重渲染），松手才写回 nodes。
    const applyResize = useCallback(() => {
        resizeFrameRef.current = null;
        if (!resizeRef.current.isResizing) return;

        const scale = useCanvasStageStore.getState().viewport.k;
        const dx = (resizePointerRef.current.x - resizeRef.current.startX) / scale;
        const dy = (resizePointerRef.current.y - resizeRef.current.startY) / scale;
        const minWidth = 220;
        const minHeight = 160;
        const startRight = resizeRef.current.startLeft + resizeRef.current.startWidth;
        const startBottom = resizeRef.current.startTop + resizeRef.current.startHeight;
        const fromLeft = resizeRef.current.corner.includes("left");
        const fromTop = resizeRef.current.corner.includes("top");
        const rawWidth = Math.max(minWidth, resizeRef.current.startWidth + (fromLeft ? -dx : dx));
        const rawHeight = Math.max(minHeight, resizeRef.current.startHeight + (fromTop ? -dy : dy));
        const ratio = resizeRef.current.keepRatio ? resizeRef.current.ratio : 0;
        const scaledWidth = ratio ? Math.max(minWidth, minHeight * ratio, Math.abs(dx) >= Math.abs(dy) ? rawWidth : rawHeight * ratio) : rawWidth;
        const { width, height, guides } = alignResize(resizePointerRef.current.altKey ? null : resizeRef.current.alignment,
            scaledWidth, ratio ? scaledWidth / ratio : rawHeight, fromLeft, fromTop, ratio, 7 / scale);
        const position = { x: fromLeft ? startRight - width : resizeRef.current.startLeft, y: fromTop ? startBottom - height : resizeRef.current.startTop };

        // 多选缩放：被拖节点按自身尺寸变化的比例，同步算出所有选中节点的目标尺寸，位置保持各自不动。
        const targets = getResizeTargets();
        let sizes: Record<string, NodeResizeSize> | undefined;
        if (targets.length > 1 && targets.some((node) => node.id === data.id)) {
            const scaleX = width / resizeRef.current.startWidth;
            const scaleY = height / resizeRef.current.startHeight;
            sizes = {};
            for (const node of targets) {
                sizes[node.id] = node.id === data.id
                    ? { width, height, position }
                    : { width: Math.round(node.width * scaleX), height: Math.round(node.height * scaleY), position: node.position };
            }
        }

        resizeResultRef.current = { width, height, position, sizes };
        useCanvasStageStore.getState().setResizePreview({ nodeId: data.id, width, height, position, sizes }, guides);
    }, [data.id, getResizeTargets]);

    const handleResizeUpRef = useRef<(event?: MouseEvent) => void>(() => {});
    const handleResizeCancel = useCallback(() => { handleResizeUpRef.current(); }, []);

    // 高回报率鼠标的 mousemove 远多于帧数，按帧合并后再写尺寸。
    const handleResizeMove = useCallback(
        (event: MouseEvent) => {
            if (!resizeRef.current.isResizing) return;
            // 在窗口外松手等场景收不到 mouseup：发现左键已松开立即收尾
            if ((event.buttons & 1) === 0) {
                handleResizeUpRef.current(event);
                return;
            }
            resizePointerRef.current = { x: event.clientX, y: event.clientY, altKey: event.altKey };
            if (resizeFrameRef.current == null) resizeFrameRef.current = requestAnimationFrame(applyResize);
        },
        [applyResize],
    );

    const handleResizeUp = useCallback((event?: MouseEvent) => {
        // 先解绑所有监听，任何后续计算异常都不会把缩放留在卡死状态
        window.removeEventListener("mousemove", handleResizeMove);
        window.removeEventListener("mouseup", handleResizeUp, true);
        window.removeEventListener("pointercancel", handleResizeCancel, true);
        window.removeEventListener("blur", handleResizeCancel);
        const hadPending = resizeFrameRef.current != null || resizeResultRef.current != null;
        if (resizeFrameRef.current != null) {
            cancelAnimationFrame(resizeFrameRef.current);
            resizeFrameRef.current = null;
        }
        try {
            if (hadPending) {
                if (event) resizePointerRef.current = { x: event.clientX, y: event.clientY, altKey: event.altKey };
                applyResize();
            }
        } catch {
            useCanvasStageStore.getState().setResizePreview(null);
        } finally {
            resizeRef.current.isResizing = false;
            resizeRef.current.alignment = null;
        }
        const result = resizeResultRef.current;
        resizeResultRef.current = null;
        if (!result) {
            useCanvasStageStore.getState().setResizePreview(null);
            return;
        }
        // 写回 nodes 和清掉预览放在同一次提交里，节点不会闪回旧尺寸。
        flushSync(() => {
            if (result.sizes) {
                for (const [nodeId, size] of Object.entries(result.sizes)) onResize(nodeId, size.width, size.height, size.position);
            } else {
                onResize(data.id, result.width, result.height, result.position);
            }
            useCanvasStageStore.getState().setResizePreview(null);
        });
    }, [applyResize, data.id, handleResizeMove, onResize, handleResizeCancel]);

    handleResizeUpRef.current = handleResizeUp;

    const handleResizeMouseDown = (event: React.MouseEvent, corner: ResizeCorner) => {
        if (event.button !== 0) return;
        event.stopPropagation();
        event.preventDefault();
        resizeRef.current = {
            isResizing: true,
            alignment: getAlignmentContext(new Set([data.id])),
            corner,
            startX: event.clientX,
            startY: event.clientY,
            startLeft: position.x,
            startTop: position.y,
            startWidth: data.width,
            startHeight: data.height,
            keepRatio: (isCanvasImageNodeType(data.type) && !data.metadata?.freeResize) || data.type === CanvasNodeType.Video,
            ratio: (data.metadata?.naturalWidth || data.width) / (data.metadata?.naturalHeight || data.height || 1),
        };
        resizeResultRef.current = null;
        resizePointerRef.current = { x: event.clientX, y: event.clientY, altKey: event.altKey };
        window.addEventListener("mousemove", handleResizeMove);
        window.addEventListener("mouseup", handleResizeUp, true);
        window.addEventListener("pointercancel", handleResizeCancel, true);
        window.addEventListener("blur", handleResizeCancel);
    };

    useEffect(() => () => {
        resizeRef.current.isResizing = false;
        resizeResultRef.current = null;
        if (resizeFrameRef.current != null) cancelAnimationFrame(resizeFrameRef.current);
        window.removeEventListener("mousemove", handleResizeMove);
        window.removeEventListener("mouseup", handleResizeUp, true);
        window.removeEventListener("pointercancel", handleResizeCancel, true);
        window.removeEventListener("blur", handleResizeCancel);
        if (useCanvasStageStore.getState().resizePreview?.nodeId === data.id) useCanvasStageStore.getState().setResizePreview(null);
    }, [data.id, handleResizeMove, handleResizeUp, handleResizeCancel]);

    if (idlePreview && shortText) {
        return (
            <div
                ref={elementRef}
                data-node-id={data.id}
                data-idle-title={data.title || "未命名节点"}
                className="node-element absolute z-10 select-none whitespace-pre-wrap rounded-3xl border-2 p-4 font-mono"
                style={{
                    left: position.x, top: position.y,
                    width: nodeWidth, height: nodeHeight, fontSize, lineHeight: Math.round(fontSize * 1.65) + "px",
                    background: theme.node.fill, borderColor: theme.node.stroke,
                    color: data.metadata?.content ? theme.node.text : theme.node.placeholder,
                }}
                onMouseEnter={() => onHoverStart(data.id)}
                onMouseLeave={() => onHoverEnd(data.id)}
                onMouseDown={(event) => onMouseDown(event, data.id)}
                onDoubleClick={(event) => { event.stopPropagation(); setIsEditingContent(true); }}
                onContextMenu={(event) => onContextMenu(event, data.id)}
            >
                {label}
            </div>
        );
    }

    return (
        <div
            ref={elementRef}
            data-node-id={data.id}
            data-idle-title={idlePreview ? data.title || "未命名节点" : undefined}
            className={`node-element absolute flex select-none flex-col transition-shadow duration-200 ${isGroup ? "z-[5]" : isSelected ? "z-50" : "z-10"} ${referenceSelectionState === "available" ? "cursor-pointer" : referenceSelectionState ? "cursor-not-allowed" : ""}`}
            style={{
                transform: `translate(${position.x}px, ${position.y}px)`,
                width: nodeWidth,
                height: nodeHeight,
                transition: "box-shadow 200ms ease",
                contain: "layout style",
            }}
            onMouseEnter={() => onHoverStart(data.id)}
            onMouseLeave={() => {
                if (!isEditingContent && !isEditingTitle && !resizeRef.current.isResizing) setInteractive(false);
                onHoverEnd(data.id);
            }}
            onMouseDownCapture={(event) => {
                if (!referenceSelectionState) return;
                event.preventDefault();
                event.stopPropagation();
                if (event.button === 0 && referenceSelectionState === "available") onSelectReference?.(data.id);
            }}
            onContextMenu={(event) => {
                if (referenceSelectionState) event.preventDefault();
                else onContextMenu(event, data.id);
            }}
        >
            {!compact && !referenceSelectionState ? <div
                className="absolute left-3 top-[-28px] z-[65] max-w-[calc(100%-24px)]"
                onMouseDown={(event) => event.stopPropagation()}
                onPointerDown={(event) => event.stopPropagation()}
            >
                {isEditingTitle ? (
                    <input
                        ref={titleInputRef}
                        value={titleDraft}
                        maxLength={64}
                        className="h-6 max-w-full border-0 border-b border-dashed bg-transparent px-0 text-left text-xs font-medium outline-none"
                        style={{ borderColor: theme.node.muted, color: theme.node.text }}
                        onChange={(event) => setTitleDraft(event.target.value)}
                        onBlur={finishTitleEditing}
                        onKeyDown={(event) => {
                            if (event.key === "Enter") finishTitleEditing();
                            if (event.key === "Escape") {
                                setTitleDraft(data.title || "");
                                setIsEditingTitle(false);
                            }
                        }}
                    />
                ) : (
                    <button
                        type="button"
                        className="block max-w-full truncate border-b border-dashed border-transparent px-0 py-0.5 text-left text-xs font-medium opacity-75 transition hover:border-current hover:opacity-100"
                        style={{ color: theme.node.text }}
                        title="双击修改节点名称"
                        onDoubleClick={(event) => {
                            event.stopPropagation();
                            setIsEditingTitle(true);
                        }}
                    >
                        {data.title || "未命名节点"}
                    </button>
                )}
            </div> : null}
            {isGroup && !compact && !referenceSelectionState ? (
                <div className="pointer-events-none absolute right-3 top-[-28px] z-[65] text-xs opacity-75" style={{ color: theme.node.text }}>
                    {groupChildCount} 个节点
                </div>
            ) : null}

            <div
                className={`relative h-full w-full overflow-visible border ${isGroup ? "rounded-xl" : "rounded-3xl border-2"}`}
                style={{
                    background: isGroup ? theme.node.panel : hasImageContent || hasVideoContent ? "transparent" : theme.node.fill,
                    borderColor: isGroup ? isGroupDropTarget || isActive ? selectionBlue : theme.node.stroke : hasImageContent ? imageBorderColor : isActive ? activeBorder : isRelated ? theme.node.related : theme.node.stroke,
                    borderWidth: `${(isGroup || (hasImageContent && !isActive && !isRelated) ? 1 : 2) * edgeScale}px`,
                    boxShadow: isGroupDropTarget ? `0 0 0 ${2 * edgeScale}px ${selectionBlue}66` : isSelected && !isGroup ? `0 0 0 ${4 * edgeScale}px ${selectionBlue}26` : isActive ? `0 0 0 ${edgeScale}px ${selectionBlue}55` : isRelated ? `0 0 0 ${edgeScale}px ${theme.node.related}55` : undefined,
                }}
                onMouseDown={(event) => onMouseDown(event, data.id)}
                onDoubleClick={(event) => {
                    if (referenceSelectionState) {
                        event.preventDefault();
                        event.stopPropagation();
                        return;
                    }
                    if (isBatchRoot) {
                        event.stopPropagation();
                        onToggleBatch?.(data.id);
                        return;
                    }
                    if ((isCanvasImageNodeType(data.type) && hasImageContent) || (data.type === CanvasNodeType.Video && hasVideoContent)) {
                        event.preventDefault();
                        event.stopPropagation();
                        if (data.type === CanvasNodeType.Video && event.target instanceof HTMLVideoElement) event.target.pause();
                        onViewImage?.(data);
                        return;
                    }
                    if (data.type !== CanvasNodeType.Text) return;
                    event.stopPropagation();
                    setIsEditingContent(true);
                }}
            >
                <div
                    className={`relative flex h-full w-full items-center justify-center rounded-[inherit] ${isBatchRoot ? "overflow-visible" : "overflow-hidden"}`}
                    style={
                        {
                            background: isGroup ? "transparent" : hasImageContent || hasVideoContent ? "transparent" : theme.node.fill,
                            "--batch-from-x": `${batchMotion?.x || 0}px`,
                            "--batch-from-y": `${batchMotion?.y || 0}px`,
                            "--batch-from-rotate": `${6 + (batchMotion?.index || 0) * 4}deg`,
                            animation: data.metadata?.batchRootId ? (batchClosing ? "canvas-batch-child-out 260ms cubic-bezier(.4,0,.2,1) both" : "canvas-batch-child-in 340ms cubic-bezier(.2,.85,.18,1) both") : undefined,
                            animationDelay: data.metadata?.batchRootId ? `${batchClosing ? 0 : 45 + (batchMotion?.index || 0) * 24}ms` : undefined,
                        } as React.CSSProperties
                    }
                >
                    {!isGroup ? (
                        <NodeContent
                            node={contentNode}
                            theme={theme}
                            isSelected={isSelected}
                            compact={compact}
                            isEditingContent={isEditingContent}
                            textareaRef={textareaRef}
                            isBatchRoot={isBatchRoot}
                            batchCount={batchCount}
                            batchExpanded={batchExpanded}
                            batchOpening={batchOpening}
                            batchRecovering={batchRecovering}
                            nodeContent={nodeContent}
                            mentionReferences={mentionReferences}
                            onResize={onResize}
                            onContentChange={onContentChange}
                            onStopEditing={() => setIsEditingContent(false)}
                            onRetry={onRetry}
                            onConvertDraft={referenceSelectionState ? undefined : onConvertDraft}
                            isConvertingDraft={isConvertingDraft}
                            onViewImage={onViewImage}
                            onToggleBatch={() => onToggleBatch?.(data.id)}
                            onToggleLayerPanel={() => onToggleLayerPanel?.(data.id, !showPanel)}
                            panelOpen={showPanel}
                            onSetBatchPrimary={() => onSetBatchPrimary?.(data)}
                            onMoveStart={(event) => onMouseDown(event, data.id)}
                        />
                    ) : null}
                </div>

                {showImageInfo && hasImageContent ? <ImageInfoBar node={data} /> : null}

                {!compact && !isGroup && !hasImageContent && !hasVideoContent && !hasAudioContent ? <div className="pointer-events-none absolute inset-x-0 bottom-0 h-12" style={{ background: `linear-gradient(to top, ${theme.canvas.background}66, transparent)` }} /> : null}

                {referenceSelectionState && (referenceSelectionState !== "available" || hovered) ? (
                    <div className="pointer-events-none absolute inset-0 z-[60] grid place-items-center rounded-[inherit]" style={{ background: `color-mix(in srgb, ${theme.canvas.background} ${referenceSelectionState === "target" ? 78 : referenceSelectionState === "disabled" ? 60 : 34}%, transparent)`, boxShadow: referenceSelectionState === "available" ? `inset 0 0 0 2px ${selectionBlue}` : undefined }}>
                        {referenceSelectionState !== "disabled" ? <span className="rounded-lg px-3 py-2 text-sm font-medium shadow-sm" style={{ background: theme.toolbar.panel, color: theme.node.text }}>{referenceSelectionState === "target" ? "正在添加参考" : "选择"}</span> : null}
                    </div>
                ) : null}

                {!compact && !referenceSelectionState ? <ResizeHandle corner="top-left" onMouseDown={handleResizeMouseDown} /> : null}
                {!compact && !referenceSelectionState ? <ResizeHandle corner="top-right" onMouseDown={handleResizeMouseDown} /> : null}
                {!compact && !referenceSelectionState ? <ResizeHandle corner="bottom-left" onMouseDown={handleResizeMouseDown} /> : null}
                {!compact && !referenceSelectionState ? <ResizeHandle corner="bottom-right" onMouseDown={handleResizeMouseDown} /> : null}
            </div>

            {!compact && !referenceSelectionState && !isGroup ? (
                <>
                    <ConnectionHandleDot side="left" nodeWidth={nodeWidth} visible={hovered || isSelected || isConnecting} onMouseDown={(event) => onConnectStart(event, data.id, "target")} />
                    <ConnectionHandleDot side="right" nodeWidth={nodeWidth} visible={data.type !== CanvasNodeType.Config && (hovered || isSelected || isConnecting)} onMouseDown={(event) => onConnectStart(event, data.id, "source")} />
                    {isFocusRelated && data.type === CanvasNodeType.Image && !isConnecting && !compactViewport && <LinkHint right={position.x + nodeWidth} width={viewportSize.width} />}
                </>
            ) : null}

            {!referenceSelectionState && showPanel && !isGroup && panel ? (
                <div
                    ref={panelRef}
                    className={"absolute top-full z-[70] -translate-x-1/2 pt-4 " + (desktopPanel ? "w-[320px] overflow-y-auto" : data.metadata?.layers?.length ? "w-[420px]" : promptPanel ? "w-max" : "w-[500px]")}
                    style={{ maxWidth: Math.max(0, viewportSize.width - 24), maxHeight: desktopPanel ? editorMaxHeight(viewportSize) : undefined, left: panelLeft, transform: panelViewport ? `scale(${1 / panelViewport.k}) translateY(${panelOffset})` : undefined, transformOrigin: "top center" }}
                >
                    {panel}
                </div>
            ) : null}
        </div>
    );
}

function NodeContent(props: NodeContentRendererProps) {
    if (props.node.type === CanvasNodeType.Group) return null;
    if ((props.node.type === CanvasNodeType.Config || props.node.type === CanvasNodeType.Director) && props.nodeContent) return props.compact ? <CompactPanelContent node={props.node} theme={props.theme} /> : props.nodeContent;
    if (props.isBatchRoot) return props.node.type === CanvasNodeType.Panorama ? <PanoramaNodeContent {...props} /> : <ImageNodeContent {...props} />;
    const imageStatus = props.node.metadata?.status;
    if (isCanvasImageNodeType(props.node.type) && props.node.metadata?.content && props.node.metadata.model !== DESKTOP_LAYERS && (imageStatus === "loading" || imageStatus === "stopping" || imageStatus === "error" || imageStatus === "stopped")) {
        const body = props.node.metadata?.layers?.length && !props.node.metadata?.pixelEditComposite
            ? <LayerStackContent node={props.node} panelOpen={props.panelOpen} onTogglePanel={props.onToggleLayerPanel} />
            : props.node.type === CanvasNodeType.Panorama ? <PanoramaNodeContent {...props} /> : <ImageNodeContent {...props} />;
        return (
            <div className="relative size-full">
                {body}
                <div className="absolute right-2 top-2 z-10 flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px]" style={{ background: props.theme.toolbar.panel, borderColor: props.theme.toolbar.border, color: props.theme.node.text }} onMouseDown={(event) => event.stopPropagation()}>
                    <span>{imageStatus === "error" ? "重生成失败，保留原图" : imageStatus === "stopped" ? "已停止 · 保留原图" : imageStatus === "stopping" ? "正在停止" : "重新生成中"}</span>
                    {(imageStatus === "error" || imageStatus === "stopped") && props.onRetry ? <button type="button" className="cursor-pointer underline" onClick={(event) => { event.stopPropagation(); props.onRetry?.(props.node); }}>重试</button> : null}
                </div>
            </div>
        );
    }
    if (props.node.metadata?.status === "stopped") return (
        <div className="flex h-full w-full flex-col items-center justify-center gap-3" style={{ color: props.theme.node.muted, transform: contentScaleTransform(props.node) }}>
            <span className="text-sm">已停止</span>
            <button type="button" className="rounded-full border px-3 py-1.5 text-xs" style={{ color: props.theme.node.text, background: props.theme.toolbar.panel, borderColor: props.theme.toolbar.border }} onMouseDown={(event) => event.stopPropagation()} onClick={(event) => { event.stopPropagation(); props.onRetry?.(props.node); }}>重新生成</button>
        </div>
    );
    if ((props.node.metadata?.status === "loading" || props.node.metadata?.status === "stopping") && (props.node.type !== CanvasNodeType.Text || !props.node.metadata.content)) return <LoadingContent node={props.node} theme={props.theme} />;
    if (props.node.metadata?.status === "error") return <ErrorContent node={props.node} theme={props.theme} onRetry={props.onRetry} />;

    // 图层组用叠放渲染；但像素编辑保存的是成品合成图（已裁边、单图内容），
    // 直接显示合成图，避免把各带透明边的图层拼合又露出空白块。
    if (props.node.metadata?.layers?.length && !props.node.metadata?.pixelEditComposite) return <LayerStackContent node={props.node} panelOpen={props.panelOpen} onTogglePanel={props.onToggleLayerPanel} />;
    const Renderer = nodeContentRenderers[props.node.type];
    return Renderer ? <Renderer {...props} /> : <UnknownNodeContent theme={props.theme} />;
}

const nodeContentRenderers = {
    [CanvasNodeType.Text]: TextContent,
    [CanvasNodeType.Image]: ImageNodeContent,
    [CanvasNodeType.Panorama]: PanoramaNodeContent,
    [CanvasNodeType.Config]: EmptyImageContent,
    [CanvasNodeType.Video]: VideoNodeContent,
    [CanvasNodeType.Audio]: AudioNodeContent,
    [CanvasNodeType.Director]: EmptyImageContent,
} satisfies Partial<Record<CanvasNodeType, (props: NodeContentRendererProps) => ReactNode>>;

// 节点被拉大时，居中的状态/提示/按钮跟着按比例放大，避免大节点里内容缩成一小团。
function contentScale(node: CanvasNodeData) {
    const base = NODE_DEFAULT_SIZE[node.type] || NODE_DEFAULT_SIZE[CanvasNodeType.Image];
    const raw = Math.min(node.width / base.width, node.height / base.height);
    return Math.max(1, Math.min(4, Number.isFinite(raw) ? Math.round(raw * 100) / 100 : 1));
}

function contentScaleTransform(node: CanvasNodeData): string | undefined {
    const scale = contentScale(node);
    return scale > 1 ? `scale(${scale})` : undefined;
}

// 计时只在加载中的节点内部走，不再由页面每秒统一刷新（那会让整个画布每秒重渲染一次）。
function LoadingContent({ node, theme }: Pick<NodeContentRendererProps, "node" | "theme">) {
    const startTimeRef = useRef(Date.now());
    const [localNow, setLocalNow] = useState(Date.now());
    useEffect(() => {
        const timer = window.setInterval(() => setLocalNow(Date.now()), 1000);
        return () => window.clearInterval(timer);
    }, []);
    const currentNow = localNow;
    const startedAt = typeof node.metadata?.startedAt === "number" ? node.metadata.startedAt : startTimeRef.current;
    const elapsedMs = Math.max(0, currentNow - startedAt);
    const { status, errorDetails, queuePosition, queued, progress, progressNote } = node.metadata || {};
    const stopping = status === "stopping";
    const waiting = queued || (queuePosition ?? 0) > 0;
    const percent = typeof progress === "number" && progress >= 1 && progress < 100 ? Math.floor(progress) : null;
    let label = percent === null ? "生成中" : `生成中 ${percent}%`;
    if (waiting) label = queuePosition && queuePosition > 0 ? `排队中 · 第 ${queuePosition} 位` : "排队中";
    if (waiting && progressNote?.startsWith("Gemini 排队")) label = progressNote;
    if (stopping) label = errorDetails ? "停止失败，请重试停止" : "正在停止";

    return (
        <div className="flex h-full w-full flex-col items-center justify-center gap-3" style={{ color: theme.node.activeStroke, transform: contentScaleTransform(node) }}>
            <div className="size-10 rounded-full border-2 motion-safe:animate-spin" style={{ borderColor: theme.node.stroke, borderTopColor: theme.node.activeStroke }} />
            <span role="status" className="text-sm tabular-nums">{label}</span>
            {progressNote && !stopping && !waiting && <span className="max-w-[85%] px-2 text-center text-xs leading-5" style={{ color: theme.node.text }}>{progressNote}</span>}
            <span className="rounded-full border px-2 py-1 text-xs tabular-nums" style={{ background: theme.toolbar.panel, borderColor: theme.node.stroke, color: theme.node.text }}>
                {formatDuration(elapsedMs)}
            </span>
            {!stopping && !waiting && percent !== null && (
                <div className="h-1.5 w-2/3 max-w-60 overflow-hidden rounded-full" style={{ background: theme.node.stroke }}>
                    <div className="h-full rounded-full motion-safe:transition-[width]" style={{ width: percent + "%", background: theme.node.activeStroke }} />
                </div>
            )}
        </div>
    );
}

function ErrorContent({ node, theme, onRetry }: Pick<NodeContentRendererProps, "node" | "theme" | "onRetry">) {
    return (
        <div className="flex max-w-[260px] flex-col items-center gap-3 px-5 text-center" style={{ transform: contentScaleTransform(node), transformOrigin: "center" }}>
            <div role="alert" className="text-xs leading-5 text-red-300" style={node.metadata?.model === DESKTOP_LAYERS ? { color: theme.node.text } : undefined}>{node.metadata?.errorDetails || "生成失败"}</div>
            <button
                type="button"
                className="inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition hover:scale-[1.02]"
                style={{ background: theme.toolbar.panel, borderColor: theme.toolbar.border, color: theme.node.text }}
                onClick={(event) => {
                    event.stopPropagation();
                    onRetry?.(node);
                }}
                onMouseDown={(event) => event.stopPropagation()}
            >
                <RefreshCw className="size-3.5" />
                重试
            </button>
        </div>
    );
}

/** 配置/导演节点在低缩放下的简化内容：不挂载表单控件，一个节点只占几个元素。 */
function CompactPanelContent({ node, theme }: Pick<NodeContentRendererProps, "node" | "theme">) {
    return (
        <div className="flex h-full w-full flex-col items-start gap-2 overflow-hidden p-4" style={{ color: theme.node.text }}>
            <span className="flex items-center gap-1.5 text-xs font-semibold opacity-60">
                <Settings className="size-3.5" />
                {node.type === CanvasNodeType.Director ? "导演台" : "生成配置"}
            </span>
            {node.metadata?.prompt ? <span className="line-clamp-4 text-xs leading-5 opacity-80">{node.metadata.prompt}</span> : null}
        </div>
    );
}

function UnknownNodeContent({ theme }: Pick<NodeContentRendererProps, "theme">) {
    return (
        <div className="flex h-full w-full items-center justify-center text-sm" style={{ color: theme.node.placeholder }}>
            未知节点
        </div>
    );
}

function TextContent({ node, theme, isEditingContent, textareaRef, mentionReferences, onContentChange, onStopEditing, onResize }: NodeContentRendererProps) {
    const fontSize = node.metadata?.fontSize || 14;
    const textStyle = { fontSize: `${fontSize}px`, lineHeight: `${Math.round(fontSize * 1.65)}px`, color: theme.node.text, boxSizing: "border-box" } as React.CSSProperties;
    const content = node.metadata?.content || "";
    const displayRef = useRef<HTMLDivElement>(null);

    // 文本超出时自动增高（只增不减）。只在内容/字号/宽度变化时补齐，尊重手动拉出的尺寸。
    useLayoutEffect(() => {
        const el = isEditingContent ? textareaRef.current : displayRef.current;
        if (!el || !onResize) return;
        const overflow = el.scrollHeight - el.clientHeight;
        if (overflow > 2) onResize(node.id, node.width, node.height + overflow + 4);
    }, [content, fontSize, node.width, isEditingContent, node.id, onResize, textareaRef]);

    return (
        <div className="flex h-full w-full flex-col overflow-hidden">
            {isEditingContent ? (
                <CanvasResourceMentionTextarea
                    ref={textareaRef}
                    className="thin-scrollbar block h-full w-full resize-none overflow-y-auto whitespace-pre-wrap break-words border-none bg-transparent p-4 m-0 font-mono outline-none select-text appearance-none"
                    style={textStyle}
                    value={content}
                    references={mentionReferences}
                    highlightLabels={false}
                    onChange={(value) => onContentChange(node.id, value)}
                    onBlur={onStopEditing}
                    onKeyDown={(event) => {
                        if (event.key === "Escape") onStopEditing();
                    }}
                    onMouseDown={(event) => event.stopPropagation()}
                    onPointerDown={(event) => event.stopPropagation()}
                    onWheel={(event) => event.stopPropagation()}
                />
            ) : (
                <div
                    ref={displayRef}
                    className="thin-scrollbar block h-full w-full overflow-y-auto whitespace-pre-wrap break-words bg-transparent p-4 font-mono"
                    style={textStyle}
                >
                    {content || <span style={{ color: theme.node.placeholder }}>双击编辑文字</span>}
                </div>
            )}
        </div>
    );
}

function ImageNodeContent(props: NodeContentRendererProps) {
    if (!props.node.metadata?.content && props.isBatchRoot) {
        const content =
            props.node.metadata?.status === "loading" ? (
                <LoadingContent node={props.node} theme={props.theme} />
            ) : props.node.metadata?.status === "error" ? (
                <ErrorContent node={props.node} theme={props.theme} onRetry={props.onRetry} />
            ) : (
                <EmptyImageContent {...props} isBatchRoot={false} />
            );
        return (
            <BatchFrame batchCount={props.batchCount} batchExpanded={props.batchExpanded} batchOpening={props.batchOpening} batchRecovering={props.batchRecovering} onToggleBatch={props.onToggleBatch}>
                {content}
            </BatchFrame>
        );
    }
    if (!props.node.metadata?.content) return <EmptyImageContent {...props} />;

    return (
        <ImageContent
            node={props.node}
            isBatchRoot={props.isBatchRoot}
            batchCount={props.batchCount}
            batchExpanded={props.batchExpanded}
            batchOpening={props.batchOpening}
            batchRecovering={props.batchRecovering}
            onToggleBatch={props.onToggleBatch}
            onSetBatchPrimary={props.onSetBatchPrimary}
            onResize={props.onResize}
        />
    );
}

function PanoramaNodeContent(props: NodeContentRendererProps) {
    const src = props.node.metadata?.content;
    if (!src) return <ImageNodeContent {...props} />;
    const proxyGeneratedPanorama = Boolean(props.node.metadata?.imageTaskId || props.node.metadata?.imageTaskResultId) && !props.node.metadata?.storageKey;

    return (
        <ImageContent
            node={props.node}
            isBatchRoot={props.isBatchRoot}
            batchCount={props.batchCount}
            batchExpanded={props.batchExpanded}
            batchOpening={props.batchOpening}
            batchRecovering={props.batchRecovering}
            onToggleBatch={props.onToggleBatch}
            onSetBatchPrimary={props.onSetBatchPrimary}
            media={<CanvasPanoramaViewer src={src} alt={props.node.title} proxyGeneratedPanorama={proxyGeneratedPanorama} expandOnDoubleClick={!props.isBatchRoot} onMoveStart={props.onMoveStart} onOpen={props.onViewImage ? () => props.onViewImage?.(props.node) : undefined} />}
        />
    );
}

function EmptyImageContent({ node, theme, isBatchRoot, batchCount, batchExpanded, batchOpening, batchRecovering, onToggleBatch }: NodeContentRendererProps) {
    const isPanorama = node.type === CanvasNodeType.Panorama;
    const content = (
        <div className={`flex h-full w-full flex-col items-center justify-center ${isPanorama ? "gap-1.5 px-2" : "gap-3"}`} style={{ color: theme.node.placeholder, transform: contentScaleTransform(node), transformOrigin: "center" }}>
            {!isPanorama && <div className="flex size-14 items-center justify-center rounded-2xl" style={{ background: theme.toolbar.activeBg }}>
                <ImageIcon className="size-6 opacity-30" />
            </div>}
            {isPanorama ? (
                <div className="flex flex-col gap-0.5 text-center text-[10px] leading-tight">
                    <span className="opacity-70">想象你站在场景正中央，上传的东西围绕在你四周</span>
                    <span className="opacity-70">写下：什么场景 + 东西摆在哪</span>
                    <span className="opacity-50">例：厨房，咖啡机在桌上，沥水架在水槽旁</span>
                </div>
            ) : (
                <span className="text-[10px] tracking-[0.18em] opacity-50">空图片节点</span>
            )}
        </div>
    );
    if (isBatchRoot)
        return (
            <BatchFrame batchCount={batchCount} batchExpanded={batchExpanded} batchOpening={batchOpening} batchRecovering={batchRecovering} onToggleBatch={onToggleBatch}>
                {content}
            </BatchFrame>
        );
    return content;
}

function VideoNodeContent({ node, theme, isSelected, onViewImage, onResize, onConvertDraft, isConvertingDraft = false }: NodeContentRendererProps) {
    const videoRef = useRef<HTMLVideoElement>(null);
    const [isPlaying, setIsPlaying] = useState(false);
    const [mediaDurationMs, setMediaDurationMs] = useState(0);
    const [videoTime, setVideoTime] = useState(0);
    const [submittingDraft, setSubmittingDraft] = useState(false);
    const convertingDraft = submittingDraft || isConvertingDraft;
    const videoDuration = mediaDurationMs / 1000;
    const togglePlayback = () => {
        const video = videoRef.current;
        if (!video) return;
        if (video.paused) void video.play();
        else video.pause();
    };
    useEffect(() => {
        if (!isSelected) videoRef.current?.pause();
        if (isSelected) videoRef.current?.focus({ preventScroll: true });
        else if (document.activeElement === videoRef.current) videoRef.current?.blur();
    }, [isSelected, node.metadata?.content]);
    if (!node.metadata?.content)
        return (
            <div className="flex h-full w-full flex-col items-center justify-center gap-3" style={{ color: theme.node.placeholder, transform: contentScaleTransform(node), transformOrigin: "center" }}>
                <Video className="size-7 opacity-35" />
                <span className="text-sm">空视频节点</span>
            </div>
        );
    const controlStyle = { background: theme.toolbar.panel, color: theme.toolbar.item };
    const controlClassName = "absolute bottom-2 z-20 flex size-7 items-center justify-center rounded-md opacity-70 backdrop-blur transition-opacity hover:opacity-100";
    const keepVideoFocus = (event: React.MouseEvent<HTMLButtonElement>) => {
        event.preventDefault();
        event.stopPropagation();
        if (isSelected) videoRef.current?.focus({ preventScroll: true });
    };
    return (
        <div className="relative h-full w-full overflow-hidden rounded-[18px] bg-black">
            <video ref={videoRef} src={node.metadata.content} tabIndex={-1} playsInline className="h-full w-full object-contain outline-none" onLoadStart={() => { setVideoTime(0); setMediaDurationMs(0); }} onLoadedMetadata={(event) => { const video = event.currentTarget; setMediaDurationMs(Number.isFinite(video.duration) ? video.duration * 1000 : 0); if (video.currentSrc === video.src) onResize(node.id, video.videoWidth, video.videoHeight, undefined, node); }} onTimeUpdate={(event) => setVideoTime(event.currentTarget.currentTime)} onPlay={() => setIsPlaying(true)} onPause={() => setIsPlaying(false)} onKeyDown={(event) => { if (isSelected && event.code === "Space") { event.preventDefault(); event.stopPropagation(); togglePlayback(); } }} />
            {mediaDurationMs > 0 ? <span className="pointer-events-none absolute left-2 top-2 z-20 flex h-7 items-center justify-center rounded-md px-2 text-[11px] font-medium opacity-70 backdrop-blur" style={controlStyle}>{new Date(mediaDurationMs).toISOString().slice(mediaDurationMs >= 3_600_000 ? 11 : 14, 19)}</span> : null}
            {onConvertDraft ? (
                <Tooltip title="生成正片 1080P，样片具有时效性，逾期需重新生成" placement="bottom" mouseEnterDelay={0.2} color={theme.node.panel} styles={{ container: { color: theme.node.text } }}>
                    <button type="button" aria-label="生成正片（1080p）" disabled={convertingDraft} className="absolute right-2 top-2 z-20 flex h-7 cursor-pointer items-center justify-center rounded-md bg-foreground/70 px-2 text-[11px] font-medium transition-colors enabled:hover:bg-foreground disabled:cursor-wait" style={{ color: controlStyle.background }} onMouseDown={keepVideoFocus} onPointerDown={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()} onClick={async (event) => {
                        event.stopPropagation();
                        setSubmittingDraft(true);
                        try { await onConvertDraft(node); } finally { setSubmittingDraft(false); }
                    }}>
                        <span className="scale-95">{submittingDraft ? "提交中" : convertingDraft ? "生成中" : "生成正片"}</span>
                    </button>
                </Tooltip>
            ) : null}
            <button type="button" title={isPlaying ? "暂停" : "播放"} aria-label={isPlaying ? "暂停" : "播放"} className={`${controlClassName} left-2`} style={controlStyle} onClick={(event) => { event.stopPropagation(); togglePlayback(); }} onMouseDown={keepVideoFocus} onDoubleClick={(event) => event.stopPropagation()}>
                {isPlaying ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
            </button>
            <button type="button" title="放大预览" aria-label="放大预览" className={`${controlClassName} right-2`} style={controlStyle} onClick={(event) => { event.stopPropagation(); videoRef.current?.pause(); onViewImage?.(node); }} onMouseDown={keepVideoFocus} onDoubleClick={(event) => event.stopPropagation()}>
                <Maximize2 className="size-3.5" />
            </button>
            <div className="absolute bottom-2 left-11 right-11 z-20 flex h-7 items-center" onPointerDown={(event) => event.stopPropagation()} onMouseDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()}>
                <input
                    type="range"
                    min={0}
                    max={videoDuration}
                    step="0.01"
                    value={Math.min(videoTime, videoDuration)}
                    disabled={videoDuration <= 0}
                    aria-label="视频进度"
                    onChange={(event) => {
                        if (!videoRef.current) return;
                        const time = event.currentTarget.valueAsNumber;
                        videoRef.current.currentTime = time;
                        setVideoTime(time);
                    }}
                    onPointerUp={() => videoRef.current?.focus({ preventScroll: true })}
                    className="pointer-events-auto block h-1 w-full cursor-pointer appearance-none rounded-full focus-visible:outline-none [&::-moz-range-thumb]:size-3 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-white [&::-webkit-slider-thumb]:size-3 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-white"
                    style={{ background: `linear-gradient(to right, #67e8f9 ${videoDuration > 0 ? Math.min(videoTime / videoDuration, 1) * 100 : 0}%, rgba(255,255,255,0.35) 0)` }}
                />
            </div>
        </div>
    );
}

function AudioNodeContent({ node, theme }: NodeContentRendererProps) {
    if (!node.metadata?.content)
        return (
            <div className="flex h-full w-full flex-col items-center justify-center gap-2" style={{ color: theme.node.placeholder }}>
                <Music2 className="size-7 opacity-35" />
                <span className="text-sm">空音频节点</span>
            </div>
        );
    return (
        <div className="flex h-full w-full flex-col justify-center gap-3 px-4" style={{ background: theme.node.fill, color: theme.node.text }}>
            <div className="flex min-w-0 items-center gap-2 text-sm opacity-70">
                <Music2 className="size-4 shrink-0" />
                <span className="truncate">{node.title || "音频"}</span>
            </div>
            <audio src={node.metadata.content} controls className="w-full" data-canvas-no-zoom />
        </div>
    );
}

function ImageContent({
    node,
    isBatchRoot,
    batchCount,
    batchExpanded,
    batchOpening,
    batchRecovering,
    onToggleBatch,
    onSetBatchPrimary,
    onResize,
    media,
}: {
    node: CanvasNodeData;
    isBatchRoot: boolean;
    batchCount: number;
    batchExpanded: boolean;
    batchOpening: boolean;
    batchRecovering: boolean;
    onToggleBatch?: () => void;
    onSetBatchPrimary?: () => void;
    onResize?: CanvasNodeProps["onResize"];
    media?: ReactNode;
}) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const projectId = useParams<{ id: string }>().id;
    const isBatchChild = Boolean(node.metadata?.batchRootId);
    const content = node.metadata?.content || "";
    const storageKey = node.metadata?.storageKey;
    const previewKey = `canvas-node:${projectId}:${node.id}`;
    const previewSource = `${node.metadata?.primaryImageId || ""}:${node.metadata?.imageTaskResultId || ""}:${storageKey || content}`;
    const hasNaturalSize = Boolean(node.metadata?.naturalWidth && node.metadata?.naturalHeight);

    const previewUrl = useImagePreview(previewKey, hasNaturalSize ? previewSource : undefined);
    // 选择器只返回布尔值：缩放跨过“缩略图不够清晰”的阈值时节点才重渲染，不跟随每一帧缩放。
    const useOriginal = useCanvasStageStore((state) => !previewUrl || Math.max(node.width, node.height) * state.viewport.k * (globalThis.devicePixelRatio || 1) > imagePreviewLongEdge(node.metadata?.naturalWidth, node.metadata?.naturalHeight));
    // 预览图加载失败就改看原图：记下失败的是哪个预览，内容换了自动恢复。
    const [failedPreview, setFailedPreview] = useState("");
    const [failedSource, setFailedSource] = useState("");
    const imageSource = useOriginal || failedPreview === previewSource ? content : previewUrl;

    return (
        <BatchFrame batchCount={isBatchRoot ? batchCount : 0} batchExpanded={batchExpanded} batchOpening={batchOpening} batchRecovering={batchRecovering} onToggleBatch={onToggleBatch}>
            <div className="h-full w-full overflow-hidden rounded-3xl">
                {media ?? (failedSource === content ? (
                    // 上游删了图或文件损坏时不再是一块空白，明确告诉用户这张图已经没了。
                    <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 text-xs" style={{ background: theme.node.fill, color: theme.node.text }}>
                        <ImageOff className="size-6 opacity-50" />
                        <span className="opacity-70">图片已失效</span>
                    </div>
                ) : (
                    <img
                        src={imageSource}
                        alt={node.title}
                        draggable={false}
                        onLoad={(event) => {
                            const image = event.currentTarget;
                            setFailedSource("");
                            if (imageSource === content && image.currentSrc === image.src) onResize?.(node.id, image.naturalWidth, image.naturalHeight, undefined, node);
                        }}
                        onError={(event) => {
                            const image = event.currentTarget;
                            // 外链原图先走一次服务器代理（浏览器直连可能被拦），还不行就显示失效占位。
                            if (imageSource !== content) setFailedPreview(previewSource);
                            else if (!retryImageWithProxy(image, content)) setFailedSource(content);
                        }}
                        onDragStart={(event) => event.preventDefault()}
                        className={`pointer-events-none block h-full w-full select-none ${node.metadata?.freeResize ? "object-fill" : "object-contain"}`}
                    />
                ))}
            </div>
            {isBatchRoot ? (
                <button
                    type="button"
                    className="absolute right-2.5 top-2.5 z-30 flex h-8 items-center justify-center gap-1 rounded-full border px-2.5 text-xs font-semibold shadow-[0_6px_18px_rgba(15,23,42,.10)] backdrop-blur-md transition hover:scale-[1.02]"
                    style={{ background: `${theme.toolbar.panel}d9`, borderColor: `${theme.toolbar.border}cc`, color: theme.node.text }}
                    aria-label={batchExpanded ? "图片组已展开" : "图片组已收起"}
                    onClick={(event) => {
                        event.stopPropagation();
                        onToggleBatch?.();
                    }}
                    onMouseDown={(event) => event.stopPropagation()}
                    onPointerDown={(event) => event.stopPropagation()}
                >
                    <span className="leading-none text-[#2f80ff]">{batchCount}</span>
                    <ChevronRight className={`size-3.5 opacity-55 transition-transform ${batchExpanded ? "rotate-90" : ""}`} />
                </button>
            ) : null}
            {isBatchChild ? (
                <button
                    type="button"
                    className="absolute right-3 top-3 z-30 flex h-9 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-medium opacity-0 shadow-[0_8px_20px_rgba(68,64,60,.13)] backdrop-blur-md transition group-hover/batch:opacity-100 hover:scale-[1.02]"
                    style={{ background: theme.toolbar.panel, borderColor: theme.toolbar.border, color: theme.node.text }}
                    onClick={(event) => {
                        event.stopPropagation();
                        onSetBatchPrimary?.();
                    }}
                    onMouseDown={(event) => event.stopPropagation()}
                    onPointerDown={(event) => event.stopPropagation()}
                >
                    <Star className="size-3.5 text-[#2f80ff]" />
                    设为主图
                </button>
            ) : null}
        </BatchFrame>
    );
}

function ImageInfoBar({ node }: { node: CanvasNodeData }) {
    const width = Math.round(node.metadata?.naturalWidth || node.width);
    const height = Math.round(node.metadata?.naturalHeight || node.height);
    const size = formatBytes(node.metadata?.bytes || 0);
    return (
        <div className="pointer-events-none absolute bottom-3 right-3 z-40 max-w-[calc(100%-24px)]">
            <span className="max-w-full truncate rounded-md bg-black/55 px-2 py-1 text-[11px] font-medium leading-none text-white backdrop-blur-sm">
                {width} x {height}
                {size ? ` · ${size}` : ""}
            </span>
        </div>
    );
}

function BatchFrame({ batchCount, batchExpanded, batchOpening, batchRecovering, onToggleBatch, children }: { batchCount: number; batchExpanded: boolean; batchOpening: boolean; batchRecovering: boolean; onToggleBatch?: () => void; children: ReactNode }) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const isBatchRoot = batchCount > 1;
    return (
        <div
            className="group/batch relative h-full w-full overflow-visible"
            onDoubleClick={
                isBatchRoot
                    ? (event) => {
                        event.stopPropagation();
                        onToggleBatch?.();
                    }
                    : undefined
            }
        >
            {isBatchRoot ? (
                <div className="pointer-events-none absolute inset-0 overflow-visible">
                    {Array.from({ length: Math.min(batchCount - 1, 5) }).map((_, index) => (
                        <div
                            key={index}
                            className="absolute rounded-[inherit] border shadow-[0_14px_34px_rgba(68,64,60,.16)] transition-all duration-300 group-hover/batch:translate-x-2"
                            style={{
                                inset: 0,
                                background: `linear-gradient(135deg, ${theme.node.panel}, ${theme.node.fill})`,
                                borderColor: theme.node.stroke,
                                opacity: batchExpanded && !batchOpening ? 0.34 : 1,
                                transform:
                                    batchOpening || batchRecovering ? `translate(${54 + index * 22}px, ${20 + index * 12}px) rotate(${8 + index * 5}deg) scale(.98)` : `translate(${34 + index * 18}px, ${14 + index * 10}px) rotate(${6 + index * 4}deg)`,
                                zIndex: -index - 1,
                            }}
                        />
                    ))}
                </div>
            ) : null}
            {children}
        </div>
    );
}
function ResizeHandle({ corner, onMouseDown }: { corner: ResizeCorner; onMouseDown: (event: React.MouseEvent, corner: ResizeCorner) => void }) {
    const positionClass = {
        "top-left": "-left-[14px] -top-[14px] cursor-nwse-resize",
        "top-right": "-right-[14px] -top-[14px] cursor-nesw-resize",
        "bottom-left": "-bottom-[14px] -left-[14px] cursor-nesw-resize",
        "bottom-right": "-bottom-[14px] -right-[14px] cursor-nwse-resize",
    }[corner];

    return <div className={`absolute z-50 size-7 ${positionClass}`} onMouseDown={(event) => onMouseDown(event, corner)} />;
}

function LinkHint({ right, width }: { right: number; width: number }) {
    const progress = useGuideProgress();
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const hidden = useCanvasStageStore((state) => state.panning || state.draggingNode);
    const scale = useCanvasStageStore((state) => state.viewport.k);
    if (progress?.dismissed || progress?.link || hidden) return null;
    const flip = right * scale + useCanvasStageStore.getState().viewport.x + 190 > width;
    return (
        <div className="pointer-events-none absolute left-full top-1/2 z-50" style={{ transform: `scale(${1 / scale})` }}>
            <span className="absolute -left-2 -top-2 size-4 rounded-full border-2 motion-safe:animate-[ping_1.4s_ease-out_3]" style={{ borderColor: selectionBlue }} />
            <div data-canvas-no-zoom className="pointer-events-auto absolute flex -translate-y-1/2 items-center gap-1 rounded-lg border px-2 py-1 text-xs whitespace-nowrap shadow-sm" style={{ [flip ? "right" : "left"]: 22, background: theme.node.panel, color: theme.node.text, borderColor: theme.node.stroke }} onPointerDown={(event) => event.stopPropagation()} onMouseDown={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()}>
                <button className="flex items-center gap-1 py-1" aria-label="观看拉线生成演示" onClick={() => useCanvasGuide.setState({ open: true })}><CirclePlay className="size-4" style={{ color: selectionBlue }} />拖出连线 · 7 秒演示</button>
                <button className="p-1" aria-label="不再提示拉线" onClick={() => markGuideStep("dismissed")}><X className="size-3.5" /></button>
            </div>
        </div>
    );
}

function ConnectionHandleDot({ side, nodeWidth, visible, onMouseDown }: { side: "left" | "right"; nodeWidth: number; visible: boolean; onMouseDown: (event: React.MouseEvent) => void }) {
    return (
        <div
            className={`absolute top-1/2 z-30 -translate-x-1/2 -translate-y-1/2 ${side === "left" ? "left-0" : "left-full"} ${visible ? "pointer-events-auto" : "pointer-events-none"}`}
            onMouseDown={onMouseDown}
        >
            {visible ? <ConnectionHandleDotContent nodeWidth={nodeWidth} /> : null}
        </div>
    );
}

// 圆点和热区按视口缩放反向放大，画布缩小时仍保持屏幕尺寸可见、可拖。
function ConnectionHandleDotContent({ nodeWidth }: { nodeWidth: number }) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const scale = useCanvasStageStore((state) => state.viewport.k);
    const inverse = Math.min(6, 1 / Math.max(0.15, scale));
    // 两端热区各向内最多占节点宽度的四分之一，给中心单击、拖动留出空间。
    const width = Math.min(48, nodeWidth / (2 * inverse));
    return (
        <div className="flex h-12 cursor-crosshair items-center justify-center" style={{ width, transform: `scale(${inverse})` }}>
            <div className="size-3 rounded-full border-2 transition-all hover:scale-125" style={{ background: theme.node.panel, borderColor: theme.node.muted }} />
        </div>
    );
}
