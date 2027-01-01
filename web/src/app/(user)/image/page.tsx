"use client";

import {
    AlertCircle,
    BookOpen,
    Brush,
    CheckSquare,
    ChevronDown,
    ChevronLeft,
    ChevronRight,
    History,
    LayoutGrid,
    PanelRightClose,
    ChevronUp,
    ClipboardPaste,
    CloudUpload,
    Copy,
    Crop,
    Download,
    FolderPlus,
    Expand,
    ImagePlus,
    LoaderCircle,
    PanelBottom,
    PanelLeft,
    PenLine,
    Plus,
    RotateCcw,
    Sparkles,
    SlidersHorizontal,
    Trash2,
    Upload,
    WandSparkles,
    X,
    ZoomIn,
} from "lucide-react";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { App, Button, Checkbox, Drawer, Dropdown, Image, Input, Modal, Popover, Segmented, Tag, Typography } from "antd";
import localforage from "localforage";
import { saveAs } from "file-saver";

import { ImageSettingsPanel, imageQualityLabel, imageSizeLabel } from "@/components/image-settings-panel";
import { CanvasPromptChipInput } from "@/app/(user)/canvas/components/canvas-prompt-chip-input";
import { CanvasNodeType, type CanvasNodeData } from "@/app/(user)/canvas/types";
import { canvasPromptModelConfig } from "@/app/(user)/canvas/utils/canvas-model-selection";
import { CanvasControlPanel } from "@/app/(user)/canvas/components/canvas-image-settings-popover";
import { CanvasNodeCropDialog } from "@/app/(user)/canvas/components/canvas-node-crop-dialog";
import { CanvasNodeUpscaleDialog } from "@/app/(user)/canvas/components/canvas-node-upscale-dialog";
import { cropDataUrl, upscaleDataUrl } from "@/app/(user)/canvas/utils/canvas-image-data";
import { remapPromptReferences, type CanvasResourceReference } from "@/app/(user)/canvas/utils/canvas-resource-references";
import { UserPageTools } from "@/components/layout/user-page-header";
import { WorkbenchFrame, type WorkbenchPicker } from "@/components/layout/workbench-frame";
import { ModelPicker } from "@/components/model-picker";
import type { InsertAssetPayload } from "@/app/(user)/canvas/components/asset-picker-modal";
import { CanvasNodeMaskEditDialog, type CanvasImageMaskEditPayload } from "@/app/(user)/canvas/components/canvas-node-mask-edit-dialog";
import { ProductImageAction } from "@/app/(user)/canvas/components/product-image-action";
import { formatImageCost, resolveImageCost } from "@/lib/model-cost";
import { IMAGE_MASK_EDIT_PROMPT_PREFIX, imageReferenceLabel, imageToolSuggestion } from "@/lib/image-reference-prompt";
import {
    CreativeWorkflowWorkspace,
    type WorkflowExternalTaskFailure,
    type WorkflowExternalTaskStart,
    type WorkflowExternalTaskSuccess,
} from "@/components/workflows/creative-workflow-workspace";
import { normalizeLocalChannels, useConfigStore, useEffectiveConfig, type AiConfig } from "@/stores/use-config-store";
import { useCreationTheme } from "@/stores/use-theme-store";
import { nanoid } from "nanoid";
import { formatBytes, formatDuration, getDataUrlByteSize, imageMime, readImageMeta } from "@/lib/image-utils";
import { ImageRequestError, batchCanvasImageTaskStatus, createCanvasImageTask, deleteCanvasImageTask, listCanvasImageTasks, requestEdit, requestGeneration, type CanvasImageTask } from "@/services/api/image";
import { comfyOutputStorageKey, getWorkflowTask, isRetryableWorkflowError, submitWorkflowTask } from "@/services/api/workflow-generation";
import { parseWorkflowRef, type WorkflowRef } from "@/lib/workflow-channel";
import { deleteImageGenerationLogs, fetchImageGenerationLogs, saveImageGenerationLogs } from "@/services/api/generation-logs";
import { deleteImagePreviews, deleteStoredImages, deleteUnusedImagePreviews, ensureImagePreview, getImagePreviewRevision, imageToDataUrl, previewUrlFor, readRemoteImageFile, resolveImageUrl, subscribeImagePreviews, uploadImage, uploadRemoteImageToServer } from "@/services/image-storage";
import { useAssetStore } from "@/stores/use-asset-store";
import { useUserStore } from "@/stores/use-user-store";
import type { ReferenceImage } from "@/types/image";
import { batchTaskIds, findReviewLogImage, historyGroupId, matchesCategory, retryCount, reuseCount } from "./image-history";
import { type AssistantFocusSnapshot } from "./assistant-context";
import { useImageAssistant } from "./use-image-assistant";
import { ImageAssistantPanel, type MentionCandidate } from "./components/image-assistant-panel";

type GeneratedImage = {
    id: string;
    dataUrl: string;
    storageKey?: string;
    durationMs: number;
    width: number;
    height: number;
    bytes: number;
    mimeType?: string;
};

type GenerationResult = {
    id: string;
    categoryIds?: string[];
    taskLogId?: string;
    status: "pending" | "success" | "failed";
    createdAt: number;
    prompt: string;
    model: string;
    config: GenerationLogConfig;
    references: ReferenceImage[];
    image?: GeneratedImage;
    error?: string;
    errorDetail?: string;
    durationMs?: number;
    workflowId?: string;
    workflowName?: string;
    workflowInputs?: Record<string, unknown>;
    workflowTaskId?: string;
    providerWorkflowRef?: WorkflowRef;
    task?: CanvasImageTask;
    progress?: number;
    lastPolledAt?: number;
};

type GenerationLog = {
    id: string;
    createdAt: number;
    title: string;
    prompt: string;
    time: string;
    model: string;
    config: GenerationLogConfig;
    references: ReferenceImage[];
    durationMs: number;
    successCount: number;
    failCount: number;
    imageCount: number;
    size: string;
    quality: string;
    unitPriceCNY?: number;
    totalCNY?: number;
    costCredits?: number;
    costProvider?: string;
    status: "生成中" | "成功" | "失败";
    images: GeneratedImage[];
    thumbnails: string[];
    errors: string[];
    errorDetails?: string[];
    categoryIds: string[];
    workflowId?: string;
    workflowName?: string;
    workflowInputs?: Record<string, unknown>;
    workflowTaskId?: string;
    providerWorkflowRef?: WorkflowRef;
    task?: CanvasImageTask;
    lastPolledAt?: number;
};

type GenerationLogConfig = Pick<AiConfig, "channelMode" | "model" | "imageModel" | "activeChannelId" | "imageChannelId" | "quality" | "imageOutputFormat" | "size" | "count" | "apiMode" | "streamImages" | "streamPartialImages" | "responseFormatB64Json" | "codexCli">;
type RequestSnapshot = { text: string; requestConfig: AiConfig; displayConfig: GenerationLogConfig; references: ReferenceImage[]; workflowRef?: WorkflowRef };
type GenerationCategory = { id: string; name: string; createdAt: number };
type ResultViewMode = "all" | "category";
type WorkflowPollContext = { token: string; signal: AbortSignal };

type WorkbenchLayout = "side" | "bottom";
const LOG_STORE_KEY = "infinite-canvas:image_generation_logs";
const CATEGORY_STORE_KEY = "infinite-canvas:image_generation_categories";
const WORKBENCH_LAYOUT_KEY = "infinite-canvas:image-workbench-layout";
const HISTORY_COLLAPSED_KEY = "infinite-canvas:image-history-collapsed";

const RESULT_VIEW_MODE_KEY = "infinite-canvas:image-result-view-mode";
const IMAGE_TASK_POLL_INTERVAL_MS = 10000;
const HOME_IMAGE_HANDOFF_KEY = "infinite-canvas:home-image-handoff";
const CanvasPromptConfirm = dynamic(() => import("@/app/(user)/canvas/components/canvas-prompt-confirm"), { ssr: false, loading: () => null });
const logStore = localforage.createInstance({ name: "infinite-canvas", storeName: "image_generation_logs" });
const categoryStore = localforage.createInstance({ name: "infinite-canvas", storeName: "image_generation_categories" });

function promptReferences(images: ReferenceImage[]): CanvasResourceReference[] {
    return images.map((image, index) => ({ id: image.id, nodeId: image.id, label: imageReferenceLabel(index), title: image.name, previewUrl: image.dataUrl, kind: "image", active: true }));
}

