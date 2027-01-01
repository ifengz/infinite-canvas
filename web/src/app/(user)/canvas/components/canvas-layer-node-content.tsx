"use client";

import { memo, useEffect } from "react";
import { useParams } from "next/navigation";
import { Layers } from "lucide-react";

import { imagePreviewLongEdge } from "@/lib/image-thumbnail";
import { canvasThemes } from "@/lib/canvas-theme";
import { ensureImagePreview } from "@/services/image-storage";
import { useThemeStore } from "@/stores/use-theme-store";
import { useCanvasStageStore } from "../stores/use-canvas-stage-store";
import type { CanvasNodeData, CanvasNodeLayer } from "../types";
import { CANVAS_LAYER_CHECKER, canvasLayerPreviewKey } from "../utils/canvas-layers";
import { useImagePreview } from "../utils/use-image-preview";

/** 图层组内容：可见图层自下而上叠放，所有层共用同一个盒子以保证彼此对位。 */
export function LayerStackContent({ node, panelOpen, onTogglePanel }: { node: CanvasNodeData; panelOpen?: boolean; onTogglePanel?: () => void }) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const projectId = useParams<{ id: string }>().id;
    const layers = node.metadata?.layers || [];

    useEffect(() => {
        layers.forEach((layer) => void ensureImagePreview(canvasLayerPreviewKey(projectId, node.id, layer.id), layer.content, layer.storageKey, layer.storageKey || layer.content));
    }, [layers, node.id, projectId]);

    // 和单图节点一样：缩放跨过“预览不够清晰”的阈值才重渲染，不跟随每一帧缩放。
    const useOriginal = useCanvasStageStore((state) => Math.max(node.width, node.height) * state.viewport.k * (globalThis.devicePixelRatio || 1) > imagePreviewLongEdge(node.metadata?.naturalWidth, node.metadata?.naturalHeight));

    // 像素编辑合成图（pixelEditComposite）是成品图：不铺棋盘格/纯色背景，完全透明以透出画布。
    return (
        <div className="relative h-full w-full overflow-hidden rounded-3xl" style={node.metadata?.pixelEditComposite ? undefined : { ...CANVAS_LAYER_CHECKER, backgroundColor: theme.node.fill }}>
            {layers
                .filter((layer) => layer.visible)
                .map((layer) => (
                    // 像素编辑合成的各层是同一尺寸的画布图，必须 object-fill 才能像素级对齐；
                    // object-contain 会因快照与节点盒子的比例微差留白、看起来像有背景块。
                    <StackLayer key={layer.id} projectId={projectId} nodeId={node.id} layer={layer} useOriginal={useOriginal} objectClass={node.metadata?.freeResize || node.metadata?.pixelEditComposite ? "object-fill" : "object-contain"} />
                ))}
            <button
                type="button"
                title={panelOpen ? "收起图层面板" : "展开图层面板"}
                aria-label={panelOpen ? "收起图层面板" : "展开图层面板"}
                aria-expanded={panelOpen}
                className="absolute bottom-2.5 left-2.5 z-30 flex h-7 cursor-pointer items-center gap-1 rounded-full border px-2 text-xs font-medium backdrop-blur-md transition hover:opacity-80"
                style={{ background: panelOpen ? theme.toolbar.activeBg : theme.toolbar.panel, borderColor: theme.toolbar.border, color: panelOpen ? theme.toolbar.activeText : theme.node.text }}
                onPointerDown={(event) => event.stopPropagation()}
                onMouseDown={(event) => event.stopPropagation()}
                onDoubleClick={(event) => event.stopPropagation()}
                onClick={(event) => { event.stopPropagation(); onTogglePanel?.(); }}
            >
                <Layers className="size-3.5 opacity-70" />
                {layers.length}
            </button>
        </div>
    );
}

const StackLayer = memo(function StackLayer({ projectId, nodeId, layer, useOriginal, objectClass }: { projectId: string; nodeId: string; layer: CanvasNodeLayer; useOriginal: boolean; objectClass: string }) {
    const previewUrl = useImagePreview(canvasLayerPreviewKey(projectId, nodeId, layer.id), layer.storageKey || layer.content);
    const style = layer.offsetX || layer.offsetY ? { left: (layer.offsetX || 0) + "%", top: (layer.offsetY || 0) + "%" } : undefined;
    return <img data-layer-id={layer.id} src={useOriginal || !previewUrl ? layer.content : previewUrl} alt={layer.title} style={style} draggable={false} onDragStart={(event) => event.preventDefault()} className={`pointer-events-none absolute inset-0 block h-full w-full select-none ${objectClass}`} />;
});
