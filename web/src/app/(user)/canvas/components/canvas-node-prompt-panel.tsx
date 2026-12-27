"use client";

import dynamic from "next/dynamic";
import { memo, useEffect, useMemo, useRef, useState, type ComponentProps } from "react";
import { ArrowUp, Bot, Check, ChevronDown, ChevronRight, ImageIcon, ImagePlus, LoaderCircle, Maximize2, Music2, Palette, Search, SlidersHorizontal, Square, Star, Video } from "lucide-react";
import { App, Button, Input, Modal, Popover, Segmented, Tooltip } from "antd";
import { imageRoles, togglePromptLine, visualPresets } from "../utils/canvas-visual-prompt";

import { ModelIcon, useModelOptions } from "@/components/model-picker";
import { findModelDescription } from "@/lib/model-capability-seed";
import { isKIESeedreamLayerDecompositionModel, isNanoBanana3Model } from "@/lib/kie-models";
import { useCanvasUiStore } from "../stores/use-canvas-ui-store";
import { useAutoDLWorkflow } from "@/hooks/use-autodl-workflow";
import { getAutoDLCapabilities, isAutoDLConfig } from "@/lib/autodl";
import { defaultConfig, useConfigStore, useEffectiveConfig, type AiConfig } from "@/stores/use-config-store";
import { canvasModelConfig, canvasPromptModelConfig, saveCanvasDefault } from "../utils/canvas-model-selection";
import { editorMaxHeight } from "../utils/canvas-overlay";
import { CreditSymbol, requestCreditCost } from "@/constant/credits";
import { canPreparePromptDraft, shouldAttachCurrentImageToGeneration } from "../utils/canvas-prompt-optimization";
import { canvasThemes } from "@/lib/canvas-theme";
import { useThemeStore } from "@/stores/use-theme-store";
import { CanvasControlPanel } from "./canvas-image-settings-popover";
import { useCanvasPreference } from "../stores/use-canvas-guide";
import { CanvasCameraControl } from "./canvas-camera-control";
import { CanvasPromptLibrary } from "./canvas-prompt-library";
import { CanvasAudioSettingsPopover, type CanvasAudioSettingKey } from "./canvas-audio-settings-popover";
import { CanvasPromptChipInput } from "./canvas-prompt-chip-input";
import { CanvasNodeReferenceBar } from "./canvas-node-reference-bar";
import { IMAGE_MASK_EDIT_PROMPT_PREFIX, imageToolSuggestion } from "@/lib/image-reference-prompt";
import { ProductImageAction } from "./product-image-action";
import { isReviewImage } from "../utils/canvas-skill-review";
import { CanvasVideoSettingsPopover, type CanvasVideoFrameOption, type CanvasVideoResourceOption } from "./canvas-video-settings-popover";
import { CanvasNodeType, type CanvasGenerationMode, type CanvasNodeData, type CanvasNodeMetadata } from "../types";
import { PANORAMA_IMAGE_SIZE, isCanvasImageNodeType, isPanoramaNodeType } from "../utils/canvas-panorama";
import type { CanvasResourceReference } from "../utils/canvas-resource-references";

const CanvasPromptConfirm = dynamic(() => import("./canvas-prompt-confirm"), { ssr: false, loading: () => null });

export type { CanvasVideoFrameOption };

export type CanvasNodeGenerationMode = CanvasGenerationMode;

type CanvasNodePromptPanelProps = {
    node: CanvasNodeData;
    viewportSize: { width: number; height: number };
    isRunning: boolean;
    onPromptChange: (nodeId: string, prompt: string) => void;
    onConfigChange: (nodeId: string, patch: Partial<CanvasNodeData["metadata"]>) => void;
    onGenerate: (nodeId: string, mode: CanvasNodeGenerationMode, prompt: string) => void;
    onMaskEdit: (node: CanvasNodeData, prompt: string) => void;
    onProductImages: (node: CanvasNodeData, prompts: string[]) => void;
    onStop: (nodeId: string) => void;
    mentionReferences?: CanvasResourceReference[];
    inputNodes?: CanvasNodeData[];
    canvasPicker?: ComponentProps<typeof CanvasPromptChipInput>["canvasPicker"];
    connectedNodes?: CanvasNodeData[];
    onDisconnectReference?: (fromNodeId: string, toNodeId: string) => void;
    movableReferenceIds?: ReadonlySet<string>;
    onMoveReference?: (nodeId: string, movedId: string, targetId: string) => void;
    onStartReferenceSelection?: (nodeId: string) => void;
    videoFrameOptions?: CanvasVideoFrameOption[];
    videoResourceOptions?: CanvasVideoResourceOption[];
};

type EditorSize = { width: number; height: number };
function validSize(value: unknown): value is EditorSize {
    return !!value && typeof value === "object" && "width" in value && "height" in value && Number.isFinite(value.width) && Number.isFinite(value.height);
}

function samePromptSource(a: CanvasNodeData, b: CanvasNodeData) {
    return a.id === b.id && a.type === b.type && a.metadata?.content === b.metadata?.content
        && a.metadata?.storageKey === b.metadata?.storageKey && a.metadata?.layers === b.metadata?.layers
        && a.metadata?.model === b.metadata?.model
        && (a.type !== CanvasNodeType.Text || a.metadata?.prompt === b.metadata?.prompt);
}