export default function ImagePage() {
    const { message, modal } = App.useApp();
    const fileInputRef = useRef<HTMLInputElement>(null);
    const config = useConfigStore((state) => state.config);
    const effectiveConfig = useEffectiveConfig();
    const updateConfig = useConfigStore((state) => state.updateConfig);
    const isAiConfigReady = useConfigStore((state) => state.isAiConfigReady);
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const addAsset = useAssetStore((state) => state.addAsset);
    const token = useUserStore((state) => state.token);
    const userId = useUserStore((state) => state.user?.id || "");
    const isUserReady = useUserStore((state) => state.isReady);
    const [{ prompt, references }, setComposer] = useState<{ prompt: string; references: ReferenceImage[] }>({ prompt: "", references: [] });
    const setPrompt = useCallback((prompt: string) => setComposer((current) => ({ ...current, prompt })), []);
    const setReferences = useCallback((append: (items: ReferenceImage[]) => ReferenceImage[]) => {
        setComposer((current) => ({ ...current, references: append(current.references) }));
    }, []);
    const [uploadingCount, setUploadingCount] = useState(0);
    const [results, setResults] = useState<GenerationResult[]>([]);
    const [logs, setLogs] = useState<GenerationLog[]>([]);
    const [syncingImageIds, setSyncingImageIds] = useState<string[]>([]);
    const [categories, setCategories] = useState<GenerationCategory[]>([]);
    const [resultViewMode, setResultViewModeState] = useState<ResultViewMode>("all");
    const [activeResultCategoryId, setActiveResultCategoryId] = useState<string | null>(null);
    const [workbenchLayout, setWorkbenchLayoutState] = useState<WorkbenchLayout>("side");
    const mainRef = useRef<HTMLElement>(null);
    const [wide, setWide] = useState(false);
    useEffect(() => {
        if (!mainRef.current) return;
        const observer = new ResizeObserver(([entry]) => setWide(entry.borderBoxSize[0].inlineSize >= 900));
        observer.observe(mainRef.current, { box: "border-box" });
        return () => observer.disconnect();
    }, []);
    const [expanded, setExpanded] = useState(false);
    const [settingsOpen, setSettingsOpen] = useState(false);
    const settingsTrigger = useRef<HTMLButtonElement>(null);
    const theme = useCreationTheme();
    const mentionImages = useMemo(() => promptReferences(references), [references]);
    const [picker, setPicker] = useState<WorkbenchPicker>(null);
    const [maskEditTarget, setMaskEditTarget] = useState<{ image: { dataUrl: string }; initialPrompt?: string; model: string; channelId: string; quality: string; size: string; open: boolean } | null>(null);
    const [promptConfirm, setPromptConfirm] = useState<{ prompt: string; snapshot: RequestSnapshot; reviewImage?: { previewUrl: string; node: CanvasNodeData } | null } | null>(null);
    const [workflowDrawerOpen, setWorkflowDrawerOpen] = useState(false);
    const [selectedLogIds, setSelectedLogIds] = useState<string[]>([]);
    const [activeGroupId, setActiveGroupId] = useState<string | null>(null);
    const [assistantOpen, setAssistantOpen] = useState(false);
    const [assistantFocus, setAssistantFocus] = useState<AssistantFocusSnapshot | null>(null);
    const handleAssistantFocusChange = useCallback((next: AssistantFocusSnapshot | null) => {
        setAssistantFocus((prev) => {
            if (!prev || !next) return prev === next ? prev : next;
            return prev.groupId === next.groupId && prev.prompt === next.prompt && prev.model === next.model
                && prev.size === next.size && prev.quality === next.quality && prev.status === next.status
                && prev.imageIndex === next.imageIndex && prev.imageCount === next.imageCount
                && prev.imageId === next.imageId && prev.hasImage === next.hasImage ? prev : next;
        });
    }, []);
    const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
    const [now, setNow] = useState(Date.now());
    const accountHistorySyncEnabledRef = useRef(false);
    const saveLogChainRef = useRef<Promise<void>>(Promise.resolve());
    const pollingLogIdsRef = useRef(new Set<string>());
    const pollContextRef = useRef<WorkflowPollContext | null>(null);
    const logsRef = useRef<GenerationLog[]>([]);
    const effectiveConfigRef = useRef(effectiveConfig);

    const model = effectiveConfig.imageModel || effectiveConfig.model;
    const canGenerate = !uploadingCount && Boolean(prompt.trim() || config.imageWorkflowRef);
    const generationCount = Math.max(1, Math.min(10, Number(config.count) || 1));
    const editSuggestion = canGenerate && !config.imageWorkflowRef && generationCount === 1 && references.length === 1 && references[0].dataUrl
        ? imageToolSuggestion(prompt, mentionImages[0].label) : undefined;
    const pendingCount = results.filter((item) => item.status === "pending").length;
    const pendingLogCount = logs.filter((log) => log.status === "生成中" && log.task && !log.images.length).length;
    const usesBackendImageTasks = (value: AiConfig) => value.channelMode === "remote" || (value.channelMode === "local" && Boolean(token));
    const imageTaskConfig = () => effectiveConfigRef.current;

    const restorePendingLogResults = (sourceLogs: GenerationLog[]) => {
        const pendingLogs = sourceLogs.filter((log) => log.status === "生成中" && log.task && !log.images.length);
        if (!pendingLogs.length) return;
        setResults((value) => mergePendingLogResults(value, pendingLogs));
    };

    const pollPendingLogsOnce = (sourceLogs: GenerationLog[], context: WorkflowPollContext) => {
        const pendingLogs = sourceLogs.filter((log) => log.status === "生成中" && log.task && !log.images.length && !pollingLogIdsRef.current.has(log.id));
        if (!pendingLogs.length) return;
        void pollImageTaskLogsOnce(pendingLogs, context);
    };

    useEffect(() => {
        void refreshCategories();
        try {
            const storedLayout = window.localStorage?.getItem(WORKBENCH_LAYOUT_KEY);
            if (storedLayout === "side" || storedLayout === "bottom") setWorkbenchLayoutState(storedLayout);
            const storedViewMode = window.localStorage?.getItem(RESULT_VIEW_MODE_KEY);
            if (storedViewMode === "all" || storedViewMode === "category") setResultViewModeState(storedViewMode);
        } catch {
            // Local storage can be unavailable in restricted browser contexts.
        }
    }, []);

    useEffect(() => {
        let raw: string | null = null;
        try {
            raw = sessionStorage.getItem(HOME_IMAGE_HANDOFF_KEY);
            sessionStorage.removeItem(HOME_IMAGE_HANDOFF_KEY);
        } catch {
            return;
        }
        if (!raw) return;
        void (async () => {
            try {
                const handoff = JSON.parse(raw || "{}") as { prompt?: string; references?: Array<{ name: string; dataUrl: string; storageKey?: string; mimeType?: string }> };
                if (typeof handoff.prompt === "string" && handoff.prompt.trim()) setPrompt(handoff.prompt);
                const refs = await Promise.all((handoff.references || []).map(async (item) => {
                    const dataUrl = await resolveImageUrl(item.storageKey, item.dataUrl);
                    return { id: nanoid(), name: item.name || "素材图片", type: item.mimeType || "image/png", dataUrl, storageKey: item.storageKey } satisfies ReferenceImage;
                }));
                if (refs.length) setReferences((current) => [...current, ...refs]);
            } catch {
                message.error("读取首页生图参数失败");
            }
        })();
    }, [message]);

    useEffect(() => {
        logsRef.current = logs;
    }, [logs]);

    useEffect(() => {
        if (token) accountHistorySyncEnabledRef.current = true;
    }, [token]);

    useEffect(() => {
        effectiveConfigRef.current = effectiveConfig;
    }, [effectiveConfig]);

    useEffect(() => {
        const controller = new AbortController();
        pollContextRef.current = { token: token || "", signal: controller.signal };
        return () => controller.abort();
    }, [token, userId]);

    useEffect(() => {
        restorePendingLogResults(logs);
    }, [logs]);

    useEffect(() => {
        if (!isUserReady) return;
        let canceled = false;
        queueMicrotask(() => {
            if (canceled) return;
            void (token ? loadAccountImageHistory() : refreshLogs()).then((items) => syncBackendImageTasks(items));
        });
        return () => { canceled = true; };
    }, [isUserReady, token]);

    useEffect(() => {
        if (!pendingCount && !pendingLogCount) return;
        const timer = window.setInterval(() => setNow(Date.now()), 1000);
        return () => window.clearInterval(timer);
    }, [pendingCount, pendingLogCount]);

    useEffect(() => {
        const context = pollContextRef.current;
        if (!pendingLogCount || !context) return;
        pollPendingLogsOnce(logsRef.current, context);
        const timer = window.setInterval(() => pollPendingLogsOnce(logsRef.current, context), IMAGE_TASK_POLL_INTERVAL_MS);
        return () => window.clearInterval(timer);
    }, [pendingLogCount, token, userId]);

    const setWorkbenchLayout = (layout: WorkbenchLayout) => {
        setWorkbenchLayoutState(layout);
        try {
            window.localStorage?.setItem(WORKBENCH_LAYOUT_KEY, layout);
        } catch {
            // Keep the in-memory layout even when persistence is unavailable.
        }
    };

    const setResultViewMode = (mode: ResultViewMode) => {
        setResultViewModeState(mode);
        try {
            window.localStorage?.setItem(RESULT_VIEW_MODE_KEY, mode);
        } catch {
            // Keep current view in memory if persistence is blocked.
        }
    };

    const addReferences = async (files?: FileList | File[] | null) => {
        const imageFiles = Array.from(files || []).filter((file) => file.type.startsWith("image/"));
        if (!imageFiles.length) return;
        setUploadingCount((count) => count + imageFiles.length);
        const hideLoading = message.loading("正在上传参考图...", 0);
        try {
            const nextReferences = await Promise.all(
                imageFiles.map(async (file) => {
                    const image = await uploadImage(file);
                    return { id: nanoid(), name: file.name, type: image.mimeType, dataUrl: image.url, storageKey: image.storageKey, source: "upload" as const, temporary: true };
                }),
            );
            setReferences((value) => [...value, ...nextReferences]);
            message.success("参考图上传成功");
            return nextReferences[0].id;
        } catch (error) {
            message.error(error instanceof Error ? `上传参考图失败：${error.message}` : "上传参考图失败");
        } finally {
            hideLoading();
            setUploadingCount((count) => count - imageFiles.length);
        }
    };

    const addReferencesFromClipboard = async () => {
        try {
            const items = await navigator.clipboard.read();
            const blobs = await Promise.all(items.flatMap((item) => item.types.filter((type) => type.startsWith("image/")).map((type) => item.getType(type))));
            if (!blobs.length) {
                message.error("剪切板里没有可读取的图片");
                return;
            }
            setUploadingCount((count) => count + blobs.length);
            const hideLoading = message.loading("正在上传并读取参考图...", 0);
            try {
                const nextReferences = await Promise.all(
                    blobs.map(async (blob, index) => {
                        const image = await uploadImage(blob);
                        return { id: nanoid(), name: `clipboard-${index + 1}.png`, type: image.mimeType, dataUrl: image.url, storageKey: image.storageKey, source: "clipboard" as const, temporary: true };
                    }),
                );
                setReferences((value) => [...value, ...nextReferences]);
                message.success(`已成功上传并读取 ${nextReferences.length} 张参考图`);
            } finally {
                hideLoading();
                setUploadingCount((count) => count - blobs.length);
            }
        } catch (error) {
            message.error(error instanceof Error ? error.message : "无法读取剪贴板图片");
        }
    };

    const changeReferences = (change: ReferenceImage[] | ((items: ReferenceImage[]) => ReferenceImage[])) => {
        setComposer((current) => {
            const next = typeof change === "function" ? change(current.references) : change;
            return { references: next, prompt: remapPromptReferences(current.prompt, promptReferences(current.references), promptReferences(next)) };
        });
    };

    const removeDeletedReferences = (keys: string[]) => {
        if (keys.length) changeReferences((items) => items.filter((item) => !item.storageKey || !keys.includes(item.storageKey)));
    };

    const removeReference = async (id: string) => {
        const reference = references.find((item) => item.id === id);
        changeReferences(references.filter((ref) => ref.id !== id));
        if (!reference || !shouldDeleteReferenceFile(reference, logs, results)) {
            message.success("已从工作台移除参考图");
            return;
        }
        if (reference?.storageKey) {
            try {
                await deleteStoredImages([reference.storageKey]);
            } catch (error) {
                message.error(error instanceof Error ? error.message : "参考图文件删除失败");
            }
        }
    };

    const pastePromptFromClipboard = async () => {
        try {
            const text = (await navigator.clipboard.readText()).trim();
            if (!text) {
                message.error("剪切板里没有可读取的文本");
                return;
            }
            setPrompt(text);
            message.success("已读取剪切板文本");
        } catch {
            message.error("剪切板里没有可读取的文本");
        }
    };

    const generate = async (overrideRefs?: ReferenceImage[]) => {
        if (!canGenerate || promptConfirm) return;
        const snapshot = buildRequestSnapshot(overrideRefs ? { referenceItems: overrideRefs } : {});
        if (!snapshot) return;
        if (!snapshot.workflowRef && prompt.trim()) {
            setExpanded(false);
            const lastLog = findReviewLogImage(logs, prompt, snapshot.references);
            const lastImage = lastLog?.images[0];
            const reviewImage = lastLog && lastImage ? {
                previewUrl: lastLog.thumbnails[0] || lastImage.dataUrl,
                node: { id: "workbench-review-last", type: CanvasNodeType.Image, title: "上一张结果", position: { x: 0, y: 0 }, width: 0, height: 0, metadata: { content: lastImage.dataUrl, storageKey: lastImage.storageKey } } as CanvasNodeData,
            } : null;
            setPromptConfirm({ prompt: prompt.trim(), snapshot, reviewImage });
            return;
        }
        setPrompt("");
        await submitGenerationBatch(snapshot);
    };

    const retryLog = async (log: GenerationLog) => {
        const retryChannelId = imageTaskChannelId(log.task);
        const snapshot = buildRequestSnapshot({ promptText: log.prompt, referenceItems: log.references, taskCount: retryCount(log), configOverride: { ...log.config, ...(retryChannelId ? { imageChannelId: retryChannelId, activeChannelId: retryChannelId } : {}) }, workflowRef: log.providerWorkflowRef || null });
        if (!snapshot) return;
        await submitGenerationBatch(snapshot);
    };

    const openMaskEdit = (log: GenerationLog | GenerationResult, image: GeneratedImage) => {
        const nextModel = log.config.imageModel || log.model || model;
        setMaskEditTarget({
            image,
            model: nextModel,
            channelId: resolveImageChannelId(effectiveConfig, nextModel, imageTaskChannelId(log.task), log.config.imageChannelId, log.config.activeChannelId),
            quality: log.config.quality || "auto",
            size: log.config.size || "auto",
            open: true,
        });
    };

    const submitMaskEdit = async (payload: CanvasImageMaskEditPayload) => {
        const target = maskEditTarget;
        if (!target) return;
        try {
            const snapshot = buildRequestSnapshot({
                promptText: `${IMAGE_MASK_EDIT_PROMPT_PREFIX}${payload.prompt.trim()}`,
                taskCount: 1,
                configOverride: {
                    imageModel: payload.model || target.model,
                    imageChannelId: payload.channelId || target.channelId,
                    quality: target.quality,
                    size: target.size,
                },
                workflowRef: null,
            });
            if (!snapshot) return;
            setMaskEditTarget((value) => value ? { ...value, open: false } : value);
            const reference = { ...payload.reference, temporary: true };
            await submitGenerationBatch({ ...snapshot, references: [reference] });
        } catch (error) {
            message.error(error instanceof Error ? error.message : "局部重绘失败");
        }
    };

    const submitPersistentGenerationBatch = async (snapshot: RequestSnapshot, prompts?: string[]) => {
        const workflowToken = snapshot.workflowRef ? useUserStore.getState().token : "";
        const active = () => !snapshot.workflowRef || useUserStore.getState().token === workflowToken;
        const taskCount = prompts?.length ?? Math.max(1, Number(snapshot.displayConfig.count) || 1);
        const pendingLogs = batchTaskIds(taskCount).map((id, index) => {
            const clientTaskId = `client_image_task_${id}`;
            const task: CanvasImageTask = { id: clientTaskId, status: "queued", progress: 0, createdAt: Date.now().toString(), created_at: Date.now().toString() };
            return buildLog({
                id,
                prompt: prompts?.[index] ?? snapshot.text,
                model: snapshot.displayConfig.imageModel || snapshot.displayConfig.model,
                config: snapshot.displayConfig,
                references: snapshot.references,
                durationMs: 0,
                successCount: 0,
                failCount: 0,
                status: "生成中",
                images: [],
                errors: [],
                errorDetails: [],
                categoryIds: activeResultCategoryId ? [activeResultCategoryId] : [],
                providerWorkflowRef: snapshot.workflowRef,
                task,
                lastPolledAt: Date.now(),
            });
        });
        setActiveGroupId(historyGroupId(pendingLogs[0]));
        setResults((value) => mergePendingLogResults(value, pendingLogs));
        setNow(Date.now());

        const settled = await Promise.allSettled(pendingLogs.map((log, index) => createPersistentImageTask(log, { ...snapshot, text: log.prompt }, index, taskCount, workflowToken)));
        if (!active()) return;
        const createdCount = settled.filter((item) => item.status === "fulfilled").length;
        if (createdCount) message.success(`已创建 ${createdCount} 个图片任务`);
        if (createdCount < pendingLogs.length) message.warning(`${pendingLogs.length - createdCount} 个图片任务创建失败`);
    };

    const createPersistentImageTask = async (pendingLog: GenerationLog, snapshot: RequestSnapshot, index: number, taskCount: number, workflowToken: string) => {
        const active = () => !snapshot.workflowRef || useUserStore.getState().token === workflowToken;
        try {
            let task: CanvasImageTask;
            if (snapshot.workflowRef) {
                if (!workflowToken) throw new Error("工作流生成需要先登录");
                const referenceImages = await Promise.all(snapshot.references.map(imageToDataUrl));
                if (!active()) throw new Error("登录状态已变化");
                const created = await submitWorkflowTask(workflowToken, {
                    ref: snapshot.workflowRef,
                    expectedCapability: "image",
                    prompt: snapshot.text,
                    systemPrompt: snapshot.requestConfig.systemPrompt,
                    referenceImages,
                    size: snapshot.requestConfig.size,
                    quality: snapshot.requestConfig.quality,
                    count: 1,
                    source: "image-workbench",
                    sourceId: pendingLog.id,
                    clientTaskId: imageLogTaskId(pendingLog),
                });
                if (!active()) throw new Error("登录状态已变化");
                task = { id: created.id, status: created.status, progress: created.progress, source: "workflow", source_id: pendingLog.id };
            } else {
                task = await createCanvasImageTask(
                    { ...snapshot.requestConfig, seedIndex: index, seedCount: taskCount, count: "1" } as AiConfig & { seedIndex?: number; seedCount?: number },
                    snapshot.text,
                    snapshot.references,
                    { source: "image-workbench", sourceId: pendingLog.id, clientTaskId: imageLogTaskId(pendingLog), feature: snapshot.text.startsWith(IMAGE_MASK_EDIT_PROMPT_PREFIX) ? "局部编辑" : "图片生成" },
                );
            }
            const nextLog = { ...pendingLog, task, lastPolledAt: Date.now() };
            await saveLog(nextLog, active);
            if (!active()) throw new Error("登录状态已变化");
            setResults((value) => updateResultByLogId(value, pendingLog.id, { taskLogId: nextLog.id, task, progress: task.progress, lastPolledAt: nextLog.lastPolledAt }));
            return nextLog;
        } catch (error) {
            if (!active()) throw error;
            const nextLog = { ...pendingLog, status: "失败" as const, durationMs: Date.now() - pendingLog.createdAt, failCount: 1, errors: [errorMessage(error)], errorDetails: [errorDetail(error)], lastPolledAt: Date.now() };
            await saveLog(nextLog, active);
            if (!active()) throw error;
            setResults((value) => updateResultByLogId(value, pendingLog.id, { status: "failed", error: nextLog.errors[0], errorDetail: nextLog.errorDetails?.[0], durationMs: nextLog.durationMs, lastPolledAt: nextLog.lastPolledAt }));
            throw error;
        }
    };
    // 半秒内的重复触发（双击“生成”“重试”）直接忽略，避免同一批任务提交两次。
    const lastSubmitAtRef = useRef(0);
    const submitGenerationBatch = async (snapshot: RequestSnapshot, prompts?: string[], onAccepted?: (accepted: boolean) => void) => {
        if (Date.now() - lastSubmitAtRef.current < 500) {
            onAccepted?.(false);
            return;
        }
        lastSubmitAtRef.current = Date.now();
        onAccepted?.(true);
        if (snapshot.workflowRef || usesBackendImageTasks(snapshot.requestConfig)) {
            await submitPersistentGenerationBatch(snapshot, prompts);
            return;
        }
        const taskCount = Math.max(1, Number(snapshot.displayConfig.count) || 1);
        const taskIds = batchTaskIds(taskCount);
        const pendingTasks = taskIds.map((id) => createPendingResult(id, snapshot, activeResultCategoryId));
        setActiveGroupId(historyGroupId(pendingTasks[0]));
        setResults((value) => [...pendingTasks, ...value]);
        setNow(Date.now());

        const tasks = taskIds.map(async (id, index) => {
            const taskStartedAt = performance.now();
            try {
                const image = await runGenerationTask(id, {
                    ...snapshot,
                    requestConfig: {
                        ...snapshot.requestConfig,
                        seedIndex: index,
                        seedCount: taskCount,
                    } as any,
                });

                if (!image) {
                    throw new Error("接口没有返回图片");
                }

                const durableImage = {
                    ...image,
                    storageKey: image.storageKey || "",
                };
                
                // 更新结果状态
                setResults((value) => updateResult(value, id, { image: durableImage }));
                
                // 立即保存单张成功日志
                await saveLog(
                    buildLog({
                        id,
                        prompt: snapshot.text,
                        model: snapshot.displayConfig.imageModel || snapshot.displayConfig.model,
                        config: snapshot.displayConfig,
                        references: snapshot.references,
                        durationMs: performance.now() - taskStartedAt,
                        successCount: 1,
                        failCount: 0,
                        status: "成功",
                        images: [durableImage],
                        errors: [],
                        errorDetails: [],
                        categoryIds: activeResultCategoryId ? [activeResultCategoryId] : [],
                    }),
                );
                message.success("图片已生成");
            } catch (err) {
                const errMsg = errorMessage(err);
                const errDetail = errorDetail(err);
                
                // 立即保存单张失败日志
                await saveLog(
                    buildLog({
                        id,
                        prompt: snapshot.text,
                        model: snapshot.displayConfig.imageModel || snapshot.displayConfig.model,
                        config: snapshot.displayConfig,
                        references: snapshot.references,
                        durationMs: performance.now() - taskStartedAt,
                        successCount: 0,
                        failCount: 1,
                        status: "失败",
                        images: [],
                        errors: [errMsg],
                        errorDetails: [errDetail],
                        categoryIds: activeResultCategoryId ? [activeResultCategoryId] : [],
                    }),
                );
                message.error(errMsg || "生成失败");
            } finally {
                // 任务完成，从进行中状态移除
                setResults((value) => value.filter((item) => item.id !== id));
            }
        });

        await Promise.allSettled(tasks);
    };

    const downloadImage = async (image: GeneratedImage, index: number) => {
        try {
            const dataUrl = await imageToDataUrl(image);
            const response = await fetch(dataUrl || image.dataUrl);
            const file = await readRemoteImageFile(response, "image-" + (index + 1), image.mimeType);
            saveAs(file, file.name);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "图片下载失败");
        }
    };

    const addResultToReferences = async (image: GeneratedImage, index: number) => {
        try {
            if (image.storageKey) {
                const url = await resolveImageUrl(image.storageKey, image.dataUrl);
                setReferences((value) => [...value, { id: nanoid(), name: `result-${index + 1}.png`, type: image.mimeType || "image/png", dataUrl: url || image.dataUrl, storageKey: image.storageKey, source: "result", temporary: false }]);
            } else {
                const source = await imageToDataUrl(image);
                const stored = await uploadImage(source || image.dataUrl);
                setReferences((value) => [...value, { id: nanoid(), name: `result-${index + 1}.png`, type: stored.mimeType, dataUrl: stored.url, storageKey: stored.storageKey, source: "result", temporary: false }]);
            }
            message.success("已加入参考图");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "加入参考图失败");
        }
    };

    const saveResultToAssets = async (image: GeneratedImage, index: number) => {
        const stored = image.storageKey
            ? {
                  url: await resolveImageUrl(image.storageKey, image.dataUrl),
                  storageKey: image.storageKey,
                  width: image.width,
                  height: image.height,
                  bytes: image.bytes,
                  mimeType: image.mimeType || imageMime(image.dataUrl),
              }
            : await uploadImage(await imageToDataUrl(image));
        addAsset({
            kind: "image",
            title: `生成结果 ${index + 1}`,
            coverUrl: stored.url,
            tags: [],
            source: "生图工作台",
            data: { dataUrl: stored.url, storageKey: stored.storageKey, width: stored.width, height: stored.height, bytes: stored.bytes, mimeType: stored.mimeType },
            metadata: { source: "image-page", prompt },
        });
        message.success("已加入我的素材");
    };

    const syncImage = async (image: GeneratedImage, index: number) => {
        if (image.storageKey?.startsWith("server:") || syncingImageIds.includes(image.id)) return null;
        setSyncingImageIds((ids) => Array.from(new Set([...ids, image.id])));
        const hideLoading = message.loading("正在同步图片到云端存储...", 0);
        try {
            const uploaded = await uploadRemoteImageToServer(image.dataUrl, "image-" + (index + 1), image.mimeType);
            message.success("图片已同步到云端存储");
            return { ...image, dataUrl: uploaded.url, storageKey: uploaded.storageKey, width: uploaded.width || image.width, height: uploaded.height || image.height, bytes: uploaded.bytes || image.bytes, mimeType: uploaded.mimeType || image.mimeType };
        } catch (error) {
            const errorMessage = error instanceof Error ? error.message : "";
            if (errorMessage.includes("服务端对象存储未启用") || errorMessage.includes("用户对象存储配置不完整")) {
                message.error("未添加云存储");
            } else {
                message.error(errorMessage || "图片同步失败");
            }
            return null;
        } finally {
            hideLoading();
            setSyncingImageIds((ids) => ids.filter((id) => id !== image.id));
        }
    };

    const syncResultImage = async (resultId: string, image: GeneratedImage, index: number) => {
        const synced = await syncImage(image, index);
        if (!synced) return;
        setResults((value) => updateResult(value, resultId, { image: synced }));
    };

    const syncLogImage = async (log: GenerationLog, image: GeneratedImage, index: number) => {
        const synced = await syncImage(image, index);
        if (!synced) return;
        const nextLog = { ...log, images: log.images.map((item) => item.id === image.id ? synced : item) };
        await logStore.setItem(log.id, serializeLog(nextLog));
        const nextLogs = logs.map((item) => item.id === log.id ? nextLog : item);
        setLogs(nextLogs);
        await persistImageHistory(nextLogs, categories);
    };

    const insertPickedAsset = async (payload: InsertAssetPayload) => {
        if (payload.kind === "text") {
            setPrompt(payload.content);
        } else if (payload.kind === "image") {
            const resolvedUrl = await resolveImageUrl(payload.storageKey, payload.dataUrl);
            const safeUrl = resolvedUrl || "";
            const reference =
                payload.storageKey || payload.source === "asset" || payload.source === "library"
                    ? {
                          id: nanoid(),
                          name: payload.title,
                          type: payload.mimeType || "image/png",
                          dataUrl: safeUrl,
                          storageKey: payload.storageKey,
                          source: payload.source === "library" ? "library" : "asset",
                          assetId: payload.assetId,
                          temporary: false,
                      }
                    : (() => null)();
            if (reference) {
                if (!reference.dataUrl) {
                    message.error("引入素材失败：图片数据为空");
                    return;
                }
                setReferences((value) => [...value, reference]);
            } else {
                const stored = await uploadImage(payload.dataUrl);
                setReferences((value) => [...value, { id: nanoid(), name: payload.title, type: stored.mimeType, dataUrl: stored.url, storageKey: stored.storageKey, source: payload.source === "library" ? "library" : "upload", temporary: payload.source !== "library" }]);
            }
        } else {
            message.warning("视频素材不能作为生图参考图");
        }
    };

    const deleteBackendImageTasks = async (items: GenerationLog[]) => {
        if (!token) return;
        const tasks = Array.from(
            new Map(
                items.flatMap((item) => {
                    const taskId = item.task?.parent_task_id || item.task?.id;
                    return item.task && taskId
                        ? [[taskId, { ...item.task, id: taskId }] as const]
                        : [];
                }),
            ).values(),
        );
        await Promise.all(tasks.map((task) => deleteCanvasImageTask(imageTaskConfig(), task).catch(() => undefined)));
    };

    const deleteAccountImageLogs = async (items: GenerationLog[]) => {
        if (!token) return;
        const ids = Array.from(new Set(items.flatMap((item) => [item.id, item.task?.id].filter((id): id is string => Boolean(id)))));
        if (!ids.length) return;
        await deleteImageGenerationLogs(token, ids).catch(() => undefined);
    };

    const deleteSelectedLogs = () => {
        const deletedLogs = logs.filter((log) => selectedLogIds.includes(log.id));
        const nextLogs = logs.filter((log) => !selectedLogIds.includes(log.id));
        const imageKeys = disposableLogStorageKeys(deletedLogs, nextLogs);
        const previewKeys = deletedLogs.flatMap((log) => log.images.map((image) => `image-result:${image.id}`));
        void Promise.all([deleteBackendImageTasks(deletedLogs), deleteAccountImageLogs(deletedLogs), deleteStoredImages(imageKeys), deleteImagePreviews(previewKeys), ...deletedLogs.map((log) => logStore.removeItem(log.id))]).then(async () => {
            setLogs(nextLogs);
            removeDeletedReferences(imageKeys);
            await persistImageHistory(nextLogs, categories);
            await refreshLogs();
        });
        setSelectedLogIds([]);
        setDeleteConfirmOpen(false);
    };

    const deleteLog = (log: GenerationLog) => {
        modal.confirm({
            title: "删除生成结果",
            content: "确定删除这条生成结果吗？",
            okText: "删除",
            cancelText: "取消",
            okButtonProps: { danger: true },
            onOk: async () => {
                const nextLogs = logs.filter((item) => item.id !== log.id);
                const imageKeys = disposableLogStorageKeys([log], nextLogs);
                const previewKeys = log.images.map((image) => `image-result:${image.id}`);
                await Promise.all([deleteBackendImageTasks([log]), deleteAccountImageLogs([log]), deleteStoredImages(imageKeys), deleteImagePreviews(previewKeys), logStore.removeItem(log.id)]);
                setLogs(nextLogs);
                removeDeletedReferences(imageKeys);
                await persistImageHistory(nextLogs, categories);
                setSelectedLogIds((value) => value.filter((id) => id !== log.id));
                await refreshLogs();
            },
        });
    };

    const persistLoggedOutLogImages = async (log: GenerationLog): Promise<GenerationLog> => {
        const images = log.images || [];
        if (!images.some((image) => !image.storageKey && image.dataUrl?.startsWith("data:image/"))) return log;
        const persistedImages = await Promise.all(
            images.map(async (image) => {
                if (image.storageKey || !image.dataUrl?.startsWith("data:image/")) return image;
                try {
                    const stored = await uploadImage(image.dataUrl, { localOnly: true });
                    return { ...image, dataUrl: stored.url, storageKey: stored.storageKey, width: stored.width || image.width, height: stored.height || image.height, bytes: stored.bytes || image.bytes, mimeType: stored.mimeType || image.mimeType };
                } catch {
                    return image;
                }
            }),
        );
        return { ...log, images: persistedImages };
    };

    const saveLog = async (log: GenerationLog, active: () => boolean = () => true) => {
        if (!active()) return;
        const persistedLog = token ? log : await persistLoggedOutLogImages(log);
        if (!active()) return;
        const prevChain = saveLogChainRef.current;
        const nextChain = (async () => {
            try {
                await prevChain;
            } catch {
                // Ignore previous errors so the chain doesn't break permanently
            }
            if (!active()) return;
            const storedLogs = await readStoredLogs();
            if (!active()) return;
            const keys = new Set(imageLogIdentityKeys(log));
            const duplicateLogs = storedLogs.filter((item) => item.id !== log.id && imageLogIdentityKeys(item).some((key) => keys.has(key)));
            const nextLogs = dedupeGenerationLogs([persistedLog, ...storedLogs.filter((item) => item.id !== log.id)]);
            if (!active()) return;
            setLogs(nextLogs);
            await Promise.all(duplicateLogs.map((item) => logStore.removeItem(item.id)));
            if (!active()) return;
            await logStore.setItem(log.id, serializeLog(persistedLog));
            if (!active()) return;
            await persistImageHistory([persistedLog], categories);
        })();
        saveLogChainRef.current = nextChain;
        await nextChain;
    };

    const refreshLogs = async () => {
        const nextLogs = await readStoredLogs();
        setLogs(nextLogs);
        return nextLogs;
    };
    const refreshCategories = async () => setCategories(await readStoredCategories());

    const loadAccountImageHistory = async () => {
        try {
            accountHistorySyncEnabledRef.current = true;
            const [localLogs, storedCategories, remoteLogs] = await Promise.all([
                readStoredLogs(), readStoredCategories(), fetchImageGenerationLogs<GenerationLog>(token),
            ]);
            const mergedLogs = await mergeGenerationLogs(remoteLogs, localLogs);
            const categorized = withWorkflowLogCategories(mergedLogs, storedCategories);
            await replaceStoredImageHistory(categorized.logs, categorized.categories);
            setCategories(categorized.categories);
            setLogs(categorized.logs);
            return categorized.logs;
        } catch {
            // Keep local history available when account sync fails.
            return undefined;
        }
    };

    const persistImageHistory = async (nextLogs: GenerationLog[], _nextCategories: GenerationCategory[]) => {
        if (!token || !accountHistorySyncEnabledRef.current) return;
        await saveImageGenerationLogs(token, nextLogs.map(serializeLog)).catch(() => undefined);
    };

    const syncBackendImageTasks = async (baseLogs?: GenerationLog[]) => {
        const currentConfig = imageTaskConfig();
        if (!token) return baseLogs || logsRef.current;
        try {
            const tasks = await listCanvasImageTasks(currentConfig, ["image-workbench", "workflow"]);
            const recoverableTasks = tasks.filter(isRecoverableImageTask);
            if (!recoverableTasks.length) return baseLogs || logsRef.current;
            const currentLogs = baseLogs || (await readStoredLogs());
            const mergedLogs = mergeBackendImageTasks(currentLogs, recoverableTasks, currentConfig);
            const taskIds = new Set(recoverableTasks.flatMap(imageTaskIdentityKeys));
            const recoveredLogs = mergedLogs.filter((log) => imageLogIdentityKeys(log).some((key) => taskIds.has(key)));
            await Promise.all(recoveredLogs.map((log) => logStore.setItem(log.id, serializeLog(log))));
            setLogs(mergedLogs);
            setResults((value) => mergePendingLogResults(value, recoveredLogs));
            return mergedLogs;
        } catch {
            return baseLogs || logsRef.current;
        }
    };

    const pollImageTaskLogsOnce = async (pendingLogs: GenerationLog[], context: WorkflowPollContext) => {
        const active = () => !context.signal.aborted && useUserStore.getState().token === context.token;
        const ids = pendingLogs.map(imageLogTaskId).filter(Boolean);
        if (!ids.length) return;
        pendingLogs.forEach((log) => pollingLogIdsRef.current.add(log.id));
        try {
            const normalLogs = pendingLogs.filter((log) => !log.providerWorkflowRef);
            const normalTasks = normalLogs.length ? await batchCanvasImageTaskStatus(imageTaskConfig(), normalLogs.map(imageLogTaskId)) : [];
            const workflowTasks = await Promise.all(pendingLogs.filter((log) => log.providerWorkflowRef).map(async (log): Promise<CanvasImageTask | null> => {
                if (!context.token) return { ...log.task!, status: "running" };
                if (!active()) return null;
                try {
                    const current = await getWorkflowTask(context.token, imageLogTaskId(log), context.signal);
                    if (!active()) return null;
                    if (current.status === "succeeded") {
                        if (!current.urls?.length) return { ...log.task!, id: current.id, status: "failed", progress: 100, error: { message: "工作流完成但没有返回图片" } };
                        const stored = await Promise.all(current.urls.map((url) => {
                            const storageKey = comfyOutputStorageKey(url);
                            return storageKey
                                ? Promise.resolve({ url, storageKey, width: 0, height: 0, bytes: 0, mimeType: "" })
                                : uploadImage(url, { token: context.token });
                        }));
                        if (!active()) return null;
                        return { ...log.task!, id: current.id, status: "completed", progress: 100, url: stored[0].url, image_url: stored[0].url, image_urls: stored.map((item) => item.url), imageStorage: stored, storageKey: stored[0].storageKey };
                    }
                    return { ...log.task!, id: current.id, status: current.status, progress: current.progress, error: current.error ? { message: current.error } : undefined };
                } catch (error) {
                    if (!active() || error instanceof Error && error.name === "AbortError") return null;
                    message.error(error instanceof Error ? error.message : "查询工作流任务失败");
                    return { ...log.task!, status: isRetryableWorkflowError(error) ? "running" : "failed", error: { message: error instanceof Error ? error.message : "查询工作流任务失败" } };
                }
            }));
            const tasks = [...normalTasks, ...workflowTasks.filter((task): task is CanvasImageTask => task !== null)];
            const taskById = new Map(tasks.map((task) => [task.id, task]));
            await Promise.all(
                pendingLogs.map(async (log) => {
                    const logActive = () => !log.providerWorkflowRef || active();
                    if (!logActive()) return;
                    const task = taskById.get(imageLogTaskId(log));
                    if (!task) {
                        const nextLog = { ...log, status: "失败" as const, durationMs: Date.now() - log.createdAt, failCount: 1, errors: ["图片任务不存在或未创建成功"], errorDetails: ["后端没有找到对应的图片任务"], lastPolledAt: Date.now() };
                        await saveLog(nextLog, logActive);
                        if (!logActive()) return;
                        setResults((value) => updateResultByLogId(value, log.id, { status: "failed", error: nextLog.errors[0], errorDetail: nextLog.errorDetails?.[0], durationMs: nextLog.durationMs, lastPolledAt: nextLog.lastPolledAt }));
                        return;
                    }
                    if ((task.image_urls?.length || 0) > 1) {
                        const nextLogs = imageLogsFromTask(log, task);
                        await Promise.all(nextLogs.map((nextLog) => saveLog(nextLog, logActive)));
                        if (!logActive()) return;
                        setResults((value) => value.filter((item) => !imageResultMatchesLog(item, nextLogs[0])));
                        return;
                    }

                    const nextLog = imageLogFromTask(log, task);
                    await saveLog(nextLog, logActive);
                    if (!logActive()) return;
                    if (nextLog.status === "生成中") {
                        setResults((value) => updateResultByLogId(value, log.id, { task, progress: task.progress, durationMs: nextLog.durationMs, lastPolledAt: nextLog.lastPolledAt }));
                    } else {
                        setResults((value) => value.filter((item) => !imageResultMatchesLog(item, nextLog)));
                    }
                }),
            );
        } finally {
            pendingLogs.forEach((log) => pollingLogIdsRef.current.delete(log.id));
        }
    };

    const createCategory = async (name: string) => {
        const trimmedName = name.trim();
        if (!trimmedName) {
            message.error("请输入分类名称");
            return null;
        }
        const existing = categories.find((item) => item.name === trimmedName);
        if (existing) return existing;
        const nextCategory = { id: nanoid(), name: trimmedName, createdAt: Date.now() };
        const nextCategories = [...categories, nextCategory];
        setCategories(nextCategories);
        await categoryStore.setItem(CATEGORY_STORE_KEY, nextCategories);
        await persistImageHistory(logs, nextCategories);
        return nextCategory;
    };

    const renameCategory = async (category: GenerationCategory, name: string) => {
        const trimmedName = name.trim();
        if (!trimmedName) {
            message.error("请输入分类名称");
            return;
        }
        const nextCategories = categories.map((item) => (item.id === category.id ? { ...item, name: trimmedName } : item));
        setCategories(nextCategories);
        await categoryStore.setItem(CATEGORY_STORE_KEY, nextCategories);
        await persistImageHistory(logs, nextCategories);
        message.success("已重命名分类");
    };

    const deleteCategory = (category: GenerationCategory) => {
        modal.confirm({
            title: "删除分类",
            content: `确定删除分类「${category.name}」吗？分类内的生成结果会移至未分类。`,
            okText: "删除",
            cancelText: "取消",
            okButtonProps: { danger: true },
            onOk: async () => {
                const nextCategories = categories.filter((item) => item.id !== category.id);
                const nextLogs = logs.map((log) => ({ ...log, categoryIds: log.categoryIds.filter((id) => id !== category.id) }));
                setCategories(nextCategories);
                setLogs(nextLogs);
                await categoryStore.setItem(CATEGORY_STORE_KEY, nextCategories);
                await Promise.all(nextLogs.map((log) => logStore.setItem(log.id, serializeLog(log))));
                await persistImageHistory(nextLogs, nextCategories);
                message.success("已删除分类");
            },
        });
    };

    const updateLogCategories = async (log: GenerationLog, categoryIds: string[]) => {
        const nextLog = { ...log, categoryIds };
        const nextLogs = logs.map((item) => (item.id === log.id ? nextLog : item));
        setLogs(nextLogs);
        await logStore.setItem(log.id, serializeLog(nextLog));
        await persistImageHistory(nextLogs, categories);
        await refreshLogs();
        message.success(categoryIds.length ? "已更新分类" : "已移至未分类");
    };

    const toggleLogCategory = async (log: GenerationLog, categoryId: string) => {
        const nextCategoryIds = log.categoryIds.includes(categoryId) ? log.categoryIds.filter((id) => id !== categoryId) : [...log.categoryIds, categoryId];
        await updateLogCategories(log, nextCategoryIds);
    };

    const reuseGeneration = (log: HistoryItem, count: string | undefined) => {
        setComposer({ prompt: log.prompt, references: log.references || [] });
        updateConfig("imageWorkflowRef", log.providerWorkflowRef);
        const nextModel = log.config.imageModel || log.model;
        const nextChannelId = resolveImageChannelId(effectiveConfig, nextModel, imageTaskChannelId(log.task), log.config.imageChannelId, log.config.activeChannelId);
        if (nextModel) updateConfig("imageModel", nextModel);
        if (nextChannelId) {
            updateConfig("imageChannelId", nextChannelId);
            updateConfig("activeChannelId", nextChannelId);
        }
        updateConfig("imageOutputFormat", log.config.imageOutputFormat || "");
        if (log.config.quality) updateConfig("quality", log.config.quality);
        if (log.config.size) updateConfig("size", log.config.size);
        if (count) updateConfig("count", count);
        if (log.config.apiMode) updateConfig("apiMode", log.config.apiMode);
        if (typeof log.config.streamImages === "boolean") updateConfig("streamImages", log.config.streamImages);
        if (log.config.streamPartialImages) updateConfig("streamPartialImages", log.config.streamPartialImages);
        if (typeof log.config.responseFormatB64Json === "boolean") updateConfig("responseFormatB64Json", log.config.responseFormatB64Json);
        if (typeof log.config.codexCli === "boolean") updateConfig("codexCli", log.config.codexCli);
    };

    const copyPrompt = async (text: string) => {
        await navigator.clipboard.writeText(text);
        message.success("提示词已复制");
    };

    const buildRequestSnapshot = ({ promptText = prompt, referenceItems = references, taskCount = generationCount, configOverride, workflowRef = config.imageWorkflowRef }: { promptText?: string; referenceItems?: ReferenceImage[]; taskCount?: number; configOverride?: Partial<GenerationLogConfig>; workflowRef?: WorkflowRef | null } = {}) => {
        const text = promptText.trim();
        if (!text && !workflowRef) {
            message.error("请输入生图提示词");
            return null;
        }
        const baseConfig = { ...effectiveConfig, ...configOverride };
        const requestModel = configOverride?.imageModel || configOverride?.model || model;
        const requestChannelId = resolveImageChannelId(baseConfig, requestModel, configOverride?.imageChannelId, configOverride?.activeChannelId, baseConfig.imageChannelId, baseConfig.activeChannelId);
        const requestConfig = { ...baseConfig, model: requestModel, imageModel: requestModel, activeChannelId: requestChannelId, imageChannelId: requestChannelId, count: "1" };
        if (!token) { message.warning("请先登录后再生成"); return null; }
        if (!workflowRef && !isAiConfigReady(requestConfig, requestModel)) {
            message.warning("请先完成配置");
            openConfigDialog(true);
            return null;
        }
        return {
            text,
            requestConfig,
            displayConfig: buildGenerationLogConfig({ ...requestConfig, count: String(taskCount) }),
            references: [...referenceItems],
            workflowRef: workflowRef || undefined,
        };
    };

    const assetItems = useAssetStore((state) => state.assets);
    const modelLabel = [model, effectiveConfig.publicChannels?.find((item) => item.id === (effectiveConfig.imageChannelId || effectiveConfig.activeChannelId))?.name].filter(Boolean).join(" · ");
    const mentionCandidates = useMemo<MentionCandidate[]>(() => {
        const seen = new Set<string>();
        const list: MentionCandidate[] = [];
        const push = (item: MentionCandidate) => {
            if (!item.id || (!item.dataUrl && !item.previewUrl) || seen.has(item.id)) return;
            seen.add(item.id);
            list.push(item);
        };
        const batchImages = [
            ...results.map((item) => ({ createdAt: item.createdAt, prompt: item.prompt, images: item.image ? [item.image] : [] })),
            ...logs.map((log) => ({ createdAt: log.createdAt, prompt: log.prompt, images: log.images })),
        ].sort((a, b) => b.createdAt - a.createdAt);
        for (const entry of batchImages) {
            for (const image of entry.images) {
                push({ id: image.id, title: (entry.prompt || "历史图片").slice(0, 24), dataUrl: image.dataUrl, storageKey: image.storageKey, previewUrl: previewUrlFor(`image-result:${image.id}`, image.storageKey || image.dataUrl) || image.dataUrl || "", prompt: entry.prompt });
            }
        }
        for (const asset of assetItems) {
            if (asset.kind !== "image") continue;
            push({ id: asset.id, title: asset.title, dataUrl: asset.data.dataUrl, storageKey: asset.data.storageKey, previewUrl: previewUrlFor(`asset:${asset.id}`, asset.data.storageKey || asset.data.dataUrl) || asset.data.dataUrl, prompt: asset.tags.join(" ") });
        }
        return list;
    }, [results, logs, assetItems]);
    const runAssistantGenerate = ({ prompt: text, count, size, references: refs }: { prompt: string; count: number; size?: string; references: ReferenceImage[] }) => {
        const snapshot = buildRequestSnapshot({
            promptText: text,
            referenceItems: refs,
            taskCount: count,
            configOverride: size ? { size } : undefined,
            workflowRef: null,
        });
        if (!snapshot) return false;
        let accepted = false;
        void submitGenerationBatch(snapshot, undefined, (value) => { accepted = value; });
        return accepted;
    };
    const estimateAssistantCost = (count: number) => formatImageCost(resolveImageCost(model, effectiveConfig.size || "", effectiveConfig.quality || "", count, "", effectiveConfig.imageChannelId || effectiveConfig.activeChannelId || ""));
    const assistant = useImageAssistant({
        config: effectiveConfig,
        model,
        modelLabel,
        size: effectiveConfig.size || "auto",
        quality: effectiveConfig.quality || "auto",
        count: generationCount,
        focus: assistantFocus,
        composerPrompt: prompt,
        onGenerate: runAssistantGenerate,
    });

    const runGenerationTask = async (resultId: string, snapshot: RequestSnapshot) => {
        const itemStartedAt = performance.now();
        try {
            const result = snapshot.references.length ? await requestEdit(snapshot.requestConfig, snapshot.text, snapshot.references) : await requestGeneration(snapshot.requestConfig, snapshot.text);
            const image = result[0];
            if (!image) throw new Error("接口没有返回图片");
            const meta = image.width && image.height && image.mimeType ? { width: image.width, height: image.height, mimeType: image.mimeType } : await readImageMeta(image.dataUrl);
            const nextImage: GeneratedImage = { ...image, durationMs: performance.now() - itemStartedAt, width: meta.width, height: meta.height, bytes: image.bytes || getDataUrlByteSize(image.dataUrl), mimeType: image.mimeType || (image.dataUrl.startsWith("data:") ? meta.mimeType : undefined) };
            setResults((value) => updateResult(value, resultId, { status: "success", image: nextImage, durationMs: nextImage.durationMs }));
            return nextImage;
        } catch (error) {
            setResults((value) => updateResult(value, resultId, { status: "failed", error: errorMessage(error), errorDetail: errorDetail(error), durationMs: performance.now() - itemStartedAt }));
            throw error;
        }
    };

    const retryResult = (result: GenerationResult) => {
        const retryChannelId = imageTaskChannelId(result.task);
        const snapshot = buildRequestSnapshot({ promptText: result.prompt, referenceItems: result.references, taskCount: 1, configOverride: { ...result.config, ...(retryChannelId ? { imageChannelId: retryChannelId, activeChannelId: retryChannelId } : {}) }, workflowRef: result.providerWorkflowRef || null });
        if (!snapshot) return;
        setResults((value) => value.filter((item) => item.id !== result.id));
        void submitGenerationBatch(snapshot);
    };

    const handleWorkflowTaskStarted = (task: WorkflowExternalTaskStart) => {
        setActiveGroupId(null);
        if (usesBackendImageTasks(effectiveConfig)) {
            setResultViewMode("all");
            setActiveResultCategoryId(null);
            return;
        }
        const configSnapshot = buildGenerationLogConfig({
            ...effectiveConfig,
            ...task.config,
            model: task.model,
            imageModel: task.model,
            apiMode: task.apiMode,
            count: String(task.count),
        });
        const pendingItems: GenerationResult[] = Array.from({ length: task.count }, (_, index) => ({
            id: createWorkflowResultId(task.taskId, index),
            status: "pending",
            createdAt: task.startedAt,
            prompt: task.prompt,
            model: task.model,
            config: configSnapshot,
            references: task.references || [],
            workflowId: task.workflowId,
            workflowName: task.workflowName,
            workflowInputs: task.inputs,
            workflowTaskId: task.taskId,
        }));
        setResultViewMode("all");
        setActiveResultCategoryId(null);
        setResults((value) => [...pendingItems, ...value]);
        setNow(Date.now());
    };

    const handleWorkflowTaskSuccess = (task: WorkflowExternalTaskSuccess) => {
        setResults((value) => {
            const next = [...value];
            task.images.forEach((image, index) => {
                const resultId = createWorkflowResultId(task.taskId, index);
                const existingIndex = next.findIndex((item) => item.id === resultId);
                const nextImage: GeneratedImage = {
                    id: image.id,
                    dataUrl: image.imageUrl,
                    storageKey: image.storageKey,
                    durationMs: image.durationMs || task.durationMs,
                    width: image.width,
                    height: image.height,
                    bytes: image.bytes,
                    mimeType: image.mimeType,
                };
                if (existingIndex >= 0) {
                    next[existingIndex] = { ...next[existingIndex], status: "success", image: nextImage, durationMs: task.durationMs };
                } else {
                    next.unshift({
                        id: resultId,
                        status: "success",
                        createdAt: task.endedAt,
                        prompt: image.prompt,
                        model: effectiveConfig.imageModel || effectiveConfig.model,
                        config: buildGenerationLogConfig(effectiveConfig),
                        references: [],
                        image: nextImage,
                        durationMs: task.durationMs,
                        workflowId: image.workflowId,
                        workflowName: image.workflowName,
                        workflowTaskId: task.taskId,
                    });
                }
            });
            return next;
        });
        setResultViewMode("all");
        setActiveResultCategoryId(null);
        void Promise.all([refreshLogs(), refreshCategories()]).then(() => {
            setResults((value) => value.filter((item) => item.workflowTaskId !== task.taskId));
        });
    };

    const handleWorkflowTaskFailure = (task: WorkflowExternalTaskFailure) => {
        setResults((value) =>
            value.map((item) =>
                item.workflowTaskId === task.taskId
                    ? {
                          ...item,
                          status: "failed",
                          error: task.error,
                          durationMs: task.durationMs,
                      }
                    : item,
            ),
        );
    };

    const side = wide && workbenchLayout === "side";
    const optimizePrompt = Boolean(prompt.trim()) && !config.imageWorkflowRef;
    const promptConfig = useMemo(() => canvasPromptModelConfig(effectiveConfig), [effectiveConfig]);
    const confirmImage = useMemo(() => {
        if (!promptConfirm) return undefined;
        const inputs: CanvasNodeData[] = promptConfirm.snapshot.references.map((item) => ({
            id: item.id, type: CanvasNodeType.Image, title: item.name, position: { x: 0, y: 0 }, width: 0, height: 0,
            metadata: { content: item.dataUrl, storageKey: item.storageKey },
        }));
        return { current: { id: "image-workbench-current", type: CanvasNodeType.Image, title: "", position: { x: 0, y: 0 }, width: 0, height: 0 }, inputs, attachCurrentImage: true };
    }, [promptConfirm]);
    const layoutTitle = side ? "切换到底部工作台" : "切换到侧边工作台";
    const settingsSummary = [effectiveConfig.size === "auto" ? "自动尺寸" : imageSizeLabel(effectiveConfig.size || "auto"), imageQualityLabel(effectiveConfig.quality || "auto"), `${generationCount} 张`].join(" · ");
    const shortcuts = (
        <>
            <Button type="text" title="提示词库" aria-label="提示词库" icon={<BookOpen size={16} />} onClick={() => setPicker("prompts")} />
            <Button type="text" title="我的素材" aria-label="我的素材" icon={<FolderPlus size={16} />} onClick={() => setPicker("assets")} />
        </>
    );
    const editor = (
        <CanvasPromptChipInput
            value={prompt}
            references={mentionImages}
            onChange={setPrompt}
            onPasteImage={(file) => addReferences([file])}
            onSubmit={expanded || side ? undefined : () => void generate()}
            quickInsert
            placeholder="描述你想生成的图片，输入 @ 引用参考图…"
            className={`thin-scrollbar px-3 py-2 text-sm leading-6 ${expanded ? "h-[45dvh]" : side ? "h-full" : "min-h-16 max-h-[22dvh]"}`}
        />
    );
    const settings = (
        <div className="space-y-4">
            <ImageSettingsPanel compact config={effectiveConfig} onConfigChange={updateConfig} theme={theme} showTitle={false} className="space-y-3" maxCount={10} quickCount={4} />
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                接口模式
                <Segmented<AiConfig["apiMode"]> size="small" value={effectiveConfig.apiMode} onChange={(value) => updateConfig("apiMode", value)} options={["images", "responses", "chat"]} />
            </div>
        </div>
    );
    return (
        <WorkbenchFrame
            picker={picker}
            onPickerChange={setPicker}
            onInsertAsset={insertPickedAsset}
            onSelectPrompt={setPrompt}
        >
            <main ref={mainRef} className={`flex min-h-0 min-w-0 flex-1 px-3 pb-4 @min-[640px]/main:px-6 @min-[640px]/main:pb-6 ${side ? "flex-row-reverse gap-6" : "flex-col gap-3"}`}>
                <ResultsPanel
                    results={results}
                    logs={logs}
                    categories={categories}
                    resultViewMode={resultViewMode}
                    activeCategoryId={activeResultCategoryId}
                    pendingCount={pendingCount}
                    now={now}
                    selectedLogIds={selectedLogIds}
                    activeGroupId={activeGroupId}
                    onActiveGroupChange={setActiveGroupId}
                    onSelectedLogIdsChange={setSelectedLogIds}
                    onResultViewModeChange={setResultViewMode}
                    onActiveCategoryChange={(id) => {
                        setSelectedLogIds([]);
                        setActiveResultCategoryId(id);
                    }}
                    onCreateCategory={createCategory}
                    onRenameCategory={(category, name) => void renameCategory(category, name)}
                    onDeleteCategory={deleteCategory}
                    onToggleLogCategory={(log, categoryId) => void toggleLogCategory(log, categoryId)}
                    onClearLogCategories={(log) => void updateLogCategories(log, [])}
                    onDeleteSelected={() => setDeleteConfirmOpen(true)}
                    onDeleteLog={deleteLog}
                    onReuse={reuseGeneration}
                    onRetryLog={(log) => void retryLog(log)}
                    onCopyPrompt={copyPrompt}
                    onEdit={addResultToReferences}
                    onMaskEdit={openMaskEdit}
                    onDownload={downloadImage}
                    onSaveAsset={saveResultToAssets}
                    syncingImageIds={syncingImageIds}
                    onSyncResult={syncResultImage}
                    onSyncLog={syncLogImage}
                    onRetry={retryResult}
                    layoutAction={<Button type="text" size="small" className="!hidden @min-[900px]/main:!inline-flex" title={layoutTitle} aria-label={layoutTitle} icon={side ? <PanelBottom size={16} /> : <PanelLeft size={16} />} onClick={() => setWorkbenchLayout(side ? "bottom" : "side")} />}
                    tools={<Button type="text" size="small" title="创作工作流" icon={<WandSparkles size={15} />} onClick={() => setWorkflowDrawerOpen(true)}>工作流</Button>}
                    assistantEnd={<>
                        <span className="mx-1 h-6 w-px" style={{ background: theme.toolbar.border }} />
                        <Button
                            type="text"
                            aria-label="Agent"
                            aria-pressed={assistantOpen}
                            className="canvas-agent-entry !h-10 !rounded-xl !px-3 !font-medium @max-[500px]/main:!size-8 @max-[500px]/main:!p-0 @max-[500px]/main:!gap-0"
                            style={{ background: theme.toolbar.panel, color: theme.node.text }}
                            icon={
                                <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
                                    <path d="M12 4v4M2 13v3m20-3v3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                                    <circle cx="12" cy="3.5" r="2" fill="#439aff" />
                                    <rect x="3.5" y="7" width="17" height="14" rx="5" />
                                    <g className="canvas-agent-eyes" fill={theme.toolbar.panel}>
                                        <rect x="7.5" y="11" width="3" height="6" rx="1.5" />
                                        <rect x="13.5" y="11" width="3" height="6" rx="1.5" />
                                    </g>
                                </svg>
                            }
                            onClick={() => setAssistantOpen(!assistantOpen)}
                        >
                            <span className="hidden @[500px]/main:inline">Agent</span>
                        </Button>
                    </>}
                    onAssistantOpenChange={setAssistantOpen}
                    onAssistantFocusChange={handleAssistantFocusChange}
                    onBrowsePrompts={() => setPicker("prompts")}
                />
                <div className={`shrink-0 ${side ? "mt-3 w-[360px]" : `mx-auto w-full max-w-4xl ${assistantOpen ? "h-[60dvh]" : ""}`}`} style={{ perspective: 1200 }}>
                <div data-flip-card className="relative h-full w-full transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none [transform-style:preserve-3d]" style={{ transform: assistantOpen ? "rotateY(180deg)" : "rotateY(0deg)" }}>
                <section aria-label="图片创作" inert={assistantOpen} style={{ transform: "translateZ(1px)" }} className={`thin-scrollbar ${side || assistantOpen ? "absolute inset-0" : "relative max-h-[55dvh]"} flex flex-col gap-2 overflow-y-auto rounded-2xl border border-border bg-background p-3 shadow-sm focus-within:border-foreground/30 [backface-visibility:hidden] ${assistantOpen ? "pointer-events-none" : ""}`}>
                    <div className={`flex shrink-0 flex-wrap items-center gap-1 ${side ? "border-t border-border pt-2" : ""}`}>
                        <Button type="text" title="上传参考图" aria-label="上传参考图" icon={<ImagePlus size={17} />} onClick={() => fileInputRef.current?.click()}>参考图</Button>
                        {shortcuts}
                        <Dropdown trigger={["click"]} menu={{ items: [
                            { key: "text", label: "粘贴提示词", onClick: () => void pastePromptFromClipboard() },
                            { key: "image", label: "粘贴参考图", onClick: () => void addReferencesFromClipboard() },
                        ] }}>
                            <Button type="text" title="读取剪贴板" aria-label="读取剪贴板" icon={<ClipboardPaste size={16} />} />
                        </Dropdown>
                        <div className="ml-auto flex gap-1">
                            {prompt && <Button type="text" title="清空提示词" aria-label="清空提示词" icon={<Trash2 size={15} />} onClick={() => setPrompt("")} />}
                            <Button type="text" title="放大编辑" aria-label="放大编辑" icon={<Expand size={16} />} onClick={() => setExpanded(true)} />
                        </div>
                    </div>
                    {(references.length > 0 || uploadingCount > 0) && <ReferenceStrip references={references} uploadingCount={uploadingCount} onRemove={removeReference} onChange={changeReferences} />}
                    {!side && !expanded && editor}
                    <Modal open={expanded} title="编辑提示词" centered width={760} onCancel={() => setExpanded(false)} footer={<Button type="primary" onClick={() => setExpanded(false)}>完成</Button>} destroyOnHidden>
                        {expanded && editor}
                    </Modal>
                    <div className={side ? "contents" : "flex shrink-0 flex-wrap items-center gap-2 border-t border-border pt-2"}>
                        <div className={side ? "order-first shrink-0" : "min-w-0 flex-1 @min-[640px]/main:max-w-56"}>
                            <ModelPicker config={effectiveConfig} value={model} capability="image" channelId={effectiveConfig.imageChannelId} workflowRef={effectiveConfig.imageWorkflowRef} onWorkflowChange={(value) => updateConfig("imageWorkflowRef", value)} onChange={(value, channelId) => { updateConfig("imageModel", value); if (channelId) updateConfig("imageChannelId", channelId); }} fullWidth onMissingConfig={() => openConfigDialog(false)} />
                        </div>
                        <button ref={settingsTrigger} type="button" aria-expanded={settingsOpen} title={settingsSummary} aria-label={`生图参数：${settingsSummary}`} className={`inline-flex h-8 items-center gap-2 rounded-md px-2 text-xs hover:bg-muted ${side ? "@min-[900px]/main:hidden" : ""}`} onClick={() => setSettingsOpen(!settingsOpen)}>
                            <SlidersHorizontal size={15} /><span className="hidden @min-[640px]/main:inline">{settingsSummary}</span><ChevronDown size={13} />
                        </button>
                        {settingsOpen && <CanvasControlPanel trigger={settingsTrigger} placement="topLeft" title="生图参数" onClose={() => setSettingsOpen(false)}>{settings}</CanvasControlPanel>}
                        {side && <div className="thin-scrollbar order-first min-h-0 overflow-y-auto">{settings}</div>}
                        {side && <div className="min-h-24 flex-1 [&>div]:h-full">{!expanded && editor}</div>}
                        <div className={side ? "shrink-0" : "ml-auto"}>
                            {editSuggestion && <ProductImageAction key={references[0].id} suggestion={editSuggestion} onMaskEdit={text => setMaskEditTarget({
                                image: references[0], initialPrompt: text, model, open: true,
                                channelId: effectiveConfig.imageChannelId || effectiveConfig.activeChannelId,
                                quality: effectiveConfig.quality, size: effectiveConfig.size,
                            })} onGenerate={prompts => {
                                const snapshot = buildRequestSnapshot({ promptText: prompts[0], taskCount: 1 });
                                if (snapshot) void submitGenerationBatch(snapshot, prompts);
                            }} />}
                            <Button type="primary" block icon={<Sparkles size={16} />} disabled={!canGenerate} onClick={() => void generate()}>{optimizePrompt ? "优化提示词" : "生成"}</Button>
                        </div>
                    </div>
                </section>
                <aside aria-label="创作助手" inert={!assistantOpen} className={`absolute inset-0 flex flex-col overflow-hidden rounded-2xl border border-border bg-background shadow-sm [backface-visibility:hidden] ${!assistantOpen ? "pointer-events-none" : ""}`} style={{ transform: "rotateY(180deg) translateZ(1px)" }}>
                    <ImageAssistantPanel
                        focus={assistantFocus}
                        prompt={prompt}
                        onPromptChange={setPrompt}
                        onDirectGenerate={(refs) => void generate(refs)}
                        mentionCandidates={mentionCandidates}
                        modelLabel={modelLabel}
                        messages={assistant.messages}
                        running={assistant.running}
                        estimateCost={estimateAssistantCost}
                        onSend={assistant.send}
                        onStop={assistant.stop}
                        onConfirm={assistant.confirmGenerate}
                        onCancel={assistant.cancelCard}
                        onSubmitChoice={assistant.submitChoice}
                        onFillPrompt={(text) => { setPrompt(text); message.success("已填入输入框"); }}
                        onNewChat={assistant.newSession}
                        sessions={assistant.sessions}
                        activeSessionId={assistant.activeSessionId}
                        onOpenSession={assistant.openSession}
                        onDeleteSession={assistant.deleteSession}
                        onOpenConfig={() => openConfigDialog(false)}
                        onClose={() => setAssistantOpen(false)}
                    />
                </aside>
                </div>
                </div>
            </main>
            {promptConfirm && <CanvasPromptConfirm
                open
                original={promptConfirm.prompt}
                mode="image"
                config={promptConfig}
                references={promptConfirm.snapshot.references.map((_, index) => imageReferenceLabel(index))}
                credits={0}
                image={confirmImage}
                reviewImage={promptConfirm.reviewImage}
                forceMaskEdit={false}
                onCancel={() => setPromptConfirm(null)}
                onConfirm={(text) => {
                    const snapshot = promptConfirm.snapshot;
                    setPromptConfirm(null);
                    setPrompt("");
                    void submitGenerationBatch({ ...snapshot, text });
                }}
            />}
            <Drawer title="创作工作流" placement="right" size="min(1120px, 92vw)" open={workflowDrawerOpen} onClose={() => setWorkflowDrawerOpen(false)} styles={{ body: { padding: 0 } }} destroyOnHidden={false}>
                <CreativeWorkflowWorkspace
                    embedded
                    hideTaskList
                    onWorkflowTaskStarted={handleWorkflowTaskStarted}
                    onWorkflowTaskSuccess={handleWorkflowTaskSuccess}
                    onWorkflowTaskFailure={handleWorkflowTaskFailure}
                    onGenerationLogSaved={() => {
                        void (async () => {
                            const nextCategories = await readStoredCategories();
                            const nextLogs = await readStoredLogs();
                            setCategories(nextCategories);
                            setLogs(nextLogs);
                            await persistImageHistory(nextLogs, nextCategories);
                        })();
                    }}
                />
            </Drawer>
            <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={(event) => {
                    void addReferences(event.target.files);
                    event.target.value = "";
                }}
            />
            {maskEditTarget ? (
                <CanvasNodeMaskEditDialog
                    dataUrl={maskEditTarget.image.dataUrl}
                    initialPrompt={maskEditTarget.initialPrompt}
                    open={maskEditTarget.open}
                    config={effectiveConfig}
                    model={maskEditTarget.model}
                    channelId={maskEditTarget.channelId}
                    onModelChange={(nextModel, channelId) => setMaskEditTarget((value) => value ? { ...value, model: nextModel, channelId: channelId || "" } : value)}
                    onMissingConfig={() => openConfigDialog(true)}
                    onClose={() => setMaskEditTarget((value) => value ? { ...value, open: false } : value)}
                    onConfirm={(payload) => void submitMaskEdit(payload)}
                />
            ) : null}
            <Modal title="删除生成记录" open={deleteConfirmOpen} onCancel={() => setDeleteConfirmOpen(false)} onOk={deleteSelectedLogs} okText="删除" okButtonProps={{ danger: true }} cancelText="取消">
                确定删除选中的 {selectedLogIds.length} 条生成记录吗？
            </Modal>
        </WorkbenchFrame>
    );
}

