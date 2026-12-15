"use client";

import type { ReactNode } from "react";
import { Brush, Camera, Copy, FileText, Grid2x2, Layers, Lock, LockOpen, Maximize2, Scissors, SlidersHorizontal, Sparkles, Upload, ZoomIn } from "lucide-react";

import type { CanvasNodeData } from "../types";
import { isAIImageTool } from "../utils/canvas-overlay";
import { useThemeStore } from "@/stores/use-theme-store";
import { canvasThemes } from "@/lib/canvas-theme";

export function ImageToolRows<T extends { id: string }>({ tools, render, more, localRow, viewportWidth }: {
    tools: T[];
    render: (tool: T) => ReactNode;
    more: ReactNode;
    localRow?: ReactNode;
    viewportWidth: number;
}) {
    const { toolbar } = canvasThemes[useThemeStore(state => state.theme)];
    const ai = tools.filter(tool => isAIImageTool(tool.id));
    const edit = tools.filter(tool => !isAIImageTool(tool.id));
    return <div className="grid w-max">
        <div role="group" aria-label="图片编辑" className="flex items-center justify-between">
            {viewportWidth >= 260 && <span className="w-[100px] shrink-0 border-r text-center font-medium" style={{ borderColor: toolbar.border }}>编辑(PS功能)</span>}
            {edit.map(render)}
            {more}
        </div>
        {ai.length > 0 && <div role="group" aria-label="AI 线上渠道" className="flex items-center justify-between border-t [&_svg]:text-teal-700 dark:[&_svg]:text-teal-400" style={{ borderColor: toolbar.border }}>
            {viewportWidth >= 260 && <span className="flex w-[100px] shrink-0 items-center justify-center gap-1 border-r text-xs font-semibold text-teal-700 dark:text-teal-400" style={{ borderColor: toolbar.border }}><Sparkles size={14} />AI线上渠道</span>}
            {ai.map(render)}
        </div>}
        {localRow && <div role="group" aria-label="AI本地模型" className="flex items-center justify-between border-t" style={{ borderColor: toolbar.border }}>
            {viewportWidth >= 260 && <span className="flex h-8 shrink-0 items-center gap-1 whitespace-nowrap border-r px-2 text-xs font-semibold" style={{ borderColor: toolbar.border, color: toolbar.localAccent }}><Sparkles size={14} />AI本地模型（快）</span>}
            {localRow}
        </div>}
    </div>;
}

export type ImageNodeActionToolId = "pixelEdit" | "copyPrompt" | "reversePrompt" | "replace" | "resize" | "maskEdit" | "crop" | "split" | "upscale" | "superResolve" | "layers" | "angle" | "view";
export type ImageQuickToolId = "info" | "delete" | "saveAsset" | "download" | "edit" | ImageNodeActionToolId;

export type ImageToolHandlers = {
    onUpload: (node: CanvasNodeData) => void;
    onPixelEdit: (node: CanvasNodeData) => void;
    onToggleFreeResize: (node: CanvasNodeData) => void;
    onMaskEdit: (node: CanvasNodeData) => void;
    onCrop: (node: CanvasNodeData) => void;
    onSplit: (node: CanvasNodeData) => void;
    onUpscale: (node: CanvasNodeData) => void;
    onSuperResolve: (node: CanvasNodeData) => void;
    onDecomposeLayers: (node: CanvasNodeData) => void;
    onAngle: (node: CanvasNodeData) => void;
    onViewImage: (node: CanvasNodeData) => void;
    onCopyPrompt: (node: CanvasNodeData) => void;
    onReversePrompt: (node: CanvasNodeData) => void;
};

export type ImageToolDefinition = {
    id: ImageNodeActionToolId;
    defaultVisible: boolean;
    panelLabel: string;
    label: string | ((node: CanvasNodeData) => string);
    title: string | ((node: CanvasNodeData) => string);
    icon: (node: CanvasNodeData) => ReactNode;
    active?: (node: CanvasNodeData) => boolean;
    run: (node: CanvasNodeData, handlers: ImageToolHandlers) => void;
};

export type ImageQuickToolsConfig = {
    ids: ImageQuickToolId[];
    showLabels: boolean;
};

// 默认工具有增减时递增版本号，让已保存的快捷工具配置回到新的默认值
export const IMAGE_QUICK_TOOLS_STORAGE_KEY = "canvas-image-quick-tools-v8";
export const PANORAMA_QUICK_TOOLS_STORAGE_KEY = "canvas-panorama-quick-tools-v1";

const defaultBaseToolIds: ImageQuickToolId[] = ["info", "delete", "saveAsset", "download"];

