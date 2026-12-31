"use client";

import { memo, useState } from "react";
import { useParams } from "next/navigation";
import { ArrowDown, ArrowUp, Eye, EyeOff, ImagePlus, Layers, X } from "lucide-react";

import { canvasThemes } from "@/lib/canvas-theme";
import { DESKTOP_LAYERS } from "@/lib/kie-models";
import { useThemeStore } from "@/stores/use-theme-store";
import type { CanvasNodeData, CanvasNodeLayer } from "../types";
import { CANVAS_LAYER_CHECKER, canvasLayerPreviewKey } from "../utils/canvas-layers";
import { useImagePreview } from "../utils/use-image-preview";

type CanvasLayerPanelProps = {
    node: CanvasNodeData;
    onVisibilityChange: (nodeId: string, layerId: string, visible: boolean) => void;
    onMoveLayer: (nodeId: string, layerId: string, direction: -1 | 1) => void;
    onOffset?: (nodeId: string, layerId: string, x: number, y: number) => void;
    onExtractLayer: (nodeId: string, layerId: string) => void;
    onExtractAll: (nodeId: string) => void;
    onExport: (nodeId: string) => void;
    onClose: () => void;
};

const iconButton = "grid size-7 shrink-0 place-items-center rounded-lg transition hover:opacity-70 disabled:cursor-not-allowed disabled:opacity-25";

/** 图层组被选中时挂在节点下方的面板，图层自上而下排列。回调都带 id，页面可以传稳定引用。 */
export function CanvasLayerPanel({ node, onVisibilityChange, onMoveLayer, onOffset, onExtractLayer, onExtractAll, onExport, onClose }: CanvasLayerPanelProps) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const projectId = useParams<{ id: string }>().id;
    const layers = node.metadata?.layers || [];
    // 选中层只是面板里的高亮，放在本地：不写进节点数据，也就不会产生撤销记录
    const [activeLayerId, setActiveLayerId] = useState(layers.at(-1)?.id);
    const active = layers.find(layer => layer.id === activeLayerId);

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
                        <span className="min-w-0 flex-1 truncate text-sm">{layer.title}</span>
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
            {node.metadata?.model === DESKTOP_LAYERS && active && onOffset && (
                <div className="mt-2 flex items-center gap-2 text-xs">
                    {(["X", "Y"] as const).map(axis => (
                        <label key={axis}>{axis} <input className="w-14 rounded border px-1 py-1" style={{ borderColor: theme.toolbar.border }} aria-label={active.title + axis + "偏移百分比"}
                            type="number" min={-100} max={100} value={(axis === "X" ? active.offsetX : active.offsetY) ?? 0}
                            onChange={event => {
                                const value = Math.max(-100, Math.min(100, Number(event.target.value)));
                                onOffset(node.id, active.id, axis === "X" ? value : active.offsetX || 0, axis === "Y" ? value : active.offsetY || 0);
                            }} /> %</label>
                    ))}
                    <button type="button" className="ml-auto" onClick={() => onOffset(node.id, active.id, 0, 0)}>归位</button>
                </div>
            )}
            <div className="mt-2 flex justify-end gap-2">
                <button type="button" className="flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs transition hover:opacity-70" style={{ borderColor: theme.toolbar.border, color: theme.node.text }} onClick={() => onExtractAll(node.id)}>
                    <ImagePlus className="size-3.5" />
                    全部展开
                </button>
                <button type="button" className="flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs transition hover:opacity-70" style={{ borderColor: theme.toolbar.border, color: theme.node.text }} onClick={() => onExport(node.id)}>
                    <Layers className="size-3.5" />
                    合成导出 PNG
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