function ReferenceStrip({ references, uploadingCount, onRemove, onChange }: { references: ReferenceImage[]; uploadingCount: number; onRemove: (id: string) => void; onChange: (images: ReferenceImage[]) => void }) {
    const [target, setTarget] = useState("");
    const dragType = "application/x-image-reference";
    const move = (id: string, index: number) => {
        const source = references.findIndex((item) => item.id === id);
        if (source === -1 || source === index || index < 0 || index >= references.length) return;
        const next = references.slice();
        next.splice(index, 0, ...next.splice(source, 1));
        onChange(next);
    };
    return (
        <div className="thin-scrollbar flex shrink-0 gap-2 overflow-x-auto p-1">
            {references.map((item, index) => (
                <Popover key={item.id} placement="top" mouseEnterDelay={0.25} content={<img src={item.dataUrl} alt={item.name} className="max-h-52 max-w-64 rounded-md object-contain" />}>
                    <div draggable tabIndex={0} aria-label={`${imageReferenceLabel(index)} ${item.name}`} title="拖动或使用左右方向键排序"
                        className={`group relative size-14 shrink-0 cursor-grab overflow-hidden rounded-lg border border-border ${target === item.id ? "ring-2 ring-foreground" : ""}`}
                        onDragStart={(event) => { event.dataTransfer.setData(dragType, item.id); event.dataTransfer.effectAllowed = "move"; }}
                        onDragOver={(event) => { if (event.dataTransfer.types.includes(dragType)) { event.preventDefault(); setTarget(item.id); } }}
                        onDragEnd={() => setTarget("")}
                        onDrop={(event) => { event.preventDefault(); setTarget(""); move(event.dataTransfer.getData(dragType), index); }}
                        onKeyDown={(event) => {
                            if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                            event.preventDefault();
                            move(item.id, index + (event.key === "ArrowLeft" ? -1 : 1));
                        }}>
                        <Image src={item.dataUrl} draggable={false} width="100%" height="100%" alt={item.name} className="object-cover" preview={{ mask: false }} />
                        <span className="pointer-events-none absolute bottom-0 left-0 rounded-tr-md bg-background/90 px-1 text-[10px]">{imageReferenceLabel(index)}</span>
                        <button type="button" className="absolute right-0 top-0 grid size-5 place-items-center rounded-bl-md bg-background/90" onClick={() => onRemove(item.id)} aria-label={`移除${imageReferenceLabel(index)}`}><X size={13} /></button>
                    </div>
                </Popover>
            ))}
            {uploadingCount > 0 && <div role="status" className="flex items-center gap-1 text-xs"><LoaderCircle className="size-4 animate-spin" />上传中 {uploadingCount}</div>}
        </div>
    );
}