export const imageToolDefinitions: ImageToolDefinition[] = [
    {
        id: "pixelEdit",
        defaultVisible: true,
        panelLabel: "像素编辑",
        label: "像素编辑",
        title: "本地贴图、擦除、变换、调色",
        icon: () => <SlidersHorizontal className="size-4" />,
        run: (node, handlers) => handlers.onPixelEdit(node),
    },
    {
        id: "copyPrompt",
        defaultVisible: true,
        panelLabel: "复制提示词",
        label: "复制提示词",
        title: "复制生成该图片的提示词",
        icon: () => <Copy className="size-4" />,
        run: (node, handlers) => handlers.onCopyPrompt(node),
    },
    {
        id: "reversePrompt",
        defaultVisible: true,
        panelLabel: "反推提示词",
        label: "反推提示词",
        title: "创建反推提示词的文本和配置节点",
        icon: () => <FileText className="size-4" />,
        run: (node, handlers) => handlers.onReversePrompt(node),
    },
    {
        id: "replace",
        defaultVisible: true,
        panelLabel: "替换图片",
        label: "替换图片",
        title: "替换图片",
        icon: () => <Upload className="size-4" />,
        run: (node, handlers) => handlers.onUpload(node),
    },
    {
        id: "resize",
        defaultVisible: true,
        panelLabel: "锁比例",
        label: (node) => (node.metadata?.freeResize ? "自由比例" : "锁比例"),
        title: (node) => (node.metadata?.freeResize ? "切换为等比缩放" : "切换为自由比例"),
        icon: (node) => (node.metadata?.freeResize ? <LockOpen className="size-4" /> : <Lock className="size-4" />),
        active: (node) => Boolean(node.metadata?.freeResize),
        run: (node, handlers) => handlers.onToggleFreeResize(node),
    },
    {
        id: "maskEdit",
        defaultVisible: true,
        panelLabel: "局部编辑",
        label: "局部编辑",
        title: "对图片进行局部修改",
        icon: () => <Brush className="size-4" />,
        run: (node, handlers) => handlers.onMaskEdit(node),
    },
    {
        id: "crop",
        defaultVisible: true,
        panelLabel: "裁剪",
        label: "裁剪",
        title: "裁剪并生成新节点",
        icon: () => <Scissors className="size-4" />,
        run: (node, handlers) => handlers.onCrop(node),
    },
    {
        id: "split",
        defaultVisible: true,
        panelLabel: "切图",
        label: "切图",
        title: "按行列切分图片",
        icon: () => <Grid2x2 className="size-4" />,
        run: (node, handlers) => handlers.onSplit(node),
    },
    {
        id: "upscale",
        defaultVisible: true,
        panelLabel: "放大",
        label: "放大",
        title: "放大图片分辨率",
        icon: () => <ZoomIn className="size-4" />,
        run: (node, handlers) => handlers.onUpscale(node),
    },
    {
        id: "superResolve",
        defaultVisible: true,
        panelLabel: "超分",
        label: "超分",
        title: "AI 超分（Recraft）",
        icon: () => <Sparkles className="size-4" />,
        run: (node, handlers) => handlers.onSuperResolve(node),
    },
    {
        id: "layers",
        defaultVisible: true,
        panelLabel: "拆图层",
        label: "拆图层",
        title: "AI 把图片拆成可单独编辑的图层",
        icon: () => <Layers className="size-4" />,
        run: (node, handlers) => handlers.onDecomposeLayers(node),
    },
    {
        id: "angle",
        defaultVisible: true,
        panelLabel: "换视角",
        label: "换视角",
        title: "换视角 · 多视图生成或自由机位",
        icon: () => <Camera className="size-4" />,
        run: (node, handlers) => handlers.onAngle(node),
    },
    {
        id: "view",
        defaultVisible: true,
        panelLabel: "查看大图",
        label: "查看大图",
        title: "查看图片详情",
        icon: () => <Maximize2 className="size-4" />,
        run: (node, handlers) => handlers.onViewImage(node),
    },
];

export const defaultImageQuickToolIds: ImageQuickToolId[] = [...defaultBaseToolIds, ...imageToolDefinitions.filter((tool) => tool.defaultVisible).map((tool) => tool.id)];
export const defaultPanoramaQuickToolIds: ImageQuickToolId[] = defaultImageQuickToolIds.filter((id) => id !== "replace");

export function buildImageToolbarTools(node: CanvasNodeData, handlers: ImageToolHandlers) {
    return imageToolDefinitions.map((tool) => ({
        id: tool.id,
        label: resolveToolText(tool.label, node),
        title: resolveToolText(tool.title, node),
        icon: tool.icon(node),
        active: tool.active?.(node),
        onClick: () => tool.run(node, handlers),
    }));
}

export function normalizeImageQuickToolIds(value: unknown[]) {
    const allIds: ImageQuickToolId[] = [...defaultBaseToolIds, ...imageToolDefinitions.map((tool) => tool.id)];
    const ids = new Set(allIds);
    return allIds.filter((id) => value.includes(id) && ids.has(id));
}

export function readImageQuickToolsConfig(value: unknown): ImageQuickToolsConfig {
    if (Array.isArray(value)) return { ids: normalizeImageQuickToolIds(value), showLabels: true };
    if (!value || typeof value !== "object") return { ids: defaultImageQuickToolIds, showLabels: true };
    const data = value as Partial<ImageQuickToolsConfig>;
    return {
        ids: Array.isArray(data.ids) ? normalizeImageQuickToolIds(data.ids) : defaultImageQuickToolIds,
        showLabels: data.showLabels !== false,
    };
}

function resolveToolText(value: string | ((node: CanvasNodeData) => string), node: CanvasNodeData) {
    return typeof value === "function" ? value(node) : value;
}
