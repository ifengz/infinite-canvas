"use client";

import { memo, useEffect, useRef, useState } from "react";
import { ArrowUp, Bot, Check, ChevronDown, ChevronRight, ImageIcon, LoaderCircle, Maximize2, Music2, Search, Square, Star, Video, X } from "lucide-react";
import { App, Button, Input, Modal, Popover, Segmented, Tooltip } from "antd";

import { ModelIcon, useModelOptions } from "@/components/model-picker";
import { findModelDescription } from "@/lib/model-capability-seed";
import { isKIESeedreamLayerDecompositionModel, isNanoBanana3Model } from "@/lib/kie-models";
import { useCanvasUiStore } from "../stores/use-canvas-ui-store";
import { useAutoDLWorkflow } from "@/hooks/use-autodl-workflow";
import { getAutoDLCapabilities, isAutoDLConfig } from "@/lib/autodl";
import { defaultConfig, useConfigStore, useEffectiveConfig, type AiConfig } from "@/stores/use-config-store";
import { canvasModelConfig, sameWorkflow, saveCanvasDefault } from "../utils/canvas-model-selection";
import { CreditSymbol, requestCreditCost } from "@/constant/credits";
import { canvasThemes } from "@/lib/canvas-theme";
import { useThemeStore } from "@/stores/use-theme-store";
import { CanvasImageSettingsPopover } from "./canvas-image-settings-popover";
import { CanvasCameraControl } from "./canvas-camera-control";
import { CanvasPromptLibrary } from "./canvas-prompt-library";
import { CanvasAudioSettingsPopover, type CanvasAudioSettingKey } from "./canvas-audio-settings-popover";
import { CanvasPromptChipInput } from "./canvas-prompt-chip-input";
import { CanvasNodeReferenceBar } from "./canvas-node-reference-bar";
import { CanvasVideoSettingsPopover, type CanvasVideoFrameOption, type CanvasVideoResourceOption } from "./canvas-video-settings-popover";
import { CanvasNodeType, type CanvasGenerationMode, type CanvasNodeData, type CanvasNodeMetadata } from "../types";
import { PANORAMA_IMAGE_SIZE, isCanvasImageNodeType, isPanoramaNodeType } from "../utils/canvas-panorama";
import type { CanvasResourceReference } from "../utils/canvas-resource-references";

export type { CanvasVideoFrameOption };

export type CanvasNodeGenerationMode = CanvasGenerationMode;

type CanvasNodePromptPanelProps = {
    node: CanvasNodeData;
    isRunning: boolean;
    onPromptChange: (nodeId: string, prompt: string) => void;
    onConfigChange: (nodeId: string, patch: Partial<CanvasNodeData["metadata"]>) => void;
    onGenerate: (nodeId: string, mode: CanvasNodeGenerationMode, prompt: string) => void;
    onStop: (nodeId: string) => void;
    mentionReferences?: CanvasResourceReference[];
    connectedNodes?: CanvasNodeData[];
    onDisconnectReference?: (fromNodeId: string, toNodeId: string) => void;
    movableReferenceIds?: ReadonlySet<string>;
    onMoveReference?: (nodeId: string, movedId: string, targetId: string) => void;
    onStartReferenceSelection?: (nodeId: string) => void;
    videoFrameOptions?: CanvasVideoFrameOption[];
    videoResourceOptions?: CanvasVideoResourceOption[];
    onImageSettingsOpenChange?: (open: boolean) => void;
};