type HistoryItem = GenerationLog | GenerationResult;

function historyGroups(items: HistoryItem[]) {
    const groups = new Map<string, HistoryItem[]>();
    for (const item of items.sort((first, second) => second.createdAt - first.createdAt)) {
        const key = historyGroupId(item);
        const group = groups.get(key);
        if (group) group.push(item);
        else groups.set(key, [item]);
    }
    const today = new Date();
    const yesterday = new Date();
    yesterday.setDate(today.getDate() - 1);
    return Array.from(groups, ([id, entries]) => {
        const date = new Date(entries[0].createdAt);
        const day = date.toDateString() === today.toDateString() ? "今天" : date.toDateString() === yesterday.toDateString() ? "昨天" : date.toLocaleDateString("zh-CN");
        if (id.startsWith("batch_")) entries.sort((first, second) => first.id.localeCompare(second.id, "en", { numeric: true }));
        const frames = entries.flatMap((item) => {
            const images = "images" in item ? item.images : item.image ? [item.image] : [];
            return (images.length ? images : [undefined]).map((image) => ({ item, image }));
        });
        return { id, frames, day, count: reuseCount(entries), cover: frames.find((frame) => frame.image)?.image };
    });
}

function ResultsPanel({
    tools,
    layoutAction,
    onBrowsePrompts,
    assistantEnd,
    onAssistantOpenChange,
    onAssistantFocusChange,
    results,
    logs,
    categories,
    resultViewMode,
    activeCategoryId,
    pendingCount,
    now,
    selectedLogIds,
    activeGroupId,
    onActiveGroupChange,
    onSelectedLogIdsChange,
    onResultViewModeChange,
    onActiveCategoryChange,
    onCreateCategory,
    onRenameCategory,
    onDeleteCategory,
    onToggleLogCategory,
    onClearLogCategories,
    onDeleteSelected,
    onDeleteLog,
    onReuse,
    onRetryLog,
    onCopyPrompt,
    onEdit,
    onMaskEdit,
    onDownload,
    onSaveAsset,
    syncingImageIds,
    onSyncResult,
    onSyncLog,
    onRetry,
}: {
    tools: ReactNode;
    layoutAction: ReactNode;
    onBrowsePrompts: () => void;
    assistantEnd?: ReactNode;
    onAssistantOpenChange: (open: boolean) => void;
    onAssistantFocusChange: (focus: AssistantFocusSnapshot | null) => void;
    results: GenerationResult[];
    logs: GenerationLog[];
    categories: GenerationCategory[];
    resultViewMode: ResultViewMode;
    activeCategoryId: string | null;
    pendingCount: number;
    now: number;
    selectedLogIds: string[];
    activeGroupId: string | null;
    onActiveGroupChange: (id: string) => void;
    onSelectedLogIdsChange: (ids: string[]) => void;
    onResultViewModeChange: (mode: ResultViewMode) => void;
    onActiveCategoryChange: (id: string | null) => void;
    onCreateCategory: (name: string) => Promise<GenerationCategory | null>;
    onRenameCategory: (category: GenerationCategory, name: string) => void;
    onDeleteCategory: (category: GenerationCategory) => void;
    onToggleLogCategory: (log: GenerationLog, categoryId: string) => void;
    onClearLogCategories: (log: GenerationLog) => void;
    onDeleteSelected: () => void;
    onDeleteLog: (log: GenerationLog) => void;
    onReuse: (item: HistoryItem, count: string | undefined) => void;
    onRetryLog: (log: GenerationLog) => void;
    onCopyPrompt: (text: string) => void | Promise<void>;
    onEdit: (image: GeneratedImage, index: number) => void;
    onMaskEdit: (log: GenerationLog | GenerationResult, image: GeneratedImage) => void;
    onDownload: (image: GeneratedImage, index: number) => void;
    onSaveAsset: (image: GeneratedImage, index: number) => void;
    syncingImageIds: string[];
    onSyncResult: (resultId: string, image: GeneratedImage, index: number) => void;
    onSyncLog: (log: GenerationLog, image: GeneratedImage, index: number) => void;
    onRetry: (result: GenerationResult) => void;
}) {
    const { message } = App.useApp();
    const [creatingCategory, setCreatingCategory] = useState(false);
    const [managing, setManaging] = useState(false);
    const [search, setSearch] = useState("");
    const [collapsed, setCollapsed] = useState(false);
    const [focus, setFocus] = useState<{ group: string; key: string } | null>(null);
    useEffect(() => {
        try {
            setCollapsed(localStorage.getItem(HISTORY_COLLAPSED_KEY) === "true");
        } catch {
            message.warning("无法读取历史栏偏好");
        }
    }, [message]);
    const toggleHistory = () => {
        setCollapsed(!collapsed);
        try {
            localStorage.setItem(HISTORY_COLLAPSED_KEY, String(!collapsed));
        } catch {
            message.warning("无法保存历史栏偏好");
        }
    };
    const closeHistory = () => {
        setManaging(false);
        setSearch("");
        onActiveCategoryChange(null);
    };
    const [categoryName, setCategoryName] = useState("");
    useSyncExternalStore(subscribeImagePreviews, getImagePreviewRevision, getImagePreviewRevision);
    const savedLogs = useMemo(() => {
        const liveLogIds = new Set(results.flatMap(imageResultIdentityKeys));
        return logs.filter((log) => !imageLogIdentityKeys(log).some((key) => liveLogIds.has(key)));
    }, [logs, results]);
    const groups = useMemo(() => historyGroups([...results, ...savedLogs]), [results, savedLogs]);
    const current = groups.find((group) => group.id === activeGroupId) ?? groups[0];
    const frames = current?.frames ?? [];
    const focusedIndex = focus && focus.group === current?.id ? frames.findIndex(({ item, image }) => (image?.id || item.id) === focus.key) : -1;
    const index = Math.max(0, focusedIndex);
    const comparing = frames.length > 1 && focusedIndex < 0;
    const frame = frames[index];
    const focusFrame = (position: number) => {
        const target = frames[position];
        setFocus({ group: current.id, key: target.image?.id || target.item.id });
    };
    const selectGroup = (id: string, key?: string) => {
        onActiveGroupChange(id);
        setFocus(key ? { group: id, key } : null);
    };
    const focusItemId = frame?.item.id;
    const focusImageId = frame?.image?.id;
    const focusGroupId = current?.id || "";
    const focusFrameCount = frames.length;
    useEffect(() => {
        if (!frame || !focusGroupId) {
            onAssistantFocusChange(null);
            return;
        }
        const item = frame.item;
        onAssistantFocusChange({
            groupId: focusGroupId,
            prompt: item.prompt || "",
            model: item.model || "",
            size: "size" in item ? item.size : item.config.size,
            quality: item.config.quality,
            status: String(item.status),
            imageIndex: index,
            imageCount: focusFrameCount,
            imageId: frame.image?.id,
            hasImage: Boolean(frame.image),
        });
        // 依赖只取基础字段，避免批次对象刷新时重复同步焦点
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [focusGroupId, focusItemId, focusImageId, index, focusFrameCount, frame?.item.prompt, frame?.item.status, onAssistantFocusChange]);
    const query = search.trim().toLowerCase();
    const { visibleLogs, visibleResults, categoryGroups } = useMemo(() => {
        const byCategory = new Map<string, GenerationLog[]>();
        if (!managing) return { visibleLogs: [], visibleResults: [], categoryGroups: byCategory };
        const matches = (item: HistoryItem) => !query || item.prompt.toLowerCase().includes(query);
        const inCategory = (item: HistoryItem) => resultViewMode === "all" || matchesCategory(item.categoryIds ?? [], activeCategoryId);
        const filtered = query ? savedLogs.filter(matches) : savedLogs;
        if (resultViewMode === "category" && !activeCategoryId) {
            for (const log of filtered) {
                for (const id of log.categoryIds) {
                    const group = byCategory.get(id);
                    if (group) group.push(log);
                    else byCategory.set(id, [log]);
                }
            }
        }
        return {
            visibleLogs: resultViewMode === "all" ? filtered : filtered.filter(inCategory),
            visibleResults: results.filter((item) => matches(item) && inCategory(item)),
            categoryGroups: byCategory,
        };
    }, [managing, query, savedLogs, results, resultViewMode, activeCategoryId]);
    const activeCategory = activeCategoryId ? categories.find((category) => category.id === activeCategoryId) : null;
    const totalCount = visibleResults.length + (resultViewMode === "category" ? (activeCategoryId ? visibleLogs.length : categories.length + visibleLogs.length) : visibleLogs.length);
    const shouldShowGrid = totalCount > 0;
    const allVisibleLogsSelected = Boolean(visibleLogs.length) && visibleLogs.every((log) => selectedLogIds.includes(log.id));
    const selectedImages = visibleLogs.flatMap((log) => selectedLogIds.includes(log.id) ? log.images.filter((image) => Boolean(image.dataUrl)) : []);
    const toggleVisibleLogs = () => onSelectedLogIdsChange(allVisibleLogsSelected ? selectedLogIds.filter((id) => !visibleLogs.some((log) => log.id === id)) : Array.from(new Set([...selectedLogIds, ...visibleLogs.map((log) => log.id)])));
    const createCategory = async () => {
        const name = categoryName.trim();
        if (!name) {
            message.error("请输入分类名称");
            return;
        }
        const category = await onCreateCategory(name);
        if (!category) return;
        setCategoryName("");
        setCreatingCategory(false);
    };

    useEffect(() => {
        if (activeCategoryId && !categories.some((category) => category.id === activeCategoryId)) onActiveCategoryChange(null);
    }, [activeCategoryId, categories, onActiveCategoryChange]);

    useEffect(() => {
        [...results.flatMap((result) => result.image ? [result.image] : []), ...logs.flatMap((log) => log.images)]
            .forEach((image) => void ensureImagePreview(`image-result:${image.id}`, image.dataUrl, image.storageKey));
    }, [logs, results]);

    return (
        <div role="region" aria-label="图片选片区" className="relative flex min-h-0 min-w-0 flex-1 gap-3 pt-1.5">
            <UserPageTools layoutAction={layoutAction} summary={pendingCount > 0 ? `${pendingCount} 个生成中` : null} end={assistantEnd}>
                <div className="flex items-center gap-1">
                    {tools}
                    <Button
                        type="text"
                        size="small"
                        title={!collapsed ? "收起历史" : "展开历史"}
                        aria-label={!collapsed ? "收起历史" : "展开历史"}
                        className={!collapsed ? "!bg-muted" : ""}
                        icon={<History size={15} />}
                        onClick={toggleHistory}
                    />
                </div>
            </UserPageTools>
            <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
                {!current ? (
                    <button type="button" className="m-auto flex flex-col items-center gap-2 rounded-lg p-4 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground" onClick={onBrowsePrompts}>
                        <BookOpen size={24} />浏览提示词灵感
                    </button>
                ) : <>
                    <div className="grid min-h-0 flex-1 auto-rows-fr gap-2" style={{ gridTemplateColumns: `repeat(${comparing ? Math.ceil(Math.sqrt(frames.length)) : 1}, minmax(0, 1fr))` }}>
                        {(comparing ? frames : [frame]).map(({ image, item }, position) => {
                            const pending = item.status === "pending" || item.status === "生成中";
                            const progress = item.task?.progress;
                            const retry = () => "images" in item ? onRetryLog(item) : onRetry(item);
                            return <div key={image?.id || item.id} className="group relative flex min-h-0 min-w-0 items-center justify-center overflow-hidden">
                                {image ? comparing ? (
                                    <button type="button" className="size-full cursor-zoom-in" onClick={() => focusFrame(position)}>
                                        <img className="size-full object-contain" src={image.dataUrl} alt={`查看第 ${position + 1} 张`} />
                                    </button>
                                ) : <>
                                    <Image width="100%" height="100%" style={{ objectFit: "contain" }} src={image.dataUrl} alt="当前图片" />
                                    <ImageTools image={image} index={index} onEdit={onEdit} onDownload={onDownload} />
                                </> : pending ? (
                                    <div className="flex flex-col items-center gap-2 px-3 text-center text-xs text-muted-foreground">
                                        <span className="flex items-center gap-2"><LoaderCircle size={16} className="animate-spin" />生成中 {progress ? `${progress}%` : formatDuration(Math.max(0, now - item.createdAt))}</span>
                                        {item.task?.progressNote && <span className="max-w-xs leading-5">{item.task.progressNote}</span>}
                                    </div>
                                ) : <div className="flex max-w-sm flex-col items-center gap-2 text-sm">
                                    <span className="line-clamp-2 break-all">{("errors" in item ? item.errors[0] : item.error) || "没有可显示的图片"}</span>
                                    <Button icon={<RotateCcw size={14} />} onClick={retry}>重试</Button>
                                </div>}
                            </div>;
                        })}
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center justify-center gap-1 text-xs">
                        {frames.length > 1 && (comparing ? <span className="text-muted-foreground">{frames.length} 张对比</span> : <>
                            <Button type="text" title="返回对比" icon={<LayoutGrid size={16} />} onClick={() => setFocus(null)} />
                            <Button type="text" title="上一张" icon={<ChevronLeft size={16} />} onClick={() => focusFrame((index + frames.length - 1) % frames.length)} />
                            <span>{index + 1} / {frames.length}</span>
                            <Button type="text" title="下一张" icon={<ChevronRight size={16} />} onClick={() => focusFrame((index + 1) % frames.length)} />
                        </>)}
                        {!comparing && frame.image && <>
                            <span className="max-w-48 truncate text-muted-foreground">{[frame.item.task?.model || frame.item.model, frame.item.task?.channelName].filter(Boolean).join(" · ")}</span>
                            <Button type="text" icon={<Brush size={15} />} onClick={() => onMaskEdit(frame.item, frame.image!)}>局部重绘</Button>
                            <Button type="text" title="下载" icon={<Download size={16} />} onClick={() => onDownload(frame.image!, index)} />
                            <Button type="text" title="保存到素材" icon={<FolderPlus size={16} />} onClick={() => onSaveAsset(frame.image!, index)} />
                            <Button type="text" title="重新生成" icon={<RotateCcw size={16} />} onClick={() => "images" in frame.item ? onRetryLog(frame.item) : onRetry(frame.item)} />
                        </>}
                        <Button type="text" icon={<SlidersHorizontal size={15} />} onClick={() => onReuse(frame.item, current.count)}>复用参数</Button>
                        <Button type="text" icon={<Sparkles size={15} />} onClick={() => onAssistantOpenChange(true)}>让 AI 继续优化</Button>
                    </div>
                </>}
            </div>
            <Button type="text" className="!absolute right-0 top-2 @min-[900px]/main:!hidden" icon={<History size={16} />} onClick={() => setManaging(true)}>历史</Button>
            {!collapsed ? <aside aria-label="生成历史" className="hidden w-26 shrink-0 flex-col @min-[900px]/main:flex">
                <div className="flex items-center justify-between px-0.5 pb-1">
                        <Button type="text" size="small" className="!px-1" title="管理历史" icon={<Expand size={14} />} onClick={() => setManaging(true)}>历史</Button>
                        <Button type="text" size="small" title="收起历史" icon={<PanelRightClose size={15} />} onClick={toggleHistory} />
                    </div>
                    <div className="thin-scrollbar min-h-0 overflow-y-auto px-1">
                        {!groups.length && <div className="pt-3 text-center text-[13px] text-muted-foreground">暂无记录</div>}
                        {groups.map(({ id, day, cover, frames: batch }, offset) => {
                            const pending = batch.some(({ item }) => item.status === "pending" || item.status === "生成中");
                            return <div key={id} className="mb-2">
                                {groups[offset - 1]?.day !== day && <div className="py-2 text-center text-xs text-muted-foreground">{day}</div>}
                                <button type="button" aria-label={`查看历史 ${offset + 1}`} title={batch[0].item.prompt} aria-pressed={id === current?.id} onClick={() => selectGroup(id)} className="relative flex aspect-square w-full items-center justify-center overflow-hidden rounded-lg bg-muted text-xs ring-foreground ring-offset-2 ring-offset-background hover:ring-1 aria-pressed:ring-2">
                                    {cover ? <img loading="lazy" className="size-full object-cover" src={previewUrlFor(`image-result:${cover.id}`, cover.storageKey || cover.dataUrl) || cover.dataUrl} alt="" /> : !pending && "失败"}
                                    {pending && <LoaderCircle className="absolute animate-spin rounded-full bg-background" size={18} />}
                                    {batch.length > 1 && <span className="absolute right-1 bottom-1 rounded bg-background/90 px-1.5">{batch.length}</span>}
                                </button>
                            </div>;
                        })}
                    </div>
            </aside> : null}
            <Drawer title="生成历史" size="min(1120px, 100vw)" open={managing} onClose={closeHistory} destroyOnHidden>
                <div className="mb-4 flex flex-wrap items-center gap-2">
                <Input allowClear className="!w-52" placeholder="搜索提示词" value={search} onChange={(event) => { setSearch(event.target.value); onSelectedLogIdsChange([]); }} />
                {activeCategory && <span>{activeCategory.name}</span>}
                {activeCategory && <Button type="text" size="small" onClick={() => onActiveCategoryChange(null)}>返回分类</Button>}
                <Segmented<ResultViewMode> size="small" value={resultViewMode} options={[{ value: "all", label: "全部" }, { value: "category", label: "分类" }]} onChange={(value) => {
                    onActiveCategoryChange(null);
                    onResultViewModeChange(value);
                }} />
                {resultViewMode === "category" && <Button type="text" size="small" icon={<Plus className="size-3.5" />} onClick={() => setCreatingCategory(true)}>新建分类</Button>}
                {visibleLogs.length > 0 && <Button type="text" size="small" icon={<CheckSquare className="size-3.5" />} onClick={toggleVisibleLogs}>
                    {allVisibleLogsSelected ? "取消" : "全选"}
                </Button>}
                {selectedLogIds.length > 0 && <>
                    <Button type="text" size="small" icon={<Download className="size-3.5" />} disabled={!selectedImages.length} onClick={() => selectedImages.forEach(onDownload)}>下载</Button>
                    <Button type="text" size="small" danger icon={<Trash2 className="size-3.5" />} onClick={onDeleteSelected}>删除 {selectedLogIds.length}</Button>
                </>}
                </div>
            {shouldShowGrid ? (
                <div className="shrink-0 columns-[270px] gap-4 [&>*]:mb-4 [&>*]:break-inside-avoid">
                    {visibleResults.map((result, index) =>
                        result.status === "success" && result.image ? (
                            <ResultImageCard key={result.id} result={result} image={result.image} index={index} onCopyPrompt={onCopyPrompt} onEdit={onEdit} onMaskEdit={(image) => onMaskEdit(result, image)} onDownload={onDownload} onSaveAsset={onSaveAsset} syncing={syncingImageIds.includes(result.image.id)} onSync={(image) => onSyncResult(result.id, image, index)} />
                        ) : result.status === "failed" ? (
                            <FailedImageCard key={result.id} result={result} error={result.error || "生成失败"} onCopyPrompt={onCopyPrompt} onRetry={() => onRetry(result)} />
                        ) : (
                            <PendingImageCard key={result.id} result={result} now={now} onCopyPrompt={onCopyPrompt} />
                        ),
                    )}
                    {resultViewMode === "category" ? (
                        <>
                            {!activeCategoryId
                                ? categories.map((category) => (
                                      <CategoryCard key={category.id} category={category} logs={categoryGroups.get(category.id) ?? []} onRename={onRenameCategory} onDelete={onDeleteCategory} onOpen={() => onActiveCategoryChange(category.id)} />
                                  ))
                                : null}
                        </>
                    ) : null}
                    {visibleLogs.map((log, index) => (
                        <HistoryLogCard
                            key={log.id}
                            log={log}
                            categories={categories}
                            index={index}
                            selected={selectedLogIds.includes(log.id)}
                            active={current?.id === historyGroupId(log)}
                            onSelectedChange={(checked) => onSelectedLogIdsChange(checked ? [...selectedLogIds, log.id] : selectedLogIds.filter((id) => id !== log.id))}
                            onDelete={() => onDeleteLog(log)}
                            onToggleCategory={(categoryId) => onToggleLogCategory(log, categoryId)}
                            onClearCategories={() => onClearLogCategories(log)}
                            onCreateCategory={onCreateCategory}
                            onPreview={(imageId) => { selectGroup(historyGroupId(log), imageId || log.id); closeHistory(); }}
                            onRetry={() => onRetryLog(log)}
                            onCopyPrompt={onCopyPrompt}
                            onEdit={onEdit}
                            onMaskEdit={(image) => onMaskEdit(log, image)}
                            onDownload={onDownload}
                            onSaveAsset={onSaveAsset}
                            syncing={log.images.some((image) => syncingImageIds.includes(image.id))}
                            onSync={(image) => onSyncLog(log, image, index)}
                        />
                    ))}
                </div>
            ) : (
                <div className="flex flex-1 flex-col items-center justify-center gap-3 py-6 text-center">
                    <button type="button" aria-label="浏览提示词灵感" title="浏览提示词灵感" onClick={onBrowsePrompts} className="group relative mb-1 h-24 w-44 [@media(max-height:660px)]:hidden [&>img]:absolute [&>img]:h-[84px] [&>img]:w-[72px] [&>img]:rounded-lg [&>img]:border-2 [&>img]:border-background [&>img]:object-cover [&>img]:shadow-sm [&>img]:transition-transform">
                        <img src="/commerce-mist.webp" alt="" className="bottom-0 left-2 -rotate-12 group-hover:-translate-x-1" />
                        <img src="/commerce-paper.webp" alt="" className="right-2 bottom-0 rotate-12 group-hover:translate-x-1" />
                        <img src="/commerce-studio.webp" alt="" className="top-0 left-1/2 -translate-x-1/2 group-hover:-translate-y-1" />
                    </button>
                    <h3 className="text-lg font-medium">{query ? "没有匹配的记录" : activeCategory ? "分类中还没有图片" : "还没有生成图片"}</h3>
                </div>
            )}
            </Drawer>
            <Modal title="新建分类" open={creatingCategory} onCancel={() => setCreatingCategory(false)} onOk={() => void createCategory()} okText="创建" cancelText="取消" destroyOnHidden>
                <Input value={categoryName} autoFocus placeholder="输入分类名称" onChange={(event) => setCategoryName(event.target.value)} onPressEnter={() => void createCategory()} />
            </Modal>
        </div>
    );
}

function CategoryCard({
    category,
    logs,
    onRename,
    onDelete,
    onOpen,
}: {
    category: GenerationCategory;
    logs: GenerationLog[];
    onRename: (category: GenerationCategory, name: string) => void;
    onDelete: (category: GenerationCategory) => void;
    onOpen: () => void;
}) {
    const [editing, setEditing] = useState(false);
    const [name, setName] = useState(category.name);
    const images = logs.flatMap((log) => log.images).slice(0, 6);

    useEffect(() => {
        setName(category.name);
    }, [category.name]);

    const saveName = () => {
        const value = name.trim();
        if (!value) return;
        onRename(category, value);
        setEditing(false);
    };

    return (
        <div className="group relative min-h-[360px] overflow-hidden rounded-lg border border-stone-200 bg-stone-100/60 dark:border-stone-800 dark:bg-stone-900/60 sm:min-h-[420px]">
            <button type="button" className="absolute inset-0 z-0 text-left" onClick={onOpen} aria-label={`打开分类 ${category.name}`} />
            <div className="pointer-events-none absolute inset-0 overflow-hidden">
                {images.length ? (
                    <>
                        {images.map((image, index) => (
                            <img
                                key={`${image.id}-${index}`}
                                src={previewUrlFor(`image-result:${image.id}`, image.storageKey || image.dataUrl) || image.dataUrl}
                                alt=""
                                className={`${images.length === 1 ? "inset-0 size-full rounded-none border-0" : "h-[92%] w-[86%] rounded-lg border border-white/80 dark:border-stone-900"} absolute object-cover shadow-xl transition-transform duration-200 group-hover:scale-[1.02]`}
                                style={{
                                    left: images.length === 1 ? 0 : `${3 + index * 4}%`,
                                    top: images.length === 1 ? 0 : `${4 + index * 3}%`,
                                    transform: images.length === 1 ? "none" : `rotate(${(index - 2) * 4}deg)`,
                                    zIndex: index + 1,
                                }}
                            />
                        ))}
                    </>
                ) : (
                    <div className="flex size-full items-center justify-center text-sm text-stone-500">暂无图片</div>
                )}
            </div>
            <div className="absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-black/80 via-black/45 to-transparent p-3 pt-10 text-white">
                {editing ? <Input value={name} autoFocus onChange={(event) => setName(event.target.value)} onPressEnter={saveName} onBlur={saveName} /> : <div className="truncate text-sm font-semibold">{category.name}</div>}
            </div>
            <div className="absolute right-1.5 top-1.5 z-10 flex gap-1">
                <Tag className="m-0 text-[10px]">{logs.length} 条</Tag>
                <Tag className="m-0 text-[10px]">{images.length} 图</Tag>
            </div>
            <div className="absolute bottom-2 right-2 z-20 flex gap-1">
                <Button title="改名" size="small" icon={<PenLine className="size-3.5" />} onClick={() => setEditing(true)} />
                <Button title="删除" size="small" danger icon={<Trash2 className="size-3.5" />} onClick={() => onDelete(category)} />
            </div>
        </div>
    );
}

function ImageTools({ image, index, onEdit, onMaskEdit, onDownload }: {
    image: GeneratedImage;
    index: number;
    onEdit: (image: GeneratedImage, index: number) => void;
    onMaskEdit?: (image: GeneratedImage) => void;
    onDownload: (image: GeneratedImage, index: number) => void;
}) {
    const { message } = App.useApp();
    const [tool, setTool] = useState<"crop" | "upscale" | null>(null);
    const close = () => setTool(null);
    const apply = async (output: Promise<string>) => {
        close();
        try {
            const dataUrl = await output;
            const meta = await readImageMeta(dataUrl);
            onEdit({ ...meta, id: nanoid(), dataUrl, bytes: getDataUrlByteSize(dataUrl), durationMs: 0 }, index);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "处理图片失败");
        }
    };
    return (
        <div className="absolute bottom-2 left-1/2 z-10 flex -translate-x-1/2 rounded-lg border border-border bg-background/95 p-1 shadow-sm transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:hover)]:opacity-0">
            <Button type="text" title="加入参考图" aria-label="加入参考图" icon={<ImagePlus size={16} />} onClick={() => onEdit(image, index)} />
            <Button type="text" title="裁剪为参考图" aria-label="裁剪为参考图" icon={<Crop size={16} />} onClick={() => setTool("crop")} />
            <Button type="text" title="放大为参考图" aria-label="放大为参考图" icon={<ZoomIn size={16} />} onClick={() => setTool("upscale")} />
            {onMaskEdit && <Button type="text" title="局部重绘" aria-label="局部重绘" icon={<Brush size={16} />} onClick={() => onMaskEdit(image)} />}
            <Button type="text" title="下载" aria-label="下载" icon={<Download size={16} />} onClick={() => onDownload(image, index)} />
            {tool === "crop" && <CanvasNodeCropDialog open dataUrl={image.dataUrl} onClose={close} onConfirm={(crop) => apply(cropDataUrl(image.dataUrl, crop))} />}
            {tool === "upscale" && <CanvasNodeUpscaleDialog open dataUrl={image.dataUrl} onClose={close} onConfirm={(params) => void apply(upscaleDataUrl(image.dataUrl, params))} />}
        </div>
    );
}

