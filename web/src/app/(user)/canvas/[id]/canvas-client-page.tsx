"use client";

import { memo, startTransition, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement } from "react";
import type { ChangeEvent as ReactChangeEvent, DragEvent as ReactDragEvent, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from "react";
import dynamic from "next/dynamic";
import { useParams, useRouter } from "next/navigation";
import { flushSync } from "react-dom";
import { ChevronLeft, ChevronRight, Download, Globe2, History, Home, ImageIcon, Images, Layers3, List, Maximize, Menu, Music2, Pause, Play, Plus, Redo2, Settings2, Sparkles, Trash2, Undo2, Upload, Video, Volume2, VolumeX, X } from "lucide-react";
import { saveAs } from "file-saver";

import { stopCanvasTask } from "@/services/api/canvas-tasks";
import { batchCanvasImageTaskStatus, buildLayerDecompositionPrompt, createCanvasImageTask, desktopOriginal, pollCanvasImageTaskStatus, requestImageQuestion, type CanvasImageTask } from "@/services/api/image";
import { createCanvasAudioTask, pollCanvasAudioTaskStatus, type CanvasAudioTask } from "@/services/api/audio";
import { createVideoGenerationTask, pollVideoGenerationTaskStatus, VIDEO_POLL_INTERVAL_MS, type VideoResponse } from "@/services/api/video";
import { isUCloudAudioConfig } from "@/services/api/ucloud";
import { comfyOutputStorageKey, getWorkflowTask, submitWorkflowTask, workflowMediaSource, type WorkflowGenerationTask } from "@/services/api/workflow-generation";
import type { WorkflowRef, WorkflowSummary } from "@/lib/workflow-channel";
import { workflowSummaryFromEntry } from "@/lib/workflow-channel";
import { isWorkflowProtocol } from "@/lib/model-channel";
import { readWorkflowChannel } from "@/services/workflow-channel-storage";
import { channelProtocolForConfig, defaultConfig, type AiConfig, useConfigStore, useEffectiveConfig } from "@/stores/use-config-store";
import { canvasDesignerImageConfig, canvasModelConfig, toolbarModelTarget } from "../utils/canvas-model-selection";
import { collectImageStorageKeys, deleteImagePreviews, deleteStoredImages, deleteUnusedImagePreviews, ensureImagePreview, downloadGeneratedImage, getProxyUrl, preloadImagePreviews, preloadLocalImages, resolveImageUrl, setImageBlob, uploadImage, uploadRemoteImageToServer, type UploadedImage } from "@/services/image-storage";
import { uploadAnonymousTemporaryFile } from "@/services/anonymous-storage";
import { storeCanvasInspiration } from "@/services/image-storage";
import { downloadRemoteMedia, readVideoMeta, resolveMediaUrl, uploadMediaFile, uploadRemoteMediaToServer, type UploadedFile } from "@/services/file-storage";
import { nanoid } from "nanoid";
import { clearedImageOrigin, clipboardSourceUrl, getDataUrlByteSize, matchesImageImport, MAX_IMPORTED_IMAGE_BYTES, readImageMeta, safeWebUrl, webSource } from "@/lib/image-utils";
import { canvasThemes, DEFAULT_CANVAS_BACKGROUND, type CanvasBackgroundMode } from "@/lib/canvas-theme";
import { UserStatusActions } from "@/components/layout/user-status-actions";
import { isAPIMartKlingV3Config, isKIEKlingV3Config, kieKlingOmniVariant } from "@/components/video-settings-panel";
import { useAssetStore } from "@/stores/use-asset-store";
import { useUserStore } from "@/stores/use-user-store";
import { useThemeStore } from "@/stores/use-theme-store";
import { buildRegionReference, canvasImageFile, cropDataUrl, layoutCollage, layoutImage, maxCollageImages, splitDataUrl, upscaleDataUrl, visibleCanvasImage, type ImageLayout } from "../utils/canvas-image-data";
import { fitNodeSize, nodeSizeFromRatio } from "../utils/canvas-node-size";
import { captureVideoFrame, type VideoFramePosition } from "../utils/canvas-video-frame";
import { PANORAMA_IMAGE_SIZE, PANORAMA_NODE_SIZE, buildPanoramaPrompt, isCanvasImageNodeType, isPanoramaNodeType } from "../utils/canvas-panorama";
import { applyCameraPrompt } from "../utils/canvas-camera";
import { GROUP_PADDING, arrangeCanvasNodes, findContainingGroupId, findGroupDropTarget, getNodeBounds, placeImageResults, snapNodesIntoGroup } from "../utils/canvas-group";
import { canvasVisibleNodeIds, wheelDeltaPixels } from "../utils/canvas-viewport";
import { isProgressOnlyUpdate } from "../utils/canvas-history";
import { needsArchiveRepair, replaceArchivedImages } from "../utils/canvas-archive-repair";
import {
    calculateCanvasAlignment,
    createCanvasAlignmentContext,
    type CanvasAlignmentContext,
    type CanvasAlignmentGuides,
} from "../utils/canvas-alignment";
import { App, Button, Dropdown, Modal, Slider } from "antd";
import { isCogVideoX3Model, modelKey, SEEDANCE_25_FLASH, supportsVideoFrameReferences } from "@/lib/video-model-capabilities";
import { isMimoVoiceCloneModel } from "@/lib/mimo-tts";
import { isAutoDLConfig } from "@/lib/autodl";
import { isGlmTtsModel } from "@/lib/audio-generation";
import { isGrok2APITtsConfig } from "@/lib/grok-tts";
import { isGeminiConfig, isGeminiTtsModel } from "@/lib/gemini";
import { isMiniMaxTtsConfig } from "@/lib/minimax-tts";
import { DESKTOP_LAYERS, KIE_RECRAFT_UPSCALE_MODEL, isKIESeedreamLayerDecompositionModel, isLayerDecompositionModel, isNanoBanana3Model } from "@/lib/kie-models";
import { IMAGE_MASK_EDIT_PROMPT_PREFIX, hasStrongLocalEditIntent } from "@/lib/image-reference-prompt";
import { NODE_DEFAULT_SIZE, getNodeSpec } from "../constants";
import { ActiveConnectionPath, ConnectionPath } from "../components/canvas-connections";
import { CanvasConfigComposer, CONFIG_REFERENCE_PATTERN } from "../components/canvas-config-composer";
import { CanvasConfigNodePanel } from "../components/canvas-config-node-panel";
import { CanvasDirector } from "../components/canvas-director";
import { CanvasImageSettingsPopover } from "../components/canvas-image-settings-popover";
import { CanvasDirectorNodePanel } from "../components/canvas-director-node-panel";
import { CanvasAssistantPanel } from "../components/canvas-assistant-panel";
import { clampOverlayStart, useOverlaySize } from "../utils/canvas-overlay";
import { CanvasNodeContextMenu, type CanvasMenuAction, type ImageMenuAction } from "../components/canvas-context-menu";
import CanvasVideoSequenceDialog, { type CanvasVideoSequenceItem } from "../components/canvas-video-sequence-dialog";
import CanvasVideoBatchDialog, { type VideoBatchSource } from "../components/canvas-video-batch-dialog";
import CanvasVideoTrimDialog from "../components/canvas-video-trim-dialog";
import { trimVideoToMp4 } from "../utils/canvas-video-export";
import type { CanvasImageAngleParams, ProductShot } from "../components/canvas-node-angle-dialog";
import { CanvasNodeCropDialog, type CanvasImageCropRect } from "../components/canvas-node-crop-dialog";
import { CanvasNodeMaskEditDialog, type CanvasImageMaskEditPayload } from "../components/canvas-node-mask-edit-dialog";
import { CanvasPixelEditorDialog, type PixelEditorConfirmPayload } from "../components/canvas-pixel-editor-dialog";
import { CanvasLocalWorkflowDialog } from "../components/canvas-local-workflow-dialog";
import { CanvasNodeLayoutDialog, type CanvasLayoutParams } from "../components/canvas-layout-dialog";
import { CanvasNodeSplitDialog, type CanvasImageSplitParams } from "../components/canvas-node-split-dialog";
import { CanvasNodeUpscaleDialog, type CanvasImageUpscaleParams } from "../components/canvas-node-upscale-dialog";
import { buildNodeChatMessages, buildNodeGenerationContext, hydrateNodeGenerationContext, resourceNodesToGenerationInputs, type NodeGenerationContext, type NodeGenerationInput } from "../components/canvas-node-generation";
import { CanvasLayerPanel } from "../components/canvas-layer-panel";
import { CanvasSelectionBox } from "../components/canvas-selection-box";
import { CanvasNodeHoverToolbar, CanvasNodeInfoModal } from "../components/canvas-node-hover-toolbar";
import { InfiniteCanvas } from "../components/infinite-canvas";
import { Minimap } from "../components/canvas-mini-map";
import { CanvasNode } from "../components/canvas-node";
import { CanvasModelPicker, CanvasNodePromptPanel, type CanvasNodeGenerationMode, type CanvasVideoFrameOption } from "../components/canvas-node-prompt-panel";
import { CanvasNodeReferenceBar } from "../components/canvas-node-reference-bar";
import type { CanvasVideoResourceOption } from "../components/canvas-video-settings-popover";
import { CanvasToolbar } from "../components/canvas-toolbar";
import { AssetPickerModal, InspirationModal, useInspirationReceiver, type Inspiration, type AssetPickerTab } from "../components/asset-picker-modal";
import { CanvasZoomControls } from "../components/canvas-zoom-controls";
import { CanvasHistoryModal } from "../components/canvas-history-modal";
import { CanvasDeleteProjectsDialog } from "../components/canvas-delete-projects-dialog";
import { CANVAS_ASSET_DRAG_TYPE, CanvasSidePanel } from "../components/canvas-side-panel";
import { currentRetry } from "../utils/canvas-works";
import { DEFAULT_CANVAS_AGENT_PANEL, DEFAULT_CANVAS_SIDE_PANEL, canvasProjectCount, ensureCanvasLibrary, useCanvasStore, type CanvasProject } from "../stores/use-canvas-store";
import { useCanvasStageStore } from "../stores/use-canvas-stage-store";
import { usePixelEditorStore, type PixelEditorImage } from "../stores/use-pixel-editor-store";
import { useCanvasChatStore } from "../stores/use-canvas-chat-store";
import { useCanvasUiStore } from "../stores/use-canvas-ui-store";
import { markGuideStep, useCanvasGuide, useCanvasPreference } from "../stores/use-canvas-guide";
import { assistantReferenceContentFromNode, availableCanvasReferences, buildAllCanvasResourceReferences, buildInputResourceNodesByNodeId, getConnectedConfigResourceNodes, getContextResourceNodes, isCanvasReferenceNode, setNodeReferenceOrder } from "../utils/canvas-resource-references";
import { getMediaReferencePanel, mediaPromptReferences, preservePromptReferences, promptIssue } from "../utils/canvas-visual-prompt";
import { buildCanvasNodeLayers, canvasLayerPreviewKey, moveCanvasNodeLayer, toggleCanvasNodeLayer } from "../utils/canvas-layers";
import { buildCanvasAgentContext, canvasAgentBounds, canvasAgentView, canvasAgentWindow } from "../agent/canvas-agent-context";
import { canvasConnectionCreatesCycle, canvasConnectionTypeError, type CanvasAgentAction, type CanvasAgentToolResult } from "../agent/canvas-agent-tools";
import { agentActionToLog } from "../utils/canvas-action-log";
import { isReviewImage, traceCanvasSkill } from "../utils/canvas-skill-review";
import { CanvasSkillReview, type SkillReview } from "../components/canvas-skill-review";
import {
    CanvasNodeType,
    type CanvasAgentConfig,
    type CanvasAgentState,
    type CanvasAssistantImage,
    type CanvasAssistantReference,
    type CanvasAssistantSession,
    type CanvasConnection,
    type CanvasDirectorCapture,
    type CanvasDirectorPanorama,
    type CanvasDirectorVideo,
    type CanvasImageGenerationType,
    type CanvasNodeData,
    type CanvasNodeLayer,
    type CanvasNodeMetadata,
    type CanvasPendingAgentRequest,
    type ConnectionHandle,
    type ContextMenuState,
    type InsertAssetPayload,
    type Position,
    type SelectionBox,
} from "../types";
import type { ReferenceImage } from "@/types/image";
import type { ReferenceAudio, ReferenceVideo } from "@/types/media";
import type { CompareImage } from "../components/canvas-image-compare-dialog";

const CanvasPanoramaViewer = dynamic(() => import("../components/canvas-panorama-viewer"), { ssr: false, loading: () => null });
const CanvasImageCompareDialog = dynamic(() => import("../components/canvas-image-compare-dialog"), { ssr: false, loading: () => null });
const CanvasPoseStudio = dynamic(() => import("../components/canvas-pose-studio"), { ssr: false, loading: () => null });

type CanvasClipboard = {
    token: string;
    nodes: CanvasNodeData[];
    connections: CanvasConnection[];
};

type PendingConnectionCreate = {
    connection: ConnectionHandle;
    position: Position;
};

type ConnectionDropTarget = {
    nodeId: string | null;
    isNearNode: boolean;
};

type PendingPanoramaImport = {
    image: UploadedImage;
    title: string;
    position: Position;
};

type CanvasTaskMediaSize = { mediaSize?: { content: string; width: number; height: number } };
type CanvasNodeTaskRun = CanvasTaskMediaSize & { id: string; controller: AbortController; submission?: Promise<CanvasImageTask | CanvasAudioTask | VideoResponse>; task?: (CanvasImageTask | CanvasAudioTask | VideoResponse) & CanvasTaskMediaSize; backend?: CanvasNodeMetadata["taskBackend"]; stopping?: boolean; preparing?: symbol; generation?: symbol };

type CanvasHistoryEntry = Pick<CanvasClipboard, "nodes" | "connections"> & {
    backgroundMode: CanvasBackgroundMode;
    showImageInfo: boolean;
};

const CANVAS_CLIPBOARD_TYPE = "application/x-infinite-canvas-nodes";
const EMPTY_BATCH_METADATA = {
    isBatchRoot: undefined,
    batchRootId: undefined,
    batchChildIds: undefined,
    primaryImageId: undefined,
    imageBatchExpanded: undefined,
    batchUsesReferenceImages: undefined,
};
const VIDEO_NODE_MAX_WIDTH = 420;
const VIDEO_NODE_MAX_HEIGHT = 420;
const CONNECTION_HANDLE_HIT_RADIUS = 40;
const CONNECTION_NODE_HIT_PADDING = 32;
const NODE_STATUS_LOADING = "loading" as const;
const NODE_STATUS_SUCCESS = "success" as const;
const NODE_STATUS_ERROR = "error" as const;
// 上游链接是临时的，结果靠服务端归档兜底；归档是异步的，完成后这段时间内隔一会儿重拉一次任务换地址。
const ARCHIVE_REPAIR_WINDOW_MS = 15 * 60 * 1000;
const ARCHIVE_REPAIR_INTERVAL_MS = 30 * 1000;
// 每轮最多重拉几个，外链节点多时分散到后面的轮次，避免打开画布瞬间一堆请求。
const ARCHIVE_REPAIR_BATCH = 5;
const AGENT_PRIMARY_SCRIPT_NODE_SIZE = { width: 550, height: 600 };
const VIDEO_PREVIEW_CONTROL_CLASS = "flex size-9 items-center justify-center rounded-lg text-white transition-colors hover:bg-white/10";
const IMAGE_PROMPT_REVERSE_PRESET = `请根据参考图片反推一段适合用于 AI 生图的提示词。

要求：
1. 只输出提示词正文，不要解释。
2. 覆盖主体、构图、风格、光线、色彩、材质、镜头和氛围。
3. 尽量写成可直接用于生图模型的完整提示词。`;

function formatPreviewTime(value: number) {
    if (!Number.isFinite(value)) return "0:00";
    const seconds = Math.floor(value);
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const rest = String(seconds % 60).padStart(2, "0");
    return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}` : `${minutes}:${rest}`;
}

function readWebTransfer(data: DataTransfer, drop: boolean) {
    const text = data.getData("text/plain").trim();
    const links = data.getData("text/uri-list").split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith("#"));
    const html = data.getData("text/html");
    const fragment = document.createElement("template");
    fragment.innerHTML = html;
    const image = drop ? fragment.content.querySelector("img[src]") : null;
    const link = links[0] || (/^[a-z][\w+.-]*:\/\//i.test(text) && (!/\s/.test(text) || /\nhttps?:\/\//i.test(text)) ? text : "");
    const url = safeWebUrl(link);
    if (links.length > 1 || (link && !url)) return null;
    const origin = clipboardSourceUrl(html);
    const src = image?.getAttribute("src");
    const imageUrl = src ? safeWebUrl(src) : drop && url && /\.(png|jpe?g|webp|gif|avif|bmp)$/i.test(new URL(url).pathname) ? url : undefined;
    if (image && !imageUrl) return null;
    if (imageUrl) {
        const page = origin !== imageUrl ? origin : undefined;
        return { sourceUrl: page, sourceImageUrl: imageUrl, content: image?.getAttribute("alt")?.trim().slice(0, 64) || new URL(imageUrl).hostname };
    }
    const anchor = fragment.content.querySelector("a[href]");
    const href = anchor && (!text || anchor.textContent?.trim() === text) ? safeWebUrl(anchor.getAttribute("href")) : undefined;
    const sourceUrl = url || href || origin;
    const content = sourceUrl && text && text !== link && text !== sourceUrl ? `${text}\n来源：${sourceUrl}` : link || text || sourceUrl || "";
    return { sourceUrl, sourceImageUrl: undefined, content };
}

function sameCenter(node: CanvasNodeData, position: Position) {
    return Math.abs(node.position.x + node.width / 2 - position.x) < 0.5 && Math.abs(node.position.y + node.height / 2 - position.y) < 0.5;
}

function sameKeysExcept(a: object, b: object, ignore: string) {
    const ra = a as Record<string, unknown>, rb = b as Record<string, unknown>;
    const keysA = Object.keys(ra).filter((k) => k !== ignore);
    if (keysA.length !== Object.keys(rb).filter((k) => k !== ignore).length) return false;
    return keysA.every((k) => Object.prototype.hasOwnProperty.call(rb, k) && ra[k] === rb[k]);
}

function createCanvasNode(type: CanvasNodeType, position: Position, metadata?: CanvasNodeMetadata, nodeId?: string): CanvasNodeData {
    const spec = getNodeSpec(type);
    const defaults = type === CanvasNodeType.Image || type === CanvasNodeType.Video ? useCanvasUiStore.getState().generationDefaults[type] : undefined;
    const initialSize = defaults?.size || (type === CanvasNodeType.Image ? defaultConfig.size : undefined);
    const id = nodeId || `${type}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    const node: CanvasNodeData = {
        id,
        type,
        title: spec.title,
        position: {
            x: position.x - spec.width / 2,
            y: position.y - spec.height / 2,
        },
        width: spec.width,
        height: spec.height,
        metadata: { ...spec.metadata, ...defaults, ...metadata },
    };
    return initialSize && metadata?.size === undefined ? applyNodeConfigPatch(node, { size: initialSize }) : node;
}

function canConvertVideoDraft(node: CanvasNodeData) {
    const metadata = node.metadata;
    return node.type === CanvasNodeType.Video && Boolean(metadata?.videoDraft && metadata.videoDraftTaskId) && metadata?.status === NODE_STATUS_SUCCESS && !SEEDANCE_25_FLASH.test(modelKey(metadata.model || ""));
}

export default function CanvasPage() {
    const params = useParams<{ id: string }>();
    const userId = useUserStore(state => state.user?.id);

    return <InfiniteCanvasPage key={`${userId}:${params.id}`} projectId={params.id} />;
}

function CanvasRefreshShell() {
    return (
        <main className="relative h-full min-h-0 overflow-hidden bg-background text-foreground">
            <div
                className="absolute inset-0 opacity-60"
                style={{
                    backgroundImage: "radial-gradient(circle, var(--border) 1px, transparent 1px)",
                    backgroundSize: "28px 28px",
                }}
            />

            <div className="absolute bottom-5 left-1/2 z-50 flex h-14 -translate-x-1/2 items-center gap-1 rounded-xl border px-2 shadow-lg backdrop-blur" style={{ background: "var(--background)", borderColor: "var(--border)" }} aria-hidden="true">
                {Array.from({ length: 7 }).map((_, index) => (
                    <div key={index} className="size-8 rounded-md bg-current opacity-10" />
                ))}
            </div>

            <div className="absolute bottom-24 left-6 z-50 h-40 w-[240px] rounded-lg border shadow-2xl backdrop-blur-sm" style={{ background: "var(--background)", borderColor: "var(--border)" }} aria-hidden="true">
                <div className="absolute left-7 top-7 h-5 w-12 rounded-sm bg-current opacity-10" />
                <div className="absolute left-28 top-16 h-6 w-16 rounded-sm bg-current opacity-10" />
                <div className="absolute bottom-7 left-16 h-8 w-20 rounded-sm bg-current opacity-10" />
                <div className="absolute inset-5 rounded border border-current opacity-15" />
            </div>

            <div className="absolute bottom-5 left-5 z-50 flex h-14 w-[260px] items-center gap-2 rounded-xl border px-2 shadow-lg backdrop-blur" style={{ background: "var(--background)", borderColor: "var(--border)" }} aria-hidden="true">
                <div className="size-8 rounded-md bg-current opacity-10" />
                <div className="size-8 rounded-md bg-current opacity-10" />
                <div className="h-1 flex-1 rounded-full bg-current opacity-10" />
                <div className="h-4 w-10 rounded bg-current opacity-10" />
                <div className="size-8 rounded-md bg-current opacity-10" />
            </div>
        </main>
    );
}

async function resolveCanvasWorkflowSummary(workflow: WorkflowRef): Promise<{ summary?: WorkflowSummary; protocol?: string }> {
    if (workflow.scope === "system") {
        const channel = (useConfigStore.getState().publicSettings?.modelChannel.channels || []).find((item) => item.id === workflow.channelId);
        const summary = channel?.workflows?.find((item) => item.workflowId === workflow.workflowId && (item.kind || "workflow") === workflow.kind);
        return { summary, protocol: channel?.protocol };
    }
    const channel = useConfigStore.getState().config.localChannels.find((item) => item.id === workflow.channelId && isWorkflowProtocol(item.protocol));
    if (!channel || !isWorkflowProtocol(channel.protocol)) return {};
    const accountId = useUserStore.getState().user?.id || "guest";
    const entries = await readWorkflowChannel(accountId, channel.protocol, channel.id).catch(() => []);
    const entry = entries.find((item) => item.workflowId === workflow.workflowId && item.kind === workflow.kind);
    // 本地 IndexedDB 被清空或尚未同步时退回账号里的摘要直接跑，服务端仍按 workflowRef 解析完整配置，不误报已停用。
    const fallback = channel.workflowSummaries?.find((item) => item.workflowId === workflow.workflowId && item.kind === workflow.kind);
    return { summary: entry ? workflowSummaryFromEntry(entry) : fallback, protocol: channel.protocol };
}

function ConnectionCreateMenu({ pending, sourceNode, onCreate, onRunLocalWorkflow, onClose }: { pending: PendingConnectionCreate; sourceNode: CanvasNodeData | null; onCreate: (type: CanvasNodeType) => void; onRunLocalWorkflow: (workflow: WorkflowRef) => void; onClose: () => void }) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const comfyChannel = useConfigStore((state) => state.publicSettings?.modelChannel.channels.find((channel) => channel.protocol === "comfyui"));
    const localWorkflows = sourceNode && pending.connection.handleType === "source" ? (comfyChannel?.workflows || [])
        .filter((entry) => entry.enabled && entry.provider === "comfyui" && entry.capability === "image")
        .sort((first, second) => (first.sortOrder || 0) - (second.sortOrder || 0) || (first.shortName || first.title || first.workflowId).localeCompare(second.shortName || second.title || second.workflowId, "zh")) : [];
    return (
        <div
            className="absolute z-[120] w-[300px] rounded-[18px] border p-3 shadow-2xl backdrop-blur"
            data-connection-create-menu
            style={{ left: pending.position.x, top: pending.position.y, background: theme.node.panel, borderColor: theme.node.stroke, color: theme.node.text }}
            onMouseDown={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
        >
            <div className="mb-2 flex items-center justify-between px-1">
                <span className="text-sm font-medium" style={{ color: theme.node.muted }}>
                    {pending.connection.handleType === "target" ? "添加上游参考" : "引用该节点生成"}
                </span>
                <button type="button" className="grid size-7 place-items-center rounded-lg text-base opacity-55 transition hover:bg-white/10 hover:opacity-100" onClick={onClose} aria-label="关闭">
                    ×
                </button>
            </div>
            <div className="grid gap-1">
                <ConnectionCreateOption theme={theme} icon={<List className="size-5" />} title="文本生成" description="脚本、广告词、品牌文案" onClick={() => onCreate(CanvasNodeType.Text)} />
                <ConnectionCreateOption theme={theme} icon={<ImageIcon className="size-5" />} title="图片生成" onClick={() => onCreate(CanvasNodeType.Image)} />
                <ConnectionCreateOption theme={theme} icon={<Video className="size-5" />} title="视频生成" onClick={() => onCreate(CanvasNodeType.Video)} />
                <ConnectionCreateOption theme={theme} icon={<Music2 className="size-5" />} title="音频参考" onClick={() => onCreate(CanvasNodeType.Audio)} />
                <ConnectionCreateOption theme={theme} icon={<Globe2 className="size-5" />} title="全景图" description="文生全景、图生全景" onClick={() => onCreate(CanvasNodeType.Panorama)} />
                <ConnectionCreateOption theme={theme} icon={<Layers3 className="size-5" />} title="3D 导演台" description="3D场景、角色、机位" onClick={() => onCreate(CanvasNodeType.Director)} />
                {pending.connection.handleType === "source" && <ConnectionCreateOption theme={theme} icon={<Settings2 className="size-5" />} title="配置节点" description="模型、尺寸、数量和输入顺序" onClick={() => onCreate(CanvasNodeType.Config)} />}
                {localWorkflows.length > 0 ? (
                    <>
                        <div className="mb-1 mt-3 flex items-center gap-1 px-1 text-sm font-medium" style={{ color: theme.node.muted }}>
                            <Sparkles className="size-3.5" />AI本地模型（快）
                        </div>
                        <div className="thin-scrollbar grid max-h-[200px] gap-0.5 overflow-y-auto">
                            {localWorkflows.map((entry) => (
                                <button
                                    key={`${entry.kind}:${entry.workflowId}`}
                                    type="button"
                                    title={entry.title || entry.workflowId}
                                    className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-lg px-2 text-left text-sm transition"
                                    style={{ color: theme.node.text }}
                                    onMouseEnter={(event) => (event.currentTarget.style.background = theme.node.fill)}
                                    onMouseLeave={(event) => (event.currentTarget.style.background = "transparent")}
                                    onClick={() => onRunLocalWorkflow({ scope: "system", channelId: comfyChannel?.id || "comfyui", kind: entry.kind || "workflow", workflowId: entry.workflowId })}
                                >
                                    <Sparkles className="size-3.5 shrink-0" style={{ color: theme.toolbar.localAccent }} />
                                    <span className="truncate">{entry.shortName || entry.title || entry.workflowId}</span>
                                </button>
                            ))}
                        </div>
                    </>
                ) : null}
            </div>
        </div>
    );
}

function ConnectionCreateOption({ theme, icon, title, description, onClick }: { theme: (typeof canvasThemes)[keyof typeof canvasThemes]; icon: React.ReactNode; title: string; description?: string; onClick?: () => void }) {
    return (
        <button type="button" className="flex h-16 w-full cursor-pointer items-center gap-3 rounded-2xl px-3 text-left transition" style={{ color: theme.node.text }} onClick={onClick} onMouseEnter={(event) => (event.currentTarget.style.background = theme.node.fill)} onMouseLeave={(event) => (event.currentTarget.style.background = "transparent")}>
            <span className="grid size-11 shrink-0 place-items-center rounded-xl" style={{ background: theme.node.fill, color: theme.node.muted }}>
                {icon}
            </span>
            <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2 text-base font-semibold leading-5">{title}</span>
                {description ? <span className="mt-1 block truncate text-sm" style={{ color: theme.node.muted }}>{description}</span> : null}
            </span>
        </button>
    );
}

function NodeCreateMenu({
    position,
    canvasSize,
    onCreate,
    onUpload,
    onOpenAssetLibrary,
    onClose,
}: {
    position: Position;
    canvasSize: { width: number; height: number };
    onCreate: (type: CanvasNodeType) => void;
    onUpload: () => void;
    onOpenAssetLibrary: () => void;
    onClose: () => void;
}) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const { ref: menuRef, size } = useOverlaySize<HTMLDivElement>();
    const k = useCanvasStageStore((state) => state.viewport.k);
    const { x, y } = useCanvasStageStore.getState().viewport;
    const left = (clampOverlayStart(position.x * k + x, size.width * 0.9, canvasSize.width) - x) / k;
    const top = (clampOverlayStart(position.y * k + y, size.height * 0.9, canvasSize.height) - y) / k;

    useEffect(() => {
        const handlePointerDown = (event: PointerEvent) => {
            if (menuRef.current && !menuRef.current.contains(event.target as Node)) onClose();
        };
        document.addEventListener("pointerdown", handlePointerDown, true);
        return () => document.removeEventListener("pointerdown", handlePointerDown, true);
    }, [onClose]);

    return (
        <div ref={menuRef} className="absolute z-[120] max-h-[100dvh] w-[300px] overflow-y-auto rounded-[18px] border p-3 shadow-2xl backdrop-blur" data-canvas-no-zoom style={{ left, top, transform: `scale(${0.9 / k})`, transformOrigin: "top left", background: theme.node.panel, borderColor: theme.node.stroke, color: theme.node.text }} onPointerDown={(event) => event.stopPropagation()}>
            <div className="mb-2 flex items-center justify-between px-1">
                <span className="text-sm font-medium" style={{ color: theme.node.muted }}>添加节点</span>
                <button type="button" className="grid size-7 place-items-center rounded-lg opacity-55 transition hover:opacity-100" onClick={onClose} aria-label="关闭">×</button>
            </div>
            <div className="grid gap-1">
                <ConnectionCreateOption theme={theme} icon={<List className="size-5" />} title="文本生成" description="脚本、广告词、品牌文案" onClick={() => onCreate(CanvasNodeType.Text)} />
                <ConnectionCreateOption theme={theme} icon={<ImageIcon className="size-5" />} title="图片生成" onClick={() => onCreate(CanvasNodeType.Image)} />
                <ConnectionCreateOption theme={theme} icon={<Video className="size-5" />} title="视频生成" onClick={() => onCreate(CanvasNodeType.Video)} />
                <ConnectionCreateOption theme={theme} icon={<Music2 className="size-5" />} title="音频参考" onClick={() => onCreate(CanvasNodeType.Audio)} />
                <ConnectionCreateOption theme={theme} icon={<Globe2 className="size-5" />} title="全景图" description="文生全景、图生全景" onClick={() => onCreate(CanvasNodeType.Panorama)} />
                <ConnectionCreateOption theme={theme} icon={<Layers3 className="size-5" />} title="3D 导演台" description="3D场景、角色、机位" onClick={() => onCreate(CanvasNodeType.Director)} />
                <ConnectionCreateOption theme={theme} icon={<Settings2 className="size-5" />} title="配置节点" description="模型、尺寸、数量和输入顺序" onClick={() => onCreate(CanvasNodeType.Config)} />
                <div className="mb-2 mt-3 flex items-center justify-between px-1">
                    <span className="text-sm font-medium" style={{ color: theme.node.muted }}>添加资源</span>
                </div>
                <ConnectionCreateOption theme={theme} icon={<Upload className="size-5" />} title="上传" description="图片、视频或音频" onClick={onUpload} />
                <ConnectionCreateOption theme={theme} icon={<Images className="size-5" />} title="从素材库选择" description="文本、图片或视频" onClick={onOpenAssetLibrary} />
            </div>
        </div>
    );
}

const validSnapPreference = (value: unknown): value is boolean => typeof value === "boolean";

function InfiniteCanvasPage({ projectId }: { projectId: string }) {
    const { message, modal } = App.useApp();
    const router = useRouter();
    const containerRef = useRef<HTMLDivElement>(null);
    const imageInputRef = useRef<HTMLInputElement>(null);
    const anonymousInputRef = useRef<HTMLInputElement>(null);
    const assetInsertPositionRef = useRef<Position | null>(null);
    const draggedAssetPayloadRef = useRef<InsertAssetPayload | null>(null);
    const pendingImports = useRef(new Map<string, string | null>());
    const uploadTargetRef = useRef<{ nodeId?: string; position?: Position } | null>(null);
    const clipboardRef = useRef<CanvasClipboard | null>(null);
    const historyRef = useRef<{ past: CanvasHistoryEntry[]; future: CanvasHistoryEntry[] }>({ past: [], future: [] });
    const lastHistoryRef = useRef<CanvasHistoryEntry | null>(null);
    const historyCommitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const historyCleanupTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const historyCleanupKeysRef = useRef(new Map<string, string>());
    const viewportSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const sidePanelSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const focusAnimationRef = useRef<number | null>(null);
    const applyingHistoryRef = useRef(false);
    const historyPausedRef = useRef(false);
    const rafRef = useRef<number | null>(null);
    const uploadingMediaNodeIdsRef = useRef(new Set<string>());
    const uploadingImageNodeIdsRef = useRef(new Set<string>());
    const nodeDraggingRef = useRef(false);
    const alignmentContextRef = useRef<CanvasAlignmentContext | null>(null);
    const dragRef = useRef<{
        isDraggingNode: boolean;
        hasMoved: boolean;
        startX: number;
        startY: number;
        lastPreview?: { source: CanvasNodeData[]; offset: Position; guides: CanvasAlignmentGuides };
        dropCache?: { source: CanvasNodeData[]; candidates: CanvasNodeData[]; movedIds: Set<string> };
        initialSelectedNodes: { id: string; x: number; y: number }[];
        clickedGroupId: string | null;
        toolbarNodeId: string | null;
    }>({
        isDraggingNode: false,
        hasMoved: false,
        clickedGroupId: null,
        toolbarNodeId: null,
        startX: 0,
        startY: 0,
        initialSelectedNodes: [],
    });
    // 拖拽时只记录最新指针坐标，重活统一放到 rAF 里做，避免每次 mousemove 都全量扫描节点。
    const dragPointerRef = useRef({ x: 0, y: 0, altKey: false });
    const [snapEnabled, setSnapEnabled] = useCanvasPreference<boolean>("smart-snap", true, validSnapPreference);
    // 框选和拉连线共用的最新指针坐标与各自的待执行帧。
    const pointerRef = useRef({ x: 0, y: 0 });
    const selectionFrameRef = useRef<number | null>(null);
    const connectionFrameRef = useRef<number | null>(null);

    const config = useConfigStore((state) => state.config);
    const effectiveConfig = useEffectiveConfig();
    const isAiConfigReady = useConfigStore((state) => state.isAiConfigReady);
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const addAsset = useAssetStore((state) => state.addAsset);
    const cleanupAssetImages = useAssetStore((state) => state.cleanupImages);
    const hydrated = useCanvasStore((state) => state.hydrated || state.projects.some((item) => item.id === projectId));
    useEffect(() => {
        if (!hydrated) void ensureCanvasLibrary(projectId);
    }, [projectId, hydrated]);
    const createProject = useCanvasStore((state) => state.createProject);
    const openProject = useCanvasStore((state) => state.openProject);
    const updateProject = useCanvasStore((state) => state.updateProject);
    const appendActions = useCanvasStore((state) => state.appendActions);
    const renameProject = useCanvasStore((state) => state.renameProject);
    // 只订阅标题：项目对象每次自动保存都会被换新，整对象订阅会让页面跟着多重渲染一次。
    const projectTitle = useCanvasStore((state) => state.projects.find((project) => project.id === projectId)?.title);
    const colorTheme = useThemeStore((state) => state.theme);
    const theme = canvasThemes[colorTheme];
    const [nodes, setNodes] = useState<CanvasNodeData[]>([]);
    const [connections, setConnections] = useState<CanvasConnection[]>([]);
    const setChatSessions = useCanvasChatStore((state) => state.setSessions);
    const [activeChatId, setActiveChatId] = useState<string | null>(null);
    const [agentConfig, setAgentConfig] = useState<CanvasAgentConfig | null>(null);
    const [initialAgentRequest, setInitialAgentRequest] = useState<{ prompt: CanvasPendingAgentRequest["prompt"]; references: CanvasAssistantReference[]; skills: CanvasPendingAgentRequest["skills"] } | null>(null);
    // 视口存在舞台 store 里：平移缩放不经过页面 state，页面只在看得见的节点集合变了时重渲染（见 canvasVisibleNodeIds）。
    const setViewport = useCanvasStageStore((state) => state.setViewport);
    const [canvasTool, setCanvasTool] = useState<"select" | "pan">("select");
    const [size, setSize] = useState({ width: 1200, height: 720 });
    const [selectedNodeIds, setSelectedNodeIds] = useState<Set<string>>(new Set());
    const [agentReferenceNodeClick, setAgentReferenceNodeClick] = useState<{ nodeId: string | null; version: number }>({ nodeId: null, version: 0 });
    const [selectedConnectionId, setSelectedConnectionId] = useState<string | null>(null);
    const [connectingParams, setConnectingParams] = useState<ConnectionHandle | null>(null);
    const [connectionTargetNodeId, setConnectionTargetNodeId] = useState<string | null>(null);
    const [pendingConnectionCreate, setPendingConnectionCreate] = useState<PendingConnectionCreate | null>(null);
    // 拉连线的指针位置和框选矩形每帧都在变：存进舞台 store，由临时连线和选框组件自己订阅，页面不跟着重渲染。
    const [isSelecting, setIsSelecting] = useState(false);
    const setMouseWorld = useCallback((position: Position) => useCanvasStageStore.getState().setConnectionCursor(position), []);
    const selectionBoxRef = useRef<SelectionBox | null>(null);
    const setSelectionBox = useCallback((box: SelectionBox | null) => {
        // 计算、渲染用的两份选区一起更新：Esc、Ctrl+A 这类只经过这里的路径才不会留下过期的选区。
        selectionBoxRef.current = box;
        useCanvasStageStore.getState().setSelectionBox(box);
        setIsSelecting(Boolean(box));
    }, []);
    const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
    const [compareImages, setCompareImages] = useState<[CompareImage, CompareImage] | null>(null);
    const [videoSequence, setVideoSequence] = useState<CanvasVideoSequenceItem[] | null>(null);
    const [videoBatch, setVideoBatch] = useState<{ mode: "image" | "video"; items: VideoBatchSource[] } | null>(null);
    const [trimVideoNodeId, setTrimVideoNodeId] = useState<string | null>(null);
    const videoFrameRequestsRef = useRef(new Map<string, symbol>());
    useEffect(() => {
        return () => { videoFrameRequestsRef.current.clear(); };
    }, [projectId]);
    const [nodeCreatePosition, setNodeCreatePosition] = useState<Position | null>(null);
    const [runningNodeId, setRunningNodeId] = useState<string | null>(null);
    const [isMiniMapOpen, setIsMiniMapOpen] = useState(false);
    const [backgroundMode, setBackgroundMode] = useState<CanvasBackgroundMode>(DEFAULT_CANVAS_BACKGROUND);
    const [showImageInfo, setShowImageInfo] = useState(false);
    const [sidePanel, setSidePanel] = useState(() => DEFAULT_CANVAS_SIDE_PANEL);
    const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
    const [assetPickerOpen, setAssetPickerOpen] = useState(false);
    const [inspirationOpen, setInspirationOpen] = useState(false);
    const inspirationOwner = useUserStore((state) => state.user?.id);
    useInspirationReceiver(inspirationOwner);
    const openInspiration = useCallback(() => setInspirationOpen(true), []);
    const [assetPickerTab, setAssetPickerTab] = useState<AssetPickerTab>("my-assets");
    const [pendingPanoramaImport, setPendingPanoramaImport] = useState<PendingPanoramaImport | null>(null);
    const [projectLoaded, setProjectLoaded] = useState(false);
    const initialNodesRef = useRef<CanvasNodeData[] | null>(null);
    const [historyOpen, setHistoryOpen] = useState(false);
    const [toolbarNodeId, setToolbarNodeId] = useState<string | null>(null);
    const [requestedDialogId, setDialogNodeId] = useState<string | null>(null);
    const [openDirectorNodeId, setOpenDirectorNodeId] = useState<string | null>(null);
    const [poseStudioOpen, setPoseStudioOpen] = useState(false);
    const [infoNodeId, setInfoNodeId] = useState<string | null>(null);
    const [cropNodeId, setCropNodeId] = useState<string | null>(null);
    const [audioTrimNodeId, setAudioTrimNodeId] = useState<string | null>(null);
    const [audioTrimStart, setAudioTrimStart] = useState(0);
    const [audioTrimEnd, setAudioTrimEnd] = useState(0);
    const [audioTrimDuration, setAudioTrimDuration] = useState(0);
    const [audioTrimPlaying, setAudioTrimPlaying] = useState(false);
    const [trimmingAudio, setTrimmingAudio] = useState(false);
    const audioTrimRef = useRef<HTMLAudioElement | null>(null);
    const [maskEditNodeId, setMaskEditNodeId] = useState<string | null>(null);
    const [maskEditPrompt, setMaskEditPrompt] = useState("");
    const [maskEditModel, setMaskEditModel] = useState("");
    const [maskEditChannelId, setMaskEditChannelId] = useState("");
    const [localWorkflowRun, setLocalWorkflowRun] = useState<{ nodeId: string; workflow: WorkflowRef; summary: WorkflowSummary } | null>(null);
    const [splitNodeId, setSplitNodeId] = useState<string | null>(null);
    const [upscaleNodeId, setUpscaleNodeId] = useState<string | null>(null);
    const [layoutNodeId, setLayoutNodeId] = useState<string | null>(null);
    const [angleNodeId, setAngleNodeId] = useState<string | null>(null);
    const [pickAngleSource, setPickAngleSource] = useState(false);
    const [previewNodeId, setPreviewNodeId] = useState<string | null>(null);
    const [agentPanel, setAgentPanel] = useState(DEFAULT_CANVAS_AGENT_PANEL);
    const [assistantMounted, setAssistantMounted] = useState(false);
    const openDesignerRef = useRef<(() => boolean) | null>(null);
    const [skillReview, setSkillReview] = useState<SkillReview | null>(null);
    const [titleEditing, setTitleEditing] = useState(false);
    const [titleDraft, setTitleDraft] = useState("");
    const [historyState, setHistoryState] = useState({ canUndo: false, canRedo: false });
    const [collapsingBatchIds, setCollapsingBatchIds] = useState<Set<string>>(new Set());
    const [openingBatchIds, setOpeningBatchIds] = useState<Set<string>>(new Set());
    const [dropTargetGroupId, setDropTargetGroupId] = useState<string | null>(null);
    const [referencePickerNodeId, setReferencePickerNodeId] = useState<string | null>(null);
    // 弹窗打开时不响应画布快捷键：否则在弹窗里按 Ctrl+Z / Delete 会撤掉或删掉背后的节点。
    const canvasModalOpen = Boolean(compareImages || previewNodeId || infoNodeId || cropNodeId || maskEditNodeId || splitNodeId || upscaleNodeId || layoutNodeId || angleNodeId || pickAngleSource || audioTrimNodeId || localWorkflowRun || historyOpen || clearConfirmOpen || assetPickerOpen || poseStudioOpen);
    const resolvedAgentConfig = useMemo<CanvasAgentConfig>(
        () => {
            const defaults = { textApiMode: "chat" as const, autoGenerateMedia: false };
            return agentConfig ? { ...defaults, ...agentConfig } : {
                textApiMode: "chat",
                autoGenerateMedia: false,
                imageQuality: effectiveConfig.quality,
                imageSize: effectiveConfig.size,
                videoQuality: effectiveConfig.vquality,
                videoSize: effectiveConfig.videoSize,
            };
        },
        [agentConfig, effectiveConfig.quality, effectiveConfig.size, effectiveConfig.videoSize, effectiveConfig.vquality],
    );
    const agentEffectiveConfig = useMemo(
        () => ({ ...canvasDesignerImageConfig(effectiveConfig), quality: resolvedAgentConfig.imageQuality, size: resolvedAgentConfig.imageSize, vquality: resolvedAgentConfig.videoQuality, videoSize: resolvedAgentConfig.videoSize, count: "1", canvasImageCount: "1" }),
        [effectiveConfig, resolvedAgentConfig],
    );

    const nodesRef = useRef(nodes);
    const previewSourcesRef = useRef(new Map<string, string>());
    const previewLayerIdsRef = useRef(new Map<string, string[]>());
    const autoSavedSourcesRef = useRef(new Map<string, string>());
    const autoSavedImageKeysRef = useRef(new Set<string>());
    const savedBlobsRef = useRef(new Map<string, string | null>());
    const autoSaveInitializedRef = useRef<string | null>(null);
    const consumedAgentRequestProjectRef = useRef<string | null>(null);
    const connectionsRef = useRef(connections);
    const selectedNodeIdsRef = useRef(selectedNodeIds);
    const connectingParamsRef = useRef(connectingParams);
    const connectionTargetNodeIdRef = useRef(connectionTargetNodeId);
    const pendingConnectionCreateRef = useRef(pendingConnectionCreate);
    const runningRequestRef = useRef<symbol | null>(null);
    const retryingNodeIdsRef = useRef(new Set<string>());
    const nodeTaskRunsRef = useRef(new Map<string, CanvasNodeTaskRun>());
    const pollingVideoNodeIdsRef = useRef(new Map<string, AbortController>());
    const pollingImageNodeIdsRef = useRef(new Map<string, AbortController>());
    const desktopPollFailures = useRef(new Map<string, number>());
    const desktopRetryChecks = useRef(new Map<string, number>());
    const archiveRepairAtRef = useRef(new Map<string, number>());
    const pollingAudioNodeIdsRef = useRef(new Map<string, AbortController>());

    const rememberNodeTask = useCallback(<T extends CanvasImageTask | CanvasAudioTask | VideoResponse,>(nodeId: string, id: string | undefined, task: T) => {
        const run = nodeTaskRunsRef.current.get(`${nodeId}:${id}`);
        if (!run || run.controller.signal.aborted || (run.task && canvasVideoTaskCompleted(run.task) && !canvasVideoTaskCompleted(task) && !canvasTaskFailed(task.status))) return task;
        const next = run.mediaSize && run.mediaSize.content === canvasTaskMediaURL(task) ? { ...task, mediaSize: run.mediaSize } : task;
        run.task = next;
        return next;
    }, []);

    const submitNodeTask = useCallback(<T extends CanvasImageTask | CanvasAudioTask | VideoResponse,>(nodeId: string, id: string, request: (signal: AbortSignal, onServerTask: (backend?: "account" | "workflow") => void) => Promise<T>, generation?: symbol) => {
        const controller = new AbortController();
        const run: CanvasNodeTaskRun = { id, controller, generation };
        nodeTaskRunsRef.current.set(nodeId, run);
        nodeTaskRunsRef.current.set(`${nodeId}:${id}`, run);
        const submission = request(controller.signal, (backend = "account") => {
            run.backend = backend;
            setNodes((prev) => prev.map((node) => node.id === nodeId && node.metadata?.clientTaskId === id ? { ...node, metadata: { ...node.metadata, taskBackend: backend } } : node));
        }).then((task) => rememberNodeTask(nodeId, id, task), (error) => {
            if (!nodeTaskRunsRef.current.get(`${nodeId}:${id}`)?.task) rememberNodeTask(nodeId, id, { id, source: run.backend === "workflow" ? "workflow" : undefined, status: "failed", error: { message: error instanceof Error ? error.message : "生成失败" } });
            throw error;
        });
        run.submission = submission;
        void submission.finally(() => { delete run.submission; }).catch(() => undefined);
        return submission;
    }, [rememberNodeTask]);

    const isNodeTaskActive = useCallback((nodeId: string, id?: string) => {
        const run = nodeTaskRunsRef.current.get(nodeId);
        return !run || (run.id === id && !run.controller.signal.aborted);
    }, []);

    const handleStopNode = useCallback(async (nodeId: string) => {
        const node = nodesRef.current.find((item) => item.id === nodeId);
        const id = nodeTaskRunsRef.current.get(nodeId)?.id || node?.metadata?.clientTaskId;
        if (!node || !id || node.metadata?.isBatchRoot || (node.metadata?.status !== "loading" && node.metadata?.status !== "stopping" && !nodeTaskRunsRef.current.get(nodeId)?.submission)) return;
        const kind = isCanvasImageNodeType(node.type) ? "image" : node.type === CanvasNodeType.Video ? "video" : node.type === CanvasNodeType.Audio ? "audio" : node.type === CanvasNodeType.Text ? "text" : null;
        if (!kind) return;
        const run: CanvasNodeTaskRun = nodeTaskRunsRef.current.get(nodeId) || { id, controller: new AbortController(), backend: node.metadata?.taskBackend };
        if (run.id !== id || run.stopping) return;
        nodeTaskRunsRef.current.set(nodeId, run);
        nodeTaskRunsRef.current.set(`${nodeId}:${id}`, run);
        run.stopping = true;
        const updateTaskNodes = (update: (items: CanvasNodeData[]) => CanvasNodeData[]) => {
            const apply = (items: CanvasNodeData[]) => items.some((item) => item.id === nodeId && item.metadata?.clientTaskId === id) ? update(items) : items;
            setNodes(apply);
            for (const entry of [...historyRef.current.past, ...historyRef.current.future, ...(lastHistoryRef.current ? [lastHistoryRef.current] : [])]) entry.nodes = apply(entry.nodes);
        };
        const root = nodesRef.current.find((item) => item.id === node.metadata?.batchRootId && item.metadata?.isBatchRoot && item.metadata.primaryImageId === nodeId && !(item.metadata.clientTaskId && item.metadata.imageTaskId === item.metadata.clientTaskId && [NODE_STATUS_LOADING, "stopping"].includes(item.metadata.status || "")));
        updateTaskNodes((prev) => prev.map((item) => (item.id === nodeId && item.metadata?.clientTaskId === id) || (item.id === root?.id && item.metadata?.primaryImageId === nodeId && item.metadata?.imageTaskId === root?.metadata?.imageTaskId) ? { ...item, metadata: { ...item.metadata, status: "stopping", errorDetails: undefined } } : item));
        try {
            if (run.backend && kind !== "text") {
                if (kind !== "video" || run.backend === "workflow") await run.submission?.catch(() => undefined);
                const stopSignal = node.metadata?.model === DESKTOP_LAYERS ? AbortSignal.timeout(15000) : undefined;
                const result = await stopCanvasTask(kind, id, run.backend === "workflow", "canvas", stopSignal);
                if (!result.stopped) {
                    updateTaskNodes((prev) => prev.map((item) =>
                        ((item.id === nodeId && item.metadata?.clientTaskId === id)
                            || (item.id === root?.id && item.metadata?.primaryImageId === nodeId && item.metadata?.imageTaskId === root?.metadata?.imageTaskId))
                            && item.metadata?.status === "stopping"
                            ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_LOADING, ...(item.id === nodeId && run.backend === "workflow" && run.task?.id ? { [`${kind}TaskId`]: run.task.id } : {}) } }
                            : item,
                    ));
                    return;
                }
            }
            run.controller.abort();
            pollingImageNodeIdsRef.current.get(nodeId)?.abort();
            if (root && nodesRef.current.some((item) => item.id === root.id && item.metadata?.imageTaskId === root.metadata?.imageTaskId)) pollingImageNodeIdsRef.current.get(root.id)?.abort();
            pollingVideoNodeIdsRef.current.get(nodeId)?.abort();
            pollingAudioNodeIdsRef.current.get(nodeId)?.abort();
            updateTaskNodes((prev) => prev.map((item) => ((item.id === nodeId && item.metadata?.clientTaskId === id && item.metadata?.status === "stopping") || (item.id === root?.id && item.metadata?.primaryImageId === nodeId && item.metadata.imageTaskId === root?.metadata?.imageTaskId && item.metadata.status === "stopping")) ? { ...item, metadata: { ...item.metadata, ...(item.metadata?.batchRootId ? { count: 1 } : {}), status: "stopped", durationMs: Date.now() - (item.metadata?.startedAt || Date.now()), errorDetails: undefined } } : item));
        } catch (error) {
            const errorDetails = error instanceof Error ? error.message : "停止失败，请重试停止";
            message.error(errorDetails);
            updateTaskNodes((prev) => prev.map((item) => (item.id === nodeId && item.metadata?.clientTaskId === id) || (item.id === root?.id && item.metadata?.primaryImageId === nodeId && item.metadata?.imageTaskId === root?.metadata?.imageTaskId && item.metadata.status === "stopping") ? { ...item, metadata: { ...item.metadata, errorDetails } } : item));
        } finally {
            run.stopping = false;
        }
    }, [message]);

    const createHistoryEntry = useCallback(
        (): CanvasHistoryEntry => ({
            nodes: nodesRef.current,
            connections: connectionsRef.current,
            backgroundMode,
            showImageInfo,
        }),
        [backgroundMode, showImageInfo],
    );

    const cleanupCanvasFiles = useCallback(
        (extra?: unknown, storageKeys?: ReadonlyMap<string, string>) => {
            cleanupAssetImages({ extra, history: historyRef.current, lastHistory: lastHistoryRef.current, tasks: Array.from(nodeTaskRunsRef.current.values()) }, storageKeys);
        },
        [cleanupAssetImages],
    );

    const getBatchGroupNodes = useCallback((activeNode: CanvasNodeData | null) => {
        if (!activeNode) return [];
        const rootId = activeNode.metadata?.batchRootId || (activeNode.metadata?.isBatchRoot ? activeNode.id : null);
        if (!rootId) return [activeNode];
        return nodes.filter(
            (n) =>
                n.metadata?.batchRootId === rootId &&
                isCanvasImageNodeType(n.type) &&
                n.metadata?.content
        );
    }, [nodes]);

    useEffect(() => {
        if (!previewNodeId) return;
        const handlePreviewKeyDown = (event: KeyboardEvent) => {
            const pn = previewNodeId ? nodesRef.current.find((n) => n.id === previewNodeId) : null;
            if (!pn) return;
            const group = getBatchGroupNodes(pn);
            if (group.length <= 1) {
                if (event.key === "Escape") { event.preventDefault(); setPreviewNodeId(null); }
                return;
            }
            const idx = group.findIndex((n) => n.id === previewNodeId);
            if (event.key === "ArrowLeft") { event.preventDefault(); if (idx > 0) setPreviewNodeId(group[idx - 1].id); }
            else if (event.key === "ArrowRight") { event.preventDefault(); if (idx < group.length - 1) setPreviewNodeId(group[idx + 1].id); }
            else if (event.key === "Escape") { event.preventDefault(); setPreviewNodeId(null); }
        };
        window.addEventListener("keydown", handlePreviewKeyDown);
        return () => window.removeEventListener("keydown", handlePreviewKeyDown);
    }, [previewNodeId, getBatchGroupNodes]);

    useEffect(() => () => {
        const storageKeys = historyCleanupKeysRef.current;
        collectImageStorageKeys([historyRef.current, lastHistoryRef.current, Array.from(nodeTaskRunsRef.current.values())], new Set(), undefined, storageKeys).forEach((key) => storageKeys.set(key, key));
        historyCleanupKeysRef.current = new Map<string, string>();
        if (historyCleanupTimerRef.current) {
            clearTimeout(historyCleanupTimerRef.current);
            historyCleanupTimerRef.current = null;
        }
        const usedKeys = collectImageStorageKeys(nodesRef.current, new Set(), storageKeys);
        if (Array.from(storageKeys.values()).some((key) => !usedKeys.has(key))) cleanupAssetImages({ nodes: nodesRef.current }, storageKeys, useUserStore.getState().token);
    }, [cleanupAssetImages]);

    // 打开时转存到本地的 base64 图只记在这里：保存项目时替换成带 storageKey 的版本，页面状态保持原样（回写一次要整页重渲染）。
    const storedNodeImagesRef = useRef(new Map<string, { content: string; metadata: CanvasNodeMetadata }>());
    const withStoredNodeImages = useCallback((items: CanvasNodeData[]) => {
        const stored = storedNodeImagesRef.current;
        if (!stored.size) return items;
        // 只替换仍是那张 base64 图的节点：期间被替换的不动
        return items.map((item) => {
            const entry = stored.get(item.id);
            // 只换图片字段并保留当前状态：这次会话里改过的提示词、参数、分组不能被打开时的快照盖掉
            return entry && item.metadata?.content === entry.content ? { ...item, metadata: { ...item.metadata, ...entry.metadata, status: item.metadata?.status } } : item;
        });
    }, []);

    useEffect(() => {
        if (!hydrated) return;
        setProjectLoaded(false);
        setInitialAgentRequest(null);
        setReferencePickerNodeId(null);
        consumedAgentRequestProjectRef.current = null;
        const project = openProject(projectId);
        if (!project) {
            router.replace("/canvas");
            return;
        }

        let cancelled = false;
        const restore = async () => {
            const resetNodes = resetInterruptedGeneration(project.nodes);
            const images = resetNodes.filter((node) => isCanvasImageNodeType(node.type));
            const previewKeys = new Set(
                images.flatMap((node) => [`canvas-node:${projectId}:${node.id}`, ...(node.metadata?.layers || []).map((layer) => canvasLayerPreviewKey(projectId, node.id, layer.id))]),
            );
            // 预览和本地图片各用一次批量读取：之前每张图都要单独访问两次 IndexedDB，上千张图要等好几秒才出首屏。
            await Promise.all([
                preloadImagePreviews(images
                    .filter((node) => node.metadata?.content || node.metadata?.storageKey)
                    .map((node) => ({ key: `canvas-node:${projectId}:${node.id}`, source: `${node.metadata?.primaryImageId || ""}:${node.metadata?.imageTaskResultId || ""}:${node.metadata?.storageKey || node.metadata?.content}` })),
                ),
                preloadLocalImages(images.flatMap((node) => [node.metadata?.storageKey || "", ...(node.metadata?.layers || []).map((layer) => layer.storageKey || "")])),
            ]);
            if (cancelled) return;
            // 清理无用预览放在批量读取之后：删除是逐个事务，排在前面会拖慢打开。
            void deleteUnusedImagePreviews(`canvas-node:${projectId}:`, previewKeys);
            // base64 图转存本地要逐张写库：放到首屏之后再做，结果不回写页面状态，也不进撤销历史。
            const deferredStores: Array<() => Promise<void>> = [];
            const restoredNodes = await hydrateCanvasImages(resetNodes, projectId, (nodeId, content, _hydrated, start) => {
                deferredStores.push(() =>
                    start().then((image) => {
                        storedNodeImagesRef.current.set(nodeId, { content, metadata: imageMetadata(image) });
                    }),
                );
            });
            if (cancelled) return;
            for (const node of restoredNodes) {
                const id = node.metadata?.clientTaskId;
                if (!id) continue;
                const run: CanvasNodeTaskRun = { id, controller: new AbortController(), backend: node.metadata?.taskBackend };
                nodeTaskRunsRef.current.set(node.id, run);
                nodeTaskRunsRef.current.set(`${node.id}:${id}`, run);
            }
            const restoredSessions = syncAssistantReferences(project.chatSessions || [], restoredNodes, true);
            initialNodesRef.current = restoredNodes;
            setNodes(restoredNodes);
            setConnections(project.connections);
            setChatSessions(restoredSessions);
            setActiveChatId(project.activeChatId || null);
            setAgentConfig(project.agentConfig || null);
            setBackgroundMode(project.backgroundMode);
            setShowImageInfo(project.showImageInfo || false);
            setViewport(project.viewport);
            setSidePanel(project.sidePanel || DEFAULT_CANVAS_SIDE_PANEL);
            const restoredAgentPanel = project.agentPanel || DEFAULT_CANVAS_AGENT_PANEL;
            setAgentPanel(restoredAgentPanel);
            setAssistantMounted(restoredAgentPanel.open);
            historyRef.current = { past: [], future: [] };
            if (historyCommitTimerRef.current) {
                clearTimeout(historyCommitTimerRef.current);
                historyCommitTimerRef.current = null;
            }
            lastHistoryRef.current = {
                nodes: restoredNodes,
                connections: project.connections,
                backgroundMode: project.backgroundMode,
                showImageInfo: project.showImageInfo || false,
            };
            setHistoryState({ canUndo: false, canRedo: false });
            setProjectLoaded(true);
            // 首屏渲染之后才开始转存 base64 图，避免和渲染抢主线程；全部结束后把带 storageKey 的版本存进项目。
            if (deferredStores.length) setTimeout(() => {
                void Promise.allSettled(deferredStores.map((start) => start().catch(() => undefined))).then(() => updateProject(projectId, { nodes: withStoredNodeImages(nodesRef.current) }));
            }, 0);
        };
        void restore();
        return () => { cancelled = true; };
    }, [hydrated, openProject, projectId, router, updateProject, withStoredNodeImages]);

    const applyRestoredProject = useCallback(
        async (project: CanvasProject) => {
            useCanvasStore.getState().acceptRestore(project);
            const restoredNodes = await hydrateCanvasImages(resetInterruptedGeneration(project.nodes || []), project.id);
            const restoredConnections = project.connections || [];
            const restoredSessions = syncAssistantReferences(project.chatSessions || [], restoredNodes, true);
            const nextBackgroundMode = project.backgroundMode || DEFAULT_CANVAS_BACKGROUND;
            const nextShowImageInfo = project.showImageInfo || false;
            setNodes(restoredNodes);
            setConnections(restoredConnections);
            setChatSessions(restoredSessions);
            setActiveChatId(project.activeChatId || null);
            setAgentConfig(project.agentConfig || null);
            setBackgroundMode(nextBackgroundMode);
            setShowImageInfo(nextShowImageInfo);
            historyRef.current = { past: [], future: [] };
            lastHistoryRef.current = {
                nodes: restoredNodes,
                connections: restoredConnections,
                backgroundMode: nextBackgroundMode,
                showImageInfo: nextShowImageInfo,
            };
            setHistoryState({ canUndo: false, canRedo: false });
            appendActions(projectId, [{ id: nanoid(), type: "restore", actor: "user", at: new Date().toISOString(), summary: "回滚到历史版本", status: "success" }]);
            updateProject(projectId, {
                nodes: withStoredNodeImages(restoredNodes),
                connections: restoredConnections,
                chatSessions: restoredSessions,
                activeChatId: project.activeChatId || null,
                agentConfig: project.agentConfig || null,
                backgroundMode: nextBackgroundMode,
                showImageInfo: nextShowImageInfo,
            });
        },
        [projectId, updateProject, appendActions, withStoredNodeImages],
    );

    useEffect(() => {
        if (!projectLoaded) return;
        const openFromLink = () => {
            const params = new URLSearchParams(window.location.hash.slice(1));
            if (!params.has("agentUrl") && !params.has("agentToken")) return;
            setAssistantMounted(true);
            setAgentPanel((current) => ({ ...current, open: true }));
        };
        openFromLink();
        window.addEventListener("hashchange", openFromLink);
        return () => window.removeEventListener("hashchange", openFromLink);
    }, [projectLoaded, projectId]);

    const commitHistory = useCallback(() => {
        if (historyCommitTimerRef.current) clearTimeout(historyCommitTimerRef.current);
        historyCommitTimerRef.current = null;
        const current = createHistoryEntry();
        const last = lastHistoryRef.current;
        if (!last || (last.nodes === current.nodes && last.connections === current.connections && last.backgroundMode === current.backgroundMode && last.showImageInfo === current.showImageInfo)) return;
        const historyDropped = historyRef.current.past.length >= 10 || historyRef.current.future.length > 0;
        if (historyDropped) {
            const dropped = [...historyRef.current.past.slice(0, -9), ...historyRef.current.future];
            collectImageStorageKeys([dropped, Array.from(nodeTaskRunsRef.current.values())], new Set(), undefined, historyCleanupKeysRef.current).forEach((key) => historyCleanupKeysRef.current.set(key, key));
            const retainedNodes = [...current.nodes, ...last.nodes, ...historyRef.current.past.slice(-9).flatMap((entry) => entry.nodes)];
            const retainedRuns = new Set(retainedNodes.map((node) => `${node.id}:${node.metadata?.clientTaskId || ""}`));
            nodeTaskRunsRef.current.forEach((run, key) => {
                if (key.includes(":") && !retainedRuns.has(key)) { delete run.task; delete run.mediaSize; nodeTaskRunsRef.current.delete(key); }
            });
        }
        historyRef.current.past = [...historyRef.current.past.slice(-9), last];
        historyRef.current.future = [];
        setHistoryState({ canUndo: true, canRedo: false });
        lastHistoryRef.current = current;
        if (historyDropped) {
            if (historyCleanupTimerRef.current) clearTimeout(historyCleanupTimerRef.current);
            historyCleanupTimerRef.current = setTimeout(() => {
                historyCleanupTimerRef.current = null;
                const storageKeys = historyCleanupKeysRef.current;
                historyCleanupKeysRef.current = new Map<string, string>();
                cleanupCanvasFiles(undefined, storageKeys);
            }, 2000);
        }
    }, [cleanupCanvasFiles, createHistoryEntry]);

    useEffect(() => {
        if (!projectLoaded || applyingHistoryRef.current || historyPausedRef.current) return;
        const previous = lastHistoryRef.current;
        if (!previous || (previous.nodes === nodes && previous.connections === connections && previous.backgroundMode === backgroundMode && previous.showImageInfo === showImageInfo)) return;
        // 图层面板收起标记属于界面状态：只改它时不进撤销栈、不清空重做栈，只同步基准快照引用。
        if (previous.nodes.length === nodes.length && previous.connections === connections && previous.backgroundMode === backgroundMode && previous.showImageInfo === showImageInfo
            && previous.nodes.every((p, i) => p === nodes[i] || (sameKeysExcept(p, nodes[i], "metadata") && sameKeysExcept(p.metadata || {}, nodes[i].metadata || {}, "layerPanelCollapsed")))) {
            lastHistoryRef.current = { ...previous, nodes };
            return;
        }
        if (previous.nodes.length !== nodes.length || previous.connections !== connections) {
            commitHistory();
            return;
        }
        historyCommitTimerRef.current = setTimeout(commitHistory, 180);

        return () => {
            if (historyCommitTimerRef.current) {
                clearTimeout(historyCommitTimerRef.current);
                historyCommitTimerRef.current = null;
            }
        };
    }, [backgroundMode, commitHistory, connections, nodes, projectLoaded, showImageInfo]);

    useEffect(() => {
        if (!projectLoaded || historyPausedRef.current) return;
        if (initialNodesRef.current === nodes) {
            initialNodesRef.current = null;
            return;
        }
        updateProject(projectId, { nodes: withStoredNodeImages(nodes), connections, activeChatId, agentConfig, backgroundMode, showImageInfo });
    }, [activeChatId, agentConfig, backgroundMode, connections, nodes, projectId, projectLoaded, showImageInfo, updateProject, withStoredNodeImages]);

    // 助手会话存在 store 里：流式输出时每个片段都在变，放进页面 state 会让整个画布跟着重渲染。这里订阅它来保存。
    useEffect(() => {
        if (!projectLoaded) return;
        return useCanvasChatStore.subscribe((state, previous) => {
            if (state.sessions !== previous.sessions) updateProject(projectId, { chatSessions: state.sessions });
        });
    }, [projectId, projectLoaded, updateProject]);

    // 轮询只回写进度、耗时时不算一次编辑：跟着更新撤销栈的基准，否则每 5 秒一条进度都会占掉一步撤销记录。
    // notAnEdit：这次回写整体不算编辑（如把过期外链换成归档地址），同样只跟基准。
    const setPolledNodes = useCallback((update: (prev: CanvasNodeData[]) => CanvasNodeData[], notAnEdit = false) => {
        const results = new Map<CanvasNodeData[], CanvasNodeData[]>();
        setNodes((prev) => {
            const cached = results.get(prev);
            if (cached) return cached;
            const next = update(prev);
            results.set(prev, next);
            if ((notAnEdit || isProgressOnlyUpdate(prev, next)) && lastHistoryRef.current?.nodes === prev) lastHistoryRef.current.nodes = next;
            return next;
        });
    }, []);

    useEffect(() => {
        if (!projectLoaded) return;
        const pollCanvasTasks = () => {
            nodesRef.current.filter((node) => node.metadata?.status === "stopping" && !node.metadata.errorDetails).forEach((node) => { void handleStopNode(node.id); });
            const videoTargets = nodesRef.current.filter((node) => node.type === CanvasNodeType.Video && node.metadata?.status === NODE_STATUS_LOADING && !node.metadata.content && canvasVideoTaskId(node.metadata));
            videoTargets.forEach((node) => {
                if (pollingVideoNodeIdsRef.current.has(node.id)) return;
                const taskId = canvasVideoTaskId(node.metadata);
                const workflowToken = node.metadata?.workflowRef ? useUserStore.getState().token : "";
                const generationConfig = buildGenerationConfig(effectiveConfig, node, "video");
                if (!taskId || (!node.metadata?.workflowRef && !isAiConfigReady(generationConfig, generationConfig.model))) return;
                const controller = new AbortController();
                pollingVideoNodeIdsRef.current.set(node.id, controller);
                void (node.metadata?.workflowRef
                    ? getWorkflowTask(workflowToken, taskId, controller.signal).then((task) => workflowVideoTask(task, workflowToken))
                    : pollVideoGenerationTaskStatus(generationConfig, canvasVideoTaskFromMetadata(node.metadata), controller.signal))
                    .then((result) => {
                        if (controller.signal.aborted) return;
                        const task = rememberNodeTask(node.id, node.metadata?.clientTaskId, result);
                        if (!isNodeTaskActive(node.id, node.metadata?.clientTaskId)) return;
                        setPolledNodes((prev) => applyCanvasVideoTaskUpdate(prev, node.id, task, generationConfig, node.metadata?.startedAt || Date.now(), { width: node.width, height: node.height }, node.metadata?.clientTaskId));
                    })
                    .catch(() => undefined)
                    .finally(() => {
                        pollingVideoNodeIdsRef.current.delete(node.id);
                    });
            });
            // 拆层的子节点带着原图进入加载状态，也要轮询，否则刷新后会一直转圈。
            const imageTargets = nodesRef.current.filter((node) => {
                const meta = node.metadata;
                if (!isCanvasImageNodeType(node.type) || !meta?.imageTaskId) return false;
                if (meta.model === DESKTOP_LAYERS && meta.status === NODE_STATUS_ERROR) {
                    // 管理员可在后台重试同一任务，失败节点只低频检查是否已重新开始。
                    const last = desktopRetryChecks.current.get(meta.imageTaskId) || 0;
                    if (Date.now() - last < 30000) return false;
                    desktopRetryChecks.current.set(meta.imageTaskId, Date.now());
                    return true;
                }
                // 覆盖重生成保留旧图期间 content 非空，同样需要轮询直到任务完成
                return meta.status === NODE_STATUS_LOADING;
            });
            imageTargets.forEach((node) => {
                if (pollingImageNodeIdsRef.current.has(node.id) || !node.metadata?.imageTaskId) return;
                const workflowToken = node.metadata.workflowRef ? useUserStore.getState().token : "";
                const controller = new AbortController();
                pollingImageNodeIdsRef.current.set(node.id, controller);
                const desktop = node.metadata.model === DESKTOP_LAYERS;
                const taskId = node.metadata.imageTaskId;
                const signal = desktop ? AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]) : controller.signal;
                void (node.metadata.workflowRef
                    ? getWorkflowTask(workflowToken, node.metadata.imageTaskId, controller.signal).then((task) => workflowImageTask(task, workflowToken))
                    : pollCanvasImageTaskStatus(taskId, signal))
                    .then((result) => {
                        if (controller.signal.aborted) return;
                        if (desktop) {
                            if (result.id !== taskId || result.node_id !== node.id || result.source_id !== projectId || result.model !== DESKTOP_LAYERS || !result.status) throw new Error("拆层任务不匹配");
                            if (node.metadata?.status === NODE_STATUS_ERROR && result.status === "failed") return;
                            const limit = result.status === "queued" ? 72 : 25;
                            const start = parseCanvasTaskTime(result.started_at || result.created_at) || node.metadata?.startedAt || Date.now();
                            if (["processing", "queued"].includes(result.status) && Date.now() - start > limit * 60000) throw new Error("拆层已超时");
                            desktopPollFailures.current.delete(taskId);
                        }
                        const task = rememberNodeTask(node.metadata?.clientTaskId ? node.id : node.metadata?.primaryImageId || node.id, node.metadata?.clientTaskId || node.metadata?.imageTaskId, result);
                        if (!node.metadata?.isBatchRoot && !isNodeTaskActive(node.id, node.metadata?.clientTaskId)) return;
                        setPolledNodes((prev) => applyCanvasImageTaskUpdate(prev, node.id, task, node.metadata?.startedAt || Date.now(), { width: node.width, height: node.height }, node.metadata?.clientTaskId));
                        setConnections((prev) => node.metadata?.isBatchRoot || isNodeTaskActive(node.id, node.metadata?.clientTaskId) ? applyCanvasImageTaskConnections(prev, node.id, task, node.metadata?.batchRootId) : prev);
                    })
                    .catch((error) => {
                        if (!desktop || controller.signal.aborted || !isNodeTaskActive(node.id, taskId)) return;
                        if (error instanceof Error && error.message === "拆层已超时") {
                            desktopPollFailures.current.delete(taskId);
                            setPolledNodes(items => items.map(item => item.id === node.id && item.metadata?.imageTaskId === taskId && item.metadata.status === NODE_STATUS_LOADING
                                ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_ERROR, errorDetails: "拆层已超时，请检查后重试" } }
                                : item));
                            return;
                        }
                        const since = desktopPollFailures.current.get(taskId) ?? Date.now();
                        const expired = Date.now() - since >= 45000;
                        if (expired) desktopPollFailures.current.delete(taskId);
                        else desktopPollFailures.current.set(taskId, since);
                        setPolledNodes(items => items.map(item => {
                            if (item.id !== node.id || item.metadata?.imageTaskId !== taskId || item.metadata.status !== NODE_STATUS_LOADING) return item;
                            const change = expired
                                ? { status: NODE_STATUS_ERROR, errorDetails: "无法确认拆层结果，请检查网络后重试，系统会先查询原任务" }
                                : { queued: false, progressNote: "暂时无法读取拆层进度，正在重新连接（最多 45 秒）" };
                            return { ...item, metadata: { ...item.metadata, ...change } };
                        }));
                    })
                    .finally(() => {
                        pollingImageNodeIdsRef.current.delete(node.id);
                    });
            });
            // 已完成却还指着上游外链的节点：重拉任务，把接口换好的归档地址写回节点和图层（含从图层组提取出来的单层）。
            // 页面有保存错误时不动，免得修复只进了冲突草稿。
            if (!useCanvasStore.getState().errors[projectId]) {
                const now = Date.now();
                nodesRef.current.filter((node) => {
                    if (!isCanvasImageNodeType(node.type) || !needsArchiveRepair(node) || pollingImageNodeIdsRef.current.has(node.id)) return false;
                    const last = archiveRepairAtRef.current.get(node.id);
                    if (last === undefined) return true;
                    const finishedAt = (node.metadata?.startedAt || 0) + (node.metadata?.durationMs || 0);
                    return now - finishedAt < ARCHIVE_REPAIR_WINDOW_MS && now - last >= ARCHIVE_REPAIR_INTERVAL_MS;
                }).slice(0, ARCHIVE_REPAIR_BATCH).forEach((node) => {
                    const controller = new AbortController();
                    pollingImageNodeIdsRef.current.set(node.id, controller);
                    archiveRepairAtRef.current.set(node.id, now);
                    void pollCanvasImageTaskStatus(node.metadata?.imageTaskId || "", controller.signal)
                        .then((task) => {
                            if (controller.signal.aborted) return;
                            const repaired = task.repaired_urls;
                            if (!repaired || !Object.keys(repaired).length) return;
                            const swap = (items: CanvasNodeData[]) => replaceArchivedImages(items, repaired);
                            // 撤销栈里的旧快照一起换，免得撤销后旧链接又回来。
                            const swapHistory = () => { for (const entry of [...historyRef.current.past, ...historyRef.current.future]) entry.nodes = swap(entry.nodes); };
                            swapHistory();
                            // 有编辑还没提交时，旧快照要等那次提交后才进栈，晚一点再扫一遍。
                            // shortcut: 只补扫一次，用户连续编辑超过 1 秒不停手时那一条快照会留着旧链接，下次打开画布再修。
                            window.setTimeout(swapHistory, 1000);
                            // 换地址不算一次编辑，不占撤销记录。
                            setPolledNodes(swap, true);
                        })
                        .catch(() => undefined)
                        .finally(() => {
                            pollingImageNodeIdsRef.current.delete(node.id);
                        });
                });
            }
            const audioTargets = nodesRef.current.filter((node) => node.type === CanvasNodeType.Audio && node.metadata?.status === NODE_STATUS_LOADING && !node.metadata.content && node.metadata.audioTaskId);
            audioTargets.forEach((node) => {
                if (pollingAudioNodeIdsRef.current.has(node.id) || !node.metadata?.audioTaskId) return;
                const workflowToken = node.metadata.workflowRef ? useUserStore.getState().token : "";
                const controller = new AbortController();
                pollingAudioNodeIdsRef.current.set(node.id, controller);
                void (node.metadata.workflowRef
                    ? getWorkflowTask(workflowToken, node.metadata.audioTaskId, controller.signal).then((task) => workflowAudioTask(task, workflowToken))
                    : pollCanvasAudioTaskStatus(node.metadata.audioTaskId, controller.signal))
                    .then((task) => {
                        if (controller.signal.aborted) return;
                        rememberNodeTask(node.id, node.metadata?.clientTaskId, task);
                        if (!isNodeTaskActive(node.id, node.metadata?.clientTaskId)) return;
                        setPolledNodes((prev) => applyCanvasAudioTaskUpdate(prev, node.id, task, node.metadata?.startedAt || Date.now(), node.metadata?.clientTaskId));
                    })
                    .catch(() => undefined)
                    .finally(() => {
                        pollingAudioNodeIdsRef.current.delete(node.id);
                    });
            });
        };
        pollCanvasTasks();
        const timer = window.setInterval(pollCanvasTasks, VIDEO_POLL_INTERVAL_MS);
        return () => window.clearInterval(timer);
    }, [effectiveConfig, handleStopNode, isAiConfigReady, isNodeTaskActive, projectLoaded, rememberNodeTask, setPolledNodes]);

    // 视口一动就关掉右键菜单；视口在 store 里，所以用订阅而不是依赖 state。
    useEffect(() => useCanvasStageStore.subscribe((state, previous) => {
        if (state.viewport !== previous.viewport) setContextMenu(null);
    }), []);

    // 离开画布时清掉舞台状态：拖动、调整大小或框选到一半切走，残留的内容会带到下一个画布
    useEffect(() => () => {
        const stage = useCanvasStageStore.getState();
        stage.setDragPositions({});
        useCanvasStageStore.setState({ draggingNode: false });
        stage.setResizePreview(null);
        stage.setSelectionBox(null);
    }, []);

    useEffect(() => {
        if (!projectLoaded) return;
        const unsubscribe = useCanvasStageStore.subscribe((state, previous) => {
            if (state.viewport === previous.viewport) return;
            if (viewportSaveTimerRef.current) clearTimeout(viewportSaveTimerRef.current);
            viewportSaveTimerRef.current = setTimeout(() => {
                updateProject(projectId, { viewport: state.viewport });
                viewportSaveTimerRef.current = null;
            }, 500);
        });
        return () => {
            unsubscribe();
            if (viewportSaveTimerRef.current) clearTimeout(viewportSaveTimerRef.current);
            viewportSaveTimerRef.current = null;
        };
    }, [projectId, projectLoaded, updateProject]);

    useEffect(() => {
        if (!projectLoaded) return;
        if (sidePanelSaveTimerRef.current) clearTimeout(sidePanelSaveTimerRef.current);
        sidePanelSaveTimerRef.current = setTimeout(() => {
            updateProject(projectId, { sidePanel, agentPanel });
            sidePanelSaveTimerRef.current = null;
        }, 500);
        return () => {
            if (sidePanelSaveTimerRef.current) clearTimeout(sidePanelSaveTimerRef.current);
        };
    }, [projectId, projectLoaded, sidePanel, agentPanel, updateProject]);

    useLayoutEffect(() => {
        nodesRef.current = nodes;
        pendingImports.current.forEach((id, key) => {
            if (id && nodes.some((node) => node.id === id)) pendingImports.current.delete(key);
        });
        connectionsRef.current = connections;
        selectedNodeIdsRef.current = selectedNodeIds;
        connectingParamsRef.current = connectingParams;
        connectionTargetNodeIdRef.current = connectionTargetNodeId;
        pendingConnectionCreateRef.current = pendingConnectionCreate;
    }, [nodes, connections, selectedNodeIds, connectingParams, connectionTargetNodeId, pendingConnectionCreate]);

    useEffect(() => {
        const previous = previewSourcesRef.current;
        const next = new Map<string, string>();

        nodes.forEach((node) => {
            if (!isCanvasImageNodeType(node.type)) return;
            const content = node.metadata?.content || "";
            const storageKey = node.metadata?.storageKey;
            if (!content && !storageKey) return;
            previewLayerIdsRef.current.set(node.id, (node.metadata?.layers || []).map((layer) => layer.id));
            const source = `${node.metadata?.primaryImageId || ""}:${node.metadata?.imageTaskResultId || ""}:${storageKey || content}`;
            next.set(node.id, source);
            if (previous.get(node.id) !== source) void ensureImagePreview(`canvas-node:${projectId}:${node.id}`, content, storageKey, source);
        });

        const removed = [...previous.keys()].filter((id) => !next.has(id));
        previewSourcesRef.current = next;
        // 图层的预览挂在节点自己的预览 key 下面，节点删掉时一并清理。
        if (removed.length) {
            void deleteImagePreviews(removed.flatMap((id) => [`canvas-node:${projectId}:${id}`, ...(previewLayerIdsRef.current.get(id) || []).map((layerId) => canvasLayerPreviewKey(projectId, id, layerId))]));
            removed.forEach((id) => previewLayerIdsRef.current.delete(id));
        }
    }, [nodes, projectId]);

    // 容器要等项目加载完才渲染，所以按 projectLoaded 重试。只在挂载时跑一次的话尺寸会一直停在默认值，裁剪和居中都会算错。
    useLayoutEffect(() => {
        const el = containerRef.current;
        if (!el) return;

        const updateSize = () => {
            const rect = el.getBoundingClientRect();
            setSize({ width: rect.width, height: rect.height });
        };

        updateSize();
        const resizeObserver = new ResizeObserver(updateSize);
        resizeObserver.observe(el);
        return () => resizeObserver.disconnect();
    }, [projectLoaded]);

    const screenToCanvas = useCallback((clientX: number, clientY: number) => {
        const rect = containerRef.current?.getBoundingClientRect();
        const currentViewport = useCanvasStageStore.getState().viewport;
        const localX = clientX - (rect?.left || 0);
        const localY = clientY - (rect?.top || 0);

        return {
            x: (localX - currentViewport.x) / currentViewport.k,
            y: (localY - currentViewport.y) / currentViewport.k,
        };
    }, []);

    const getCanvasCenter = useCallback(() => {
        const rect = containerRef.current?.getBoundingClientRect();
        return screenToCanvas((rect?.left || 0) + (rect?.width || size.width) / 2 + Math.random() * 360 - 180, (rect?.top || 0) + (rect?.height || size.height) / 2 + Math.random() * 240 - 120);
    }, [screenToCanvas, size.height, size.width]);

    const setConnecting = useCallback((next: ConnectionHandle | null) => {
        connectingParamsRef.current = next;
        setConnectingParams(next);
        if (!next) {
            connectionTargetNodeIdRef.current = null;
            setConnectionTargetNodeId(null);
        }
    }, []);

    const keepNodeToolbar = useCallback(
        (nodeId: string) => {
            if (nodeDraggingRef.current || !selectedNodeIdsRef.current.has(nodeId)) return;
            setToolbarNodeId(nodeId);
        },
        [],
    );

    const hideNodeToolbar = useCallback(() => { }, []);

    const applyPanelConnections = useCallback((nodeId: string, next: CanvasConnection[], updatedNode?: CanvasNodeData) => {
        const node = nodesRef.current.find(item => item.id === nodeId);
        if (node) {
            const updated = preservePromptReferences(node, nodesRef.current, connectionsRef.current, next, updatedNode);
            if (updated !== node) {
                nodesRef.current = nodesRef.current.map(item => item === node ? updated : item);
                setNodes(nodesRef.current);
            }
        }
        connectionsRef.current = next;
        setConnections(next);
    }, []);

    const connectNodes = useCallback(
        (current: ConnectionHandle, targetNodeId: string) => {
            if (current.nodeId === targetNodeId) return;

            const connection = normalizeConnection(current.nodeId, targetNodeId, nodesRef.current, current.handleType);
            if (!connection) {
                message.warning("请连接到其他兼容的节点");
                return;
            }
            const { fromNodeId, toNodeId } = connection;
            const exists = connectionsRef.current.some((conn) => conn.fromNodeId === fromNodeId && conn.toNodeId === toNodeId);
            if (exists) return message.info("这两个节点已连接");
            if (canvasConnectionCreatesCycle(connectionsRef.current, fromNodeId, toNodeId)) return message.warning("无法连接，会形成循环");
            applyPanelConnections(toNodeId, [...connectionsRef.current, { id: nanoid(), fromNodeId, toNodeId }]);
            markGuideStep("link");
            message.success({ key: "canvas-linked", content: "已连接", duration: 1 });
            setContextMenu(null);
        },
        [applyPanelConnections, message],
    );

    const createConnectedNode = useCallback(
        (type: CanvasNodeType, pending: PendingConnectionCreate) => {
            const workflowRef = isCanvasImageNodeType(type) ? effectiveConfig.imageWorkflowRef : type === CanvasNodeType.Video ? effectiveConfig.videoWorkflowRef : type === CanvasNodeType.Audio ? effectiveConfig.audioWorkflowRef : undefined;
            const metadata = type === CanvasNodeType.Config
                ? { model: effectiveConfig.imageModel || effectiveConfig.model, size: effectiveConfig.size, count: getGenerationCount(effectiveConfig.canvasImageCount || effectiveConfig.count), workflowRef: effectiveConfig.imageWorkflowRef }
                : workflowRef ? { workflowRef } : undefined;
            const newNode = createCanvasNode(type, pending.position, metadata);
            const connection = normalizeConnection(pending.connection.nodeId, newNode.id, [...nodesRef.current, newNode], pending.connection.handleType);
            if (!connection) {
                message.warning("该节点类型无法连接，请选择其他类型");
                return;
            }
            setNodes((prev) => [...prev, newNode]);
            setConnections((prev) => [...prev, { id: nanoid(), ...connection }]);
            markGuideStep("link");
            setSelectedNodeIds(new Set([newNode.id]));
            setSelectedConnectionId(null);
            if (type !== CanvasNodeType.Text && type !== CanvasNodeType.Audio && type !== CanvasNodeType.Director) setDialogNodeId(newNode.id);
            setPendingConnectionCreate(null);
            setConnecting(null);
        },
        [effectiveConfig.audioWorkflowRef, effectiveConfig.canvasImageCount, effectiveConfig.count, effectiveConfig.imageModel, effectiveConfig.imageWorkflowRef, effectiveConfig.model, effectiveConfig.size, effectiveConfig.videoWorkflowRef, message, setConnecting],
    );

    const cancelPendingConnectionCreate = useCallback(() => {
        setPendingConnectionCreate(null);
        setConnecting(null);
    }, [setConnecting]);

    const getConnectionDropTarget = useCallback(
        (clientX: number, clientY: number, current: ConnectionHandle): ConnectionDropTarget => {
            const world = screenToCanvas(clientX, clientY);
            const scale = Math.max(useCanvasStageStore.getState().viewport.k, 0.05);
            const padding = CONNECTION_NODE_HIT_PADDING / scale;
            const handleRadius = CONNECTION_HANDLE_HIT_RADIUS / scale;
            let isNearNode = false;
            let bestNodeId: string | null = null;
            let bestPriority = Number.POSITIVE_INFINITY;

            const hiddenBatchIds = hiddenBatchChildIds(nodesRef.current);
            [...nodesRef.current]
                .reverse()
                .forEach((node) => {
                    if (hiddenBatchIds.has(node.id)) return;
                    const anchor = getConnectionTargetAnchor(node, current);
                    const dx = world.x - anchor.x;
                    const dy = world.y - anchor.y;
                    const hitsHandle = dx * dx + dy * dy <= handleRadius * handleRadius;
                    const hitsInside = world.x >= node.position.x && world.x <= node.position.x + node.width && world.y >= node.position.y && world.y <= node.position.y + node.height;
                    const hitsExpanded = world.x >= node.position.x - padding && world.x <= node.position.x + node.width + padding && world.y >= node.position.y - padding && world.y <= node.position.y + node.height + padding;

                    if (!hitsHandle && !hitsInside && !hitsExpanded) return;
                    isNearNode = true;
                    if (node.id === current.nodeId || !normalizeConnection(current.nodeId, node.id, nodesRef.current, current.handleType)) return;

                    const priority = hitsInside ? 0 : hitsHandle ? 1 : 2;
                    if (priority < bestPriority) {
                        bestNodeId = node.id;
                        bestPriority = priority;
                    }
                });

            return { nodeId: bestNodeId, isNearNode };
        },
        [screenToCanvas],
    );

    const nodeById = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes]);
    // 一次遍历算出被折叠的批量子节点，避免过滤时每个节点再全表 find（原来的 O(n²) 热点）。
    const hiddenBatchChildIdSet = useMemo(() => hiddenBatchChildIds(nodes, collapsingBatchIds), [collapsingBatchIds, nodes]);
    const [soloGroupId, setSoloGroupId] = useState<string | null>(null);
    const [nodeSearchFocusKey, setNodeSearchFocusKey] = useState(0);
    const activeSoloGroupId = soloGroupId && nodeById.get(soloGroupId)?.type === CanvasNodeType.Group ? soloGroupId : null;
    const visibleHiddenIds = useMemo(() => {
        if (!activeSoloGroupId) return hiddenBatchChildIdSet;
        const keep = new Set<string>([activeSoloGroupId]);
        nodes.forEach((node) => { if (node.metadata?.groupId === activeSoloGroupId) keep.add(node.id); });
        nodes.forEach((node) => { if (node.metadata?.batchRootId && keep.has(node.metadata.batchRootId)) keep.add(node.id); });
        const hidden = new Set(hiddenBatchChildIdSet);
        nodes.forEach((node) => { if (!keep.has(node.id)) hidden.add(node.id); });
        return hidden;
    }, [activeSoloGroupId, nodes, hiddenBatchChildIdSet]);
    const visibleHiddenIdsRef = useRef(visibleHiddenIds);
    visibleHiddenIdsRef.current = visibleHiddenIds;
    const convertingDraftTaskIds = useMemo(() => {
        const taskIds = new Set<string>();
        nodes.forEach((node) => {
            if (node.type !== CanvasNodeType.Video || node.metadata?.videoDraft || !node.metadata?.videoDraftTaskId) return;
            if (node.metadata?.status === NODE_STATUS_LOADING || node.metadata?.status === "stopping") taskIds.add(node.metadata.videoDraftTaskId);
        });
        return taskIds;
    }, [nodes]);

    const visibleNodeIdsRef = useRef<Set<string>>(new Set());
    const selectVisibleNodeIds = useCallback((viewport: { x: number; y: number; k: number }, panning: boolean) => canvasVisibleNodeIds(nodes, visibleHiddenIds, viewport, size.width, size.height, panning), [nodes, visibleHiddenIds, size.width, size.height]);
    // 节点元素的缓存（见 cachedNodeElement）。被裁出可视范围的节点，缓存的元素一并清掉，不留着旧节点数据。
    const nodeElementCacheRef = useRef(new Map<string, { sig: unknown[]; element: ReactElement }>());
    const nodeCallbacksRef = useRef<{ list: unknown[]; version: number }>({ list: [], version: 0 });
    const hiddenBatchEndpointIdSet = useMemo(() => hiddenBatchChildIds(nodes), [nodes]);
    const infoNode = infoNodeId ? nodeById.get(infoNodeId) || null : null;
    const cropNode = cropNodeId ? nodeById.get(cropNodeId) || null : null;
    const audioTrimNode = audioTrimNodeId ? nodeById.get(audioTrimNodeId) || null : null;
    const audioTrimTooShort = Math.round((audioTrimEnd - audioTrimStart) * 100) < 50;

    useEffect(() => {
        setAudioTrimPlaying(false);
        const src = audioTrimNode?.metadata?.content;
        if (!src) return;

        const audio = new Audio(src);
        audioTrimRef.current = audio;
        audio.preload = "metadata";
        setAudioTrimStart(0);
        setAudioTrimEnd(0);
        setAudioTrimDuration(0);

        audio.onloadedmetadata = () => {
            const duration = Number.isFinite(audio.duration)
                ? Math.floor(audio.duration * 100) / 100
                : 0;
            setAudioTrimDuration(duration);
            setAudioTrimEnd(duration);
        };
        audio.onplay = () => setAudioTrimPlaying(true);
        audio.onpause = () => setAudioTrimPlaying(false);
        audio.onended = () => setAudioTrimPlaying(false);
        audio.onerror = () => message.error("音频加载失败");

        return () => {
            audio.pause();
            audio.removeAttribute("src");
            audio.load();
            audioTrimRef.current = null;
        };
    }, [audioTrimNode?.id, audioTrimNode?.metadata?.content, message]);

    useEffect(() => {
        if (!audioTrimPlaying) return;

        let frame = 0;
        const checkEnd = () => {
            const audio = audioTrimRef.current;
            if (!audio || audio.paused) return;

            if (audio.currentTime >= audioTrimEnd) {
                audio.pause();
            } else {
                frame = requestAnimationFrame(checkEnd);
            }
        };

        frame = requestAnimationFrame(checkEnd);
        return () => cancelAnimationFrame(frame);
    }, [audioTrimPlaying, audioTrimEnd]);

    const maskEditNode = maskEditNodeId ? nodeById.get(maskEditNodeId) || null : null;
    const maskEditConfig = maskEditNode ? buildGenerationConfig(effectiveConfig, maskEditNode, "image") : null;
    const currentMaskEditModel = maskEditModel || maskEditConfig?.model || "";
    const currentMaskEditChannelId = maskEditChannelId || maskEditConfig?.imageChannelId || "";
    const splitNode = splitNodeId ? nodeById.get(splitNodeId) || null : null;
    const upscaleNode = upscaleNodeId ? nodeById.get(upscaleNodeId) || null : null;
    const layoutNode = layoutNodeId ? nodeById.get(layoutNodeId) || null : null;
    const angleNode = angleNodeId ? nodeById.get(angleNodeId) || null : null;
    const contextMenuNode = contextMenu?.type === "node" ? nodeById.get(contextMenu.nodeId) || null : null;
    const menuSelection = contextMenuNode && selectedNodeIds.size > 1 && selectedNodeIds.has(contextMenuNode.id)
        ? nodes.filter((node) => selectedNodeIds.has(node.id) && !visibleHiddenIds.has(node.id)) : [];
    const previewNode = previewNodeId ? nodeById.get(previewNodeId) || null : null;
    const openDirectorNode = openDirectorNodeId ? nodeById.get(openDirectorNodeId) || null : null;
    const studioNode = openDirectorNode?.type === CanvasNodeType.Director ? openDirectorNode : angleNode?.metadata?.content ? angleNode : null;
    // 单选的那个节点。悬停高亮不在这里算：节点和连线自己订阅舞台 store 里的悬停节点，悬停换节点时页面不重渲染。
    const activeNodeId = selectedNodeIds.size === 1 ? Array.from(selectedNodeIds)[0] : null;
    const toolbarNode = toolbarNodeId && toolbarNodeId === activeNodeId ? nodeById.get(toolbarNodeId) || null : null;
    const dialogNodeId = requestedDialogId === activeNodeId ? activeNodeId : null;
    const batchChildCountById = useMemo(() => {
        const map = new Map<string, number>();
        nodes.forEach((node) => {
            if (node.metadata?.isBatchRoot) map.set(node.id, node.metadata.batchChildIds?.length || 0);
        });
        return map;
    }, [nodes]);
    const groupChildCountById = useMemo(() => {
        const map = new Map<string, number>();
        nodes.forEach((node) => {
            const groupId = node.metadata?.groupId;
            if (groupId) map.set(groupId, (map.get(groupId) || 0) + 1);
        });
        return map;
    }, [nodes]);
    const batchMotionById = useMemo(() => {
        const map = new Map<string, { x: number; y: number; index: number }>();
        nodes.forEach((node) => {
            const rootId = node.metadata?.batchRootId;
            if (!rootId) return;
            const root = nodeById.get(rootId);
            const index = root?.metadata?.batchChildIds?.indexOf(node.id) ?? 0;
            const stackX = root ? root.position.x + 34 + index * 14 : node.position.x;
            const stackY = root ? root.position.y + 14 + index * 8 : node.position.y;
            map.set(node.id, { x: stackX - node.position.x, y: stackY - node.position.y, index: Math.max(index, 0) });
        });
        return map;
    }, [nodeById, nodes]);
    const relatedHighlight = useMemo(() => {
        const nodeIds = new Set<string>();
        const connectionIds = new Set<string>();

        if (!activeNodeId) return { nodeIds, connectionIds };

        nodeIds.add(activeNodeId);
        connections.forEach((connection) => {
            if (connection.fromNodeId !== activeNodeId && connection.toNodeId !== activeNodeId) return;
            connectionIds.add(connection.id);
            nodeIds.add(connection.fromNodeId);
            nodeIds.add(connection.toNodeId);
        });

        return { nodeIds, connectionIds };
    }, [activeNodeId, connections]);

    // 每个节点连着的节点：节点用它和舞台 store 里的悬停节点算出自己的高亮。
    const relatedIdsByNodeId = useMemo(() => {
        const map = new Map<string, Set<string>>();
        connections.forEach((connection) => {
            if (!map.has(connection.fromNodeId)) map.set(connection.fromNodeId, new Set());
            if (!map.has(connection.toNodeId)) map.set(connection.toNodeId, new Set());
            map.get(connection.fromNodeId)!.add(connection.toNodeId);
            map.get(connection.toNodeId)!.add(connection.fromNodeId);
        });
        return map;
    }, [connections]);
    const inputResourceNodesByNodeId = useMemo(() => buildInputResourceNodesByNodeId(nodes, connections), [connections, nodes]);
    const configInputsById = useMemo(() => {
        const map = new Map<string, NodeGenerationInput[]>();
        nodes.forEach((node) => {
            if (node.type === CanvasNodeType.Config) map.set(node.id, resourceNodesToGenerationInputs(inputResourceNodesByNodeId.get(node.id) || []));
        });
        return map;
    }, [inputResourceNodesByNodeId, nodes]);
    const configInputSummaryById = useMemo(() => new Map([...configInputsById].map(([id, inputs]) => [id, getInputSummary(inputs)])), [configInputsById]);
    const directorPanoramasByNodeId = useMemo(() => {
        const map = new Map<string, CanvasDirectorPanorama[]>();
        nodes.forEach((node) => {
            if (node.type === CanvasNodeType.Director) map.set(node.id, []);
        });
        connections.forEach((connection) => {
            const target = nodeById.get(connection.toNodeId);
            const source = nodeById.get(connection.fromNodeId);
            if (target?.type !== CanvasNodeType.Director || !isCanvasImageNodeType(source?.type) || !source?.metadata?.content) return;
            map.get(target.id)?.push({
                edgeId: connection.id,
                sourceNodeId: source.id,
                imageUrl: source.metadata.content,
                fileName: source.title || "画布图片.png",
                projectionMode: source.metadata.panoramaProjection === "equirectangular" ? "equirectangular" : "backdrop",
            });
        });
        return map;
    }, [connections, nodeById, nodes]);
    const mentionReferencesByNodeId = useMemo(() => {
        const map = new Map<string, ReturnType<typeof buildAllCanvasResourceReferences>>();
        nodes.forEach((node) => {
            const inputs = inputResourceNodesByNodeId.get(node.id) || [];
            map.set(node.id, buildAllCanvasResourceReferences(inputs.length ? inputs : isCanvasReferenceNode(node) ? [node] : []));
        });
        return map;
    }, [inputResourceNodesByNodeId, nodes]);
    const mediaReferencePanel = useMemo(() => getMediaReferencePanel(dialogNodeId ? nodeById.get(dialogNodeId) : undefined, nodes, connections), [connections, dialogNodeId, nodeById, nodes]);

    const canvasPicker = useMemo(() => {
        if (!dialogNodeId) return;
        const target = dialogNodeId;
        const list = () => {
            const nodes = nodesRef.current;
            const links = connectionsRef.current;
            if (getConnectedConfigResourceNodes(target, nodes, links).length) return [];
            const node = nodes.find(item => item.id === target);
            return availableCanvasReferences(target, nodes, links).filter(item => node?.type === CanvasNodeType.Video || item.kind === "image" || item.kind === "text");
        };
        return { list, connect: (id: string) => {
            const nodes = nodesRef.current;
            const node = nodes.find(item => item.id === target);
            if (!node || !list().some(item => item.nodeId === id)) {
                message.warning("素材已变化，请重新选择");
                return;
            }
            const links = connectionsRef.current;
            if (isCanvasReferenceNode(node) && !links.some(link => link.toNodeId === target) && /@(?:图片|视频|音频|文本)1(?!\d)/.test(node.metadata?.prompt ?? "")) {
                message.warning("请先移除对当前节点自身的引用");
                return;
            }
            const link = { id: nanoid(), fromNodeId: id, toNodeId: target };
            const next = [...links, link];
            const references = mediaPromptReferences(node, nodes, next);
            if (!references.some(item => item.nodeId === id)) return;
            connectionsRef.current = next;
            setConnections(next);
            return references;
        } };
    }, [dialogNodeId, message]);

    const connectedNodesByNodeId = useMemo(() => {
        const map = new Map<string, CanvasNodeData[]>();
        connections.forEach((connection) => {
            const source = nodeById.get(connection.fromNodeId);
            if (!source || !isCanvasReferenceNode(source)) return;
            const connected = map.get(connection.toNodeId);
            if (connected) connected.push(source);
            else map.set(connection.toNodeId, [source]);
        });
        return map;
    }, [connections, nodeById]);
    const referenceConnectedNodeIds = useMemo(() => new Set([referencePickerNodeId, ...(referencePickerNodeId ? connectedNodesByNodeId.get(referencePickerNodeId)?.map((node) => node.id) || [] : [])].filter((id): id is string => Boolean(id))), [connectedNodesByNodeId, referencePickerNodeId]);
    // 两张选项表都只走一遍连线：每个节点各自扫全表连线的话，节点多时一次节点变化就要几百毫秒。
    const videoFrameOptionsByNodeId = useMemo(() => {
        const map = new Map<string, CanvasVideoFrameOption[]>();
        nodes.forEach((node) => {
            if (node.type === CanvasNodeType.Video || node.type === CanvasNodeType.Config) map.set(node.id, []);
        });
        connections.forEach((connection) => {
            const imageNode = nodeById.get(connection.fromNodeId);
            if (isCanvasImageNodeType(imageNode?.type) && imageNode?.metadata?.content) map.get(connection.toNodeId)?.push({ nodeId: imageNode.id, label: imageNode.title || "图片节点", previewUrl: imageNode.metadata.content });
        });
        return map;
    }, [connections, nodeById, nodes]);
    const videoResourceOptionsByNodeId = useMemo(() => {
        const map = new Map<string, CanvasVideoResourceOption[]>();
        nodes.forEach((node) => {
            if (node.type === CanvasNodeType.Video || node.type === CanvasNodeType.Config || node.type === CanvasNodeType.Audio) map.set(node.id, []);
        });
        connections.forEach((connection) => {
            const source = nodeById.get(connection.fromNodeId);
            if (!source) return;
            const label = source.title || source.id;
            const option: CanvasVideoResourceOption | undefined =
                source.type === CanvasNodeType.Text
                    ? (source.metadata?.content || source.metadata?.prompt || "").trim()
                        ? { nodeId: source.id, kind: "text", label, text: source.metadata?.content || source.metadata?.prompt || "" }
                        : undefined
                    : isCanvasImageNodeType(source.type) && source.metadata?.content
                      ? { nodeId: source.id, kind: "image", label, previewUrl: source.metadata.content }
                      : source.type === CanvasNodeType.Video && source.metadata?.content
                        ? { nodeId: source.id, kind: "video", label, previewUrl: source.metadata.content }
                        : source.type === CanvasNodeType.Audio && source.metadata?.content
                          ? { nodeId: source.id, kind: "audio", label }
                          : undefined;
            if (option) map.get(connection.toNodeId)?.push(option);
        });
        return map;
    }, [connections, nodeById, nodes]);
    const createNode = useCallback(
        (type: CanvasNodeType, position?: Position, textContent?: string, nodeId?: string, source?: ReturnType<typeof webSource>) => {
            const targetPosition = position || getCanvasCenter();
            const workflowRef = isCanvasImageNodeType(type) ? effectiveConfig.imageWorkflowRef : type === CanvasNodeType.Video ? effectiveConfig.videoWorkflowRef : type === CanvasNodeType.Audio ? effectiveConfig.audioWorkflowRef : undefined;
            const configMetadata =
                type === CanvasNodeType.Config
                    ? {
                        model: effectiveConfig.imageModel || effectiveConfig.model,
                        size: effectiveConfig.size,
                        count: getGenerationCount(effectiveConfig.canvasImageCount || effectiveConfig.count),
                        workflowRef: effectiveConfig.imageWorkflowRef,
                    }
                    : workflowRef ? { workflowRef } : undefined;
            const newNode = createCanvasNode(
                type,
                targetPosition,
                type === CanvasNodeType.Text && textContent !== undefined
                    ? { ...source, content: textContent, status: NODE_STATUS_SUCCESS }
                    : configMetadata,
                nodeId,
            );
            if (type === CanvasNodeType.Text && textContent !== undefined) newNode.title = textContent.slice(0, 32) || "Assistant Text";
            setNodes((prev) => [...prev, newNode]);
            setSelectedNodeIds(new Set([newNode.id]));
            setSelectedConnectionId(null);
            if (type !== CanvasNodeType.Text && type !== CanvasNodeType.Audio && type !== CanvasNodeType.Director) setDialogNodeId(newNode.id);
            return newNode.id;
        },
        [effectiveConfig.audioWorkflowRef, effectiveConfig.canvasImageCount, effectiveConfig.count, effectiveConfig.imageModel, effectiveConfig.imageWorkflowRef, effectiveConfig.model, effectiveConfig.size, effectiveConfig.videoWorkflowRef, getCanvasCenter],
    );

    const deleteNodes = useCallback(
        (ids: Set<string>) => {
            if (!ids.size) return;
            const allIds = new Set(ids);
            nodesRef.current.forEach((node) => {
                if (ids.has(node.id)) node.metadata?.batchChildIds?.forEach((childId) => allIds.add(childId));
            });
            nodesRef.current.forEach((node) => {
                if (node.metadata?.isBatchRoot && node.metadata?.batchChildIds) {
                    const allChildrenDeleted = node.metadata.batchChildIds.every((childId) => allIds.has(childId));
                    if (allChildrenDeleted) allIds.add(node.id);
                }
            });
            allIds.forEach((id) => videoFrameRequestsRef.current.delete(id));
            const removedNodes = nodesRef.current.filter((node) => allIds.has(node.id));
            const remainingNodes = nodesRef.current.filter((node) => !allIds.has(node.id));
            const removedKeys = collectImageStorageKeys(removedNodes);
            const usedKeys = collectImageStorageKeys({ nodes: remainingNodes, assets: useAssetStore.getState().assets, history: historyRef.current, lastHistory: lastHistoryRef.current });
            const disposableKeys = [...removedKeys].filter((key) => !usedKeys.has(key));
            setChatSessions((sessions) => sessions.map((session) => ({
                ...session,
                messages: session.messages.map((message) => ({
                    ...message,
                    references: message.references?.map((reference) => allIds.has(reference.id) ? {
                        ...reference,
                        dataUrl: undefined,
                        url: undefined,
                        storageKey: undefined,
                    } : reference),
                })),
            })));
            if (disposableKeys.length) void deleteStoredImages(disposableKeys).catch((error) => message.error(error instanceof Error ? error.message : "图片文件删除失败"));
            const affected = new Set(connectionsRef.current.filter(link => allIds.has(link.fromNodeId)).map(link => link.toNodeId));
            const nextConnections = connectionsRef.current.filter((connection) => !allIds.has(connection.fromNodeId) && !allIds.has(connection.toNodeId));
            const nextNodes = remainingNodes.map((remaining) => {
                const node = affected.has(remaining.id) ? preservePromptReferences(remaining, nodesRef.current, connectionsRef.current, nextConnections) : remaining;
                const nextNode = node.metadata?.groupId && allIds.has(node.metadata.groupId) ? { ...node, metadata: { ...node.metadata, groupId: undefined } } : node;
                const childIds = nextNode.metadata?.batchChildIds?.filter((childId) => !allIds.has(childId));
                if (!nextNode.metadata?.isBatchRoot || childIds?.length === nextNode.metadata.batchChildIds?.length) return nextNode;
                const primaryImageId = childIds?.includes(nextNode.metadata.primaryImageId || "") ? nextNode.metadata.primaryImageId : childIds?.[0];
                const primaryNode = remainingNodes.find((item) => item.id === primaryImageId);
                const syncPrimary = primaryImageId !== nextNode.metadata.primaryImageId && nextNode.type === CanvasNodeType.Image && !nextNode.metadata.clientTaskId;
                return {
                    ...nextNode,
                    metadata: {
                        ...nextNode.metadata,
                        batchChildIds: childIds,
                        primaryImageId,
                        status: syncPrimary ? primaryNode?.metadata?.status : nextNode.metadata.status,
                        imageTaskId: syncPrimary ? (primaryNode?.metadata?.workflowRef ? undefined : primaryNode?.metadata?.imageTaskId) : nextNode.metadata.imageTaskId,
                        workflowRef: syncPrimary ? primaryNode?.metadata?.workflowRef : nextNode.metadata.workflowRef,
                        content: primaryNode?.metadata?.content || (syncPrimary ? undefined : nextNode.metadata.content),
                        storageKey: primaryNode?.metadata?.content ? primaryNode.metadata.storageKey : syncPrimary ? "" : nextNode.metadata.storageKey,
                        bytes: primaryNode?.metadata?.content ? primaryNode.metadata.bytes : nextNode.metadata.bytes,
                        mimeType: primaryNode?.metadata?.content ? primaryNode.metadata.mimeType : nextNode.metadata.mimeType,
                        naturalWidth: primaryNode?.metadata?.naturalWidth || nextNode.metadata.naturalWidth,
                        naturalHeight: primaryNode?.metadata?.naturalHeight || nextNode.metadata.naturalHeight,
                        panoramaProjection: primaryNode?.metadata?.panoramaProjection || nextNode.metadata.panoramaProjection,
                    },
                };
            });
            nodesRef.current = nextNodes;
            connectionsRef.current = nextConnections;
            selectedNodeIdsRef.current = new Set();
            setNodes(nextNodes);
            setConnections(nextConnections);
            setSelectedNodeIds(new Set());
            setSelectedConnectionId(null);
            const hoveredId = useCanvasStageStore.getState().hoveredNodeId;
            if (hoveredId && !allIds.has(hoveredId)) useCanvasStageStore.getState().setHoveredNodeId(null);
            setToolbarNodeId((current) => (current && allIds.has(current) ? null : current));
            setDialogNodeId((current) => (current && allIds.has(current) ? null : current));
            setInfoNodeId((current) => (current && allIds.has(current) ? null : current));
            setCropNodeId((current) => (current && allIds.has(current) ? null : current));
            setMaskEditNodeId((current) => (current && allIds.has(current) ? null : current));
            setAngleNodeId((current) => (current && allIds.has(current) ? null : current));
            setPreviewNodeId((current) => (current && allIds.has(current) ? null : current));
            setRunningNodeId((current) => (current && allIds.has(current) ? null : current));
            setReferencePickerNodeId((current) => (current && allIds.has(current) ? null : current));
            setContextMenu((current) => (current?.type === "node" && allIds.has(current.nodeId) ? null : current));
            cleanupCanvasFiles({ projectId, nodes: nextNodes, chatSessions: useCanvasChatStore.getState().sessions });
        },
        [cleanupCanvasFiles, projectId],
    );

    const deleteConnection = useCallback((connectionId: string) => {
        const target = connectionsRef.current.find(link => link.id === connectionId)?.toNodeId;
        if (target) applyPanelConnections(target, connectionsRef.current.filter(connection => connection.id !== connectionId));
        setSelectedConnectionId((current) => (current === connectionId ? null : current));
        setContextMenu((current) => (current?.type === "connection" && current.connectionId === connectionId ? null : current));
    }, [applyPanelConnections]);

    const deselectCanvas = useCallback(() => {
        cancelPendingConnectionCreate();
        setSelectedNodeIds(new Set());
        setSelectedConnectionId(null);
        setContextMenu(null);
        setSelectionBox(null);
        useCanvasStageStore.getState().setHoveredNodeId(null);
        setToolbarNodeId(null);
        setDialogNodeId(null);
    }, [cancelPendingConnectionCreate]);

    const clearCanvas = useCallback(() => {
        setNodes([]);
        setConnections([]);
        setInfoNodeId(null);
        setCropNodeId(null);
        setMaskEditNodeId(null);
        setAngleNodeId(null);
        setPreviewNodeId(null);
        setRunningNodeId(null);
        setReferencePickerNodeId(null);
        deselectCanvas();
        setClearConfirmOpen(false);
        cleanupCanvasFiles({ projectId, nodes: [], chatSessions: [] });
    }, [cleanupCanvasFiles, deselectCanvas, projectId]);

    const duplicateNode = useCallback((nodeId: string, configOnly = false) => {
        const source = nodesRef.current.find((node) => node.id === nodeId);
        if (!source) return;

        let configMetadata: CanvasNodeMetadata | undefined;
        if (configOnly && source.metadata) {
            const metadata = source.metadata;
            const keys = [
                "generationMode", "model", "channelId", "workflowRef", "size", "quality", "imageOutputFormat", "count",
                "cameraControl", "excludeUpstreamText", "seconds", "vquality", "mode", "negativePrompt",
                "multiShot", "shotType", "generateAudio", "characterOrientation", "watermark",
                "audioVoice", "audioFormat", "audioSpeed", "audioInstructions",
                "grokTtsVoice", "grokTtsLanguage", "grokTtsFormat", "grokTtsSpeed",
                "glmTtsVoice", "glmTtsFormat", "glmTtsSpeed",
                "mimoTtsVoice", "mimoTtsFormat", "mimoVoiceDesignPrompt", "geminiTtsVoice",
                "miniMaxTtsVoice", "miniMaxTtsFormat", "miniMaxTtsSpeed",
                "ucloudTtsVoice", "ucloudTtsLanguage", "ucloudTtsSpeed",
            ] as const satisfies readonly (keyof CanvasNodeMetadata)[];
            configMetadata = {
                ...Object.fromEntries(keys.map((key) => [key, metadata[key]])),
                prompt: metadata.prompt?.replace(CONFIG_REFERENCE_PATTERN, ""),
                composerContent: metadata.composerContent?.replace(CONFIG_REFERENCE_PATTERN, ""),
                panoramaSourcePrompt: metadata.panoramaSourcePrompt?.replace(CONFIG_REFERENCE_PATTERN, ""),
                klingMultiPrompt: metadata.klingMultiPrompt?.map(({ duration }) => ({ duration })),
                klingElementList: metadata.klingElementList?.map(({ name, description }) => ({ name, description })),
                status: "idle",
            };
        }

        const gap = 36;
        const id = `${source.type}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const next: CanvasNodeData = {
            ...source,
            id,
            title: `${source.title} Copy`,
            position: { x: source.position.x + source.width + gap, y: source.position.y },
            metadata: configOnly ? configMetadata : source.metadata ? {
                ...source.metadata,
                ...(source.metadata.isBatchRoot || source.metadata.batchRootId ? EMPTY_BATCH_METADATA : {}),
                clientTaskId: undefined,
                taskBackend: undefined,
                ...(source.metadata.status === "stopping" || source.metadata.status === "stopped"
                    ? { status: source.metadata.content ? NODE_STATUS_SUCCESS : "idle" as const, errorDetails: undefined }
                    : {}),
            } : undefined,
        };

        setNodes((prev) => {
            const { x: startX, y } = next.position;
            const hiddenBatchIds = hiddenBatchChildIds(prev);
            let x = startX;
            for (;;) {
                const occupied = prev.find((node) =>
                    node.position.y < y + next.height && y < node.position.y + node.height &&
                    node.position.x < x + next.width + gap && x < node.position.x + node.width + gap &&
                    !hiddenBatchIds.has(node.id),
                );
                if (!occupied) return [...prev, { ...next, position: { x, y } }];
                x = occupied.position.x + occupied.width + gap;
            }
        });
        setSelectedNodeIds(new Set([id]));
        setSelectedConnectionId(null);
        setDialogNodeId(id);
    }, []);

    const createGroupFromSelection = useCallback((nodeIds?: string[]) => {
        const selectedIds = new Set(nodeIds || Array.from(selectedNodeIdsRef.current));
        const selectedNodes = nodesRef.current.filter((node) => selectedIds.has(node.id));
        if (selectedNodes.length < 2 || selectedNodes.some((node) => node.type === CanvasNodeType.Group || node.metadata?.groupId)) return null;

        const bounds = getNodeBounds(selectedNodes);
        const width = bounds.right - bounds.left + GROUP_PADDING * 2;
        const height = bounds.bottom - bounds.top + GROUP_PADDING * 2;
        const group = createCanvasNode(CanvasNodeType.Group, {
            x: bounds.left - GROUP_PADDING + width / 2,
            y: bounds.top - GROUP_PADDING + height / 2,
        });
        group.width = width;
        group.height = height;
        group.position = { x: bounds.left - GROUP_PADDING, y: bounds.top - GROUP_PADDING };

        const nextNodes = [
            ...nodesRef.current.map((node) => (selectedIds.has(node.id) ? { ...node, metadata: { ...node.metadata, groupId: group.id } } : node)),
            group,
        ];
        nodesRef.current = nextNodes;
        selectedNodeIdsRef.current = new Set([group.id]);
        setNodes(nextNodes);
        setSelectedNodeIds(new Set([group.id]));
        setSelectedConnectionId(null);
        setDialogNodeId(null);
        return group.id;
    }, []);

    const copySelectedNodes = useCallback((event: ClipboardEvent) => {
        const selectedIds = selectedNodeIdsRef.current;
        if (!selectedIds.size || !event.clipboardData) return;

        const copiedIds = new Set(selectedIds);
        nodesRef.current.forEach((node) => {
            if (node.type !== CanvasNodeType.Group || !selectedIds.has(node.id)) return;
            nodesRef.current.forEach((child) => {
                if (child.metadata?.groupId === node.id) copiedIds.add(child.id);
            });
        });

        const copiedNodes = nodesRef.current
            .filter((node) => copiedIds.has(node.id))
            .map((node) => ({
                ...node,
                position: { ...node.position },
                metadata: node.metadata ? { ...node.metadata } : undefined,
            }));

        if (!copiedNodes.length) return;

        const token = nanoid();
        event.clipboardData.setData(CANVAS_CLIPBOARD_TYPE, token);
        event.preventDefault();
        clipboardRef.current = {
            token,
            nodes: copiedNodes,
            connections: connectionsRef.current.filter((connection) => copiedIds.has(connection.fromNodeId) && copiedIds.has(connection.toNodeId)).map((connection) => ({ ...connection })),
        };
    }, []);

    const pasteCopiedNodes = useCallback((position?: Position) => {
        const clipboard = clipboardRef.current;
        if (!clipboard?.nodes.length) return false;

        const center = position ?? getCanvasCenter();
        const bounds = getNodeBounds(clipboard.nodes);
        const dx = center.x - (bounds.left + bounds.right) / 2;
        const dy = center.y - (bounds.top + bounds.bottom) / 2;
        const idMap = new Map<string, string>();
        const nextNodes = clipboard.nodes.map((node, index) => {
            const id = `${node.type}-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`;
            idMap.set(node.id, id);
            return {
                ...node,
                id,
                title: node.title.endsWith(" Copy") ? node.title : `${node.title} Copy`,
                position: {
                    x: node.position.x + dx,
                    y: node.position.y + dy,
                },
                metadata: node.metadata ? {
                    ...node.metadata,
                    clientTaskId: undefined,
                    taskBackend: undefined,
                    ...(node.metadata.status === "stopping" || node.metadata.status === "stopped"
                        ? { status: node.metadata.content ? NODE_STATUS_SUCCESS : "idle" as const, errorDetails: undefined }
                        : {}),
                } : undefined,
            };
        });

        const remapId = (id: string) => idMap.get(id) ?? id;
        const pastedNodes = nextNodes.map((node) => {
            const batch = node.metadata;
            if (batch?.batchRootId) batch.batchRootId = idMap.get(batch.batchRootId);
            if (batch?.isBatchRoot) {
                const childIds = batch.batchChildIds?.flatMap((id) => idMap.get(id) ?? []) ?? [];
                if (childIds.length) {
                    batch.batchChildIds = childIds;
                    batch.primaryImageId = batch.primaryImageId ? idMap.get(batch.primaryImageId) : undefined;
                    batch.imageBatchExpanded = true;
                    if (!batch.primaryImageId) {
                        const primary = nextNodes.find((item) => childIds.includes(item.id) && item.metadata?.content);
                        if (primary) Object.assign(node, applyBatchPrimary(node, primary));
                        else Object.assign(batch, { content: undefined, storageKey: undefined });
                    }
                } else {
                    Object.assign(batch, EMPTY_BATCH_METADATA);
                }
            }
            const groupId = node.metadata?.groupId;
            const nextGroupId = groupId ? idMap.get(groupId) : undefined;
            const metadata = node.metadata;
            if (metadata) {
                for (const key of ["firstFrameNodeId", "lastFrameNodeId", "referenceAudioNodeId", "mimoVoiceCloneAudioNodeId"] as const) {
                    const id = metadata[key];
                    if (id) metadata[key] = remapId(id);
                }
                if (metadata.klingImageNodeIds) metadata.klingImageNodeIds = metadata.klingImageNodeIds.map(remapId);
                if (metadata.klingMultiPrompt) {
                    metadata.klingMultiPrompt = metadata.klingMultiPrompt.map((item) =>
                        item.textNodeId ? { ...item, textNodeId: remapId(item.textNodeId) } : item,
                    );
                }
                if (metadata.klingElementList) {
                    metadata.klingElementList = metadata.klingElementList.map((item) =>
                        item.nodeIds ? { ...item, nodeIds: item.nodeIds.map(remapId) } : item,
                    );
                }
                if (metadata.composerContent) {
                    metadata.composerContent = metadata.composerContent.replace(
                        CONFIG_REFERENCE_PATTERN, (_, id: string) => "@[node:" + remapId(id) + "]",
                    );
                }
            }
            if (!groupId || nextGroupId) return nextGroupId ? { ...node, metadata: { ...node.metadata, groupId: nextGroupId } } : node;
            return { ...node, metadata: { ...node.metadata, groupId: undefined } };
        });

        const nextConnections = clipboard.connections.flatMap((connection, index) => {
            const fromNodeId = idMap.get(connection.fromNodeId);
            const toNodeId = idMap.get(connection.toNodeId);
            if (!fromNodeId || !toNodeId) return [];
            return [
                {
                    ...connection,
                    id: `conn-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`,
                    fromNodeId,
                    toNodeId,
                },
            ];
        });

        setNodes((prev) => [...prev, ...pastedNodes]);
        setConnections((prev) => [...prev, ...nextConnections]);
        setSelectedNodeIds(new Set(pastedNodes.map((node) => node.id)));
        setSelectedConnectionId(null);
        setContextMenu(null);
        setDialogNodeId(pastedNodes[0]?.type === CanvasNodeType.Group ? null : pastedNodes[0]?.id || null);
        return true;
    }, [getCanvasCenter]);

    const resetViewport = useCallback(() => {
        if (focusAnimationRef.current) cancelAnimationFrame(focusAnimationRef.current);
        setViewport({ x: size.width / 2, y: size.height / 2, k: 1 });
        setContextMenu(null);
    }, [setViewport, size.height, size.width]);

    const setZoomScale = useCallback(
        (scale: number) => {
            const nextScale = Math.min(Math.max(scale, 0.05), 5);
            const prev = useCanvasStageStore.getState().viewport;
            setViewport({
                x: size.width / 2 - ((size.width / 2 - prev.x) / prev.k) * nextScale,
                y: size.height / 2 - ((size.height / 2 - prev.y) / prev.k) * nextScale,
                k: nextScale,
            });
            setContextMenu(null);
        },
        [setViewport, size.height, size.width],
    );

    const applyHistory = useCallback((entry: CanvasHistoryEntry) => {
        videoFrameRequestsRef.current.clear();
        if (historyCommitTimerRef.current) {
            clearTimeout(historyCommitTimerRef.current);
            historyCommitTimerRef.current = null;
        }
        applyingHistoryRef.current = true;
        let restoredConnections = entry.connections;
        const pendingRestores: [CanvasNodeData, CanvasNodeTaskRun][] = [];
        let mediaSizeChanged = false;
        let restoredNodes = entry.nodes.map((node) => {
            const id = node.metadata?.clientTaskId;
            if (!id) {
                if (nodeTaskRunsRef.current.get(node.id)?.id) nodeTaskRunsRef.current.set(node.id, { id: "", controller: new AbortController() });
                return node;
            }
            const run: CanvasNodeTaskRun = nodeTaskRunsRef.current.get(`${node.id}:${id}`) || { id, controller: new AbortController(), backend: node.metadata?.taskBackend };
            nodeTaskRunsRef.current.set(node.id, run);
            nodeTaskRunsRef.current.set(`${node.id}:${id}`, run);
            if (run.backend || (run.task && !run.controller.signal.aborted && node.metadata?.status === NODE_STATUS_LOADING && !node.metadata.content)) pendingRestores.push([node, run]);
            const updated = fitCanvasMediaNode(node, run.mediaSize);
            mediaSizeChanged ||= updated !== node;
            return updated;
        });
        if (!mediaSizeChanged) restoredNodes = entry.nodes;
        for (const [node, run] of pendingRestores) {
            const id = node.metadata!.clientTaskId!;
            if (run.backend) restoredNodes = restoredNodes.map((item) => item.id === node.id ? { ...item, metadata: { ...item.metadata, taskBackend: run.backend } } : item);
            if (!run.task || run.controller.signal.aborted || node.metadata?.status !== NODE_STATUS_LOADING || node.metadata.content) continue;
            const startedAt = node.metadata.startedAt || Date.now();
            const size = { width: node.width, height: node.height };
            if (node.type === CanvasNodeType.Video) {
                restoredNodes = applyCanvasVideoTaskUpdate(restoredNodes, node.id, run.task as VideoResponse, buildGenerationConfig(effectiveConfig, node, "video"), startedAt, size, id);
            } else if (node.type === CanvasNodeType.Audio) {
                restoredNodes = applyCanvasAudioTaskUpdate(restoredNodes, node.id, run.task as CanvasAudioTask, startedAt, id);
            } else if (isCanvasImageNodeType(node.type)) {
                const task = run.task as CanvasImageTask;
                restoredNodes = applyCanvasImageTaskUpdate(restoredNodes, node.id, task, startedAt, size, id);
                restoredConnections = applyCanvasImageTaskConnections(restoredConnections, node.id, task, node.metadata.batchRootId);
                const root = restoredNodes.find((item) => item.id === node.metadata?.batchRootId);
                if (task.source !== "workflow" && root?.metadata?.primaryImageId === node.id) restoredNodes = applyCanvasImageTaskUpdate(restoredNodes, root.id, task, startedAt, size);
            }
        }
        // 回放撤销/重做不改图层面板当前的收起记忆，避免界面已收起但标记被旧快照改回未收起。
        const liveLayerCollapsed = new Map(nodesRef.current.map((item) => [item.id, item.metadata?.layerPanelCollapsed]));
        restoredNodes = restoredNodes.map((node) => {
            if (!node.metadata?.layers?.length || node.metadata.pixelEditComposite || (node.metadata.layerPanelCollapsed ?? undefined) === (liveLayerCollapsed.get(node.id) ?? undefined)) return node;
            return { ...node, metadata: { ...node.metadata, layerPanelCollapsed: liveLayerCollapsed.get(node.id) || undefined } };
        });
        const restoredEntry = { ...entry, nodes: restoredNodes, connections: restoredConnections };
        lastHistoryRef.current = restoredEntry;
        nodesRef.current = restoredNodes;
        connectionsRef.current = restoredConnections;
        setNodes(restoredNodes);
        setConnections(restoredConnections);
        setBackgroundMode(entry.backgroundMode);
        setShowImageInfo(entry.showImageInfo);
        setSelectedNodeIds(new Set());
        setSelectedConnectionId(null);
        setContextMenu(null);
        setReferencePickerNodeId(null);
        setTimeout(() => {
            applyingHistoryRef.current = false;
            setHistoryState({ canUndo: historyRef.current.past.length > 0, canRedo: historyRef.current.future.length > 0 });
        });
    }, [effectiveConfig]);

    const undoCanvas = useCallback(() => {
        if (historyCommitTimerRef.current) commitHistory();
        const previous = historyRef.current.past.pop();
        const current = lastHistoryRef.current;
        if (!previous || !current) return;
        historyRef.current.future.push(current);
        applyHistory(previous);
    }, [applyHistory, commitHistory]);

    const redoCanvas = useCallback(() => {
        if (historyCommitTimerRef.current) commitHistory();
        const next = historyRef.current.future.pop();
        const current = lastHistoryRef.current;
        if (!next || !current) return;
        historyRef.current.past.push(current);
        applyHistory(next);
    }, [applyHistory, commitHistory]);

    const creatingProject = useRef(false);
    useEffect(() => () => { creatingProject.current = false; }, []);
    const createAndOpenProject = useCallback(async () => {
        if (creatingProject.current) return;
        creatingProject.current = true;
        try {
            const count = await canvasProjectCount();
            if (count === undefined || !creatingProject.current || !openProject(projectId)) return;
            const id = createProject(`无限画布 ${count + 1}`);
            router.push(`/canvas/${id}`);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "新建画布失败");
        } finally {
            creatingProject.current = false;
        }
    }, [createProject, message, openProject, projectId, router]);

    const deleteCurrentProject = useCallback(() => {
        useCanvasUiStore.getState().setDeleteProjectIds([projectId]);
    }, [projectId]);

    const handleCanvasMouseDown = useCallback(
        (event: ReactPointerEvent<HTMLDivElement>) => {
            setContextMenu(null);
            setNodeCreatePosition(null);
            useCanvasStageStore.getState().setHoveredNodeId(null);
            setToolbarNodeId(null);
            setDialogNodeId(null);
            if (pendingConnectionCreateRef.current) cancelPendingConnectionCreate();
            if (event.button !== 0) return;
            setAgentReferenceNodeClick((current) => ({ ...current, nodeId: null }));

            const world = screenToCanvas(event.clientX, event.clientY);
            const nextSelectionBox = {
                startWorldX: world.x,
                startWorldY: world.y,
                currentWorldX: world.x,
                currentWorldY: world.y,
                additive: event.shiftKey,
                initialSelectedNodeIds: event.shiftKey ? Array.from(selectedNodeIdsRef.current) : [],
            };
            selectionBoxRef.current = nextSelectionBox;
            setSelectionBox(nextSelectionBox);
            if (!event.shiftKey) {
                setSelectedNodeIds(new Set());
            }

            setSelectedConnectionId(null);
        },
        [cancelPendingConnectionCreate, screenToCanvas],
    );

    const getAlignmentContext = useCallback((movingIds: Set<string>) => {
        if (!snapEnabled) return null;
        const current = nodesRef.current;
        const hidden = hiddenBatchChildIds(current);
        return createCanvasAlignmentContext(current.filter(node => !hidden.has(node.id)), movingIds);
    }, [snapEnabled]);

    // 多选缩放：返回当前选中节点的快照，供手柄按被拖节点的比例同步缩放其它选中节点。
    const getResizeTargets = useCallback(() => {
        const selected = selectedNodeIdsRef.current;
        return nodesRef.current.filter((node) => selected.has(node.id));
    }, []);

    const handleNodeMouseDown = useCallback((event: ReactMouseEvent, nodeId: string) => {
        if (event.button !== 0) return;
        event.stopPropagation();
        setContextMenu(null);
        useCanvasStageStore.getState().setHoveredNodeId(null);
        setSelectedConnectionId(null);
        const clickedGroup = nodesRef.current.find((node) => node.id === nodeId)?.type === CanvasNodeType.Group;
        if (clickedGroup) setDialogNodeId(null);

        const currentSelected = selectedNodeIdsRef.current;
        const currentNodes = nodesRef.current;
        const nextSelected = new Set(currentSelected);

        if (event.shiftKey || event.metaKey || event.ctrlKey) {
            if (nextSelected.has(nodeId)) {
                nextSelected.delete(nodeId);
            } else {
                nextSelected.add(nodeId);
            }
        } else if (!nextSelected.has(nodeId)) {
            nextSelected.clear();
            nextSelected.add(nodeId);
        }

        if (event.shiftKey || event.metaKey || event.ctrlKey || !currentSelected.has(nodeId)) setSelectedNodeIds(nextSelected);
        setAgentReferenceNodeClick((current) => ({ nodeId, version: current.version + 1 }));
        const dragIds = new Set(nextSelected);
        currentNodes.forEach((node) => {
            if (!nextSelected.has(node.id)) return;
            node.metadata?.batchChildIds?.forEach((childId) => dragIds.add(childId));
            if (node.type === CanvasNodeType.Group) {
                currentNodes.forEach((child) => {
                    if (child.metadata?.groupId === node.id) dragIds.add(child.id);
                });
            }
        });
        dragRef.current = {
            isDraggingNode: true,
            hasMoved: false,
            clickedGroupId: clickedGroup ? nodeId : null,
            toolbarNodeId: nextSelected.size === 1 && nextSelected.has(nodeId) ? nodeId : null,
            startX: event.clientX,
            startY: event.clientY,
            initialSelectedNodes: currentNodes.filter((node) => dragIds.has(node.id)).map((node) => ({ id: node.id, x: node.position.x, y: node.position.y })),
        };
    }, []);

    const finishNodeDrag = useCallback((clientX?: number, clientY?: number, altKey = false) => {
        if (rafRef.current) {
            cancelAnimationFrame(rafRef.current);
            rafRef.current = null;
        }
        if (!dragRef.current.isDraggingNode) {
            setDropTargetGroupId(null);
            return;
        }

        // 先显示选中状态，松手后再一起挂载工具栏和面板，避免分两次测量布局。
        const toolbarId = dragRef.current.toolbarNodeId;
        startTransition(() => setToolbarNodeId(toolbarId));
        if (!dragRef.current.hasMoved) {
            const drag = dragRef.current;
            drag.isDraggingNode = false;
            const clickedId = drag.clickedGroupId ?? drag.initialSelectedNodes[0]?.id;
            const clicked = drag.initialSelectedNodes.length === 1 ? nodesRef.current.find((node) => node.id === clickedId) : undefined;
            drag.initialSelectedNodes = [];
            if (clicked?.type === CanvasNodeType.Group) setDialogNodeId(null);
            else if (clicked?.type === CanvasNodeType.Text) setDialogNodeId((current) => current === clicked.id ? current : null);
            else if (clicked) startTransition(() => setDialogNodeId(clicked.metadata?.layers?.length && !clicked.metadata.pixelEditComposite && clicked.metadata.layerPanelCollapsed ? null : clicked.id));
            return;
        }
        const currentViewport = useCanvasStageStore.getState().viewport;
        const rawOffset = {
            x: clientX == null ? 0 : (clientX - dragRef.current.startX) / currentViewport.k,
            y: clientY == null ? 0 : (clientY - dragRef.current.startY) / currentViewport.k,
        };
        const { x: dx, y: dy } = calculateCanvasAlignment(
            altKey ? null : alignmentContextRef.current,
            rawOffset,
            7 / currentViewport.k,
            dragRef.current.lastPreview,
        ).offset;
        const initialPositions = dragRef.current.initialSelectedNodes;
        const { dragPositions, setDragPositions } = useCanvasStageStore.getState();
        const interrupted = clientX == null || clientY == null;

        historyPausedRef.current = false;
        nodeDraggingRef.current = false;
        useCanvasStageStore.setState({ draggingNode: false });
        // 提交位置和清空拖拽位置放进同一次同步渲染，节点不会先跳回原位再落到终点。
        flushSync(() => {
            if (!interrupted) {
                const initialById = new Map(initialPositions.map((item) => [item.id, item]));
                const movedIds = new Set(initialById.keys());
                setNodes((prev) => {
                    const moved = prev.map((node) => {
                        const initial = initialById.get(node.id);
                        return initial ? { ...node, position: { x: initial.x + dx, y: initial.y + dy } } : node;
                    });
                    const targetGroup = findGroupDropTarget(movedIds, moved);
                    if (targetGroup) return snapNodesIntoGroup(movedIds, moved, targetGroup);
                    const groups = moved.filter((node) => node.type === CanvasNodeType.Group);
                    return moved.map((node) => {
                        if (!movedIds.has(node.id) || node.type === CanvasNodeType.Group) return node;
                        const groupId = findContainingGroupId(node, groups);
                        return node.metadata?.groupId === groupId ? node : { ...node, metadata: { ...node.metadata, groupId } };
                    });
                });
            } else {
                // 失焦等中断时没有终点坐标，停在最后一次拖到的位置。
                setNodes((prev) => prev.map((node) => (dragPositions[node.id] ? { ...node, position: dragPositions[node.id] } : node)));
            }
            setDragPositions({});
        });

        dragRef.current.isDraggingNode = false;
        dragRef.current.hasMoved = false;
        dragRef.current.initialSelectedNodes = [];
        dragRef.current.dropCache = undefined;
        dragRef.current.lastPreview = undefined;
        alignmentContextRef.current = null;
        setDropTargetGroupId(null);
    }, []);

    const updateConnectionTarget = useCallback(() => {
        connectionFrameRef.current = null;
        const current = connectingParamsRef.current;
        if (!current || pendingConnectionCreateRef.current) return;
        const dropTarget = getConnectionDropTarget(pointerRef.current.x, pointerRef.current.y, current);
        connectionTargetNodeIdRef.current = dropTarget.nodeId;
        setConnectionTargetNodeId(dropTarget.nodeId);
        setMouseWorld(screenToCanvas(pointerRef.current.x, pointerRef.current.y));
    }, [getConnectionDropTarget, screenToCanvas]);

    const handleGlobalMouseMove = useCallback(
        (event: MouseEvent) => {
            if (dragRef.current.isDraggingNode) {
                // 只记录最新指针位置；全量计算合并到每帧一次，避免 mousemove 频率高于帧率时重复扫描所有节点。
                dragPointerRef.current.x = event.clientX;
                dragPointerRef.current.y = event.clientY;
                dragPointerRef.current.altKey = event.altKey;
                if (!dragRef.current.hasMoved) {
                    if (Math.abs(event.clientX - dragRef.current.startX) <= 3 && Math.abs(event.clientY - dragRef.current.startY) <= 3) return;
                    dragRef.current.hasMoved = true;
                    historyPausedRef.current = true;
                    nodeDraggingRef.current = true;
                    useCanvasStageStore.setState({ draggingNode: true });
                    alignmentContextRef.current = getAlignmentContext(new Set(dragRef.current.initialSelectedNodes.map(node => node.id)));
                }
                if (rafRef.current) return;
                rafRef.current = requestAnimationFrame(() => {
                    rafRef.current = null;
                    const drag = dragRef.current;
                    if (!drag.isDraggingNode) return;
                    const currentViewport = useCanvasStageStore.getState().viewport;
                    const rawOffset = {
                        x: (dragPointerRef.current.x - drag.startX) / currentViewport.k,
                        y: (dragPointerRef.current.y - drag.startY) / currentViewport.k,
                    };
                    const previous = drag.lastPreview;
                    const aligned = calculateCanvasAlignment(dragPointerRef.current.altKey ? null : alignmentContextRef.current, rawOffset, 7 / currentViewport.k, previous);
                    const { x: dx, y: dy } = aligned.offset;
                    const nextGuides = aligned.guides;
                    if (previous?.source === nodesRef.current && previous.offset.x === dx && previous.offset.y === dy && previous.guides.vertical === nextGuides.vertical && previous.guides.horizontal === nextGuides.horizontal && !!previous.guides.spacing === !!nextGuides.spacing) return;
                    drag.lastPreview = { source: nodesRef.current, offset: aligned.offset, guides: nextGuides };
                    const positions: Record<string, Position> = {};
                    drag.initialSelectedNodes.forEach((item) => {
                        positions[item.id] = { x: item.x + dx, y: item.y + dy };
                    });
                    const source = nodesRef.current;
                    if (drag.dropCache?.source !== source) {
                        const movedIds = new Set(Object.keys(positions));
                        const candidates = source.some((node) => node.type === CanvasNodeType.Group)
                            ? source.filter((node) => node.type === CanvasNodeType.Group || movedIds.has(node.id))
                            : [];
                        drag.dropCache = { source, candidates, movedIds };
                    }
                    const { candidates, movedIds } = drag.dropCache;
                    if (candidates.length) {
                        const previewNodes = candidates.map((node) => (movedIds.has(node.id) ? { ...node, position: positions[node.id] } : node));
                        setDropTargetGroupId(findGroupDropTarget(movedIds, previewNodes)?.id || null);
                    }
                    // 位置只写进舞台 store：每帧仅被拖动的节点和它们的连线重渲染，松手才写回 nodes。
                    useCanvasStageStore.getState().setDragPositions(positions, nextGuides);
                });
                return;
            }

            if (connectingParamsRef.current && !pendingConnectionCreateRef.current) {
                pointerRef.current = { x: event.clientX, y: event.clientY };
                if (connectionFrameRef.current == null) connectionFrameRef.current = requestAnimationFrame(updateConnectionTarget);
            }
        },
        [getAlignmentContext, updateConnectionTarget],
    );

    const updateSelectionBox = useCallback(() => {
        selectionFrameRef.current = null;
        const currentSelection = selectionBoxRef.current;
        if (!currentSelection) return;

        const world = screenToCanvas(pointerRef.current.x, pointerRef.current.y);
        const rectX = Math.min(currentSelection.startWorldX, world.x);
        const rectY = Math.min(currentSelection.startWorldY, world.y);
        const rectW = Math.abs(world.x - currentSelection.startWorldX);
        const rectH = Math.abs(world.y - currentSelection.startWorldY);
        const nextSelected = new Set<string>(currentSelection.additive ? currentSelection.initialSelectedNodeIds : []);

        const hiddenBatchIds = hiddenBatchChildIds(nodesRef.current);
        nodesRef.current.forEach((node) => {
            if (hiddenBatchIds.has(node.id)) return;
            const intersects = rectX < node.position.x + node.width && rectX + rectW > node.position.x && rectY < node.position.y + node.height && rectY + rectH > node.position.y;

            if (intersects) nextSelected.add(node.id);
        });

        const nextSelectionBox = { ...currentSelection, currentWorldX: world.x, currentWorldY: world.y };
        selectionBoxRef.current = nextSelectionBox;
        setSelectionBox(nextSelectionBox);
        // 成员没变就沿用同一个 Set：选区扫过空白处时页面不必重渲染。
        setSelectedNodeIds((current) => (current.size === nextSelected.size && [...nextSelected].every((id) => current.has(id)) ? current : nextSelected));
    }, [screenToCanvas]);

    // 指针事件可能远多于帧数：只记录最新坐标，计算和渲染按帧合并。
    const handleGlobalPointerMove = useCallback(
        (event: PointerEvent) => {
            if (!selectionBoxRef.current) return;

            if (event.buttons === 0) {
                selectionBoxRef.current = null;
                setSelectionBox(null);
                return;
            }

            pointerRef.current = { x: event.clientX, y: event.clientY };
            if (selectionFrameRef.current == null) selectionFrameRef.current = requestAnimationFrame(updateSelectionBox);
        },
        [updateSelectionBox],
    );

    const handleGlobalMouseUp = useCallback(
        (event: MouseEvent) => {
            finishNodeDrag(event.clientX, event.clientY, event.altKey);

            // 松手前补上最后一帧，选区停在指针最终位置。
            if (selectionFrameRef.current != null) {
                pointerRef.current = { x: event.clientX, y: event.clientY };
                cancelAnimationFrame(selectionFrameRef.current);
                updateSelectionBox();
            }
            if (selectionBoxRef.current) setSelectionBox(null);

            if (pendingConnectionCreateRef.current) return;

            const currentConnection = connectingParamsRef.current;
            if (currentConnection) {
                const dropTarget = getConnectionDropTarget(event.clientX, event.clientY, currentConnection);
                if (dropTarget.nodeId) {
                    connectNodes(currentConnection, dropTarget.nodeId);
                    setConnecting(null);
                } else if (dropTarget.isNearNode) {
                    message.info("请连接到其他兼容的节点");
                    setConnecting(null);
                } else {
                    setMouseWorld(screenToCanvas(event.clientX, event.clientY));
                    setPendingConnectionCreate({ connection: currentConnection, position: screenToCanvas(event.clientX, event.clientY) });
                }
            }
        },
        [connectNodes, message, finishNodeDrag, getConnectionDropTarget, screenToCanvas, setConnecting, updateSelectionBox],
    );

    useEffect(() => {
        const handlePointerUp = (event: PointerEvent) => {
            if (selectionBoxRef.current) handleGlobalMouseUp(event);
            else finishNodeDrag(Math.floor(event.clientX), Math.floor(event.clientY), event.altKey);
        };
        const cancelNodeDrag = () => {
            finishNodeDrag();
            if (!selectionBoxRef.current) return;
            if (selectionFrameRef.current != null) cancelAnimationFrame(selectionFrameRef.current);
            selectionFrameRef.current = null;
            setSelectionBox(null);
        };
        window.addEventListener("mousemove", handleGlobalMouseMove);
        window.addEventListener("mouseup", handleGlobalMouseUp);
        window.addEventListener("pointerup", handlePointerUp);
        window.addEventListener("pointercancel", cancelNodeDrag);
        window.addEventListener("blur", cancelNodeDrag);
        window.addEventListener("pointermove", handleGlobalPointerMove);
        return () => {
            window.removeEventListener("mousemove", handleGlobalMouseMove);
            window.removeEventListener("mouseup", handleGlobalMouseUp);
            window.removeEventListener("pointerup", handlePointerUp);
            window.removeEventListener("pointercancel", cancelNodeDrag);
            window.removeEventListener("blur", cancelNodeDrag);
            window.removeEventListener("pointermove", handleGlobalPointerMove);
        };
    }, [finishNodeDrag, handleGlobalMouseMove, handleGlobalMouseUp, handleGlobalPointerMove]);

    const appendImportedImageNode = useCallback((image: UploadedImage, title: string, position: Position, type: CanvasNodeType.Image | CanvasNodeType.Panorama, source?: CanvasNodeMetadata) => {
        const isPanorama = type === CanvasNodeType.Panorama;
        const size = isPanorama ? PANORAMA_NODE_SIZE : fitNodeSize(image.width, image.height);
        const id = type + "-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7);
        const newNode: CanvasNodeData = {
            id,
            type,
            title,
            position: { x: position.x - size.width / 2, y: position.y - size.height / 2 },
            width: size.width,
            height: size.height,
            metadata: isPanorama ? { ...imageMetadata(image), size: PANORAMA_IMAGE_SIZE, panoramaProjection: "equirectangular" } : { ...imageMetadata(image), ...source },
        };
        setNodes((prev) => [...prev, newNode]);
        if (source?.screenshotHash) return id;
        setSelectedNodeIds(new Set([id]));
        setSelectedConnectionId(null);
        setDialogNodeId(id);
        return id;
    }, []);

    const importReferenceImage = useCallback(async (position: Position, title: string, source: CanvasNodeMetadata, file?: File) => {
        const { sourceUrl, sourceImageUrl, screenshotHash } = source;
        const key = screenshotHash || JSON.stringify([sourceUrl, sourceImageUrl, position]);
        if (pendingImports.current.has(key)) return pendingImports.current.get(key) || undefined;
        const existing = nodesRef.current.find((node) => node.type === CanvasNodeType.Image && node.metadata?.content
            && matchesImageImport(node.metadata, source, sameCenter(node, position)));
        if (existing) return existing.id;
        pendingImports.current.set(key, null);
        const hide = file ? undefined : message.loading("正在导入网页图片…", 20);
        try {
            let blob: Blob | undefined = file;
            if (!blob) {
                if (!sourceImageUrl || getProxyUrl(sourceImageUrl) === sourceImageUrl) throw new Error("无法从本地地址采集图片");
                blob = await downloadRemoteMedia(sourceImageUrl, { signal: AbortSignal.timeout(20000), imageOnly: true });
            }
            if (!blob.type.startsWith("image/") || !blob.size || blob.size > MAX_IMPORTED_IMAGE_BYTES) throw new Error("图片格式或大小不支持");
            const bitmap = await createImageBitmap(blob);
            bitmap.close();
            const image = await uploadImage(blob);
            const id = appendImportedImageNode(image, title, position, CanvasNodeType.Image, source);
            pendingImports.current.set(key, id);
            if (!screenshotHash) message.success("已添加网页图片");
            return id;
        } catch {
            pendingImports.current.delete(key);
            message.error(screenshotHash ? "截图导入失败，请检查图片后重试" : "网页图片导入失败，请下载后拖入图片文件");
        } finally {
            hide?.();
        }
    }, [appendImportedImageNode, message]);

    const createImageFileNode = useCallback(async (file: File, position: Position, options: { choosePanoramaImport?: boolean; successMessage?: string; batchErrors?: Set<string> } = {}) => {
        const { choosePanoramaImport, successMessage, batchErrors } = options;
        const hideLoading = batchErrors ? undefined : message.loading("正在上传图片...", 0);
        try {
            if (!file.size) throw new Error("上传内容为空");
            // 存储层会为读不到尺寸的图片填默认值，先确认文件可解码。
            const preview = new Image();
            preview.src = URL.createObjectURL(file);
            try {
                await preview.decode();
            } catch {
                throw new Error("图片内容无效或已损坏");
            } finally {
                URL.revokeObjectURL(preview.src);
            }
            const image = await uploadImage(file);
            if (choosePanoramaImport && image.width === image.height * 2) {
                setPendingPanoramaImport({ image, title: file.name, position });
                return;
            }
            const id = appendImportedImageNode(image, file.name, position, CanvasNodeType.Image);
            if (successMessage) message.success(successMessage);
            return id;
        } catch (error) {
            const invalid = error instanceof Error && ["上传内容为空", "图片内容无效或已损坏"].includes(error.message);
            if (!invalid) console.error("Upload image node failed:", error);
            const reason = invalid ? error.message : "图片上传失败";
            if (batchErrors) batchErrors.add(reason);
            else message.error(reason);
        } finally {
            hideLoading?.();
        }
    }, [appendImportedImageNode, message]);

    const finishPanoramaImport = useCallback((type: CanvasNodeType.Image | CanvasNodeType.Panorama) => {
        if (!pendingPanoramaImport) return;
        setPendingPanoramaImport(null);
        appendImportedImageNode(pendingPanoramaImport.image, pendingPanoramaImport.title, pendingPanoramaImport.position, type);
    }, [appendImportedImageNode, pendingPanoramaImport]);
    const createVideoFileNode = useCallback(async (file: File, position: Position, batch = false) => {
        const hideLoading = batch ? undefined : message.loading("正在上传视频...", 0);
        try {
            const video = await uploadMediaFile(file, "video");
            const node = buildImportedVideoNode(video, file.name, position);
            setNodes((prev) => [...prev, node]);
            setSelectedNodeIds(new Set([node.id]));
            setSelectedConnectionId(null);
            setDialogNodeId(node.id);
            return node.id;
        } catch (error) {
            console.error("Upload video node failed:", error);
            if (!batch) message.error("视频上传失败");
        } finally {
            hideLoading?.();
        }
    }, [message]);

    const createAudioFileNode = useCallback(async (file: File, position: Position, batch = false) => {
        const hideLoading = batch ? undefined : message.loading("正在上传音频...", 0);
        try {
            const audio = await uploadMediaFile(file, "audio");
            const spec = NODE_DEFAULT_SIZE[CanvasNodeType.Audio];
            const id = `audio-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
            setNodes((prev) => [
                ...prev,
                {
                    id,
                    type: CanvasNodeType.Audio,
                    title: file.name,
                    position: { x: position.x - spec.width / 2, y: position.y - spec.height / 2 },
                    width: spec.width,
                    height: spec.height,
                    metadata: audioMetadata(audio),
                },
            ]);
            setSelectedNodeIds(new Set([id]));
            setSelectedConnectionId(null);
            return id;
        } catch (error) {
            console.error("Upload audio node failed:", error);
            if (!batch) message.error("音频上传失败");
        } finally {
            hideLoading?.();
        }
    }, [message]);

    const extractingAudioRef = useRef(new Set<string>());

    const extractAudio = useCallback(async (node: CanvasNodeData, trim?: { start: number; end: number }) => {
        if ((node.type !== CanvasNodeType.Video && node.type !== CanvasNodeType.Audio) || !node.metadata?.content || extractingAudioRef.current.has(node.id)) return;
        extractingAudioRef.current.add(node.id);
        if (trim) setTrimmingAudio(true);
        const hideLoading = message.loading(trim ? "正在截取音频..." : "正在分离音频...", 0);
        let input: import("mediabunny").Input | undefined;
        let conversion: import("mediabunny").Conversion | undefined;

        try {
            if (trim && (!Number.isFinite(trim.start) || !Number.isFinite(trim.end) || trim.start < 0 || Math.round((trim.end - trim.start) * 100) < 50)) {
                throw new Error("请填写有效的起止时间，至少保留 0.5 秒");
            }
            const [{ Input, ALL_FORMATS, BlobSource, Output, WavOutputFormat, BufferTarget, Conversion }, blob] = await Promise.all([
                import("mediabunny"),
                resolveMediaUrl(node.metadata.storageKey, node.metadata.content).then(downloadRemoteMedia),
            ]);
            input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
            const audioTrack = await input.getPrimaryAudioTrack();
            if (!audioTrack) throw new Error("该文件没有音轨");
            if (trim && trim.end > await audioTrack.computeDuration()) throw new Error("结束时间不能超过音频时长");

            const target = new BufferTarget();
            const output = new Output({ format: new WavOutputFormat(), target });
            conversion = await Conversion.init({
                input, output, tracks: "primary", trim,
                audio: { process: (sample) => { if (sample.timestamp < 0 && sample.timestamp > -1e-9) sample.setTimestamp(0); return sample; } },
            });
            if (!conversion.isValid) throw new Error("当前浏览器无法解码该文件的音频");
            await conversion.execute();

            const file = new File([target.buffer!], `${node.title || (trim ? "音频" : "视频")} ${trim ? "截取" : "音频"}.wav`, {
                type: "audio/wav",
            });
            const width = NODE_DEFAULT_SIZE[CanvasNodeType.Audio].width;
            hideLoading();
            const audioNodeId = await createAudioFileNode(file, {
                x: node.position.x + node.width + 96 + width / 2,
                y: node.position.y + node.height / 2,
            });

            if (audioNodeId) {
                setConnections((prev) => [
                    ...prev,
                    { id: nanoid(), fromNodeId: node.id, toNodeId: audioNodeId },
                ]);
            }
            return audioNodeId;
        } catch (error) {
            message.error(error instanceof Error ? error.message : "音频处理失败");
        } finally {
            await conversion?.cancel().catch(console.error);
            input?.dispose();
            extractingAudioRef.current.delete(node.id);
            hideLoading();
            if (trim) setTrimmingAudio(false);
        }
    }, [createAudioFileNode, message]);

    const importWebContent = useCallback((input: ReturnType<typeof readWebTransfer>, position?: Position, file?: File) => {
        if (!input) {
            message.warning("请使用单个不含账号密码的 HTTP 或 HTTPS 链接");
            return;
        }
        const { content, sourceUrl, sourceImageUrl } = input;
        if (position && sourceImageUrl) {
            void importReferenceImage(position, content, { sourceUrl, sourceImageUrl }, file);
            return;
        }
        if (!content) return;
        const key = JSON.stringify([content, sourceUrl, position]);
        if (position || sourceUrl) {
            if (pendingImports.current.has(key)) return;
            const existing = nodesRef.current.find((node) => node.type === CanvasNodeType.Text && node.metadata?.content === content
                && node.metadata.sourceUrl === sourceUrl && (!position || sameCenter(node, position)));
            if (existing) {
                setSelectedNodeIds(new Set([existing.id]));
                setSelectedConnectionId(null);
                if (!position) message.info("画布中已有该链接");
                return;
            }
        }
        const id = createNode(CanvasNodeType.Text, position, content, undefined, webSource(input));
        if (position || sourceUrl) pendingImports.current.set(key, id);
        if (!position) {
            setContextMenu(null);
            if (!sourceUrl) setDialogNodeId(id);
            message.success(sourceUrl ? "已添加链接并保存来源" : "已从剪切板添加文本");
        }
    }, [createNode, importReferenceImage, message]);

    const pasteSystemClipboard = useCallback(async (data: DataTransfer, target?: Position) => {
        let files = Array.from(data.files);
        const input = readWebTransfer(data, false);
        if (data.types.some((type) => type.startsWith("image/")) && navigator.clipboard?.read) {
            try {
                const items = await navigator.clipboard.read();
                const imageItem = items.find((item) => item.types.some((type) => type.startsWith("image/")));
                const imageType = imageItem?.types.find((type) => type.startsWith("image/"));
                if (imageItem && imageType) {
                    const blob = await imageItem.getType(imageType);
                    files = [new File([blob], "clipboard-image.png", { type: imageType })];
                }
            } catch {
                if (!files.length && !input?.content) {
                    message.warning("读取剪贴板图片失败");
                    return;
                }
            }
        }

        const mediaFiles = files.filter((file) => file.size > 0 && (file.type.startsWith("image/") || file.type.startsWith("video/")));
        if (mediaFiles.length !== files.length) message.warning("仅支持粘贴非空的图片和视频文件");
        if (mediaFiles.length) {
            const center = target ?? getCanvasCenter();
            mediaFiles.forEach((file, index) => {
                const position = { x: center.x + index * 48, y: center.y + index * 48 };
                if (file.type.startsWith("video/")) void createVideoFileNode(file, position);
                else void createImageFileNode(file, position, { successMessage: "已从剪切板添加图片" });
            });
            return;
        }

        if (!input || input.content) importWebContent(input, target);
        else if (!files.length) message.warning("剪贴板中没有可粘贴的文本、图片或视频");
    }, [createImageFileNode, importWebContent, createVideoFileNode, getCanvasCenter, message]);

    const selectAllNodes = useCallback(() => {
        const hidden = new Set(hiddenBatchChildIds(nodesRef.current));
        visibleHiddenIdsRef.current.forEach((id) => hidden.add(id));
        setSelectedNodeIds(new Set(nodesRef.current.filter((node) => !hidden.has(node.id)).map((node) => node.id)));
        setSelectedConnectionId(null);
        setContextMenu(null);
        setSelectionBox(null);
    }, []);

    const fitVisibleNodes = useCallback(() => {
        const visible = nodesRef.current.filter((node) => !visibleHiddenIdsRef.current.has(node.id));
        if (!visible.length) return resetViewport();
        const { left, top, right, bottom } = getNodeBounds(visible);
        const k = Math.min(1, (size.width * 0.8) / (right - left), (size.height * 0.75) / (bottom - top));
        if (focusAnimationRef.current) cancelAnimationFrame(focusAnimationRef.current);
        return setViewport({ x: (size.width - (left + right) * k) / 2, y: (size.height - (top + bottom) * k) / 2, k });
    }, [resetViewport, setViewport, size.height, size.width]);

    const toggleSoloGroup = useCallback((groupId: string) => {
        setContextMenu(null);
        if (activeSoloGroupId === groupId) {
            setSoloGroupId(null);
            return;
        }
        const all = nodesRef.current;
        const keep = new Set<string>([groupId]);
        all.forEach((node) => { if (node.metadata?.groupId === groupId) keep.add(node.id); });
        const members = all.filter((node) => keep.has(node.id));
        setSoloGroupId(groupId);
        setSelectedNodeIds(new Set());
        if (!members.length) return;
        const { left, top, right, bottom } = getNodeBounds(members);
        const k = Math.min(1, (size.width * 0.8) / Math.max(1, right - left), (size.height * 0.75) / Math.max(1, bottom - top));
        if (focusAnimationRef.current) cancelAnimationFrame(focusAnimationRef.current);
        setViewport({ x: (size.width - (left + right) * k) / 2, y: (size.height - (top + bottom) * k) / 2, k });
    }, [activeSoloGroupId, setViewport, size.height, size.width]);

    useEffect(() => {
        const handleShortcut = (event: KeyboardEvent | ClipboardEvent) => {
            if (inspirationOpen) return;
            if (skillReview) return;
            if (useCanvasGuide.getState().open || usePixelEditorStore.getState().open) return;
            if (canvasModalOpen) return;
            const isClipboard = event instanceof ClipboardEvent;
            const eventTarget = isClipboard ? document.activeElement : event.target;
            const target = eventTarget instanceof Element ? eventTarget : null;
            const targetNodeId = target?.closest<HTMLElement>("[data-node-id]")?.dataset.nodeId;
            const isSelectedVideo = target instanceof HTMLVideoElement && Boolean(targetNodeId && selectedNodeIdsRef.current.has(targetNodeId));
            if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement || target?.closest("[contenteditable='true']") || (target?.closest("[data-canvas-no-zoom]") && !isSelectedVideo)) return;

            if (isClipboard) {
                const data = event.clipboardData;
                if (event.defaultPrevented || !data) return;
                if (event.type === "copy") {
                    const selection = window.getSelection();
                    if (selection && !selection.isCollapsed && selection.toString()) return;
                    copySelectedNodes(event);
                    return;
                }
                event.preventDefault();
                if (data.getData(CANVAS_CLIPBOARD_TYPE) !== clipboardRef.current?.token || !pasteCopiedNodes()) void pasteSystemClipboard(data);
                return;
            }

            const key = event.key.toLowerCase();
            const isModifierShortcut = event.metaKey || event.ctrlKey;

            if (isModifierShortcut && !event.altKey && key === "z") {
                event.preventDefault();
                if (event.shiftKey) redoCanvas();
                else undoCanvas();
                return;
            }

            if (isModifierShortcut && !event.altKey && key === "y") {
                event.preventDefault();
                redoCanvas();
                return;
            }

            if (isModifierShortcut && !event.altKey && key === "a") {
                event.preventDefault();
                selectAllNodes();
                return;
            }

            if (isModifierShortcut && !event.altKey && key === "g") {
                event.preventDefault();
                createGroupFromSelection();
                return;
            }

            if (isModifierShortcut && !event.altKey && !event.shiftKey && key === "f") {
                event.preventDefault();
                setSidePanel((current) => (current.open ? current : { ...current, open: true }));
                setNodeSearchFocusKey((value) => value + 1);
                return;
            }

            if (!isModifierShortcut && event.shiftKey && key === "!") {
                event.preventDefault();
                fitVisibleNodes();
                return;
            }

            if (event.key === "Delete" || event.key === "Backspace") {
                if (selectedNodeIdsRef.current.size) {
                    deleteNodes(new Set(selectedNodeIdsRef.current));
                } else if (selectedConnectionId) {
                    deleteConnection(selectedConnectionId);
                }
            }

            if (event.key === "Escape") {
                setSoloGroupId(null);
                setSelectedNodeIds(new Set());
                setSelectedConnectionId(null);
                setContextMenu(null);
                setNodeCreatePosition(null);
                setSelectionBox(null);
                setConnecting(null);
                useCanvasStageStore.getState().setHoveredNodeId(null);
                setToolbarNodeId(null);
                setDialogNodeId(null);
                setPendingConnectionCreate(null);
            }
        };

        const shortcutEvents = ["keydown", "copy", "paste"] as const;
        shortcutEvents.forEach((type) => window.addEventListener(type, handleShortcut));
        return () => shortcutEvents.forEach((type) => window.removeEventListener(type, handleShortcut));
    }, [canvasModalOpen, copySelectedNodes, createGroupFromSelection, deleteConnection, deleteNodes, fitVisibleNodes, inspirationOpen, pasteCopiedNodes, pasteSystemClipboard, redoCanvas, selectAllNodes, selectedConnectionId, setConnecting, skillReview, undoCanvas]);

    const handleConnectStart = useCallback(
        (event: ReactMouseEvent, nodeId: string, handleType: "source" | "target") => {
            if (event.button !== 0) return;
            event.stopPropagation();
            setMouseWorld(screenToCanvas(event.clientX, event.clientY));
            setConnecting({ nodeId, handleType });
            connectionTargetNodeIdRef.current = null;
            setConnectionTargetNodeId(null);
            setSelectedConnectionId(null);
        },
        [screenToCanvas, setConnecting],
    );

    const handleNodeResize = useCallback((nodeId: string, width: number, height: number, position?: Position, loadedNode?: CanvasNodeData) => {
        if (!loadedNode) {
            setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, width, height, position: position || node.position } : node)));
            return;
        }
        const metadata = loadedNode.metadata;
        if (!width || !height || !metadata?.clientTaskId || !metadata.content || metadata.isBatchRoot || metadata.batchRootId) return;
        if (loadedNode.type !== CanvasNodeType.Image && loadedNode.type !== CanvasNodeType.Video) return;
        const mediaSize = { content: metadata.content, width, height };
        const run = nodeTaskRunsRef.current.get(`${nodeId}:${metadata.clientTaskId}`);
        if (run) {
            run.mediaSize = mediaSize;
            if (run.task && canvasTaskMediaURL(run.task) === mediaSize.content) run.task = { ...run.task, mediaSize };
        }

        if (fitCanvasMediaNode(loadedNode, mediaSize) === loadedNode) return;
        const updates = new Map<CanvasNodeData[], CanvasNodeData[]>();
        setNodes((items) => {
            const cached = updates.get(items);
            if (cached) return cached;
            let changed = false;
            const next = items.map((item) => {
                if (item.id !== nodeId || item.metadata?.clientTaskId !== metadata.clientTaskId) return item;
                const updated = fitCanvasMediaNode(item, mediaSize);
                changed ||= updated !== item;
                return updated;
            });
            const result = changed ? next : items;
            updates.set(items, result);
            if (lastHistoryRef.current?.nodes === items) lastHistoryRef.current.nodes = result;
            return result;
        });
    }, []);

    const toggleNodeFreeResize = useCallback((nodeId: string) => {
        setNodes((prev) =>
            prev.map((node) => {
                if (node.id !== nodeId) return node;
                const freeResize = !node.metadata?.freeResize;
                if (freeResize || !isCanvasImageNodeType(node.type)) return { ...node, metadata: { ...node.metadata, freeResize } };
                const ratio = (node.metadata?.naturalWidth || node.width) / (node.metadata?.naturalHeight || node.height || 1);
                const height = node.width / ratio;
                return { ...node, height, position: { x: node.position.x, y: node.position.y + node.height / 2 - height / 2 }, metadata: { ...node.metadata, freeResize } };
            }),
        );
    }, []);

    const handleNodeContentChange = useCallback((nodeId: string, content: string) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, content } } : node)));
    }, []);

    const handleNodeTitleChange = useCallback((nodeId: string, title: string) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, title } : node)));
    }, []);

    const setLayerPanelOpen = useCallback((nodeId: string, open: boolean) => {
        setNodes((prev) => prev.map((node) => {
            if (node.id !== nodeId || !node.metadata?.layers?.length || node.metadata.pixelEditComposite || Boolean(node.metadata.layerPanelCollapsed) === !open) return node;
            return { ...node, metadata: { ...node.metadata, layerPanelCollapsed: open ? undefined : true } };
        }));
        setSelectedNodeIds(new Set([nodeId]));
        setSelectedConnectionId(null);
        setDialogNodeId(open ? nodeId : null);
    }, []);

    const toggleBatchExpanded = useCallback((nodeId: string) => {
        const isExpanded = Boolean(nodesRef.current.find((node) => node.id === nodeId)?.metadata?.imageBatchExpanded);
        if (isExpanded) {
            setCollapsingBatchIds((prev) => new Set(prev).add(nodeId));
            window.setTimeout(() => {
                setCollapsingBatchIds((prev) => {
                    const next = new Set(prev);
                    next.delete(nodeId);
                    return next;
                });
            }, 320);
        } else {
            setOpeningBatchIds((prev) => new Set(prev).add(nodeId));
            window.setTimeout(() => {
                setOpeningBatchIds((prev) => {
                    const next = new Set(prev);
                    next.delete(nodeId);
                    return next;
                });
            }, 260);
        }
        setNodes((prev) =>
            prev.map((node) => {
                if (node.id !== nodeId) return node;
                return { ...node, metadata: { ...node.metadata, imageBatchExpanded: !node.metadata?.imageBatchExpanded } };
            }),
        );
    }, []);

    const setBatchPrimary = useCallback((child: CanvasNodeData) => {
        const rootId = child.metadata?.batchRootId;
        if (!rootId || !child.metadata?.content) return;
        setNodes((prev) => prev.map((node) => node.id === rootId ? applyBatchPrimary(node, child) : node));
    }, []);

    const handleNodePromptChange = useCallback((nodeId: string, prompt: string) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, metadata: node.type === CanvasNodeType.Panorama ? { ...node.metadata, prompt, panoramaSourcePrompt: prompt } : { ...node.metadata, prompt } } : node)));
    }, []);

    const handleConfigNodeChange = useCallback((nodeId: string, patch: Partial<CanvasNodeData["metadata"]>) => {
        const node = nodesRef.current.find((item) => item.id === nodeId);
        const type = node?.type;
        const isVideo = node?.type === CanvasNodeType.Video || (node?.type === CanvasNodeType.Config && node.metadata?.generationMode === "video");
        if (isVideo && patch && ("model" in patch || "channelId" in patch || "workflowRef" in patch)) {
            const meta = { ...node.metadata, ...patch };
            const config = canvasModelConfig(effectiveConfig, "video", meta);
            if (!meta.workflowRef && usesKlingFrameList(config)) {
                if (meta.firstFrameNodeId || meta.lastFrameNodeId) {
                    patch = { ...patch, klingImageNodeIds: [meta.firstFrameNodeId, meta.lastFrameNodeId].filter((id): id is string => Boolean(id)), firstFrameNodeId: undefined, lastFrameNodeId: undefined };
                }
            } else if (meta.klingImageNodeIds?.length && (meta.workflowRef || supportsVideoFrameReferences(config.model, channelProtocolForConfig(config)))) {
                const [firstFrameNodeId, lastFrameNodeId] = meta.klingImageNodeIds;
                patch = { ...patch, firstFrameNodeId, lastFrameNodeId, klingImageNodeIds: undefined };
            }
        }
        if (isVideo && patch && ("firstFrameNodeId" in patch || "lastFrameNodeId" in patch || "klingImageNodeIds" in patch)) {
            const metadata = { ...node.metadata, ...patch };
            const frames = metadata.klingImageNodeIds ?? [metadata.firstFrameNodeId, metadata.lastFrameNodeId];
            const links = connectionsRef.current;
            const ids = getContextResourceNodes(nodeId, nodesRef.current, links).map(item => item.id);
            const pinned = new Set(frames.filter((id): id is string => Boolean(id && ids.includes(id))));
            const next = pinned.size ? setNodeReferenceOrder(links, nodeId, [...pinned, ...ids.filter(id => !pinned.has(id))]) : links;
            applyPanelConnections(nodeId, next, { ...node, metadata });
        }
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? applyNodeConfigPatch(node, patch) : node)));
        if (type === CanvasNodeType.Image || type === CanvasNodeType.Video) {
            const settings = Object.fromEntries(Object.entries(patch || {}).filter(([key, value]) =>
                value !== undefined && (key === "size" || key === (type === CanvasNodeType.Image ? "quality" : "vquality"))));
            if (Object.keys(settings).length) updateGenerationDefaults(type, settings);
        }
    }, [applyPanelConnections, effectiveConfig]);

    const handleDirectorProjectChange = useCallback(
        (project: unknown) => {
            if (!openDirectorNodeId) return;
            setNodes((prev) =>
                prev.map((node) =>
                    node.id === openDirectorNodeId && node.type === CanvasNodeType.Director
                        ? { ...node, metadata: { ...node.metadata, directorProject: project } }
                        : node,
                ),
            );
        },
        [openDirectorNodeId],
    );

    const handleDirectorPanoramaRemoved = useCallback(
        ({ edgeId, sourceNodeId }: Pick<CanvasDirectorPanorama, "edgeId" | "sourceNodeId">) => {
            if (!openDirectorNodeId) return;
            const connection = connectionsRef.current.find(
                (item) => item.id === edgeId && item.fromNodeId === sourceNodeId && item.toNodeId === openDirectorNodeId,
            );
            if (!connection) return;
            setConnections((prev) => prev.filter((item) => item.id !== connection.id));
        },
        [openDirectorNodeId],
    );

    const handleDirectorCapturesSent = useCallback(
        async (directorNodeId: string, captures: CanvasDirectorCapture[]) => {
            const director = nodesRef.current.find((node) => node.id === directorNodeId && node.type === CanvasNodeType.Director);
            if (!director || captures.length === 0) return;

            const hideLoading = message.loading(captures.length > 1 ? "正在发送 " + captures.length + " 张截图到画布..." : "正在发送截图到画布...", 0);
            try {
                const images = await Promise.all(
                    captures.map(async (capture) => {
                        const image = await uploadImage(capture.dataUrl, { localOnly: true });
                        return {
                            id: nanoid(),
                            title: capture.fileName,
                            size: fitNodeSize(image.width, image.height),
                            metadata: imageMetadata(image),
                        };
                    }),
                );
                let y = getNextDirectorOutputY(director, nodesRef.current, connectionsRef.current);
                const imageNodes = images.map((image) => {
                    const node = {
                        id: image.id,
                        type: CanvasNodeType.Image,
                        title: image.title,
                        position: { x: director.position.x + director.width + 96, y },
                        width: image.size.width,
                        height: image.size.height,
                        metadata: image.metadata,
                    } satisfies CanvasNodeData;
                    y += node.height + 36;
                    return node;
                });
                setNodes((prev) => [...prev, ...imageNodes]);
                setConnections((prev) => [...prev, ...imageNodes.map((node) => ({ id: nanoid(), fromNodeId: director.id, toNodeId: node.id }))]);
                setSelectedNodeIds(new Set(imageNodes.map((node) => node.id)));
                setSelectedConnectionId(null);
                markGuideStep("used:director");
                message.success(captures.length > 1 ? "已发送 " + captures.length + " 张截图到画布" : "截图已发送到画布");
            } catch (error) {
                console.error("Send director captures to canvas failed:", error);
                message.error("截图发送到画布失败");
            } finally {
                hideLoading();
            }
        },
        [message],
    );

    const handleDirectorVideoSent = useCallback(
        async (directorNodeId: string, output: CanvasDirectorVideo) => {
            const director = nodesRef.current.find((node) => node.id === directorNodeId && node.type === CanvasNodeType.Director);
            if (!director) return;

            const hideLoading = message.loading("正在发送视频到画布...", 0);
            try {
                const uploaded = await uploadMediaFile(output.blob, "video");
                const video = {
                    ...uploaded,
                    width: uploaded.width || output.width,
                    height: uploaded.height || output.height,
                    durationMs: uploaded.durationMs || Math.round(output.durationSeconds * 1000),
                };
                const y = getNextDirectorOutputY(director, nodesRef.current, connectionsRef.current);
                const size = fitNodeSize(video.width, video.height, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
                const node = buildImportedVideoNode(video, output.fileName, {
                    x: director.position.x + director.width + 96 + size.width / 2,
                    y: y + size.height / 2,
                });
                setNodes((prev) => [...prev, node]);
                setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: director.id, toNodeId: node.id }]);
                setSelectedNodeIds(new Set([node.id]));
                setSelectedConnectionId(null);
                setDialogNodeId(node.id);
                message.success("视频已发送到画布");
            } catch (error) {
                console.error("Send director video to canvas failed:", error);
                message.error("视频发送到画布失败");
            } finally {
                hideLoading();
            }
        },
        [message],
    );

    const downloadNodeImage = useCallback((node: CanvasNodeData) => {
        if ((!isCanvasImageNodeType(node.type) && node.type !== CanvasNodeType.Video && node.type !== CanvasNodeType.Audio) || !node.metadata?.content) return;
        const basename = `canvas-${node.type}-${node.id}`;
        if (isCanvasImageNodeType(node.type)) return downloadGeneratedImage(node.metadata.content, basename, node.metadata.mimeType);
        saveAs(node.metadata.content, basename + "." + (node.type === CanvasNodeType.Video ? "mp4" : audioExtension(node.metadata.mimeType)));
    }, []);

    const disconnectNodeReference = useCallback((fromNodeId: string, toNodeId: string) => {
        applyPanelConnections(toNodeId, connectionsRef.current.filter(connection => connection.fromNodeId !== fromNodeId || connection.toNodeId !== toNodeId));
    }, [applyPanelConnections]);

    const moveNodeReference = useCallback((nodeId: string, movedId: string, targetId: string) => {
        const movableIds = mediaReferencePanel?.movableIds;
        if (nodeId !== dialogNodeId || movedId === targetId || !movableIds?.has(movedId) || !movableIds.has(targetId)) return;
        const links = connectionsRef.current;
        const ids = getContextResourceNodes(nodeId, nodesRef.current, links).map(item => item.id);
        const from = ids.indexOf(movedId);
        const to = ids.indexOf(targetId);
        if (from < 0 || to < 0) return;
        ids.splice(from, 1);
        ids.splice(to, 0, movedId);
        applyPanelConnections(nodeId, setNodeReferenceOrder(links, nodeId, ids));
    }, [applyPanelConnections, dialogNodeId, mediaReferencePanel]);

    const startNodeReferenceSelection = useCallback((nodeId: string) => {
        setReferencePickerNodeId(nodeId);
        setSelectedNodeIds(new Set([nodeId]));
        setSelectedConnectionId(null);
        setContextMenu(null);
        setToolbarNodeId(null);
        setDialogNodeId(null);
    }, []);

    const exitNodeReferenceSelection = useCallback(() => {
        if (!referencePickerNodeId) return;
        setSelectedNodeIds(new Set([referencePickerNodeId]));
        setDialogNodeId(referencePickerNodeId);
        setReferencePickerNodeId(null);
    }, [referencePickerNodeId]);

    const selectNodeReference = useCallback((fromNodeId: string) => {
        // 已连接判断直接读连线 ref，回调身份不随 nodes 变化，节点的 memo 才能命中。
        if (!referencePickerNodeId || connectionsRef.current.some((connection) => connection.fromNodeId === fromNodeId && connection.toNodeId === referencePickerNodeId)) return;
        const source = nodesRef.current.find((node) => node.id === fromNodeId);
        if (!source || !isCanvasReferenceNode(source)) return;
        applyPanelConnections(referencePickerNodeId, [...connectionsRef.current, { id: nanoid(), fromNodeId, toNodeId: referencePickerNodeId }]);
    }, [applyPanelConnections, referencePickerNodeId]);

    useEffect(() => {
        if (!referencePickerNodeId) return;
        const exit = (event: KeyboardEvent) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            event.stopImmediatePropagation();
            exitNodeReferenceSelection();
        };
        window.addEventListener("keydown", exit, true);
        return () => window.removeEventListener("keydown", exit, true);
    }, [exitNodeReferenceSelection, referencePickerNodeId]);

    const uploadNodeMediaToCloud = useCallback(async (node: CanvasNodeData) => {
        if ((node.type !== CanvasNodeType.Video && node.type !== CanvasNodeType.Audio) || !node.metadata?.content || node.metadata.storageKey?.startsWith("server:") || uploadingMediaNodeIdsRef.current.has(node.id)) return;
        uploadingMediaNodeIdsRef.current.add(node.id);
        const isAudio = node.type === CanvasNodeType.Audio;
        const mediaName = isAudio ? "音频" : "视频";
        const hideLoading = message.loading(`正在上传${mediaName}至云存储...`, 0);
        try {
            const mediaUrl = await resolveMediaUrl(node.metadata.storageKey, node.metadata.content);
            const filename = `canvas-${node.type}-${node.id}.${isAudio ? audioExtension(node.metadata.mimeType) : "mp4"}`;
            const uploaded = await uploadRemoteMediaToServer(mediaUrl, filename);
            setNodes((nodes) => nodes.some((item) => item.id === node.id && item.metadata?.content === node.metadata?.content && item.metadata?.storageKey === node.metadata?.storageKey) ? nodes.map((item) => (item.id === node.id ? {
                ...item,
                metadata: {
                    ...item.metadata,
                    content: uploaded.url,
                    storageKey: uploaded.storageKey,
                    bytes: uploaded.bytes,
                    mimeType: uploaded.mimeType,
                    naturalWidth: uploaded.width || item.metadata?.naturalWidth,
                    naturalHeight: uploaded.height || item.metadata?.naturalHeight,
                },
            } : item)) : nodes);
            message.success(`${mediaName}已上传至云存储`);
        } catch (error) {
            const errorMessage = error instanceof Error ? error.message : "";
            if (errorMessage.includes("服务端对象存储未启用") || errorMessage.includes("用户对象存储配置不完整")) {
                message.error("未添加云存储");
            } else {
                message.error(errorMessage || `${mediaName}上传失败`);
            }
        } finally {
            hideLoading();
            uploadingMediaNodeIdsRef.current.delete(node.id);
        }
    }, [message]);

    const uploadNodeImageToCloud = useCallback(async (node: CanvasNodeData) => {
        if (!isCanvasImageNodeType(node.type) || !node.metadata?.content || node.metadata.storageKey?.startsWith("server:") || uploadingImageNodeIdsRef.current.has(node.id)) return;
        uploadingImageNodeIdsRef.current.add(node.id);
        const hideLoading = message.loading("正在上传图片至云存储...", 0);
        try {
            const imageUrl = await resolveImageUrl(node.metadata.storageKey, node.metadata.content);
            const uploaded = await uploadRemoteImageToServer(imageUrl, "canvas-image-" + node.id, node.metadata.mimeType);
            setNodes((nodes) => nodes.some((item) => item.id === node.id && item.metadata?.content === node.metadata?.content && item.metadata?.storageKey === node.metadata?.storageKey) ? nodes.map((item) => (item.id === node.id ? {
                ...item,
                metadata: {
                    ...item.metadata,
                    content: uploaded.url,
                    storageKey: uploaded.storageKey,
                    bytes: uploaded.bytes,
                    mimeType: uploaded.mimeType,
                    naturalWidth: uploaded.width || item.metadata?.naturalWidth,
                    naturalHeight: uploaded.height || item.metadata?.naturalHeight,
                },
            } : item)) : nodes);
            setChatSessions((sessions) => syncAssistantReferences(sessions, [{
                ...node,
                metadata: {
                    ...node.metadata,
                    content: uploaded.url,
                    storageKey: uploaded.storageKey,
                    mimeType: uploaded.mimeType,
                },
            }], false, node));
            message.success("图片已上传至云存储");
        } catch (error) {
            const errorMessage = error instanceof Error ? error.message : "";
            if (errorMessage.includes("服务端对象存储未启用") || errorMessage.includes("用户对象存储配置不完整")) {
                message.error("未添加云存储");
            } else {
                message.error(errorMessage || "图片上传失败");
            }
        } finally {
            hideLoading();
            uploadingImageNodeIdsRef.current.delete(node.id);
        }
    }, [message]);

    const saveNodeAsset = useCallback(
        async (node: CanvasNodeData, silent = false) => {
            const origin = webSource(node.metadata);
            const url = origin.sourceUrl || origin.sourceImageUrl;
            const source = url ? new URL(url).hostname : node.metadata?.screenshotHash ? "剪贴板截图" : "Canvas";
            const metadata = { source: "canvas", nodeId: node.id, ...origin };
            const originalBlob = !node.metadata?.storageKey && node.metadata?.content?.startsWith("blob:") ? node.metadata.content : undefined;
            const previousAsset = originalBlob ? savedBlobsRef.current.get(originalBlob) : undefined;
            if (previousAsset === null) return;
            const saved = useAssetStore.getState().assets.some((asset) => {
                if ((asset.kind === "video" && node.type === CanvasNodeType.Video) || (asset.kind === "audio" && node.type === CanvasNodeType.Audio)) {
                    return node.metadata?.storageKey ? asset.data.storageKey === node.metadata.storageKey : asset.data.url === node.metadata?.content;
                }
                if (asset.metadata?.sourceUrl !== origin.sourceUrl || asset.metadata?.sourceImageUrl !== origin.sourceImageUrl) return false;
                if (asset.kind === "text" && node.type === CanvasNodeType.Text) {
                    return (url || asset.metadata?.nodeId === node.id) && asset.data.content === node.metadata?.content?.trim();
                }
                if (asset.kind !== "image" || !isCanvasImageNodeType(node.type)) return false;
                return node.metadata?.storageKey ? asset.data.storageKey === node.metadata.storageKey : asset.coverUrl === node.metadata?.content || asset.id === previousAsset;
            });
            if (saved) {
                if (!silent) message.info("已在我的素材中");
                return;
            }
            if (node.type === CanvasNodeType.Text) {
                const content = node.metadata?.content?.trim();
                if (!content) return message.error("没有可保存的文本");
                addAsset({ kind: "text", title: node.metadata?.prompt?.slice(0, 24) || (url ? node.title : "画布文本"), coverUrl: "", tags: [], source, data: { content }, metadata });
                message.success("已加入我的素材");
                return;
            }
            if (node.type === CanvasNodeType.Video) {
                if (!node.metadata?.content) return message.error("没有可保存的视频");
                addAsset({ kind: "video", title: node.metadata?.prompt?.slice(0, 24) || "画布视频", coverUrl: "", tags: [], source: "Canvas", data: { url: node.metadata.content, storageKey: node.metadata.storageKey, width: node.width, height: node.height, bytes: node.metadata.bytes || 0, mimeType: node.metadata.mimeType || "video/mp4" }, metadata: { source: "canvas", nodeId: node.id, prompt: node.metadata?.prompt } });
                message.success("已加入我的素材");
                return;
            }
            if (node.type === CanvasNodeType.Audio) {
                if (!node.metadata?.content) return message.error("没有可保存的音频");
                const { content, storageKey, bytes, mimeType, durationMs, prompt } = node.metadata;
                addAsset({ kind: "audio", title: node.title || "画布音频", coverUrl: "", tags: [], source: "Canvas", data: { url: content, storageKey, bytes, mimeType: mimeType || "audio/mpeg", durationMs }, metadata: { ...metadata, prompt } });
                message.success("已加入我的素材");
                return;
            }
            if (!node.metadata?.content) return message.error("没有可保存的图片");
            if (originalBlob) savedBlobsRef.current.set(originalBlob, null);
            try {
                const stored = originalBlob ? await uploadImage(originalBlob, { localOnly: true }) : null;
                const imageUrl = stored?.url || node.metadata.content;
                const storageKey = stored?.storageKey || node.metadata.storageKey;
                const dataUrl = storageKey ? "" : imageUrl;
                const assetId = addAsset({
                    kind: "image",
                    title: node.metadata?.prompt?.slice(0, 24) || (url || node.metadata.screenshotHash ? node.title : "画布图片"),
                    coverUrl: imageUrl,
                    tags: [],
                    source,
                    data: {
                        dataUrl,
                        storageKey,
                        width: stored?.width || node.metadata.naturalWidth || node.width,
                        height: stored?.height || node.metadata.naturalHeight || node.height,
                        bytes: stored?.bytes || node.metadata.bytes || getDataUrlByteSize(dataUrl),
                        mimeType: stored?.mimeType || node.metadata.mimeType || "image/png",
                    },
                    metadata: { ...metadata, prompt: node.metadata?.prompt },
                });
                if (originalBlob) savedBlobsRef.current.set(originalBlob, assetId);
                if (!silent) message.success("已加入我的素材");
            } catch (error) {
                if (originalBlob) savedBlobsRef.current.delete(originalBlob);
                message.error(error instanceof Error ? `图片加入素材失败：${error.message}` : "图片加入素材失败");
            }
        },
        [addAsset, message],
    );

    useEffect(() => {
        if (!projectLoaded || !effectiveConfig.autoSaveCanvasImages) {
            autoSaveInitializedRef.current = null;
            return;
        }
        if (autoSaveInitializedRef.current !== projectId) {
            autoSaveInitializedRef.current = projectId;
            const existing = new Map<string, string>();
            nodes.forEach((node) => {
                if (!isCanvasImageNodeType(node.type) || node.metadata?.isBatchRoot) return;
                const content = node.metadata?.content || "";
                const storageKey = node.metadata?.storageKey;
                if (!content && !storageKey) return;
                existing.set(node.id, `${storageKey || ""}:${content}`);
            });
            autoSavedSourcesRef.current = existing;
            autoSavedImageKeysRef.current = new Set(existing.values());
            return;
        }
        const previous = autoSavedSourcesRef.current;
        const next = new Map<string, string>();
        nodes.forEach((node) => {
            if (!isCanvasImageNodeType(node.type) || node.metadata?.isBatchRoot) return;
            const content = node.metadata?.content || "";
            const storageKey = node.metadata?.storageKey;
            if (!content && !storageKey) return;
            const source = `${storageKey || ""}:${content}`;
            next.set(node.id, source);
            if (previous.get(node.id) === source || autoSavedImageKeysRef.current.has(source)) return;
            autoSavedImageKeysRef.current.add(source);
            void saveNodeAsset(node, true);
        });
        autoSavedSourcesRef.current = next;
    }, [nodes, projectId, projectLoaded, effectiveConfig.autoSaveCanvasImages, saveNodeAsset]);

    const createImageReversePromptNodes = useCallback(
        (node: CanvasNodeData) => {
            if (!isCanvasImageNodeType(node.type) || !node.metadata?.content) {
                message.warning("图片节点为空，无法反推提示词");
                return;
            }

            const gap = 96;
            const textSpec = NODE_DEFAULT_SIZE[CanvasNodeType.Text];
            const configSpec = NODE_DEFAULT_SIZE[CanvasNodeType.Config];
            const centerY = node.position.y + node.height / 2;
            const textNode = {
                ...createCanvasNode(
                    CanvasNodeType.Text,
                    { x: node.position.x + node.width + gap + textSpec.width / 2, y: centerY },
                    { content: IMAGE_PROMPT_REVERSE_PRESET, prompt: IMAGE_PROMPT_REVERSE_PRESET, status: NODE_STATUS_SUCCESS, fontSize: 14 },
                ),
                title: "反推提示词",
            };
            const configNode = {
                ...createCanvasNode(
                    CanvasNodeType.Config,
                    { x: textNode.position.x + textNode.width + gap + configSpec.width / 2, y: centerY },
                    {
                        generationMode: "text",
                        model: effectiveConfig.textModel || effectiveConfig.model || defaultConfig.textModel,
                        count: 1,
                        composerContent: `参考图片：@[node:${node.id}]\n任务说明：@[node:${textNode.id}]`,
                    },
                ),
                title: "反推提示词配置",
            };

            setNodes((prev) => [...prev, textNode, configNode]);
            setConnections((prev) => [
                ...prev,
                { id: nanoid(), fromNodeId: node.id, toNodeId: configNode.id },
                { id: nanoid(), fromNodeId: textNode.id, toNodeId: configNode.id },
            ]);
            setSelectedNodeIds(new Set([configNode.id]));
            setSelectedConnectionId(null);
            setDialogNodeId(configNode.id);
            setContextMenu(null);
        },
        [effectiveConfig.model, effectiveConfig.textModel, message],
    );

    const cropImageNode = useCallback(async (node: CanvasNodeData, crop: CanvasImageCropRect) => {
        if (!node.metadata?.content) return;
        const cropped = await cropDataUrl(node.metadata.content, crop);
        const image = await uploadImage(cropped);
        const width = Math.min(node.width, Math.max(220, image.width));
        const childId = nanoid();
        const child: CanvasNodeData = {
            id: childId,
            type: CanvasNodeType.Image,
            title: "Cropped Image",
            position: { x: node.position.x + node.width + 96, y: node.position.y },
            width,
            height: width * (image.height / image.width),
            metadata: {
                ...imageMetadata(image),
                prompt: node.metadata?.prompt,
            },
        };
        setNodes((prev) => [...prev, child]);
        setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: childId }]);
        setSelectedNodeIds(new Set([childId]));
        setDialogNodeId(childId);
        setCropNodeId(null);
    }, []);

    const confirmPixelEdit = useCallback(async (node: CanvasNodeData, payload: PixelEditorConfirmPayload) => {
        const hideLoading = message.loading("正在合成图片...", 0);
        try {
            const image = await uploadImage(payload.composite.dataUrl);
            const size = fitNodeSize(payload.composite.width, payload.composite.height);
            const childId = nanoid();
            const child: CanvasNodeData = {
                id: childId,
                type: CanvasNodeType.Image,
                title: "像素编辑",
                position: { x: node.position.x + node.width + 96, y: node.position.y },
                width: size.width,
                height: size.height,
                // 成品图不继承源节点的提示词/参考连线，避免编辑新图时面板还显示上一张的内容。
                metadata: { ...imageMetadata(image), layers: payload.layers, pixelEditComposite: true },
            };
            setNodes((prev) => [...prev, child]);
            setSelectedNodeIds(new Set([childId]));
            setDialogNodeId(null);
            // 保存成功后关闭像素编辑弹窗，返回画布查看新节点。
            usePixelEditorStore.getState().close();
        } catch (error) {
            message.error(error instanceof Error ? error.message : "合成失败");
        } finally {
            hideLoading();
        }
    }, [message]);

    // 像素编辑弹窗：开关走独立 store，点击只通知弹窗本身，不触发画布页重渲染。
    const closePixelEditor = useCallback(() => usePixelEditorStore.getState().close(), []);
    const confirmPixelEditor = useCallback((imageId: string, payload: PixelEditorConfirmPayload) => {
        const node = nodeById.get(imageId);
        if (node) void confirmPixelEdit(node, payload);
    }, [nodeById, confirmPixelEdit]);
    const toEditorImages = useCallback((ids: string[]) => ids
        .map((id) => nodeById.get(id))
        .filter((node): node is CanvasNodeData => Boolean(node) && node!.type === CanvasNodeType.Image && Boolean(node!.metadata?.content))
        .map((node) => ({ id: node.id, title: node.title || node.metadata?.prompt?.slice(0, 12) || "图片", dataUrl: node.metadata!.content!, width: node.width, height: node.height })), [nodeById]);

    const splitImageNode = useCallback(
        async (node: CanvasNodeData, params: CanvasImageSplitParams) => {
            if (!node.metadata?.content) return;
            setSplitNodeId(null);
            const hideSplitLoading = message.loading("正在处理切图...", 0);
            let uploadedImages: UploadedImage[] = [];

            try {
                const pieces = await splitDataUrl(node.metadata.content, params);
                const rows = params.horizontalLines.length + 1;
                const columns = params.verticalLines.length + 1;
                const gap = 16;
                const cellWidth = node.width / columns;
                const cellHeight = node.height / rows;
                const startX = node.position.x + node.width + 96;
                const startY = node.position.y;
                const uploadResults = await Promise.allSettled(
                    pieces.map(async (piece) => ({
                        piece,
                        image: await uploadImage(piece.dataUrl),
                    })),
                );
                const uploadedPieces = uploadResults.flatMap((result) => result.status === "fulfilled" ? [result.value] : []);
                uploadedImages = uploadedPieces.map(({ image }) => image);
                const failedUpload = uploadResults.find((result) => result.status === "rejected");

                if (failedUpload?.status === "rejected") throw failedUpload.reason;

                const childNodes = uploadedPieces.map(({ piece, image }) => {
                    const id = nanoid();
                    return {
                        id,
                        type: CanvasNodeType.Image,
                        title: `${node.title || "图片"} ${piece.row + 1}-${piece.column + 1}`,
                        position: { x: startX + piece.column * (cellWidth + gap), y: startY + piece.row * (cellHeight + gap) },
                        width: cellWidth,
                        height: cellHeight,
                        metadata: {
                            ...imageMetadata(image),
                            prompt: node.metadata?.prompt,
                        },
                    } satisfies CanvasNodeData;
                });

                setNodes((prev) => [...prev, ...childNodes]);
                setConnections((prev) => [...prev, ...childNodes.map((child) => ({ id: nanoid(), fromNodeId: node.id, toNodeId: child.id }))]);
                setSelectedNodeIds(new Set(childNodes.map((child) => child.id)));
                setSelectedConnectionId(null);
                setDialogNodeId(null);
                uploadedImages = [];
                message.success(`已切分为 ${childNodes.length} 个子节点`);
            } catch (error) {
                let cleanupFailed = false;

                if (uploadedImages.length) {
                    try {
                        await deleteStoredImages(uploadedImages.map((image) => image.storageKey));
                    } catch {
                        cleanupFailed = true;
                    }
                }

                const errorMessage = error instanceof Error ? error.message : "切图失败";
                message.error(cleanupFailed ? `${errorMessage}；部分临时图片清理失败` : errorMessage);
            } finally {
                hideSplitLoading();
            }
        },
        [message],
    );

    const openMaskEdit = useCallback((node: CanvasNodeData, prompt = "") => {
        const nodeConfig = buildGenerationConfig(effectiveConfig, node, "image");
        setMaskEditModel(nodeConfig.model);
        setMaskEditChannelId(nodeConfig.imageChannelId || nodeConfig.activeChannelId || "");
        setMaskEditPrompt(prompt);
        setMaskEditNodeId(node.id);
    }, [effectiveConfig]);

    const maskEditImageNode = useCallback(
        async (node: CanvasNodeData, payload: CanvasImageMaskEditPayload) => {
            if (!node.metadata?.content) return;
            const baseGenerationConfig = buildGenerationConfig(effectiveConfig, node, "image");
            const generationConfig = { ...canvasModelConfig(baseGenerationConfig, "image", { model: payload.model || baseGenerationConfig.model, channelId: payload.channelId }), count: "1", size: node.metadata?.size || "auto" };
            if (!generationConfig.activeChannelId || !isAiConfigReady(generationConfig, generationConfig.model)) {
                openConfigDialog(true);
                return;
            }
            const userPrompt = payload.prompt.trim();
            const prompt = `${IMAGE_MASK_EDIT_PROMPT_PREFIX}${userPrompt}`;
            const childId = nanoid();
            const clientTaskId = `client_image_task_${nanoid()}`;
            setMaskEditNodeId(null);
            const markedReference = payload.reference;
            if (!nodesRef.current.some((item) => item.id === node.id)) return;
            const generationMetadata = buildImageGenerationMetadata("edit", generationConfig, 1, [markedReference], "局部编辑");
            const childNode: CanvasNodeData = {
                id: childId,
                type: CanvasNodeType.Image,
                title: userPrompt.slice(0, 32) || "局部编辑结果",
                position: { x: node.position.x + node.width + 96, y: node.position.y },
                width: node.width,
                height: node.height,
                metadata: { prompt, status: NODE_STATUS_LOADING, startedAt: Date.now(), progress: 0, clientTaskId, imageTaskId: clientTaskId, ...generationMetadata },
            };
            const runningRequest = Symbol();
            runningRequestRef.current = runningRequest;
            setRunningNodeId(childId);
            setNodes((prev) => [...prev, childNode]);
            setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: childId }]);
            setSelectedNodeIds(new Set([childId]));
            setSelectedConnectionId(null);
            setDialogNodeId(childId);
            try {
                const task = await submitNodeTask(childId, clientTaskId, (signal, onServerTask) => createCanvasImageTask(generationConfig, prompt, [markedReference], { signal, onServerTask, nodeId: childId, sourceId: projectId, clientTaskId, feature: "局部编辑" }));
                if (!isNodeTaskActive(childId, clientTaskId)) return;
                setNodes((prev) => applyCanvasImageTaskUpdate(prev, childId, task, childNode.metadata?.startedAt || Date.now(), { width: node.width, height: node.height }, clientTaskId));
                setConnections((prev) => isNodeTaskActive(childId, clientTaskId) ? applyCanvasImageTaskConnections(prev, childId, task) : prev);
            } catch (error) {
                if (!isNodeTaskActive(childId, clientTaskId)) return;
                const errorDetails = error instanceof Error ? error.message : "局部修改失败";
                message.error(errorDetails);
                setNodes((prev) => prev.map((item) => (item.id === childId ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_ERROR, errorDetails } } : item)));
            } finally {
                if (runningRequestRef.current === runningRequest) setRunningNodeId(null);
            }
        },
        [effectiveConfig, isAiConfigReady, message, openConfigDialog, projectId, isNodeTaskActive, submitNodeTask],
    );

    const upscaleImageNode = useCallback(async (node: CanvasNodeData, params: CanvasImageUpscaleParams) => {
        if (!node.metadata?.content) return;
        setUpscaleNodeId(null);
        const hideLoading = message.loading("正在放大图片...", 0);
        try {
            const upscaled = await upscaleDataUrl(node.metadata.content, params);
            const image = await uploadImage(upscaled);
            const size = fitNodeSize(image.width, image.height);
            const childId = nanoid();
            const child: CanvasNodeData = {
                id: childId,
                type: CanvasNodeType.Image,
                title: "Upscaled Image",
                position: { x: node.position.x + node.width + 96, y: node.position.y },
                width: size.width,
                height: size.height,
                metadata: {
                    ...imageMetadata(image),
                    prompt: node.metadata?.prompt,
                },
            };
            setNodes((prev) => [...prev, child]);
            setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: childId }]);
            setSelectedNodeIds(new Set([childId]));
            setDialogNodeId(childId);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "图片放大失败");
        } finally {
            hideLoading();
        }
    }, [message]);

    const layoutImageNode = useCallback(async (sources: CanvasNodeData[], params?: CanvasLayoutParams) => {
        const node = sources[0];
        if (!node?.metadata?.content) return;
        setLayoutNodeId(null);
        const hideLoading = message.loading("正在本地排版...", 0);
        const token = useUserStore.getState().token;
        const uploadedKeys: string[] = [];
        const currentSources = () => {
            if (!containerRef.current || token !== useUserStore.getState().token) throw new Error("画布或账号已切换");
            const byId = new Map(nodesRef.current.map(item => [item.id, item]));
            return sources.map(source => {
                const current = byId.get(source.id);
                if (!current || current.metadata?.content !== source.metadata?.content) throw new Error("原图片已删除或替换");
                return current;
            });
        };
        try {
            const layout = params
                ? await layoutImage(node.metadata.layers?.length ? await visibleCanvasImage(node) : node.metadata.content, params)
                : await layoutCollage(sources);
            currentSources();
            // 一次上传失败时等其余上传结束，再回收本次已写入的所有文件。
            const uploads = await Promise.allSettled([layout, ...layout.layers].map(async ({ dataUrl }) => {
                const uploaded = await uploadImage(dataUrl, { token });
                uploadedKeys.push(uploaded.storageKey);
                return { ...uploaded, content: uploaded.url };
            }));
            const [image, ...layerImages] = uploads.map(result => {
                if (result.status === "rejected") throw result.reason;
                return result.value;
            });
            const layers = buildCanvasNodeLayers(layerImages, layout.layers.map((layer) => layer.title));
            const size = fitNodeSize(layout.width, layout.height, 640, 640);
            const childId = nanoid();
            const child = {
                id: childId,
                type: CanvasNodeType.Image,
                title: params ? "分层排版" : "多图拼接",
                width: size.width,
                height: size.height,
                metadata: {
                    ...imageMetadata(image),
                    prompt: layout.prompt,
                    layers,
                },
            };
            const current = currentSources();
            const rightmost = current.reduce((a, b) => a.position.x + a.width >= b.position.x + b.width ? a : b);
            setNodes((prev) => [...prev, ...placeImageResults(prev, rightmost.id, child)]);
            const links = sources.map((source) => ({ id: nanoid(), fromNodeId: source.id, toNodeId: childId }));
            setConnections((prev) => [...prev, ...links]);
            setSelectedNodeIds(new Set([childId]));
            setDialogNodeId(childId);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "本地排版失败");
            if (uploadedKeys.length) await deleteStoredImages(uploadedKeys, token).catch(() => message.error("排版未完成，临时图片回收失败"));
        } finally {
            hideLoading();
        }
    }, [message]);

    const superResolveImageNode = useCallback(
        async (node: CanvasNodeData) => {
            if (!node.metadata?.content) return;
            const channelId = [...effectiveConfig.publicChannels, ...effectiveConfig.localChannels].find((channel) => channel.models?.includes(KIE_RECRAFT_UPSCALE_MODEL))?.id || "";
            if (!channelId) {
                message.error(`没有可用的 AI 超分模型，请先在后台为渠道添加 ${KIE_RECRAFT_UPSCALE_MODEL}`);
                return;
            }
            const baseGenerationConfig = buildGenerationConfig(effectiveConfig, node, "image");
            const generationConfig = { ...baseGenerationConfig, model: KIE_RECRAFT_UPSCALE_MODEL, activeChannelId: channelId, imageChannelId: channelId, count: "1", quality: "auto", size: "auto" };
            const childId = nanoid();
            const clientTaskId = `client_image_task_${nanoid()}`;
            const reference = { id: node.id, name: `image-${node.id}.png`, type: node.metadata.mimeType || "image/png", dataUrl: node.metadata.content, storageKey: node.metadata.storageKey };
            const generationMetadata = buildImageGenerationMetadata("edit", generationConfig, 1, [reference], "AI超分");
            const startedAt = Date.now();
            const childNode: CanvasNodeData = {
                id: childId,
                type: CanvasNodeType.Image,
                title: "AI 超分",
                position: { x: node.position.x + node.width + 96, y: node.position.y },
                width: node.width,
                height: node.height,
                metadata: { status: NODE_STATUS_LOADING, startedAt, progress: 0, clientTaskId, imageTaskId: clientTaskId, ...generationMetadata },
            };
            const runningRequest = Symbol();
            runningRequestRef.current = runningRequest;
            setRunningNodeId(childId);
            setNodes((prev) => [...prev, childNode]);
            setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: childId }]);
            setSelectedNodeIds(new Set([childId]));
            setSelectedConnectionId(null);
            try {
                const task = await submitNodeTask(childId, clientTaskId, (signal, onServerTask) => createCanvasImageTask(generationConfig, "", [reference], { signal, onServerTask, nodeId: childId, sourceId: projectId, clientTaskId, feature: "AI超分" }));
                if (!isNodeTaskActive(childId, clientTaskId)) return;
                setNodes((prev) => applyCanvasImageTaskUpdate(prev, childId, task, startedAt, { width: node.width, height: node.height }, clientTaskId));
                setConnections((prev) => isNodeTaskActive(childId, clientTaskId) ? applyCanvasImageTaskConnections(prev, childId, task) : prev);
            } catch (error) {
                if (!isNodeTaskActive(childId, clientTaskId)) return;
                const errorDetails = error instanceof Error ? error.message : "超分失败";
                message.error(errorDetails);
                setNodes((prev) => prev.map((item) => (item.id === childId ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_ERROR, errorDetails } } : item)));
            } finally {
                if (runningRequestRef.current === runningRequest) setRunningNodeId(null);
            }
        },
        [effectiveConfig, isNodeTaskActive, message, projectId, submitNodeTask],
    );

    const decomposeImageNodeLayers = useCallback(
        async (node: CanvasNodeData, desktop = false) => {
            if (!node.metadata?.content) return;
            // 后台「拆图层」下拉选中的模型优先；没配则按渠道自动识别拆层模型（兼容 NB3 / Seedream 拆层版 / Qwen）
            const channels = [...effectiveConfig.publicChannels, ...effectiveConfig.localChannels];
            const configured = effectiveConfig.layerModel;
            const autoModel = channels.map((channel) => channel.models?.find(isLayerDecompositionModel)).find(Boolean);
            const useConfigured = configured && configured !== DESKTOP_LAYERS && channels.some(channel => channel.models?.includes(configured));
            const model = desktop ? DESKTOP_LAYERS : useConfigured ? configured : autoModel || "";
            const channelId = desktop ? DESKTOP_LAYERS : channels.find(channel => channel.models?.includes(model))?.id;
            if (!channelId) {
                message.error("没有可用的拆层模型，请先在后台为渠道添加拆层模型（如 gemini-nano-banana-3），或在设置里指定拆图层模型");
                return;
            }
            const prompt = desktop ? "按图片内容自动拆分为 2 至 6 层，保留原图位置" : buildLayerDecompositionPrompt();
            const generationConfig = { ...buildGenerationConfig(effectiveConfig, node, "image"), model, ...(isNanoBanana3Model(model) ? { apiMode: "chat" } : {}), activeChannelId: channelId, imageChannelId: channelId, count: "1", quality: "auto", size: "auto" };
            const childId = nanoid();
            const clientTaskId = `client_image_task_${nanoid()}`;
            const reference = { id: node.id, name: `image-${node.id}.png`, type: node.metadata.mimeType || "image/png", dataUrl: node.metadata.content, storageKey: node.metadata.storageKey };
            const startedAt = Date.now();
            const childNode: CanvasNodeData = {
                id: childId,
                type: CanvasNodeType.Image,
                title: "图层组",
                position: { x: node.position.x + node.width + 96, y: node.position.y },
                width: node.width,
                height: node.height,
                // 先带上原图：完成后各层叠放显示，缩略图、导出和助手上下文继续用原图。生成信息也带上：失败后重试仍走拆层模型和渠道。
                metadata: { status: NODE_STATUS_LOADING, startedAt, progress: 0, clientTaskId, imageTaskId: clientTaskId, layerDecomposition: true, prompt, content: node.metadata.content, storageKey: node.metadata.storageKey, mimeType: node.metadata.mimeType, bytes: node.metadata.bytes, naturalWidth: node.metadata.naturalWidth, naturalHeight: node.metadata.naturalHeight, ...buildImageGenerationMetadata("edit", generationConfig, 1, [reference], "拆图层") },
            };
            const runningRequest = Symbol();
            runningRequestRef.current = runningRequest;
            setRunningNodeId(childId);
            setNodes((prev) => [...prev, childNode]);
            setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: childId }]);
            setSelectedNodeIds(new Set([childId]));
            setSelectedConnectionId(null);
            if (desktop) {
                const k = Math.min(useCanvasStageStore.getState().viewport.k, size.width * 0.8 / childNode.width, size.height * 0.62 / childNode.height);
                setViewport({ x: size.width / 2 - (childNode.position.x + childNode.width / 2) * k, y: size.height / 2 - (childNode.position.y + childNode.height / 2) * k, k });
            }
            try {
                const task = await submitNodeTask(childId, clientTaskId, (signal, onServerTask) => createCanvasImageTask(generationConfig, prompt, [reference], { signal, onServerTask, nodeId: childId, sourceId: projectId, clientTaskId, layerDecomposition: true, feature: "拆图层" }));
                if (!isNodeTaskActive(childId, clientTaskId)) return;
                setNodes((prev) => applyCanvasImageTaskUpdate(prev, childId, task, startedAt, { width: node.width, height: node.height }, clientTaskId));
            } catch (error) {
                if (!isNodeTaskActive(childId, clientTaskId)) return;
                const errorDetails = error instanceof Error ? error.message : "拆层失败";
                message.error(errorDetails);
                setNodes((prev) => prev.map((item) => (item.id === childId ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_ERROR, errorDetails } } : item)));
            } finally {
                if (runningRequestRef.current === runningRequest) setRunningNodeId(null);
            }
        },
        [effectiveConfig, isNodeTaskActive, message, projectId, setViewport, size.height, size.width, submitNodeTask],
    );

    const updateNodeLayers = useCallback((nodeId: string, update: (layers: CanvasNodeLayer[]) => CanvasNodeLayer[]) => {
        setNodes((prev) =>
            prev.map((node) => {
                const layers = node.metadata?.layers;
                if (node.id !== nodeId || !layers) return node;
                const next = update(layers);
                return next === layers ? node : { ...node, metadata: { ...node.metadata, layers: next } };
            }),
        );
    }, []);
    const setLayerVisibility = useCallback((nodeId: string, layerId: string, visible: boolean) => updateNodeLayers(nodeId, (layers) => toggleCanvasNodeLayer(layers, layerId, visible)), [updateNodeLayers]);
    const moveLayer = useCallback((nodeId: string, layerId: string, direction: -1 | 1) => updateNodeLayers(nodeId, (layers) => moveCanvasNodeLayer(layers, layerId, direction)), [updateNodeLayers]);
    const positionLayer = useCallback((nodeId: string, layerId: string, x: number, y: number) => {
        updateNodeLayers(nodeId, (layers) => layers.map((layer) => layer.id === layerId ? { ...layer, offsetX: x || undefined, offsetY: y || undefined } : layer));
    }, [updateNodeLayers]);
    const extractLayer = useCallback(
        (nodeId: string, layerId: string) => {
            const node = nodeById.get(nodeId);
            const layer = node?.metadata?.layers?.find((item) => item.id === layerId);
            if (!node || !layer) return;
            const id = nanoid();
            const size = fitNodeSize(layer.naturalWidth || node.width, layer.naturalHeight || node.height, node.width, node.height);
            setNodes((prev) => [...prev, { id, type: CanvasNodeType.Image, title: layer.title, position: { x: node.position.x + node.width + 120, y: node.position.y + (node.height - size.height) / 2 }, ...size, metadata: { status: NODE_STATUS_SUCCESS, progress: 100, content: layer.content, storageKey: layer.storageKey, mimeType: "image/png", bytes: 0, naturalWidth: layer.naturalWidth, naturalHeight: layer.naturalHeight } }]);
            setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: nodeId, toNodeId: id }]);
            setSelectedNodeIds(new Set([id]));
        },
        [nodeById],
    );
    const extractAllLayers = useCallback(
        (nodeId: string) => {
            const node = nodeById.get(nodeId);
            const layers = node?.metadata?.layers || [];
            if (!node || !layers.length) return;
            const gap = 48;
            // 面板里上面是顶层，展开后的列也从上到下对应面板顺序。
            const items = [...layers].reverse().map((layer) => ({ layer, size: fitNodeSize(layer.naturalWidth || node.width, layer.naturalHeight || node.height, node.width, node.height) }));
            const x = node.position.x + node.width + 120;
            let y = node.position.y + (node.height - (items.reduce((sum, item) => sum + item.size.height, 0) + gap * (items.length - 1))) / 2;
            const nodesToAdd: CanvasNodeData[] = [];
            const connectionsToAdd: Array<{ id: string; fromNodeId: string; toNodeId: string }> = [];
            items.forEach(({ layer, size }) => {
                const id = nanoid();
                nodesToAdd.push({ id, type: CanvasNodeType.Image, title: layer.title, position: { x, y }, ...size, metadata: { status: NODE_STATUS_SUCCESS, progress: 100, content: layer.content, storageKey: layer.storageKey, mimeType: "image/png", bytes: 0, naturalWidth: layer.naturalWidth, naturalHeight: layer.naturalHeight } });
                connectionsToAdd.push({ id: nanoid(), fromNodeId: nodeId, toNodeId: id });
                y += size.height + gap;
            });
            setNodes((prev) => [...prev, ...nodesToAdd]);
            setConnections((prev) => [...prev, ...connectionsToAdd]);
            setSelectedNodeIds(new Set(nodesToAdd.map((item) => item.id)));
        },
        [nodeById],
    );
    const handleImageMenu = async (action: ImageMenuAction) => {
        const node = contextMenuNode;
        setContextMenu(null);
        if (!node) return;
        if (action === "designer") {
            if (openDesignerRef.current) {
                if (!openDesignerRef.current()) return message.info("当前操作尚未完成，请稍后再交给AI设计师");
            } else if (resolvedAgentConfig.mode === "codex") {
                handleAgentConfigChange({ mode: "api" });
            }
            setSelectedNodeIds(new Set([node.id]));
            setSelectedConnectionId(null);
            setAgentReferenceNodeClick((current) => ({ nodeId: node.id, version: current.version + 1 }));
            setAssistantMounted(true);
            setAgentPanel((current) => ({ ...current, open: true }));
            return;
        }
        if (action === "asset") return saveNodeAsset(node);
        if (action === "save" && !node.metadata?.layers?.length) return downloadNodeImage(node);
        try {
            if (action === "copy") {
                if (!navigator.clipboard?.write || !window.ClipboardItem) throw new Error("浏览器不支持复制图片，请保存图片");
                await navigator.clipboard.write([new ClipboardItem({ "image/png": canvasImageFile(node, "png") })]);
                message.success("图片已复制");
                return;
            }
            const format = action === "save" ? "png" : action;
            const name = node.title.replace(/\.(png|jpe?g|webp|psd)$/i, "").replace(/[\\/:*?"<>|]/g, "_").slice(0, 80) || "画布图片";
            saveAs(await canvasImageFile(node, format), `${name}.${format === "jpeg" ? "jpg" : format}`);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "图片导出失败");
        }
    };
    const angleSubmissions = useRef<Promise<void>[]>([]);
    const generateAngleNode = useCallback(
        async ({ source, views, instructions, quality, size, signal }: ProductShot) => {
            const node = nodesRef.current.find((item) => item.id === source.sourceNodeId);
            if (!node || node.metadata?.content !== source.imageUrl) throw new Error("产品原图已更改，请重新选择");
            const generationConfig = { ...buildGenerationConfig(effectiveConfig, undefined, "image"), quality, size, count: "1" };
            if (!generationConfig.activeChannelId || !isAiConfigReady(generationConfig, generationConfig.model)) {
                openConfigDialog(true);
                return;
            }
            const [original] = sourceNodeReferenceImages(node);
            if (!original) throw new Error("找不到产品原图");
            const temporaryKeys: string[] = [];
            let anchor: CanvasNodeData | undefined;
            try {
                if (!original.storageKey && /^(data|blob):/.test(original.dataUrl)) {
                    original.storageKey = (await uploadImage(original.dataUrl, { localOnly: true })).storageKey;
                    temporaryKeys.push(original.storageKey);
                    signal.throwIfAborted();
                }
                signal.throwIfAborted();
                anchor = nodesRef.current.find((item) => item.id === (openDirectorNodeId || node.id));
                if (!anchor || !nodesRef.current.some((item) => item.id === node.id && item.metadata?.content === source.imageUrl)) throw new Error("产品原图已更改，请重新选择");
            } catch (error) {
                if (temporaryKeys.length) await deleteStoredImages(temporaryKeys).catch(() => message.error("临时参考图清理失败"));
                throw error;
            }
            const imageConfig = nodeSizeFromRatio(size, 360, 360) || fitNodeSize(node.width, node.height);
            const referenceImages = [original];
            const startedAt = Date.now();
            setAngleNodeId(null);
            setOpenDirectorNodeId(null);
            const outputX = anchor.position.x + anchor.width + 96;
            let outputY = getNextDirectorOutputY(anchor, nodesRef.current, connectionsRef.current);
            const column = nodesRef.current.filter((item) => item.position.x < outputX + imageConfig.width && item.position.x + item.width > outputX);
            column.sort((first, second) => first.position.y - second.position.y);
            const children = views.map(title => {
                for (const item of column) {
                    if (item.position.y >= outputY + imageConfig.height + 36) break;
                    outputY = Math.max(outputY, item.position.y + item.height + 36);
                }
                const position = { x: outputX, y: outputY };
                outputY += imageConfig.height + 36;
                const prompt = `以原图为唯一外观依据，相机围绕固定产品移动。${instructions}。目标机位：${title}。仅输出一张真实产品照片，保持产品比例、颜色、材质、商标、文字和结构，不添加无依据的接口或标识。不要拼图或只做透视变形。`;
                const clientTaskId = `client_image_task_${nanoid()}`;
                return {
                    id: nanoid(), type: CanvasNodeType.Image, title,
                    position,
                    ...imageConfig,
                    metadata: { prompt, status: NODE_STATUS_LOADING, clientTaskId, imageTaskId: clientTaskId, startedAt, progress: 0, ...buildImageGenerationMetadata("edit", generationConfig, 1, referenceImages, "换视角") },
                } satisfies CanvasNodeData;
            });
            const parentId = anchor.id;
            setNodes(prev => [...prev, ...children]);
            setConnections(prev => [...prev, ...children.map(child => ({ id: nanoid(), fromNodeId: parentId, toNodeId: child.id }))]);
            setSelectedNodeIds(new Set(children.map(child => child.id)));
            setDialogNodeId(children.length === 1 ? children[0].id : null);
            await Promise.all(children.map(async ({ id: childId, metadata: { clientTaskId, prompt } }) => {
                try {
                    const task = await submitNodeTask(childId, clientTaskId, async (signal, onServerTask) => {
                        const submissions = angleSubmissions.current;
                        if (submissions.length >= 2) {
                            while (submissions.length >= 2) await Promise.race(submissions);
                            signal.throwIfAborted();
                            if (!containerRef.current || !isNodeTaskActive(childId, clientTaskId) || !nodesRef.current.some(item => item.id === childId && item.metadata?.clientTaskId === clientTaskId)) throw new Error("机位任务已取消");
                        }
                        const request = createCanvasImageTask({ ...generationConfig }, prompt, referenceImages, { signal, onServerTask, nodeId: childId, sourceId: projectId, clientTaskId, feature: "换视角" });
                        const slot = request.then(() => undefined, () => undefined);
                        submissions.push(slot);
                        try {
                            return await request;
                        } finally {
                            submissions.splice(submissions.indexOf(slot), 1);
                        }
                    });
                    if (!isNodeTaskActive(childId, clientTaskId)) return;
                    if (!canvasTaskFailed(task.status)) markGuideStep("used:director");
                    setNodes(prev => applyCanvasImageTaskUpdate(prev, childId, task, startedAt, imageConfig, clientTaskId));
                    setConnections(prev => isNodeTaskActive(childId, clientTaskId) ? applyCanvasImageTaskConnections(prev, childId, task) : prev);
                } catch (error) {
                    if (!isNodeTaskActive(childId, clientTaskId)) return;
                    const errorDetails = error instanceof Error ? error.message : "生成失败";
                    setNodes(prev => prev.map(item => item.id === childId ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_ERROR, errorDetails } } : item));
                }
            }));
        },
        [effectiveConfig, isAiConfigReady, message, openConfigDialog, openDirectorNodeId, projectId, isNodeTaskActive, submitNodeTask],
    );

    const generatePoseImage = useCallback(
        async ({ image, prompt, objectCount }: { image: string; prompt: string; objectCount?: number }) => {
            const generationConfig = { ...buildGenerationConfig(effectiveConfig, undefined, "image"), count: "1" };
            if (!generationConfig.activeChannelId || !isAiConfigReady(generationConfig, generationConfig.model)) {
                openConfigDialog(true);
                return false;
            }
            const stored = await uploadImage(image);
            if (!stored?.storageKey) throw new Error("姿势参考图保存失败，请重试");
            const reference: ReferenceImage = {
                id: "pose-studio",
                name: "pose-reference.png",
                type: "image/png",
                dataUrl: image,
                url: stored.url,
                storageKey: stored.storageKey,
            };
            const imageConfig = nodeSizeFromRatio(generationConfig.size || "", 360, 360) || { width: 360, height: 360 };
            // Compute from live DOM rects (native scroll position) because stageStore.viewport can desync from scroller.
            const poseBaseCenter = () => {
                const worldEl = containerRef.current?.querySelector<HTMLElement>("[data-canvas-world]");
                const containerEl = containerRef.current;
                if (!worldEl || !containerEl) return getCanvasCenter();
                const wr = worldEl.getBoundingClientRect();
                const cr = containerEl.getBoundingClientRect();
                const k = useCanvasStageStore.getState().viewport.k || 1;
                return { x: (cr.left + cr.width / 2 - wr.left) / k, y: (cr.top + cr.height / 2 - wr.top) / k };
            };
            const childId = nanoid();
            const pickPoseSlot = (base: { x: number; y: number }) => {
                const offsets = [[0, 0], [1, 0], [-1, 0], [0, 1], [1, 1], [-1, 1], [0, -1], [1, -1], [-1, -1]];
                const stepX = imageConfig.width + 24;
                const stepY = imageConfig.height + 24;
                const candidates = offsets.map(([c, r]) => ({ x: base.x - imageConfig.width / 2 + c * stepX, y: base.y - imageConfig.height / 2 + r * stepY }));
                const free = candidates.find((p) => !nodesRef.current.some((n) => n.id !== childId && Math.abs(n.position.x - p.x) < stepX - 16 && Math.abs(n.position.y - p.y) < stepY - 16));
                return free || { x: base.x - imageConfig.width / 2, y: base.y - imageConfig.height / 2 + stepY };
            };
            const position = pickPoseSlot(poseBaseCenter());
            const startedAt = Date.now();
            const clientTaskId = `client_image_task_${nanoid()}`;
            const multiHint = objectCount && objectCount > 1 ? `图1共有${objectCount}个人物，必须保持${objectCount}个人的数量与各自相对位置，不要增减或合并人物。` : "";
            const finalPrompt = `以图1为人物姿势参考，保持图1人物的姿态与朝向，去除三维人偶模型的操控球与辅助元素，只输出一张成品图片，不要拼图。${multiHint}${prompt ? `人物、服装、场景与镜头要求：${prompt}` : "人物外观、服装、场景与镜头请自然补全。"}`;
            const child: CanvasNodeData = {
                id: childId,
                type: CanvasNodeType.Image,
                title: "摆姿势",
                position,
                ...imageConfig,
                metadata: { prompt: finalPrompt, status: NODE_STATUS_LOADING, clientTaskId, imageTaskId: clientTaskId, startedAt, progress: 0, ...buildImageGenerationMetadata("edit", generationConfig, 1, [reference], "摆姿势") },
            };
            setNodes((prev) => [...prev, child]);
            setSelectedNodeIds(new Set([child.id]));
            setDialogNodeId(null);
            void (async () => {
                try {
                    const task = await submitNodeTask(child.id, clientTaskId, (signal, onServerTask) =>
                        createCanvasImageTask({ ...generationConfig }, finalPrompt, [reference], { signal, onServerTask, nodeId: child.id, sourceId: projectId, clientTaskId, feature: "摆姿势" }),
                    );
                    if (!isNodeTaskActive(child.id, clientTaskId)) return;
                    setNodes((prev) => applyCanvasImageTaskUpdate(prev, child.id, task, startedAt, imageConfig, clientTaskId));
                } catch (error) {
                    if (!isNodeTaskActive(child.id, clientTaskId)) return;
                    const errorDetails = error instanceof Error ? error.message : "生成失败";
                    setNodes((prev) => prev.map((item) => item.id === child.id ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_ERROR, errorDetails } } : item));
                }
            })();
            return true;
        },
        [effectiveConfig, getCanvasCenter, isAiConfigReady, isNodeTaskActive, openConfigDialog, projectId, submitNodeTask],
    );

    const handleFontSizeChange = useCallback((nodeId: string, fontSize: number) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, fontSize } } : node)));
    }, []);

    const handleUploadRequest = useCallback((nodeId?: string, position?: Position) => {
        uploadTargetRef.current = { nodeId, position };
        if (imageInputRef.current) imageInputRef.current.multiple = !nodeId;
        imageInputRef.current?.click();
    }, []);

    const handleImageInputChange = useCallback(
        async (event: ReactChangeEvent<HTMLInputElement>) => {
            const files = Array.from(event.target.files || []);
            const file = files[0];
            const target = uploadTargetRef.current;
            if (!file || (!file.type.startsWith("image/") && !file.type.startsWith("video/") && !isAudioFile(file))) return;
            const targetNode = target?.nodeId ? nodesRef.current.find((node) => node.id === target.nodeId) : null;
            const targetRun = target?.nodeId ? nodeTaskRunsRef.current.get(target.nodeId) : undefined;
            const targetToken = targetRun?.preparing || targetRun?.generation || targetRun?.controller;
            if (isPanoramaNodeType(targetNode?.type) && !file.type.startsWith("image/")) {
                message.warning("全景图节点仅支持上传图片作为参考");
                uploadTargetRef.current = null;
                event.target.value = "";
                return;
            }

            if (target?.nodeId) {
                const hideLoading = message.loading(isAudioFile(file) ? "正在上传音频..." : file.type.startsWith("video/") ? "正在上传视频..." : "正在上传图片...", 0);
                try {
                    const audio = isAudioFile(file) ? await uploadMediaFile(file, "audio") : null;
                    const video = !audio && file.type.startsWith("video/") ? await uploadMediaFile(file, "video") : null;
                    const image = !audio && !video ? await uploadImage(file) : null;
                    const canApplyUpload = (nodeTaskRunsRef.current.get(target.nodeId)?.preparing || nodeTaskRunsRef.current.get(target.nodeId)?.generation || nodeTaskRunsRef.current.get(target.nodeId)?.controller) === targetToken && nodesRef.current.some((node) => node.id === target.nodeId);
                    if (canApplyUpload) {
                        if (targetRun && targetRun.preparing === targetToken) delete targetRun.preparing;
                        if (targetRun) nodeTaskRunsRef.current.set(target.nodeId, { id: "", controller: targetRun.controller, generation: typeof targetToken === "symbol" ? targetToken : undefined });
                        pollingImageNodeIdsRef.current.get(target.nodeId)?.abort();
                        pollingVideoNodeIdsRef.current.get(target.nodeId)?.abort();
                        pollingAudioNodeIdsRef.current.get(target.nodeId)?.abort();
                    }
                    if (audio && canApplyUpload) {
                        const spec = NODE_DEFAULT_SIZE[CanvasNodeType.Audio];
                        setNodes((prev) => (nodeTaskRunsRef.current.get(target.nodeId)?.preparing || nodeTaskRunsRef.current.get(target.nodeId)?.generation || nodeTaskRunsRef.current.get(target.nodeId)?.controller) === targetToken && prev.some((node) => node.id === target.nodeId) ? prev.map((node) => (node.id === target.nodeId ? { ...node, type: CanvasNodeType.Audio, title: file.name, position: { x: node.position.x + node.width / 2 - spec.width / 2, y: node.position.y + node.height / 2 - spec.height / 2 }, width: spec.width, height: spec.height, metadata: { ...node.metadata, ...audioMetadata(audio), clientTaskId: undefined, taskBackend: undefined, errorDetails: undefined } } : node)) : prev);
                        setSelectedNodeIds(new Set([target.nodeId]));
                        setSelectedConnectionId(null);
                    } else if (video && canApplyUpload) {
                        const nextSize = fitNodeSize(video.width || 1280, video.height || 720, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
                        setNodes((prev) => (nodeTaskRunsRef.current.get(target.nodeId)?.preparing || nodeTaskRunsRef.current.get(target.nodeId)?.generation || nodeTaskRunsRef.current.get(target.nodeId)?.controller) === targetToken && prev.some((node) => node.id === target.nodeId) ? prev.map((node) => (node.id === target.nodeId ? { ...node, type: CanvasNodeType.Video, title: file.name, position: { x: node.position.x + node.width / 2 - nextSize.width / 2, y: node.position.y + node.height / 2 - nextSize.height / 2 }, width: nextSize.width, height: nextSize.height, metadata: { ...node.metadata, ...videoMetadata(video), clientTaskId: undefined, taskBackend: undefined, errorDetails: undefined } } : node)) : prev);
                        setSelectedNodeIds(new Set([target.nodeId]));
                        setSelectedConnectionId(null);
                        setDialogNodeId(target.nodeId);
                    } else if (image && canApplyUpload) {
                        const size = fitNodeSize(image.width, image.height);
                        setNodes((prev) => (nodeTaskRunsRef.current.get(target.nodeId)?.preparing || nodeTaskRunsRef.current.get(target.nodeId)?.generation || nodeTaskRunsRef.current.get(target.nodeId)?.controller) === targetToken && prev.some((node) => node.id === target.nodeId) ?
                            prev.map((node) => {
                                if (node.id !== target.nodeId) return node;
                                const isPanorama = isPanoramaNodeType(node.type);
                                const nextSize = isPanorama ? PANORAMA_NODE_SIZE : size;
                                return {
                                    ...node,
                                    type: isPanorama ? CanvasNodeType.Panorama : CanvasNodeType.Image,
                                    title: isPanorama ? node.title : file.name,
                                    position: isPanorama ? { x: node.position.x + node.width / 2 - nextSize.width / 2, y: node.position.y + node.height / 2 - nextSize.height / 2 } : node.position,
                                    width: nextSize.width,
                                    height: nextSize.height,
                                    metadata: {
                                        ...node.metadata,
                                        ...imageMetadata(image),
                                        ...clearedImageOrigin,
                                        clientTaskId: undefined,
                                        taskBackend: undefined,
                                        errorDetails: undefined,
                                        freeResize: false,
                                        isBatchRoot: undefined,
                                        batchRootId: undefined,
                                        batchChildIds: undefined,
                                        batchUsesReferenceImages: undefined,
                                        generationType: undefined,
                                        model: isPanorama ? node.metadata?.model : undefined,
                                        size: isPanorama ? PANORAMA_IMAGE_SIZE : undefined,
                                        quality: isPanorama ? node.metadata?.quality : undefined,
                                        count: isPanorama ? node.metadata?.count : undefined,
                                        references: undefined,
                                        primaryImageId: undefined,
                                        imageBatchExpanded: undefined,
                                        imageTaskId: undefined,
                                        imageTaskResultId: undefined,
                                        panoramaSourcePrompt: isPanorama ? node.metadata?.panoramaSourcePrompt : undefined,
                                        panoramaFinalPrompt: undefined,
                                        panoramaProjection: undefined,
                                    },
                                };
                            }) : prev,
                        );
                        setSelectedNodeIds(new Set([target.nodeId]));
                        setSelectedConnectionId(null);
                        setDialogNodeId(target.nodeId);
                    }
                } catch (error) {
                    console.error("Upload node file failed:", error);
                    message.error("上传失败");
                } finally {
                    hideLoading();
                }
            } else {
                const position = target?.position || screenToCanvas((containerRef.current?.getBoundingClientRect().left || 0) + size.width / 2, (containerRef.current?.getBoundingClientRect().top || 0) + size.height / 2);
                files.forEach((item, index) => {
                    const nextPosition = { x: position.x + index * 48, y: position.y + index * 48 };
                    void (isAudioFile(item)
                        ? createAudioFileNode(item, nextPosition)
                        : item.type.startsWith("video/") ? createVideoFileNode(item, nextPosition) : createImageFileNode(item, nextPosition, { choosePanoramaImport: files.length === 1 }));
                });
            }

            uploadTargetRef.current = null;
            event.target.value = "";
        },
        [createAudioFileNode, createImageFileNode, createVideoFileNode, screenToCanvas, size.height, size.width],
    );

    function insertAssetAt(payload: InsertAssetPayload, position?: Position, nodeId?: string) {
        const source = payload.source === "asset" ? webSource(useAssetStore.getState().assets.find((asset) => asset.id === payload.assetId)?.metadata) : undefined;
        const center = position || screenToCanvas((containerRef.current?.getBoundingClientRect().left || 0) + size.width / 2, (containerRef.current?.getBoundingClientRect().top || 0) + size.height / 2);
        if (payload.kind === "text") {
            createNode(CanvasNodeType.Text, position, payload.content, nodeId, source);
            return;
        }
        if (payload.kind === "video") {
            const spec = NODE_DEFAULT_SIZE[CanvasNodeType.Video];
            const id = nodeId || `video-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
            const nextSize = fitNodeSize(payload.width || spec.width, payload.height || spec.height, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
            setNodes((prev) => [...prev, { id, type: CanvasNodeType.Video, title: payload.title, position: { x: center.x - nextSize.width / 2, y: center.y - nextSize.height / 2 }, width: nextSize.width, height: nextSize.height, metadata: { content: payload.url, storageKey: payload.storageKey, status: NODE_STATUS_SUCCESS, naturalWidth: payload.width, naturalHeight: payload.height } }]);
            setSelectedNodeIds(new Set([id]));
            setSelectedConnectionId(null);
            return;
        }
        if (payload.kind === "audio") {
            const spec = NODE_DEFAULT_SIZE[CanvasNodeType.Audio];
            const id = nodeId || `audio-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
            setNodes((prev) => [...prev, { id, type: CanvasNodeType.Audio, title: payload.title, position: { x: center.x - spec.width / 2, y: center.y - spec.height / 2 }, width: spec.width, height: spec.height, metadata: { content: payload.url, storageKey: payload.storageKey, status: NODE_STATUS_SUCCESS, bytes: payload.bytes, mimeType: payload.mimeType || "audio/mpeg", durationMs: payload.durationMs } }]);
            setSelectedNodeIds(new Set([id]));
            setSelectedConnectionId(null);
            return;
        }
        return insertAssistantImage({ id: nodeId || `asset-${Date.now()}`, prompt: payload.title, dataUrl: payload.dataUrl, storageKey: payload.storageKey, source: payload.source }, position, nodeId, source);
    }

    async function handleAnonymousInputChange(event: ReactChangeEvent<HTMLInputElement>) {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (!file || (!file.type.startsWith("image/") && !file.type.startsWith("video/") && !isAudioFile(file))) return;

        const metadataUrl = file.type.startsWith("video/") ? URL.createObjectURL(file) : "";
        const hideLoading = message.loading("正在匿名上传素材...", 0);
        try {
            const [url, videoMeta] = await Promise.all([uploadAnonymousTemporaryFile(file), metadataUrl ? readVideoMeta(metadataUrl) : null]);
            const payload: InsertAssetPayload = isAudioFile(file)
                ? { kind: "audio", url, title: file.name, bytes: file.size, mimeType: file.type }
                : file.type.startsWith("video/")
                    ? { kind: "video", url, title: file.name, width: videoMeta?.width, height: videoMeta?.height }
                    : { kind: "image", dataUrl: url, title: file.name };
            await insertAssetAt(payload);
            message.success("匿名上传成功，文件将在 7 天后自动删除");
        } catch (error) {
            message.error((error as Error).message);
        } finally {
            if (metadataUrl) URL.revokeObjectURL(metadataUrl);
            hideLoading();
        }
    }

    const handleDrop = useCallback(
        async (event: ReactDragEvent<HTMLDivElement>) => {
            event.preventDefault();
            const payload = draggedAssetPayloadRef.current;
            if (event.dataTransfer.getData(CANVAS_ASSET_DRAG_TYPE) && payload) {
                void insertAssetAt(payload, screenToCanvas(event.clientX, event.clientY));
                return;
            }
            const dropped = Array.from(event.dataTransfer.files);
            const pos = screenToCanvas(event.clientX, event.clientY);
            if (!dropped.length) {
                if (!(event.target as Element).closest("[data-node-id], [data-canvas-no-zoom]")) importWebContent(readWebTransfer(event.dataTransfer, true), pos);
                return;
            }
            const files = dropped.filter(item => item.type.startsWith("image/") || item.type.startsWith("video/") || isAudioFile(item));
            if (!files.length) {
                message.warning("已跳过 " + dropped.length + " 个文件，仅支持图片、视频和音频");
                return;
            }
            const batch = dropped.length > 1;
            if (!batch && files[0].type.startsWith("image/")) {
                const input = readWebTransfer(event.dataTransfer, true);
                if (input?.sourceImageUrl) return importWebContent(input, pos, files[0]);
            }
            const hideLoading = batch ? message.loading("正在导入 " + files.length + " 个文件…", 0) : undefined;
            const batchErrors = batch ? new Set<string>() : undefined;
            try {
                const ids = await Promise.all(files.map((item, index) => {
                    const nextPosition = { x: pos.x + index * 48, y: pos.y + index * 48 };
                    if (isAudioFile(item)) return createAudioFileNode(item, nextPosition, batch);
                    if (item.type.startsWith("video/")) return createVideoFileNode(item, nextPosition, batch);
                    return createImageFileNode(item, nextPosition, { choosePanoramaImport: !batch, batchErrors });
                }));
                if (!batch) return;
                const added = ids.filter(Boolean).length;
                const failed = files.length - added;
                const skipped = dropped.length - files.length;
                const summary = "新增 " + added + " 个节点，失败 " + failed + " 个，跳过 " + skipped + " 个";
                if (failed || skipped) message.warning([summary, ...(batchErrors ?? [])].join("，"));
                else message.success(summary);
            } finally {
                hideLoading?.();
            }
        },
        [createAudioFileNode, createImageFileNode, importWebContent, createVideoFileNode, insertAssetAt, message, screenToCanvas],
    );

    const pasteAssistantImage = useCallback(
        async (file: File) => {
            if (!file.size || file.size > MAX_IMPORTED_IMAGE_BYTES) {
                message.error("请粘贴不超过 32 MB 的非空截图");
                return;
            }
            try {
                const hash = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
                const screenshotHash = btoa(String.fromCharCode(...new Uint8Array(hash)));
                return importReferenceImage(getCanvasCenter(), "剪贴板截图", { screenshotHash }, file);
            } catch {
                message.error("无法读取截图，请在 HTTPS 或 localhost 下重试");
            }
        },
        [getCanvasCenter, importReferenceImage, message],
    );

    const handleAssistantSessionsChange = useCallback((sessions: CanvasAssistantSession[], activeId: string | null) => {
        setChatSessions(sessions);
        setActiveChatId(activeId);
    }, []);

    const handleAgentConfigChange = useCallback((patch: Partial<CanvasAgentConfig>) => {
        setAgentConfig((current) => ({ ...(current || resolvedAgentConfig), ...patch }));
    }, [resolvedAgentConfig]);

    const startTitleEditing = useCallback(() => {
        setTitleDraft(projectTitle || "未命名画布");
        setTitleEditing(true);
    }, [projectTitle]);

    const finishTitleEditing = useCallback(() => {
        const nextTitle = titleDraft.trim();
        if (nextTitle) renameProject(projectId, nextTitle);
        setTitleEditing(false);
    }, [projectId, renameProject, titleDraft]);

    const openCanvasContextMenu = useCallback((event: ReactMouseEvent) => {
        if ((event.target as Element).closest("[data-node-id],[data-connection-id],[data-canvas-no-zoom],[data-connection-create-menu]")) return;
        event.preventDefault();
        if (referencePickerNodeId) return;
        setNodeCreatePosition(null);
        setContextMenu({ type: "canvas", x: event.clientX, y: event.clientY });
    }, [referencePickerNodeId]);

    const handleCanvasMenu = async (action: CanvasMenuAction) => {
        if (contextMenu?.type !== "canvas") return;
        const position = screenToCanvas(contextMenu.x, contextMenu.y);
        setContextMenu(null);
        switch (action) {
            case "create": return setNodeCreatePosition(position);
            case "upload": return handleUploadRequest(undefined, position);
            case "library":
                assetInsertPositionRef.current = position;
                setAssetPickerTab("library");
                return setAssetPickerOpen(true);
            case "selectAll": return selectAllNodes();
            case "reset": return resetViewport();
            case "fit": return fitVisibleNodes();
            case "pasteNodes": return pasteCopiedNodes(position);
            case "paste": {
                try {
                    const data = new DataTransfer();
                    for (const item of await navigator.clipboard.read()) {
                        const type = item.types.find(type => type.startsWith("video/")) ?? item.types.find(type => type.startsWith("image/"));
                        if (type) data.items.add(new File([await item.getType(type)], "clipboard." + type.split("/")[1], { type }));
                        else if (item.types.includes("text/plain")) data.setData("text/plain", await (await item.getType("text/plain")).text());
                    }
                    await pasteSystemClipboard(data, position);
                } catch {
                    message.warning("无法读取剪贴板，请用 Ctrl+V 粘贴");
                }
            }
        }
    };

    const handleGenerateNode = useCallback(
        async (nodeId: string, mode: CanvasNodeGenerationMode, prompt: string, draftTaskId?: string, retry = false, workflowOverride?: WorkflowRef, workflowInputs?: { signal?: AbortSignal; mask?: string; size?: string; fieldValues?: Record<string, unknown>; confirmPartialEdit?: boolean }, options?: { forceNewNode?: boolean }) => {
            const sourceNode = nodesRef.current.find((node) => node.id === nodeId);
            const generationConfig = buildGenerationConfig(effectiveConfig, sourceNode, mode);
            if (workflowInputs?.size) generationConfig.size = workflowInputs.size;
            if (sourceNode && (sourceNode.type === CanvasNodeType.Image || sourceNode.type === CanvasNodeType.Video) && !draftTaskId) {
                const references = mediaPromptReferences(sourceNode, nodesRef.current, connectionsRef.current);
                const issue = promptIssue(prompt, references, mode === "video" ? generationConfig.videoSeconds : undefined);
                if (issue) {
                    message.warning(issue);
                    return { ok: false, code: "invalid_prompt", message: issue, nodeId } as const;
                }
            }
            // 仅人类在提示词面板手动点生成时弹确认引导涂选；Agent 工具、run_canvas_flow 与批量循环不弹，避免阻塞自动化。
            if (workflowInputs?.confirmPartialEdit && mode === "image" && !retry && !draftTaskId && !workflowOverride && !sourceNode?.metadata?.workflowRef
                && sourceNode?.metadata?.feature !== "局部编辑" && hasStrongLocalEditIntent(prompt)) {
                const candidates = new Map<string, CanvasNodeData>();
                const addImageNode = (id: string) => {
                    const item = nodesRef.current.find(node => node.id === id);
                    if (item?.type === CanvasNodeType.Image && item.metadata?.content) candidates.set(item.id, item);
                };
                addImageNode(nodeId);
                for (const link of connectionsRef.current) {
                    if (link.toNodeId === nodeId) addImageNode(link.fromNodeId);
                }
                if (candidates.size === 1) {
                    const sourceImage = [...candidates.values()][0];
                    const goMaskEdit = await new Promise<boolean>((resolve) => {
                        modal.confirm({
                            title: "检测到只改局部的需求，当前会整图重绘",
                            content: "提示词要求只修改部分区域、保留其他区域不变。直接整图生成会让模型重画全图，面板数字、LED 和图标很容易被改乱。建议先涂选要修改的区域。",
                            okText: "去涂选局部区域",
                            cancelText: "仍要整图生成",
                            closable: false,
                            keyboard: false,
                            onOk: () => resolve(true),
                            onCancel: () => resolve(false),
                        });
                    });
                    if (goMaskEdit) {
                        openMaskEdit(sourceImage, prompt);
                        return { ok: false, code: "switched_to_mask_edit", message: "已打开局部涂选弹窗，请涂选区域后确认生成", nodeId } as const;
                    }
                }
            }
            if (draftTaskId) Object.assign(generationConfig, { videoMode: "normal", vquality: "1080p" });
            const workflowRef = mode === "text" ? undefined : workflowOverride ?? sourceNode?.metadata?.workflowRef;
            if (mode === "video" && !workflowRef && incompatibleVideoFrames(generationConfig, sourceNode?.metadata)) {
                const reason = "当前视频模型不支持绑定的首尾帧，请切换模型";
                message.warning(reason);
                return { ok: false, code: "unsupported_video_frames", message: reason, nodeId } as const;
            }
            const resolvedWorkflow = workflowRef ? await resolveCanvasWorkflowSummary(workflowRef) : undefined;
            workflowInputs?.signal?.throwIfAborted();
            const isComfyLocalWorkflow = resolvedWorkflow?.protocol === "comfyui";
            const workflowImageSlots = Math.max(1, resolvedWorkflow?.summary?.inputs?.imageSlots || 1);
            if (workflowRef && !useUserStore.getState().token) {
                message.error("工作流生成需要先登录");
                return { ok: false, code: "login_required", message: "工作流生成需要先登录", nodeId } as const;
            }
            if (!workflowRef && generationConfig.model && !generationConfig.activeChannelId) {
                message.warning("请在模型菜单中选择可用渠道");
                return { ok: false, code: "channel_not_selected", message: "请在模型菜单中选择可用渠道", nodeId } as const;
            }
            if (!workflowRef && !isAiConfigReady(generationConfig, generationConfig.model)) {
                openConfigDialog(true);
                return { ok: false, code: "model_config_not_ready", message: "当前模型尚未配置可用接口或密钥，请先完成模型设置", nodeId } as const;
            }

            const overwriteExisting = !options?.forceNewNode && (retry || effectiveConfig.nodeRegenerateBehavior === "overwrite") && sourceNode?.type === mode && !sourceNode.metadata?.isBatchRoot
                && Boolean(sourceNode.metadata?.content || sourceNode.metadata?.clientTaskId)
                && (mode !== "image" || workflowRef || !isKIESeedreamLayerDecompositionModel(generationConfig.model));
            const runningRequest = Symbol();
            runningRequestRef.current = runningRequest;
            setRunningNodeId(nodeId);
            const preparingRun: CanvasNodeTaskRun | undefined = overwriteExisting ? nodeTaskRunsRef.current.get(nodeId) || { id: "", controller: new AbortController() } : undefined;
            if (preparingRun) {
                preparingRun.preparing = runningRequest;
                nodeTaskRunsRef.current.set(nodeId, preparingRun);
            }
            const sourceTextContent = sourceNode?.type === CanvasNodeType.Text ? sourceNode.metadata?.content?.trim() || "" : "";
            const editingTextNode = mode === "text" && Boolean(sourceTextContent) && !overwriteExisting;
            const generationContext = draftTaskId ? buildNodeGenerationContext(nodeId, [], [], prompt) : await hydrateNodeGenerationContext(
                buildNodeGenerationContext(nodeId, nodesRef.current, connectionsRef.current, editingTextNode ? `请根据要求修改以下文本。\n\n原文：\n${sourceTextContent}\n\n修改要求：\n${prompt}` : prompt),
            );
            const userPrompt = generationContext.prompt.trim();
            const maskDraft = mode === "image" && !sourceNode?.metadata?.content && sourceNode?.metadata?.feature === "局部编辑";
            const effectivePrompt = maskDraft && userPrompt && !userPrompt.startsWith(IMAGE_MASK_EDIT_PROMPT_PREFIX)
                ? IMAGE_MASK_EDIT_PROMPT_PREFIX + userPrompt : userPrompt;
            const requestPrompt =
                mode === "video" || (mode === "image" && !isPanoramaNodeType(sourceNode?.type))
                    ? applyCameraPrompt(effectivePrompt, sourceNode?.metadata?.cameraControl)
                    : effectivePrompt;
            const markSourceStatus = !isCanvasImageNodeType(sourceNode?.type) && !editingTextNode;
            const statusPrompt = sourceNode?.type === CanvasNodeType.Config ? effectivePrompt : prompt;
            if (!effectivePrompt && (mode === "text" || (mode === "audio" && !workflowRef))) {
                if (runningRequestRef.current === runningRequest) setRunningNodeId(null);
                return;
            }
            let pendingChildIds: string[] = [];
            let submittedTask: { nodeId: string; id: string } | undefined;
            const textTaskId = mode === "text" ? `client_text_task_${nanoid()}` : "";
            const generationStartedAt = Date.now();
            try {
                if (workflowInputs?.signal?.aborted) return;
                if (overwriteExisting && (nodeTaskRunsRef.current.get(nodeId) !== preparingRun || preparingRun?.preparing !== runningRequest)) return;
                const currentStatus = nodesRef.current.find((node) => node.id === nodeId)?.metadata?.status;
                if (workflowInputs?.signal && currentStatus !== "idle") return { ok: false, code: "changed", message: "节点状态已变化", nodeId } as const;
                if (preparingRun?.id && !preparingRun.controller.signal.aborted
                    && (preparingRun.submission || currentStatus === "loading" || currentStatus === "stopping")
                    && !canvasTaskCompleted(preparingRun.task?.status) && !canvasTaskFailed(preparingRun.task?.status)) {
                    await handleStopNode(nodeId);
                    if (nodeTaskRunsRef.current.get(nodeId) !== preparingRun || preparingRun.preparing !== runningRequest
                        || (!preparingRun.controller.signal.aborted
                            && !canvasTaskCompleted(preparingRun.task?.status) && !canvasTaskFailed(preparingRun.task?.status))) return;
                }
                if ((mode === "image" || overwriteExisting) && !nodesRef.current.some((node) => node.id === nodeId && (!overwriteExisting || !node.metadata?.isBatchRoot))) return;
                if (mode !== "audio" && preparingRun?.preparing === runningRequest) delete preparingRun.preparing;
                if (markSourceStatus) setNodes((prev) => prev.map((node) => node.id === nodeId ? {
                    ...node,
                    metadata: {
                        ...node.metadata, prompt: statusPrompt,
                        ...(mode === "text" && sourceNode?.type !== CanvasNodeType.Config ? { clientTaskId: textTaskId, taskBackend: undefined } : {}),
                        status: NODE_STATUS_LOADING, startedAt: generationStartedAt,
                        durationMs: undefined, errorDetails: undefined,
                    },
                } : node));
                if (mode === "image" && isPanoramaNodeType(sourceNode?.type)) {
                    const panoramaSourcePrompt = prompt.trim();
                    const sourceReference: ReferenceImage[] = sourceNode?.metadata?.content
                        ? [{ id: sourceNode.id, name: `image-${sourceNode.id}.png`, type: sourceNode.metadata.mimeType || "image/png", dataUrl: sourceNode.metadata.content, storageKey: sourceNode.metadata.storageKey }]
                        : [];
                    const referenceImages = isComfyLocalWorkflow
                        ? [...sourceReference, ...generationContext.referenceImages.filter((image) => image.id !== sourceNode?.id)].slice(0, workflowImageSlots)
                        : [...generationContext.referenceImages, ...sourceReference];
                    const panoramaPrompt = buildPanoramaPrompt(effectivePrompt, referenceImages.length > 0);
                    const panoramaGenerationConfig = { ...generationConfig, size: PANORAMA_IMAGE_SIZE };
                    const count = getGenerationCount(panoramaGenerationConfig.count);
                    const isEmptyPanoramaNode = !sourceNode?.metadata?.content;
                    const panoramaNodeConfig = NODE_DEFAULT_SIZE[CanvasNodeType.Panorama];
                    const rootId = isEmptyPanoramaNode ? nodeId : nanoid();
                    const childIds = count > 1 ? Array.from({ length: count }, () => nanoid()) : [];
                    const targetIds = count > 1 ? childIds : [rootId];
                    const targetTaskIds = Object.fromEntries(targetIds.map((id) => [id, "client_image_task_" + nanoid()]));
                    const primaryTargetId = targetIds[0];
                    pendingChildIds = isEmptyPanoramaNode ? childIds : [rootId, ...childIds];
                    const rootNode: Omit<CanvasNodeData, "position"> = {
                        id: rootId,
                        type: CanvasNodeType.Panorama,
                        title: sourceNode?.title || "全景图",
                        width: panoramaNodeConfig.width,
                        height: panoramaNodeConfig.height,
                        metadata: {
                            ...buildImageGenerationMetadata(referenceImages.length ? "edit" : "generation", panoramaGenerationConfig, count, referenceImages, "全景生成"),
                            workflowRef,
                            prompt: panoramaSourcePrompt,
                            panoramaSourcePrompt,
                            panoramaFinalPrompt: panoramaPrompt,
                            panoramaProjection: undefined,
                            status: NODE_STATUS_LOADING,
                            startedAt: generationStartedAt,
                            progress: 0,
                            clientTaskId: count > 1 ? undefined : targetTaskIds[rootId],
                            imageTaskId: workflowRef && count > 1 ? undefined : primaryTargetId ? targetTaskIds[primaryTargetId] : undefined,
                            primaryImageId: count > 1 ? primaryTargetId : undefined,
                            isBatchRoot: count > 1,
                            batchChildIds: count > 1 ? childIds : undefined,
                            batchUsesReferenceImages: referenceImages.length > 0,
                            imageBatchExpanded: count > 1 ? true : undefined,
                        },
                    };
                    const childNodes: Omit<CanvasNodeData, "position">[] = childIds.map((id) => ({
                        id,
                        type: CanvasNodeType.Panorama,
                        title: sourceNode?.title || "全景图",
                        width: panoramaNodeConfig.width,
                        height: panoramaNodeConfig.height,
                        metadata: {
                            ...buildImageGenerationMetadata(referenceImages.length ? "edit" : "generation", panoramaGenerationConfig, count, referenceImages, "全景生成"),
                            workflowRef,
                            prompt: panoramaSourcePrompt,
                            panoramaSourcePrompt,
                            panoramaFinalPrompt: panoramaPrompt,
                            panoramaProjection: undefined,
                            status: NODE_STATUS_LOADING,
                            startedAt: generationStartedAt,
                            progress: 0,
                            clientTaskId: targetTaskIds[id], imageTaskId: targetTaskIds[id],
                            batchRootId: count > 1 ? rootId : undefined,
                        },
                    }));
                    const batchConnections = [...(isEmptyPanoramaNode ? [] : [{ id: nanoid(), fromNodeId: nodeId, toNodeId: rootId }]), ...childIds.map((childId) => ({ id: nanoid(), fromNodeId: rootId, toNodeId: childId }))];

                    setNodes((prev) => [
                        ...prev.map((node) =>
                            node.id === nodeId
                                ? isEmptyPanoramaNode
                                    ? {
                                        ...node,
                                        title: rootNode.title,
                                        metadata: { ...node.metadata, ...rootNode.metadata, errorDetails: undefined },
                                    }
                                    : { ...node, metadata: { ...node.metadata, status: NODE_STATUS_SUCCESS, errorDetails: undefined } }
                                : node,
                        ),
                        ...placeImageResults(prev, nodeId, isEmptyPanoramaNode ? undefined : rootNode, childNodes),
                    ]);
                    setConnections((prev) => [...prev, ...batchConnections]);
                    setSelectedNodeIds(new Set([nodeId]));
                    setSelectedConnectionId(null);
                    setDialogNodeId(nodeId);

                    const taskResults = await Promise.all(
                        targetIds.map(async (targetId) => {
                            try {
                                const task = await submitNodeTask(targetId, targetTaskIds[targetId], async (signal, onServerTask) => workflowRef
                                    ? await workflowImageTask(await submitCanvasWorkflowTask(workflowRef, panoramaGenerationConfig, "image", panoramaPrompt, referenceImages, [], [], targetId, projectId, targetTaskIds[targetId], () => onServerTask("workflow"), signal, workflowInputs?.mask, workflowInputs?.fieldValues))
                                    : await createCanvasImageTask({ ...panoramaGenerationConfig, count: "1", quality: panoramaGenerationConfig.quality === "auto" ? "medium" : panoramaGenerationConfig.quality }, panoramaPrompt, referenceImages, { signal, onServerTask, nodeId: targetId, sourceId: projectId, clientTaskId: targetTaskIds[targetId], feature: "全景生成" }));
                                if (!isNodeTaskActive(targetId, targetTaskIds[targetId])) return true;
                                if (task.image_url || task.url) {
                                    setNodes((prev) => {
                                        if (!isNodeTaskActive(targetId, targetTaskIds[targetId])) return prev;
                                        const root = prev.find((node) => node.id === rootId);
                                        let next = applyCanvasImageTaskUpdate(prev, targetId, task, generationStartedAt, { width: panoramaNodeConfig.width, height: panoramaNodeConfig.height }, targetTaskIds[targetId]);
                                        if (task.source !== "workflow" && targetId !== rootId && root?.metadata?.primaryImageId === targetId) {
                                            next = applyCanvasImageTaskUpdate(next, rootId, task, generationStartedAt, { width: panoramaNodeConfig.width, height: panoramaNodeConfig.height });
                                        }
                                        return next;
                                    });
                                    if (task.source === "workflow") setConnections((prev) => isNodeTaskActive(targetId, targetTaskIds[targetId]) ? applyCanvasImageTaskConnections(prev, targetId, task, count > 1 ? rootId : undefined) : prev);
                                    return true;
                                }
                                setNodes((prev) => {
                                    if (!isNodeTaskActive(targetId, targetTaskIds[targetId])) return prev;
                                    const root = prev.find((node) => node.id === rootId);
                                    return prev.map((node) => {
                                        if (node.id !== targetId && node.id !== rootId) return node;
                                        if (node.id === rootId && (targetId === rootId || !root?.metadata?.primaryImageId)) {
                                            return { ...node, metadata: { ...node.metadata, status: NODE_STATUS_LOADING, imageTaskId: task.id, imageTaskResultId: undefined, primaryImageId: targetId, startedAt: parseCanvasTaskTime(task.started_at ?? task.startedAt ?? task.created_at ?? task.createdAt) || generationStartedAt, ...canvasTaskProgress(task, node.metadata?.progress), errorDetails: undefined } };
                                        }
                                        if (node.id === targetId) {
                                            return { ...node, metadata: { ...node.metadata, status: NODE_STATUS_LOADING, imageTaskId: task.id, imageTaskResultId: undefined, startedAt: parseCanvasTaskTime(task.started_at ?? task.startedAt ?? task.created_at ?? task.createdAt) || generationStartedAt, ...canvasTaskProgress(task, node.metadata?.progress), errorDetails: undefined } };
                                        }
                                        return node;
                                    });
                                });
                                return true;
                            } catch (error) {
                                if (!isNodeTaskActive(targetId, targetTaskIds[targetId])) return true;
                                const errorDetails = error instanceof Error ? error.message : "全景图生成失败";
                                setNodes((prev) => workflowRef
                                    ? applyCanvasImageTaskUpdate(prev, targetId, { id: targetTaskIds[targetId], source: "workflow", status: "failed", error: { message: errorDetails } }, generationStartedAt, { width: panoramaNodeConfig.width, height: panoramaNodeConfig.height })
                                    : prev.map((node) => (node.id === targetId ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_ERROR, errorDetails } } : node)));
                                return false;
                            }
                        }),
                    );
                    const hasSuccess = taskResults.some(Boolean);
                    const hasFailure = taskResults.some((result) => !result);
                    if (hasFailure) message.error(hasSuccess ? "部分全景图任务创建失败" : "全部全景图任务创建失败");
                    setNodes((prev) =>
                        prev.map((node) =>
                            node.id === rootId && !hasSuccess
                                ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_ERROR, errorDetails: "全部全景图任务创建失败" } }
                                : node,
                        ),
                    );
                    return;
                }

                if (mode === "image") {
                    const count = !workflowRef && isKIESeedreamLayerDecompositionModel(generationConfig.model) ? 1 : getGenerationCount(generationConfig.count);
                    const isConfigNode = sourceNode?.type === CanvasNodeType.Config;
                    const isImageNode = sourceNode?.type === CanvasNodeType.Image;
                    const isEmptyImageNode = isImageNode && (overwriteExisting || !sourceNode?.metadata?.content);
                    const batchRoot = overwriteExisting && sourceNode?.metadata?.batchRootId ? nodesRef.current.find((node) => node.id === sourceNode.metadata?.batchRootId && node.metadata?.isBatchRoot) : undefined;
                    const createBatchRoot = count > 1 && !batchRoot;
                    const sourceReference =
                        isImageNode && sourceNode?.metadata?.content && !overwriteExisting
                            ? [{ id: sourceNode.id, name: `image-${sourceNode.id}.png`, type: sourceNode.metadata.mimeType || "image/png", dataUrl: sourceNode.metadata.content, storageKey: sourceNode.metadata.storageKey }]
                            : [];
                    const workflowPrimaryReference: ReferenceImage[] = isComfyLocalWorkflow && isImageNode && sourceNode?.metadata?.content
                        ? [{ id: sourceNode.id, name: `image-${sourceNode.id}.png`, type: sourceNode.metadata.mimeType || "image/png", dataUrl: sourceNode.metadata.content, storageKey: sourceNode.metadata.storageKey }]
                        : [];
                    const localEdit = effectivePrompt.startsWith(IMAGE_MASK_EDIT_PROMPT_PREFIX);
                    if (localEdit && workflowRef) throw new Error("局部编辑需要选择图片模型渠道");
                    const referenceImages: ReferenceImage[] | null = localEdit && sourceNode?.metadata?.maskStorageKey
                        ? await resolveMetadataReferences(sourceNode.metadata)
                        : isComfyLocalWorkflow
                        ? [...workflowPrimaryReference, ...generationContext.referenceImages.filter((image) => image.id !== sourceNode?.id)].slice(0, workflowImageSlots)
                        : [...generationContext.referenceImages, ...sourceReference];
                    if (workflowInputs?.signal?.aborted) return;
                    if (!referenceImages || (localEdit && !referenceImages[0]?.maskStorageKey)) throw new Error("缺少局部编辑选区，请从原图重新涂选");
                    const generationType = referenceImages.length ? ("edit" as const) : ("generation" as const);
                    const feature = localEdit ? "局部编辑" : "图片生成";
                    const generationMetadata = {
                        ...buildImageGenerationMetadata(generationType, generationConfig, count, referenceImages, feature),
                        retryWithCurrentImageInputs: !localEdit,
                    };
                    const imageConfig = NODE_DEFAULT_SIZE[CanvasNodeType.Image];
                    const imageSize = nodeSizeFromRatio(generationConfig.size, imageConfig.width, imageConfig.width) || imageConfig;
                    const rootId = isEmptyImageNode ? nodeId : nanoid();
                    const displayRootId = batchRoot?.id || rootId;
                    const childIds = Array.from({ length: createBatchRoot ? count : batchRoot ? count - 1 : 0 }, () => nanoid());
                    const targetIds = createBatchRoot ? childIds : [rootId, ...childIds];
                    const targetTaskIds = Object.fromEntries(targetIds.map((id) => [id, `client_image_task_${nanoid()}`]));
                    const primaryTargetId = targetIds[0];
                    pendingChildIds = isEmptyImageNode ? childIds : [rootId, ...childIds];
                    const rootNode: Omit<CanvasNodeData, "position"> = {
                        id: rootId,
                        type: CanvasNodeType.Image,
                        title: (sourceNode?.title && sourceNode.title !== prompt.slice(0, 32) ? sourceNode.title : effectivePrompt.slice(0, 32)) || "Generated Image",
                        width: imageSize.width,
                        height: imageSize.height,
                        metadata: {
                            prompt: effectivePrompt,
                            cameraControl: sourceNode?.metadata?.cameraControl,
                            status: NODE_STATUS_LOADING,
                            startedAt: generationStartedAt,
                            progress: 0,
                            clientTaskId: createBatchRoot ? undefined : targetTaskIds[rootId],
                            imageTaskId: workflowRef && createBatchRoot ? undefined : primaryTargetId ? targetTaskIds[primaryTargetId] : undefined,
                            primaryImageId: createBatchRoot ? primaryTargetId : undefined,
                            isBatchRoot: createBatchRoot,
                            batchChildIds: createBatchRoot ? childIds : undefined,
                            ...(batchRoot ? { batchRootId: batchRoot.id } : {}),
                            batchUsesReferenceImages: referenceImages.length > 0,
                            ...generationMetadata,
                            workflowRef,
                            imageBatchExpanded: createBatchRoot ? true : undefined,
                        },
                    };
                    const childNodes: Omit<CanvasNodeData, "position">[] = childIds.map((id) => ({
                        id,
                        type: CanvasNodeType.Image,
                        title: effectivePrompt.slice(0, 32) || "Generated Image",
                        width: imageSize.width,
                        height: imageSize.height,
                        metadata: { prompt: effectivePrompt, cameraControl: sourceNode?.metadata?.cameraControl, status: NODE_STATUS_LOADING, startedAt: generationStartedAt, progress: 0, clientTaskId: targetTaskIds[id], imageTaskId: targetTaskIds[id], batchRootId: batchRoot?.id || (createBatchRoot ? rootId : undefined), ...generationMetadata, workflowRef },
                    }));
                    const batchConnections = [...(isEmptyImageNode ? [] : [{ id: nanoid(), fromNodeId: nodeId, toNodeId: rootId }]), ...childIds.map((childId) => ({ id: nanoid(), fromNodeId: displayRootId, toNodeId: childId }))];

                    if (overwriteExisting && createBatchRoot) {
                        if (historyCommitTimerRef.current) clearTimeout(historyCommitTimerRef.current);
                        nodeTaskRunsRef.current.set(rootId, { id: "", controller: new AbortController(), generation: runningRequest });
                        nodesRef.current = nodesRef.current.map((node) => node.id === rootId
                            ? { ...node, metadata: { ...node.metadata, isBatchRoot: true } } : node);
                    }
                    setNodes((prev) => [
                        ...prev.map((node) =>
                            node.id === batchRoot?.id && (childIds.length || node.metadata?.primaryImageId === nodeId)
                                ? {
                                    ...node,
                                    metadata: {
                                        ...node.metadata,
                                        batchChildIds: [...(node.metadata?.batchChildIds || []), ...childIds],
                                        ...(node.metadata?.primaryImageId === nodeId
                                            && !(node.metadata.clientTaskId && node.metadata.imageTaskId === node.metadata.clientTaskId
                                                && [NODE_STATUS_LOADING, "stopping"].includes(node.metadata.status || "")) ? {
                                            status: NODE_STATUS_LOADING,
                                            errorDetails: undefined, clientTaskId: undefined,
                                            imageTaskId: workflowRef ? undefined : targetTaskIds[nodeId],
                                            imageTaskResultId: undefined, workflowRef,
                                            startedAt: generationStartedAt, durationMs: undefined, progress: 0, queued: undefined, queuePosition: undefined,
                                        } : {}),
                                    },
                                }
                                : node.id === nodeId
                                ? isConfigNode
                                    ? {
                                        ...node,
                                        metadata: { ...node.metadata, prompt: effectivePrompt, status: NODE_STATUS_LOADING, startedAt: generationStartedAt, durationMs: undefined, errorDetails: undefined },
                                    }
                                    : isEmptyImageNode
                                        ? {
                                            ...node,
                                            title: rootNode.title,
                                            metadata: { ...node.metadata, ...rootNode.metadata, ...(overwriteExisting ? { imageTaskResultId: undefined, taskBackend: undefined, durationMs: undefined } : {}), errorDetails: undefined },
                                        }
                                        : isImageNode
                                            ? {
                                                ...node,
                                                metadata: { ...node.metadata, status: NODE_STATUS_SUCCESS, errorDetails: undefined },
                                            }
                                            : {
                                                ...node,
                                                type: CanvasNodeType.Text,
                                                title: prompt.slice(0, 32) || "Prompt",
                                                metadata: { ...node.metadata, content: prompt, prompt, status: NODE_STATUS_SUCCESS, fontSize: 14, errorDetails: undefined },
                                            }
                                : node,
                        ),
                        ...placeImageResults(prev, batchRoot?.id || nodeId, isEmptyImageNode ? undefined : rootNode, childNodes),
                    ]);
                    setConnections((prev) => [...prev, ...batchConnections]);
                    setSelectedNodeIds(new Set([nodeId]));
                    setSelectedConnectionId(null);
                    setDialogNodeId(nodeId);

                    const taskResults = await Promise.all(
                        targetIds.map(async (targetId) => {
                            try {
                                const task = await submitNodeTask(targetId, targetTaskIds[targetId], async (signal, onServerTask) => workflowRef
                                    ? await workflowImageTask(await submitCanvasWorkflowTask(workflowRef, generationConfig, "image", requestPrompt, referenceImages, [], [], targetId, projectId, targetTaskIds[targetId], () => onServerTask("workflow"), signal, workflowInputs?.mask, workflowInputs?.fieldValues))
                                    : await createCanvasImageTask({ ...generationConfig, count: "1" }, requestPrompt, referenceImages, { signal, onServerTask, nodeId: targetId, sourceId: projectId, clientTaskId: targetTaskIds[targetId], feature }), overwriteExisting && targetId === nodeId ? runningRequest : undefined);
                                if (!isNodeTaskActive(targetId, targetTaskIds[targetId])) return true;
                                if (sourceNode?.metadata?.cameraControl?.enabled && !canvasTaskFailed(task.status)) markGuideStep("used:camera");
                                if (task.image_url || task.url || canvasTaskFailed(task.status)) {
                                    setNodes((prev) => {
                                        if (!isNodeTaskActive(targetId, targetTaskIds[targetId])) return prev;
                                        const root = prev.find((node) => node.id === displayRootId);
                                        let next = applyCanvasImageTaskUpdate(prev, targetId, task, generationStartedAt, { width: imageSize.width, height: imageSize.height }, targetTaskIds[targetId]);
                                        if (task.source !== "workflow" && targetId !== displayRootId && root?.metadata?.primaryImageId === targetId && (!batchRoot || root.metadata.imageTaskId === targetTaskIds[targetId])) {
                                            next = applyCanvasImageTaskUpdate(next, displayRootId, task, generationStartedAt, { width: imageSize.width, height: imageSize.height });
                                        }
                                        return next;
                                    });
                                    setConnections((prev) => isNodeTaskActive(targetId, targetTaskIds[targetId]) ? applyCanvasImageTaskConnections(prev, targetId, task, batchRoot?.id || (createBatchRoot ? rootId : undefined)) : prev);
                                    return !canvasTaskFailed(task.status);
                                }
                                setNodes((prev) => {
                                    if (!isNodeTaskActive(targetId, targetTaskIds[targetId])) return prev;
                                    const root = prev.find((node) => node.id === displayRootId);
                                    return prev.map((node) => {
                                        if (node.id !== targetId && node.id !== displayRootId) return node;
                                        if (node.id === displayRootId && (targetId === displayRootId || !root?.metadata?.primaryImageId))
                                            return {
                                                ...node,
                                                metadata: { ...node.metadata, status: NODE_STATUS_LOADING, imageTaskId: task.id, imageTaskResultId: undefined, primaryImageId: targetId, startedAt: parseCanvasTaskTime(task.started_at ?? task.startedAt ?? task.created_at ?? task.createdAt) || generationStartedAt, ...canvasTaskProgress(task, node.metadata?.progress), errorDetails: undefined },
                                            };
                                        if (node.id === targetId)
                                            return {
                                                ...node,
                                                metadata: { ...node.metadata, status: NODE_STATUS_LOADING, imageTaskId: task.id, imageTaskResultId: undefined, startedAt: parseCanvasTaskTime(task.started_at ?? task.startedAt ?? task.created_at ?? task.createdAt) || generationStartedAt, ...canvasTaskProgress(task, node.metadata?.progress), errorDetails: undefined },
                                            };
                                        return node;
                                    });
                                });
                                if (isConfigNode) setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_SUCCESS, errorDetails: undefined } } : node)));
                                return true;
                            } catch (error) {
                                if (!isNodeTaskActive(targetId, targetTaskIds[targetId])) return true;
                                const errorDetails = error instanceof Error ? error.message : "生成失败";
                                setNodes((prev) => workflowRef
                                    ? applyCanvasImageTaskUpdate(prev, targetId, { id: targetTaskIds[targetId], source: "workflow", status: "failed", error: { message: errorDetails } }, generationStartedAt, { width: imageSize.width, height: imageSize.height })
                                    : prev.map((node) => (node.id === targetId || (node.id === batchRoot?.id && node.metadata?.primaryImageId === targetId && node.metadata.imageTaskId === targetTaskIds[targetId]) ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_ERROR, errorDetails } } : node)));
                                return false;
                            }
                        }),
                    );
                    const hasSuccess = taskResults.some(Boolean);
                    setNodes((prev) =>
                        prev.map((node) =>
                            node.id === nodeId && isConfigNode
                                ? { ...node, metadata: { ...node.metadata, status: hasSuccess ? NODE_STATUS_SUCCESS : NODE_STATUS_ERROR } }
                                : node.id === rootId && !hasSuccess && (!targetTaskIds[rootId] || (node.metadata?.clientTaskId === targetTaskIds[rootId] && isNodeTaskActive(rootId, targetTaskIds[rootId])))
                                    ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_ERROR } }
                                    : node,
                        ),
                    );
                    if (!hasSuccess && workflowInputs?.signal) return { ok: false, code: "generation_failed", message: "生成失败", nodeId } as const;
                    return;
                }

                if (mode === "video") {
                    const videoGenerationConfig = workflowRef ? generationConfig : withCanvasVideoAdvancedConfig(generationConfig, generationContext);
                    const frameReferencesEnabled = Boolean(workflowRef) || supportsVideoFrameReferences(videoGenerationConfig.model, channelProtocolForConfig(videoGenerationConfig));
                    const firstFrame = frameReferencesEnabled ? generationContext.firstFrame : null;
                    const lastFrame = frameReferencesEnabled ? generationContext.lastFrame : null;
                    const videoReferenceImages = frameReferencesEnabled || isAutoDLConfig(videoGenerationConfig) ? generationContext.referenceImages : [...generationContext.referenceImages, ...[generationContext.firstFrame, generationContext.lastFrame].filter((image): image is ReferenceImage => Boolean(image))];
                    const spec = nodeSizeFromRatio(videoGenerationConfig.size, NODE_DEFAULT_SIZE[CanvasNodeType.Video].width, NODE_DEFAULT_SIZE[CanvasNodeType.Video].height) || NODE_DEFAULT_SIZE[CanvasNodeType.Video];
                    const isEmptyVideoNode = sourceNode?.type === CanvasNodeType.Video && (overwriteExisting || !sourceNode.metadata?.content);
                    const videoId = isEmptyVideoNode ? nodeId : nanoid();
                    const clientTaskId = `client_video_task_${nanoid()}`;
                    const parent = sourceNode?.position || { x: 0, y: 0 };
                    const videoNode: CanvasNodeData = {
                        id: videoId,
                        type: CanvasNodeType.Video,
                        title: effectivePrompt.slice(0, 32) || "Generated Video",
                        position: isEmptyVideoNode ? sourceNode.position : { x: parent.x + (sourceNode?.width || spec.width) + 96, y: parent.y },
                        width: isEmptyVideoNode ? sourceNode.width : spec.width,
                        height: isEmptyVideoNode ? sourceNode.height : spec.height,
                        metadata: { prompt: effectivePrompt, cameraControl: sourceNode?.metadata?.cameraControl, status: NODE_STATUS_LOADING, model: videoGenerationConfig.model, channelId: videoGenerationConfig.videoChannelId || videoGenerationConfig.activeChannelId, workflowRef, size: videoGenerationConfig.size, seconds: videoGenerationConfig.videoSeconds, vquality: videoGenerationConfig.vquality, mode: videoGenerationConfig.videoMode, negativePrompt: videoGenerationConfig.videoNegativePrompt, multiShot: videoGenerationConfig.videoMultiShot, shotType: videoGenerationConfig.videoShotType, generateAudio: videoGenerationConfig.videoGenerateAudio, characterOrientation: videoGenerationConfig.videoCharacterOrientation, watermark: videoGenerationConfig.videoWatermark, references: generationReferenceUrls({ ...generationContext, referenceImages: videoReferenceImages, firstFrame, lastFrame }), firstFrameNodeId: sourceNode?.metadata?.firstFrameNodeId, lastFrameNodeId: sourceNode?.metadata?.lastFrameNodeId, klingImageNodeIds: sourceNode?.metadata?.klingImageNodeIds, klingMultiPrompt: sourceNode?.metadata?.klingMultiPrompt, klingElementList: sourceNode?.metadata?.klingElementList, startedAt: generationStartedAt, progress: 0, clientTaskId, videoTaskId: clientTaskId, videoDraft: videoGenerationConfig.videoMode === "draft", videoDraftTaskId: draftTaskId },
                    };
                    pendingChildIds = [videoId];
                    setNodes((prev) => (isEmptyVideoNode ? prev.map((node) => (node.id === nodeId ? { ...node, ...videoNode, ...(overwriteExisting ? { position: node.position, width: node.width, height: node.height, metadata: { ...node.metadata, ...videoNode.metadata, taskBackend: undefined, videoTaskVideoId: undefined, videoTaskTranslation: undefined } } : {}) } : node)) : [...prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_SUCCESS } } : node)), videoNode]));
                    if (!isEmptyVideoNode) setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: nodeId, toNodeId: videoId }]);
                    submittedTask = { nodeId: videoId, id: clientTaskId };
                    const videoTask = await submitNodeTask(videoId, clientTaskId, async (signal, onServerTask) => workflowRef
                        ? await workflowVideoTask(await submitCanvasWorkflowTask(workflowRef, videoGenerationConfig, "video", requestPrompt, [firstFrame, ...videoReferenceImages, lastFrame].filter((image): image is ReferenceImage => Boolean(image)), generationContext.referenceVideos, generationContext.referenceAudios, videoId, projectId, clientTaskId, () => onServerTask("workflow"), signal))
                        : (await createVideoGenerationTask(videoGenerationConfig, requestPrompt, { references: videoReferenceImages, firstFrame, lastFrame, videoReferences: generationContext.referenceVideos, audioReferences: generationContext.referenceAudios }, undefined, { signal, onServerTask, clientTaskId, source: "canvas", sourceId: videoId, draftTaskId })).task, overwriteExisting ? runningRequest : undefined);
                    if (!isNodeTaskActive(videoId, clientTaskId)) return;
                    if (sourceNode?.metadata?.cameraControl?.enabled && !canvasTaskFailed(videoTask.status)) markGuideStep("used:camera");
                    setNodes((prev) => applyCanvasVideoTaskUpdate(prev, videoId, videoTask, videoGenerationConfig, generationStartedAt, spec, clientTaskId));
                    if (workflowInputs?.signal && canvasVideoTaskFailed(videoTask)) return { ok: false, code: "generation_failed", message: "生成失败", nodeId } as const;
                    return;
                }

                if (mode === "audio") {
                    const workflowAudios = workflowRef ? generationContext.referenceAudios : [];
                    const referenceAudio = workflowRef ? undefined : selectAudioReference(generationConfig, sourceNode?.metadata, generationContext.referenceAudios);
                    if (preparingRun?.preparing === runningRequest) delete preparingRun.preparing;
                    const spec = NODE_DEFAULT_SIZE[CanvasNodeType.Audio];
                    const isEmptyAudioNode = sourceNode?.type === CanvasNodeType.Audio && (overwriteExisting || !sourceNode.metadata?.content);
                    const audioId = isEmptyAudioNode ? nodeId : nanoid();
                    const clientAudioTaskId = `client_audio_task_${nanoid()}`;
                    const parent = sourceNode?.position || { x: 0, y: 0 };
                    const audioNode: CanvasNodeData = {
                        id: audioId,
                        type: CanvasNodeType.Audio,
                        title: effectivePrompt.slice(0, 32) || "Generated Audio",
                        position: isEmptyAudioNode ? sourceNode.position : { x: parent.x + (sourceNode?.width || spec.width) + 96, y: parent.y + ((sourceNode?.height || spec.height) - spec.height) / 2 },
                        width: isEmptyAudioNode ? sourceNode.width : spec.width,
                        height: isEmptyAudioNode ? sourceNode.height : spec.height,
                        metadata: { prompt: effectivePrompt, status: NODE_STATUS_LOADING, startedAt: generationStartedAt, progress: 0, clientTaskId: clientAudioTaskId, audioTaskId: clientAudioTaskId, ...buildAudioGenerationMetadata(generationConfig, sourceNode?.metadata), workflowRef },
                    };
                    pendingChildIds = [audioId];
                    setNodes((prev) => (isEmptyAudioNode ? prev.map((node) => (node.id === nodeId ? { ...node, ...audioNode, ...(overwriteExisting ? { position: node.position, width: node.width, height: node.height, metadata: { ...node.metadata, ...audioNode.metadata, taskBackend: undefined, audioTaskResultId: undefined } } : {}) } : node)) : [...prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_SUCCESS } } : node)), audioNode]));
                    if (!isEmptyAudioNode) setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: nodeId, toNodeId: audioId }]);
                    submittedTask = { nodeId: audioId, id: clientAudioTaskId };
                    const task = await submitNodeTask(audioId, clientAudioTaskId, async (signal, onServerTask) => workflowRef
                        ? await workflowAudioTask(await submitCanvasWorkflowTask(workflowRef, generationConfig, "audio", effectivePrompt, [], [], workflowAudios, audioId, projectId, clientAudioTaskId, () => onServerTask("workflow"), signal))
                        : await createCanvasAudioTask(generationConfig, effectivePrompt, { signal, onServerTask, nodeId: audioId, sourceId: projectId, clientTaskId: clientAudioTaskId }, referenceAudio), overwriteExisting ? runningRequest : undefined);
                    if (!isNodeTaskActive(audioId, clientAudioTaskId)) return;
                    setNodes((prev) => applyCanvasAudioTaskUpdate(prev, audioId, task, generationStartedAt, clientAudioTaskId));
                    if (workflowInputs?.signal && canvasTaskFailed(task.status)) return { ok: false, code: "generation_failed", message: "生成失败", nodeId } as const;
                    return;
                }

                let streamed = "";
                const isConfigNode = sourceNode?.type === CanvasNodeType.Config;
                const textCount = isConfigNode ? getGenerationCount(generationConfig.count) : 1;
                const parentConfig = NODE_DEFAULT_SIZE[isConfigNode ? CanvasNodeType.Config : CanvasNodeType.Text];
                const textConfig = NODE_DEFAULT_SIZE[CanvasNodeType.Text];
                const parentPosition = sourceNode?.position || { x: 0, y: 0 };
                const childIds = isConfigNode || editingTextNode ? Array.from({ length: textCount }, () => nanoid()) : [];
                pendingChildIds = childIds;
                if (isConfigNode || editingTextNode) {
                    const childNodes: CanvasNodeData[] = childIds.map((id, index) => ({
                        id,
                        type: CanvasNodeType.Text,
                        title: effectivePrompt.slice(0, 32) || "Generated Text",
                        position: {
                            x: parentPosition.x + parentConfig.width + 96,
                            y: parentPosition.y + parentConfig.height / 2 - textConfig.height / 2 + (index - (textCount - 1) / 2) * (textConfig.height + 36),
                        },
                        width: textConfig.width,
                        height: textConfig.height,
                        metadata: { prompt: effectivePrompt, status: NODE_STATUS_LOADING, fontSize: 14, clientTaskId: textTaskId },
                    }));
                    setNodes((prev) => [...prev.map((node) => (node.id === nodeId && isConfigNode ? { ...node, metadata: { ...node.metadata, prompt: effectivePrompt, status: NODE_STATUS_LOADING, errorDetails: undefined } } : node)), ...childNodes]);
                    setConnections((prev) => [...prev, ...childIds.map((childId) => ({ id: nanoid(), fromNodeId: nodeId, toNodeId: childId }))]);
                }

                const answers = await Promise.all(
                    (childIds.length ? childIds : [nodeId]).map((targetNodeId) => {
                        let localStreamed = "";
                        return submitNodeTask(targetNodeId, textTaskId, async (signal) => ({ id: textTaskId, status: "completed", text: await requestImageQuestion(generationConfig, buildNodeChatMessages({ ...generationContext, prompt: effectivePrompt }), (text) => {
                            localStreamed = text;
                            streamed = text;
                            setNodes((prev) => isNodeTaskActive(targetNodeId, textTaskId) && prev.some((node) => node.id === targetNodeId && node.metadata?.clientTaskId === textTaskId) ? prev.map((node) => (node.id === targetNodeId ? { ...node, type: CanvasNodeType.Text, metadata: { ...node.metadata, content: text, status: NODE_STATUS_LOADING } } : node)) : prev);
                        }, signal) }), overwriteExisting ? runningRequest : undefined).then((task) => ({ nodeId: targetNodeId, content: task.text || localStreamed })).catch((error) => {
                            if (!isNodeTaskActive(targetNodeId, textTaskId)) return { nodeId: targetNodeId, content: "" };
                            throw error;
                        });
                    }),
                );
                const answerByNodeId = new Map(answers.map((item) => [item.nodeId, item.content]));
                setNodes((prev) =>
                    prev.some((node) => (node.id === nodeId && isConfigNode) || (node.metadata?.clientTaskId === textTaskId && isNodeTaskActive(node.id, textTaskId))) ? prev.map((node) =>
                        (node.id !== nodeId || !isConfigNode) && (node.metadata?.clientTaskId !== textTaskId || !isNodeTaskActive(node.id, textTaskId)) ? node
                            : childIds.includes(node.id)
                            ? { ...node, metadata: { ...node.metadata, content: answerByNodeId.get(node.id) || streamed, status: NODE_STATUS_SUCCESS } }
                            : node.id === nodeId && isConfigNode
                                ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_SUCCESS } }
                                : node.id === nodeId && !editingTextNode
                                    ? { ...node, type: CanvasNodeType.Text, title: prompt.slice(0, 32) || "Generated Text", metadata: { ...node.metadata, content: answerByNodeId.get(node.id) || streamed, status: NODE_STATUS_SUCCESS } }
                                    : node,
                    ) : prev,
                );
            } catch (error) {
                if (submittedTask && !isNodeTaskActive(submittedTask.nodeId, submittedTask.id)) return;
                const errorDetails = error instanceof Error ? error.message : "生成失败";
                message.error(errorDetails);
                setNodes((prev) => {
                    const isConfigNode = sourceNode?.type === CanvasNodeType.Config;
                    if (mode === "text" && !prev.some((node) => (node.id === nodeId && isConfigNode)
                        || (node.metadata?.clientTaskId === textTaskId && isNodeTaskActive(node.id, textTaskId)))) return prev;
                    return prev.map((node) => {
                        if (mode === "text" && (node.id !== nodeId || !isConfigNode)
                            && (node.metadata?.clientTaskId !== textTaskId || !isNodeTaskActive(node.id, textTaskId))) return node;
                        if (node.id !== nodeId && !pendingChildIds.includes(node.id)) return node;
                        if (node.id === nodeId && !markSourceStatus) return node;
                        return { ...node, metadata: { ...node.metadata, status: NODE_STATUS_ERROR, errorDetails } };
                    });
                });
                if (workflowInputs?.signal) return { ok: false, code: "generation_failed", message: errorDetails, nodeId } as const;
            } finally {
                if (runningRequestRef.current === runningRequest) setRunningNodeId(null);
            }
        },
        [effectiveConfig, modal, openConfigDialog, openMaskEdit, isNodeTaskActive, submitNodeTask, handleStopNode],
    );

    const getAgentView = useCallback(() => {
        const current = nodesRef.current;
        return canvasAgentView(current, hiddenBatchChildIds(current), useCanvasStageStore.getState().viewport, containerRef.current?.getBoundingClientRect() ?? size);
    }, [size]);

    const getCanvasAgentContext = useCallback(
        (agentState: CanvasAgentState) =>
            buildCanvasAgentContext({
                projectId,
                projectTitle: projectTitle || "未命名画布",
                nodes: nodesRef.current,
                connections: connectionsRef.current,
                selectedNodeIds: selectedNodeIdsRef.current,
                view: getAgentView(),
                config: agentEffectiveConfig,
                autoGenerateMedia: resolvedAgentConfig.autoGenerateMedia,
                agentState,
            }),
        [agentEffectiveConfig, getAgentView, projectId, projectTitle, resolvedAgentConfig.autoGenerateMedia],
    );

    const generateProductImages = useCallback(async (source: CanvasNodeData, prompts: string[], designer = false) => {
        const current = nodesRef.current.find(node => node.id === source.id);
        if (!isReviewImage(current) || current.metadata?.content !== source.metadata?.content) {
            message.warning("商品参考图已变更，请重新选择");
            return;
        }
        const config = designer ? buildDesignerImageConfig(agentEffectiveConfig, current) : buildGenerationConfig(effectiveConfig, current, "image");
        if (!config.activeChannelId || !isAiConfigReady(config, config.model) || isKIESeedreamLayerDecompositionModel(config.model)) {
            message.warning("请先选择可用的商品生图模型和渠道");
            return;
        }
        const drafts = prompts.map(prompt => {
            const draft = createCanvasNode(CanvasNodeType.Image, current.position, {
                prompt, model: config.model, channelId: config.activeChannelId, count: 1, status: "idle",
                workflowRef: undefined, quality: config.quality, size: config.size, excludeUpstreamText: true,
            });
            draft.title = prompt.slice(0, 32);
            return draft;
        });
        const placed = placeImageResults(nodesRef.current, source.id, undefined, drafts);
        const links = placed.map(node => ({ id: nanoid(), fromNodeId: source.id, toNodeId: node.id }));
        nodesRef.current = [...nodesRef.current, ...placed];
        connectionsRef.current = [...connectionsRef.current, ...links];
        setNodes(nodesRef.current);
        setConnections(connectionsRef.current);
        for (const draft of placed) {
            const node = nodesRef.current.find(item => item.id === draft.id);
            if (!node || node.metadata?.status !== "idle") continue;
            const inputs = connectionsRef.current.filter(link => link.toNodeId === node.id);
            const latestSource = nodesRef.current.find(item => item.id === source.id);
            if (inputs.length !== 1 || inputs[0].fromNodeId !== source.id || latestSource?.metadata?.content !== source.metadata?.content
                || node.metadata.count !== 1 || node.metadata.prompt !== draft.metadata?.prompt) {
                message.warning("参考图或待生成内容已变化，后续图片已保留为草稿");
                break;
            }
            const failure = await handleGenerateNode(node.id, "image", node.metadata.prompt || "");
            if (failure) {
                message.warning("生成已中断，后续图片已保留为草稿");
                break;
            }
        }
    }, [agentEffectiveConfig, effectiveConfig, handleGenerateNode, message]);

    const generateDesignerProducts = useCallback((source: CanvasNodeData, prompts: string[]) => generateProductImages(source, prompts, true), [generateProductImages]);

    const handleGenerateDraftNode = useCallback((nodeId: string, prompt: string) => handleGenerateNode(nodeId, "image", prompt), [handleGenerateNode]);

    const executeCanvasAgentAction = useCallback(
        async (action: CanvasAgentAction, messageReferenceNodeIds: string[], signal: AbortSignal, onProgress?: (label: string) => void, requireImageConfirmation = false): Promise<CanvasAgentToolResult> => {
            const args = action.arguments;
            const stringValue = (key: string) => (typeof args[key] === "string" ? (args[key] as string).trim() : "");
            const stringValues = (key: string) =>
                Array.isArray(args[key])
                    ? [...new Set((args[key] as unknown[]).filter((value): value is string => typeof value === "string").map((value) => value.trim()).filter(Boolean))]
                    : [];
            const getNode = (nodeId: string) => nodesRef.current.find((node) => node.id === nodeId);
            const missingNodeResult = (nodeId: string): CanvasAgentToolResult => ({ ok: false, code: "node_not_found", message: "找不到节点 " + nodeId });
            const validateNodeIds = (nodeIds: string[]) => nodeIds.find((nodeId) => !getNode(nodeId)) || "";
            const selectOnly = (nodeId: string) => {
                const nextSelection = new Set([nodeId]);
                selectedNodeIdsRef.current = nextSelection;
                setSelectedNodeIds(nextSelection);
                setSelectedConnectionId(null);
            };
            const commitNodes = (nextNodes: CanvasNodeData[]) => {
                nodesRef.current = nextNodes;
                setNodes(nextNodes);
            };
            const commitConnections = (nextConnections: CanvasConnection[]) => {
                connectionsRef.current = nextConnections;
                setConnections(nextConnections);
            };
            const nextNodeCenter = (type: CanvasNodeType, sourceNodes: CanvasNodeData[], sizeOverride?: { width: number; height: number }) => {
                const spec = sizeOverride ? { ...getNodeSpec(type), ...sizeOverride } : getNodeSpec(type);
                const gapX = 72;
                const gapY = 72;
                const columns = 3;
                const fallbackNodes = nodesRef.current.filter(
                    (node) =>
                        node.type !== CanvasNodeType.Group &&
                        node.type !== CanvasNodeType.Config &&
                        node.type !== CanvasNodeType.Director &&
                        !node.metadata?.groupId &&
                        !node.metadata?.excludeUpstreamText,
                );
                const candidates = sourceNodes.length ? sourceNodes : fallbackNodes;
                const source = candidates.length
                    ? candidates.reduce((rightmost, node) => (node.position.x + node.width > rightmost.position.x + rightmost.width ? node : rightmost))
                    : null;
                const canvasCenter = getCanvasCenter();
                const startX = source ? source.position.x + source.width + 96 + spec.width / 2 : canvasCenter.x;
                const startY = source ? source.position.y + spec.height / 2 : canvasCenter.y;
                const collides = (x: number, y: number) => {
                    const left = x - spec.width / 2;
                    const right = x + spec.width / 2;
                    const top = y - spec.height / 2;
                    const bottom = y + spec.height / 2;
                    return nodesRef.current.some(
                        (node) =>
                            left < node.position.x + node.width + gapX &&
                            right + gapX > node.position.x &&
                            top < node.position.y + node.height + gapY &&
                            bottom + gapY > node.position.y,
                    );
                };
                const maxSlots = Math.max(30, (nodesRef.current.length + 1) * columns * 2);

                for (let slot = 0; slot < maxSlots; slot += 1) {
                    const x = startX + (slot % columns) * (spec.width + gapX);
                    const y = startY + Math.floor(slot / columns) * (spec.height + gapY);
                    if (!collides(x, y)) return { x, y };
                }

                return {
                    x: startX,
                    y: Math.max(canvasCenter.y, ...nodesRef.current.map((node) => node.position.y + node.height + gapY + spec.height / 2)),
                };
            };

            const isAgentWriteAction = action.name === "generate_image" || action.name === "edit_image" || action.name === "generate_video" || action.name === "generate_audio" || action.name === "create_text_node" || action.name === "update_text_node" || action.name === "update_node" || action.name === "delete_node" || action.name === "create_connection" || action.name === "delete_connection" || action.name === "create_group" || action.name === "arrange_nodes";
            const autoTitlePending = useCanvasStore.getState().projects.find((project) => project.id === projectId)?.autoTitlePending === true;
            if (autoTitlePending && action.name !== "create_primary_script_node" && isAgentWriteAction) {
                updateProject(projectId, { autoTitlePending: false });
            }

            try {
                if (action.name === "set_agent_state") {
                    const referencedNodeIds = [...stringValues("approvedNodeIds"), ...stringValues("referenceNodeIds")];
                    const missingNodeId = validateNodeIds(referencedNodeIds);
                    return missingNodeId ? missingNodeResult(missingNodeId) : { ok: true };
                }

                if (action.name === "get_canvas_summary") {
                    const { orderedNodes, view } = canvasAgentWindow(nodesRef.current, selectedNodeIdsRef.current, getAgentView());
                    return {
                        ok: true,
                        project: { id: projectId, title: projectTitle || "未命名画布" },
                        selectedNodeIds: Array.from(selectedNodeIdsRef.current),
                        view,
                        nodes: orderedNodes.map(canvasAgentNodeSummary),
                        connections: connectionsRef.current.slice(0, 240),
                    };
                }

                if (action.name === "get_selected_nodes") {
                    return { ok: true, nodes: nodesRef.current.filter((node) => selectedNodeIdsRef.current.has(node.id)).map(canvasAgentNodeSummary) };
                }

                if (action.name === "query_canvas_nodes") {
                    const nodeId = stringValue("nodeId");
                    const keyword = stringValue("keyword").toLowerCase();
                    const type = stringValue("type");
                    const page = Math.max(1, Math.floor(Number(args.page) || 1));
                    const pageSize = Math.max(1, Math.min(50, Math.floor(Number(args.pageSize) || 20)));
                    const filtered = nodesRef.current.filter((node) => {
                        if (nodeId && node.id !== nodeId) return false;
                        if (type && node.type !== type) return false;
                        if (!keyword) return true;
                        const content = isCanvasImageNodeType(node.type) || node.type === CanvasNodeType.Video || node.type === CanvasNodeType.Audio ? "" : node.metadata?.content || "";
                        return `${node.title} ${content} ${node.metadata?.prompt || ""}`.toLowerCase().includes(keyword);
                    });
                    return {
                        ok: true,
                        items: filtered.slice((page - 1) * pageSize, page * pageSize).map((node) => ({
                            id: node.id,
                            type: node.type,
                            title: node.title,
                            status: node.metadata?.status,
                            groupId: node.metadata?.groupId,
                        })),
                        total: filtered.length,
                        page,
                        pageSize,
                    };
                }

                if (action.name === "get_generation_config") {
                    const videoModel = agentEffectiveConfig.videoModel || agentEffectiveConfig.model;
                    const audioModel = agentEffectiveConfig.audioModel;
                    const audioConfig = { ...agentEffectiveConfig, model: audioModel, activeChannelId: agentEffectiveConfig.audioChannelId || agentEffectiveConfig.activeChannelId };
                    const grokTts = isGrok2APITtsConfig(audioConfig, audioModel);
                    const miniMaxTts = isMiniMaxTtsConfig(audioConfig, audioModel);
                    return {
                        ok: true,
                        models: {
                            text: agentEffectiveConfig.textModel || agentEffectiveConfig.model,
                            image: agentEffectiveConfig.imageModel || agentEffectiveConfig.model,
                            video: videoModel,
                            audio: agentEffectiveConfig.audioModel,
                        },
                        imageQuality: agentEffectiveConfig.quality,
                        imageSize: agentEffectiveConfig.size,
                        videoQuality: agentEffectiveConfig.vquality,
                        videoSize: agentEffectiveConfig.videoSize,
                        autoGenerateMedia: resolvedAgentConfig.autoGenerateMedia,
                        imageCount: 1,
                        videoSeconds: agentEffectiveConfig.videoSeconds,
                        videoGenerateAudio: agentEffectiveConfig.videoGenerateAudio,
                        videoDuration: canvasAgentVideoDurationHint(videoModel),
                        audioVoice: isGeminiTtsModel(audioModel) && isGeminiConfig(audioConfig, audioModel) ? agentEffectiveConfig.geminiTtsVoice : miniMaxTts ? agentEffectiveConfig.miniMaxTtsVoice : isGlmTtsModel(audioModel) ? agentEffectiveConfig.glmTtsVoice : grokTts ? agentEffectiveConfig.grokTtsVoice : agentEffectiveConfig.audioVoice,
                        audioLanguage: grokTts ? agentEffectiveConfig.grokTtsLanguage : "",
                        audioFormat: miniMaxTts ? agentEffectiveConfig.miniMaxTtsFormat : isGlmTtsModel(audioModel) ? agentEffectiveConfig.glmTtsFormat : grokTts ? agentEffectiveConfig.grokTtsFormat : agentEffectiveConfig.audioFormat,
                        audioSpeed: miniMaxTts ? agentEffectiveConfig.miniMaxTtsSpeed : isGlmTtsModel(audioModel) ? agentEffectiveConfig.glmTtsSpeed : grokTts ? agentEffectiveConfig.grokTtsSpeed : agentEffectiveConfig.audioSpeed,
                    };
                }

                if (action.name === "get_node") {
                    const nodeId = stringValue("nodeId");
                    const node = getNode(nodeId);
                    return node ? { ok: true, node: canvasAgentNodeSummary(node) } : missingNodeResult(nodeId);
                }

                if (action.name === "get_upstream_nodes" || action.name === "get_downstream_nodes" || action.name === "get_connected_nodes") {
                    const nodeId = stringValue("nodeId");
                    if (!getNode(nodeId)) return missingNodeResult(nodeId);
                    const upstreamIds = connectionsRef.current.filter((connection) => connection.toNodeId === nodeId).map((connection) => connection.fromNodeId);
                    const downstreamIds = connectionsRef.current.filter((connection) => connection.fromNodeId === nodeId).map((connection) => connection.toNodeId);
                    const upstream = nodesRef.current.filter((node) => upstreamIds.includes(node.id)).map(canvasAgentNodeSummary);
                    const downstream = nodesRef.current.filter((node) => downstreamIds.includes(node.id)).map(canvasAgentNodeSummary);
                    if (action.name === "get_upstream_nodes") return { ok: true, nodes: upstream };
                    if (action.name === "get_downstream_nodes") return { ok: true, nodes: downstream };
                    return { ok: true, upstream, downstream };
                }

                if (action.name === "get_generation_task" || action.name === "get_media_task_status") {
                    const nodeId = stringValue("nodeId");
                    const node = getNode(nodeId);
                    if (!node) return missingNodeResult(nodeId);
                    if (![CanvasNodeType.Image, CanvasNodeType.Panorama, CanvasNodeType.Video, CanvasNodeType.Audio].includes(node.type)) {
                        return { ok: false, code: "not_media_node", message: "节点 " + nodeId + " 不是媒体节点" };
                    }
                    return { ok: true, ...canvasAgentTaskSummary(node) };
                }

                if (action.name === "create_primary_script_node" || action.name === "create_text_node") {
                    const sourceNodeIds = stringValues("sourceNodeIds");
                    const missingNodeId = validateNodeIds(sourceNodeIds);
                    if (missingNodeId) return missingNodeResult(missingNodeId);
                    const sourceNodes = sourceNodeIds.map((nodeId) => getNode(nodeId)!);
                    const content = stringValue("content");
                    const nodeSize = action.name === "create_primary_script_node" ? AGENT_PRIMARY_SCRIPT_NODE_SIZE : undefined;
                    const nodeCenter = nextNodeCenter(CanvasNodeType.Text, sourceNodes, nodeSize);
                    const node = createCanvasNode(CanvasNodeType.Text, nodeCenter, {
                        content,
                        prompt: content,
                        status: NODE_STATUS_SUCCESS,
                    });
                    if (nodeSize) {
                        node.position = { x: nodeCenter.x - nodeSize.width / 2, y: nodeCenter.y - nodeSize.height / 2 };
                        node.width = nodeSize.width;
                        node.height = nodeSize.height;
                    }
                    node.title = stringValue("title") || content.slice(0, 32) || "文本";
                    const createdConnections = sourceNodeIds.map((sourceNodeId) => ({ id: nanoid(), fromNodeId: sourceNodeId, toNodeId: node.id }));
                    commitNodes([...nodesRef.current, node]);
                    commitConnections([...connectionsRef.current, ...createdConnections]);
                    selectOnly(node.id);
                    const projectTitle = stringValue("projectTitle");
                    if (action.name === "create_primary_script_node" && autoTitlePending) {
                        renameProject(projectId, projectTitle);
                    }
                    return { ok: true, nodeId: node.id, connectionIds: createdConnections.map((connection) => connection.id), node: canvasAgentNodeSummary(node) };
                }

                if (action.name === "update_text_node") {
                    const nodeId = stringValue("nodeId");
                    const node = getNode(nodeId);
                    if (!node) return missingNodeResult(nodeId);
                    if (node.type !== CanvasNodeType.Text) return { ok: false, code: "invalid_node_type", message: "只能用 update_text_node 修改文本节点" };
                    const title = stringValue("title");
                    const content = stringValue("content");
                    const nextNodes = nodesRef.current.map((item) =>
                        item.id === nodeId
                            ? {
                                ...item,
                                title: title || item.title,
                                metadata: content ? { ...item.metadata, content, prompt: content, status: NODE_STATUS_SUCCESS, errorDetails: undefined } : item.metadata,
                            }
                            : item,
                    );
                    commitNodes(nextNodes);
                    return { ok: true, nodeId, node: canvasAgentNodeSummary(nextNodes.find((item) => item.id === nodeId)!) };
                }

                if (action.name === "update_node") {
                    const nodeId = stringValue("nodeId");
                    if (!getNode(nodeId)) return missingNodeResult(nodeId);
                    const nextNodes = nodesRef.current.map((node) => (node.id === nodeId ? { ...node, title: stringValue("title") || node.title } : node));
                    commitNodes(nextNodes);
                    return { ok: true, nodeId, node: canvasAgentNodeSummary(nextNodes.find((node) => node.id === nodeId)!) };
                }

                if (action.name === "update_node_layout") {
                    const nodeId = stringValue("nodeId");
                    const node = getNode(nodeId);
                    if (!node) return missingNodeResult(nodeId);
                    const positionArg = args.position;
                    const sizeArg = args.size;
                    const position = positionArg && typeof positionArg === "object" ? positionArg as { x: number; y: number } : undefined;
                    const requestedSize = sizeArg && typeof sizeArg === "object" ? sizeArg as { width: number; height: number } : undefined;
                    let nextSize = requestedSize;
                    if (requestedSize && isCanvasImageNodeType(node.type)) {
                        const ratio = node.height > 0 ? node.width / node.height : 1;
                        nextSize = { width: requestedSize.width, height: Math.max(60, Math.round(requestedSize.width / ratio)) };
                    }
                    const nextNodes = nodesRef.current.map((item) => (item.id === nodeId ? {
                        ...item,
                        position: position ? { x: position.x, y: position.y } : item.position,
                        width: nextSize ? nextSize.width : item.width,
                        height: nextSize ? nextSize.height : item.height,
                    } : item));
                    commitNodes(nextNodes);
                    return { ok: true, nodeId, node: canvasAgentNodeSummary(nextNodes.find((item) => item.id === nodeId)!) };
                }

                if (action.name === "focus_canvas") {
                    const nodeIds = stringValues("nodeIds");
                    const missingNodeId = validateNodeIds(nodeIds);
                    if (missingNodeId) return missingNodeResult(missingNodeId);
                    if (nodeIds.length) {
                        const targets = nodeIds.map((nodeId) => getNode(nodeId)!);
                        const minX = Math.min(...targets.map((node) => node.position.x));
                        const minY = Math.min(...targets.map((node) => node.position.y));
                        const maxX = Math.max(...targets.map((node) => node.position.x + node.width));
                        const maxY = Math.max(...targets.map((node) => node.position.y + node.height));
                        const width = Math.max(1, maxX - minX);
                        const height = Math.max(1, maxY - minY);
                        const zoom = Math.max(0.05, Math.min(5, Math.min((size.width * 0.6) / width, (size.height * 0.6) / height)));
                        setViewport({ x: size.width / 2 - ((minX + maxX) / 2) * zoom, y: size.height / 2 - ((minY + maxY) / 2) * zoom, k: zoom });
                        selectOnly(nodeIds[nodeIds.length - 1]);
                        return { ok: true, focusedNodeIds: nodeIds, zoom };
                    }
                    const viewport = useCanvasStageStore.getState().viewport;
                    const zoom = typeof args.zoom === "number" ? Math.max(0.05, Math.min(5, args.zoom)) : viewport.k;
                    const centerArg = args.center;
                    const center = centerArg && typeof centerArg === "object" ? centerArg as { x: number; y: number } : undefined;
                    const worldCenter = center || { x: (size.width / 2 - viewport.x) / viewport.k, y: (size.height / 2 - viewport.y) / viewport.k };
                    setViewport({ x: size.width / 2 - worldCenter.x * zoom, y: size.height / 2 - worldCenter.y * zoom, k: zoom });
                    return { ok: true, zoom, center: worldCenter };
                }

                if (action.name === "run_canvas_flow") {
                    if (!resolvedAgentConfig.autoGenerateMedia) return { ok: false, code: "auto_generate_disabled", message: "Agent 自动生成已关闭，无法批量执行；请在 Agent 设置中开启自动生成图片/视频/音频" };
                    const requestedIds = stringValues("nodeIds");
                    const missingNodeId = validateNodeIds(requestedIds);
                    if (missingNodeId) return missingNodeResult(missingNodeId);
                    const pending = nodesRef.current.filter((node) => (node.type === CanvasNodeType.Image || node.type === CanvasNodeType.Video || node.type === CanvasNodeType.Audio)
                        && node.metadata?.status === "idle" && !node.metadata?.content && Boolean(node.metadata?.prompt)
                        && (!requestedIds.length || requestedIds.includes(node.id)));
                    if (!pending.length) return { ok: true, executed: [], message: "没有找到待生成的媒体节点" };
                    if (requireImageConfirmation && pending.some(node => node.type === CanvasNodeType.Image)) {
                        return { ok: false, code: "image_confirmation_required", message: "流程包含待确认的图片，请先在提示词卡片或图片节点上确认生图。" };
                    }
                    const order = canvasFlowOrder(pending.map(node => node.id), connectionsRef.current);
                    if (order.length !== pending.length) return { ok: false, code: "cycle", message: "连线存在循环，请检查后重试" };
                    const waitForCompletion = args.waitForCompletion !== false;
                    const executed: Array<{ nodeId: string; status: string }> = [];
                    const dependencies = connectionsRef.current;
                    const flowSignal = waitForCompletion ? AbortSignal.any([signal, AbortSignal.timeout(300000)]) : signal;
                    const cancelled = new Promise<"timeout">(resolve => flowSignal.addEventListener("abort", () => resolve("timeout"), { once: true }));
                    for (const nodeId of order) {
                        signal.throwIfAborted();
                        const node = getNode(nodeId);
                        const step = (executed.length + 1) + "/" + order.length + " · " + (node?.title || nodeId);
                        const stop = (code: string, reason: string) => ({ ok: false, code, executed, order, message: step + "，" + reason + "。已停止后续执行。" });
                        if (flowSignal.aborted) return stop("timeout", "等待超时");
                        if (!node) return stop("missing", "找不到节点");
                        if (node.metadata?.status !== "idle" || node.metadata.content || !node.metadata.prompt?.trim()) return stop("changed", "节点状态已变化");
                        if (waitForCompletion && dependencies.some(edge => {
                            if (edge.toNodeId !== nodeId) return false;
                            const source = getNode(edge.fromNodeId);
                            return !source || ([CanvasNodeType.Image, CanvasNodeType.Video, CanvasNodeType.Audio].includes(source.type) && !source.metadata?.content);
                        })) return stop("missing_input", "上游节点缺失或尚无结果");
                        onProgress?.("正在执行 " + step);
                        const mode = node.type === CanvasNodeType.Video ? "video" : node.type === CanvasNodeType.Audio ? "audio" : "image";
                        const failure = await Promise.race([
                            cancelled,
                            handleGenerateNode(nodeId, mode, node.metadata.prompt, undefined, false, undefined, { signal: flowSignal }),
                        ]);
                        signal.throwIfAborted();
                        if (failure === "timeout") return stop("timeout", "等待超时");
                        if (failure) return stop(failure.code, failure.message);
                        const status = waitForCompletion ? await Promise.race([cancelled, waitForCanvasNode(nodeId, getNode, flowSignal)]) : "submitted";
                        signal.throwIfAborted();
                        executed.push({ nodeId, status });
                        if (status !== "success" && status !== "submitted") {
                            const reasons = { error: "生成失败", stopped: "节点已停止", missing: "找不到节点", timeout: "等待超时", not_submitted: "任务未提交" };
                            return stop(status, reasons[status]);
                        }
                    }
                    return { ok: true, executed, order, message: (waitForCompletion ? "已完成 " : "已提交 ") + executed.length + " 个节点。" };
                }

                if (action.name === "delete_node") {
                    const nodeId = stringValue("nodeId");
                    if (!getNode(nodeId)) return missingNodeResult(nodeId);
                    const beforeNodeIds = nodesRef.current.map((node) => node.id);
                    deleteNodes(new Set([nodeId]));
                    const remainingNodeIds = new Set(nodesRef.current.map((node) => node.id));
                    return { ok: true, deletedNodeIds: beforeNodeIds.filter((id) => !remainingNodeIds.has(id)) };
                }

                if (action.name === "create_connection") {
                    const fromNodeId = stringValue("fromNodeId");
                    const toNodeId = stringValue("toNodeId");
                    const fromNode = getNode(fromNodeId);
                    const toNode = getNode(toNodeId);
                    if (!fromNode) return missingNodeResult(fromNodeId);
                    if (!toNode) return missingNodeResult(toNodeId);
                    if (fromNodeId === toNodeId) return { ok: false, code: "self_connection", message: "节点不能连接到自身" };
                    const typeError = canvasConnectionTypeError(fromNode, toNode);
                    if (typeError) return { ok: false, code: "invalid_connection", message: typeError };
                    const existing = connectionsRef.current.find((connection) => connection.fromNodeId === fromNodeId && connection.toNodeId === toNodeId);
                    if (existing) return { ok: true, connectionId: existing.id, alreadyExists: true };
                    if (canvasConnectionCreatesCycle(connectionsRef.current, fromNodeId, toNodeId)) return { ok: false, code: "cycle_detected", message: "该连线会让画布形成循环，未执行" };
                    const connection = { id: nanoid(), fromNodeId, toNodeId };
                    applyPanelConnections(toNodeId, [...connectionsRef.current, connection]);
                    return { ok: true, connectionId: connection.id };
                }

                if (action.name === "delete_connection") {
                    const connectionId = stringValue("connectionId");
                    if (!connectionsRef.current.some((connection) => connection.id === connectionId)) {
                        return { ok: false, code: "connection_not_found", message: "找不到连线 " + connectionId };
                    }
                    deleteConnection(connectionId);
                    return { ok: true, deletedConnectionId: connectionId };
                }

                if (action.name === "crop_image" || action.name === "layout_image" || action.name === "upscale_image" || action.name === "split_image") {
                    const nodeId = stringValue("nodeId");
                    const source = getNode(nodeId);
                    if (!source) return missingNodeResult(nodeId);
                    if (!isCanvasImageNodeType(source.type) || !source.metadata?.content) return { ok: false, code: "image_reference_required", message: "需要一个已有内容的图片节点" };
                    const title = stringValue("title");
                    const input = source.metadata.layers?.length ? await visibleCanvasImage(source) : source.metadata.content;
                    let derived: Array<{ dataUrl: string; title: string; width: number; height: number; prompt: string; layers?: CanvasNodeMetadata["layers"] }>;
                    if (action.name === "layout_image") {
                        const layout = await layoutImage(input, args as ImageLayout);
                        const images = await Promise.all(layout.layers.map(async (layer) => {
                            const image = await uploadImage(layer.dataUrl);
                            return { ...image, content: image.url };
                        }));
                        const layers = buildCanvasNodeLayers(images, layout.layers.map(layer => layer.title));
                        const preview = Math.min(640, Math.max(320, source.width, source.height));
                        derived = [{ dataUrl: layout.dataUrl, title: title || "分层排版", ...fitNodeSize(layout.width, layout.height, preview, preview), prompt: layout.prompt, layers }];
                    } else if (action.name === "crop_image") {
                        const cropArg = args.crop;
                        const crop = cropArg && typeof cropArg === "object" ? cropArg as { x: number; y: number; width: number; height: number } : undefined;
                        const cropped = await cropDataUrl(input, crop);
                        const dimensions = await readImageMeta(cropped);
                        const width = Math.min(source.width, Math.max(220, dimensions.width));
                        derived = [{ dataUrl: cropped, title: title || "裁剪图片", width, height: width * (dimensions.height / dimensions.width), prompt: `本地裁剪 crop_image：${crop ? JSON.stringify(crop) : "居中正方形"}，输出 ${dimensions.width}×${dimensions.height}` }];
                    } else if (action.name === "upscale_image") {
                        const targetLongEdge = typeof args.targetLongEdge === "number" ? args.targetLongEdge : 2048;
                        const algorithm = typeof args.algorithm === "string" ? args.algorithm : "high";
                        const upscaled = await upscaleDataUrl(input, { targetLongEdge, algorithm: algorithm as CanvasImageUpscaleParams["algorithm"] });
                        const dimensions = await readImageMeta(upscaled);
                        const size = fitNodeSize(dimensions.width, dimensions.height);
                        derived = [{ dataUrl: upscaled, title: title || "放大图片", width: size.width, height: size.height, prompt: `本地缩放 upscale_image：长边 ${targetLongEdge}px，算法 ${algorithm}` }];
                    } else {
                        const parts = await splitDataUrl(input, {
                            horizontalLines: Array.isArray(args.horizontalLines) ? args.horizontalLines as number[] : [],
                            verticalLines: Array.isArray(args.verticalLines) ? args.verticalLines as number[] : [],
                        });
                        const rows = (Array.isArray(args.horizontalLines) ? args.horizontalLines.length : 0) + 1;
                        const columns = (Array.isArray(args.verticalLines) ? args.verticalLines.length : 0) + 1;
                        const cellWidth = source.width / columns;
                        const cellHeight = source.height / rows;
                        derived = parts.map((part) => ({
                            dataUrl: part.dataUrl,
                            prompt: `本地切图 split_image：水平线 ${JSON.stringify(args.horizontalLines || [])}，垂直线 ${JSON.stringify(args.verticalLines || [])}，第 ${part.row + 1} 行第 ${part.column + 1} 列`,
                            title: title ? `${title} ${part.row + 1}-${part.column + 1}` : `${source.title || "图片"} ${part.row + 1}-${part.column + 1}`,
                            width: cellWidth,
                            height: cellHeight,
                        }));
                    }

                    const uploaded = await Promise.all(derived.map((item) => uploadImage(item.dataUrl)));
                    if (getNode(nodeId)?.metadata?.content !== source.metadata.content || getNode(nodeId)?.metadata?.layers !== source.metadata.layers) return { ok: false, code: "source_changed", message: "原图或图层已变化，请重新选择" };
                    const childNodes = derived.map((item, index): CanvasNodeData => ({
                        id: nanoid(), type: CanvasNodeType.Image, title: item.title, width: item.width, height: item.height,
                        position: { x: source.position.x + source.width + 96 + index * (item.width + 16), y: source.position.y },
                        metadata: { ...imageMetadata(uploaded[index]), prompt: item.prompt, layers: item.layers },
                    }));
                    const createdConnections = childNodes.map((child) => ({ id: nanoid(), fromNodeId: nodeId, toNodeId: child.id }));
                    commitNodes([...nodesRef.current, ...childNodes]);
                    commitConnections([...connectionsRef.current, ...createdConnections]);
                    selectOnly(childNodes[0].id);
                    return { ok: true, nodeId: childNodes[0].id, createdNodeIds: childNodes.map((child) => child.id), connectionIds: createdConnections.map((connection) => connection.id) };
                }

                if (action.name === "angle_image" || action.name === "edit_image_region") {
                    const nodeId = stringValue("nodeId");
                    const source = getNode(nodeId);
                    if (!source) return missingNodeResult(nodeId);
                    if (!isCanvasImageNodeType(source.type) || !source.metadata?.content) return { ok: false, code: "image_reference_required", message: "需要一个已有内容的图片节点" };
                    const generationConfig = buildDesignerImageConfig(agentEffectiveConfig, source);
                    if (!agentEffectiveConfig.imageWorkflowRef && (!generationConfig.activeChannelId || !isAiConfigReady(generationConfig, generationConfig.model))) {
                        return { ok: false, code: "model_not_configured", message: "请先在全局配置中完成图片模型配置" };
                    }
                    if (agentEffectiveConfig.imageWorkflowRef && !useUserStore.getState().token) {
                        return { ok: false, code: "login_required", message: "工作流生成需要先登录" };
                    }

                    let prompt: string;
                    let referenceImages: ReferenceImage[];
                    let nodeTitle: string;
                    let feature = "局部编辑";
                    if (action.name === "angle_image") {
                        feature = "换视角";
                        const params: CanvasImageAngleParams = {
                            horizontalAngle: typeof args.horizontalAngle === "number" ? args.horizontalAngle : 0,
                            pitchAngle: typeof args.pitchAngle === "number" ? args.pitchAngle : 9,
                            cameraDistance: typeof args.cameraDistance === "number" ? args.cameraDistance : 4.8,
                            wideAngle: args.wideAngle === true,
                        };
                        prompt = stringValue("prompt") || buildAnglePrompt(params);
                        nodeTitle = stringValue("title") || buildAngleLabel(params);
                        referenceImages = [{ id: source.id, name: `image-${source.id}.png`, type: source.metadata.mimeType || "image/png", dataUrl: source.metadata.content, storageKey: source.metadata.storageKey }];
                    } else {
                        const userPrompt = stringValue("prompt");
                        const regions = (args.regions as Array<{ x: number; y: number; width: number; height: number }>) || [];
                        const token = useUserStore.getState().token;
                        const original = source.metadata.layers?.length && !source.metadata.pixelEditComposite ? await visibleCanvasImage(source) : source.metadata.content;
                        const reference = await buildRegionReference(original, regions, () => {
                            const latest = getNode(nodeId)?.metadata;
                            return Boolean(containerRef.current && latest && latest.content === source.metadata?.content && latest.layers === source.metadata?.layers && token === useUserStore.getState().token);
                        });
                        if (!reference) {
                            return { ok: false, code: "image_changed", message: "原图已变化，请重新定位选区" };
                        }
                        referenceImages = [reference];
                        prompt = `${IMAGE_MASK_EDIT_PROMPT_PREFIX}${userPrompt}`;
                        nodeTitle = stringValue("title") || userPrompt.slice(0, 32) || "局部编辑结果";
                    }

                    const generationMetadata = buildImageGenerationMetadata("edit", generationConfig, 1, referenceImages, feature);
                    const childId = nanoid();
                    const clientTaskId = `client_image_task_${nanoid()}`;
                    const center = action.name === "edit_image_region" && nextNodeCenter(CanvasNodeType.Image, [source], { width: source.width, height: source.height });
                    const child: CanvasNodeData = {
                        id: childId,
                        type: CanvasNodeType.Image,
                        title: nodeTitle,
                        position: center ? { x: center.x - source.width / 2, y: center.y - source.height / 2 } : { x: source.position.x + source.width + 96, y: source.position.y },
                        width: source.width,
                        height: source.height,
                        metadata: { prompt, status: "idle", clientTaskId, imageTaskId: clientTaskId, ...generationMetadata },
                    };
                    const createdConnections = [{ id: nanoid(), fromNodeId: nodeId, toNodeId: childId }];
                    commitNodes([...nodesRef.current, child]);
                    commitConnections([...connectionsRef.current, ...createdConnections]);
                    selectOnly(childId);

                    if (requireImageConfirmation || !resolvedAgentConfig.autoGenerateMedia) {
                        return { ok: true, submitted: false, message: "图片节点已创建并完成参数配置，尚未提交生成", nodeId: childId, createdNodeIds: [childId], connectionIds: createdConnections.map((connection) => connection.id) };
                    }

                    const runningRequest = Symbol();
                    runningRequestRef.current = runningRequest;
                    setRunningNodeId(childId);
                    const nextNodes = nodesRef.current.map((node) => (node.id === childId ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_LOADING, startedAt: Date.now(), progress: 0 } } : node));
                    commitNodes(nextNodes);
                    const startedAt = nextNodes.find((node) => node.id === childId)?.metadata?.startedAt || Date.now();
                    try {
                        const task = await submitNodeTask(childId, clientTaskId, (signal, onServerTask) => createCanvasImageTask(generationConfig, prompt, referenceImages, { signal, onServerTask, nodeId: childId, sourceId: projectId, clientTaskId, feature }));
                        if (!isNodeTaskActive(childId, clientTaskId)) return { ok: false, code: "task_cancelled", message: "生成已停止", nodeId: childId };
                        commitNodes(applyCanvasImageTaskUpdate(nodesRef.current, childId, task, startedAt, { width: source.width, height: source.height }, clientTaskId));
                        commitConnections(applyCanvasImageTaskConnections(connectionsRef.current, childId, task));
                        return { ok: true, submitted: true, nodeId: childId, createdNodeIds: [childId], connectionIds: createdConnections.map((connection) => connection.id), ...canvasAgentTaskSummary(getNode(childId) || child) };
                    } catch (error) {
                        const errorDetails = error instanceof Error ? error.message : "生成失败";
                        if (isNodeTaskActive(childId, clientTaskId)) commitNodes(nodesRef.current.map((node) => (node.id === childId ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_ERROR, errorDetails } } : node)));
                        return { ok: false, code: "generation_failed", message: errorDetails, nodeId: childId };
                    } finally {
                        if (runningRequestRef.current === runningRequest) setRunningNodeId(null);
                    }
                }

                if (action.name === "create_group") {
                    const nodeIds = stringValues("nodeIds");
                    const missingNodeId = validateNodeIds(nodeIds);
                    if (missingNodeId) return missingNodeResult(missingNodeId);
                    const groupId = createGroupFromSelection(nodeIds);
                    if (!groupId) return { ok: false, code: "invalid_group", message: "分组至少需要两个未分组的普通节点" };
                    const title = stringValue("title");
                    if (title) {
                        const nextNodes = nodesRef.current.map((node) => (node.id === groupId ? { ...node, title } : node));
                        commitNodes(nextNodes);
                    }
                    return { ok: true, groupId, nodeIds };
                }

                if (action.name === "arrange_nodes") {
                    const requestedIds = stringValues("nodeIds");
                    const missingNodeId = validateNodeIds(requestedIds);
                    if (missingNodeId) return missingNodeResult(missingNodeId);
                    const targetNodes = requestedIds.length
                        ? requestedIds.map((nodeId) => getNode(nodeId)!)
                        : nodesRef.current.filter((node) => !node.metadata?.groupId && !node.metadata?.batchRootId);
                    if (!targetNodes.length) return { ok: true, arrangedNodeIds: [] };
                    const startX = Math.min(...targetNodes.map((node) => node.position.x));
                    const startY = Math.min(...targetNodes.map((node) => node.position.y));
                    const positions = new Map<string, Position>();
                    let x = startX;
                    let y = startY;
                    let rowHeight = 0;
                    targetNodes.forEach((node, index) => {
                        if (index > 0 && index % 4 === 0) {
                            x = startX;
                            y += rowHeight + 72;
                            rowHeight = 0;
                        }
                        positions.set(node.id, { x, y });
                        x += node.width + 72;
                        rowHeight = Math.max(rowHeight, node.height);
                    });
                    targetNodes
                        .filter((node) => node.type === CanvasNodeType.Group)
                        .forEach((group) => {
                            const groupPosition = positions.get(group.id);
                            if (!groupPosition) return;
                            const offsetX = groupPosition.x - group.position.x;
                            const offsetY = groupPosition.y - group.position.y;
                            nodesRef.current
                                .filter((node) => node.metadata?.groupId === group.id && !positions.has(node.id))
                                .forEach((node) => positions.set(node.id, { x: node.position.x + offsetX, y: node.position.y + offsetY }));
                        });
                    const nextNodes = nodesRef.current.map((node) => (positions.has(node.id) ? { ...node, position: positions.get(node.id)! } : node));
                    commitNodes(nextNodes);
                    return { ok: true, arrangedNodeIds: targetNodes.map((node) => node.id) };
                }

                if (action.name === "generate_image" || action.name === "edit_image" || action.name === "generate_video" || action.name === "generate_audio") {
                    const mode: CanvasNodeGenerationMode = action.name === "generate_video" ? "video" : action.name === "generate_audio" ? "audio" : "image";
                    const targetType = mode === "video" ? CanvasNodeType.Video : mode === "audio" ? CanvasNodeType.Audio : CanvasNodeType.Image;
                    const sourceNodeIds = Object.prototype.hasOwnProperty.call(args, "sourceNodeIds")
                        ? stringValues("sourceNodeIds")
                        : messageReferenceNodeIds;
                    const missingNodeId = validateNodeIds(sourceNodeIds);
                    if (missingNodeId) return missingNodeResult(missingNodeId);
                    const sourceNodes = sourceNodeIds.map((nodeId) => getNode(nodeId)!);
                    if (action.name === "edit_image" && !sourceNodes.some((node) => isCanvasImageNodeType(node.type) && Boolean(node.metadata?.content))) {
                        return { ok: false, code: "image_reference_required", message: "图片编辑需要至少一个已有内容的图片节点" };
                    }

                    const generationConfig = buildGenerationConfig(agentEffectiveConfig, undefined, mode);
                    const agentWorkflowRef = mode === "image" ? agentEffectiveConfig.imageWorkflowRef : mode === "video" ? agentEffectiveConfig.videoWorkflowRef : agentEffectiveConfig.audioWorkflowRef;
                    if (!agentWorkflowRef && (!generationConfig.activeChannelId || !isAiConfigReady(generationConfig, generationConfig.model))) {
                        return { ok: false, code: "model_not_configured", message: "请先在全局配置中完成" + (mode === "video" ? "视频" : mode === "audio" ? "音频" : "图片") + "模型配置" };
                    }
                    if (agentWorkflowRef && !useUserStore.getState().token) return { ok: false, code: "login_required", message: "工作流生成需要先登录" };

                    const prompt = stringValue("prompt");
                    const metadata: CanvasNodeMetadata = {
                        prompt,
                        excludeUpstreamText: true,
                        status: "idle",
                        model: generationConfig.model,
                        workflowRef: agentWorkflowRef,
                        channelId: mode === "video" ? generationConfig.videoChannelId : mode === "audio" ? generationConfig.audioChannelId : generationConfig.imageChannelId,
                        size: stringValue("size") || generationConfig.size,
                    };
                    if (mode === "image") {
                        metadata.quality = generationConfig.quality;
                        metadata.count = typeof args.count === "number" ? Math.max(1, Math.floor(args.count)) : 1;
                    }
                    if (mode === "video") {
                        metadata.vquality = generationConfig.vquality;
                        const seconds = typeof args.seconds === "number" ? args.seconds : Number(generationConfig.videoSeconds);
                        const durationError = agentWorkflowRef ? "" : validateCanvasAgentVideoSeconds(generationConfig.model, seconds);
                        if (durationError) return { ok: false, code: "unsupported_duration", message: durationError, supported: canvasAgentVideoDurationHint(generationConfig.model) };
                        metadata.seconds = String(seconds);
                        if (typeof args.generateAudio === "boolean") metadata.generateAudio = String(args.generateAudio);
                    }
                    if (mode === "audio") {
                        if (isGeminiTtsModel(generationConfig.model) && isGeminiConfig(generationConfig, generationConfig.model)) {
                            metadata.geminiTtsVoice = stringValue("voice") || generationConfig.geminiTtsVoice;
                        } else if (isMiniMaxTtsConfig(generationConfig, generationConfig.model)) {
                            metadata.miniMaxTtsVoice = stringValue("voice") || generationConfig.miniMaxTtsVoice;
                            metadata.miniMaxTtsFormat = generationConfig.miniMaxTtsFormat;
                            metadata.miniMaxTtsSpeed = generationConfig.miniMaxTtsSpeed;
                        } else if (isGlmTtsModel(generationConfig.model)) {
                            metadata.glmTtsVoice = stringValue("voice") || generationConfig.glmTtsVoice;
                            metadata.glmTtsFormat = generationConfig.glmTtsFormat;
                            metadata.glmTtsSpeed = generationConfig.glmTtsSpeed;
                        } else if (isGrok2APITtsConfig(generationConfig, generationConfig.model)) {
                            metadata.grokTtsVoice = stringValue("voice") || generationConfig.grokTtsVoice;
                            metadata.grokTtsLanguage = generationConfig.grokTtsLanguage;
                            metadata.grokTtsFormat = generationConfig.grokTtsFormat;
                            metadata.grokTtsSpeed = generationConfig.grokTtsSpeed;
                        } else {
                            metadata.audioVoice = stringValue("voice") || generationConfig.audioVoice;
                            metadata.audioInstructions = stringValue("instructions") || generationConfig.audioInstructions;
                        }
                    }

                    const layoutSourceNodes = action.name === "generate_image" ? [] : mode === "video" ? nodesRef.current.filter((node) => !node.metadata?.groupId && (node.type === CanvasNodeType.Text || isCanvasImageNodeType(node.type) || node.type === CanvasNodeType.Group)) : sourceNodes;
                    const videoSize = mode === "video" && typeof generationConfig.size === "string"
                        ? nodeSizeFromRatio(generationConfig.size, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT) ?? undefined
                        : undefined;
                    let node = createCanvasNode(targetType, nextNodeCenter(targetType, layoutSourceNodes, videoSize), metadata);
                    if (mode === "video") node = applyNodeConfigPatch(node, { size: generationConfig.size });
                    node.title = stringValue("title") || prompt.slice(0, 32) || (mode === "video" ? "视频" : mode === "audio" ? "音频" : "图片");
                    const createdConnections = sourceNodeIds.map((sourceNodeId) => ({ id: nanoid(), fromNodeId: sourceNodeId, toNodeId: node.id }));
                    commitNodes([...nodesRef.current, node]);
                    commitConnections([...connectionsRef.current, ...createdConnections]);
                    selectOnly(node.id);

                    if (!resolvedAgentConfig.autoGenerateMedia || (mode === "image" && requireImageConfirmation)) {
                        return {
                            ok: true,
                            message: "媒体节点已创建并完成参数配置，尚未提交生成",
                            submitted: false,
                            nodeId: node.id,
                            createdNodeIds: [node.id],
                            connectionIds: createdConnections.map((connection) => connection.id),
                            type: node.type,
                            status: "idle",
                        };
                    }

                    const failure = await handleGenerateNode(node.id, mode, prompt);
                    if (failure) {
                        const detail = typeof failure === "object" ? failure : { message: "生成任务未提交" };
                        return { ...detail, ok: false, message: detail.message || "生成任务未提交", createdNodeIds: [node.id], submitted: false };
                    }
                    await new Promise<void>((resolve) => setTimeout(resolve, 0));
                    const generatedNode = getNode(node.id) || node;
                    if (generatedNode.metadata?.status === "idle" && !generatedNode.metadata?.content) {
                        return { ok: false, code: "generation_not_submitted", message: "生成任务未提交，节点仍处于待生成状态。请检查生图模型渠道是否已正确选择。", nodeId: node.id, createdNodeIds: [node.id], submitted: false };
                    }
                    const createdNodeIds = [
                        node.id,
                        ...connectionsRef.current.filter((connection) => connection.fromNodeId === node.id).map((connection) => connection.toNodeId),
                    ].filter((nodeId, index, values) => values.indexOf(nodeId) === index && Boolean(getNode(nodeId)));
                    const task = canvasAgentTaskSummary(generatedNode);
                    if (generatedNode.metadata?.status === NODE_STATUS_ERROR) {
                        return {
                            ok: false,
                            code: "generation_failed",
                            message: generatedNode.metadata.errorDetails || "生成失败",
                            nodeId: node.id,
                            createdNodeIds,
                            connectionIds: createdConnections.map((connection) => connection.id),
                            ...task,
                        };
                    }
                    return {
                        ok: true,
                        submitted: true,
                        message: "生成任务已提交、仍在处理中，尚未返回成品。请如实告知用户已提交生成，不要声称已完成；若用户要求确认进度，先调用 get_generation_task 查询最新状态再回答。",
                        nodeId: node.id,
                        createdNodeIds,
                        connectionIds: createdConnections.map((connection) => connection.id),
                        ...task,
                    };
                }

                return { ok: false, code: "unsupported_tool", message: "未实现工具 " + action.name };
            } catch (error) {
                return { ok: false, code: "tool_error", message: error instanceof Error ? error.message : "画布工具执行失败" };
            }
        },
        [agentEffectiveConfig, applyPanelConnections, createGroupFromSelection, deleteConnection, deleteNodes, getAgentView, getCanvasCenter, handleGenerateNode, isAiConfigReady, isNodeTaskActive, projectId, projectTitle, renameProject, resolvedAgentConfig.autoGenerateMedia, setViewport, submitNodeTask, updateProject],
    );

    const handleRetryNode = useCallback(
        async (node: CanvasNodeData) => {
            if (node.type === CanvasNodeType.Video && !node.metadata?.videoDraft && node.metadata?.videoDraftTaskId) return handleGenerateNode(node.id, "video", node.metadata.prompt || "", node.metadata.videoDraftTaskId, true);
            const batchRoot = node.metadata?.batchRootId ? nodesRef.current.find((item) => item.id === node.metadata?.batchRootId) : null;
            const sourceNode = findRetrySourceNode(node.id, nodesRef.current, connectionsRef.current) || batchRoot || node;
            const retryWorkflowRef = node.metadata?.workflowRef;
            const batchPrimaryId = retryWorkflowRef && isCanvasImageNodeType(node.type) && node.metadata?.isBatchRoot ? node.metadata.primaryImageId : undefined;
            const retryTargetId = batchPrimaryId && nodesRef.current.some((item) => item.id === batchPrimaryId) ? batchPrimaryId : node.id;
            const retryBatchRootId = isCanvasImageNodeType(node.type) ? (retryTargetId === node.id ? node.metadata?.batchRootId : node.id) : undefined;
            const retryBatchRoot = retryBatchRootId ? nodesRef.current.find((item) => item.id === retryBatchRootId) : null;
            const retryMirrorsRoot = retryBatchRoot?.metadata?.primaryImageId === retryTargetId;
            const isPanorama = isPanoramaNodeType(node.type);
            const savedImageMetadata = isCanvasImageNodeType(node.type) ? { ...batchRoot?.metadata, ...node.metadata } : undefined;
            const useCurrentImageInputs = node.type === CanvasNodeType.Image && node.metadata?.retryWithCurrentImageInputs === true;
            const generationType = useCurrentImageInputs ? undefined : savedImageMetadata?.generationType;
            const useSavedImageMetadata = Boolean(generationType);
            const previousId = node.metadata?.imageTaskId || node.metadata?.clientTaskId;
            let retryId: string | undefined;
            let resumeDesktop = false;
            const stoppedDesktop = node.metadata?.model === DESKTOP_LAYERS && node.metadata.status === "stopped";
            if (isCanvasImageNodeType(node.type) && node.metadata && (node.metadata.status === NODE_STATUS_ERROR || stoppedDesktop) && previousId && !retryWorkflowRef && !node.metadata.isBatchRoot) {
                const retrySignal = node.metadata.model === DESKTOP_LAYERS ? AbortSignal.timeout(20000) : undefined;
                const [prior] = await batchCanvasImageTaskStatus(effectiveConfig, [previousId], retrySignal);
                const current = nodesRef.current.find(item => item.id === node.id)?.metadata;
                if (!current || current.status !== node.metadata.status || current.clientTaskId !== node.metadata.clientTaskId || current.imageTaskId !== node.metadata.imageTaskId) return;
                if (prior && (prior.id !== previousId || prior.node_id !== node.id || prior.source_id !== projectId || prior.source !== "canvas" || !prior.status || (node.metadata.model === DESKTOP_LAYERS && prior.model !== DESKTOP_LAYERS))) {
                    throw new Error("原任务与当前图片不匹配，请刷新画布后重试");
                }
                if (prior && !canvasTaskFailed(prior.status)) {
                    const task = rememberNodeTask(node.id, current.clientTaskId, prior);
                    const startedAt = current.startedAt || Date.now();
                    setNodes(prev => {
                        const next = applyCanvasImageTaskUpdate(prev, node.id, task, startedAt, node, current.clientTaskId);
                        return retryMirrorsRoot && retryBatchRootId ? applyCanvasImageTaskUpdate(next, retryBatchRootId, task, startedAt, node) : next;
                    });
                    setConnections(prev => applyCanvasImageTaskConnections(prev, node.id, task, retryBatchRootId));
                    return;
                }
                // 停止后的「重新生成」创建新任务，多个标签页共用同一新 ID。失败任务的「重试」只恢复原任务。
                resumeDesktop = Boolean(prior && node.metadata.model === DESKTOP_LAYERS && !(stoppedDesktop && prior.status === "cancelled"));
                retryId = prior && !resumeDesktop ? previousId.replace(/(?::r([0-9]+))?$/, (_, n) => ":r" + (Number(n || 0) + 1)) : previousId;
            }
            if (isCanvasImageNodeType(node.type) && node.metadata?.model === DESKTOP_LAYERS && node.metadata.layerDecomposition) {
                // 桌面拆层不依赖本地 references 索引：直接用节点已恢复的原图或本地 storageKey 原地重提任务。
                const content = node.metadata.content || sourceNode.metadata?.content || "";
                const storageKey = node.metadata.storageKey || sourceNode.metadata?.storageKey;
                if (!content && storageKey?.startsWith("image:")) throw new Error("拆层原图尚未恢复，请刷新画布后重试");
                const clientTaskId = retryId || previousId;
                if (!clientTaskId) throw new Error("缺少原拆层任务号，请从原图发起新拆层");
                pollingImageNodeIdsRef.current.get(node.id)?.abort();
                const startedAt = Date.now();
                const prompt = "按图片内容自动拆分为 2 至 6 层，保留原图位置";
                const generationConfig = { ...buildGenerationConfig(effectiveConfig, node, "image"), model: DESKTOP_LAYERS, activeChannelId: DESKTOP_LAYERS, imageChannelId: DESKTOP_LAYERS, count: "1", quality: "auto", size: "auto" };
                const reference = { id: node.id, name: `image-${node.id}.png`, type: node.metadata.mimeType || "image/png", dataUrl: content, storageKey };
                setNodes((prev) => prev.map((item) => item.id === node.id ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_LOADING, errorDetails: undefined, startedAt, progress: 0, clientTaskId, imageTaskId: clientTaskId, content, storageKey } } : item));
                try {
                    const task = await submitNodeTask(node.id, clientTaskId, (signal, onServerTask) => createCanvasImageTask(generationConfig, prompt, [reference], { signal, onServerTask, nodeId: node.id, sourceId: projectId, clientTaskId, layerDecomposition: true, resumeDesktop, feature: "拆图层" }));
                    if (!isNodeTaskActive(node.id, clientTaskId)) return;
                    setNodes((prev) => applyCanvasImageTaskUpdate(prev, node.id, task, startedAt, { width: node.width, height: node.height }, clientTaskId));
                } catch (error) {
                    if (!isNodeTaskActive(node.id, clientTaskId)) return;
                    const errorDetails = error instanceof Error ? error.message : "拆层失败";
                    message.error(errorDetails);
                    setNodes((prev) => prev.map((item) => item.id === node.id ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_ERROR, errorDetails } } : item));
                }
                return;
            }
            const generationConfig =
                useSavedImageMetadata && savedImageMetadata
                    ? {
                        ...canvasModelConfig(effectiveConfig, "image", savedImageMetadata),
                        quality: savedImageMetadata.quality || effectiveConfig.quality,
                        imageOutputFormat: savedImageMetadata.imageOutputFormat || "",
                        size: isPanorama ? PANORAMA_IMAGE_SIZE : savedImageMetadata.size || effectiveConfig.size,
                        count: "1",
                    }
                    : { ...buildGenerationConfig(effectiveConfig, sourceNode, node.type === CanvasNodeType.Text ? "text" : node.type === CanvasNodeType.Video ? "video" : node.type === CanvasNodeType.Audio ? "audio" : "image"), count: "1" };
            if (retryWorkflowRef && !useUserStore.getState().token) {
                message.error("工作流生成需要先登录");
                return;
            }
            if (node.type === CanvasNodeType.Video && !retryWorkflowRef && incompatibleVideoFrames(generationConfig, sourceNode.metadata)) {
                message.warning("当前视频模型不支持绑定的首尾帧，请切换模型");
                return;
            }
            if (!retryWorkflowRef && generationConfig.model !== DESKTOP_LAYERS && (!generationConfig.activeChannelId || !isAiConfigReady(generationConfig, generationConfig.model))) {
                openConfigDialog(true);
                return;
            }

            const context = useSavedImageMetadata ? null : await hydrateNodeGenerationContext(
                buildNodeGenerationContext(sourceNode.id, nodesRef.current, connectionsRef.current, sourceNode.metadata?.prompt || node.metadata?.prompt || ""),
            ).catch((error: unknown) => {
                if (!useCurrentImageInputs) throw error;
                return null;
            });
            const prompt = (isPanorama ? savedImageMetadata?.panoramaFinalPrompt || "" : savedImageMetadata?.prompt || (useCurrentImageInputs ? "" : context?.prompt) || "").trim();
            const requestPrompt = isPanorama ? prompt : applyCameraPrompt(prompt, savedImageMetadata?.cameraControl || node.metadata?.cameraControl);
            if (!prompt && !retryWorkflowRef && !(node.type === CanvasNodeType.Video && isAutoDLConfig(generationConfig))) {
                message.warning("找不到提示词，无法重试");
                return;
            }
            const useReferenceImages = generationType ? generationType === "edit" : Boolean(context?.referenceImages.length);
            const retryReferenceImages =
                useSavedImageMetadata && savedImageMetadata ? await resolveMetadataReferences(savedImageMetadata) : useReferenceImages ? (context?.referenceImages.length ? context.referenceImages : sourceNodeReferenceImages(batchRoot || sourceNode)) : [];
            if (useSavedImageMetadata && !nodesRef.current.some((item) => item.id === node.id && item.metadata?.clientTaskId === node.metadata?.clientTaskId && item.metadata?.status === node.metadata?.status)) return;
            const missingBatchInput = batchRoot && useCurrentImageInputs && savedImageMetadata?.generationType === "edit" && !useReferenceImages;
            if (missingBatchInput || (useCurrentImageInputs && !context) || (useReferenceImages && !retryReferenceImages)) {
                message.error("参考图片已丢失，无法继续重试");
                setNodes((prev) => prev.map((item) => (item.id === node.id ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_ERROR, errorDetails: "参考图片已丢失，无法继续重试" } } : item)));
                return;
            }
            const retryImages = retryReferenceImages || [];

            const runningRequest = Symbol();
            runningRequestRef.current = runningRequest;
            setRunningNodeId(node.id);
            const retryStartedAt = Date.now();
            const retrySuffix = nanoid();
            const retryVideoTaskId = node.type === CanvasNodeType.Video ? `client_video_task_${retrySuffix}` : "";
            const retryImageTaskId = isCanvasImageNodeType(node.type) ? retryId || `client_image_task_${retrySuffix}` : "";
            const retryAudioTaskId = node.type === CanvasNodeType.Audio ? `client_audio_task_${retrySuffix}` : "";
            const retryClientTaskId = retryVideoTaskId || retryImageTaskId || retryAudioTaskId || (node.type === CanvasNodeType.Text ? `client_text_task_${retrySuffix}` : "");
            setNodes((prev) => prev.map((item) => {
                const isRetryTarget = item.id === retryTargetId;
                if (!isRetryTarget && !(retryMirrorsRoot && item.id === retryBatchRootId)) return item;
                return { ...item, metadata: { ...item.metadata, clientTaskId: isRetryTarget ? retryClientTaskId || undefined : undefined, taskBackend: undefined, status: NODE_STATUS_LOADING, errorDetails: undefined, ...(isCanvasImageNodeType(item.type) ? {} : { content: undefined, storageKey: "" }), progress: 0, queued: undefined, queuePosition: undefined, startedAt: retryStartedAt, ...(item.type === CanvasNodeType.Video ? { mode: generationConfig.videoMode, videoDraft: generationConfig.videoMode === "draft", videoDraftTaskId: undefined, videoTaskId: retryVideoTaskId, videoTaskVideoId: undefined, videoTaskTranslation: undefined } : {}), ...(isCanvasImageNodeType(item.type) ? { imageTaskId: isRetryTarget || retryMirrorsRoot && !retryWorkflowRef ? retryImageTaskId : undefined, imageTaskResultId: undefined } : {}), ...(item.type === CanvasNodeType.Audio ? { audioTaskId: retryAudioTaskId, audioTaskResultId: undefined } : {}) } };
            }));

            try {
                if (node.type === CanvasNodeType.Text) {
                    if (!context) return;
                    let streamed = "";
                    const task = await submitNodeTask(node.id, retryClientTaskId, async (signal) => ({ id: retryClientTaskId, status: "completed", text: await requestImageQuestion(generationConfig, buildNodeChatMessages({ ...context, prompt }), (text) => {
                        streamed = text;
                        setNodes((prev) => isNodeTaskActive(node.id, retryClientTaskId) && prev.some((item) => item.id === node.id && item.metadata?.clientTaskId === retryClientTaskId) ? prev.map((item) => (item.id === node.id ? { ...item, type: CanvasNodeType.Text, metadata: { ...item.metadata, content: text, status: NODE_STATUS_LOADING } } : item)) : prev);
                    }, signal) }));
                    setNodes((prev) => isNodeTaskActive(node.id, retryClientTaskId) && prev.some((item) => item.id === node.id && item.metadata?.clientTaskId === retryClientTaskId) ? prev.map((item) => (item.id === node.id ? { ...item, type: CanvasNodeType.Text, metadata: { ...item.metadata, content: task.text || streamed, prompt, status: NODE_STATUS_SUCCESS } } : item)) : prev);
                    return;
                }
                if (node.type === CanvasNodeType.Video) {
                    const videoGenerationConfig = retryWorkflowRef ? generationConfig : context ? withCanvasVideoAdvancedConfig(generationConfig, context) : generationConfig;
                    const frameReferencesEnabled = Boolean(retryWorkflowRef) || supportsVideoFrameReferences(videoGenerationConfig.model, channelProtocolForConfig(videoGenerationConfig));
                    const firstFrame = frameReferencesEnabled ? context?.firstFrame || null : null;
                    const lastFrame = frameReferencesEnabled ? context?.lastFrame || null : null;
                    const references = frameReferencesEnabled || isAutoDLConfig(videoGenerationConfig) ? retryImages : [...retryImages, ...[context?.firstFrame, context?.lastFrame].filter((image): image is ReferenceImage => Boolean(image))];
                    const task = await submitNodeTask(node.id, retryVideoTaskId, async (signal, onServerTask) => retryWorkflowRef
                        ? await workflowVideoTask(await submitCanvasWorkflowTask(retryWorkflowRef, videoGenerationConfig, "video", requestPrompt, [firstFrame, ...references, lastFrame].filter((image): image is ReferenceImage => Boolean(image)), context?.referenceVideos || [], context?.referenceAudios || [], node.id, projectId, retryVideoTaskId, () => onServerTask("workflow"), signal))
                        : (await createVideoGenerationTask(videoGenerationConfig, requestPrompt, { references, firstFrame, lastFrame, videoReferences: context?.referenceVideos || [], audioReferences: context?.referenceAudios || [] }, undefined, { signal, onServerTask, clientTaskId: retryVideoTaskId, source: "canvas", sourceId: node.id })).task);
                    if (!isNodeTaskActive(node.id, retryVideoTaskId)) return;
                    setNodes((prev) => applyCanvasVideoTaskUpdate(prev, node.id, task, videoGenerationConfig, retryStartedAt, { width: node.width, height: node.height }, retryVideoTaskId));
                    return;
                }
                if (node.type === CanvasNodeType.Audio) {
                    const workflowAudios = retryWorkflowRef ? context?.referenceAudios || [] : [];
                    const referenceAudio = retryWorkflowRef ? undefined : selectAudioReference(generationConfig, sourceNode?.metadata, context?.referenceAudios || []);
                    const task = await submitNodeTask(node.id, retryAudioTaskId, async (signal, onServerTask) => retryWorkflowRef
                        ? await workflowAudioTask(await submitCanvasWorkflowTask(retryWorkflowRef, generationConfig, "audio", prompt, [], [], workflowAudios, node.id, projectId, retryAudioTaskId, () => onServerTask("workflow"), signal))
                        : await createCanvasAudioTask(generationConfig, prompt, { signal, onServerTask, nodeId: node.id, sourceId: projectId, clientTaskId: retryAudioTaskId }, referenceAudio));
                    if (!isNodeTaskActive(node.id, retryAudioTaskId)) return;
                    setNodes((prev) => applyCanvasAudioTaskUpdate(prev.map((item) => (item.id === node.id ? { ...item, metadata: { ...item.metadata, prompt, ...buildAudioGenerationMetadata(generationConfig, sourceNode?.metadata) } } : item)), node.id, task, retryStartedAt, retryAudioTaskId));
                    return;
                }

                const task = await submitNodeTask(retryTargetId, retryImageTaskId, async (signal, onServerTask) => retryWorkflowRef
                    ? await workflowImageTask(await submitCanvasWorkflowTask(retryWorkflowRef, generationConfig, "image", requestPrompt, useReferenceImages ? retryImages : [], [], [], retryTargetId, projectId, retryImageTaskId, () => onServerTask("workflow"), signal))
                    : await createCanvasImageTask({ ...generationConfig, quality: isPanorama && generationConfig.quality === "auto" ? "medium" : generationConfig.quality }, requestPrompt, useReferenceImages ? retryImages : [], { signal, onServerTask, nodeId: node.id, sourceId: projectId, clientTaskId: retryImageTaskId, layerDecomposition: Boolean(node.metadata?.layerDecomposition), feature: savedImageMetadata?.feature }));
                if (!isNodeTaskActive(retryTargetId, retryImageTaskId)) return;
                const generationMetadata = generationType && savedImageMetadata
                    ? { generationType, ...(savedImageMetadata.feature ? { feature: savedImageMetadata.feature } : {}), model: generationConfig.model, channelId: generationConfig.imageChannelId || generationConfig.activeChannelId, size: generationConfig.size, quality: generationConfig.quality, count: savedImageMetadata.count || 1, references: savedImageMetadata.references }
                    : buildImageGenerationMetadata(useReferenceImages ? "edit" : "generation", generationConfig, useCurrentImageInputs ? savedImageMetadata?.count || 1 : 1, retryImages, savedImageMetadata?.feature);
                setNodes((prev) => {
                    if (!isNodeTaskActive(retryTargetId, retryImageTaskId)) return prev;
                    let next = prev.map((item) =>
                        item.id === retryTargetId
                            ? {
                                ...item,
                                type: isPanoramaNodeType(item.type) ? CanvasNodeType.Panorama : CanvasNodeType.Image,
                                metadata: {
                                    ...item.metadata,
                                    ...(isPanoramaNodeType(item.type) ? { prompt: item.metadata?.panoramaSourcePrompt || item.metadata?.prompt || "", panoramaSourcePrompt: item.metadata?.panoramaSourcePrompt || item.metadata?.prompt || "", panoramaFinalPrompt: prompt, panoramaProjection: undefined } : { prompt }),
                                    ...generationMetadata,
                                    imageTaskId: task.id,
                                    imageTaskResultId: undefined,
                                    startedAt: parseCanvasTaskTime(task.started_at ?? task.startedAt ?? task.created_at ?? task.createdAt) || retryStartedAt,
                                    ...canvasTaskProgress(task, item.metadata?.progress),
                                    errorDetails: undefined,
                                },
                            }
                            : item,
                    );
                    if (task.source === "workflow" || task.image_url || task.url) next = applyCanvasImageTaskUpdate(next, retryTargetId, task, retryStartedAt, { width: node.width, height: node.height }, retryImageTaskId);
                    if (retryMirrorsRoot && retryBatchRootId && task.source !== "workflow" && (task.image_url || task.url)) next = applyCanvasImageTaskUpdate(next, retryBatchRootId, task, retryStartedAt, { width: node.width, height: node.height });
                    return next;
                });
                if (task.source === "workflow" || task.image_url || task.url) setConnections((prev) => isNodeTaskActive(retryTargetId, retryImageTaskId) ? applyCanvasImageTaskConnections(prev, retryTargetId, task, retryBatchRootId) : prev);
            } catch (error) {
                if (retryClientTaskId && !isNodeTaskActive(retryTargetId, retryClientTaskId)) return;
                const errorDetails = error instanceof Error ? error.message : "生成失败";
                message.error(errorDetails);
                if (retryWorkflowRef && isCanvasImageNodeType(node.type)) {
                    const failedTask: CanvasImageTask = { id: retryImageTaskId, source: "workflow", status: "failed", error: { message: errorDetails } };
                    setNodes((prev) => applyCanvasImageTaskUpdate(prev, retryTargetId, failedTask, retryStartedAt, { width: node.width, height: node.height }, retryImageTaskId));
                    setConnections((prev) => isNodeTaskActive(retryTargetId, retryImageTaskId) ? applyCanvasImageTaskConnections(prev, retryTargetId, failedTask, retryBatchRootId) : prev);
                } else {
                    setNodes((prev) => node.type !== CanvasNodeType.Text || (isNodeTaskActive(node.id, retryClientTaskId) && prev.some((item) => item.id === node.id && item.metadata?.clientTaskId === retryClientTaskId)) ? prev.map((item) => (item.id === retryTargetId || (retryMirrorsRoot && item.id === retryBatchRootId) ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_ERROR, errorDetails } } : item)) : prev);
                }
            } finally {
                if (runningRequestRef.current === runningRequest) setRunningNodeId(null);
            }
        },
        [effectiveConfig, message, openConfigDialog, projectId, isNodeTaskActive, rememberNodeTask, submitNodeTask, handleGenerateNode],
    );

    const runLocalWorkflow = useCallback(async (node: CanvasNodeData, workflow: WorkflowRef) => {
        const { summary } = await resolveCanvasWorkflowSummary(workflow);
        if (!summary) {
            message.warning("本地工作流不可用或已停用");
            return;
        }
        const inputs = summary.inputs;
        if (inputs && (inputs.prompt || inputs.mask || inputs.aspectRatio || inputs.scale || inputs.toggle)) {
            setLocalWorkflowRun({ nodeId: node.id, workflow, summary });
            return;
        }
        void handleGenerateNode(node.id, "image", node.metadata?.prompt || "", undefined, false, workflow);
    }, [handleGenerateNode, message]);

    const generateImageFromTextNode = useCallback(
        (node: CanvasNodeData) => {
            const prompt = (node.metadata?.content || node.metadata?.prompt || "").trim();
            if (!prompt) {
                message.warning("文本节点为空，无法生图");
                return;
            }
            const sourceNode = nodesRef.current.find((item) => item.id === node.id);
            if (!sourceNode) return;
            const nodeSize = getNodeSpec(CanvasNodeType.Config);
            const configNode = createCanvasNode(
                CanvasNodeType.Config,
                {
                    x: sourceNode.position.x + sourceNode.width + 96 + nodeSize.width / 2,
                    y: sourceNode.position.y + sourceNode.height / 2,
                },
                {
                    prompt: "",
                    model: effectiveConfig.imageModel || effectiveConfig.model,
                    size: effectiveConfig.size,
                    count: getGenerationCount(effectiveConfig.canvasImageCount || effectiveConfig.count),
                },
            );
            const connection = { id: nanoid(), fromNodeId: sourceNode.id, toNodeId: configNode.id };
            const nextNodes = nodesRef.current.map((item) => (item.id === sourceNode.id ? { ...item, metadata: { ...item.metadata, content: prompt, prompt, status: NODE_STATUS_SUCCESS } } : item)).concat(configNode);
            const nextConnections = [...connectionsRef.current, connection];
            nodesRef.current = nextNodes;
            connectionsRef.current = nextConnections;
            setNodes(nextNodes);
            setConnections(nextConnections);
            setSelectedNodeIds(new Set([configNode.id]));
            setSelectedConnectionId(null);
            setDialogNodeId(configNode.id);
        },
        [effectiveConfig.canvasImageCount, effectiveConfig.count, effectiveConfig.imageModel, effectiveConfig.model, effectiveConfig.size, message],
    );

    const insertAssistantImage = useCallback(
        async (image: CanvasAssistantImage, position?: Position, nodeId?: string, source?: ReturnType<typeof webSource>) => {
            const storedImage = { url: image.dataUrl || await resolveImageUrl(image.storageKey), storageKey: image.storageKey || "", width: 1, height: 1, bytes: 0, mimeType: "" };
            const meta = storedImage.width === 1 && storedImage.height === 1 ? await readImageMeta(storedImage.url) : storedImage;
            const config = fitNodeSize(meta.width, meta.height);
            const center = position || screenToCanvas((containerRef.current?.getBoundingClientRect().left || 0) + size.width / 2, (containerRef.current?.getBoundingClientRect().top || 0) + size.height / 2);
            const id = nodeId || `image-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
            const node: CanvasNodeData = {
                id,
                type: CanvasNodeType.Image,
                title: image.prompt.slice(0, 32) || "Generated Image",
                position: { x: center.x - config.width / 2, y: center.y - config.height / 2 },
                width: config.width,
                height: config.height,
                metadata: { ...imageMetadata({ ...storedImage, width: meta.width, height: meta.height }), ...source, prompt: image.prompt },
            };

            setNodes((prev) => [...prev, node]);
            setSelectedNodeIds(new Set([id]));
            setSelectedConnectionId(null);
            setDialogNodeId(id);
        },
        [screenToCanvas, size.height, size.width],
    );

    const insertInspiration = useCallback(async (items: Inspiration[], cloud: boolean) => {
        const images: UploadedImage[] = [];
        const token = useUserStore.getState().token;
        try {
            for (const item of items) {
                if (!inspirationOwner || useUserStore.getState().user?.id !== inspirationOwner) throw new Error("账号已切换，请重新选择图片");
                images.push(cloud ? await storeCanvasInspiration(inspirationOwner, item.id, item.blob) : await uploadImage(item.blob, { localOnly: true }));
            }
            if (!containerRef.current || useUserStore.getState().user?.id !== inspirationOwner) throw new Error("请重新打开画布");
        } catch (error) {
            await deleteStoredImages(images.map((image) => image.storageKey), token);
            throw error;
        }
        const columns = Math.ceil(Math.sqrt(items.length));
        const rows = Math.ceil(items.length / columns);
        const center = getCanvasCenter();
        const step = 360;
        const left = center.x - columns * step / 2;
        const top = center.y - rows * step / 2;
        const obstacles = nodesRef.current.filter((node) => node.position.y < top + rows * step && node.position.y + node.height > top);
        const start = obstacles.sort((first, second) => first.position.x - second.position.x).reduce((start, node) => {
            const right = node.position.x + node.width;
            return right > start && node.position.x < start + columns * step ? right + 36 : start;
        }, left);
        const added = images.map((image, index): CanvasNodeData => {
            const { width, height } = fitNodeSize(image.width, image.height, 320, 320);
            const x = start + (index % columns + 0.5) * step - width / 2;
            const y = top + (Math.floor(index / columns) + 0.5) * step - height / 2;
            return { id: nanoid(), type: CanvasNodeType.Image, title: items[index].title, position: { x, y }, width, height, metadata: { ...imageMetadata(image), ...webSource(items[index]) } };
        });
        setNodes((current) => [...current, ...added]);
        setSelectedNodeIds(new Set(added.map((node) => node.id)));
        setSelectedConnectionId(null);
        setDialogNodeId(null);
        const zoom = Math.max(0.05, Math.min(1, size.width / (columns * step + 100), size.height / (rows * step + 100)));
        setViewport({ x: size.width / 2 - (start + columns * step / 2) * zoom, y: size.height / 2 - center.y * zoom, k: zoom });
    }, [getCanvasCenter, inspirationOwner, setViewport, size.height, size.width]);

    const insertAssetAtRef = useRef(insertAssetAt);
    useLayoutEffect(() => {
        insertAssetAtRef.current = insertAssetAt;
    });

    useEffect(() => {
        if (!projectLoaded || consumedAgentRequestProjectRef.current === projectId) return;
        const request = useCanvasStore.getState().projects.find((project) => project.id === projectId)?.pendingAgentRequest;
        if (!request) return;
        consumedAgentRequestProjectRef.current = projectId;

        void (async () => {
            const center = getCanvasCenter();
            const references: CanvasAssistantReference[] = [];
            for (const [index, asset] of request.assets.entries()) {
                let payload = asset.payload;
                if (payload.kind === "image" && payload.storageKey) {
                    const dataUrl = await resolveImageUrl(payload.storageKey, payload.dataUrl);
                    payload = { ...payload, dataUrl };
                } else if ((payload.kind === "video" || payload.kind === "audio") && payload.storageKey) {
                    const url = await resolveMediaUrl(payload.storageKey, payload.url);
                    payload = { ...payload, url };
                }
                const position = { x: center.x + (index - (request.assets.length - 1) / 2) * 360, y: center.y };
                await insertAssetAtRef.current(payload, position, asset.nodeId);
                references.push(
                    payload.kind === "image"
                        ? { ...asset.reference, dataUrl: payload.dataUrl }
                        : payload.kind === "video" || payload.kind === "audio"
                            ? { ...asset.reference, url: payload.url }
                            : asset.reference,
                );
            }
            updateProject(projectId, { pendingAgentRequest: undefined });
            setInitialAgentRequest({ prompt: request.prompt, references, skills: request.skills });
        })().catch((error) => {
            consumedAgentRequestProjectRef.current = null;
            message.error(error instanceof Error ? error.message : "首页素材插入失败");
        });
    }, [getCanvasCenter, message, projectId, projectLoaded, updateProject]);
    const handleAssetInsert = useCallback(
        (payload: InsertAssetPayload) => {
            const position = assetInsertPositionRef.current || undefined;
            assetInsertPositionRef.current = null;
            void insertAssetAtRef.current(payload, position);
            setAssetPickerOpen(false);
        },
        [],
    );

    const focusNode = useCallback(
        (nodeId: string) => {
            const node = nodesRef.current.find((item) => item.id === nodeId);
            if (!node) return;
            const rootId = node.metadata?.batchRootId;
            if (rootId && !nodesRef.current.find((item) => item.id === rootId)?.metadata?.imageBatchExpanded) {
                toggleBatchExpanded(rootId);
            }
            const worldX = node.position.x + node.width / 2;
            const worldY = node.position.y + node.height / 2;
            const k = Math.min(Math.max(Math.min((size.width * 0.6) / node.width, (size.height * 0.6) / node.height), 0.05), 1);
            const target = { x: size.width / 2 - worldX * k, y: size.height / 2 - worldY * k, k };
            setSelectedNodeIds(new Set([node.id]));
            if (node.type === CanvasNodeType.Image && !node.metadata?.content) setDialogNodeId(node.id);
            setSelectedConnectionId(null);
            setContextMenu(null);
            if (focusAnimationRef.current) cancelAnimationFrame(focusAnimationRef.current);
            const start = { ...useCanvasStageStore.getState().viewport };
            const duration = 450;
            let startTime: number | null = null;
            const step = (now: number) => {
                if (!startTime) startTime = now;
                const progress = Math.min(1, (now - startTime) / duration);
                const eased = 1 - Math.pow(1 - progress, 3);
                const next = { x: start.x + (target.x - start.x) * eased, y: start.y + (target.y - start.y) * eased, k: start.k + (target.k - start.k) * eased };
                setViewport(next);
                focusAnimationRef.current = progress < 1 ? requestAnimationFrame(step) : null;
            };
            focusAnimationRef.current = requestAnimationFrame(step);
        },
        [setViewport, size.height, size.width, toggleBatchExpanded],
    );

    const captureVideoNodeFrame = useCallback(async (nodeId: string, position: VideoFramePosition, continueVideo = false) => {
        setContextMenu(null);
        if (videoFrameRequestsRef.current.has(nodeId)) return;
        const source = nodesRef.current.find((item) => item.id === nodeId);
        const video = containerRef.current?.querySelector<HTMLVideoElement>(`[data-node-id="${CSS.escape(nodeId)}"] video`);
        if (source?.type !== CanvasNodeType.Video || !source.metadata?.content || !video) return message.error("无法截取该画面，请重试");
        const draft = continueVideo ? createCanvasNode(CanvasNodeType.Video, source.position, { model: source.metadata.model, channelId: source.metadata.channelId, workflowRef: source.metadata.workflowRef }) : null;
        let klingFrames = false;
        if (draft) {
            const generationConfig = buildGenerationConfig(effectiveConfig, draft, "video");
            klingFrames = !draft.metadata?.workflowRef && usesKlingFrameList(generationConfig);
            if (!draft.metadata?.workflowRef && !klingFrames && !supportsVideoFrameReferences(generationConfig.model, channelProtocolForConfig(generationConfig))) return message.error("当前视频模型不支持首帧，请先切换模型");
        }
        const request = Symbol();
        videoFrameRequestsRef.current.set(nodeId, request);
        const sourceContent = source.metadata.content;
        const currentTime = video.currentTime;
        const token = useUserStore.getState().token;
        const currentSource = () => {
            if (videoFrameRequestsRef.current.get(nodeId) !== request || !containerRef.current || token !== useUserStore.getState().token) return;
            return nodesRef.current.find(item => item.id === nodeId && item.type === CanvasNodeType.Video && item.metadata?.content === sourceContent);
        };
        let pendingKey: string | undefined;
        try {
            const blob = await captureVideoFrame(sourceContent, position, currentTime);
            if (!currentSource()) return;
            const image = await uploadImage(blob, { token });
            pendingKey = image.storageKey;
            const current = currentSource();
            if (!current) return;
            const size = fitNodeSize(image.width, image.height, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
            const x = current.position.x + current.width + 96;
            let y = draft ? current.position.y : current.position.y + current.height / 2 - size.height / 2;
            const frameName = position === "first" ? "首帧" : position === "last" ? "尾帧" : "当前帧";
            const frame: CanvasNodeData = { id: nanoid(), type: CanvasNodeType.Image, title: `${current.title || "视频"} ${frameName}`, position: { x, y }, ...size, metadata: imageMetadata(image) };
            const width = size.width + (draft ? 96 + draft.width : 0);
            const height = Math.max(size.height, draft?.height || 0);
            while (nodesRef.current.some((item) => item.id !== nodeId && item.position.x < x + width && item.position.x + item.width > x && item.position.y < y + height && item.position.y + item.height > y)) y += height + 24;
            frame.position.y = y;
            const addedNodes = [frame];
            const addedConnections = [{ id: nanoid(), fromNodeId: nodeId, toNodeId: frame.id }];
            if (draft) {
                draft.position = { x: x + size.width + 96, y };
                draft.metadata = { ...draft.metadata, ...(klingFrames ? { klingImageNodeIds: [frame.id] } : { firstFrameNodeId: frame.id }) };
                addedNodes.push(draft);
                addedConnections.push({ id: nanoid(), fromNodeId: frame.id, toNodeId: draft.id });
            }
            commitHistory();
            const selectedId = draft?.id || frame.id;
            flushSync(() => {
                setNodes((previous) => [...previous, ...addedNodes]);
                setConnections((previous) => [...previous, ...addedConnections]);
                setSelectedNodeIds(new Set([selectedId]));
                setSelectedConnectionId(null);
                setDialogNodeId(selectedId);
            });
            pendingKey = undefined;
            if (draft) focusNode(draft.id);
            message.success(draft ? "已创建续拍节点，请输入提示词" : "已生成图片节点");
        } catch {
            if (videoFrameRequestsRef.current.get(nodeId) === request) message.error("无法截取该画面，请重试");
        } finally {
            if (videoFrameRequestsRef.current.get(nodeId) === request) videoFrameRequestsRef.current.delete(nodeId);
            if (pendingKey) await deleteStoredImages([pendingKey], token).catch(() => message.error("截帧未完成，临时图片回收失败"));
        }
    }, [commitHistory, effectiveConfig, focusNode, message]);

    useEffect(() => () => {
        if (focusAnimationRef.current) cancelAnimationFrame(focusAnimationRef.current);
    }, []);

    // 以下回调都只读 ref 或调用 setState，身份稳定，CanvasNode / 连线 / 面板的 memo 才能命中。
    const selectConnection = useCallback((connectionId: string) => {
        setSelectedConnectionId(connectionId);
        setSelectedNodeIds(new Set());
        setToolbarNodeId(null);
        setContextMenu(null);
    }, []);
    const openConnectionContextMenu = useCallback((event: ReactMouseEvent, connectionId: string) => {
        setSelectedConnectionId(connectionId);
        setSelectedNodeIds(new Set());
        setToolbarNodeId(null);
        setContextMenu({ type: "connection", x: event.clientX, y: event.clientY, connectionId });
    }, []);
    const openNodeContextMenu = useCallback((event: ReactMouseEvent, nodeId: string) => {
        event.preventDefault();
        event.stopPropagation();
        setContextMenu({ type: "node", x: event.clientX, y: event.clientY, nodeId });
    }, []);
    const hoverNode = useCallback((nodeId: string) => {
        if (nodeDraggingRef.current) return;
        useCanvasStageStore.getState().setHoveredNodeId(nodeId);
    }, []);
    const unhoverNode = useCallback((nodeId: string) => {
        const stage = useCanvasStageStore.getState();
        if (stage.hoveredNodeId === nodeId) stage.setHoveredNodeId(null);
    }, []);
    const retryNode = useCallback(async (node: CanvasNodeData) => {
        // 批次封面和主图共用同一个任务和重试锁。
        if (node.metadata?.isBatchRoot && node.metadata.status === NODE_STATUS_ERROR && !node.metadata.workflowRef && isCanvasImageNodeType(node.type)) {
            const primary = nodesRef.current.find(item => item.id === node.metadata?.primaryImageId && item.metadata?.batchRootId === node.id);
            if (!primary || !node.metadata.imageTaskId || primary.metadata?.imageTaskId !== node.metadata.imageTaskId || primary.metadata.status !== NODE_STATUS_ERROR) {
                message.warning("批次主图已变化，请在对应图片上重试");
                return;
            }
            node = primary;
        }
        const retrying = retryingNodeIdsRef.current;
        if (retrying.has(node.id)) return;
        retrying.add(node.id);
        try {
            await handleRetryNode(node);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "重试失败");
        } finally {
            retrying.delete(node.id);
        }
    }, [handleRetryNode, message]);
    const convertVideoDraft = useCallback(async (node: CanvasNodeData) => {
        await handleGenerateNode(node.id, "video", node.metadata?.prompt || "", node.metadata?.videoDraftTaskId);
    }, [handleGenerateNode]);
    const viewNodeImage = useCallback((node: CanvasNodeData) => setPreviewNodeId(node.id), []);
    const resizeSidePanel = useCallback((width: number) => setSidePanel((current) => ({ ...current, width })), []);
    const pinSidePanel = useCallback((open: boolean) => setSidePanel((current) => current.open === open ? current : { ...current, open }), []);
    const retryWork = useCallback((target: CanvasNodeData) => {
        const node = currentRetry(target, nodesRef.current);
        if (node) void retryNode(node);
        else message.warning("任务已变化，请重新选择");
    }, [message, retryNode]);
    const applySidePrompt = useCallback((target: CanvasNodeData, prompt: string) => {
        const selected = selectedNodeIdsRef.current;
        const node = nodesRef.current.find((item) => item.id === target.id);
        if (selected.size !== 1 || !selected.has(target.id) || node?.type !== CanvasNodeType.Config || node.metadata?.composerContent !== target.metadata?.composerContent || node.metadata?.prompt !== target.metadata?.prompt) {
            message.warning("节点已变化，请重新选择");
            return false;
        }
        if ((node.metadata?.composerContent ?? node.metadata?.prompt) !== prompt) handleConfigNodeChange(node.id, { composerContent: prompt });
        setDialogNodeId(node.id);
        return true;
    }, [handleConfigNodeChange, message]);
    const startAssetDrag = useCallback((payload: InsertAssetPayload) => {
        draggedAssetPayloadRef.current = payload;
    }, []);
    const endAssetDrag = useCallback(() => {
        window.setTimeout(() => {
            draggedAssetPayloadRef.current = null;
        }, 0);
    }, []);
    const resizeAgentPanel = useCallback((width: number) => setAgentPanel((current) => ({ ...current, width })), []);
    const uploadFromAssistant = useCallback(() => handleUploadRequest(), [handleUploadRequest]);
    const openAssistantAssets = useCallback(() => {
        assetInsertPositionRef.current = null;
        setAssetPickerTab("my-assets");
        setAssetPickerOpen(true);
    }, []);
    const collapseAgentPanel = useCallback(() => setAgentPanel((current) => ({ ...current, open: false })), []);
    const unmountAssistant = useCallback(() => setAssistantMounted(false), []);
    const reviewSkill = useCallback((nodeId: string, intent?: string, onSaved?: SkillReview["onSaved"]) => {
        setContextMenu(null);
        if (!isReviewImage(nodesRef.current.find((node) => node.id === nodeId))) {
            message.warning("请选择一张已完成的图片");
            return;
        }
        setSkillReview({ ...traceCanvasSkill(nodeId, nodesRef.current, connectionsRef.current), intent, onSaved });
    }, [message]);
    const clearInitialAgentRequest = useCallback(() => setInitialAgentRequest(null), []);
    const executeAgentAction = useCallback(
        async (...args: Parameters<typeof executeCanvasAgentAction>) => {
            const [action] = args;
            const result = await executeCanvasAgentAction(...args);
            const log = agentActionToLog(action, result.ok);
            if (log) appendActions(projectId, [log]);
            return result;
        },
        [appendActions, executeCanvasAgentAction, projectId],
    );

    const toggleNodeComposer = useCallback((nodeId: string) => {
        const selected = selectedNodeIdsRef.current;
        const active = selected.size === 1 && selected.has(nodeId);
        if (!active) {
            setSelectedNodeIds(new Set([nodeId]));
            setSelectedConnectionId(null);
        }
        setDialogNodeId((current) => active && current === nodeId ? null : nodeId);
    }, []);
    const openDirector = useCallback((nodeId: string) => setOpenDirectorNodeId(nodeId), []);
    const generateConfigNode = useCallback((nodeId: string) => {
        const target = nodesRef.current.find((item) => item.id === nodeId);
        void handleGenerateNode(nodeId, target?.metadata?.generationMode || "image", target?.metadata?.composerContent ?? target?.metadata?.prompt ?? "");
    }, [handleGenerateNode]);

    // 页面每次渲染都要给每个节点一个元素：props 没变的节点直接复用上次的元素，上千个节点不必每次全建一遍。
    const nodeCallbacks = [handleNodeMouseDown, hoverNode, unhoverNode, handleConnectStart, getAlignmentContext, getResizeTargets, handleNodeResize, handleNodeContentChange, handleNodeTitleChange, toggleBatchExpanded, setBatchPrimary, retryNode, convertVideoDraft, viewNodeImage, selectNodeReference, openNodeContextMenu, openDirector, handleConfigNodeChange, toggleNodeComposer, generateConfigNode];
    if (nodeCallbacks.some((callback, index) => callback !== nodeCallbacksRef.current.list[index])) nodeCallbacksRef.current = { list: nodeCallbacks, version: nodeCallbacksRef.current.version + 1 };
    const cachedNodeElement = (node: CanvasNodeData, build: () => ReactElement) => {
        // 被裁出可视范围的节点不留缓存的元素，不留着旧节点数据。
        if (nodeElementCacheRef.current.size > visibleNodeIdsRef.current.size + 32) for (const id of nodeElementCacheRef.current.keys()) if (!visibleNodeIdsRef.current.has(id)) nodeElementCacheRef.current.delete(id);
        // 面板内容每次渲染都可能变：带面板的节点不复用
        if (dialogNodeId === node.id && !isSelecting) return build();
        const sig = [nodeCallbacksRef.current.version, node, size, selectedNodeIds.has(node.id), relatedHighlight.nodeIds.has(node.id), activeNodeId === node.id, connectionTargetNodeId === node.id, Boolean(connectingParams), referencePickerNodeId ? (node.id === referencePickerNodeId ? "target" : referenceConnectedNodeIds.has(node.id) || !isCanvasReferenceNode(node) ? "disabled" : "available") : undefined, batchChildCountById.get(node.id) || 0, groupChildCountById.get(node.id) || 0, dropTargetGroupId === node.id, collapsingBatchIds, openingBatchIds, batchMotionById.get(node.id), showImageInfo, mentionReferencesByNodeId.get(node.id), runningNodeId === node.id, configInputSummaryById.get(node.id), videoFrameOptionsByNodeId.get(node.id), videoResourceOptionsByNodeId.get(node.id), convertingDraftTaskIds, relatedIdsByNodeId];
        const cached = nodeElementCacheRef.current.get(node.id);
        if (cached && cached.sig.length === sig.length && sig.every((value, index) => value === cached.sig[index])) return cached.element;
        const element = build();
        nodeElementCacheRef.current.set(node.id, { sig, element });
        return element;
    };

    // 只给面板打开的那一个节点算好元素传进去。不能做成稳定回调：参考输入等派生数据变化时节点的 data 不一定变，面板会显示旧内容。
    const renderPromptPanel = (panelNode: CanvasNodeData) => (
        <CanvasNodePromptPanel
            node={panelNode}
            viewportSize={size}
            isRunning={runningNodeId === panelNode.id}
            mentionReferences={mediaReferencePanel?.mentions ?? mentionReferencesByNodeId.get(panelNode.id) ?? []}
            inputNodes={inputResourceNodesByNodeId.get(panelNode.id)}
            canvasPicker={panelNode.type === CanvasNodeType.Image || panelNode.type === CanvasNodeType.Video ? canvasPicker : undefined}
            connectedNodes={mediaReferencePanel?.connected ?? connectedNodesByNodeId.get(panelNode.id) ?? []}
            movableReferenceIds={mediaReferencePanel?.movableIds}
            onMoveReference={moveNodeReference}
            videoFrameOptions={videoFrameOptionsByNodeId.get(panelNode.id) || []}
            videoResourceOptions={videoResourceOptionsByNodeId.get(panelNode.id) || []}
            onPromptChange={handleNodePromptChange}
            onMaskEdit={openMaskEdit}
            onProductImages={generateProductImages}
            onConfigChange={handleConfigNodeChange}
            onGenerate={(nodeId, mode, prompt) => {
                if (panelNode.metadata?.status === "stopped" && !prompt.trim()) void retryNode(panelNode);
                else void handleGenerateNode(nodeId, mode, prompt, undefined, false, undefined, { confirmPartialEdit: true });
            }}
            onStop={handleStopNode}
            onDisconnectReference={disconnectNodeReference}
            onStartReferenceSelection={startNodeReferenceSelection}
        />
    );
    const renderPanel = (panelNode: CanvasNodeData) =>
        panelNode.metadata?.layers?.length ? (
            panelNode.metadata?.pixelEditComposite ? (
                <div className="space-y-2">
                    <CanvasLayerPanel
                        node={panelNode}
                        onVisibilityChange={setLayerVisibility}
                        onMoveLayer={moveLayer}
                        onExtractLayer={extractLayer}
                        onExtractAll={extractAllLayers}
                        onClose={() => setDialogNodeId(null)}
                    />
                    {renderPromptPanel(panelNode)}
                </div>
            ) : (
                <CanvasLayerPanel
                    node={panelNode}
                    onVisibilityChange={setLayerVisibility}
                    onMoveLayer={moveLayer}
                    onPositionChange={panelNode.metadata.model === DESKTOP_LAYERS ? positionLayer : undefined}
                    onExtractLayer={extractLayer}
                    onExtractAll={extractAllLayers}
                    onClose={() => setLayerPanelOpen(panelNode.id, false)}
                />
            )
        ) : panelNode.type === CanvasNodeType.Config ? (
            <CanvasConfigComposer
                value={panelNode.metadata?.composerContent ?? panelNode.metadata?.prompt ?? ""}
                inputs={configInputsById.get(panelNode.id) || []}
                onChange={(composerContent) => handleConfigNodeChange(panelNode.id, { composerContent })}
                onClose={() => setDialogNodeId(null)}
            >
                <CanvasNodeReferenceBar
                    nodeId={panelNode.id}
                    connectedNodes={mediaReferencePanel?.connected ?? connectedNodesByNodeId.get(panelNode.id) ?? []}
                    onDisconnect={disconnectNodeReference}
                    onStartSelection={startNodeReferenceSelection}
                    movableIds={mediaReferencePanel?.movableIds}
                    onMove={moveNodeReference}
                />
            </CanvasConfigComposer>
        ) : panelNode.type === CanvasNodeType.Director ? null : renderPromptPanel(panelNode);

    const selectedNode = activeNodeId ? nodeById.get(activeNodeId) : undefined;
    const topBar = useMemo(() => (
        <CanvasTopBar
            selectedNode={selectedNode}
            onConfigChange={handleConfigNodeChange}
            title={projectTitle || "未命名画布"}
            titleDraft={titleDraft}
            isTitleEditing={titleEditing}
            onTitleDraftChange={setTitleDraft}
            onStartTitleEditing={startTitleEditing}
            onFinishTitleEditing={finishTitleEditing}
            onCancelTitleEditing={() => setTitleEditing(false)}
            canUndo={historyState.canUndo}
            canRedo={historyState.canRedo}
            onHome={() => router.push("/")}
            onProjects={() => router.push("/canvas")}
            onCreateProject={createAndOpenProject}
            onDeleteProject={deleteCurrentProject}
            onImportImage={uploadFromAssistant}
            onOpenHistory={() => setHistoryOpen(true)}
            onUndo={undoCanvas}
            onRedo={redoCanvas}
            assistantCollapsed={!agentPanel.open}
            onExpandAssistant={() => {
                setAssistantMounted(true);
                setAgentPanel((current) => ({ ...current, open: true }));
            }}
        />
    ), [selectedNode, handleConfigNodeChange, projectTitle, titleDraft, titleEditing, startTitleEditing, finishTitleEditing, historyState, router, createAndOpenProject, deleteCurrentProject, uploadFromAssistant, undoCanvas, redoCanvas, agentPanel.open]);

    if (!projectLoaded) return <CanvasRefreshShell />;
    const renderStageContent = (ids: string[]) => {
        const visibleNodes = ids.map((id) => nodeById.get(id)).filter((node): node is CanvasNodeData => Boolean(node));
        const visibleNodeIds = new Set(ids);
        visibleNodeIdsRef.current = visibleNodeIds;
        return (
            <>
                <svg className="absolute left-0 top-0 h-px w-px overflow-visible" style={{ pointerEvents: "none", zIndex: 6 }}>
                {connections
                    .filter((connection) => {
                        const from = nodeById.get(connection.fromNodeId);
                        const to = nodeById.get(connection.toNodeId);
                        return Boolean(from && to && (visibleNodeIds.has(connection.fromNodeId) || visibleNodeIds.has(connection.toNodeId)) && !hiddenBatchEndpointIdSet.has(from.id) && !hiddenBatchEndpointIdSet.has(to.id) && (!activeSoloGroupId || (!visibleHiddenIds.has(from.id) && !visibleHiddenIds.has(to.id))));
                    })
                    .map((connection) => {
                        const from = nodeById.get(connection.fromNodeId);
                        const to = nodeById.get(connection.toNodeId);
                        if (!from || !to) return null;

                        return (
                            <ConnectionPath
                                key={connection.id}
                                connection={connection}
                                from={from}
                                to={to}
                                active={selectedConnectionId === connection.id || relatedHighlight.connectionIds.has(connection.id)}
                                onSelect={selectConnection}
                                onContextMenu={openConnectionContextMenu}
                            />
                        );
                    })}
                {connectingParams ? <ActiveConnectionPath node={nodeById.get(connectingParams.nodeId)} handle={connectingParams} target={connectionTargetNodeId ? nodeById.get(connectionTargetNodeId) : undefined} /> : null}
                </svg>

                {visibleNodes.map((node) => cachedNodeElement(node, () => (
                <CanvasNode
                    key={node.id}
                    data={node}
                    viewportSize={size}
                    isSelected={selectedNodeIds.has(node.id)}
                    isRelated={relatedHighlight.nodeIds.has(node.id)}
                    isFocusRelated={activeNodeId === node.id}
                    relatedIdsByNodeId={relatedIdsByNodeId}
                    isConnectionTarget={connectionTargetNodeId === node.id}
                    isConnecting={Boolean(connectingParams)}
                    referenceSelectionState={!referencePickerNodeId ? undefined : node.id === referencePickerNodeId ? "target" : referenceConnectedNodeIds.has(node.id) || !isCanvasReferenceNode(node) ? "disabled" : "available"}
                    showPanel={dialogNodeId === node.id && !isSelecting}
                    batchCount={batchChildCountById.get(node.id) || 0}
                    groupChildCount={groupChildCountById.get(node.id) || 0}
                    isGroupDropTarget={dropTargetGroupId === node.id}
                    batchExpanded={Boolean(node.metadata?.imageBatchExpanded)}
                    batchClosing={Boolean(node.metadata?.batchRootId && collapsingBatchIds.has(node.metadata.batchRootId))}
                    batchOpening={openingBatchIds.has(node.id)}
                    batchRecovering={collapsingBatchIds.has(node.id)}
                    batchMotion={batchMotionById.get(node.id)}
                    showImageInfo={showImageInfo}
                    mentionReferences={mentionReferencesByNodeId.get(node.id)}
                    panel={dialogNodeId === node.id && !isSelecting ? renderPanel(node) : undefined}
                    nodeContent={node.type === CanvasNodeType.Director ? (
                        <CanvasDirectorNodePanel nodeId={node.id} onOpen={openDirector} />
                    ) : node.type === CanvasNodeType.Config ? (
                        <CanvasConfigNodePanel
                            node={node}
                            isRunning={runningNodeId === node.id}
                            inputSummary={configInputSummaryById.get(node.id)}
                            videoFrameOptions={videoFrameOptionsByNodeId.get(node.id)}
                            videoResourceOptions={videoResourceOptionsByNodeId.get(node.id)}
                            onConfigChange={handleConfigNodeChange}
                            onComposerToggle={toggleNodeComposer}
                            onGenerate={generateConfigNode}
                        />
                    ) : undefined}
                    onMouseDown={handleNodeMouseDown}
                    onHoverStart={hoverNode}
                    onHoverEnd={unhoverNode}
                    onConnectStart={handleConnectStart}
                    getAlignmentContext={getAlignmentContext}
                    getResizeTargets={getResizeTargets}
                    onResize={handleNodeResize}
                    onContentChange={handleNodeContentChange}
                    onTitleChange={handleNodeTitleChange}
                    onToggleBatch={toggleBatchExpanded}
                    onToggleLayerPanel={setLayerPanelOpen}
                    onSetBatchPrimary={setBatchPrimary}
                    onRetry={retryNode}
                    onConvertDraft={canConvertVideoDraft(node) ? convertVideoDraft : undefined}
                    isConvertingDraft={Boolean(node.metadata?.videoDraft && node.metadata.videoDraftTaskId && convertingDraftTaskIds.has(node.metadata.videoDraftTaskId))}
                    onViewImage={viewNodeImage}
                    onSelectReference={selectNodeReference}
                    onContextMenu={openNodeContextMenu}
                />
                )))}
            </>
        );
    };

    return (
        <main
            className="flex h-full min-h-0 overflow-hidden"
            style={{ background: theme.canvas.background, color: theme.node.text }}
            onPointerDownCapture={(event) => {
                const panel = document.querySelector("[data-canvas-agent-panel]");
                const selection = window.getSelection();
                if (selection?.toString() && panel?.contains(selection.anchorNode) && !panel.contains(event.target as Node)) selection.removeAllRanges();
            }}
        >
            <CanvasSidePanel
                nodes={nodes}
                selectedNodeIds={selectedNodeIds}
                open={sidePanel.open}
                onPin={pinSidePanel}
                onSave={saveNodeAsset}
                onStop={handleStopNode}
                onRetry={retryWork}
                onApplyPrompt={applySidePrompt}
                width={sidePanel.width}
                onWidthChange={resizeSidePanel}
                onFocusNode={focusNode}
                onAssetDragStart={startAssetDrag}
                onAssetDragEnd={endAssetDrag}
                onInsertAsset={handleAssetInsert}
                onOpenInspiration={openInspiration}
                focusNodeSearchKey={nodeSearchFocusKey}
            />
            <section className="relative min-w-0 flex-1 overflow-hidden">
                {topBar}
                {activeSoloGroupId ? <div className="absolute left-4 top-[72px] z-[60] flex items-center gap-2 text-xs" data-canvas-no-zoom style={{ color: theme.node.muted }}><span>单独查看：{nodeById.get(activeSoloGroupId)?.title || "分组"}</span><button type="button" className="cursor-pointer underline" style={{ color: theme.node.text }} onClick={() => setSoloGroupId(null)}>退出</button></div> : null}

                <InfiniteCanvas
                    containerRef={containerRef}
                    tool={canvasTool}
                    backgroundMode={backgroundMode}
                    onCanvasMouseDown={(event) => {
                        if (!referencePickerNodeId) handleCanvasMouseDown(event);
                    }}
                    onCanvasDeselect={referencePickerNodeId ? undefined : deselectCanvas}
                    onCanvasDoubleClick={(event) => {
                        if (referencePickerNodeId) return;
                        setContextMenu(null);
                        setNodeCreatePosition(screenToCanvas(event.clientX, event.clientY));
                    }}
                    onContextMenu={openCanvasContextMenu}
                    onDrop={handleDrop}
                >
                    <CanvasStageContent select={selectVisibleNodeIds} render={renderStageContent} />

                    <CanvasSelectionBox />
                    {pendingConnectionCreate ? (() => {
                        const sourceNode = nodeById.get(pendingConnectionCreate.connection.nodeId);
                        const localSource = sourceNode && isCanvasImageNodeType(sourceNode.type) && sourceNode.metadata?.content ? sourceNode : null;
                        return (
                            <ConnectionCreateMenu
                                pending={pendingConnectionCreate}
                                sourceNode={localSource}
                                onCreate={(type) => createConnectedNode(type, pendingConnectionCreate)}
                                onRunLocalWorkflow={(workflow) => {
                                    if (!localSource) return;
                                    cancelPendingConnectionCreate();
                                    void runLocalWorkflow(localSource, workflow);
                                }}
                                onClose={cancelPendingConnectionCreate}
                            />
                        );
                    })() : null}
                    {nodeCreatePosition ? (
                        <NodeCreateMenu
                            position={nodeCreatePosition}
                            canvasSize={size}
                            onCreate={(type) => {
                                createNode(type, nodeCreatePosition);
                                setNodeCreatePosition(null);
                            }}
                            onUpload={() => {
                                handleUploadRequest(undefined, nodeCreatePosition);
                                setNodeCreatePosition(null);
                            }}
                            onOpenAssetLibrary={() => {
                                assetInsertPositionRef.current = nodeCreatePosition;
                                setNodeCreatePosition(null);
                                setAssetPickerTab("library");
                                setAssetPickerOpen(true);
                            }}
                            onClose={() => setNodeCreatePosition(null)}
                        />
                    ) : null}
                </InfiniteCanvas>

                {referencePickerNodeId ? <button type="button" className="absolute left-1/2 top-4 z-[90] -translate-x-1/2 rounded-full border px-4 py-2 text-sm font-medium shadow-lg backdrop-blur" style={{ background: theme.toolbar.panel, borderColor: theme.toolbar.border }} onClick={exitNodeReferenceSelection}>从画布选择参考 · ESC 返回输入框</button> : null}

                {pickAngleSource && <Modal open centered title="换视角 · 选择原图" footer={null} onCancel={() => setPickAngleSource(false)}>
                    <div className="mb-4 grid max-h-[50dvh] grid-cols-3 gap-2 overflow-auto">
                        {nodes.filter(item => item.type === CanvasNodeType.Image && item.metadata?.content && !item.metadata.layers?.length).map(item => <button className="min-w-0 cursor-pointer rounded-md p-1 hover:bg-current/10" key={item.id} onClick={() => { setPickAngleSource(false); setAngleNodeId(item.id); }}>
                            <img className="h-24 w-full object-contain" loading="lazy" src={getProxyUrl(item.metadata!.content!)} alt=""/>
                            <div className="truncate">{item.title || "画布图片"}</div>
                        </button>)}
                    </div>
                    <label className="block cursor-pointer rounded-md border border-dashed p-4 text-center">上传图片到画布
                        <input type="file" accept="image/*" className="sr-only" onChange={async event => {
                            const file = event.target.files?.[0];
                            if (!file) return;
                            event.target.value = "";
                            const id = await createImageFileNode(file, getCanvasCenter());
                            if (id) { setPickAngleSource(false); setAngleNodeId(id); }
                        }}/>
                    </label>
                </Modal>}
                {studioNode ? (
                    <CanvasDirector
                        key={studioNode.id}
                        nodeId={studioNode.id}
                        project={studioNode.metadata?.directorProject}
                        panoramas={directorPanoramasByNodeId.get(studioNode.id) || []}
                        product={studioNode === angleNode && angleNode.metadata?.content ? { sourceNodeId: angleNode.id, fileName: angleNode.title || "产品原图", imageUrl: angleNode.metadata.content } : undefined}
                        onGenerate={generateAngleNode}
                        theme={colorTheme}
                        onClose={() => { setOpenDirectorNodeId(null); setAngleNodeId(null); }}
                        onProjectChange={handleDirectorProjectChange}
                        onPanoramaRemoved={handleDirectorPanoramaRemoved}
                        onCapturesSent={handleDirectorCapturesSent}
                        onVideoSent={handleDirectorVideoSent}
                    />
                ) : null}

                {poseStudioOpen ? (
                    <CanvasPoseStudio
                        projectId={projectId}
                        theme={colorTheme}
                        onClose={() => setPoseStudioOpen(false)}
                        onGenerate={generatePoseImage}
                    />
                ) : null}

                <CanvasNodeHoverToolbar
                    node={toolbarNode}
                    viewportSize={size}
                    onKeep={keepNodeToolbar}
                    onLeave={hideNodeToolbar}
                    onInfo={(node) => setInfoNodeId(node.id)}
                    onDecreaseFont={(node) => handleFontSizeChange(node.id, Math.max(10, (node.metadata?.fontSize || 14) - 2))}
                    onIncreaseFont={(node) => handleFontSizeChange(node.id, Math.min(32, (node.metadata?.fontSize || 14) + 2))}
                    onToggleDialog={(node) => node.metadata?.layers?.length && !node.metadata?.pixelEditComposite ? setLayerPanelOpen(node.id, dialogNodeId !== node.id) : setDialogNodeId((current) => (current === node.id ? null : node.id))}
                    onGenerateImage={generateImageFromTextNode}
                    onUpload={(node) => handleUploadRequest(node.id)}
                    onPixelEdit={(node) => usePixelEditorStore.getState().openIfReady(toEditorImages([node.id]))}
                    onExtractAudio={(node) => void extractAudio(node)}
                    onTrimAudio={(node) => setAudioTrimNodeId(node.id)}
                    onDownload={downloadNodeImage}
                    onSaveAsset={(node) => void saveNodeAsset(node)}
                    onUploadMediaToCloud={(node) => void uploadNodeMediaToCloud(node)}
                    onUploadImageToCloud={(node) => void uploadNodeImageToCloud(node)}
                    onMaskEdit={openMaskEdit}
                    onCrop={(node) => setCropNodeId(node.id)}
                    onSplit={(node) => setSplitNodeId(node.id)}
                    onUpscale={(node) => setUpscaleNodeId(node.id)}
                    onSuperResolve={(node) => void superResolveImageNode(node)}
                    onDecomposeLayers={decomposeImageNodeLayers}
                    onAngle={(node) => setAngleNodeId(node.id)}
                    onLayout={(node) => setLayoutNodeId(node.id)}
                    onViewImage={viewNodeImage}
                    onReversePrompt={createImageReversePromptNodes}
                    onRetry={retryNode}
                    onToggleFreeResize={(node) => toggleNodeFreeResize(node.id)}
                    onDelete={(node) => deleteNodes(new Set([node.id]))}
                    onRunLocalWorkflow={runLocalWorkflow}
                />

                <CanvasToolbar
                    viewportWidth={size.width}
                    selectedNode={activeNodeId ? nodeById.get(activeNodeId) : undefined}
                    onCameraChange={handleConfigNodeChange}
                    selectedCount={selectedNodeIds.size}
                    canvasTool={canvasTool}
                    canUndo={historyState.canUndo}
                    canRedo={historyState.canRedo}
                    backgroundMode={backgroundMode}
                    showImageInfo={showImageInfo}
                    onPixelEdit={() => {
                        const images = toEditorImages(Array.from(selectedNodeIds));
                        if (images.length) usePixelEditorStore.getState().openIfReady(images);
                        else message.info("请先选中至少一张图片节点");
                    }}
                    onPixelEditPrewarm={() => {
                        if (usePixelEditorStore.getState().open) return;
                        const images = toEditorImages(Array.from(selectedNodeIds));
                        if (images.length) usePixelEditorStore.getState().prewarm(images);
                    }}
                    onAddImage={() => createNode(CanvasNodeType.Image)}
                    onAddVideo={() => createNode(CanvasNodeType.Video)}
                    onAddAudio={() => createNode(CanvasNodeType.Audio)}
                    onAddText={() => createNode(CanvasNodeType.Text)}
                    onAddPanorama={() => createNode(CanvasNodeType.Panorama)}
                    onAddDirector={() => {
                        const selected = activeNodeId ? nodeById.get(activeNodeId) : undefined;
                        if (selected?.type === CanvasNodeType.Image && selected.metadata?.content && !selected.metadata.layers?.length) setAngleNodeId(selected.id);
                        else setPickAngleSource(true);
                    }}
                    onOpenPoseStudio={() => setPoseStudioOpen(true)}
                    onAddConfig={() => createNode(CanvasNodeType.Config)}
                    onUndo={undoCanvas}
                    onRedo={redoCanvas}
                    onUpload={() => handleUploadRequest()}
                    onAnonymousUpload={() => anonymousInputRef.current?.click()}
                    onDelete={() => deleteNodes(new Set(selectedNodeIds))}
                    onClear={() => setClearConfirmOpen(true)}
                    onCanvasToolChange={setCanvasTool}
                    onBackgroundModeChange={setBackgroundMode}
                    onShowImageInfoChange={setShowImageInfo}
                    snapEnabled={snapEnabled}
                    onSnapChange={setSnapEnabled}
                    onOpenMyAssets={() => {
                        setAssetPickerTab("my-assets");
                        setAssetPickerOpen(true);
                    }}
                />

                {isMiniMapOpen ? <Minimap nodes={nodes} viewportSize={size} /> : null}
                {compareImages ? <CanvasImageCompareDialog images={compareImages} onClose={() => setCompareImages(null)} /> : null}
                {videoSequence ? <CanvasVideoSequenceDialog videos={videoSequence} onClose={() => setVideoSequence(null)} /> : null}
                {videoBatch ? <CanvasVideoBatchDialog mode={videoBatch.mode} items={videoBatch.items} onClose={() => setVideoBatch(null)} onSubmit={async (prompts) => {
                    const sources = videoBatch.items;
                    const mode = videoBatch.mode;
                    let succeeded = 0;
                    const failed: string[] = [];
                    for (const item of sources) {
                        const prompt = prompts[item.id]?.trim() || "";
                        try {
                            if (mode === "image") {
                                const result = await executeAgentAction({ id: nanoid(), name: "generate_video", arguments: { prompt, title: item.title, sourceNodeIds: [item.id] } }, [item.id], new AbortController().signal);
                                if (!result.ok) { failed.push(item.title || item.id); continue; }
                                if (result.submitted === false && typeof result.nodeId === "string") {
                                    const manual = await handleGenerateNode(result.nodeId, "video", prompt);
                                    if ((manual && typeof manual === "object" && manual.ok === false) || nodesRef.current.find((node) => node.id === result.nodeId)?.metadata?.status === "idle") {
                                        failed.push(item.title || item.id);
                                        continue;
                                    }
                                }
                                succeeded++;
                            } else {
                                const result = await handleGenerateNode(item.id, "video", prompt, undefined, false, undefined, undefined, { forceNewNode: true });
                                if (result && typeof result === "object" && result.ok === false) failed.push(item.title || item.id);
                                else succeeded++;
                            }
                        } catch { failed.push(item.title || item.id); }
                    }
                    if (failed.length) message.warning(`已提交 ${succeeded}/${sources.length} 个视频任务，失败：${failed.slice(0, 3).join("、")}`);
                    else message.success(`已提交 ${succeeded} 个视频任务`);
                }} /> : null}
                {trimVideoNodeId && nodeById.get(trimVideoNodeId)?.metadata?.content ? (() => {
                    const node = nodeById.get(trimVideoNodeId)!;
                    return <CanvasVideoTrimDialog title={node.title} src={node.metadata!.content!} onClose={() => setTrimVideoNodeId(null)} onConfirm={async (start, end) => {
                        const mediaUrl = await resolveMediaUrl(node.metadata?.storageKey, node.metadata!.content);
                        const blob = await trimVideoToMp4(await downloadRemoteMedia(mediaUrl), start, end);
                        const file = new File([blob], `${node.title || "视频"}-裁剪.mp4`, { type: "video/mp4" });
                        const newId = await createVideoFileNode(file, { x: node.position.x + node.width + 96, y: node.position.y + node.height / 2 });
                        if (newId) {
                            setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: newId }]);
                            setDialogNodeId(null);
                            message.success("已裁剪并生成新视频节点");
                        }
                    }} />;
                })() : null}

                <CanvasZoomControls onScaleChange={setZoomScale} onReset={resetViewport} isMiniMapOpen={isMiniMapOpen} onToggleMiniMap={() => setIsMiniMapOpen((value) => !value)} />

                {contextMenu ? (
                    <CanvasNodeContextMenu
                        key={contextMenu.type}
                        onCanvasAction={handleCanvasMenu}
                        hasCopiedNodes={Boolean(clipboardRef.current?.nodes.length)}
                        onArrange={menuSelection.length > 1 ? (mode) => {
                            setContextMenu(null);
                            commitHistory();
                            setNodes(previous => arrangeCanvasNodes(previous, selectedNodeIds, mode));
                        } : undefined}
                        onToggleSoloGroup={contextMenu.type === "node" && contextMenuNode?.type === CanvasNodeType.Group ? () => toggleSoloGroup(contextMenuNode.id) : undefined}
                        soloGroupActive={Boolean(contextMenuNode && contextMenuNode.id === activeSoloGroupId)}
                        onCollage={menuSelection.length > 1 && menuSelection.length <= maxCollageImages && menuSelection.every(isReviewImage) ? () => {
                            setContextMenu(null);
                            void layoutImageNode(menuSelection);
                        } : undefined}
                        onBatchImageVideo={menuSelection.length > 1 && menuSelection.every((node) => node.type === CanvasNodeType.Image && Boolean(node.metadata?.content)) ? () => {
                            setContextMenu(null);
                            setVideoBatch({
                                mode: "image",
                                items: menuSelection.map((node) => ({ id: node.id, title: node.title, prompt: node.metadata?.prompt || node.title, preview: node.metadata!.content! })),
                            });
                        } : undefined}
                        onBatchVideoRetry={menuSelection.length > 1 && menuSelection.every((node) => node.type === CanvasNodeType.Video && Boolean(node.metadata?.content)) ? () => {
                            setContextMenu(null);
                            setVideoBatch({
                                mode: "video",
                                items: menuSelection.map((node) => ({ id: node.id, title: node.title, prompt: node.metadata?.prompt || "", preview: node.metadata!.content! })),
                            });
                        } : undefined}
                        onTrimVideo={contextMenuNode?.type === CanvasNodeType.Video && Boolean(contextMenuNode.metadata?.content) ? () => {
                            setTrimVideoNodeId(contextMenuNode.id);
                            setContextMenu(null);
                        } : undefined}
                        onVideoSequence={menuSelection.length > 1 && menuSelection.every((node) => node.type === CanvasNodeType.Video && Boolean(node.metadata?.content)) ? () => {
                            setContextMenu(null);
                            setVideoSequence(menuSelection.map((node) => ({
                                id: node.id,
                                title: node.title,
                                prompt: node.metadata?.prompt || "",
                                src: node.metadata!.content!,
                                seconds: node.metadata?.seconds,
                                position: node.position,
                            })));
                        } : undefined}
                        onCompare={selectedNodeIds.size === 2 && menuSelection.length === 2 && menuSelection.every(isReviewImage) ? async () => {
                            setContextMenu(null);
                            try {
                                const ordered = [...selectedNodeIds].map(id => nodeById.get(id)!);
                                const [first, second] = await Promise.all(ordered.map(async (node, index) => ({
                                    title: node.title || "图片 " + (index + 1),
                                    src: node.metadata?.layers?.length && !node.metadata.pixelEditComposite
                                        ? await visibleCanvasImage(node) : node.metadata!.content!,
                                })));
                                setCompareImages([first, second]);
                            } catch (error) {
                                message.error(error instanceof Error ? error.message : "无法读取对比图片");
                            }
                        } : undefined}
                        menu={contextMenu}
                        layerCount={contextMenuNode?.metadata?.layers?.length}
                        onImageAction={isReviewImage(contextMenuNode ?? undefined) ? handleImageMenu : undefined}
                        onReviewSkill={contextMenuNode && isReviewImage(contextMenuNode) ? () => reviewSkill(contextMenuNode.id) : undefined}
                        canCaptureVideoFrame={contextMenuNode?.type === CanvasNodeType.Video && Boolean(contextMenuNode.metadata?.content)}
                        onClose={() => setContextMenu(null)}
                        onCaptureVideoFrame={(position) => {
                            if (contextMenu.type !== "node") return;
                            void captureVideoNodeFrame(contextMenu.nodeId, position);
                        }}
                        onContinueVideo={(position) => {
                            if (contextMenu.type === "node") void captureVideoNodeFrame(contextMenu.nodeId, position, true);
                        }}
                        onCopyGenerationConfig={
                            contextMenuNode?.metadata && contextMenuNode.type !== CanvasNodeType.Group && contextMenuNode.type !== CanvasNodeType.Director
                                ? () => {
                                    duplicateNode(contextMenuNode.id, true);
                                    setContextMenu(null);
                                }
                                : undefined
                        }
                        onDuplicate={() => {
                            if (contextMenu.type !== "node") return;
                            duplicateNode(contextMenu.nodeId);
                            setContextMenu(null);
                        }}
                        onDelete={() => {
                            if (contextMenu.type === "node") {
                                deleteNodes(menuSelection.length > 1 ? new Set(selectedNodeIds) : new Set([contextMenu.nodeId]));
                            } else if (contextMenu.type === "connection") {
                                deleteConnection(contextMenu.connectionId);
                            }
                            setContextMenu(null);
                        }}
                    />
                ) : null}

                {pendingPanoramaImport ? (
                    <div
                        className="fixed left-1/2 top-1/2 z-[130] w-56 -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-lg border shadow-xl backdrop-blur"
                        style={{ background: theme.toolbar.panel, borderColor: theme.toolbar.border }}
                        onMouseDown={(event) => event.stopPropagation()}
                        onPointerDown={(event) => event.stopPropagation()}
                    >
                        <button
                            type="button"
                            className="flex h-10 w-full items-center px-3 text-left text-sm transition-colors"
                            style={{ color: theme.toolbar.item }}
                            onClick={() => finishPanoramaImport(CanvasNodeType.Panorama)}
                            onMouseEnter={(event) => { event.currentTarget.style.background = theme.toolbar.itemHover; }}
                            onMouseLeave={(event) => { event.currentTarget.style.background = "transparent"; }}
                        >
                            作为全景图导入
                        </button>
                        <div className="h-px" style={{ background: theme.toolbar.border }} />
                        <button
                            type="button"
                            className="flex h-10 w-full items-center px-3 text-left text-sm transition-colors"
                            style={{ color: theme.toolbar.item }}
                            onClick={() => finishPanoramaImport(CanvasNodeType.Image)}
                            onMouseEnter={(event) => { event.currentTarget.style.background = theme.toolbar.itemHover; }}
                            onMouseLeave={(event) => { event.currentTarget.style.background = "transparent"; }}
                        >
                            作为普通图片导入
                        </button>
                    </div>
                ) : null}
                <input ref={imageInputRef} type="file" accept="image/*,video/*,audio/mpeg,audio/wav,audio/x-wav,.mp3,.wav" className="hidden" onChange={handleImageInputChange} />
                <input ref={anonymousInputRef} type="file" accept="image/*,video/*,audio/mpeg,audio/wav,audio/x-wav,.mp3,.wav" className="hidden" onChange={handleAnonymousInputChange} />

                <CanvasNodeInfoModal node={infoNode} open={Boolean(infoNode)} onClose={() => setInfoNodeId(null)} />

                <Modal
                    title="截取音频"
                    open={Boolean(audioTrimNode)}
                    centered
                    width={360}
                    confirmLoading={trimmingAudio}
                    closable={!trimmingAudio}
                    okText="确认截取"
                    cancelText="取消"
                    okButtonProps={{ disabled: audioTrimTooShort }}
                    cancelButtonProps={{ disabled: trimmingAudio }}
                    onCancel={() => {
                        if (!trimmingAudio) setAudioTrimNodeId(null);
                    }}
                    onOk={async () => {
                        if (!audioTrimNode || audioTrimTooShort) return;

                        audioTrimRef.current?.pause();
                        const id = await extractAudio(audioTrimNode, {
                            start: audioTrimStart,
                            end: audioTrimEnd,
                        });
                        if (id) setAudioTrimNodeId(null);
                    }}
                    modalRender={(content) => <div className="select-none" data-canvas-no-zoom>{content}</div>}
                >
                    <div className="space-y-4 py-2">
                        <Slider
                            {...{ allowCross: false, pushable: 0.5 }}
                            range={{ draggableTrack: true }}
                            min={0}
                            max={audioTrimDuration || 1}
                            step={0.01}
                            value={[audioTrimStart, audioTrimEnd]}
                            disabled={trimmingAudio || audioTrimDuration < 0.5}
                            ariaLabelForHandle={["截取开始时间", "截取结束时间"]}
                            tooltip={{ formatter: (value) => `${(value ?? 0).toFixed(2)} 秒` }}
                            onChange={(value: number | number[]) => {
                                if (!Array.isArray(value)) return;
                                const [start, end] = value;
                                if (Math.round((end - start) * 100) < 50) return;
                                audioTrimRef.current?.pause();
                                if (audioTrimRef.current) audioTrimRef.current.currentTime = start;
                                setAudioTrimStart(start);
                                setAudioTrimEnd(end);
                            }}
                        />

                        <div className="flex justify-between text-xs tabular-nums opacity-60">
                            <span>{audioTrimStart.toFixed(2)} 秒</span>
                            <span>选中 {(audioTrimEnd - audioTrimStart).toFixed(2)} 秒</span>
                            <span>{audioTrimEnd.toFixed(2)} 秒</span>
                        </div>

                        <div className="flex justify-center">
                            <Button
                                type="text"
                                shape="circle"
                                aria-label={audioTrimPlaying ? "暂停" : "播放"}
                                disabled={trimmingAudio || audioTrimTooShort}
                                icon={audioTrimPlaying ? <Pause className="size-4" /> : <Play className="size-4" />}
                                onClick={() => {
                                    const audio = audioTrimRef.current;
                                    if (!audio) return;

                                    if (!audio.paused) {
                                        audio.pause();
                                        return;
                                    }

                                    if (audio.currentTime < audioTrimStart || audio.currentTime >= audioTrimEnd) {
                                        audio.currentTime = audioTrimStart;
                                    }

                                    void audio.play().catch((error) => {
                                        if (error.name !== "AbortError") message.error("音频试听失败");
                                    });
                                }}
                            />
                        </div>
                    </div>
                </Modal>

                {cropNode?.metadata?.content ? <CanvasNodeCropDialog dataUrl={cropNode.metadata.content} open={Boolean(cropNode)} onClose={() => setCropNodeId(null)} onConfirm={(crop) => cropImageNode(cropNode!, crop)} /> : null}

                {nodes.some((node) => node.type === CanvasNodeType.Image && node.metadata?.content) && (
                    <CanvasPixelEditorDialog onClose={closePixelEditor} onConfirm={confirmPixelEditor} />
                )}

                {maskEditNode?.metadata?.content && maskEditConfig ? (
                    <CanvasNodeMaskEditDialog
                        dataUrl={maskEditNode.metadata.content}
                        initialPrompt={maskEditPrompt}
                        open={Boolean(maskEditNode)}
                        config={{ ...maskEditConfig, model: currentMaskEditModel, imageChannelId: currentMaskEditChannelId }}
                        model={currentMaskEditModel}
                        channelId={currentMaskEditChannelId}
                        onModelChange={(model, channelId) => {
                            setMaskEditModel(model);
                            setMaskEditChannelId(channelId || "");
                        }}
                        onMissingConfig={() => openConfigDialog(true)}
                        onClose={() => {
                            setMaskEditNodeId(null);
                            setMaskEditModel("");
                            setMaskEditChannelId("");
                        }}
                        onConfirm={(payload) => void maskEditImageNode(maskEditNode!, payload)}
                    />
                ) : null}

                {localWorkflowRun ? (() => {
                    const dialogNode = nodeById.get(localWorkflowRun.nodeId);
                    if (!dialogNode?.metadata?.content) return null;
                    return (
                        <CanvasLocalWorkflowDialog
                            open
                            workflow={localWorkflowRun.summary}
                            dataUrl={dialogNode.metadata.content}
                            initialPrompt={dialogNode.metadata.prompt || ""}
                            initialSize={dialogNode.metadata.size || effectiveConfig.size}
                            onClose={() => setLocalWorkflowRun(null)}
                            onRun={(payload) => {
                                const run = localWorkflowRun;
                                setLocalWorkflowRun(null);
                                void handleGenerateNode(run.nodeId, "image", payload.prompt, undefined, false, run.workflow, { mask: payload.maskDataUrl, size: payload.size, fieldValues: payload.fieldValues });
                            }}
                        />
                    );
                })() : null}

                {splitNode?.metadata?.content ? <CanvasNodeSplitDialog dataUrl={splitNode.metadata.content} open={Boolean(splitNode)} onClose={() => setSplitNodeId(null)} onConfirm={(params) => splitImageNode(splitNode!, params)} /> : null}

                {upscaleNode?.metadata?.content ? <CanvasNodeUpscaleDialog dataUrl={upscaleNode.metadata.content} open={Boolean(upscaleNode)} onClose={() => setUpscaleNodeId(null)} onConfirm={(params) => void upscaleImageNode(upscaleNode!, params)} /> : null}

                {layoutNode?.metadata?.content ? <CanvasNodeLayoutDialog dataUrl={layoutNode.metadata.content} open={Boolean(layoutNode)} onClose={() => setLayoutNodeId(null)} onConfirm={(params) => layoutImageNode([layoutNode], params)} /> : null}

                {previewNode?.metadata?.content ? (() => {
                    const group = getBatchGroupNodes(previewNode);
                    const isRoot = previewNode.metadata?.isBatchRoot;
                    const activeItemNode = isRoot
                        ? (group.find((n) => n.id === previewNode.metadata?.primaryImageId) || group[0] || previewNode)
                        : previewNode;
                    const currentIndex = group.findIndex((n) => n.id === activeItemNode.id);
                    return (
                        <FullscreenPreview
                            src={activeItemNode.metadata?.content || ""}
                            alt={activeItemNode.title || "图片"}
                            isVideo={activeItemNode.type === CanvasNodeType.Video}
                            isPanorama={activeItemNode.type === CanvasNodeType.Panorama}
                            proxyGeneratedPanorama={activeItemNode.type === CanvasNodeType.Panorama && Boolean(activeItemNode.metadata?.imageTaskId || activeItemNode.metadata?.imageTaskResultId) && !activeItemNode.metadata?.storageKey}
                            onDownload={() => downloadNodeImage(activeItemNode)}
                            onClose={() => setPreviewNodeId(null)}
                            hasPrev={currentIndex > 0}
                            hasNext={currentIndex < group.length - 1}
                            onPrev={() => setPreviewNodeId(group[currentIndex - 1].id)}
                            onNext={() => setPreviewNodeId(group[currentIndex + 1].id)}
                        />
                    );
                })() : null}

                <Modal
                    title="清空画布？"
                    open={clearConfirmOpen}
                    centered
                    onCancel={() => setClearConfirmOpen(false)}
                    footer={
                        <>
                            <Button onClick={() => setClearConfirmOpen(false)}>取消</Button>
                            <Button danger type="primary" onClick={clearCanvas}>
                                清空
                            </Button>
                        </>
                    }
                >
                    <p className="text-sm opacity-60">这会删除当前画布上的所有节点和连线。</p>
                </Modal>

                {inspirationOpen && inspirationOwner && <InspirationModal key={inspirationOwner} owner={inspirationOwner} readTransfer={readWebTransfer} onInsert={insertInspiration} onClose={() => setInspirationOpen(false)} />}
                <AssetPickerModal open={assetPickerOpen} defaultTab={assetPickerTab} onInsert={handleAssetInsert} onClose={() => { assetInsertPositionRef.current = null; setAssetPickerOpen(false); }} />
                <CanvasDeleteProjectsDialog onDeleted={() => router.replace("/canvas")} />
                <CanvasHistoryModal open={historyOpen} projectId={projectId} onClose={() => setHistoryOpen(false)} onRestore={(project) => void applyRestoredProject(project)} />
            </section>
            {skillReview && <CanvasSkillReview review={skillReview} apiMode={resolvedAgentConfig.textApiMode} onClose={() => setSkillReview(null)} />}
            {assistantMounted ? (
                <CanvasAssistantPanel
                    openDesignerRef={openDesignerRef}
                    canvasId={projectId}
                    onReviewSkill={reviewSkill}
                    nodes={nodes}
                    selectedNodeIds={selectedNodeIds}
                    referenceNodeClick={agentReferenceNodeClick}
                    activeSessionId={activeChatId}
                    agentConfig={resolvedAgentConfig}
                    width={agentPanel.width}
                    onWidthChange={resizeAgentPanel}
                    onFocusNode={focusNode}
                    onMaskEdit={openMaskEdit}
                    onProductImages={generateDesignerProducts}
                    connections={connections}
                    onNodePromptChange={handleNodePromptChange}
                    onGenerateDraftNode={handleGenerateDraftNode}
                    onSessionsChange={handleAssistantSessionsChange}
                    onAgentConfigChange={handleAgentConfigChange}
                    onPasteImage={pasteAssistantImage}
                    onOpenUpload={uploadFromAssistant}
                    onOpenAssets={openAssistantAssets}
                    getAgentContext={getCanvasAgentContext}
                    onExecuteAction={executeAgentAction}
                    onCollapseStart={collapseAgentPanel}
                    onCollapse={unmountAssistant}
                    open={agentPanel.open}
                    initialRequest={initialAgentRequest}
                    onInitialRequestConsumed={clearInitialAgentRequest}
                />
            ) : null}
        </main>
    );
}

function FullscreenPreview({ src, alt, isVideo, isPanorama, proxyGeneratedPanorama = false, onDownload, onClose, hasPrev, hasNext, onPrev, onNext }: { src: string; alt: string; isVideo?: boolean; isPanorama?: boolean; proxyGeneratedPanorama?: boolean; onDownload: () => void; onClose: () => void; hasPrev?: boolean; hasNext?: boolean; onPrev?: () => void; onNext?: () => void }) {
    const [zoom, setZoom] = useState<number>(1);
    const [panOffset, setPanOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
    const [isDragging, setIsDragging] = useState<boolean>(false);
    const [videoDuration, setVideoDuration] = useState(0);
    const [videoTime, setVideoTime] = useState(0);
    const [isVideoPlaying, setIsVideoPlaying] = useState(false);
    const [videoVolume, setVideoVolume] = useState(1);
    const dragStartRef = useRef<{ x: number; y: number; panX: number; panY: number }>({ x: 0, y: 0, panX: 0, panY: 0 });
    const imgRef = useRef<HTMLImageElement>(null);
    const videoRef = useRef<HTMLVideoElement>(null);
    const videoPlayerRef = useRef<HTMLDivElement>(null);

    const toggleVideoPlayback = () => {
        const video = videoRef.current;
        if (!video) return;
        if (video.paused) void video.play();
        else video.pause();
    };

    useEffect(() => {
        if (!isVideo) return;
        const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        videoRef.current?.focus({ preventScroll: true });
        return () => previousFocus?.focus({ preventScroll: true });
    }, [isVideo]);

    useEffect(() => {
        const el = imgRef.current;
        if (!el) return;
        el.addEventListener("wheel", handleWheel, { passive: false });
        return () => el.removeEventListener("wheel", handleWheel);
    });

    const handleWheel = (e: WheelEvent) => {
        e.stopPropagation();
        e.preventDefault();
        setZoom((z) => {
            const next = Math.max(0.2, Math.min(8, z - wheelDeltaPixels(e.deltaY, e.deltaMode) * 0.001));
            if (next <= 1) setPanOffset({ x: 0, y: 0 });
            return next;
        });
    };

    const handlePointerDown = (e: ReactPointerEvent) => {
        e.stopPropagation();
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        setIsDragging(true);
        dragStartRef.current = { x: e.clientX, y: e.clientY, panX: panOffset.x, panY: panOffset.y };
    };

    const handlePointerMove = (e: ReactPointerEvent) => {
        if (!isDragging) return;
        e.preventDefault();
        setPanOffset({
            x: dragStartRef.current.panX + (e.clientX - dragStartRef.current.x),
            y: dragStartRef.current.panY + (e.clientY - dragStartRef.current.y),
        });
    };

    const handlePointerUp = (e: ReactPointerEvent) => {
        setIsDragging(false);
        e.currentTarget.releasePointerCapture(e.pointerId);
    };

    return (
        <div className="fixed inset-0 z-[2000] flex items-center justify-center bg-black/80 backdrop-blur-sm" data-canvas-no-zoom={isPanorama ? "" : undefined} onClick={onClose}>
            {hasPrev || hasNext ? (
                <>
                    <button
                        type="button"
                        disabled={!hasPrev}
                        onClick={(e) => { e.stopPropagation(); onPrev?.(); }}
                        onPointerDown={(e) => e.stopPropagation()}
                        className="absolute left-4 top-1/2 z-[2010] -translate-y-1/2 flex size-10 items-center justify-center rounded-full border border-white/10 bg-white/5 text-white transition-all hover:bg-white/10 hover:scale-105 active:scale-95 disabled:opacity-20 disabled:cursor-not-allowed"
                    >
                        <ChevronLeft className="size-6" />
                    </button>
                    <button
                        type="button"
                        disabled={!hasNext}
                        onClick={(e) => { e.stopPropagation(); onNext?.(); }}
                        onPointerDown={(e) => e.stopPropagation()}
                        className="absolute right-4 top-1/2 z-[2010] -translate-y-1/2 flex size-10 items-center justify-center rounded-full border border-white/10 bg-white/5 text-white transition-all hover:bg-white/10 hover:scale-105 active:scale-95 disabled:opacity-20 disabled:cursor-not-allowed"
                    >
                        <ChevronRight className="size-6" />
                    </button>
                </>
            ) : null}
            {isPanorama ? (
                <div className="h-[85vh] w-[85vw] supports-[height:round(1px,1px)]:h-[round(85vh,1px)] supports-[height:round(1px,1px)]:w-[round(85vw,1px)] overflow-hidden rounded-2xl shadow-[0_24px_72px_rgba(0,0,0,0.4)]" onClick={(event) => event.stopPropagation()}>
                    <CanvasPanoramaViewer src={src} alt={alt} proxyGeneratedPanorama={proxyGeneratedPanorama} immersive />
                </div>
            ) : isVideo ? (
                <div
                    ref={videoPlayerRef}
                    className="relative flex max-h-[85vh] max-w-[85vw] items-center justify-center overflow-hidden rounded-2xl bg-black shadow-[0_24px_72px_rgba(0,0,0,0.4)] fullscreen:h-screen fullscreen:w-screen fullscreen:max-h-none fullscreen:max-w-none fullscreen:rounded-none [&:fullscreen>video]:h-screen [&:fullscreen>video]:w-screen [&:fullscreen>video]:max-h-none [&:fullscreen>video]:max-w-none"
                    onClick={(event) => event.stopPropagation()}
                    onKeyDownCapture={(event) => {
                        if (event.code !== "Space") return;
                        event.preventDefault();
                        event.stopPropagation();
                        toggleVideoPlayback();
                    }}
                    data-canvas-no-zoom
                >
                    <video
                        ref={videoRef}
                        src={src}
                        aria-label={alt}
                        tabIndex={-1}
                        playsInline
                        preload="metadata"
                        onLoadStart={() => { setVideoDuration(0); setVideoTime(0); setIsVideoPlaying(false); }}
                        onDurationChange={(event) => setVideoDuration(event.currentTarget.duration)}
                        onTimeUpdate={(event) => setVideoTime(event.currentTarget.currentTime)}
                        onPlay={() => setIsVideoPlaying(true)}
                        onPause={() => setIsVideoPlaying(false)}
                        onVolumeChange={(event) => setVideoVolume(event.currentTarget.muted ? 0 : event.currentTarget.volume)}
                        onDoubleClick={(event) => { event.preventDefault(); event.stopPropagation(); }}
                        className="block max-h-[85vh] max-w-[85vw] object-contain outline-none"
                    />
                    <button type="button" aria-label="关闭预览" onClick={onClose} className="absolute right-4 top-4 z-20 flex size-9 items-center justify-center rounded-lg text-white transition-colors hover:bg-black/25">
                        <X className="size-6" />
                    </button>
                    <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-black/85 via-black/40 to-transparent px-5 pb-3 pt-24">
                        <div className="mb-2 flex justify-between text-xs font-medium tabular-nums text-white">
                            <span>{formatPreviewTime(videoTime)}</span>
                            <span>{formatPreviewTime(videoDuration)}</span>
                        </div>
                        <input
                            type="range"
                            min={0}
                            max={videoDuration || 0}
                            step="0.01"
                            value={Math.min(videoTime, videoDuration || 0)}
                            aria-label="视频进度"
                            onChange={(event) => {
                                const time = Number(event.currentTarget.value);
                                if (videoRef.current) videoRef.current.currentTime = time;
                                setVideoTime(time);
                            }}
                            onPointerUp={() => videoRef.current?.focus({ preventScroll: true })}
                            className="pointer-events-auto block h-1 w-full cursor-pointer appearance-none rounded-full focus-visible:outline-none [&::-moz-range-thumb]:size-3 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-white [&::-webkit-slider-thumb]:size-3 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-white"
                            style={{ background: `linear-gradient(to right, #67e8f9 ${videoDuration ? Math.min(videoTime / videoDuration, 1) * 100 : 0}%, rgba(255,255,255,0.35) 0)` }}
                        />
                        <div className="pointer-events-auto mt-2 flex items-center justify-between">
                            <div className="flex items-center gap-1">
                                <button type="button" aria-label={isVideoPlaying ? "暂停" : "播放"} onPointerDown={(event) => event.preventDefault()} onClick={toggleVideoPlayback} className={VIDEO_PREVIEW_CONTROL_CLASS}>
                                    {isVideoPlaying ? <Pause className="size-5" /> : <Play className="size-5" />}
                                </button>
                                <div className="group/volume flex items-center">
                                    <button type="button" aria-label={videoVolume === 0 ? "恢复声音" : "静音"} onPointerDown={(event) => event.preventDefault()} onClick={() => { if (videoRef.current) videoRef.current.muted = !videoRef.current.muted; }} className={VIDEO_PREVIEW_CONTROL_CLASS}>
                                        {videoVolume === 0 ? <VolumeX className="size-5" /> : <Volume2 className="size-5" />}
                                    </button>
                                    <input type="range" min={0} max={1} step="0.01" value={videoVolume} aria-label="音量" onChange={(event) => { const volume = Number(event.currentTarget.value); if (!videoRef.current) return; if (volume === 0) videoRef.current.muted = true; else { videoRef.current.volume = volume; videoRef.current.muted = false; } }} onPointerUp={() => videoRef.current?.focus({ preventScroll: true })} className="h-1 w-0 pointer-events-none cursor-pointer appearance-none rounded-full opacity-0 transition-[width,opacity] duration-200 focus-visible:outline-none group-hover/volume:mx-1 group-hover/volume:w-20 group-hover/volume:pointer-events-auto group-hover/volume:opacity-100 [&::-moz-range-thumb]:size-2 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-white [&::-webkit-slider-thumb]:size-2 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-white" style={{ background: `linear-gradient(to right, white ${videoVolume * 100}%, rgba(255,255,255,0.35) 0)` }} />
                                </div>
                            </div>
                            <div className="flex items-center gap-1">
                                <button type="button" aria-label="下载视频" onPointerDown={(event) => event.preventDefault()} onClick={onDownload} className={VIDEO_PREVIEW_CONTROL_CLASS}>
                                    <Download className="size-5" />
                                </button>
                                <button type="button" aria-label="全屏播放" onPointerDown={(event) => event.preventDefault()} onClick={() => { if (document.fullscreenElement) void document.exitFullscreen(); else void videoPlayerRef.current?.requestFullscreen(); }} className={VIDEO_PREVIEW_CONTROL_CLASS}>
                                    <Maximize className="size-5" />
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            ) : (
                <img
                    ref={imgRef}
                    src={src}
                    alt={alt}
                    draggable={false}
                    onPointerDown={handlePointerDown}
                    onPointerMove={handlePointerMove}
                    onPointerUp={handlePointerUp}
                    className={`max-h-[85vh] max-w-[85vw] object-contain rounded-2xl shadow-[0_24px_72px_rgba(0,0,0,0.4)] ${zoom > 1 ? "cursor-grab active:cursor-grabbing" : "cursor-default"}`}
                    onClick={(e) => e.stopPropagation()}
                    onDragStart={(e) => e.preventDefault()}
                    style={{
                        transform: `translate(${panOffset.x}px, ${panOffset.y}px) scale(${zoom})`,
                        transition: isDragging ? "none" : "transform 0.12s cubic-bezier(0.25, 0.46, 0.45, 0.94)",
                    }}
                />
            )}
        </div>
    );
}

function updateGenerationDefaults(type: CanvasNodeType.Image | CanvasNodeType.Video, settings: Pick<CanvasNodeMetadata, "size" | "quality" | "vquality">) {
    useCanvasUiStore.setState((state) => ({
        generationDefaults: { ...state.generationDefaults, [type]: { ...state.generationDefaults[type], ...settings } },
    }));
}

function CanvasTopBar({
    selectedNode,
    onConfigChange,
    title,
    titleDraft,
    isTitleEditing,
    onTitleDraftChange,
    onStartTitleEditing,
    onFinishTitleEditing,
    onCancelTitleEditing,
    canUndo,
    canRedo,
    onHome,
    onProjects,
    onCreateProject,
    onDeleteProject,
    onImportImage,
    onOpenHistory,
    onUndo,
    onRedo,
    assistantCollapsed,
    onExpandAssistant,
}: {
    selectedNode?: CanvasNodeData;
    onConfigChange: (nodeId: string, patch: Partial<CanvasNodeData["metadata"]>) => void;
    title: string;
    titleDraft: string;
    isTitleEditing: boolean;
    onTitleDraftChange: (value: string) => void;
    onStartTitleEditing: () => void;
    onFinishTitleEditing: () => void;
    onCancelTitleEditing: () => void;
    canUndo: boolean;
    canRedo: boolean;
    onHome: () => void;
    onProjects: () => void;
    onCreateProject: () => void;
    onDeleteProject: () => void;
    onImportImage: () => void;
    onOpenHistory: () => void;
    onUndo: () => void;
    onRedo: () => void;
    assistantCollapsed: boolean;
    onExpandAssistant: () => void;
}) {
    const colorTheme = useThemeStore((state) => state.theme);
    const theme = canvasThemes[colorTheme];
    const titleRef = useRef<HTMLDivElement>(null);
    const accountRef = useRef<HTMLDivElement>(null);
    const [shortcutsOpen, setShortcutsOpen] = useState(false);
    const [accountOpen, setAccountOpen] = useState(false);
    const config = useEffectiveConfig();
    const defaults = useCanvasUiStore((state) => state.generationDefaults.image);
    const imageNode = toolbarModelTarget("image", selectedNode);
    const imageConfig = buildGenerationConfig(config, imageNode, "image");
    if (!imageNode) {
        imageConfig.quality = defaults?.quality || config.quality;
        imageConfig.size = defaults?.size || defaultConfig.size;
    }
    if (imageNode ? imageNode.metadata?.workflowRef : config.imageWorkflowRef) imageConfig.model = "";

    useEffect(() => {
        if (!isTitleEditing) return;
        const close = (event: PointerEvent) => {
            if (!titleRef.current?.contains(event.target as Node)) onFinishTitleEditing();
        };
        document.addEventListener("pointerdown", close, true);
        return () => document.removeEventListener("pointerdown", close, true);
    }, [isTitleEditing, onFinishTitleEditing]);

    useEffect(() => {
        if (!accountOpen) return;
        const close = (event: PointerEvent) => {
            if (!accountRef.current?.contains(event.target as Node)) setAccountOpen(false);
        };
        document.addEventListener("pointerdown", close, true);
        return () => document.removeEventListener("pointerdown", close, true);
    }, [accountOpen]);

    return (
        <>
            <div className="@container pointer-events-none absolute left-0 right-0 top-0 z-50 flex h-16 items-center justify-between gap-1 px-2 sm:px-4">
                <div className="pointer-events-auto flex min-w-0 items-center gap-1 @[500px]:gap-3">
                    <Dropdown
                        trigger={["click"]}
                        menu={{
                            items: [
                                { key: "home", icon: <Home className="size-4" />, label: "主页", onClick: onHome },
                                { key: "projects", icon: <Images className="size-4" />, label: "我的画布", onClick: onProjects },
                                { type: "divider" },
                                { key: "new", icon: <Plus className="size-4" />, label: "新建画布", onClick: onCreateProject },
                                { key: "delete", danger: true, icon: <Trash2 className="size-4" />, label: "删除当前画布", onClick: onDeleteProject },
                                { type: "divider" },
                                { key: "history", icon: <History className="size-4" />, label: "历史版本", onClick: onOpenHistory },
                                { key: "import", icon: <Upload className="size-4" />, label: "导入素材", onClick: onImportImage },
                                { type: "divider" },
                                { key: "undo", disabled: !canUndo, icon: <Undo2 className="size-4" />, label: <MenuLabel text="撤销" shortcut="⌘ Z" />, onClick: onUndo },
                                { key: "redo", disabled: !canRedo, icon: <Redo2 className="size-4" />, label: <MenuLabel text="重做" shortcut="⌘ ⇧ Z / ⌘ Y" />, onClick: onRedo },
                            ],
                        }}
                    >
                        <button type="button" className="grid size-7 shrink-0 place-items-center rounded-full transition hover:bg-black/5 dark:hover:bg-white/10 @[500px]:size-9 @max-[180px]:hidden" style={{ color: theme.node.text }} aria-label="打开画布菜单">
                            <Menu className="size-5" />
                        </button>
                    </Dropdown>

                    <div ref={titleRef} className="hidden min-w-0 items-center gap-2 @[500px]:flex">
                        {isTitleEditing ? (
                            <input
                                autoFocus
                                value={titleDraft}
                                onChange={(event) => onTitleDraftChange(event.target.value)}
                                onBlur={onFinishTitleEditing}
                                onKeyDown={(event) => {
                                    if (event.key === "Enter") onFinishTitleEditing();
                                    if (event.key === "Escape") onCancelTitleEditing();
                                }}
                                className="max-w-[280px] bg-transparent p-0 text-left text-lg font-semibold tracking-normal outline-none"
                                style={{ color: theme.node.text }}
                            />
                        ) : (
                            <button
                                type="button"
                                className="max-w-[280px] truncate border-b border-dashed border-transparent text-left text-lg font-semibold tracking-normal transition hover:border-current"
                                onDoubleClick={onStartTitleEditing}
                                title="双击修改画布名称"
                            >
                                {title}
                            </button>
                        )}
                    </div>
                </div>

                <div className="pointer-events-auto flex min-w-0 items-center gap-1 @max-[380px]:overflow-x-auto @max-[380px]:[scrollbar-width:none] @max-[560px]:[&>button]:min-w-7 @max-[560px]:[&>button]:px-1.5">
                    <CanvasImageSettingsPopover
                        key={imageNode?.id || "default"}
                        toolbarScope={imageNode ? "当前节点" : "新建图片"}
                        placement="bottomLeft"
                        config={imageConfig}
                        showSize={!isPanoramaNodeType(imageNode?.type)}
                        onConfigChange={(key, value) => {
                            if (imageNode) onConfigChange(imageNode.id, key === "count" ? { count: Number(value) } : { [key]: value });
                            else if (key === "count") useConfigStore.getState().updateConfig("canvasImageCount", value);
                            else updateGenerationDefaults(CanvasNodeType.Image, { [key]: value });
                        }}
                    />
                    {(["image", "video", "text"] as const).map((mode) => {
                        const node = toolbarModelTarget(mode, selectedNode);
                        return <CanvasModelPicker key={`${mode}:${node?.id || "default"}`} toolbar mode={mode} node={node} onConfigChange={onConfigChange} />;
                    })}
                    <UserStatusActions
                        variant="canvas"
                        showVersionAndGitHub={false}
                        accountOpen={accountOpen}
                        onAccountOpenChange={setAccountOpen}
                        accountRef={accountRef}
                        getPopupContainer={(node) => node.parentElement || document.body}
                        onOpenShortcuts={() => {
                            setShortcutsOpen(true);
                            setAccountOpen(false);
                        }}
                    />
                    {assistantCollapsed ? (
                        <>
                            <span className="h-6 w-px" style={{ background: theme.toolbar.border }} />
                            <Button
                                type="text"
                                aria-label="Agent"
                                className="canvas-agent-entry !h-10 !rounded-xl !px-3 !font-medium @max-[500px]:!size-8 @max-[500px]:!p-0 @max-[500px]:!gap-0"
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
                                onClick={onExpandAssistant}
                            >
                                <span className="hidden @[500px]:inline">Agent</span>
                            </Button>
                        </>
                    ) : null}
                </div>
            </div>
            <Modal title="快捷键" open={shortcutsOpen} onCancel={() => setShortcutsOpen(false)} footer={null} centered>
                <div className="space-y-2 border-t pt-4 text-sm" style={{ borderColor: theme.node.stroke }}>
                    <Shortcut keys={["Space", "拖动"]} value="临时反转选择/移动工具" />
                    <Shortcut keys={["滚轮"]} value="缩放画布" />
                    <Shortcut keys={["拖动"]} value="使用当前工具操作画布" />
                    <Shortcut keys={["Shift / Ctrl / Cmd", "点击"]} value="追加选择节点" />
                    <Shortcut keys={["Ctrl / Cmd", "G"]} value="创建组" />
                    <Shortcut keys={["Ctrl / Cmd", "C / V"]} value="复制 / 粘贴节点，或粘贴剪切板文本/图片" />
                    <Shortcut keys={["Ctrl / Cmd", "Z"]} value="撤销" />
                    <Shortcut keys={["Ctrl / Cmd", "Shift", "Z"]} value="重做" />
                    <Shortcut keys={["Delete / Backspace"]} value="删除选中" />
                    <Shortcut keys={["Esc"]} value="取消选择并关闭浮层" />
                    <Shortcut keys={["拖入图片/视频/音频"]} value="上传到画布" />
                </div>
            </Modal>
        </>
    );
}

function MenuLabel({ text, shortcut }: { text: string; shortcut: string }) {
    return (
        <span className="flex min-w-36 items-center justify-between gap-8">
            <span>{text}</span>
            <span className="text-xs opacity-45">{shortcut}</span>
        </span>
    );
}

function Shortcut({ keys, value }: { keys: string[]; value: string }) {
    return (
        <div className="grid grid-cols-[minmax(0,1fr)_120px] items-center gap-6 rounded-lg px-1 py-1.5">
            <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                {keys.map((key, index) => (
                    <span key={`${key}-${index}`} className="flex items-center gap-1.5">
                        {index ? <span className="text-xs opacity-35">+</span> : null}
                        <kbd
                            className="min-w-9 rounded-md border px-2.5 py-1.5 text-center text-xs font-medium leading-none shadow-[inset_0_-1px_0_rgba(0,0,0,.08),0_1px_2px_rgba(0,0,0,.06)]"
                            style={{ borderColor: "rgba(120,113,108,.28)", background: "linear-gradient(#fff, rgba(245,245,244,.92))", color: "rgb(68,64,60)" }}
                        >
                            {key}
                        </kbd>
                    </span>
                ))}
            </span>
            <span className="text-right text-sm opacity-55">{value}</span>
        </div>
    );
}

function audioExtension(mimeType?: string) {
    if (mimeType?.includes("wav")) return "wav";
    if (mimeType?.includes("opus")) return "opus";
    if (mimeType?.includes("aac")) return "aac";
    if (mimeType?.includes("flac")) return "flac";
    if (mimeType?.includes("pcm")) return "pcm";
    return "mp3";
}

function imageMetadata(image: UploadedImage): CanvasNodeMetadata {
    return { content: image.url, storageKey: image.storageKey, status: "success", naturalWidth: image.width, naturalHeight: image.height, bytes: image.bytes, mimeType: image.mimeType };
}

function videoMetadata(video: UploadedFile): CanvasNodeMetadata {
    return { content: video.url, storageKey: video.storageKey, status: "success", naturalWidth: video.width, naturalHeight: video.height, bytes: video.bytes, mimeType: video.mimeType || "video/mp4", durationMs: video.durationMs };
}

function buildImportedVideoNode(video: UploadedFile, title: string, center: Position): CanvasNodeData {
    const size = fitNodeSize(video.width || 1280, video.height || 720, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
    return {
        id: `video-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        type: CanvasNodeType.Video,
        title,
        position: { x: center.x - size.width / 2, y: center.y - size.height / 2 },
        width: size.width,
        height: size.height,
        metadata: videoMetadata(video),
    };
}

function getNextDirectorOutputY(
    director: CanvasNodeData,
    nodes: CanvasNodeData[],
    connections: CanvasConnection[],
) {
    return connections.reduce((y, connection) => {
        if (connection.fromNodeId !== director.id) return y;
        const output = nodes.find((node) => node.id === connection.toNodeId);
        return output?.type === CanvasNodeType.Image || output?.type === CanvasNodeType.Video
            ? Math.max(y, output.position.y + output.height + 36)
            : y;
    }, director.position.y);
}

function audioMetadata(audio: UploadedFile): CanvasNodeMetadata {
    return { content: audio.url, storageKey: audio.storageKey, status: "success", bytes: audio.bytes, mimeType: audio.mimeType || "audio/mpeg", durationMs: audio.durationMs };
}

function buildImageGenerationMetadata(type: CanvasImageGenerationType, config: AiConfig, count: number, references: ReferenceImage[], feature?: string): CanvasNodeMetadata {
    return {
        ...clearedImageOrigin,
        generationType: type,
        maskStorageKey: feature === "局部编辑" ? references[0]?.maskStorageKey : undefined,
        ...(feature ? { feature } : {}),
        model: config.model,
        channelId: config.imageChannelId || config.activeChannelId,
        size: config.size,
        quality: config.quality,
        imageOutputFormat: config.imageOutputFormat || "",
        count,
        references: references.map(referenceUrl).filter((url): url is string => Boolean(url)),
    };
}

function buildAudioGenerationMetadata(config: AiConfig, sourceMetadata?: CanvasNodeMetadata): CanvasNodeMetadata {
    return {
        model: config.model,
        channelId: config.audioChannelId || config.activeChannelId,
        audioVoice: config.audioVoice,
        audioFormat: config.audioFormat,
        audioSpeed: config.audioSpeed,
        audioInstructions: config.audioInstructions,
        grokTtsVoice: config.grokTtsVoice,
        grokTtsLanguage: config.grokTtsLanguage,
        grokTtsFormat: config.grokTtsFormat,
        grokTtsSpeed: config.grokTtsSpeed,
        glmTtsVoice: config.glmTtsVoice,
        glmTtsFormat: config.glmTtsFormat,
        glmTtsSpeed: config.glmTtsSpeed,
        mimoTtsVoice: config.mimoTtsVoice,
        mimoTtsFormat: config.mimoTtsFormat,
        mimoVoiceDesignPrompt: config.mimoVoiceDesignPrompt,
        geminiTtsVoice: config.geminiTtsVoice,
        ...(isMiniMaxTtsConfig(config, config.model) ? {
            miniMaxTtsVoice: config.miniMaxTtsVoice,
            miniMaxTtsFormat: config.miniMaxTtsFormat,
            miniMaxTtsSpeed: config.miniMaxTtsSpeed,
        } : {}),
        ...(isUCloudAudioConfig(config, config.model) ? {
            ucloudTtsVoice: config.ucloudTtsVoice,
            ucloudTtsLanguage: config.ucloudTtsLanguage,
            ucloudTtsSpeed: config.ucloudTtsSpeed,
        } : {}),
        mimoVoiceCloneAudioNodeId: sourceMetadata?.mimoVoiceCloneAudioNodeId,
        referenceAudioNodeId: sourceMetadata?.referenceAudioNodeId,
    };
}

function selectAudioReference(config: AiConfig, metadata: CanvasNodeMetadata | undefined, references: ReferenceAudio[]) {
    const model = config.model || config.audioModel;
    const autodl = isAutoDLConfig(config, model);
    const ucloud = isUCloudAudioConfig(config, model);
    if (!autodl && !ucloud && !isMimoVoiceCloneModel(model)) return undefined;
    const selectedId = autodl || ucloud ? metadata?.referenceAudioNodeId : metadata?.mimoVoiceCloneAudioNodeId;
    if (ucloud && selectedId === "") return undefined;
    if (selectedId) {
        const selected = references.find((item) => item.id === selectedId);
        if (selected) return selected;
    }
    if (references.length === 1) return references[0];
    if (ucloud) return undefined;
    if (!references.length) throw new Error("请连接参考音频节点");
    throw new Error("已连接多个音频节点，请在音频设置中选择参考音频");
}

function referenceUrl(image: ReferenceImage) {
    return image.storageKey || image.url || (!image.dataUrl.startsWith("data:") ? image.dataUrl : undefined);
}

// base64 的参考图不会进节点参数（见 referenceUrl）：先转存拿到 storageKey，重试时才找得回同一张图；转存失败就原样使用。
async function storeDataUrlReference(image: ReferenceImage): Promise<ReferenceImage> {
    if (image.storageKey || image.url || !image.dataUrl.startsWith("data:")) return image;
    const stored = await uploadImage(image.dataUrl).catch(() => null);
    return stored ? { ...image, dataUrl: stored.url, storageKey: stored.storageKey } : image;
}

function withCanvasVideoAdvancedConfig(config: AiConfig, context: Pick<NodeGenerationContext, "videoMultiPrompt" | "videoElementList">): AiConfig {
    const kieKlingV3 = isKIEKlingV3Config(config, config.model || config.videoModel);
    const kieKlingOmni = kieKlingOmniVariant(config, config.model || config.videoModel);
    return {
        ...config,
        videoNegativePrompt: kieKlingV3 ? "" : config.videoNegativePrompt,
        videoMultiShot: kieKlingOmni === "transformation" ? "false" : config.videoMultiShot,
        videoShotType: kieKlingV3 && !kieKlingOmni ? "intelligence" : config.videoShotType,
        videoMultiPrompt: context.videoMultiPrompt.length ? context.videoMultiPrompt : config.videoMultiPrompt,
        videoElementList: context.videoElementList.length ? context.videoElementList : config.videoElementList,
    };
}

function generationReferenceUrls(context: { referenceImages: ReferenceImage[]; firstFrame?: ReferenceImage | null; lastFrame?: ReferenceImage | null; referenceVideos: Array<{ storageKey?: string; url?: string }>; referenceAudios?: Array<{ storageKey?: string; url?: string }> }) {
    return [
        context.firstFrame ? referenceUrl(context.firstFrame) : null,
        context.lastFrame ? referenceUrl(context.lastFrame) : null,
        ...context.referenceImages.map(referenceUrl).filter((url): url is string => Boolean(url)),
        ...context.referenceVideos.map((video) => video.storageKey || video.url).filter((url): url is string => Boolean(url)),
        ...(context.referenceAudios || []).map((audio) => audio.storageKey || audio.url).filter((url): url is string => Boolean(url)),
    ].filter((url): url is string => Boolean(url));
}

async function resolveMetadataReferences(metadata: CanvasNodeMetadata) {
    if (metadata.generationType !== "edit") return [];
    if (!metadata.references?.length) return null;
    const references = await Promise.all(
        metadata.references.map(async (url, index) => {
            const storageKey = url.startsWith("image:") || url.startsWith("server:") ? url : undefined;
            const dataUrl = storageKey ? await resolveImageUrl(storageKey) : url;
            return dataUrl ? { id: String(index), name: "reference-" + index + ".png", type: "image/png", dataUrl, storageKey, maskStorageKey: metadata.maskStorageKey } : null;
        }),
    );
    return references.every(Boolean) ? (references as ReferenceImage[]) : null;
}

async function hydrateCanvasImages(nodes: CanvasNodeData[], projectId: string, onStoredContent?: (nodeId: string, content: string, hydrated: CanvasNodeMetadata | undefined, start: () => Promise<UploadedImage>) => void) {
    // 原图和图层组引用同一个本地图片键。新设备没有这份 IndexedDB 时，从所属画布的任务取一次原图。
    const originals = new Map<string, Promise<string>>();
    for (const node of nodes) {
        const meta = node.metadata;
        const key = meta?.storageKey;
        // 失败任务也在服务器保存了原图，此时还没有 imageTaskResultId。
        const taskId = meta?.imageTaskResultId || meta?.imageTaskId;
        if (meta?.model !== DESKTOP_LAYERS || !taskId || !key?.startsWith("image:") || originals.has(key)) continue;
        // 服务端恢复出的 data URL 转存原 storageKey 并改用本地 blob 地址，避免大段 base64 随 content 落进项目 JSON。
        originals.set(key, resolveImageUrl(key)
            .then((url) => url || desktopOriginal(taskId, projectId, node.id))
            .then(async (url) => {
                if (!url.startsWith("data:image/")) return url;
                const blob = await (await fetch(url)).blob();
                return setImageBlob(key, blob);
            }));
    }
    return Promise.all(
        nodes.map(async (node) => {
            const original = originals.get(node.metadata?.storageKey || "");
            if (original) {
                try {
                    const url = await original;
                    node = { ...node, metadata: { ...node.metadata, content: url, ...(node.metadata?.status === "success" ? { errorDetails: undefined } : {}) } };
                } catch (error) {
                    // 不给本身正常显示的原图节点写拆层恢复错误，避免污染其状态与后续重试判断。
                    if (node.metadata?.status !== "success") node = { ...node, metadata: { ...node.metadata, errorDetails: error instanceof Error ? error.message : "读取原图失败" } };
                }
            }
            const content = node.metadata?.content;
            if ((node.type === CanvasNodeType.Video || node.type === CanvasNodeType.Audio) && node.metadata?.storageKey) return { ...node, metadata: { ...node.metadata, content: await resolveMediaUrl(node.metadata.storageKey, content) } };
            if (!isCanvasImageNodeType(node.type)) return node;
            // 桌面拆层由画布服务器保存。旧画布中的 blob 地址只在原浏览器有效，按层 ID 恢复以保留排序和偏移。
            const meta = node.metadata;
            if (meta?.model === DESKTOP_LAYERS && meta.imageTaskResultId && meta.layers?.length) {
                // 图层已在本机 IndexedDB 时直接按 storageKey 恢复；本地缺失（如跨设备）再从任务转存到本地。
                const localLayers = await Promise.all(meta.layers.map(async (layer) => {
                    const url = layer.storageKey ? await resolveImageUrl(layer.storageKey, "") : "";
                    return url ? { ...layer, content: url } : null;
                }));
                const resolvedLayers = localLayers.filter((layer): layer is NonNullable<typeof layer> => Boolean(layer));
                if (resolvedLayers.length === meta.layers.length) return { ...node, metadata: { ...meta, layers: resolvedLayers, errorDetails: undefined } };
                try {
                    const task = await pollCanvasImageTaskStatus(meta.imageTaskResultId, AbortSignal.timeout(60000));
                    const urls = canvasImageTaskURLs(task);
                    if (task.id !== meta.imageTaskResultId || task.node_id !== node.id || task.source_id !== projectId || task.model !== DESKTOP_LAYERS || task.status !== "completed" || urls.length < 2 || urls.length > 6 || urls.length !== task.imageStorage?.length || !task.imageStorage.every(Boolean) || new Set(meta.layers.map(layer => layer.id)).size !== meta.layers.length) throw new Error("拆层任务不匹配");
                    const layers = meta.layers.map(layer => {
                        const index = Number(/^layer-([0-5])$/.exec(layer.id)?.[1]);
                        const image = task.imageStorage?.[index];
                        if (!image || image.url !== urls[index]) throw new Error("拆层图层编号不匹配");
                        return { ...layer, content: image.url, storageKey: image.storageKey };
                    });
                    return { ...node, metadata: { ...meta, layers, errorDetails: undefined } };
                } catch (error) {
                    return { ...node, metadata: { ...meta, status: NODE_STATUS_ERROR, errorDetails: error instanceof Error ? error.message : "读取图层失败" } };
                }
            }
            // 图层组的每一层和主图一样处理：按 storageKey 换成可用地址，base64 转存到本地，避免项目 JSON 越来越大
            const layers =
                node.metadata?.layers &&
                (await Promise.all(
                    node.metadata.layers.map((layer) =>
                        layer.storageKey
                            ? resolveImageUrl(layer.storageKey, layer.content).then((url) => ({ ...layer, content: url }))
                            : layer.content.startsWith("data:image/")
                              ? uploadImage(layer.content, { localOnly: true }).then((stored) => ({ ...layer, ...imageMetadata(stored) }))
                              : layer,
                    ),
                ));
            const hydrated = layers ? { ...node.metadata, layers } : node.metadata;
            if (!content && !node.metadata?.storageKey) return layers ? { ...node, metadata: hydrated } : node;
            if (node.metadata?.storageKey) return { ...node, metadata: { ...hydrated, content: await resolveImageUrl(node.metadata.storageKey, content) } };
            if (!content || !content.startsWith("data:image/")) return layers ? { ...node, metadata: hydrated } : node;
            if (!onStoredContent) return { ...node, metadata: { ...hydrated, ...imageMetadata(await uploadImage(content, { localOnly: true })) } };
            onStoredContent(node.id, content, hydrated, () => uploadImage(content, { localOnly: true }));
            return layers ? { ...node, metadata: hydrated } : node;
        }),
    );
}

function syncAssistantReferences(sessions: CanvasAssistantSession[], nodes: CanvasNodeData[], restoreInterrupted = false, previousNode?: CanvasNodeData) {
    const nodeById = new Map(nodes.map((node) => [node.id, node]));
    return sessions.map((session) => ({
        ...session,
        messages: session.messages.map((message) => {
            const interrupted = restoreInterrupted && (message.status === "thinking" || message.status === "running");
            return {
                ...message,
                text: interrupted && !message.text ? "上次 Agent 执行因页面关闭而中断；已提交的媒体任务会继续恢复，你可以让我从当前画布继续。" : message.text,
                status: interrupted ? ("waiting" as const) : message.status,
                activity: interrupted ? undefined : message.activity,
                references: message.references?.map((reference) => {
                    const node = nodeById.get(reference.id);
                    const content = node && (!previousNode || (reference.dataUrl === previousNode.metadata?.content && reference.storageKey === previousNode.metadata?.storageKey)) && assistantReferenceContentFromNode(node);
                    return content ? { ...reference, ...content } : reference;
                }),
            };
        }),
    }));
}

function getGenerationCount(count: string) {
    return Math.max(1, Math.min(15, Math.floor(Math.abs(Number(count)) || 1)));
}

function applyBatchPrimary(node: CanvasNodeData, child: CanvasNodeData): CanvasNodeData {
    return {
        ...node,
        width: child.width,
        height: child.height,
        metadata: {
            ...node.metadata,
            content: child.metadata?.content,
            storageKey: child.metadata?.storageKey,
            bytes: child.metadata?.bytes,
            mimeType: child.metadata?.mimeType,
            primaryImageId: child.id,
            status: (node.type === CanvasNodeType.Image && !node.metadata?.clientTaskId) || node.metadata?.status === "stopping" || node.metadata?.status === "stopped" ? child.metadata?.status : node.metadata?.status,
            imageTaskId: node.type === CanvasNodeType.Image && !node.metadata?.clientTaskId ? child.metadata?.imageTaskId : node.metadata?.imageTaskId,
            naturalWidth: child.metadata?.naturalWidth,
            naturalHeight: child.metadata?.naturalHeight,
            freeResize: child.metadata?.freeResize,
            panoramaProjection: child.metadata?.panoramaProjection,
        },
    };
}

function applyNodeConfigPatch(node: CanvasNodeData, patch: Partial<CanvasNodeData["metadata"]>) {
    const safePatch = patch || {};
    const isPanorama = isPanoramaNodeType(node.type);
    const next = { ...node, metadata: { ...node.metadata, ...safePatch, ...(isPanorama ? { size: PANORAMA_IMAGE_SIZE } : {}) } };
    const mediaSide = Math.max(node.width, node.height);
    const spec = isPanorama ? NODE_DEFAULT_SIZE[CanvasNodeType.Panorama] : node.type === CanvasNodeType.Image || node.type === CanvasNodeType.Video ? { width: mediaSide, height: mediaSide } : NODE_DEFAULT_SIZE[CanvasNodeType.Image];
    const size = !isPanorama && typeof safePatch.size === "string" && !node.metadata?.content ? nodeSizeFromRatio(safePatch.size, spec.width, spec.height) : null;
    return size && (isCanvasImageNodeType(node.type) || node.type === CanvasNodeType.Video) ? { ...next, ...size, position: { x: node.position.x + node.width / 2 - size.width / 2, y: node.position.y + node.height / 2 - size.height / 2 } } : next;
}

function getConnectionTargetAnchor(node: CanvasNodeData, current: ConnectionHandle) {
    return {
        x: current.handleType === "source" ? node.position.x : node.position.x + node.width,
        y: node.position.y + node.height / 2,
    };
}

function normalizeConnection(firstNodeId: string, secondNodeId: string, nodes: CanvasNodeData[], firstHandleType: "source" | "target") {
    const first = nodes.find((node) => node.id === firstNodeId);
    const second = nodes.find((node) => node.id === secondNodeId);
    if (!first || !second || first.id === second.id) return null;
    // 连线方向始终与起拉端口一致，配置节点只接收输入。
    const reverse = firstHandleType === "target";
    const source = reverse ? second : first;
    const target = reverse ? first : second;
    return canvasConnectionTypeError(source, target) ? null : { fromNodeId: source.id, toNodeId: target.id };
}

function getInputSummary(inputs: NodeGenerationInput[]) {
    return {
        textCount: inputs.filter((input) => input.type === "text").length,
        imageCount: inputs.filter((input) => input.type === "image").length,
        videoCount: inputs.filter((input) => input.type === "video").length,
        audioCount: inputs.filter((input) => input.type === "audio").length,
    };
}

function fitCanvasMediaNode(node: CanvasNodeData, size: CanvasTaskMediaSize["mediaSize"]) {
    if (!size || node.metadata?.content !== size.content || (node.type !== CanvasNodeType.Image && node.type !== CanvasNodeType.Video) || node.metadata.isBatchRoot || node.metadata.batchRootId) return node;
    const frame = node.metadata.freeResize || Math.abs(node.width / node.height - size.width / size.height) < 1e-6 ? node : fitNodeSize(size.width, size.height, node.width, node.height);
    if (node.width === frame.width && node.height === frame.height && node.metadata.naturalWidth === size.width && node.metadata.naturalHeight === size.height) return node;
    return { ...node, width: frame.width, height: frame.height, metadata: { ...node.metadata, naturalWidth: size.width, naturalHeight: size.height } };
}

function canvasTaskMediaURL(task: CanvasImageTask | CanvasAudioTask | VideoResponse) {
    if ("video_url" in task) return task.video_url || task.url;
    if ("image_url" in task || "image_urls" in task) return canvasImageTaskURLs(task)[0];
    return task.url;
}

function canvasTaskProgress(task: CanvasImageTask | CanvasAudioTask | VideoResponse, previousProgress?: number) {
    const queued = task.status === "queued";
    return {
        queued: queued || undefined,
        queuePosition: queued ? task.queuePosition : undefined,
        progress: typeof task.progress === "number" && Number.isFinite(task.progress) ? Math.max(0, Math.min(100, task.progress)) : previousProgress,
        progressNote: "progressNote" in task ? task.progressNote || undefined : undefined,
    };
}

function applyCanvasVideoTaskUpdate(nodes: CanvasNodeData[], nodeId: string, task: VideoResponse & CanvasTaskMediaSize, config: AiConfig, startedAt: number, fallbackSize: { width: number; height: number }, clientTaskId?: string) {
    const target = nodes.find((node) => node.id === nodeId);
    if (!target || target.metadata?.status === "stopped" || (target.metadata?.status === "stopping" && !canvasVideoTaskCompleted(task)) || (clientTaskId && target.metadata?.clientTaskId !== clientTaskId)) return nodes;
    return nodes.map((node) => {
        if (node.id !== nodeId) return node;
        const url = task.video_url || task.url || "";
        const completed = canvasVideoTaskCompleted(task);
        const failed = canvasVideoTaskFailed(task) || (completed && !url);
        const taskStartedAt = parseCanvasVideoTaskTime(task.started_at ?? task.startedAt ?? task.created_at ?? task.createdAt) || startedAt;
        const modelId = modelKey(task.model || config.model);
        const draft = !node.metadata?.workflowRef && (task.draft ?? (node.metadata?.videoDraft === true && (modelId === "apimart-zoe" || modelId.includes("seedance-2-5") || modelId.includes("seedance2-5") || modelId.includes("sd2-5"))));
        const metadata: CanvasNodeMetadata = {
            ...node.metadata,
            status: failed ? NODE_STATUS_ERROR : completed ? NODE_STATUS_SUCCESS : NODE_STATUS_LOADING,
            errorDetails: failed ? task.error?.message || (completed ? "视频生成完成但没有返回视频地址" : "视频生成失败") : undefined,
            model: task.model || config.model,
            size: task.size || node.metadata?.size || config.size,
            seconds: task.seconds || node.metadata?.seconds || config.videoSeconds,
            vquality: node.metadata?.vquality || config.vquality,
            mode: node.metadata?.mode || config.videoMode,
            negativePrompt: node.metadata?.negativePrompt || config.videoNegativePrompt,
            generateAudio: node.metadata?.generateAudio || config.videoGenerateAudio,
            characterOrientation: node.metadata?.characterOrientation || config.videoCharacterOrientation,
            watermark: node.metadata?.watermark || config.videoWatermark,
            startedAt: taskStartedAt,
            durationMs: Date.now() - taskStartedAt,
            ...canvasTaskProgress(task, node.metadata?.progress),
            videoTaskId: task.task_id || task.id || node.metadata?.videoTaskId,
            videoDraft: draft,
            videoDraftTaskId: task.draft_task_id || (draft && !task.parameter_translation ? task.task_id || task.id : undefined) || node.metadata?.videoDraftTaskId,
            videoTaskVideoId: task.video_id || node.metadata?.videoTaskVideoId,
            videoTaskTranslation: task.translationSnapshot,
        };
        if (!completed || !url) return { ...node, metadata };
        const taskSize = task.mediaSize?.content === url ? task.mediaSize : parseCanvasVideoTaskSize(task.size, fallbackSize);
        const videoSize = fitNodeSize(taskSize.width, taskSize.height, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
        return {
            ...node,
            width: videoSize.width,
            height: videoSize.height,
            position: { x: node.position.x + node.width / 2 - videoSize.width / 2, y: node.position.y + node.height / 2 - videoSize.height / 2 },
            metadata: {
                ...metadata,
                content: url,
                storageKey: task.storageKey || "",
                status: NODE_STATUS_SUCCESS,
                naturalWidth: taskSize.width,
                naturalHeight: taskSize.height,
                bytes: 0,
                mimeType: "video/mp4",
                progress: 100,
            },
        };
    });
}

function canvasImageTaskURLs(task: CanvasImageTask) {
    return [...new Set([...(task.image_urls || []), task.image_url || task.url || ""].map((url) => url.trim()).filter(Boolean))];
}

function canvasImageTaskChildIds(nodeId: string, task: CanvasImageTask) {
    return canvasImageTaskURLs(task).map((_, index) => `${nodeId}-result-${index}`);
}

function applyCanvasImageTaskUpdate(nodes: CanvasNodeData[], nodeId: string, task: CanvasImageTask & CanvasTaskMediaSize, startedAt: number, fallbackSize: { width: number; height: number }, clientTaskId?: string) {
    const target = nodes.find((node) => node.id === nodeId);
    if (!target || target.metadata?.status === "stopped" || (target.metadata?.status === "stopping" && !canvasTaskCompleted(task.status) && !canvasImageTaskURLs(task).length && task.status.toLowerCase() !== "failed") || (clientTaskId && target.metadata?.clientTaskId !== clientTaskId)) return nodes;
    if (target.metadata?.isBatchRoot && target.metadata.imageTaskId !== task.id) return nodes;
    const urls = canvasImageTaskURLs(task);
    const updated = nodes.map((node) => {
        if (node.id !== nodeId) return node;
        const url = urls[0] || "";
        const completed = canvasTaskCompleted(task.status) || Boolean(url);
        const failed = canvasTaskFailed(task.status) || (completed && !url);
        const taskStartedAt = parseCanvasTaskTime(task.started_at ?? task.startedAt ?? task.created_at ?? task.createdAt) || startedAt;
        const metadata: CanvasNodeMetadata = {
            ...node.metadata,
            status: task.model === DESKTOP_LAYERS && task.status === "cancelled" ? "stopped" : failed ? NODE_STATUS_ERROR : completed ? NODE_STATUS_SUCCESS : NODE_STATUS_LOADING,
            channelId: task.userChannelId || task.channelId || node.metadata?.channelId,
            errorDetails: failed ? task.error?.message || "图片生成失败" : undefined,
            startedAt: taskStartedAt,
            durationMs: Date.now() - taskStartedAt,
            ...canvasTaskProgress(task, node.metadata?.progress),
            imageTaskId: task.id || node.metadata?.imageTaskId,
        };
        if (!completed || !url) return { ...node, metadata };
        const stored = task.imageStorage?.find((image) => image?.url === url);
        const isPanorama = isPanoramaNodeType(node.type);
        const requestedSize = nodeSizeFromRatio(node.metadata?.size || "", fallbackSize.width, fallbackSize.height);
        const mediaSize = !isPanorama && urls.length === 1 && !node.metadata?.isBatchRoot && !node.metadata?.batchRootId && task.mediaSize?.content === url ? task.mediaSize : undefined;
        const naturalWidth = mediaSize?.width || task.width || requestedSize?.width || fallbackSize.width || node.width;
        const naturalHeight = mediaSize?.height || task.height || requestedSize?.height || fallbackSize.height || node.height;
        const imageSize = isPanorama ? PANORAMA_NODE_SIZE : fitNodeSize(naturalWidth, naturalHeight, node.width, node.height);
        return {
            ...node,
            width: imageSize.width,
            height: imageSize.height,
            metadata: {
                ...metadata,
                ...clearedImageOrigin,
                content: url,
                storageKey: task.storageKey || "",
                status: NODE_STATUS_SUCCESS,
                naturalWidth: mediaSize?.width || stored?.width || naturalWidth,
                naturalHeight: mediaSize?.height || stored?.height || naturalHeight,
                bytes: task.bytes || 0,
                mimeType: task.mimeType || stored?.mimeType,
                progress: 100,
                imageTaskResultId: task.id,
                panoramaProjection: isPanorama ? ("equirectangular" as const) : undefined,
            },
        };
    });
    const root = updated.find((node) => node.id === nodeId);
    if (!root) return updated;
    // 拆层结果落为图层组：各层叠放在同一个节点里，不再铺成平铺的批量子节点。只返回一张时按普通图片处理。
    if (urls.length > 1 && root.type === CanvasNodeType.Image && root.metadata?.status === NODE_STATUS_SUCCESS && (target.metadata?.layerDecomposition || isKIESeedreamLayerDecompositionModel(task.model))) {
        const keepSource = Boolean(target.metadata?.content);
        return updated.map((node) =>
            node.id !== nodeId
                ? node
                : {
                      ...node,
                      ...(keepSource ? { width: target.width, height: target.height, position: target.position } : {}),
                      metadata: {
                          ...node.metadata,
                          // 已有原图时保留原图：缩略图、导出和助手上下文继续用它
                          ...(keepSource ? { content: target.metadata?.content, storageKey: target.metadata?.storageKey, mimeType: target.metadata?.mimeType, bytes: target.metadata?.bytes, naturalWidth: target.metadata?.naturalWidth, naturalHeight: target.metadata?.naturalHeight } : {}),
                          layers: buildCanvasNodeLayers(
                              urls.map((url) => {
                                  const stored = task.imageStorage?.find((image) => image?.url === url);
                                  return { content: url, storageKey: stored?.storageKey, width: stored?.width, height: stored?.height };
                              }),
                              task.model === DESKTOP_LAYERS ? task.layerTitles : undefined,
                          ),
                      },
                  },
        );
    }
    const batchRootId = task.source === "workflow" ? root.metadata?.batchRootId : undefined;
    if (batchRootId) {
        const batchRoot = updated.find((node) => node.id === batchRootId);
        if (!batchRoot) return updated;
        const resultPrefix = `${nodeId}-result-`;
        const extraIds = canvasImageTaskChildIds(nodeId, task).slice(1);
        const taskChildIds = [nodeId, ...extraIds];
        const currentChildIds = (batchRoot.metadata?.batchChildIds || []).filter((id) => !id.startsWith(resultPrefix));
        const batchChildIds = currentChildIds.includes(nodeId)
            ? currentChildIds.flatMap((id) => id === nodeId ? taskChildIds : [id])
            : [...currentChildIds, ...taskChildIds];
        const targetNode: CanvasNodeData = {
            ...root,
            metadata: {
                ...root.metadata,
                isBatchRoot: undefined,
                batchChildIds: undefined,
                primaryImageId: undefined,
                imageBatchExpanded: undefined,
                batchRootId,
            },
        };
        const extraNodes = urls.slice(1).map((url, index): CanvasNodeData => {
            const stored = task.imageStorage?.find((image) => image?.url === url);
            const naturalWidth = stored?.width || root.metadata?.naturalWidth || root.width;
            const naturalHeight = stored?.height || root.metadata?.naturalHeight || root.height;
            const imageSize = isPanoramaNodeType(root.type) ? PANORAMA_NODE_SIZE : fitNodeSize(naturalWidth, naturalHeight, NODE_DEFAULT_SIZE[CanvasNodeType.Image].width, NODE_DEFAULT_SIZE[CanvasNodeType.Image].width);
            return {
                ...targetNode,
                id: extraIds[index],
                width: imageSize.width,
                height: imageSize.height,
                metadata: {
                    ...targetNode.metadata,
                    content: url,
                    storageKey: stored?.storageKey || "",
                    mimeType: stored?.mimeType,
                    bytes: stored?.bytes || 0,
                    naturalWidth,
                    naturalHeight,
                    status: NODE_STATUS_SUCCESS,
                    progress: 100,
                    imageTaskId: undefined,
                    imageTaskResultId: task.id,
                },
            };
        });
        const placed = placeImageResults(updated, batchRootId, undefined, extraNodes);
        const flatNodes = updated.flatMap((node): CanvasNodeData[] => {
            if (node.id === nodeId) return [targetNode, ...placed];
            return node.id.startsWith(resultPrefix) ? [] : [node];
        });
        const flatNodeById = new Map(flatNodes.map((node) => [node.id, node]));
        let primaryImageId = batchChildIds.includes(batchRoot.metadata?.primaryImageId || "") ? batchRoot.metadata?.primaryImageId : batchChildIds[0];
        let primaryNode = primaryImageId ? flatNodeById.get(primaryImageId) : undefined;
        if ([NODE_STATUS_ERROR, "stopping", "stopped"].includes(primaryNode?.metadata?.status || "") && !primaryNode?.metadata?.content) {
            const children = batchChildIds.flatMap((id) => {
                const child = flatNodeById.get(id);
                return child ? [child] : [];
            });
            const replacement = children.find((node) => Boolean(node.metadata?.content)) || children.find((node) => node.metadata?.status === NODE_STATUS_LOADING);
            if (replacement) {
                primaryNode = replacement;
                primaryImageId = replacement.id;
            }
        }
        return flatNodes.map((node) => {
            if (node.id !== batchRootId) return node;
            if (node.metadata?.clientTaskId && node.metadata.imageTaskId === node.metadata.clientTaskId && [NODE_STATUS_LOADING, "stopping"].includes(node.metadata.status || "")) return { ...node, metadata: { ...node.metadata, batchChildIds } };
            const primary = primaryNode?.metadata;
            return {
                ...node,
                ...(primaryNode?.metadata?.content ? { width: primaryNode.width, height: primaryNode.height } : {}),
                metadata: {
                    ...node.metadata,
                    isBatchRoot: true,
                    batchChildIds,
                    primaryImageId,
                    imageBatchExpanded: node.metadata?.imageBatchExpanded ?? true,
                    status: primary?.status || node.metadata?.status,
                    errorDetails: primary?.errorDetails,
                    startedAt: primary?.startedAt,
                    durationMs: primary?.durationMs,
                    progress: primary?.progress,
                    queued: primary?.queued,
                    queuePosition: primary?.queuePosition,
                    content: primary?.content,
                    storageKey: primary?.storageKey || "",
                    mimeType: primary?.mimeType,
                    bytes: primary?.bytes || 0,
                    naturalWidth: primary?.naturalWidth,
                    naturalHeight: primary?.naturalHeight,
                    panoramaProjection: primary?.panoramaProjection,
                    imageTaskId: primary?.workflowRef ? undefined : primary?.imageTaskId,
                    workflowRef: primary?.workflowRef,
                    imageTaskResultId: primary?.imageTaskResultId,
                },
            };
        });
    }
    if (urls.length < 2) return updated;
    if (task.source !== "workflow" || !isCanvasImageNodeType(root.type)) return updated;
    const childIds = canvasImageTaskChildIds(nodeId, task);
    const childNodes = urls.map((url, index): CanvasNodeData => {
        const id = childIds[index];
        const stored = task.imageStorage?.find((image) => image?.url === url);
        return {
            ...root,
            id,
            metadata: {
                ...root.metadata,
                content: url,
                status: NODE_STATUS_SUCCESS,
                progress: 100,
                storageKey: stored?.storageKey || "",
                mimeType: stored?.mimeType || (index === 0 ? task.mimeType : undefined),
                bytes: stored?.bytes || 0,
                naturalWidth: stored?.width || root.metadata?.naturalWidth,
                naturalHeight: stored?.height || root.metadata?.naturalHeight,
                imageTaskId: undefined,
                imageTaskResultId: task.id,
                isBatchRoot: undefined,
                batchChildIds: undefined,
                primaryImageId: undefined,
                imageBatchExpanded: undefined,
                batchRootId: nodeId,
            },
        };
    });
    return [
        ...updated.filter((node) => !childIds.includes(node.id)).map((node) => {
            if (node.id === nodeId) return { ...node, metadata: { ...node.metadata, isBatchRoot: true, batchChildIds: childIds, primaryImageId: childIds[0], imageBatchExpanded: true, count: urls.length } };
            if (node.metadata?.batchRootId === nodeId) return { ...node, metadata: { ...node.metadata, batchRootId: undefined } };
            return node;
        }),
        ...placeImageResults(updated, nodeId, undefined, childNodes),
    ];
}

function applyCanvasImageTaskConnections(connections: CanvasConnection[], nodeId: string, task: CanvasImageTask, batchRootId?: string) {
    if (task.source === "workflow" && batchRootId) {
        const resultPrefix = `${nodeId}-result-`;
        const childIds = [nodeId, ...canvasImageTaskChildIds(nodeId, task).slice(1)];
        const childIdSet = new Set(childIds);
        const next = connections.filter((connection) => {
            if (connection.fromNodeId === nodeId && connection.toNodeId.startsWith(resultPrefix)) return false;
            return connection.fromNodeId !== batchRootId || !connection.toNodeId.startsWith(resultPrefix) || childIdSet.has(connection.toNodeId);
        });
        const existing = new Set(next.map((connection) => `${connection.fromNodeId}:${connection.toNodeId}`));
        const added = childIds.filter((childId) => !existing.has(`${batchRootId}:${childId}`)).map((childId) => ({ id: `${batchRootId}-connection-${childId}`, fromNodeId: batchRootId, toNodeId: childId }));
        // 没有变化就返回原数组：轮询每 5 秒调用一次，新数组会被当成一次编辑写进撤销记录。
        return next.length === connections.length && !added.length ? connections : [...next, ...added];
    }
    return connections;
}

function applyCanvasAudioTaskUpdate(nodes: CanvasNodeData[], nodeId: string, task: CanvasAudioTask, startedAt: number, clientTaskId?: string) {
    const target = nodes.find((node) => node.id === nodeId);
    if (!target || target.metadata?.status === "stopped" || (target.metadata?.status === "stopping" && !canvasTaskCompleted(task.status) && !task.audio_url && !task.url) || (clientTaskId && target.metadata?.clientTaskId !== clientTaskId)) return nodes;
    return nodes.map((node) => {
        if (node.id !== nodeId) return node;
        const url = task.audio_url || task.url || "";
        const completed = canvasTaskCompleted(task.status) || Boolean(url);
        const failed = canvasTaskFailed(task.status) || (completed && !url);
        const taskStartedAt = parseCanvasTaskTime(task.started_at ?? task.startedAt ?? task.created_at ?? task.createdAt) || startedAt;
        const metadata: CanvasNodeMetadata = {
            ...node.metadata,
            status: failed ? NODE_STATUS_ERROR : completed ? NODE_STATUS_SUCCESS : NODE_STATUS_LOADING,
            errorDetails: failed ? task.error?.message || "音频生成失败" : undefined,
            startedAt: taskStartedAt,
            durationMs: Date.now() - taskStartedAt,
            ...canvasTaskProgress(task, node.metadata?.progress),
            audioTaskId: task.id || node.metadata?.audioTaskId,
        };
        if (!completed || !url) return { ...node, metadata };
        return {
            ...node,
            metadata: {
                ...metadata,
                content: url,
                storageKey: task.storageKey || "",
                status: NODE_STATUS_SUCCESS,
                bytes: task.bytes || 0,
                mimeType: task.mimeType || "audio/mpeg",
                progress: 100,
                audioTaskResultId: task.id,
            },
        };
    });
}

function canvasVideoTaskFromMetadata(metadata?: CanvasNodeMetadata): VideoResponse {
    return {
        id: canvasVideoTaskId(metadata),
        task_id: metadata?.videoTaskId,
        video_id: metadata?.videoTaskVideoId,
        model: metadata?.model,
        status: metadata?.status,
        progress: metadata?.progress,
        ...(metadata?.videoTaskTranslation ? { parameter_translation: true, translationSnapshot: metadata.videoTaskTranslation } : {}),
    };
}

function canvasVideoTaskId(metadata?: CanvasNodeMetadata) {
    return metadata?.videoTaskVideoId || metadata?.videoTaskId || "";
}

function canvasVideoTaskCompleted(task: VideoResponse) {
    return Boolean(task.video_url || task.url) || ["completed", "complete", "done", "succeeded", "success"].includes((task.status || "").toLowerCase());
}

function canvasVideoTaskFailed(task: VideoResponse) {
    return ["failed", "fail", "error", "cancelled", "canceled"].includes((task.status || "").toLowerCase());
}

function parseCanvasVideoTaskSize(value: unknown, fallback: { width: number; height: number }) {
    const match = typeof value === "string" ? value.match(/^(\d+)x(\d+)$/) : null;
    return { width: match ? Number(match[1]) : fallback.width, height: match ? Number(match[2]) : fallback.height };
}

function parseCanvasVideoTaskTime(value: unknown) {
    return parseCanvasTaskTime(value);
}

function parseCanvasTaskTime(value: unknown) {
    if (typeof value === "number") return value > 100000000000 ? value : value * 1000;
    if (typeof value !== "string" || !value.trim()) return 0;
    const numeric = Number(value);
    if (Number.isFinite(numeric)) return numeric > 100000000000 ? numeric : numeric * 1000;
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
}

function canvasAgentNodeSummary(node: CanvasNodeData) {
    const content = node.metadata?.content || "";
    const isText = node.type === CanvasNodeType.Text;
    return {
        id: node.id,
        type: node.type,
        title: node.title,
        bounds: canvasAgentBounds(node),
        text: isText ? content.slice(0, 4000) : undefined,
        mediaUrl: !isText && content && !content.startsWith("data:") ? content : undefined,
        hasMedia: !isText ? Boolean(content) : undefined,
        status: node.metadata?.status || "idle",
        prompt: node.metadata?.prompt?.slice(0, 4000),
        model: node.metadata?.model,
        size: node.metadata?.size,
        seconds: node.metadata?.seconds,
        generateAudio: node.metadata?.generateAudio,
        taskId: canvasRecoverableTaskId(node) || undefined,
        progress: node.metadata?.progress,
        error: node.metadata?.errorDetails,
        groupId: node.metadata?.groupId,
    };
}

function canvasFlowOrder(nodeIds: string[], connections: CanvasConnection[]) {
    const target = new Set(nodeIds);
    const indegree = new Map(nodeIds.map((id) => [id, 0]));
    const outgoing = new Map<string, string[]>();
    connections.forEach((connection) => {
        if (!target.has(connection.fromNodeId) || !target.has(connection.toNodeId)) return;
        indegree.set(connection.toNodeId, (indegree.get(connection.toNodeId) || 0) + 1);
        outgoing.set(connection.fromNodeId, [...(outgoing.get(connection.fromNodeId) || []), connection.toNodeId]);
    });
    const queue = nodeIds.filter((id) => !indegree.get(id));
    const order: string[] = [];
    while (queue.length) {
        const current = queue.shift()!;
        order.push(current);
        (outgoing.get(current) || []).forEach((next) => {
            indegree.set(next, (indegree.get(next) || 0) - 1);
            if (!indegree.get(next)) queue.push(next);
        });
    }
    return order;
}

async function waitForCanvasNode(nodeId: string, getNode: (id: string) => CanvasNodeData | undefined, signal: AbortSignal): Promise<"success" | "missing" | "error" | "stopped" | "not_submitted" | "timeout"> {
    const startedAt = Date.now();
    while (!signal.aborted) {
        const node = getNode(nodeId);
        if (!node) return "missing";
        if (node.metadata?.status === NODE_STATUS_SUCCESS) return node.metadata.content ? "success" : "error";
        if (node.metadata?.status === NODE_STATUS_ERROR) return "error";
        if (node.metadata?.status === "stopped" || node.metadata?.status === "stopping") return "stopped";
        if (node.metadata?.status === "idle" && Date.now() - startedAt > 5000) return "not_submitted";
        await new Promise<void>((resolve) => setTimeout(resolve, 1500));
    }
    return "timeout";
}

function canvasAgentTaskSummary(node: CanvasNodeData) {
    const content = node.metadata?.content || "";
    return {
        type: node.type,
        status: node.metadata?.status || "idle",
        taskId: canvasRecoverableTaskId(node) || undefined,
        progress: node.metadata?.progress,
        error: node.metadata?.errorDetails,
        mediaUrl: content && !content.startsWith("data:") ? content : undefined,
    };
}

function canvasAgentVideoDurationHint(modelName: string) {
    const key = modelKey(modelName);
    if (isCogVideoX3Model(key)) return { values: [5, 10], range: "仅 5 或 10 秒" };
    if (key.includes("seedance-2-5") || key.includes("seedance2-5")) return { min: 4, max: 30, auto: -1, range: "智能（-1）或 4-30 秒，范围内任意整数秒数均可；videoSeconds 仅为默认值，可由本次 seconds 覆盖" };
    if (key.includes("seedance")) return { values: [-1, 4, 5, 6, 8, 10, 12, 15], range: "智能或 4-15 秒" };
    if (isCanvasAgentKlingV3(key)) return { values: [3, 15], range: "3-15 秒" };
    if (isCanvasAgentKlingV26(key)) return { values: [5, 10], range: "仅 5 或 10 秒" };
    return { values: [6, 10, 12, 16, 20], range: "1-30 秒" };
}

function validateCanvasAgentVideoSeconds(modelName: string, seconds: number) {
    if (!Number.isInteger(seconds)) return "视频总时长必须为整数秒";
    const key = modelKey(modelName);
    if (isCogVideoX3Model(key) && seconds !== 5 && seconds !== 10) return "当前 CogVideoX-3 模型仅支持 5 或 10 秒";
    const seedanceMaxSeconds = (key.includes("seedance-2-5") || key.includes("seedance2-5")) ? 30 : 15;
    if (key.includes("seedance") && seconds !== -1 && (seconds < 4 || seconds > seedanceMaxSeconds)) return `当前 Seedance 模型仅支持智能时长或 4-${seedanceMaxSeconds} 秒`;
    if (isCanvasAgentKlingV3(key) && (seconds < 3 || seconds > 15)) return "当前 Kling 3 模型仅支持 3-15 秒";
    if (isCanvasAgentKlingV26(key) && seconds !== 5 && seconds !== 10) return "当前 Kling 2.6 模型仅支持 5 或 10 秒";
    if (!key.includes("seedance") && !key.includes("kling") && (seconds < 1 || seconds > 30)) return "当前视频模型仅支持 1-30 秒";
    return "";
}

function isCanvasAgentKlingV3(key: string) {
    return key.includes("kling-v3") || key.includes("kling-3-0");
}

function isCanvasAgentKlingV26(key: string) {
    return key.includes("kling-v2-6") || key.includes("kling-2-6");
}

function usesKlingFrameList(config: AiConfig) {
    const omni = kieKlingOmniVariant(config, config.model);
    if (omni) return omni === "image-to-video";
    return isAPIMartKlingV3Config(config, config.model) || isKIEKlingV3Config(config, config.model);
}

function incompatibleVideoFrames(config: AiConfig, metadata?: CanvasNodeMetadata) {
    return Boolean(metadata?.firstFrameNodeId || metadata?.lastFrameNodeId || metadata?.klingImageNodeIds?.length)
        && !usesKlingFrameList(config) && !supportsVideoFrameReferences(config.model, channelProtocolForConfig(config));
}

function buildDesignerImageConfig(config: AiConfig, source: CanvasNodeData) {
    // 继承参考图的尺寸和画质，模型与渠道由设计师当前设置决定。
    const metadata = { ...source.metadata, model: config.imageModel, channelId: config.imageChannelId };
    return buildGenerationConfig(config, { ...source, metadata }, "image");
}

function buildGenerationConfig(config: AiConfig, node: CanvasNodeData | undefined, mode: CanvasNodeGenerationMode): AiConfig {
    return {
        ...canvasModelConfig(config, mode, node?.metadata),
        quality: node?.metadata?.quality || config.quality || defaultConfig.quality,
        size: isPanoramaNodeType(node?.type) ? PANORAMA_IMAGE_SIZE : node?.metadata?.size || (mode === "video" ? config.videoSize || defaultConfig.videoSize : useCanvasUiStore.getState().generationDefaults.image?.size || config.size || defaultConfig.size),
        videoSeconds: node?.metadata?.seconds || config.videoSeconds || defaultConfig.videoSeconds,
        vquality: node?.metadata?.vquality || config.vquality || defaultConfig.vquality,
        videoMode: node?.metadata?.mode || config.videoMode || defaultConfig.videoMode,
        videoNegativePrompt: node?.metadata?.negativePrompt || config.videoNegativePrompt || defaultConfig.videoNegativePrompt,
        videoMultiShot: node?.metadata?.multiShot || config.videoMultiShot || defaultConfig.videoMultiShot,
        videoShotType: node?.metadata?.shotType || config.videoShotType || defaultConfig.videoShotType,
        videoGenerateAudio: node?.metadata?.generateAudio || config.videoGenerateAudio || defaultConfig.videoGenerateAudio,
        videoCharacterOrientation: node?.metadata?.characterOrientation || config.videoCharacterOrientation || defaultConfig.videoCharacterOrientation,
        videoWatermark: node?.metadata?.watermark || config.videoWatermark || defaultConfig.videoWatermark,
        audioVoice: node?.metadata?.audioVoice || config.audioVoice || defaultConfig.audioVoice,
        audioFormat: node?.metadata?.audioFormat || config.audioFormat || defaultConfig.audioFormat,
        audioSpeed: node?.metadata?.audioSpeed || config.audioSpeed || defaultConfig.audioSpeed,
        audioInstructions: node?.metadata?.audioInstructions || config.audioInstructions || defaultConfig.audioInstructions,
        grokTtsVoice: node?.metadata?.grokTtsVoice || config.grokTtsVoice || defaultConfig.grokTtsVoice,
        grokTtsLanguage: node?.metadata?.grokTtsLanguage || config.grokTtsLanguage || defaultConfig.grokTtsLanguage,
        grokTtsFormat: node?.metadata?.grokTtsFormat || config.grokTtsFormat || defaultConfig.grokTtsFormat,
        grokTtsSpeed: node?.metadata?.grokTtsSpeed || config.grokTtsSpeed || defaultConfig.grokTtsSpeed,
        glmTtsVoice: node?.metadata?.glmTtsVoice || config.glmTtsVoice || defaultConfig.glmTtsVoice,
        glmTtsFormat: node?.metadata?.glmTtsFormat || config.glmTtsFormat || defaultConfig.glmTtsFormat,
        glmTtsSpeed: node?.metadata?.glmTtsSpeed || config.glmTtsSpeed || defaultConfig.glmTtsSpeed,
        mimoTtsVoice: node?.metadata?.mimoTtsVoice || config.mimoTtsVoice || defaultConfig.mimoTtsVoice,
        mimoTtsFormat: node?.metadata?.mimoTtsFormat || config.mimoTtsFormat || defaultConfig.mimoTtsFormat,
        mimoVoiceDesignPrompt: node?.metadata?.mimoVoiceDesignPrompt || config.mimoVoiceDesignPrompt || defaultConfig.mimoVoiceDesignPrompt,
        geminiTtsVoice: node?.metadata?.geminiTtsVoice || config.geminiTtsVoice || defaultConfig.geminiTtsVoice,
        miniMaxTtsVoice: node?.metadata?.miniMaxTtsVoice || config.miniMaxTtsVoice || defaultConfig.miniMaxTtsVoice,
        miniMaxTtsFormat: node?.metadata?.miniMaxTtsFormat || config.miniMaxTtsFormat || defaultConfig.miniMaxTtsFormat,
        miniMaxTtsSpeed: node?.metadata?.miniMaxTtsSpeed || config.miniMaxTtsSpeed || defaultConfig.miniMaxTtsSpeed,
        ucloudTtsVoice: node?.metadata?.ucloudTtsVoice || config.ucloudTtsVoice || defaultConfig.ucloudTtsVoice,
        ucloudTtsLanguage: node?.metadata?.ucloudTtsLanguage || config.ucloudTtsLanguage || defaultConfig.ucloudTtsLanguage,
        ucloudTtsSpeed: node?.metadata?.ucloudTtsSpeed || config.ucloudTtsSpeed || defaultConfig.ucloudTtsSpeed,
        count: String(node?.metadata?.count || (mode === "image" ? config.canvasImageCount || config.count : config.count) || defaultConfig.count),
    };
}

function resetInterruptedGeneration(nodes: CanvasNodeData[]) {
    return nodes.map((node) => (node.metadata?.status === "loading" && !canvasRecoverableTaskId(node) ? { ...node, metadata: { ...node.metadata, status: "error" as const, errorDetails: "页面刷新后生成已中断，请重新生成。" } } : node));
}

function canvasRecoverableTaskId(node: CanvasNodeData) {
    if (node.type === CanvasNodeType.Video) return canvasVideoTaskId(node.metadata);
    if (isCanvasImageNodeType(node.type)) return node.metadata?.imageTaskId || "";
    if (node.type === CanvasNodeType.Audio) return node.metadata?.audioTaskId || "";
    return "";
}

function canvasTaskCompleted(status?: string) {
    return ["completed", "complete", "done", "succeeded", "success"].includes((status || "").toLowerCase());
}

function canvasTaskFailed(status?: string) {
    return ["failed", "fail", "error", "cancelled", "canceled"].includes((status || "").toLowerCase());
}

async function submitCanvasWorkflowTask(ref: WorkflowRef, config: AiConfig, mode: "image" | "video" | "audio", prompt: string, images: ReferenceImage[], videos: ReferenceVideo[], audios: ReferenceAudio[], nodeId: string, projectId: string, clientTaskId: string, onServerTask?: () => void, signal?: AbortSignal, mask?: string, fieldValues?: Record<string, unknown>) {
    const token = useUserStore.getState().token;
    if (!token) throw new Error("工作流生成需要先登录");
    const [referenceImages, referenceVideos, referenceAudios] = await Promise.all([
        Promise.all(images.map((image) => workflowMediaSource(image.dataUrl))),
        Promise.all(videos.map((video) => workflowMediaSource(video.url, ref))),
        Promise.all(audios.map((audio) => workflowMediaSource(audio.url))),
    ]);
    if (useUserStore.getState().token !== token) throw new Error("登录状态已变化");
    signal?.throwIfAborted();
    onServerTask?.();
    const task = await submitWorkflowTask(token, {
        ref,
        expectedCapability: mode,
        prompt,
        systemPrompt: config.systemPrompt,
        referenceImages,
        referenceVideos,
        referenceAudios,
        mask,
        fieldValues,
        size: config.size,
        quality: config.quality,
        count: mode === "image" ? 1 : undefined,
        videoSeconds: config.videoSeconds,
        videoQuality: config.vquality,
        videoGenerateAudio: config.videoGenerateAudio === "true",
        videoWatermark: config.videoWatermark === "true",
        audioVoice: config.audioVoice,
        audioFormat: config.audioFormat,
        audioSpeed: Number(config.audioSpeed) || 1,
        audioInstructions: config.audioInstructions,
        source: "canvas", sourceId: projectId, nodeId, clientTaskId,
    });
    if (useUserStore.getState().token !== token) throw new Error("登录状态已变化");
    return task;
}

async function workflowImageTask(task: WorkflowGenerationTask, token = useUserStore.getState().token): Promise<CanvasImageTask> {
    if (!token || useUserStore.getState().token !== token) throw new Error("登录状态已变化");
    const images = task.status === "succeeded" ? await Promise.all((task.urls || []).map((url) => {
        const storageKey = comfyOutputStorageKey(url);
        return storageKey ? { url, storageKey, width: 0, height: 0, bytes: 0, mimeType: "" } : uploadImage(url, { token });
    })) : [];
    if (useUserStore.getState().token !== token) throw new Error("登录状态已变化");
    return { id: task.id, source: "workflow", status: task.status === "succeeded" ? "completed" : task.status, progress: task.progress, queuePosition: task.status === "queued" ? task.queuePosition : undefined, image_url: images[0]?.url, image_urls: images.map((image) => image.url), imageStorage: images, storageKey: images[0]?.storageKey, width: images[0]?.width, height: images[0]?.height, mimeType: images[0]?.mimeType, bytes: images[0]?.bytes, error: task.error ? { message: task.error } : undefined };
}

async function workflowVideoTask(task: WorkflowGenerationTask, token = useUserStore.getState().token): Promise<VideoResponse> {
    if (!token || useUserStore.getState().token !== token) throw new Error("登录状态已变化");
    const url = task.status === "succeeded" ? task.urls?.[0] || "" : "";
    const storageKey = comfyOutputStorageKey(url);
    const video = url && !storageKey ? await uploadMediaFile(await downloadRemoteMedia(url), "workflow-video", undefined, token) : null;
    if (useUserStore.getState().token !== token) throw new Error("登录状态已变化");
    return { id: task.id, task_id: task.id, status: task.status === "succeeded" ? "completed" : task.status, progress: task.progress, queuePosition: task.queuePosition, video_url: video?.url || url, url: video?.url || url, storageKey: video?.storageKey || storageKey, error: task.error ? { message: task.error } : undefined };
}

async function workflowAudioTask(task: WorkflowGenerationTask, token = useUserStore.getState().token): Promise<CanvasAudioTask> {
    if (!token || useUserStore.getState().token !== token) throw new Error("登录状态已变化");
    const url = task.status === "succeeded" ? task.urls?.[0] || "" : "";
    const storageKey = comfyOutputStorageKey(url);
    const audio = url && !storageKey ? await uploadMediaFile(await downloadRemoteMedia(url), "workflow-audio", undefined, token) : null;
    if (useUserStore.getState().token !== token) throw new Error("登录状态已变化");
    return { id: task.id, status: task.status === "succeeded" ? "completed" : task.status, progress: task.progress, queuePosition: task.queuePosition, audio_url: audio?.url || url, url: audio?.url || url, storageKey: audio?.storageKey || storageKey, mimeType: audio?.mimeType || "audio/mpeg", bytes: audio?.bytes || 0, error: task.error ? { message: task.error } : undefined };
}

function findRetrySourceNode(nodeId: string, nodes: CanvasNodeData[], connections: CanvasConnection[]) {
    const queue = connections.filter((connection) => connection.toNodeId === nodeId).map((connection) => connection.fromNodeId);
    const visited = new Set<string>();
    while (queue.length) {
        const id = queue.shift()!;
        if (visited.has(id)) continue;
        visited.add(id);
        const node = nodes.find((item) => item.id === id);
        if (node?.type === CanvasNodeType.Config) return node;
        connections.filter((connection) => connection.toNodeId === id).forEach((connection) => queue.push(connection.fromNodeId));
    }
    return null;
}

function sourceNodeReferenceImages(node: CanvasNodeData | null) {
    if (!node || !isCanvasImageNodeType(node.type) || !node.metadata?.content) return [];
    return [
        {
            id: node.id,
            name: `image-${node.id}.png`,
            type: node.metadata.mimeType || "image/png",
            dataUrl: node.metadata.content,
            storageKey: node.metadata.storageKey,
        },
    ];
}

function isAudioFile(file: File) {
    return file.type.startsWith("audio/") || /\.(mp3|wav)$/i.test(file.name);
}

// 一次遍历算出所有被折叠的批量子节点 id，供可见性、框选、连接线判断复用。
// 之前每个节点都做一次 nodes.find，n 个节点就是 O(n²)，素材一多拖拽明显掉帧。
function hiddenBatchChildIds(nodes: CanvasNodeData[], collapsingBatchIds?: Set<string>) {
    const rootById = new Map(nodes.map((node) => [node.id, node]));
    const hidden = new Set<string>();
    for (const node of nodes) {
        const rootId = node.metadata?.batchRootId;
        if (!rootId) continue;
        const root = rootById.get(rootId);
        if (!root || collapsingBatchIds?.has(rootId)) continue;
        if (!root.metadata?.imageBatchExpanded) hidden.add(node.id);
    }
    return hidden;
}

function buildAngleLabel(params: CanvasImageAngleParams) {
    const horizontal = params.horizontalAngle === 0 ? "正面视角" : params.horizontalAngle > 0 ? `向右旋转 ${params.horizontalAngle} 度` : `向左旋转 ${Math.abs(params.horizontalAngle)} 度`;
    const pitch = params.pitchAngle === 0 ? "水平视角" : params.pitchAngle > 0 ? `俯视 ${params.pitchAngle} 度` : `仰视 ${Math.abs(params.pitchAngle)} 度`;
    return `AI 多角度：${horizontal}，${pitch}，镜头距离 ${params.cameraDistance.toFixed(1)}，${params.wideAngle ? "广角" : "标准"}镜头`;
}

function buildAnglePrompt(params: CanvasImageAngleParams) {
    return `修改：重新生成同一主体的新视角，${buildAngleLabel(params)}。\n保留：主体、颜色、材质和画面风格一致，不要只做透视变形。`;
}

/** 连线和节点单独订阅“看得见的节点”：平移缩放跨过裁剪档位时只有这一块重渲染，页面不跟着重渲染。 */
const CanvasStageContent = memo(function CanvasStageContent({ select, render }: { select: (viewport: { x: number; y: number; k: number }, panning: boolean) => string[]; render: (ids: string[]) => React.ReactNode }) {
    return render(useCanvasStageStore((state) => select(state.viewport, state.panning)));
});