export function CanvasNodePromptPanel({ node, viewportSize, isRunning, onPromptChange, onConfigChange, onGenerate, onMaskEdit, onProductImages, onStop, mentionReferences = [], inputNodes = [], canvasPicker, connectedNodes = [], videoFrameOptions = [], videoResourceOptions = [], onDisconnectReference, movableReferenceIds, onMoveReference, onStartReferenceSelection }: CanvasNodePromptPanelProps) {
    const globalConfig = useEffectiveConfig();
    const modelCosts = useConfigStore((state) => state.publicSettings?.modelChannel.modelCosts);
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const mode = defaultMode(node.type);
    const config = buildNodeConfig(globalConfig, node, mode);
    const { data: autodlWorkflow } = useAutoDLWorkflow(config, mode === "video" ? config.model : "");
    const isPanorama = isPanoramaNodeType(node.type);
    const textOverwrite = node.type === CanvasNodeType.Text && globalConfig.nodeRegenerateBehavior === "overwrite" && Boolean(node.metadata?.clientTaskId);
    const mediaLoading = (isCanvasImageNodeType(node.type) || node.type === CanvasNodeType.Video || node.type === CanvasNodeType.Audio || textOverwrite) && node.metadata?.status === "loading";
    const isStopping = node.metadata?.status === "stopping";
    const stopFailed = isStopping && Boolean(node.metadata?.errorDetails);
    const canStop = Boolean(node.metadata?.clientTaskId) && !node.metadata?.isBatchRoot && (mediaLoading || stopFailed);
    const generating = (isRunning && node.metadata?.status !== "stopped") || mediaLoading;
    const showStop = canStop || isStopping;
    const hasTextContent = node.type === CanvasNodeType.Text && Boolean(node.metadata?.content?.trim());
    const hasImageContent = isCanvasImageNodeType(node.type) && Boolean(node.metadata?.content);
    const storedPrompt = isPanorama ? node.metadata?.panoramaSourcePrompt || "" : node.metadata?.prompt || "";
    const sourcePrompt = !hasImageContent && node.metadata?.maskStorageKey && storedPrompt.startsWith(IMAGE_MASK_EDIT_PROMPT_PREFIX)
        ? storedPrompt.slice(IMAGE_MASK_EDIT_PROMPT_PREFIX.length) : storedPrompt;
    const [prompt, setPrompt] = useState(sourcePrompt);
    const [expanded, setExpanded] = useState(false);
    const [confirmation, setConfirmation] = useState<{ nodeId: string; prompt: string; maskEdit?: boolean } | null>(null);
    const confirmationRef = useRef(false);
    const [draft, setDraft] = useState<{ node: CanvasNodeData; inputs: CanvasNodeData[]; config: AiConfig; imageModel: string; text: string } | null>(null);
    const optimize = Boolean(prompt.trim()) && !isPanorama && !node.metadata?.workflowRef && (node.type === CanvasNodeType.Image || node.type === CanvasNodeType.Video);
    const [size, saveSize] = useCanvasPreference("prompt-size-v2", { width: mode === "text" ? 500 : mode === "image" ? 640 : 600, height: mode === "image" ? 84 : 76 }, validSize);
    const maxHeight = editorMaxHeight(viewportSize);
    const maxPromptHeight = Math.max(36, Math.min(maxHeight - 84, viewportSize.height - 376));
    const [editorHeight, setEditorHeight] = useState(size.height);
    const drag = useRef<{ left: number; top: number; start: EditorSize; next: EditorSize; frame: number } | null>(null);
    const editor = useRef<HTMLDivElement>(null);
    useEffect(() => () => { if (drag.current) cancelAnimationFrame(drag.current.frame); }, []);
    useEffect(() => { setEditorHeight(size.height); }, [node.id, size.height]);
    // 文本超过当前高度时自动拉高编辑框（不超过上限），用户手动拖拽仍可调整高度。
    useEffect(() => {
        const input = editor.current?.querySelector<HTMLElement>('[contenteditable="true"]');
        if (!input || input.scrollHeight <= input.clientHeight + 2) return;
        setEditorHeight(Math.min(maxPromptHeight, Math.max(76, input.scrollHeight)));
    }, [prompt, maxPromptHeight, node.id, size.width]);
    const workflowRef = node.metadata?.workflowRef;
    const editSuggestion = node.type === CanvasNodeType.Image && isReviewImage(node) && !generating && !workflowRef
        && config.count === "1" && !connectedNodes.length && mentionReferences.every(ref => ref.nodeId === node.id)
        ? imageToolSuggestion(prompt, mentionReferences[0]?.label || "图片1") : undefined;
    const editAction = editSuggestion && (
        <ProductImageAction key={`action-${node.id}`} suggestion={editSuggestion}
            onMaskEdit={text => {
                if (confirmationRef.current) return;
                confirmationRef.current = true;
                setExpanded(false);
                setConfirmation({ nodeId: node.id, prompt: text, maskEdit: true });
            }}
            onGenerate={prompts => { setExpanded(false); onProductImages(node, prompts); }} />
    );
    const billingModel = workflowRef
        ? `workflow:${workflowRef.scope}:${workflowRef.channelId}:${workflowRef.kind}:${workflowRef.workflowId}`
        : config.model;
    const credits = requestCreditCost({ channelMode: config.channelMode, modelCosts, model: billingModel, resolution: mode === "video" ? config.vquality : undefined, count: mode === "image" ? config.count : 1, seconds: mode === "video" ? config.videoSeconds : undefined });

    useEffect(() => {
        confirmationRef.current = false;
        setConfirmation(null);
        setDraft(null);
    }, [node.id]);

    useEffect(() => {
        setPrompt(sourcePrompt);
    }, [node.id, sourcePrompt]);

    const assistant = useMemo(() => canvasPromptModelConfig(globalConfig), [globalConfig]);
    const canPrepare = canPreparePromptDraft({
        isImageNode: node.type === CanvasNodeType.Image, hasImageContent, hasWorkflow: Boolean(workflowRef), generating, stopping: isStopping,
        channelMode: assistant.channelMode, model: assistant.model, modelCosts,
        imageCount: 1 + inputNodes.filter(item => isCanvasImageNodeType(item.type) && Boolean(item.metadata?.content)).length,
    });
    const attachCurrentImage = shouldAttachCurrentImageToGeneration({
        behavior: globalConfig.nodeRegenerateBehavior, hasImageInput: Boolean(node.metadata?.content || node.metadata?.clientTaskId),
        isBatchRoot: node.metadata?.isBatchRoot, imageModel: config.model,
    });
    // 自动保存会重建配置和节点对象。只比较影响本次优化的内容，保持参考图顺序。
    const prepared = draft && canPrepare && draft.text === prompt.trim()
        && draft.config.model === assistant.model && draft.config.activeChannelId === assistant.activeChannelId
        && draft.config.nodeRegenerateBehavior === assistant.nodeRegenerateBehavior && draft.imageModel === config.model
        && samePromptSource(draft.node, node) && draft.node.metadata?.isBatchRoot === node.metadata?.isBatchRoot
        && draft.node.metadata?.excludeUpstreamText === node.metadata?.excludeUpstreamText
        && draft.inputs.length === inputNodes.length && draft.inputs.every((item, index) => samePromptSource(item, inputNodes[index]));
    // 参考图或模型切回原值时，已失效的草稿也不能重新发起请求。
    useEffect(() => {
        if (draft && !prepared) setDraft(null);
    }, [draft, prepared]);

    const prepareDraft = (text: string) => {
        setDraft(canPrepare && text ? { node, inputs: inputNodes, config: assistant, imageModel: config.model, text } : null);
    };
    const updatePrompt = (value: string) => {
        if (value.trim() !== prompt.trim()) prepareDraft(value.trim());
        setPrompt(value);
        onPromptChange(node.id, value);
    };

    const canSubmit = node.metadata?.status === "stopped" || Boolean(prompt.trim()) || (mode !== "text" && Boolean(node.metadata?.workflowRef)) || (mode === "video" && isAutoDLConfig(config) && getAutoDLCapabilities(autodlWorkflow)?.promptRequired === false) || (isPanorama && (hasImageContent || mentionReferences.length > 0));

    const submit = () => {
        const text = prompt.trim();
        if (!canSubmit || generating || isStopping) return;
        if (optimize) {
            if (confirmationRef.current) return;
            confirmationRef.current = true;
            if (!prepared) prepareDraft(text);
            setExpanded(false);
            setConfirmation({ nodeId: node.id, prompt: text });
            return;
        }
        onGenerate(node.id, mode, text);
    };

    const presets = canvasPicker && <Popover trigger="click" placement="leftBottom" destroyOnHidden content={() => {
        const lines = new Set(prompt.split("\n"));
        const images = mentionReferences.filter(item => item.kind === "image" && item.nodeId !== node.id);
        return <div className="thin-scrollbar grid max-h-[65dvh] max-w-[80vw] gap-2 overflow-y-auto" onWheel={event => event.stopPropagation()}>
            {images.length > 0 && <div className="thin-scrollbar grid max-h-32 gap-1 overflow-y-auto border-b pb-2" style={{ borderColor: theme.toolbar.border }}>
                {images.map(image => <div key={image.nodeId} className="flex items-center gap-2">
                    <img src={image.previewUrl} alt={image.title} className="size-7 rounded object-cover" />
                    <span className="mr-auto text-xs">{image.label}</span>
                    {Object.entries(imageRoles).map(([role, constraint]) => {
                        const value = `@${image.label}，${constraint}`;
                        const selected = lines.has(`【${role}】${value}`);
                        return <Button key={role} size="small" type={selected ? "primary" : "text"} aria-label={`${image.label}作为${role}`} aria-pressed={selected} title={constraint} onClick={() => updatePrompt(togglePromptLine(prompt, role, value, images.map(item => `@${item.label}，${constraint}`)))}>{role}</Button>;
                    })}
                </div>)}
            </div>}
            {Object.entries(visualPresets).map(([group, options]) => {
                if (mode !== "video" && (group === "运镜" || group === "节奏")) return null;
                return <div key={group} className="flex items-baseline gap-2">
                    <span className="shrink-0 text-xs" style={{ color: theme.node.muted }}>{group}</span>
                    <div className="flex flex-wrap gap-1">{options.map(value => {
                        const selected = lines.has(`【${group}】${value}`);
                        return <Button key={value} size="small" type={selected ? "primary" : "text"} aria-pressed={selected} onClick={() => updatePrompt(togglePromptLine(prompt, group, value, options))}>{value}</Button>;
                    })}</div>
                </div>;
            })}
        </div>;
    }}><Button type="text" title="视觉预设" aria-label="视觉预设" icon={<Palette size={16} />} /></Popover>;

    return (
        <div
            ref={editor}
            data-prompt-panel
            onCompositionStartCapture={() => setDraft(null)}
            data-canvas-no-zoom
            className="thin-scrollbar relative max-w-full overflow-y-auto rounded-2xl border p-3 shadow-xl backdrop-blur"
            style={{ background: theme.toolbar.panel, borderColor: theme.toolbar.border, color: theme.node.text, width: size.width, maxHeight }}
            onMouseDown={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
            onWheel={(event) => event.stopPropagation()}
        >
            {connectedNodes.length > 0 && <CanvasNodeReferenceBar nodeId={node.id} connectedNodes={connectedNodes} onDisconnect={onDisconnectReference} movableIds={movableReferenceIds} onMove={onMoveReference} onStartSelection={onStartReferenceSelection} />}
            <CanvasPromptChipInput
                key={node.id}
                quickInsert={mode === "text" ? "text" : true}
                value={prompt}
                references={mentionReferences}
                canvasPicker={canvasPicker}
                onChange={updatePrompt}
                onSubmit={submit}
                submitShortcut="ctrl-enter"
                className="thin-scrollbar w-full rounded-xl px-2 py-2 text-sm leading-5 outline-none"
                style={{ background: "transparent", color: theme.node.text, height: `var(--prompt-height, ${editorHeight}px)`, maxHeight: maxPromptHeight }}
                placeholder={isPanorama ? "想象你站在场景正中央，上传的东西围绕在你四周。写下：什么场景 + 东西摆在哪。例：厨房，咖啡机在桌上，沥水架在水槽旁。" : promptPlaceholder(mode, hasImageContent, hasTextContent)}
            />

            {!expanded && editAction}
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t pt-2" style={{ borderColor: theme.toolbar.border }}>
                <div className="flex min-w-0 flex-wrap items-center gap-0.5 [&>.ant-btn-icon-only]:!w-7">
                    {!connectedNodes.length && onStartReferenceSelection && <Tooltip title="从画布添加参考"><Button type="text" icon={<ImagePlus size={16} />} aria-label="添加参考" onClick={() => onStartReferenceSelection(node.id)} /></Tooltip>}
                    <Tooltip title="放大编辑">
                        <Button type="text" className="!h-8 !w-8 !min-w-8 shrink-0 !rounded-full !bg-transparent !p-0" style={{ color: theme.node.text }} icon={<Maximize2 className="size-3.5" />} onClick={() => setExpanded(true)} aria-label="放大编辑" />
                    </Tooltip>
                    <CanvasPromptLibrary onSelect={updatePrompt} />
                    {presets}
                    {mode !== "image" && <CanvasModelPicker mode={mode} node={node} onConfigChange={onConfigChange} />}
                    {mode === "video" ? (
                        <CanvasVideoSettingsPopover config={config} buttonClassName="!h-10 !w-[148px] !shrink-0 !justify-start !rounded-full !px-3" frameOptions={videoFrameOptions} resourceOptions={videoResourceOptions} metadata={node.metadata} firstFrameNodeId={node.metadata?.firstFrameNodeId} lastFrameNodeId={node.metadata?.lastFrameNodeId} onFrameChange={(patch) => onConfigChange(node.id, patch)} onMetadataChange={(patch) => onConfigChange(node.id, patch)} onConfigChange={(key, value) => onConfigChange(node.id, videoConfigPatch(key, value))} />
                    ) : mode === "audio" ? (
                        <CanvasAudioSettingsPopover config={config} resourceOptions={videoResourceOptions} metadata={node.metadata} onMetadataChange={(patch) => onConfigChange(node.id, patch)} buttonClassName="!h-10 !w-[148px] !shrink-0 !justify-start !rounded-full !px-3" onConfigChange={(key, value) => onConfigChange(node.id, audioConfigPatch(key, value))} />
                    ) : null}
                </div>
                <div className="ml-auto flex shrink-0 items-center gap-2 pr-2">
                    {mode === "video" || (mode === "image" && !isPanorama) ? (
                        <CanvasCameraControl value={node.metadata?.cameraControl} onChange={(cameraControl) => onConfigChange(node.id, { cameraControl })} buttonClassName="!h-8 !rounded-lg !px-2" />
                    ) : null}
                <Button
                    type="primary"
                    danger={showStop}
                    className="!h-10 !min-w-16 shrink-0 !rounded-full !px-3"
                    disabled={(isStopping && !stopFailed) || (!canStop && (generating || !canSubmit))}
                    onClick={canStop ? () => onStop(node.id) : submit}
                    aria-label={canStop ? stopFailed ? "重试停止" : "停止" : isStopping ? "停止中" : optimize ? "优化提示词" : "生成"}
                >
                    <span className="relative inline-flex">
                        <span className={`flex items-center gap-1.5${showStop ? " invisible" : ""}`}>
                            {optimize && !showStop ? <span className="text-xs font-medium">优化提示词</span> : <span className="inline-flex items-center gap-1 text-xs font-medium tabular-nums"><CreditSymbol />{credits.toLocaleString()}</span>}
                            {generating ? <LoaderCircle className="size-4 animate-spin" /> : <ArrowUp className="size-4" />}
                        </span>
                        {showStop ? <span className="absolute inset-0 flex items-center justify-center">
                            {isStopping && !stopFailed ? <LoaderCircle className="size-4 animate-spin" /> : <Square className="size-3.5" fill="currentColor" />}
                        </span> : null}
                    </span>
                </Button>
                </div>
            </div>
            <button type="button" aria-label="调整编辑框大小" title="拖动调整编辑框大小" className="absolute right-0 bottom-0 grid size-5 touch-none cursor-nwse-resize place-items-center opacity-60 hover:opacity-100"
                onPointerDown={event => {
                    if (event.button !== 0 || !editor.current) return;
                    event.currentTarget.setPointerCapture(event.pointerId);
                    const start = { width: editor.current.offsetWidth, height: editor.current.querySelector<HTMLElement>("[contenteditable]")?.offsetHeight ?? size.height };
                    drag.current = { left: event.clientX, top: event.clientY, start, next: start, frame: 0 };
                }}
                onPointerMove={event => {
                    const current = drag.current;
                    if (!current || !editor.current) return;
                    current.next = {
                        width: Math.min(viewportSize.width - 24, 960, Math.max(336, current.start.width + 2 * (event.clientX - current.left))),
                        height: Math.min(maxPromptHeight, Math.max(64, current.start.height + event.clientY - current.top)),
                    };
                    if (!current.frame) current.frame = requestAnimationFrame(() => {
                        current.frame = 0;
                        editor.current?.style.setProperty("width", `${current.next.width}px`);
                        editor.current?.style.setProperty("--prompt-height", `${current.next.height}px`);
                    });
                }}
                onLostPointerCapture={() => {
                    if (!drag.current) return;
                    cancelAnimationFrame(drag.current.frame);
                    editor.current?.style.removeProperty("--prompt-height");
                    const { start, next } = drag.current;
                    if (next.width !== start.width || next.height !== start.height) {
                        saveSize({ width: next.width === start.width ? size.width : next.width, height: next.height === start.height ? size.height : next.height });
                    }
                    drag.current = null;
                }}
            ><span className="size-2.5 rounded-br-sm border-r-2 border-b-2" /></button>
            {(confirmation?.nodeId === node.id || prepared) && <CanvasPromptConfirm
                key={JSON.stringify([node.id, confirmation?.prompt ?? prompt.trim(), !!confirmation?.maskEdit])}
                open={Boolean(confirmation)} original={confirmation?.prompt ?? prompt.trim()} mode={mode === "video" ? "video" : "image"}
                config={assistant} references={mentionReferences.map(item => item.label)} credits={credits}
                image={mode === "image" ? { current: node, inputs: inputNodes, attachCurrentImage } : undefined}
                forceMaskEdit={confirmation?.maskEdit === true}
                onCancel={reuse => {
                    confirmationRef.current = false;
                    if (!reuse || !prepared || confirmation?.maskEdit) setDraft(null);
                    setConfirmation(null);
                }}
                onConfirm={(text, maskEdit) => {
                    if (!confirmationRef.current) return;
                    confirmationRef.current = false;
                    setDraft(null);
                    setConfirmation(null);
                    if (maskEdit) onMaskEdit(node, text);
                    else onGenerate(node.id, mode, text);
                }}
            />}
            <Modal title={<>编辑提示词 {presets}</>} open={expanded} centered width={760} footer={null} onCancel={() => setExpanded(false)} destroyOnHidden>
                <div data-canvas-no-zoom className="pt-2" onWheelCapture={(event) => event.stopPropagation()}>
                    <CanvasNodeReferenceBar nodeId={node.id} connectedNodes={connectedNodes} onDisconnect={onDisconnectReference} movableIds={movableReferenceIds} onMove={onMoveReference} onStartSelection={(nodeId) => { setExpanded(false); onStartReferenceSelection?.(nodeId); }} />
                    <CanvasPromptChipInput
                        key={node.id}
                        quickInsert={mode === "text" ? "text" : true}
                        value={prompt}
                        references={mentionReferences}
                        canvasPicker={canvasPicker}
                        onChange={updatePrompt}
                        onSubmit={submit}
                        submitShortcut="ctrl-enter"
                        className="thin-scrollbar h-[52dvh] min-h-80 w-full cursor-text overflow-y-auto rounded-2xl border p-4 text-[15px] leading-6 outline-none"
                        style={{ background: "transparent", borderColor: theme.toolbar.border, color: theme.node.text }}
                        placeholder={isPanorama ? "想象你站在场景正中央，上传的图片就是摆在你四周的东西。告诉 AI 两件事：这是什么场景（厨房、客厅、草地、球场都行），这些东西分别摆在哪个方向。比如：厨房里，咖啡机在餐桌上，沥水架在水槽旁，餐桌在水槽正前方。" : promptPlaceholder(mode, hasImageContent, hasTextContent)}
                    />
                    {editAction}
                </div>
            </Modal>
        </div>
    );
}

const modelModes = { image: ["生图", ImageIcon], video: ["视频", Video], text: ["助手", Bot], audio: ["音频", Music2] } as const;
const imageTasks = ["精选", "快速出图", "产品精修", "拆图层"];

export const CanvasModelPicker = memo(function CanvasModelPicker({ mode, node, onConfigChange, toolbar = false }: {
    mode: CanvasGenerationMode;
    node?: CanvasNodeData;
    onConfigChange: CanvasNodePromptPanelProps["onConfigChange"];
    toolbar?: boolean;
}) {
    const config = useEffectiveConfig();
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const trigger = useRef<HTMLButtonElement>(null);
    const [open, setOpen] = useState(false);
    const [filtersOpen, setFiltersOpen] = useState(false);
    const [useDefault, setUseDefault] = useState(false);
    const [tab, setTab] = useState("推荐");
    const [task, setTask] = useState("精选");
    const [search, setSearch] = useState("");
    const [channel, setChannel] = useState("");
    const [expanded, setExpanded] = useState("");
    const favorites = useCanvasUiStore((state) => state.favoriteModelIds);
    const descriptions = useConfigStore((state) => state.publicSettings?.modelChannel.modelDescriptions);
    const { channelOptions, modelLabel } = useModelOptions(config, mode, false);
    const publicChannels = useConfigStore((state) => state.publicSettings?.modelChannel.channels);
    const { message } = App.useApp();
    const saving = useCanvasUiStore((state) => state.savingModelDefault);
    const [modeLabel, Icon] = modelModes[mode];
    const label = !toolbar && mode === "text" ? "文本" : modeLabel;
    const target = useDefault && open ? undefined : node;
    const workflowKey = mode === "text" ? undefined : `${mode}WorkflowRef` as const;
    const workflow = target ? target.metadata?.workflowRef : workflowKey && config[workflowKey];
    const workflowName = useMemo(() => {
        if (!workflow) return "";
        const channel = (publicChannels || []).find((item) => item.id === workflow.channelId);
        const entry = channel?.workflows?.find((item) => item.workflowId === workflow.workflowId && item.kind === workflow.kind);
        return entry ? entry.shortName || entry.title || entry.workflowId : workflow.workflowId;
    }, [publicChannels, workflow]);
    const { model, activeChannelId: channelId } = canvasModelConfig(config, mode, target?.metadata);
    const current = channelOptions.find((option) => !("workflowRef" in option) && option.model === model && option.channelId === channelId);
    type Option = typeof channelOptions[number];
    const name = (option: Option) => "workflowRef" in option ? option.label : modelLabel(option.model, option);
    const title = workflow ? `本地 · ${workflowName}` : current ? name(current) : model && channelOptions.some((option) => option.model === model) ? "请选择渠道" : "选择模型";
    const recent = config.recentModels || [];
    const scope = target ? "当前节点" : mode === "text" ? "创作助手 · 文本默认" : "默认模型";
    const latest = mode === "image" && !workflow && /^gpt-image-[12]([.-]5)?$/.test(model) && channelOptions.find((option) => /^gpt-image-2[.-]6$/.test(option.model));

    async function choose(option: Option) {
        if (!option.channelId) return message.error("渠道不可用，请重新选择");
        if (target) {
            onConfigChange(target.id, "workflowRef" in option ? { workflowRef: option.workflowRef } : { model: option.model, channelId: option.channelId, workflowRef: undefined });
        } else {
            if (useCanvasUiStore.getState().savingModelDefault) return;
            useCanvasUiStore.setState({ savingModelDefault: true });
            try {
                await saveCanvasDefault(mode, option);
            } catch (error) {
                message.error(error instanceof Error ? error.message : "默认模型保存失败");
                return;
            } finally {
                useCanvasUiStore.setState({ savingModelDefault: false });
            }
        }
        const { config: latestConfig, updateConfig } = useConfigStore.getState();
        updateConfig("recentModels", [option.key, ...(latestConfig.recentModels || []).filter((key) => key !== option.key)].slice(0, 8));
        setOpen(false);
    }

    function menu() {
        const settings = <button type="button" className="shrink-0 rounded-md px-2 py-1 text-xs hover:bg-current/5" onClick={() => { setOpen(false); useConfigStore.getState().openConfigDialog(true); }}>模型与设置</button>;
        if (!channelOptions.length) return <div className="flex flex-col items-center gap-2 py-5">
            <span style={{ color: theme.node.muted }}>暂无可用模型</span>
            {settings}
        </div>;
        const groups = new Map<string, Option[]>();
        const channels = new Map<string, string>();
        const query = search.trim().toLowerCase();
        const description = (option: Option) => "workflowRef" in option ? "工作流" : findModelDescription(option.model, descriptions || {});
        const ids = new Set(channelOptions.map((option) => option.model || option.key));
        const options = tab === "最近" ? recent.flatMap((key) => channelOptions.filter((option) => option.key === key)) : channelOptions;
        for (const option of options) {
            if ("workflowRef" in option) continue;
            const id = option.model || option.key;
            const channelLabel = [option.channelName, option.protocol].filter(Boolean).join(" · ");
            if (option.channelId) channels.set(option.channelId, channelLabel);
            if (channel && option.channelId !== channel) continue;
            if (tab === "收藏" && !favorites.includes(id)) continue;
            const detail = description(option);
            if (query && ![id, name(option), channelLabel, detail].join(" ").toLowerCase().includes(query)) continue;
            if (task === "快速出图" && !/flare|极速|快速|草稿|草图|批量/i.test(id + detail)) continue;
            if (task === "产品精修" && !/sunburst|精修|精细|产品一致性/i.test(id + detail)) continue;
            if (task === "拆图层" && !isNanoBanana3Model(id) && !isKIESeedreamLayerDecompositionModel(id)) continue;
            if (!groups.has(id)) groups.set(id, []);
            groups.get(id)!.push(option);
        }
        const entries = [...groups.entries()];
        if (tab === "推荐") {
            const rank = ([id, routes]: typeof entries[number]) => latest && latest.model === id ? 0 : routes.some((route) => route.key === current?.key) ? 1 : description(routes[0]) ? 2 : 3;
            entries.sort((first, second) => rank(first) - rank(second));
        }
        const tabs = ["推荐", "全部", "收藏", "最近"];
        const selected = theme.selectedOption;
        const filtered = task !== "精选" || Boolean(channel);
        const comparison = expanded === "compare-version";
        return (
            <div className="flex flex-col gap-3">
                <div className="flex items-center gap-2">
                    <Input prefix={<Search className="size-4 opacity-60" />} allowClear value={search} placeholder="搜索模型、用途或渠道" onChange={(event) => { setSearch(event.target.value); setExpanded(""); }} />
                    <button type="button" title="筛选模型" aria-label="筛选模型" aria-expanded={filtersOpen} className="grid size-8 shrink-0 place-items-center rounded-lg bg-current/5 hover:bg-current/10" style={filtered || filtersOpen ? selected : undefined} onClick={() => setFiltersOpen(!filtersOpen)}><SlidersHorizontal className="size-4" /></button>
                </div>
                <div className="grid grid-cols-4 gap-0.5 rounded-lg bg-current/5 p-0.5 text-xs">
                    {tabs.map((item) => <button type="button" key={item} aria-pressed={tab === item} className="h-7 rounded-md hover:bg-current/5 aria-pressed:font-semibold" style={tab === item ? selected : undefined} onClick={() => { setTab(item); setTask("精选"); setChannel(""); setExpanded(""); }}>{item}{item === "全部" && ` ${ids.size}`}</button>)}
                </div>
                {filtersOpen && <div className="flex gap-2 text-xs">
                    {mode === "image" && <select aria-label="筛选用途" className="rounded-md p-2" style={{ background: theme.node.fill }} value={task} onChange={(event) => { setTask(event.target.value); setExpanded(""); }}>{imageTasks.map((item) => <option key={item}>{item}</option>)}</select>}
                    <select aria-label="筛选渠道" className="min-w-0 flex-1 rounded-md p-2" style={{ background: theme.node.fill }} value={channel} onChange={(event) => { setChannel(event.target.value); setExpanded(""); }}><option value="">全部渠道</option>{[...channels].map(([id, value]) => <option value={id} key={id}>{value}</option>)}</select>
                </div>}
                <div className="thin-scrollbar -mx-1 max-h-[min(320px,45dvh)] overflow-y-auto" key={tab + task + channel + query}>
                    {workflow && <div className="mb-1 rounded-md px-2 py-1.5 text-xs" style={{ background: theme.node.fill }}>
                        <div className="truncate"><span className="opacity-65">本地工作流：</span><span className="font-medium">{workflowName}</span></div>
                        <div className="mt-0.5 opacity-55">选择下方模型可切回线上渠道</div>
                    </div>}
                    {latest && tab === "推荐" && !filtered && !query && <>
                        <button type="button" className="flex w-full justify-between rounded-md bg-current/5 p-2 text-xs" onClick={() => setExpanded(comparison ? "" : "compare-version")}>
                            <span>Image 2.6 可用</span>{comparison ? "收起对比" : "对比新版 →"}
                        </button>
                        {comparison && <div className="space-y-1 p-2 text-xs"><b>{title}</b><p>{findModelDescription(model, descriptions || {}) || "暂无用途说明"}</p><b>{latest.model}</b><p>{description(latest)}</p></div>}
                    </>}
                    {task === "拆图层" && <p className="p-1 text-xs opacity-70">拆层候选模型 · 工具栏「拆图层」自动选用渠道</p>}
                    {entries.map(([id, routes]) => {
                        const first = routes[0];
                        const chosen = routes.some((route) => route.key === current?.key);
                        const saved = favorites.includes(id);
                        const detail = description(first) || (routes.length === 1 ? first.channelName : routes.map((route) => route.channelName).join(" · "));
                        return <div key={id}>
                            <div className="flex items-center rounded-md px-1 hover:bg-current/5" style={chosen ? selected : undefined}>
                                <button type="button" className="flex min-w-0 flex-1 items-center gap-2 py-1.5 text-left" title={`${name(first)} · ${detail}`} onClick={() => routes.length === 1 ? choose(first) : setExpanded(expanded === id ? "" : id)}>
                                    <ModelIcon model={first.model} /><span className="min-w-0"><span className="block truncate font-medium">{name(first)}</span><span className="block truncate text-xs opacity-65">{detail}</span></span>
                                </button>
                                {chosen && <Check className="size-3.5" />}
                                <button type="button" className="flex items-center p-1 text-xs opacity-70" aria-expanded={expanded === id} aria-label={`查看 ${name(first)} 渠道`} onClick={() => setExpanded(expanded === id ? "" : id)}>{routes.length} 渠道<ChevronRight className={`size-3 ${expanded === id ? "rotate-90" : ""}`} /></button>
                                <button type="button" aria-label={`收藏 ${name(first)}`} aria-pressed={saved} className="p-1" onClick={() => useCanvasUiStore.setState({ favoriteModelIds: saved ? favorites.filter((key) => key !== id) : [...favorites, id] })}><Star className={`size-4 ${saved ? "fill-current" : "opacity-55"}`} /></button>
                            </div>
                            {expanded === id && <div className="rounded-md px-2 py-1 text-xs" style={{ background: theme.node.fill }}>
                                {routes.map((route) => <button type="button" key={route.key} className="flex w-full items-center justify-between gap-1 py-2 text-left hover:underline" onClick={() => choose(route)}><span className="truncate">{route.channelName} · {route.protocol}</span>{current?.key === route.key ? <Check className="size-3.5" /> : "选用"}</button>)}
                            </div>}
                        </div>;
                    })}
                    {!entries.length && <div className="py-5 text-center text-xs opacity-70">暂无匹配项</div>}
                </div>
                <div className="flex items-center justify-between gap-2 border-t pt-2 text-xs" style={{ borderColor: theme.toolbar.border }}><span className="truncate" style={{ color: theme.node.muted }}>{!target && saving ? "正在保存默认模型…" : workflow ? "本地工作流" : current?.channelName || "未匹配渠道"}</span>{settings}</div>
            </div>
        );
    }

    function changeOpen(next: boolean) {
        setOpen(next);
        if (!next) return;
        setUseDefault(false);
        setFiltersOpen(false);
        setTab("推荐");
        setTask("精选");
        setSearch("");
        setChannel("");
        setExpanded("");
    }

    const showTitle = node || mode === "image" ? "@[620px]:inline" : "@[900px]:inline";
    return <>
        <button ref={trigger} type="button" data-canvas-no-zoom aria-expanded={open} aria-label={`${label}模型：${title}`} title={`${scope} · ${title} · ${workflow ? "本地工作流" : current?.channelName || "未匹配渠道"}`} className={`flex min-w-0 items-center gap-1.5 rounded-md px-2 py-1.5 text-[13px] hover:bg-current/5 ${toolbar ? "shrink" : mode === "video" ? "w-32" : "w-[180px]"}`} style={toolbar && open ? { background: theme.toolbar.activeBg, color: theme.toolbar.activeText } : { color: theme.toolbar.item }} onPointerDown={(event) => event.stopPropagation()} onMouseDown={(event) => event.stopPropagation()} onClick={() => changeOpen(!open)}>
            {toolbar ? <><Icon className="size-4 shrink-0" /><span className="hidden shrink-0 @[560px]:inline">{label}</span></> : <ModelIcon model={model} />}
            <span className={`truncate ${toolbar ? `hidden max-w-32 ${showTitle}` : ""}`}>{title}</span>
            {latest && <span className="shrink-0 text-xs font-medium">新</span>}
            <ChevronDown className={`size-3 shrink-0 ${toolbar ? "hidden @[560px]:inline" : ""} ${open ? "rotate-180" : ""}`} />
        </button>
        {open && <CanvasControlPanel trigger={trigger} placement={toolbar ? "bottomLeft" : "topLeft"} title={`${label}模型`} onClose={() => setOpen(false)}
            scope={node && toolbar ? <Segmented size="small" options={["当前节点", "默认模型"]} value={scope} onChange={(value) => { setUseDefault(value === "默认模型"); setExpanded(""); }} /> : scope}>
            {menu()}
        </CanvasControlPanel>}
    </>;
});

function defaultMode(type: CanvasNodeData["type"]): CanvasNodeGenerationMode {
    return type === CanvasNodeType.Text ? "text" : type === CanvasNodeType.Video ? "video" : type === CanvasNodeType.Audio ? "audio" : "image";
}

function buildNodeConfig(globalConfig: AiConfig, node: CanvasNodeData, mode: CanvasNodeGenerationMode): AiConfig {
    const routed = canvasModelConfig(globalConfig, mode, node.metadata);
    return {
        ...routed,
        quality: node.metadata?.quality || globalConfig.quality || defaultConfig.quality,
        size: isPanoramaNodeType(node.type) ? PANORAMA_IMAGE_SIZE : node.metadata?.size || (mode === "video" ? globalConfig.videoSize || defaultConfig.videoSize : globalConfig.size || defaultConfig.size),
        videoSeconds: isAutoDLConfig(routed, routed.model) ? node.metadata?.seconds ?? globalConfig.videoSeconds : node.metadata?.seconds || globalConfig.videoSeconds || defaultConfig.videoSeconds,
        vquality: node.metadata?.vquality || globalConfig.vquality || defaultConfig.vquality,
        videoMode: node.metadata?.mode || globalConfig.videoMode || defaultConfig.videoMode,
        videoNegativePrompt: node.metadata?.negativePrompt || globalConfig.videoNegativePrompt || defaultConfig.videoNegativePrompt,
        videoMultiShot: node.metadata?.multiShot || globalConfig.videoMultiShot || defaultConfig.videoMultiShot,
        videoShotType: node.metadata?.shotType || globalConfig.videoShotType || defaultConfig.videoShotType,
        videoGenerateAudio: node.metadata?.generateAudio || globalConfig.videoGenerateAudio || defaultConfig.videoGenerateAudio,
        videoCharacterOrientation: node.metadata?.characterOrientation || globalConfig.videoCharacterOrientation || defaultConfig.videoCharacterOrientation,
        videoWatermark: node.metadata?.watermark || globalConfig.videoWatermark || defaultConfig.videoWatermark,
        audioVoice: node.metadata?.audioVoice || globalConfig.audioVoice || defaultConfig.audioVoice,
        audioFormat: node.metadata?.audioFormat || globalConfig.audioFormat || defaultConfig.audioFormat,
        audioSpeed: node.metadata?.audioSpeed || globalConfig.audioSpeed || defaultConfig.audioSpeed,
        audioInstructions: node.metadata?.audioInstructions || globalConfig.audioInstructions || defaultConfig.audioInstructions,
        grokTtsVoice: node.metadata?.grokTtsVoice || globalConfig.grokTtsVoice || defaultConfig.grokTtsVoice,
        grokTtsLanguage: node.metadata?.grokTtsLanguage || globalConfig.grokTtsLanguage || defaultConfig.grokTtsLanguage,
        grokTtsFormat: node.metadata?.grokTtsFormat || globalConfig.grokTtsFormat || defaultConfig.grokTtsFormat,
        grokTtsSpeed: node.metadata?.grokTtsSpeed || globalConfig.grokTtsSpeed || defaultConfig.grokTtsSpeed,
        glmTtsVoice: node.metadata?.glmTtsVoice || globalConfig.glmTtsVoice || defaultConfig.glmTtsVoice,
        glmTtsFormat: node.metadata?.glmTtsFormat || globalConfig.glmTtsFormat || defaultConfig.glmTtsFormat,
        glmTtsSpeed: node.metadata?.glmTtsSpeed || globalConfig.glmTtsSpeed || defaultConfig.glmTtsSpeed,
        mimoTtsVoice: node.metadata?.mimoTtsVoice || globalConfig.mimoTtsVoice || defaultConfig.mimoTtsVoice,
        mimoTtsFormat: node.metadata?.mimoTtsFormat || globalConfig.mimoTtsFormat || defaultConfig.mimoTtsFormat,
        mimoVoiceDesignPrompt: node.metadata?.mimoVoiceDesignPrompt || globalConfig.mimoVoiceDesignPrompt || defaultConfig.mimoVoiceDesignPrompt,
        geminiTtsVoice: node.metadata?.geminiTtsVoice || globalConfig.geminiTtsVoice || defaultConfig.geminiTtsVoice,
        miniMaxTtsVoice: node.metadata?.miniMaxTtsVoice || globalConfig.miniMaxTtsVoice || defaultConfig.miniMaxTtsVoice,
        miniMaxTtsFormat: node.metadata?.miniMaxTtsFormat || globalConfig.miniMaxTtsFormat || defaultConfig.miniMaxTtsFormat,
        miniMaxTtsSpeed: node.metadata?.miniMaxTtsSpeed || globalConfig.miniMaxTtsSpeed || defaultConfig.miniMaxTtsSpeed,
        ucloudTtsVoice: node.metadata?.ucloudTtsVoice || globalConfig.ucloudTtsVoice || defaultConfig.ucloudTtsVoice,
        ucloudTtsLanguage: node.metadata?.ucloudTtsLanguage || globalConfig.ucloudTtsLanguage || defaultConfig.ucloudTtsLanguage,
        ucloudTtsSpeed: node.metadata?.ucloudTtsSpeed || globalConfig.ucloudTtsSpeed || defaultConfig.ucloudTtsSpeed,
        count: String(node.metadata?.count || (mode === "image" ? globalConfig.canvasImageCount || globalConfig.count : globalConfig.count) || defaultConfig.count),
    };
}

function promptPlaceholder(mode: CanvasNodeGenerationMode, hasImageContent: boolean, hasTextContent: boolean) {
    if (mode === "video") return "描述视频内容，输入 @ 引用画布素材";
    if (mode === "audio") return "描述要生成的音频内容";
    if (mode === "image") return hasImageContent ? "描述修改要求，输入 @ 引用画布素材" : "描述图片内容，输入 @ 引用画布素材";
    return hasTextContent ? "请输入你想要将本段文本修改成什么" : "请输入你想要生成的文本内容";
}

function videoConfigPatch(key: keyof AiConfig, value: string) {
    if (key === "videoSeconds") return { seconds: value };
    if (key === "videoMode") return { mode: value };
    if (key === "videoNegativePrompt") return { negativePrompt: value };
    if (key === "videoMultiShot") return { multiShot: value };
    if (key === "videoShotType") return { shotType: value };
    if (key === "videoGenerateAudio") return { generateAudio: value };
    if (key === "videoCharacterOrientation") return { characterOrientation: value };
    if (key === "videoWatermark") return { watermark: value };
    return { [key]: value };
}

function audioConfigPatch(key: CanvasAudioSettingKey, value: string): Partial<CanvasNodeMetadata> {
    return { [key]: value } as Partial<CanvasNodeMetadata>;
}