function ResultImageCard({
    result,
    image,
    index,
    onCopyPrompt,
    onEdit,
    onMaskEdit,
    onDownload,
    onSaveAsset,
    syncing,
    onSync,
}: {
    result: GenerationResult;
    image: GeneratedImage;
    index: number;
    onCopyPrompt: (text: string) => void | Promise<void>;
    onEdit: (image: GeneratedImage, index: number) => void;
    onMaskEdit: (image: GeneratedImage) => void;
    onDownload: (image: GeneratedImage, index: number) => void;
    onSaveAsset: (image: GeneratedImage, index: number) => void;
    syncing: boolean;
    onSync: (image: GeneratedImage) => void;
}) {
    return (
        <div className="group overflow-hidden rounded-lg border border-border bg-background">
            <div className="relative bg-muted leading-none">
                <div className="absolute right-1.5 top-1.5 z-10 flex gap-1">
                    {!image.storageKey?.startsWith("server:") ? <Tag className="m-0 text-[10px]" color="gold">临时URL</Tag> : null}
                    <Tag className="m-0 text-[10px]" color="blue">新生成</Tag>
                </div>
                <ReferenceThumbnailOverlay references={result.references} className="left-1.5 top-1.5" />
                <Image width="100%" src={previewUrlFor(`image-result:${image.id}`, image.storageKey || image.dataUrl) || image.dataUrl} preview={{ src: image.dataUrl, mask: false }} alt={`生成结果 ${index + 1}`} />
                <ImageTools image={image} index={index} onEdit={onEdit} onMaskEdit={onMaskEdit} onDownload={onDownload} />
            </div>
            <TaskInfo result={result} onCopyPrompt={onCopyPrompt} />
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-2 border-t border-stone-200 px-2.5 py-2 dark:border-stone-800">
                <div className="flex min-w-0 flex-wrap gap-x-1.5 gap-y-1 text-[10px] text-stone-500 dark:text-stone-400">
                    <span>
                        {image.width}x{image.height}
                    </span>
                    <span>{formatBytes(image.bytes)}</span>
                    <span>{formatDuration(image.durationMs)}</span>
                </div>
                <div className="flex shrink-0 gap-1">
                    <Button size="small" title="同步到云端存储" icon={<CloudUpload className="size-3.5" />} loading={syncing} disabled={image.storageKey?.startsWith("server:")} onClick={() => onSync(image)} />
                    <Button size="small" title="加入我的素材" icon={<FolderPlus className="size-3.5" />} onClick={() => void onSaveAsset(image, index)} />
                </div>
            </div>
        </div>
    );
}