export function CanvasNodePromptPanel({ node, isRunning, onPromptChange, onConfigChange, onGenerate, onStop, mentionReferences = [], connectedNodes = [], videoFrameOptions = [], videoResourceOptions = [], onDisconnectReference, movableReferenceIds, onMoveReference, onStartReferenceSelection, onImageSettingsOpenChange }: CanvasNodePromptPanelProps) {
    const globalConfig = useEffectiveConfig();
    const modelCosts = useConfigStore((state) => state.publicSettings?.modelChannel.modelCosts);
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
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
    const sourcePrompt = isPanorama ? node.metadata?.panoramaSourcePrompt || "" : node.metadata?.prompt || "";
    const [prompt, setPrompt] = useState(sourcePrompt);
    const [expanded, setExpanded] = useState(false);
    const workflowRef = node.metadata?.workflowRef;
    const billingModel = workflowRef
        ? `workflow:${workflowRef.scope}:${workflowRef.channelId}:${workflowRef.kind}:${workflowRef.workflowId}`
        : config.model;
    const credits = requestCreditCost({ channelMode: config.channelMode, modelCosts, model: billingModel, resolution: mode === "video" ? config.vquality : undefined, count: mode === "image" ? config.count : 1, seconds: mode === "video" ? config.videoSeconds : undefined });

    useEffect(() => {
        setPrompt(sourcePrompt);
    }, [node.id, sourcePrompt]);

    const updatePrompt = (value: string) => {
        setPrompt(value);
        onPromptChange(node.id, value);
    };

    const canSubmit = node.metadata?.status === "stopped" || Boolean(prompt.trim()) || (mode !== "text" && Boolean(node.metadata?.workflowRef)) || (mode === "video" && isAutoDLConfig(config) && getAutoDLCapabilities(autodlWorkflow)?.promptRequired === false) || (isPanorama && (hasImageContent || mentionReferences.length > 0));

    const submit = () => {
        const text = prompt.trim();
        if (!canSubmit || generating || isStopping) return;
        onGenerate(node.id, mode, text);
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
            <CanvasNodeReferenceBar nodeId={node.id} connectedNodes={connectedNodes} onDisconnect={onDisconnectReference} movableIds={movableReferenceIds} onMove={onMoveReference} onStartSelection={onStartReferenceSelection} />
            <CanvasPromptChipInput
                quickInsert={mode === "text" ? "text" : true}
                value={prompt}
                references={mentionReferences}
                onChange={updatePrompt}
                onSubmit={submit}
                className="thin-scrollbar h-32 w-full resize-none rounded-xl px-3 py-2 text-sm leading-5 outline-none"
                style={{ background: "transparent", color: theme.node.text }}
                placeholder={isPanorama ? "描述想生成的全景，或上传/连接图片作为参考" : promptPlaceholder(mode, hasImageContent, hasTextContent)}
            />

            <div className="mt-2 flex min-w-0 items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                    <Tooltip title="放大编辑">
                        <Button type="text" className="!h-8 !w-8 !min-w-8 shrink-0 !rounded-full !bg-transparent !p-0" style={{ color: theme.node.text }} icon={<Maximize2 className="size-3.5" />} onClick={() => setExpanded(true)} aria-label="放大编辑" />
                    </Tooltip>
                    <CanvasPromptLibrary onSelect={updatePrompt} />
                    <CanvasModelPicker mode={mode} node={node} onConfigChange={onConfigChange} />
                    {mode === "image" ? (
                        <CanvasImageSettingsPopover
                            config={node.metadata?.workflowRef ? { ...config, model: "" } : config}
                            placement="topLeft"
                            buttonClassName="!h-10 !w-[148px] !shrink-0 !justify-start !rounded-full !px-3"
                            onConfigChange={(key, value) => onConfigChange(node.id, key === "count" ? { count: Number(value) || 1 } : { [key]: value })}
                            onMissingConfig={() => openConfigDialog(true)}
                            onOpenChange={onImageSettingsOpenChange}
                            showSize={!isPanorama}
                        />
                    ) : mode === "video" ? (
                        <CanvasVideoSettingsPopover config={config} buttonClassName="!h-10 !w-[148px] !shrink-0 !justify-start !rounded-full !px-3" frameOptions={videoFrameOptions} resourceOptions={videoResourceOptions} metadata={node.metadata} firstFrameNodeId={node.metadata?.firstFrameNodeId} lastFrameNodeId={node.metadata?.lastFrameNodeId} onFrameChange={(patch) => onConfigChange(node.id, patch)} onMetadataChange={(patch) => onConfigChange(node.id, patch)} onConfigChange={(key, value) => onConfigChange(node.id, videoConfigPatch(key, value))} />
                    ) : mode === "audio" ? (
                        <CanvasAudioSettingsPopover config={config} resourceOptions={videoResourceOptions} metadata={node.metadata} onMetadataChange={(patch) => onConfigChange(node.id, patch)} buttonClassName="!h-10 !w-[148px] !shrink-0 !justify-start !rounded-full !px-3" onConfigChange={(key, value) => onConfigChange(node.id, audioConfigPatch(key, value))} />
                    ) : null}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                    {mode === "video" || (mode === "image" && !isPanorama) ? (
                        <CanvasCameraControl value={node.metadata?.cameraControl} onChange={(cameraControl) => onConfigChange(node.id, { cameraControl })} buttonClassName="!h-10 !min-w-[92px] !justify-start !rounded-full !px-3" />
                    ) : null}
                <Button
                    type="primary"
                    danger={showStop}
                    className="!h-10 !min-w-16 shrink-0 !rounded-full !px-3"
                    disabled={(isStopping && !stopFailed) || (!canStop && (generating || !canSubmit))}
                    onClick={canStop ? () => onStop(node.id) : submit}
                    aria-label={canStop ? stopFailed ? "重试停止" : "停止" : isStopping ? "停止中" : "生成"}
                >
                    <span className="relative inline-flex">
                        <span className={`flex items-center gap-1.5${showStop ? " invisible" : ""}`}>
                            <span className="inline-flex items-center gap-1 text-xs font-medium tabular-nums"><CreditSymbol />{credits.toLocaleString()}</span>
                            {generating ? <LoaderCircle className="size-4 animate-spin" /> : <ArrowUp className="size-4" />}
                        </span>
                        {showStop ? <span className="absolute inset-0 flex items-center justify-center">
                            {isStopping && !stopFailed ? <LoaderCircle className="size-4 animate-spin" /> : <Square className="size-3.5" fill="currentColor" />}
                        </span> : null}
                    </span>
                </Button>
                </div>
            </div>
            <Modal title="编辑提示词" open={expanded} centered width={760} footer={null} onCancel={() => setExpanded(false)} destroyOnHidden>
                <div data-canvas-no-zoom className="pt-2" onWheelCapture={(event) => event.stopPropagation()}>
                    <CanvasNodeReferenceBar nodeId={node.id} connectedNodes={connectedNodes} onDisconnect={onDisconnectReference} movableIds={movableReferenceIds} onMove={onMoveReference} onStartSelection={(nodeId) => { setExpanded(false); onStartReferenceSelection?.(nodeId); }} />
                    <CanvasPromptChipInput
                        quickInsert={mode === "text" ? "text" : true}
                        value={prompt}
                        references={mentionReferences}
                        onChange={updatePrompt}
                        className="thin-scrollbar h-[52dvh] min-h-80 w-full cursor-text overflow-y-auto rounded-2xl border p-4 text-[15px] leading-6 outline-none"
                        style={{ background: "transparent", borderColor: theme.toolbar.border, color: theme.node.text }}
                        placeholder={isPanorama ? "描述想生成的全景，或上传/连接图片作为参考" : promptPlaceholder(mode, hasImageContent, hasTextContent)}
                    />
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
    const [offset, setOffset] = useState(0);
    const [open, setOpen] = useState(false);
    const [useDefault, setUseDefault] = useState(false);
    const [tab, setTab] = useState("推荐");
    const [task, setTask] = useState("精选");
    const [search, setSearch] = useState("");
    const [channel, setChannel] = useState("");
    const [expanded, setExpanded] = useState("");
    const favorites = useCanvasUiStore((state) => state.favoriteModelIds);
    const descriptions = useConfigStore((state) => state.publicSettings?.modelChannel.modelDescriptions);
    const { channelOptions, modelLabel } = useModelOptions(config, mode, mode !== "text");
    const { message } = App.useApp();
    const saving = useCanvasUiStore((state) => state.savingModelDefault);
    const [modeLabel, Icon] = modelModes[mode];
    const label = !toolbar && mode === "text" ? "文本" : modeLabel;
    const target = useDefault && open ? undefined : node;
    const workflowKey = mode === "text" ? undefined : `${mode}WorkflowRef` as const;
    const workflow = target ? target.metadata?.workflowRef : workflowKey && config[workflowKey];
    const { model, activeChannelId: channelId } = canvasModelConfig(config, mode, target?.metadata);
    const current = channelOptions.find((option) => {
        if (!workflow) return option.model === model && option.channelId === channelId && !("workflowRef" in option);
        return "workflowRef" in option && sameWorkflow(option.workflowRef, workflow);
    });
    type Option = typeof channelOptions[number];
    const name = (option: Option) => "workflowRef" in option ? option.label : modelLabel(option.model, option);
    const title = current ? name(current) : workflow ? "工作流不可用" : model && channelOptions.some((option) => option.model === model) ? "请选择渠道" : "选择模型";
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
        const groups = new Map<string, Option[]>();
        const channels = new Map<string, string>();
        const query = search.trim().toLowerCase();
        const description = (option: Option) => "workflowRef" in option ? "工作流" : findModelDescription(option.model, descriptions || {});
        const ids = new Set(channelOptions.map((option) => option.model || option.key));
        const options = tab === "最近" ? recent.flatMap((key) => channelOptions.filter((option) => option.key === key)) : channelOptions;
        for (const option of options) {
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
        const tabs = ["推荐", "全部", "收藏", "最近", "渠道"];
        const selected = { background: theme.toolbar.activeBg, color: theme.toolbar.activeText };
        const comparison = expanded === "compare-version";
        return (
            <div data-canvas-no-zoom className="flex max-h-[min(420px,75dvh)] w-[min(320px,calc(100vw-24px))] flex-col gap-2 rounded-lg border p-3 text-[13px]" style={{ background: theme.node.panel, borderColor: theme.toolbar.border, color: theme.node.text }} onPointerDown={(event) => event.stopPropagation()} onMouseDown={(event) => event.stopPropagation()} onWheel={(event) => event.stopPropagation()} onKeyDown={(event) => { event.stopPropagation(); if (event.key === "Escape") setOpen(false); }}>
                <div className="flex items-center justify-between gap-1">
                    <strong>{label}模型</strong>
                    {node && toolbar ? <Segmented size="small" options={["当前节点", "默认模型"]} value={scope} onChange={(value) => { setUseDefault(value === "默认模型"); setExpanded(""); }} /> : <span className="opacity-65">{scope}</span>}
                    <button type="button" aria-label="关闭模型菜单" onClick={() => setOpen(false)}><X className="size-4" /></button>
                </div>
                <Input prefix={<Search className="size-4 opacity-60" />} allowClear value={search} placeholder="搜索模型、用途或渠道" onChange={(event) => { setSearch(event.target.value); setExpanded(""); }} />
                <div className="flex justify-between border-b" style={{ borderColor: theme.toolbar.border }}>
                    {tabs.map((item) => <button type="button" key={item} aria-pressed={tab === item} className={`border-b-2 pb-1.5 ${tab === item ? "border-current font-semibold" : "border-transparent opacity-70 hover:opacity-100"}`} onClick={() => { setTab(item); setTask("精选"); setChannel(""); setExpanded(""); }}>{item}{item === "全部" && ` ${ids.size}`}</button>)}
                </div>
                {tab === "推荐" && mode === "image" && <div className="flex gap-1 text-xs">{imageTasks.map((item) => <button type="button" key={item} aria-pressed={task === item} className="flex-1 whitespace-nowrap rounded-md border py-1 hover:opacity-80" style={{ borderColor: theme.toolbar.border, ...(item === task ? { background: theme.node.text, color: theme.node.panel } : {}) }} onClick={() => { setTask(item); setExpanded(""); }}>{item}</button>)}</div>}
                {tab === "渠道" && <select aria-label="筛选渠道" className="rounded-md p-1" style={{ background: theme.node.fill }} value={channel} onChange={(event) => { setChannel(event.target.value); setExpanded(""); }}><option value="">全部渠道</option>{[...channels].map(([id, value]) => <option value={id} key={id}>{value}</option>)}</select>}
                <div className="thin-scrollbar -mx-1 min-h-0 overflow-y-auto overscroll-contain" key={tab + task + channel + query}>
                    {latest && tab === "推荐" && task === "精选" && !query && <>
                        <button type="button" className="flex w-full justify-between rounded-md p-2 text-xs" style={selected} onClick={() => setExpanded(comparison ? "" : "compare-version")}>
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
                    {!entries.length && <div className="py-5 text-center text-xs opacity-70">{!channelOptions.length ? "暂无可用模型" : "暂无匹配项"}</div>}
                </div>
                <div className="flex items-center justify-between gap-2 border-t pt-2 text-xs" style={{ borderColor: theme.toolbar.border }}><span className="truncate">{!target && saving ? "正在保存默认模型…" : `${scope} · ${current?.channelName || "未匹配渠道"}`}</span><button type="button" className="shrink-0" onClick={() => { setOpen(false); useConfigStore.getState().openConfigDialog(true); }}>模型与设置</button></div>
            </div>
        );
    }

    function changeOpen(next: boolean) {
        setOpen(next);
        if (!next) return;
        const button = trigger.current;
        if (toolbar && button?.parentElement) setOffset(button.parentElement.getBoundingClientRect().right - button.getBoundingClientRect().right);
        setUseDefault(false);
        setTab("推荐");
        setTask("精选");
        setSearch("");
        setChannel("");
        setExpanded("");
    }

    const showTitle = node || mode === "image" ? "@[620px]:inline" : "@[900px]:inline";
    return <Popover
        trigger="click" arrow={false} placement={toolbar ? "bottomRight" : "topLeft"}
        align={toolbar ? { offset: [offset, 8] } : undefined}
        open={open} onOpenChange={changeOpen} destroyOnHidden zIndex={1300}
        styles={{ container: { padding: 0 } }} content={<>{open && menu()}</>}
    >
        <button ref={trigger} type="button" data-canvas-no-zoom aria-expanded={open} aria-label={`${label}模型：${title}`} title={`${scope} · ${title} · ${current?.channelName || "未匹配渠道"}`} className={`flex min-w-0 items-center gap-1.5 rounded-md px-2 py-1.5 text-[13px] hover:bg-current/5 ${toolbar ? "shrink" : "w-[180px]"}`} style={toolbar && (node || open) ? { background: theme.toolbar.activeBg, color: theme.toolbar.activeText } : { color: theme.toolbar.item }} onPointerDown={(event) => event.stopPropagation()} onMouseDown={(event) => event.stopPropagation()}>
            {toolbar ? <><Icon className="size-4 shrink-0" /><span className="hidden shrink-0 @[560px]:inline">{label}</span></> : <ModelIcon model={model} />}
            <span className={`truncate ${toolbar ? `hidden max-w-32 ${showTitle}` : ""}`}>{title}</span>
            {latest && <span className="shrink-0 text-xs font-medium">新</span>}
            <ChevronDown className={`size-3 shrink-0 ${toolbar ? "hidden @[560px]:inline" : ""}`} />
        </button>
    </Popover>;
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
    if (mode === "video") return "描述要生成的视频内容";
    if (mode === "audio") return "描述要生成的音频内容";
    if (mode === "image") return hasImageContent ? "请输入你想要把这张图修改成什么" : "描述要生成的图片内容";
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
