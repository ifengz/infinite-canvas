"use client";

import { memo, useCallback, useEffect, useRef, useState, type PointerEvent } from "react";
import { useParams } from "next/navigation";
import { ArrowDown, ArrowUp, Eye, EyeOff, ImagePlus, Layers, Move, RotateCcw, X } from "lucide-react";

import { canvasThemes } from "@/lib/canvas-theme";
import { useThemeStore } from "@/stores/use-theme-store";
import type { CanvasNodeData, CanvasNodeLayer } from "../types";
import { CANVAS_LAYER_CHECKER, canvasLayerPreviewKey } from "../utils/canvas-layers";
import { useImagePreview } from "../utils/use-image-preview";

type CanvasLayerPanelProps = {
    node: CanvasNodeData;
    onVisibilityChange: (nodeId: string, layerId: string, visible: boolean) => void;
    onMoveLayer: (nodeId: string, layerId: string, direction: -1 | 1) => void;
    onPositionChange?: (nodeId: string, layerId: string, xPercent: number, yPercent: number) => void;
    onExtractLayer: (nodeId: string, layerId: string) => void;
    onExtractAll: (nodeId: string) => void;
    onClose: () => void;
};

const iconButton = "grid size-7 shrink-0 place-items-center rounded-lg transition hover:opacity-70 disabled:cursor-not-allowed disabled:opacity-25";