function PendingImageCard({ result, now, onCopyPrompt }: { result: GenerationResult; now: number; onCopyPrompt: (text: string) => void | Promise<void> }) {
    return (
        <div className="overflow-hidden rounded-lg border border-dashed border-stone-300 bg-stone-50 dark:border-stone-700 dark:bg-stone-900">
            <div className="relative aspect-[4/3]">
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-sm text-stone-500 dark:text-stone-400">
                    <LoaderCircle className="size-6 animate-spin" />
                    <span>生成中</span>
                    {result.task?.progressNote && <span className="max-w-[90%] px-2 text-center text-xs leading-5">{result.task.progressNote}</span>}
                    <span className="rounded-full bg-white/80 px-2 py-1 text-xs text-stone-600 shadow-sm dark:bg-stone-950/70 dark:text-stone-300">{formatDuration(Math.max(0, now - result.createdAt))}</span>
                </div>
            </div>
            <TaskInfo result={{ ...result, durationMs: Math.max(0, now - result.createdAt) }} onCopyPrompt={onCopyPrompt} />
        </div>
    );
}

function FailedImageCard({ result, error, onCopyPrompt, onRetry }: { result: GenerationResult; error: string; onCopyPrompt: (text: string) => void | Promise<void>; onRetry: () => void }) {
    const [detailOpen, setDetailOpen] = useState(false);
    const detail = result.errorDetail || error;
    return (
        <div className="overflow-hidden rounded-lg border border-red-200 bg-red-50 dark:border-red-950 dark:bg-red-950/20">
            <div className="relative flex aspect-[4/3] flex-col items-center justify-center gap-3 p-5 text-center">
                <ReferenceThumbnailOverlay references={result.references} className="left-1.5 top-1.5" />
                <AlertCircle className="size-7 text-red-500" />
                <div className="text-sm font-medium text-red-600 dark:text-red-300">生成失败</div>
                <Typography.Paragraph ellipsis={{ rows: 4 }} className="!mb-0 !text-xs !text-red-500 dark:!text-red-300">
                    {error}
                </Typography.Paragraph>
            </div>
            <TaskInfo result={result} error={error} onCopyPrompt={onCopyPrompt} />
            <div className="flex justify-end gap-2 border-t border-red-200 p-3 dark:border-red-950">
                <Button size="small" onClick={() => setDetailOpen(true)}>
                    详情
                </Button>
                <Button size="small" danger onClick={onRetry}>
                    重试
                </Button>
            </div>
            <Modal title="失败详情" open={detailOpen} width={760} onCancel={() => setDetailOpen(false)} footer={null}>
                <pre className="max-h-[60vh] overflow-auto whitespace-pre-wrap rounded-md bg-stone-950 p-3 text-xs text-stone-100">{detail}</pre>
            </Modal>
        </div>
    );
}

function TaskInfo({ result, error, onCopyPrompt }: { result: GenerationResult; error?: string; onCopyPrompt: (text: string) => void | Promise<void> }) {
    const [expanded, setExpanded] = useState(false);

    return (
        <div className="space-y-2 border-t border-stone-200 px-3 py-2.5 text-xs text-stone-500 dark:border-stone-800 dark:text-stone-400">
            <div className="rounded-md bg-stone-50 p-2 dark:bg-stone-900">
                <div className={`${expanded ? "" : "line-clamp-2"} whitespace-pre-wrap text-stone-700 dark:text-stone-200`}>{result.prompt}</div>
                <div className="mt-2 flex justify-end gap-1">
                    <Button size="small" type="text" icon={<Copy className="size-3.5" />} onClick={() => void onCopyPrompt(result.prompt)}>
                        复制
                    </Button>
                    <Button size="small" type="text" icon={expanded ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />} onClick={() => setExpanded((value) => !value)}>
                        {expanded ? "收起" : "展开"}
                    </Button>
                </div>
            </div>
            <div className="flex flex-wrap gap-1.5">
                {result.workflowName ? (
                    <Tag className="m-0" color="cyan">
                        工作流 {result.workflowName}
                    </Tag>
                ) : null}
                <Tag className="m-0">{formatLogTime(result.createdAt)}</Tag>
                <Tag className="m-0">{result.model}</Tag>
                <Tag className="m-0">{result.config.apiMode === "chat" ? "Chat" : result.config.apiMode === "responses" ? "Responses" : "Images"}</Tag>
                <Tag className="m-0">{result.config.size || "auto"}</Tag>
                <Tag className="m-0">{result.config.quality || "auto"}</Tag>
                {result.config.apiMode !== "chat" && result.config.streamImages ? <Tag className="m-0">流式 {result.config.streamPartialImages || "1"}</Tag> : null}
                {result.durationMs ? <Tag className="m-0">{formatDuration(result.durationMs)}</Tag> : null}
            </div>
            {error ? <div className="rounded-md bg-red-100 px-2 py-1.5 text-red-600 dark:bg-red-950/40 dark:text-red-300">{error}</div> : null}
        </div>
    );
}

