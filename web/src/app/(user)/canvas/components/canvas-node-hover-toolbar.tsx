"use client";

import { useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import { App, Dropdown, Modal, Segmented, Tooltip } from "antd";
import { Download, Ellipsis, FolderPlus, Image as ImageIcon, Info, LayoutTemplate, MessageSquare, Minus, Music2, Plus, RefreshCw, Scissors, Settings2, Sparkles, Trash2, Upload, Video } from "lucide-react";

import { isWorkflowProtocol } from "@/lib/model-channel";

import { canvasThemes } from "@/lib/canvas-theme";
import { formatBytes, getDataUrlByteSize, webSource } from "@/lib/image-utils";
import { useCopyText } from "@/hooks/use-copy-text";
import type { WorkflowRef } from "@/lib/workflow-channel";
import { useConfigStore } from "@/stores/use-config-store";
import { useThemeStore } from "@/stores/use-theme-store";
import { useUserStore } from "@/stores/use-user-store";
import { DESKTOP_LAYERS } from "@/lib/kie-models";
import { getResizeSizeFor, useCanvasStageStore } from "../stores/use-canvas-stage-store";
import { CanvasNodeType, type CanvasNodeData } from "../types";
import { isCanvasImageNodeType, isPanoramaNodeType } from "../utils/canvas-panorama";
import { canvasDockSpace, clampOverlayCenter, layoutImageTools, useOverlaySize } from "../utils/canvas-overlay";
import { ImageToolSettingsModal, type ImageToolbarSettingsTool } from "./canvas-image-toolbar-settings-modal";
import { ImageToolRows, IMAGE_QUICK_TOOLS_STORAGE_KEY, PANORAMA_QUICK_TOOLS_STORAGE_KEY, buildImageToolbarTools, defaultImageQuickToolIds, defaultPanoramaQuickToolIds, readImageQuickToolsConfig, type ImageQuickToolId } from "./canvas-image-toolbar-tools";

type CanvasNodeHoverToolbarProps = {
    node: CanvasNodeData | null;
    viewportSize: { width: number; height: number };
    onKeep: (nodeId: string) => void;
    onLeave: () => void;
    onInfo: (node: CanvasNodeData) => void;
    onDecreaseFont: (node: CanvasNodeData) => void;
    onIncreaseFont: (node: CanvasNodeData) => void;
    onToggleDialog: (node: CanvasNodeData) => void;
    onGenerateImage: (node: CanvasNodeData) => void;
    onUpload: (node: CanvasNodeData) => void;
    onPixelEdit: (node: CanvasNodeData) => void;
    onExtractAudio: (node: CanvasNodeData) => void;
    onTrimAudio: (node: CanvasNodeData) => void;
    onDownload: (node: CanvasNodeData) => void;
    onSaveAsset: (node: CanvasNodeData) => void;
    onUploadMediaToCloud: (node: CanvasNodeData) => void;
    onUploadImageToCloud: (node: CanvasNodeData) => void;
    onMaskEdit: (node: CanvasNodeData) => void;
    onCrop: (node: CanvasNodeData) => void;
    onSplit: (node: CanvasNodeData) => void;
    onUpscale: (node: CanvasNodeData) => void;
    onSuperResolve: (node: CanvasNodeData) => void;
    onDecomposeLayers: (node: CanvasNodeData, desktop?: boolean) => void;
    onAngle: (node: CanvasNodeData) => void;
    onLayout: (node: CanvasNodeData) => void;
    onViewImage: (node: CanvasNodeData) => void;
    onReversePrompt: (node: CanvasNodeData) => void;
    onRetry: (node: CanvasNodeData) => void;
    onToggleFreeResize: (node: CanvasNodeData) => void;
    onDelete: (node: CanvasNodeData) => void;
    onRunLocalWorkflow?: (node: CanvasNodeData, workflow: WorkflowRef) => void;
};

type ToolbarTool = {
    id: string;
    title: string;
    label: string;
    icon: ReactNode;
    onClick: () => void;
    active?: boolean;
    danger?: boolean;
};

export function CanvasNodeHoverToolbar({
    node: targetNode,
    viewportSize,
    onKeep,
    onLeave,
    onInfo,
    onDecreaseFont,
    onIncreaseFont,
    onToggleDialog,
    onGenerateImage,
    onUpload,
    onPixelEdit,
    onExtractAudio,
    onTrimAudio,
    onDownload,
    onSaveAsset,
    onUploadMediaToCloud,
    onUploadImageToCloud,
    onMaskEdit,
    onCrop,
    onSplit,
    onUpscale,
    onSuperResolve,
    onDecomposeLayers,
    onAngle,
    onLayout,
    onViewImage,
    onReversePrompt,
    onRetry,
    onToggleFreeResize,
    onDelete,
    onRunLocalWorkflow,
}: CanvasNodeHoverToolbarProps) {
    const [quickToolsConfigs, setQuickToolsConfigs] = useState(() => ({
        [IMAGE_QUICK_TOOLS_STORAGE_KEY]: { ids: defaultImageQuickToolIds, showLabels: true },
        [PANORAMA_QUICK_TOOLS_STORAGE_KEY]: { ids: defaultPanoramaQuickToolIds, showLabels: true },
    }));
    const [draftImageToolIds, setDraftImageToolIds] = useState<ImageQuickToolId[]>(defaultImageQuickToolIds);
    const [draftShowImageToolLabels, setDraftShowImageToolLabels] = useState(true);
    const [imageToolSettingsOpen, setImageToolSettingsOpen] = useState(false);
    const { message } = App.useApp();
    const { toolbar: toolbarTheme } = canvasThemes[useThemeStore((state) => state.theme)];
    const comfyChannel = useConfigStore((state) => state.publicSettings?.modelChannel.channels.find((channel) => channel.protocol === "comfyui"));
    const localWorkflowToken = useUserStore((state) => Boolean(state.token));
    const desktopEnabled = useConfigStore((state) => state.publicSettings?.modelChannel.defaultLayerModel === DESKTOP_LAYERS);
    const allowRemote = useConfigStore((state) => state.publicSettings?.modelChannel.allowUserRemoteChannel);
    const canUseDesktop = useUserStore((state) => desktopEnabled && (state.user?.role === "admin" || allowRemote));
    const localWorkflows = useMemo(() => (comfyChannel?.workflows || [])
        .filter((entry) => entry.enabled && entry.provider === "comfyui" && entry.capability === "image")
        .sort((first, second) => (first.sortOrder || 0) - (second.sortOrder || 0) || (first.shortName || first.title || first.workflowId).localeCompare(second.shortName || second.title || second.workflowId, "zh")), [comfyChannel]);
    const personalWorkflowChannels = useConfigStore((state) => state.config.localChannels);
    const workflowItems = useMemo(() => {
        const systemItems = localWorkflows.map((entry) => ({
            key: `system:${comfyChannel?.id}:${entry.kind}:${entry.workflowId}`,
            label: entry.shortName || entry.title || entry.workflowId,
            title: entry.title || entry.workflowId,
            workflow: { scope: "system" as const, channelId: comfyChannel?.id || "comfyui", kind: entry.kind || "workflow", workflowId: entry.workflowId },
        }));
        const personalItems = personalWorkflowChannels
            .filter((channel) => isWorkflowProtocol(channel.protocol))
            .flatMap((channel) => (channel.workflowSummaries || [])
                .filter((entry) => entry.enabled && entry.capability === "image" && entry.provider === channel.protocol)
                .map((entry) => ({
                    key: `${channel.id}:${entry.kind}:${entry.workflowId}`,
                    label: entry.shortName || entry.title || entry.workflowId,
                    title: `个人工作流 · ${channel.name || channel.protocol} · ${entry.title || entry.workflowId}`,
                    workflow: { scope: "personal" as const, channelId: channel.id, kind: entry.kind, workflowId: entry.workflowId },
                })));
        return [...systemItems, ...personalItems];
    }, [localWorkflows, comfyChannel, personalWorkflowChannels]);
    const node = useCanvasStageStore((state) => state.draggingNode) ? null : targetNode;
    const copyText = useCopyText();
    const isPanorama = isPanoramaNodeType(node?.type);
    const quickToolsStorageKey = isPanorama ? PANORAMA_QUICK_TOOLS_STORAGE_KEY : IMAGE_QUICK_TOOLS_STORAGE_KEY;
    const { ids: quickImageToolIds, showLabels: showImageToolLabels } = quickToolsConfigs[quickToolsStorageKey];

    useEffect(() => {
        const readQuickToolsConfig = (storageKey: string, defaultIds: ImageQuickToolId[]) => {
            try {
                const stored = window.localStorage.getItem(storageKey);
                if (stored === null) return { ids: defaultIds, showLabels: true };
                const config = readImageQuickToolsConfig(JSON.parse(stored) as unknown);
                return storageKey === PANORAMA_QUICK_TOOLS_STORAGE_KEY ? { ...config, ids: config.ids.filter((id) => id !== "replace") } : config;
            } catch {
                try {
                    window.localStorage.removeItem(storageKey);
                } catch {
                    // Ignore unavailable storage and use defaults.
                }
                return { ids: defaultIds, showLabels: true };
            }
        };

        setQuickToolsConfigs({
            [IMAGE_QUICK_TOOLS_STORAGE_KEY]: readQuickToolsConfig(IMAGE_QUICK_TOOLS_STORAGE_KEY, defaultImageQuickToolIds),
            [PANORAMA_QUICK_TOOLS_STORAGE_KEY]: readQuickToolsConfig(PANORAMA_QUICK_TOOLS_STORAGE_KEY, defaultPanoramaQuickToolIds),
        });
    }, []);

    useEffect(() => {
        setImageToolSettingsOpen(false);
    }, [node?.id]);

    if (!node) return null;

    const isImage = isCanvasImageNodeType(node.type);
    const isVideo = node.type === CanvasNodeType.Video;
    const isAudio = node.type === CanvasNodeType.Audio;
    const hasImage = isImage && Boolean(node.metadata?.content);
    const hasVideo = isVideo && Boolean(node.metadata?.content);
    const hasAudio = isAudio && Boolean(node.metadata?.content);
    const isText = node.type === CanvasNodeType.Text;
    const isConfig = node.type === CanvasNodeType.Config;
    const canOpenDialog = isText || hasImage || isVideo;
    const canRetry = node.metadata?.status === "error";
    const copyImagePrompt = (target: CanvasNodeData) => {
        const prompt = (isPanoramaNodeType(target.type) ? target.metadata?.panoramaSourcePrompt : target.metadata?.prompt)?.trim();
        if (!prompt) {
            message.warning("暂无可复制的提示词");
            return;
        }
        copyText(prompt, "提示词已复制");
    };
    const imageTools = buildImageToolbarTools(node, { onUpload, onPixelEdit, onToggleFreeResize, onMaskEdit, onCrop, onSplit, onUpscale, onSuperResolve, onDecomposeLayers, onAngle, onViewImage, onCopyPrompt: copyImagePrompt, onReversePrompt }).filter((tool) => !isPanorama || (tool.id !== "replace" && tool.id !== "pixelEdit"));

    function openImageToolSettings() {
        onKeep(node!.id);
        setDraftImageToolIds(quickImageToolIds);
        setDraftShowImageToolLabels(showImageToolLabels);
        setImageToolSettingsOpen(true);
    }

    const baseToolbarTools: ToolbarTool[] = [
        { id: "info", title: "查看节点信息", label: "信息", icon: <Info className="size-4" />, onClick: () => onInfo(node) },
        { id: "delete", title: "移除节点", label: "删除", icon: <Trash2 className="size-4" />, onClick: () => onDelete(node), danger: true },
    ];
    const nodeToolbarTools: ToolbarTool[] = [
        ...(canRetry ? [{ id: "retry", title: "重新生成", label: "重试", icon: <RefreshCw className="size-4" />, onClick: () => onRetry(node) }] : []),
        ...(hasImage || hasVideo || isText ? [{ id: "saveAsset", title: "加入我的素材", label: "存素材", icon: <FolderPlus className="size-4" />, onClick: () => onSaveAsset(node) }] : []),
        ...((hasVideo || hasAudio) && !node.metadata?.storageKey?.startsWith("server:") ? [{ id: "uploadMediaToCloud", title: "上传至云存储", label: "上传至云存储", icon: <Upload className="size-4" />, onClick: () => onUploadMediaToCloud(node) }] : []),
        ...(hasImage && !node.metadata?.storageKey?.startsWith("server:") ? [{ id: "uploadImageToCloud", title: "上传至云存储", label: "上传至云存储", icon: <Upload className="size-4" />, onClick: () => onUploadImageToCloud(node) }] : []),
        ...(hasVideo ? [{
            id: "extractAudio",
            title: "分离音频",
            label: "分离音频",
            icon: <Music2 className="size-4" />,
            onClick: () => onExtractAudio(node),
        }] : []),
        ...(hasAudio ? [{
            id: "trimAudio",
            title: "截取音频",
            label: "截取",
            icon: <Scissors className="size-4" />,
            onClick: () => onTrimAudio(node),
        }] : []),
        ...(hasImage || hasVideo || hasAudio ? [{ id: "download", title: hasAudio ? "下载音频" : hasVideo ? "下载视频" : "下载图片", label: "下载", icon: <Download className="size-4" />, onClick: () => onDownload(node) }] : []),
        ...(canOpenDialog ? [{ id: "edit", title: "编辑", label: "编辑", icon: <MessageSquare className="size-4" />, onClick: () => onToggleDialog(node) }] : []),
        ...(isText ? [{ id: "generateImage", title: "用文本生图", label: "生图", icon: <ImageIcon className="size-4" />, onClick: () => onGenerateImage(node) }] : []),
        ...(isConfig ? [{ id: "config", title: "生成配置", label: "生成配置", icon: <Settings2 className="size-4" />, onClick: () => onToggleDialog(node) }] : []),
        ...(isText ? [{ id: "decreaseFont", title: "减小字号", label: "缩小", icon: <Minus className="size-4" />, onClick: () => onDecreaseFont(node) }] : []),
        ...(isText ? [{ id: "increaseFont", title: "增大字号", label: "放大", icon: <Plus className="size-4" />, onClick: () => onIncreaseFont(node) }] : []),
        ...(isImage && !isPanorama && !hasImage ? [{ id: "uploadImage", title: "上传图片", label: "上传图片", icon: <Upload className="size-4" />, onClick: () => onUpload(node) }] : []),
        ...(isVideo ? [{ id: "uploadVideo", title: hasVideo ? "替换视频" : "上传视频", label: hasVideo ? "替换视频" : "上传视频", icon: <Video className="size-4" />, onClick: () => onUpload(node) }] : []),
        ...(isAudio ? [{ id: "uploadAudio", title: hasAudio ? "替换音频" : "上传音频", label: hasAudio ? "替换音频" : "上传音频", icon: <Music2 className="size-4" />, onClick: () => onUpload(node) }] : []),
        ...(hasImage ? imageTools.map((tool) => ({ id: tool.id, title: tool.title, label: tool.label, icon: tool.icon, active: tool.active, onClick: tool.onClick })) : []),
    ];
    const tools = [...baseToolbarTools, ...nodeToolbarTools];
    const selectableImageToolbarTools = tools.filter((tool) => tool.id !== "retry" && tool.id !== "uploadImageToCloud") as ImageToolbarSettingsTool[];
    const { toolbarTools, moreTools } = hasImage
        ? layoutImageTools(tools, quickImageToolIds, showImageToolLabels, viewportSize.width)
        : { toolbarTools: tools, moreTools: [] };
    // 第三行：本地排版按钮常驻，工作流按钮按宽度依次平铺，放不下的收进末尾「…」下拉。
    const localLabelWidth = viewportSize.width >= 260 ? 100 : 0;
    let localRemaining = Math.min(520, viewportSize.width - 16) - localLabelWidth - (isPanorama ? 0 : 76);
    const localItems = workflowItems.map(({ key, label, title, workflow }) => ({
        key, label, title, run: () => onRunLocalWorkflow?.(node, workflow),
    }));
    if (!isPanorama && canUseDesktop) {
        localItems.splice(1, 0, { key: DESKTOP_LAYERS, label: "Gemini 拆图层", title: "Gemini 拆图层", run: () => onDecomposeLayers(node, true) });
    }
    const visibleLocalWorkflows: typeof localItems = [];
    const overflowLocalWorkflows: typeof localItems = [];
    for (const entry of localItems) {
        const width = 36 + entry.label.length * 12;
        if (width <= localRemaining) {
            visibleLocalWorkflows.push(entry);
            localRemaining -= width;
        } else {
            overflowLocalWorkflows.push(entry);
        }
    }
    const localWorkflowButton = (entry: (typeof localItems)[number]) => (
        <button key={entry.key} type="button" title={entry.title} aria-label={entry.title} className="flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2 transition-colors hover:bg-current/5" style={{ color: toolbarTheme.localAccent }} onClick={entry.run}>
            <Sparkles className="size-4" />{entry.label}
        </button>
    );
    const localWorkflowRow = hasImage && (!isPanorama || Boolean(localWorkflowToken && workflowItems.length > 0)) ? (
        <>
            {!isPanorama ? (
                <button type="button" title="本地加底板、调比例与柔影（免费，不调模型）" aria-label="本地排版加底板" className="flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2 transition-colors hover:bg-current/5" style={{ color: toolbarTheme.localAccent }} onClick={() => onLayout(node)}>
                    <LayoutTemplate className="size-4" />加底板
                </button>
            ) : null}
            {localWorkflowToken && onRunLocalWorkflow ? visibleLocalWorkflows.map(localWorkflowButton) : null}
            {localWorkflowToken && onRunLocalWorkflow && overflowLocalWorkflows.length > 0 ? (
                <Dropdown
                    trigger={["click"]}
                    placement="bottomRight"
                    menu={{
                        style: { maxHeight: "min(440px, 60dvh)", overflowY: "auto" },
                        items: overflowLocalWorkflows.map((entry) => ({
                            key: entry.key,
                            label: entry.label,
                            title: entry.title,
                            icon: <Sparkles className="size-4" style={{ color: toolbarTheme.localAccent }} />,
                            onClick: entry.run,
                        })),
                    }}
                >
                    <button type="button" aria-label="更多本地模型" title="更多本地模型" className="flex h-8 shrink-0 items-center rounded-md px-2 transition-colors hover:bg-current/5" style={{ color: toolbarTheme.localAccent }}><Ellipsis className="size-4" /></button>
                </Dropdown>
            ) : null}
        </>
    ) : null;

    const closeImageToolSettings = () => {
        setImageToolSettingsOpen(false);
        onLeave();
    };

    const setDraftImageToolVisible = (id: ImageQuickToolId, visible: boolean) => {
        setDraftImageToolIds((current) => {
            const selected = new Set(current);
            if (visible) selected.add(id);
            else selected.delete(id);
            return selectableImageToolbarTools.filter((tool) => selected.has(tool.id)).map((tool) => tool.id);
        });
    };

    const saveImageToolSettings = () => {
        const config = {
            ids: isPanorama ? draftImageToolIds.filter((id) => id !== "replace") : draftImageToolIds,
            showLabels: draftShowImageToolLabels,
        };
        try {
            window.localStorage.setItem(quickToolsStorageKey, JSON.stringify(config));
        } catch {
            message.error("快捷工具配置保存失败");
            return;
        }
        setQuickToolsConfigs((current) => ({ ...current, [quickToolsStorageKey]: config }));
        closeImageToolSettings();
    };

    return (
        <>
            <ToolbarPosition node={node} viewportSize={viewportSize} onKeep={onKeep} onLeave={onLeave} imageToolSettingsOpen={imageToolSettingsOpen}>
                {!hasImage ? toolbarTools.map(tool => <ToolbarAction key={tool.id} {...tool} showLabel={showImageToolLabels} />) : (
                    <ImageToolRows tools={toolbarTools} viewportWidth={viewportSize.width}
                        render={tool => <ToolbarAction key={tool.id} {...tool} showLabel={showImageToolLabels} />}
                        localRow={localWorkflowRow}
                        more={
                    <Dropdown
                        key={node.id}
                        trigger={["click"]}
                        placement="bottomRight"
                        menu={{
                            style: { maxHeight: "min(440px, 60dvh)", overflowY: "auto" },
                            items: [
                                { key: "settings", label: "自定义工具栏", icon: <Settings2 className="size-4" />, onClick: openImageToolSettings },
                                { type: "divider" },
                                ...moreTools.map(({ id, icon, label, danger, onClick }) => ({ key: id, icon, label, danger, onClick })),
                            ],
                        }}
                    >
                        <button type="button" aria-label="更多图片工具" title="更多图片工具" className="flex size-8 shrink-0 items-center justify-center rounded-md hover:bg-current/5">
                            <Ellipsis className="size-4" />
                        </button>
                    </Dropdown>
                        }
                    />
                )}
            </ToolbarPosition>
            {hasImage ? (
                <ImageToolSettingsModal
                    viewportWidth={viewportSize.width}
                    open={imageToolSettingsOpen}
                    tools={selectableImageToolbarTools}
                    visibleTools={imageToolSettingsOpen ? layoutImageTools(tools, draftImageToolIds, draftShowImageToolLabels, viewportSize.width).toolbarTools : []}
                    selectedIds={draftImageToolIds}
                    showLabels={draftShowImageToolLabels}
                    onToggle={setDraftImageToolVisible}
                    onShowLabelsChange={setDraftShowImageToolLabels}
                    onCancel={closeImageToolSettings}
                    onSave={saveImageToolSettings}
                />
            ) : null}
        </>
    );
}

function ToolbarPosition({ node, viewportSize, onKeep, onLeave, imageToolSettingsOpen, children }: Pick<CanvasNodeHoverToolbarProps, "viewportSize" | "onKeep" | "onLeave"> & { node: CanvasNodeData; imageToolSettingsOpen: boolean; children: ReactNode }) {
    const { toolbar } = canvasThemes[useThemeStore((state) => state.theme)];
    // 工具栏跟着节点走，自己订阅视口，平移缩放时不需要页面重渲染。
    const visibleViewport = useCanvasStageStore((state) => state.panning ? null : state.viewport);
    // 平移期间冻结位置并隐藏：跟着视口每帧改 left/top 会让浏览器每帧重算整页的合成层，开销和节点数成正比。平移结束后再回到节点上。
    const panning = visibleViewport === null;
    const viewport = visibleViewport ?? useCanvasStageStore.getState().viewport;
    // 调整大小过程中节点的新位置和尺寸只在舞台 store 里，松手才写回节点。
    const resizePreview = useCanvasStageStore((state) => (node ? getResizeSizeFor(state, node.id) : null));
    const { ref: toolbarRef, size: toolbarSize } = useOverlaySize<HTMLDivElement>(node?.id);
    const [panelHeight, setPanelHeight] = useState(0);
    useLayoutEffect(() => {
        const editor = toolbarRef.current?.parentElement?.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(node.id)}"] [data-prompt-panel]`);
        if (!editor) { setPanelHeight(0); return; }
        const measure = () => setPanelHeight(editor.offsetHeight);
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(editor);
        return () => observer.disconnect();
    }, [node.id, toolbarRef]);

    const nodePosition = resizePreview?.position ?? node.position;
    const nodeWidth = resizePreview?.width ?? node.width;
    const rawLeft = viewport.x + (nodePosition.x + nodeWidth / 2) * viewport.k;
    const left = toolbarSize.width ? clampOverlayCenter(rawLeft, toolbarSize.width, viewportSize.width) : rawLeft;
    const aboveTop = viewport.y + (nodePosition.y - 28) * viewport.k - 8;
    const top = Math.max(60, Math.min(aboveTop - toolbarSize.height, viewportSize.height - toolbarSize.height - panelHeight - canvasDockSpace(viewportSize.width) - 8));
    return (
        <div
            ref={toolbarRef}
            className={`absolute z-[70] flex -translate-x-1/2 items-center justify-center rounded-lg border p-1 text-xs shadow-sm ${isCanvasImageNodeType(node.type) ? "" : "flex-wrap"}`}
            style={{ background: toolbar.panel, borderColor: toolbar.border, color: toolbar.item, left: panning ? undefined : left, top: panning ? undefined : top, visibility: panning ? "hidden" : undefined, width: "max-content", maxWidth: `min(800px, calc(${viewportSize.width}px - 16px))` }}
            onMouseEnter={() => onKeep(node.id)}
            onMouseLeave={() => {
                if (!imageToolSettingsOpen) onLeave();
            }}
            onMouseDown={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
        >
            {children}
        </div>
    );
}

export function CanvasNodeInfoModal({ node, open, onClose }: { node: CanvasNodeData | null; open: boolean; onClose: () => void }) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const [view, setView] = useState<"info" | "json">("info");
    const imageBytes = isCanvasImageNodeType(node?.type) && node?.metadata?.content ? getDataUrlByteSize(node.metadata.content) : 0;
    const batchCount = isCanvasImageNodeType(node?.type) ? node?.metadata?.batchChildIds?.length || 0 : 0;
    const { sourceUrl, sourceImageUrl } = webSource(node?.metadata);
    const json = useMemo(() => {
        if (!node) return "";
        return JSON.stringify(
            node,
            (key, value) => {
                if (key === "panoramaFinalPrompt") return undefined;
                if (key === "content" && typeof value === "string" && value.startsWith("data:image/")) {
                    return "[base64 image]";
                }
                return value;
            },
            2,
        );
    }, [node]);

    useEffect(() => {
        if (open) setView("info");
    }, [node?.id, open]);

    const title = (
        <div className="flex items-center justify-between gap-4 pr-12">
            <span>节点信息</span>
            <Segmented
                size="small"
                value={view}
                onChange={(value) => setView(value as "info" | "json")}
                options={[
                    { label: "信息", value: "info" },
                    { label: "JSON", value: "json" },
                ]}
            />
        </div>
    );

    return (
        <Modal className="canvas-node-info-modal" title={title} open={open && Boolean(node)} centered footer={null} onCancel={onClose}>
            {node ? (
                <div className="h-[56vh] min-h-[360px] text-sm">
                    {view === "info" ? (
                        <div className="thin-scrollbar h-full space-y-3 overflow-auto pr-1">
                            <InfoRow label="ID" value={node.id} />
                            <InfoRow label="名称" value={node.title || "未命名节点"} />
                            {sourceUrl && <InfoRow label="来源网页" value={<a className="break-all underline" href={sourceUrl} target="_blank" rel="noopener noreferrer">{sourceUrl}</a>} />}
                            {sourceImageUrl && <InfoRow label="原图地址" value={<a className="break-all underline" href={sourceImageUrl} target="_blank" rel="noopener noreferrer">{sourceImageUrl}</a>} />}
                            <InfoRow label="类型" value={node.type === CanvasNodeType.Text ? "文本" : node.type === CanvasNodeType.Image ? "图片" : node.type === CanvasNodeType.Panorama ? "全景图" : node.type === CanvasNodeType.Video ? "视频" : node.type === CanvasNodeType.Audio ? "音频" : node.type === CanvasNodeType.Director ? "导演台" : node.type === CanvasNodeType.Group ? "组" : "生成配置"} />
                            <InfoRow label="尺寸" value={`${Math.round(node.width)} x ${Math.round(node.height)}`} />
                            <InfoRow label="位置" value={`${Math.round(node.position.x)}, ${Math.round(node.position.y)}`} />
                            <InfoRow label="状态" value={node.metadata?.status || "idle"} />
                            {batchCount > 1 ? <InfoRow label="图片组" value={`${batchCount} 张`} /> : null}
                            {(isPanoramaNodeType(node.type) ? node.metadata?.panoramaSourcePrompt : node.metadata?.prompt) ? <InfoRow label="提示词" value={isPanoramaNodeType(node.type) ? node.metadata?.panoramaSourcePrompt : node.metadata?.prompt} /> : null}
                            {imageBytes ? <InfoRow label="图片大小" value={formatBytes(imageBytes)} /> : null}
                            {node.metadata?.errorDetails ? (
                                <div className="rounded-lg border p-3 text-red-400" style={{ borderColor: theme.node.stroke }}>
                                    {node.metadata.errorDetails}
                                </div>
                            ) : null}
                        </div>
                    ) : (
                        <pre className="thin-scrollbar h-full overflow-auto rounded-lg border p-3 text-xs leading-5" style={{ background: theme.node.fill, borderColor: theme.node.stroke, color: theme.node.text }}>
                            {json}
                        </pre>
                    )}
                </div>
            ) : null}
        </Modal>
    );
}

function ToolbarAction({ title, label, icon, onClick, showLabel, active = false, danger = false }: ToolbarTool & { showLabel: boolean }) {
    const hasText = showLabel && Boolean(label);
    return (
        <Tooltip title={title} placement="top" mouseEnterDelay={0.2} classNames={{ root: "pointer-events-none" }}>
            <button type="button" className={`flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2 transition-colors hover:bg-current/5 ${active ? "bg-current/10" : ""} ${danger ? "text-red-500" : ""}`} onClick={onClick} aria-label={title}>
                {icon}
                {hasText && label}
            </button>
        </Tooltip>
    );
}

function InfoRow({ label, value }: { label: string; value: ReactNode }) {
    return (
        <div className="grid grid-cols-[72px_minmax(0,1fr)] gap-3">
            <span className="opacity-50">{label}</span>
            <span className="min-w-0 whitespace-pre-wrap break-words">{value}</span>
        </div>
    );
}