/** 图层组被选中时挂在节点下方的面板，图层自上而下排列。回调都带 id，页面可以传稳定引用。 */
export function CanvasLayerPanel({ node, onVisibilityChange, onMoveLayer, onPositionChange, onExtractLayer, onExtractAll, onClose }: CanvasLayerPanelProps) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const projectId = useParams<{ id: string }>().id;
    const layers = node.metadata?.layers || [];
    // 选择状态只属于面板，移动完成后才写入节点。
    const [activeLayerId, setActiveLayerId] = useState(layers.at(-1)?.id);
    const active = layers.find(layer => layer.id === activeLayerId);
    const drag = useRef<{ id: number; image: HTMLImageElement; move: (x: number, y: number, commit: boolean) => void } | null>(null);
    const frame = useRef(0);
    const cancelDrag = useCallback(() => {
        cancelAnimationFrame(frame.current);
        if (drag.current) drag.current.image.style.translate = "";
        drag.current = null;
    }, []);
    useEffect(() => cancelDrag, [active, node.id, cancelDrag]);

    const startDrag = (event: PointerEvent<HTMLButtonElement>) => {
        if (!active?.visible || !onPositionChange || event.button !== 0 || !event.isPrimary) return;
        const { currentTarget, clientX, clientY, pointerId } = event;
        const image = currentTarget.closest("[data-node-id]")?.querySelector<HTMLImageElement>(`img[data-layer-id="${CSS.escape(active.id)}"]`);
        if (!image) return;
        const { width, height } = image.getBoundingClientRect();
        if (!width || !height) return;
        currentTarget.setPointerCapture(pointerId);
        // 用实际显示尺寸换算偏移，拖动只预览，松手后写入一次撤销历史。
        const move = (x: number, y: number, commit: boolean) => {
            const dx = (x - clientX) / width * 100;
            const dy = (y - clientY) / height * 100;
            if (!commit) {
                image.style.translate = `${dx}% ${dy}%`;
                return;
            }
            cancelDrag();
            if (dx || dy) onPositionChange(node.id, active.id, (active.offsetX || 0) + dx, (active.offsetY || 0) + dy);
        };
        drag.current = { id: pointerId, image, move };
    };

    return (
        <div
            data-canvas-no-zoom
            className="rounded-2xl border p-3 shadow-2xl backdrop-blur"
            style={{ background: theme.toolbar.panel, borderColor: theme.toolbar.border, color: theme.node.text }}
            onMouseDown={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
            onWheel={(event) => event.stopPropagation()}
        >
            <div className="mb-2 flex items-center gap-2">
                <Layers className="size-4 opacity-70" />
                <span className="text-[13px] font-medium">图层</span>
                <span className="text-xs" style={{ color: theme.node.muted }}>
                    {layers.length} 层
                </span>
                <button type="button" className={`${iconButton} ml-auto`} style={{ color: theme.node.muted }} aria-label="关闭图层面板" title="关闭图层面板" onClick={onClose}>
                    <X className="size-4" />
                </button>
            </div>
            <div className="thin-scrollbar max-h-64 space-y-1 overflow-y-auto">
                {[...layers].reverse().map((layer, index) => (
                    <div
                        key={layer.id}
                        role="button"
                        tabIndex={0}
                        aria-label={`选中图层 ${layer.title}`}
                        aria-pressed={layer.id === activeLayerId}
                        className="flex cursor-pointer items-center gap-1.5 rounded-xl border px-2 py-1.5 transition hover:opacity-80"
                        style={{ background: theme.toolbar.activeBg, borderColor: layer.id === activeLayerId ? theme.node.activeStroke : theme.toolbar.border, opacity: layer.visible ? undefined : 0.5 }}
                        onClick={() => setActiveLayerId(layer.id)}
                        onKeyDown={(event) => {
                            // 行里还有按钮：它们的回车/空格要留给按钮自己，不能被整行截走。
                            if (event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return;
                            event.preventDefault();
                            setActiveLayerId(layer.id);
                        }}
                    >
                        <LayerThumb projectId={projectId} nodeId={node.id} layer={layer} fill={theme.node.fill} />
                        <span className="min-w-0 flex-1 truncate text-sm" title={layer.title}>{layer.title}</span>
                        <button type="button" className={iconButton} style={{ color: theme.node.muted }} aria-label="上移一层" title="上移一层" disabled={index === 0} onClick={(event) => { event.stopPropagation(); onMoveLayer(node.id, layer.id, 1); }}>
                            <ArrowUp className="size-3.5" />
                        </button>
                        <button type="button" className={iconButton} style={{ color: theme.node.muted }} aria-label="下移一层" title="下移一层" disabled={index === layers.length - 1} onClick={(event) => { event.stopPropagation(); onMoveLayer(node.id, layer.id, -1); }}>
                            <ArrowDown className="size-3.5" />
                        </button>
                        <button type="button" className={iconButton} style={{ color: theme.node.muted }} aria-label="提取为独立节点" title="提取为独立节点" onClick={(event) => { event.stopPropagation(); onExtractLayer(node.id, layer.id); }}>
                            <ImagePlus className="size-3.5" />
                        </button>
                        <button type="button" className={iconButton} style={{ color: theme.node.muted }} aria-label={layer.visible ? "隐藏图层" : "显示图层"} title={layer.visible ? "隐藏图层" : "显示图层"} onClick={(event) => { event.stopPropagation(); onVisibilityChange(node.id, layer.id, !layer.visible); }}>
                            {layer.visible ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                        </button>
                    </div>
                ))}
            </div>
            <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
                {onPositionChange && active && <div className="mr-auto flex items-center gap-2 text-xs">
                    <button type="button" disabled={!active.visible} title="按住拖动或用方向键微调选中层" className="flex h-8 touch-none cursor-move items-center gap-1.5 hover:opacity-70 disabled:cursor-not-allowed disabled:opacity-40"
                        onPointerDown={startDrag}
                        onPointerMove={({ pointerId, clientX, clientY }) => {
                            if (drag.current?.id !== pointerId) return;
                            cancelAnimationFrame(frame.current);
                            frame.current = requestAnimationFrame(() => drag.current?.move(clientX, clientY, false));
                        }}
                        onPointerUp={({ pointerId, clientX, clientY }) => {
                            if (drag.current?.id === pointerId) drag.current.move(clientX, clientY, true);
                        }}
                        onLostPointerCapture={cancelDrag}
                        onKeyDown={(event) => {
                            if (event.key === "Escape") cancelDrag();
                            const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
                            if (!delta) return;
                            event.preventDefault();
                            event.stopPropagation();
                            onPositionChange(node.id, active.id, (active.offsetX || 0) + delta[0] * 100 / (active.naturalWidth || node.width), (active.offsetY || 0) + delta[1] * 100 / (active.naturalHeight || node.height));
                        }}>
                        <Move className="size-3.5" />拖动移位
                    </button>
                    <button type="button" className="flex h-8 items-center gap-1 hover:opacity-70 disabled:opacity-40" disabled={!active.offsetX && !active.offsetY} onClick={() => onPositionChange(node.id, active.id, 0, 0)}>
                        <RotateCcw className="size-3.5" />复位
                    </button>
                </div>}
                <button type="button" className="flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs transition hover:opacity-70" style={{ borderColor: theme.toolbar.border, color: theme.node.text }} onClick={() => onExtractAll(node.id)}>
                    <ImagePlus className="size-3.5" />
                    全部展开
                </button>
            </div>
        </div>
    );
}

const LayerThumb = memo(function LayerThumb({ projectId, nodeId, layer, fill }: { projectId: string; nodeId: string; layer: CanvasNodeLayer; fill: string }) {
    const previewUrl = useImagePreview(canvasLayerPreviewKey(projectId, nodeId, layer.id), layer.storageKey || layer.content);
    return (
        <span className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-lg" style={{ ...CANVAS_LAYER_CHECKER, backgroundColor: fill }}>
            <img src={previewUrl || layer.content} alt="" draggable={false} className="size-full object-contain" />
        </span>
    );
});