function HistoryLogCard({
    log,
    categories,
    index,
    selected,
    active,
    onSelectedChange,
    onDelete,
    onToggleCategory,
    onClearCategories,
    onCreateCategory,
    onPreview,
    onRetry,
    onCopyPrompt,
    onEdit,
    onMaskEdit,
    onDownload,
    onSaveAsset,
    syncing,
    onSync,
}: {
    log: GenerationLog;
    categories: GenerationCategory[];
    index: number;
    selected: boolean;
    active: boolean;
    onSelectedChange: (checked: boolean) => void;
    onDelete: () => void;
    onToggleCategory: (categoryId: string) => void;
    onClearCategories: () => void;
    onCreateCategory: (name: string) => Promise<GenerationCategory | null>;
    onPreview: (imageId?: string) => void;
    onRetry: () => void;
    onCopyPrompt: (text: string) => void | Promise<void>;
    onEdit: (image: GeneratedImage, index: number) => void;
    onMaskEdit: (image: GeneratedImage) => void;
    onDownload: (image: GeneratedImage, index: number) => void;
    onSaveAsset: (image: GeneratedImage, index: number) => void;
    syncing: boolean;
    onSync: (image: GeneratedImage) => void;
}) {
    const displayImages = log.images.filter((image) => Boolean(image.dataUrl));
    const [activeImageId, setActiveImageId] = useState("");
    const firstImage = displayImages.find((image) => image.id === activeImageId) || displayImages[0];
    const [expanded, setExpanded] = useState(false);
    const [categoryOpen, setCategoryOpen] = useState(false);
    const [categoryName, setCategoryName] = useState("");
    const [detailOpen, setDetailOpen] = useState(false);
    const categoryMenuRef = useRef<HTMLDivElement>(null);
    const logCategories = categories.filter((category) => log.categoryIds.includes(category.id));
    const createCategory = async () => {
        const category = await onCreateCategory(categoryName);
        if (!category) return;
        setCategoryName("");
        onToggleCategory(category.id);
        setCategoryOpen(false);
    };
    const closeThen = (action: () => void) => {
        setCategoryOpen(false);
        action();
    };

    useEffect(() => {
        if (!categoryOpen) return;
        const closeOnOutsidePointer = (event: PointerEvent) => {
            if (!categoryMenuRef.current?.contains(event.target as Node)) setCategoryOpen(false);
        };
        document.addEventListener("pointerdown", closeOnOutsidePointer);
        return () => document.removeEventListener("pointerdown", closeOnOutsidePointer);
    }, [categoryOpen]);

    return (
        <div className={`group rounded-lg border bg-background ${active || selected ? "border-foreground" : "border-border"}`}>
            <div className="relative overflow-hidden rounded-t-lg bg-muted leading-none">
                <div className="absolute left-1.5 top-1.5 z-10 flex items-center gap-1 rounded-md bg-background/90 px-1.5 py-1 shadow-sm">
                    <Checkbox aria-label={`选择历史记录 ${index + 1}`} checked={selected} onChange={(event) => onSelectedChange(event.target.checked)} />
                    {selected ? <Button size="small" danger type="text" icon={<Trash2 className="size-3.5" />} onClick={onDelete} /> : null}
                </div>
                <div className="absolute right-1.5 top-1.5 z-10 flex gap-1">
                    {firstImage && !firstImage.storageKey?.startsWith("server:") ? <Tag className="m-0 text-[10px]" color="gold">临时URL</Tag> : null}
                    {log.status === "生成中" ? <Tag color="processing">生成中</Tag> : log.failCount > 0 && <Tag color="red">失败 {log.failCount}</Tag>}
                </div>
                {firstImage ? (
                    <>
                        <Image width="100%" src={previewUrlFor(`image-result:${firstImage.id}`, firstImage.storageKey || firstImage.dataUrl) || firstImage.dataUrl} preview={{ src: firstImage.dataUrl, mask: false }} alt={`历史结果 ${index + 1}`} />
                        <ImageTools key={firstImage.id} image={firstImage} index={index} onEdit={onEdit} onMaskEdit={onMaskEdit} onDownload={onDownload} />
                    </>
                ) : (
                    <div className="flex min-h-40 flex-col items-center justify-center gap-2 p-5 text-center text-sm text-red-500">
                        <AlertCircle className="size-7" />
                        <span>{log.errors[0] || "没有可显示的图片"}</span>
                    </div>
                )}
                <ReferenceThumbnailOverlay references={log.references} className="top-1.5 left-11" />
            </div>
            <div className="space-y-2 px-2.5 pt-2 text-xs">
                {displayImages.length > 1 && <div className="thin-scrollbar flex gap-1 overflow-x-auto">
                    {displayImages.map((image, imageIndex) => (
                        <button key={image.id} type="button" aria-pressed={firstImage === image} aria-label={`查看第 ${imageIndex + 1} 张图片`} onClick={() => setActiveImageId(image.id)} className="size-9 shrink-0 overflow-hidden rounded border border-transparent aria-pressed:border-foreground">
                            <img src={previewUrlFor(`image-result:${image.id}`, image.storageKey || image.dataUrl) || image.dataUrl} alt="" className="size-full object-cover" />
                        </button>
                    ))}
                </div>}
                <div className="flex items-start gap-1">
                    <div className={`${expanded ? "" : "line-clamp-1"} min-w-0 flex-1 whitespace-pre-wrap break-words leading-6`}>{log.prompt}</div>
                    <Button title="复制提示词" size="small" type="text" icon={<Copy className="size-3.5" />} onClick={() => closeThen(() => void onCopyPrompt(log.prompt))} />
                    <Button title={expanded ? "收起详情" : "展开详情"} size="small" type="text" icon={expanded ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />} onClick={() => closeThen(() => setExpanded((value) => !value))} />
                </div>
                {expanded && <div className="flex flex-wrap gap-1">
                    {logCategories.length ? (
                        logCategories.map((category) => (
                            <Tag key={category.id} className="m-0 text-[10px]" color="purple">
                                {category.name}
                            </Tag>
                        ))
                    ) : (
                        <Tag className="m-0 text-[10px]">未分类</Tag>
                    )}
                    {log.workflowName ? (
                        <Tag className="m-0 text-[10px]" color="cyan">
                            工作流 {log.workflowName}
                        </Tag>
                    ) : null}
                    <Tag className="m-0 text-[10px]">{formatLogTime(log.createdAt)}</Tag>
                    <Tag className="m-0 text-[10px]">{log.model}</Tag>
                    {log.unitPriceCNY !== undefined ? (
                        <Tag className="m-0 text-[10px]" color="gold" title={`供应商：${log.costProvider || "未标注"} · 算力点：${log.costCredits || 0}`}>
                            {formatImageCost({ unitPriceCNY: log.unitPriceCNY, totalCNY: log.totalCNY || 0, credits: log.costCredits || 0, provider: log.costProvider || "" })}
                        </Tag>
                    ) : null}
                    {log.costCredits ? <Tag className="m-0 text-[10px]">{log.costCredits} 点</Tag> : null}
                    <Tag className="m-0 text-[10px]">{log.config.apiMode === "chat" ? "Chat" : log.config.apiMode === "responses" ? "Responses" : "Images"}</Tag>
                    <Tag className="m-0 text-[10px]">{log.config.size || "auto"}</Tag>
                    <Tag className="m-0 text-[10px]">{log.config.quality || "auto"}</Tag>
                    {log.config.apiMode !== "chat" && log.config.streamImages ? <Tag className="m-0 text-[10px]">流式 {log.config.streamPartialImages || "1"}</Tag> : null}
                    <Tag className="m-0 text-[10px]">{formatDuration(log.durationMs)}</Tag>
                </div>}
                {log.errors[0] ? (
                    <div className="flex items-start justify-between gap-2 rounded-md bg-red-100 px-2 py-1 text-red-600 dark:bg-red-950/40 dark:text-red-300">
                        <span className="line-clamp-2 min-w-0">{log.errors[0]}</span>
                        <Button size="small" type="text" className="!h-auto !p-0 text-xs" onClick={() => setDetailOpen(true)}>
                            详情
                        </Button>
                    </div>
                ) : null}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-1 px-2 py-2">
                <div ref={categoryMenuRef} className="relative flex flex-wrap gap-1">
                    <Button size="small" type="text" title="在工作台查看" onClick={() => closeThen(() => onPreview(firstImage?.id))}>
                        查看
                    </Button>
                    <Button size="small" type="text" title="按原参数重新生成" icon={<RotateCcw className="size-3.5" />} onClick={() => closeThen(onRetry)}>
                        重试
                    </Button>
                    <Button size="small" type="text" onClick={() => setCategoryOpen((value) => !value)}>
                        分类
                    </Button>
                    {categoryOpen ? (
                        <div className="absolute bottom-full left-0 z-20 mb-2 w-56 rounded-lg border border-stone-200 bg-background p-2 shadow-xl dark:border-stone-800 dark:bg-stone-950">
                            <div className="max-h-44 space-y-1 overflow-y-auto">
                                {categories.map((category) => (
                                    <label key={category.id} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-xs hover:bg-stone-100 dark:hover:bg-stone-900">
                                        <Checkbox checked={log.categoryIds.includes(category.id)} onChange={() => closeThen(() => onToggleCategory(category.id))} />
                                        <span className="truncate">{category.name}</span>
                                    </label>
                                ))}
                                {!categories.length ? <div className="px-2 py-3 text-center text-xs text-stone-500">暂无分类</div> : null}
                            </div>
                            <div className="mt-2 flex gap-1 border-t border-stone-200 pt-2 dark:border-stone-800">
                                <Input size="small" value={categoryName} placeholder="新分类" onChange={(event) => setCategoryName(event.target.value)} onPressEnter={() => void createCategory()} />
                                <Button size="small" icon={<Plus className="size-3.5" />} onClick={() => void createCategory()} />
                            </div>
                            <Button size="small" type="link" className="!mt-1 !h-auto !p-0 text-xs" onClick={() => closeThen(onClearCategories)}>
                                移至未分类
                            </Button>
                        </div>
                    ) : null}
                </div>
                {firstImage ? (
                    <div className="flex shrink-0 gap-1">
                        <Button size="small" title="同步到云端存储" icon={<CloudUpload className="size-3.5" />} loading={syncing} disabled={firstImage.storageKey?.startsWith("server:")} onClick={() => closeThen(() => onSync(firstImage))} />
                        <Button size="small" title="加入我的素材" icon={<FolderPlus className="size-3.5" />} onClick={() => closeThen(() => void onSaveAsset(firstImage, index))} />
                    </div>
                ) : null}
            </div>
            <Modal title="失败详情" open={detailOpen} width={760} onCancel={() => setDetailOpen(false)} footer={null}>
                <pre className="max-h-[60vh] overflow-auto whitespace-pre-wrap rounded-md bg-stone-950 p-3 text-xs text-stone-100">{log.errorDetails?.[0] || log.errors[0] || "没有详情"}</pre>
            </Modal>
        </div>
    );
}

function ReferenceThumbnailOverlay({ references, className = "" }: { references?: ReferenceImage[]; className?: string }) {
    const visibleReferences = (references || []).filter((item) => Boolean(item.dataUrl)).slice(0, 3);
    if (!visibleReferences.length) return null;
    return (
        <div className={`absolute z-10 flex items-center gap-1 rounded-md bg-black/55 p-1 shadow-sm backdrop-blur ${className}`}>
            {visibleReferences.map((item) => (
                <img key={item.id} src={item.dataUrl} alt={item.name} className="size-7 rounded border border-white/60 object-cover" />
            ))}
            {(references || []).length > visibleReferences.length ? <span className="px-1 text-[10px] text-white">+{(references || []).length - visibleReferences.length}</span> : null}
        </div>
    );
}

function createPendingResult(id: string, snapshot: RequestSnapshot, categoryId: string | null): GenerationResult {
    return {
        id,
        categoryIds: categoryId ? [categoryId] : [],
        status: "pending",
        createdAt: Date.now(),
        prompt: snapshot.text,
        model: snapshot.displayConfig.imageModel || snapshot.displayConfig.model,
        config: snapshot.displayConfig,
        references: snapshot.references,
    };
}

function generationLogStorageKeys(log: GenerationLog) {
    return [...log.images.map((image) => image.storageKey), ...log.references.filter(isDisposableReferenceFile).flatMap((image) => [image.storageKey, image.maskStorageKey])].filter((key): key is string => Boolean(key));
}

function referenceUsedByGeneration(reference: ReferenceImage, logs: GenerationLog[], results: GenerationResult[]) {
    if (!reference.storageKey) return false;
    return logs.some((log) => log.references.some((item) => item.storageKey === reference.storageKey)) || results.some((result) => result.references.some((item) => item.storageKey === reference.storageKey));
}

function shouldDeleteReferenceFile(reference: ReferenceImage, logs: GenerationLog[], results: GenerationResult[]) {
    if (!reference.storageKey) return false;
    if (!isDisposableReferenceFile(reference)) return false;
    return !referenceUsedByGeneration(reference, logs, results);
}

function isDisposableReferenceFile(reference: ReferenceImage) {
    const item = reference as ReferenceImage & { temporary?: boolean; source?: string };
    return item.temporary === true || item.source === "upload" || item.source === "clipboard";
}

function disposableLogStorageKeys(deletedLogs: GenerationLog[], remainingLogs: GenerationLog[]) {
    const deletedKeys = new Set(deletedLogs.flatMap(generationLogStorageKeys));
    const retainedKeys = new Set(remainingLogs.flatMap(generationLogStorageKeys));
    return [...deletedKeys].filter((key) => !retainedKeys.has(key));
}

function createWorkflowResultId(taskId: string, index: number) {
    return `${taskId}:${index}`;
}

function updateResult(results: GenerationResult[], id: string, next: Partial<GenerationResult>) {
    return results.map((item) => (item.id === id ? { ...item, ...next } : item));
}

function updateResultByLogId(results: GenerationResult[], logId: string, next: Partial<GenerationResult>) {
    const keys = new Set(uniqueStrings([logId, ...imageTaskIdentityKeys(next.task)]));
    return results.map((item) => (imageResultIdentityKeys(item).some((key) => keys.has(key)) ? { ...item, ...next } : item));
}

function mergePendingLogResults(results: GenerationResult[], logs: GenerationLog[]) {
    const updatedResults = results.map((result) => {
        const resultKeys = new Set(imageResultIdentityKeys(result));
        const log = logs.find((item) => imageLogIdentityKeys(item).some((key) => resultKeys.has(key)));
        return log ? { ...result, id: log.id, categoryIds: log.categoryIds, taskLogId: log.id, task: log.task, progress: log.task?.progress ?? result.progress, durationMs: log.durationMs || result.durationMs, lastPolledAt: log.lastPolledAt || result.lastPolledAt } : result;
    });
    const existingIds = new Set(updatedResults.flatMap(imageResultIdentityKeys));
    const pendingResults = logs.filter((log) => !imageLogIdentityKeys(log).some((key) => existingIds.has(key))).map((log) => createResultFromImageLog(log, "pending"));
    return dedupeGenerationResults([...pendingResults, ...updatedResults]).sort((a, b) => b.createdAt - a.createdAt);
}

function stringRecordValue(record: unknown, key: string) {
    if (!record || typeof record !== "object") return "";
    const value = (record as Record<string, unknown>)[key];
    return typeof value === "string" ? value.trim() : "";
}

function uniqueStrings(values: Array<string | undefined>) {
    return Array.from(new Set(values.map((value) => value?.trim()).filter((value): value is string => Boolean(value))));
}

function imageTaskSourceId(task?: CanvasImageTask) {
    return stringRecordValue(task, "source_id") || stringRecordValue(task, "sourceId");
}

function imageTaskIdentityKeys(task?: CanvasImageTask) {
    return uniqueStrings([task?.id, imageTaskSourceId(task), stringRecordValue(task, "task_id"), stringRecordValue(task, "taskId"), stringRecordValue(task, "image_id"), stringRecordValue(task, "imageId"), stringRecordValue(task, "result_id"), stringRecordValue(task, "resultId")]);
}

function imageLogIdentityKeys(log: GenerationLog) {
    const taskKeys = (log.task?.image_urls?.length || 0) > 1
        ? []
        : imageTaskIdentityKeys(log.task);
    return uniqueStrings([
        log.id,
        ...taskKeys,
        ...log.images.flatMap((image) => [image.id, image.storageKey]),
    ]);
}

function imageResultIdentityKeys(result: GenerationResult) {
    return uniqueStrings([result.id, result.taskLogId, ...imageTaskIdentityKeys(result.task), result.image?.id, result.image?.storageKey]);
}

function imageResultMatchesLog(result: GenerationResult, log: GenerationLog) {
    const keys = new Set(imageLogIdentityKeys(log));
    return imageResultIdentityKeys(result).some((key) => keys.has(key));
}

function generationLogRank(log: GenerationLog) {
    return (log.status === "成功" ? 1000 : log.status === "失败" ? 700 : 0) + log.images.length * 100 + log.successCount * 20 + log.failCount * 10 + (log.task ? 5 : 0) + (imageTaskSourceId(log.task) === log.id ? 8 : 0);
}

function preferGenerationLog(next: GenerationLog, current: GenerationLog) {
    const nextSourceId = imageTaskSourceId(next.task);
    const currentSourceId = imageTaskSourceId(current.task);
    if (current.id && nextSourceId === current.id) return false;
    if (next.id && currentSourceId === next.id) return true;
    const nextRank = generationLogRank(next);
    const currentRank = generationLogRank(current);
    if (nextRank !== currentRank) return nextRank > currentRank;
    return next.createdAt >= current.createdAt;
}

function mergeLogIdentityData(primary: GenerationLog, duplicate: GenerationLog) {
    return {
        ...primary,
        task: primary.task || duplicate.task,
        lastPolledAt: primary.lastPolledAt || duplicate.lastPolledAt,
        images: primary.images.length ? primary.images : duplicate.images,
        thumbnails: primary.thumbnails.length ? primary.thumbnails : duplicate.thumbnails,
        successCount: primary.successCount || duplicate.successCount,
        imageCount: primary.imageCount || duplicate.imageCount,
        failCount: primary.failCount || duplicate.failCount,
        errors: primary.errors.length ? primary.errors : duplicate.errors,
        errorDetails: primary.errorDetails?.length ? primary.errorDetails : duplicate.errorDetails,
        providerWorkflowRef: primary.providerWorkflowRef || duplicate.providerWorkflowRef,
    };
}

function dedupeGenerationLogs(logs: GenerationLog[]) {
    const merged: GenerationLog[] = [];
    const byKey = new Map<string, number>();
    logs.forEach((log) => {
        const keys = imageLogIdentityKeys(log);
        const index = keys.map((key) => byKey.get(key)).find((value): value is number => value !== undefined);
        if (index === undefined) {
            merged.push(log);
            keys.forEach((key) => byKey.set(key, merged.length - 1));
            return;
        }
        const current = merged[index];
        const primary = preferGenerationLog(log, current) ? log : current;
        const duplicate = primary === log ? current : log;
        const nextLog = mergeLogIdentityData(primary, duplicate);
        merged[index] = nextLog;
        uniqueStrings([...imageLogIdentityKeys(current), ...imageLogIdentityKeys(log), ...imageLogIdentityKeys(nextLog)]).forEach((key) => byKey.set(key, index));
    });
    return merged.sort((a, b) => b.createdAt - a.createdAt);
}

function generationResultRank(result: GenerationResult) {
    return (result.status === "success" ? 1000 : result.status === "failed" ? 700 : 0) + (result.image ? 100 : 0) + (result.task ? 5 : 0) + (imageTaskSourceId(result.task) === result.id ? 8 : 0);
}

function dedupeGenerationResults(results: GenerationResult[]) {
    const merged: GenerationResult[] = [];
    const byKey = new Map<string, number>();
    results.forEach((result) => {
        const keys = imageResultIdentityKeys(result);
        const index = keys.map((key) => byKey.get(key)).find((value): value is number => value !== undefined);
        if (index === undefined) {
            merged.push(result);
            keys.forEach((key) => byKey.set(key, merged.length - 1));
            return;
        }
        const current = merged[index];
        const resultSourceId = imageTaskSourceId(result.task);
        const currentSourceId = imageTaskSourceId(current.task);
        const next = current.id && resultSourceId === current.id ? current : result.id && currentSourceId === result.id ? result : generationResultRank(result) >= generationResultRank(current) ? result : current;
        merged[index] = next;
        uniqueStrings([...imageResultIdentityKeys(current), ...imageResultIdentityKeys(result), ...imageResultIdentityKeys(next)]).forEach((key) => byKey.set(key, index));
    });
    return merged;
}

function createResultFromImageLog(log: GenerationLog, status: GenerationResult["status"]): GenerationResult {
    return {
        id: log.id,
        categoryIds: log.categoryIds,
        taskLogId: log.id,
        status,
        createdAt: log.createdAt,
        prompt: log.prompt,
        model: log.model,
        config: log.config,
        references: log.references,
        workflowId: log.workflowId,
        workflowName: log.workflowName,
        workflowInputs: log.workflowInputs,
        workflowTaskId: log.workflowTaskId || log.workflowId,
        providerWorkflowRef: log.providerWorkflowRef,
        task: log.task,
        progress: log.task?.progress,
        lastPolledAt: log.lastPolledAt,
    };
}

function imageLogTaskId(log: GenerationLog) {
    return log.task?.id || "";
}

function isRecoverableImageTask(task: CanvasImageTask) {
    return !isCompletedImageTask(task) && !isFailedImageTask(task);
}

function isCompletedImageTask(task: CanvasImageTask) {
    return Boolean(task.image_url || task.url) || ["completed", "complete", "done", "succeeded", "success"].includes((task.status || "").toLowerCase());
}

function isFailedImageTask(task: CanvasImageTask) {
    return ["failed", "fail", "error", "cancelled", "canceled"].includes((task.status || "").toLowerCase());
}

function mergeBackendImageTasks(logs: GenerationLog[], tasks: CanvasImageTask[], config: AiConfig) {
    const nextLogs = [...logs];
    const byKey = new Map<string, GenerationLog>();
    nextLogs.forEach((log) => imageLogIdentityKeys(log).forEach((key) => byKey.set(key, log)));
    tasks.forEach((task) => {
        const existing = imageTaskIdentityKeys(task).map((key) => byKey.get(key)).find(Boolean);
        if (existing) {
            const index = nextLogs.findIndex((log) => log.id === existing.id);
            if (index >= 0) {
                const providerWorkflowRef = existing.providerWorkflowRef || parseWorkflowRef(task.workflowRef);
                const nextLog = { ...existing, providerWorkflowRef, task, lastPolledAt: existing.lastPolledAt || Date.now() };
                nextLogs[index] = nextLog;
                imageLogIdentityKeys(nextLog).forEach((key) => byKey.set(key, nextLog));
            }
            return;
        }
        const sourceId = imageTaskSourceId(task);
        const startedAt = parseImageTaskTime(task.started_at ?? task.startedAt ?? task.created_at ?? task.createdAt) || Date.now();
        const providerWorkflowRef = parseWorkflowRef(task.workflowRef);
        const nextLog = buildLog({
            id: sourceId || task.id,
            prompt: task.prompt || "",
            model: task.model || config.imageModel || config.model,
            config: buildGenerationLogConfig({ ...config, model: task.model || config.imageModel || config.model, imageOutputFormat: "", count: "1" }),
            references: [],
            durationMs: 0,
            successCount: 0,
            failCount: 0,
            status: "生成中",
            images: [],
            errors: [],
            errorDetails: [],
            categoryIds: [],
            providerWorkflowRef,
            task,
            lastPolledAt: Date.now(),
            createdAt: startedAt,
            time: formatLogTime(startedAt),
        });
        nextLogs.unshift(nextLog);
        imageLogIdentityKeys(nextLog).forEach((key) => byKey.set(key, nextLog));
    });
    return dedupeGenerationLogs(nextLogs);
}

function imageLogsFromTask(log: GenerationLog, task: CanvasImageTask): GenerationLog[] {
    const urls = uniqueStrings(task.image_urls || []);
    if (urls.length <= 1) return [imageLogFromTask(log, task)];
    const parentTaskId = task.parent_task_id || task.id;

    return urls.map((url, index) => {
        const stored = task.imageStorage?.find((image) => image?.url === url);
        const nextLog = imageLogFromTask(
            {
                ...log,
                id: index === 0 ? log.id : `${log.id}:${index}`,
            },
            {
                ...task,
                id: index === 0 ? task.id : `${parentTaskId}:${index}`,
                parent_task_id: parentTaskId,
                url,
                image_url: url,
                storageKey: stored?.storageKey,
                bytes: stored?.bytes || 0,
                mimeType: stored?.mimeType || task.mimeType,
            },
        );

        return {
            ...nextLog,
            images: nextLog.images.map((image) => ({
                ...image,
                id: index === 0 ? task.id : `${parentTaskId}:${index}`,
            })),
        };
    });
}

function imageLogFromTask(log: GenerationLog, task: CanvasImageTask): GenerationLog {
    const startedAt = parseImageTaskTime(task.started_at ?? task.startedAt ?? task.created_at ?? task.createdAt) || log.createdAt;
    const durationMs = Date.now() - startedAt;
    if (log.unitPriceCNY === undefined) {
        const cost = resolveImageCost(log.model || task.model || "", log.size || "", log.quality || "", 1, "", imageTaskChannelId(task));
        if (cost) {
            log = { ...log, unitPriceCNY: cost.unitPriceCNY, totalCNY: cost.totalCNY, costCredits: cost.credits, costProvider: cost.provider };
        }
    }
    if (isFailedImageTask(task)) {
        const message = task.error?.message || task.error_detail || "图片生成失败";
        return { ...log, task, status: "失败", durationMs, failCount: 1, errors: [message], errorDetails: [task.error_detail || message], lastPolledAt: Date.now() };
    }
    if (isCompletedImageTask(task)) {
        const url = task.image_url || task.url || "";
        if (!url) {
            return { ...log, task, status: "失败", durationMs, failCount: 1, errors: ["图片生成完成但没有返回图片地址"], errorDetails: [JSON.stringify(task, null, 2)], lastPolledAt: Date.now() };
        }
        const stored = task.imageStorage?.find((image) => image?.url === url);
        const image: GeneratedImage = { id: task.id, dataUrl: url, storageKey: task.storageKey, durationMs, width: stored?.width || task.width || 0, height: stored?.height || task.height || 0, bytes: task.bytes || 0, mimeType: task.mimeType || stored?.mimeType };
        return { ...log, task, status: "成功", durationMs, successCount: 1, failCount: 0, imageCount: 1, images: [image], thumbnails: [url], errors: [], errorDetails: [], lastPolledAt: Date.now() };
    }
    return { ...log, task, durationMs, lastPolledAt: Date.now() };
}

function parseImageTaskTime(value: unknown) {
    if (typeof value === "number") return value > 100000000000 ? value : value * 1000;
    if (typeof value !== "string" || !value.trim()) return 0;
    const numeric = Number(value);
    if (Number.isFinite(numeric)) return numeric > 100000000000 ? numeric : numeric * 1000;
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
}

function errorMessage(error: unknown) {
    return error instanceof Error ? error.message : "生成失败";
}

function errorDetail(error: unknown) {
    if (error instanceof ImageRequestError && error.detail) return error.detail;
    if (error instanceof Error) return error.stack || error.message;
    try {
        return JSON.stringify(error, null, 2);
    } catch {
        return String(error || "生成失败");
    }
}

// 首次建第二个 store 时 IndexedDB 会关闭旧连接，等两个 store 都就绪后再开启读事务。
async function readyImageHistory() {
    await Promise.all([logStore.ready(), categoryStore.ready()]);
}

async function readStoredLogs() {
    if (typeof window === "undefined") return [];
    try {
        await readyImageHistory();
        const values: GenerationLog[] = [];
        await logStore.iterate<GenerationLog, void>((value) => {
            values.push(value);
        });
        const logs = await Promise.all(values.map(normalizeLog));
        return dedupeGenerationLogs(logs);
    } catch {
        return [];
    }
}

async function readStoredCategories() {
    if (typeof window === "undefined") return [];
    try {
        await readyImageHistory();
        const value = await categoryStore.getItem<GenerationCategory[]>(CATEGORY_STORE_KEY);
        return Array.isArray(value) ? value.filter((item) => item.id && item.name).sort((a, b) => a.createdAt - b.createdAt) : [];
    } catch {
        return [];
    }
}

async function replaceStoredImageHistory(logs: GenerationLog[], categories: GenerationCategory[]) {
    if (typeof window === "undefined") return;
    await logStore.clear();
    await Promise.all(logs.map((log) => logStore.setItem(log.id, serializeLog(log))));
    await categoryStore.setItem(CATEGORY_STORE_KEY, categories);
    await deleteUnusedImagePreviews(
        "image-result:",
        new Set(logs.flatMap((log) => log.images.map((image) => `image-result:${image.id}`))),
    );
}

function withWorkflowLogCategories(logs: GenerationLog[], categories: GenerationCategory[]) {
    const byName = new Map(categories.map((category) => [category.name, category]));
    const byId = new Map(categories.map((category) => [category.id, category]));
    let nextCategories = categories;
    let categoriesChanged = false;
    let logsChanged = false;
    const ensureCategory = (name: string, preferredId?: string) => {
        const trimmed = name.trim();
        if (!trimmed) return null;
        const existing = byName.get(trimmed);
        if (existing) return existing;
        const id = preferredId && !byId.has(preferredId) ? preferredId : nanoid();
        const category = { id, name: trimmed, createdAt: Date.now() };
        if (!categoriesChanged) nextCategories = [...categories];
        categoriesChanged = true;
        nextCategories.push(category);
        byName.set(trimmed, category);
        byId.set(id, category);
        return category;
    };
    const nextLogs = logs.map((log) => {
        const workflowName = log.workflowName?.trim();
        if (!workflowName) return log;
        const missingCategoryId = log.categoryIds.find((id) => !byId.has(id));
        const category = ensureCategory(workflowName, missingCategoryId);
        if (!category || log.categoryIds.includes(category.id)) return log;
        logsChanged = true;
        return { ...log, categoryIds: [...log.categoryIds, category.id] };
    });
    return { logs: logsChanged ? nextLogs : logs, categories: categoriesChanged ? nextCategories : categories };
}

function hasInlineImageData(log: Partial<GenerationLog>) {
    return [...(log.images || []), ...(log.references || [])].some((item) => item.dataUrl?.startsWith("data:image/"));
}

function isClientImageTaskId(value?: string) {
    return typeof value === "string" && value.startsWith("client_image_task_");
}

function isLocalOnlyImageLog(log: GenerationLog) {
    if (isClientImageTaskId(log.task?.id) && !log.task?.source && !log.task?.source_id) return true;
    if (log.config.channelMode === "remote" || log.task) return false;
    return log.status !== "成功" || log.images.length > 0;
}

function shouldSyncImageLog(log: GenerationLog) {
    return !isLocalOnlyImageLog(log);
}

function shouldPreserveLocalImageLogDuringRemoteMerge(log: GenerationLog, remoteKeys: Set<string>) {
    if (!isLocalOnlyImageLog(log) && !(log.status === "生成中" && !log.images.length && !log.task)) return false;
    const keys = imageLogIdentityKeys(log);
    return !keys.length || !keys.some((key) => remoteKeys.has(key));
}

async function mergeGenerationLogs(remoteLogs: GenerationLog[], localLogs: GenerationLog[]) {
    const normalizedRemote = await Promise.all(remoteLogs.map(normalizeLog));
    const normalizedLocal = await Promise.all(localLogs.map(normalizeLog));
    const remoteKeys = new Set(normalizedRemote.flatMap(imageLogIdentityKeys));
    const preservedLocal = normalizedLocal.filter((log) => shouldPreserveLocalImageLogDuringRemoteMerge(log, remoteKeys));
    return dedupeGenerationLogs([...normalizedRemote, ...preservedLocal]);
}

function mergeGenerationCategories(remoteCategories: GenerationCategory[], localCategories: GenerationCategory[]) {
    const byId = new Map<string, GenerationCategory>();
    [...remoteCategories, ...localCategories].forEach((category) => {
        if (category.id && category.name) byId.set(category.id, category);
    });
    return [...byId.values()].sort((a, b) => a.createdAt - b.createdAt);
}

async function normalizeLog(log: Partial<GenerationLog>): Promise<GenerationLog> {
    const references = await Promise.all(
        (log.references || []).map(async (item) => ({
            ...item,
            dataUrl: await resolveImageUrl(item.storageKey, item.dataUrl),
        })),
    );
    const images = await Promise.all(
        (log.images || []).map(async (item) => {
            const dataUrl = await resolveImageUrl(item.storageKey, item.dataUrl);
            return { ...item, dataUrl };
        }),
    );
    const visibleImages = images.filter((image) => Boolean(image.dataUrl));
    if (!visibleImages.length && log.status === "成功") {
        const taskImageUrl = log.task?.image_url || log.task?.url || "";
        const dataUrl = await resolveImageUrl(log.task?.storageKey, taskImageUrl);
        if (dataUrl) {
            visibleImages.push({
                id: log.task?.id || log.id || nanoid(),
                dataUrl,
                storageKey: log.task?.storageKey,
                durationMs: log.durationMs || 0,
                width: log.task?.width || 0,
                height: log.task?.height || 0,
                bytes: log.task?.bytes || 0,
                mimeType: log.task?.mimeType,
            });
        }
    }
    await Promise.all(
        visibleImages.map((image) =>
            ensureImagePreview(`image-result:${image.id}`, image.dataUrl, image.storageKey, image.storageKey || image.dataUrl, true),
        ),
    );
    const config = normalizeLogConfig(log);
    return {
        id: log.id || nanoid(),
        createdAt: log.createdAt || Date.now(),
        title: log.title || log.model || "未命名",
        prompt: log.prompt || log.title || "",
        time: log.time || new Date().toLocaleString("zh-CN", { hour12: false }),
        model: log.model || config.imageModel || "",
        config,
        references,
        durationMs: log.durationMs || 0,
        successCount: log.successCount ?? log.imageCount ?? 0,
        failCount: log.failCount || 0,
        imageCount: log.imageCount || log.successCount || 0,
        size: log.size || config.size || "",
        quality: log.quality || config.quality || "",
        unitPriceCNY: log.unitPriceCNY,
        totalCNY: log.totalCNY,
        costCredits: log.costCredits,
        costProvider: log.costProvider,
        status: log.status || "成功",
        images: visibleImages,
        thumbnails: visibleImages.map((image) => image.dataUrl),
        errors: log.errors || [],
        errorDetails: log.errorDetails || [],
        categoryIds: Array.isArray(log.categoryIds) ? log.categoryIds : [],
        workflowId: log.workflowId,
        workflowName: log.workflowName,
        workflowInputs: log.workflowInputs,
        workflowTaskId: log.workflowTaskId,
        providerWorkflowRef: log.providerWorkflowRef,
        task: log.task,
        lastPolledAt: log.lastPolledAt,
    };
}

function serializeLog(log: GenerationLog): GenerationLog {
    return {
        ...log,
        references: log.references.map((item) => ({ ...item, dataUrl: persistableImageUrl(item.dataUrl, item.storageKey) })),
        images: log.images.map((image) => ({ ...image, dataUrl: persistableImageUrl(image.dataUrl, image.storageKey) })),
        thumbnails: log.images.map((image) => persistableImageUrl(image.dataUrl, image.storageKey)),
    };
}

function persistableImageUrl(dataUrl?: string, storageKey?: string) {
    if (storageKey) return "";
    if (!dataUrl?.startsWith("data:image/")) return dataUrl || "";
    return "";
}

function normalizeLogConfig(log: Partial<GenerationLog>): GenerationLogConfig {
    const taskChannelId = imageTaskChannelId(log.task);
    return {
        channelMode: log.config?.channelMode || "local",
        model: log.config?.model || log.model || "",
        imageModel: log.config?.imageModel || log.model || "",
        activeChannelId: taskChannelId || log.config?.activeChannelId || log.config?.imageChannelId || "",
        imageChannelId: taskChannelId || log.config?.imageChannelId || log.config?.activeChannelId || "",
        quality: log.config?.quality || log.quality || "",
        imageOutputFormat: log.config?.imageOutputFormat || "",
        size: log.config?.size || log.size || "",
        count: log.config?.count || String(log.imageCount || log.successCount || 1),
        apiMode: log.config?.apiMode || "images",
        streamImages: typeof log.config?.streamImages === "string" ? log.config.streamImages : log.config?.streamImages ? "1" : "",
        streamPartialImages: typeof log.config?.streamPartialImages === "string" ? log.config.streamPartialImages : "1",
        responseFormatB64Json: typeof log.config?.responseFormatB64Json === "string" ? log.config.responseFormatB64Json : log.config?.responseFormatB64Json === false ? "" : "1",
        codexCli: typeof log.config?.codexCli === "string" ? log.config.codexCli : log.config?.codexCli ? "1" : "",
    };
}

function imageTaskChannelId(task?: CanvasImageTask | null) {
    return task?.userChannelId || task?.channelId || "";
}

function resolveImageChannelId(config: AiConfig, model: string, ...preferredIds: Array<string | undefined>) {
    const channels = config.channelMode === "remote"
        ? config.publicChannels.map((channel) => ({ id: channel.id || "", models: channel.models || [] }))
        : normalizeLocalChannels(config).map((channel) => ({ id: channel.id, models: channel.models }));
    for (const id of preferredIds) {
        const channelId = (id || "").trim();
        if (channelId && channels.some((channel) => channel.id === channelId && channel.models.includes(model))) return channelId;
    }
    return channels.find((channel) => channel.models.includes(model))?.id || "";
}

function buildGenerationLogConfig(config: AiConfig): GenerationLogConfig {
    return {
        channelMode: config.channelMode,
        model: config.model,
        imageModel: config.imageModel,
        activeChannelId: config.imageChannelId || config.activeChannelId,
        imageChannelId: config.imageChannelId,
        quality: config.quality,
        imageOutputFormat: config.imageOutputFormat || "",
        size: config.size,
        count: config.count,
        apiMode: config.apiMode,
        streamImages: config.streamImages,
        streamPartialImages: config.streamPartialImages,
        responseFormatB64Json: config.responseFormatB64Json,
        codexCli: config.codexCli,
    };
}

function buildLog({
    id,
    prompt,
    model,
    config,
    references,
    durationMs,
    successCount,
    failCount,
    status,
    images,
    errors,
    errorDetails,
    categoryIds,
    workflowId,
    workflowName,
    workflowInputs,
    providerWorkflowRef,
    task,
    lastPolledAt,
    createdAt,
    time,
}: {
    id?: string;
    prompt: string;
    model: string;
    config: GenerationLogConfig;
    references: ReferenceImage[];
    durationMs: number;
    successCount: number;
    failCount: number;
    status: GenerationLog["status"];
    images: GeneratedImage[];
    errors: string[];
    errorDetails?: string[];
    categoryIds?: string[];
    workflowId?: string;
    workflowName?: string;
    workflowInputs?: Record<string, unknown>;
    providerWorkflowRef?: WorkflowRef;
    task?: CanvasImageTask;
    lastPolledAt?: number;
    createdAt?: number;
    time?: string;
}): GenerationLog {
    const logConfig = config;
    const logCreatedAt = createdAt || Date.now();
    const cost = successCount > 0 ? resolveImageCost(model, logConfig.size || "", logConfig.quality || "", successCount, "", imageTaskChannelId(task)) : null;
    return {
        id: id || nanoid(),
        createdAt: logCreatedAt,
        title: prompt.slice(0, 12) || "未命名",
        prompt,
        time: time || formatLogTime(logCreatedAt),
        model,
        config: logConfig,
        references,
        durationMs,
        successCount,
        failCount,
        imageCount: status === "生成中" ? 0 : successCount + failCount,
        size: logConfig.size,
        quality: logConfig.quality,
        unitPriceCNY: cost?.unitPriceCNY,
        totalCNY: cost?.totalCNY,
        costCredits: cost?.credits,
        costProvider: cost?.provider,
        status,
        images,
        thumbnails: images.map((image) => image.dataUrl),
        errors,
        errorDetails,
        categoryIds: categoryIds || [],
        workflowId,
        workflowName,
        workflowInputs,
        providerWorkflowRef,
        task,
        lastPolledAt,
    };
}

function formatLogTime(value: number) {
    return new Date(value).toLocaleString("zh-CN", { hour12: false });
}

















