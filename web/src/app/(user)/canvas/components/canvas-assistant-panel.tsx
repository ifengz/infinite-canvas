"use client";

import { createContext, type CSSProperties, memo, type ReactNode, type Ref, useCallback, useContext, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import {
    History,
    Bot,
    CirclePlay,
    Brain,
    ChevronRight,
    Clapperboard,
    Copy,
    Cpu,
    Gauge,
    Group,
    Image as ImageIcon,
    ArrowLeftRight,
    LoaderCircle,
    Music2,
    PanelRightClose,
    Pencil,
    PlugZap,
    Plus,
    RotateCcw,
    Settings2,
    Sparkles,
    Trash2,
    Type,
    Video,
    X,
} from "lucide-react";
import { App, AutoComplete, Button, Dropdown, Input, Modal, Segmented, Switch, Tooltip } from "antd";
import { motion } from "motion/react";
import { nanoid } from "nanoid";
import ReactMarkdown, { type Components, type ExtraProps } from "react-markdown";
import remarkGfm from "remark-gfm";

import { useCopyText } from "@/hooks/use-copy-text";
import { canvasThemes } from "@/lib/canvas-theme";
import { cn } from "@/lib/utils";
import { fetchSystemAgentSkillFile, fetchUserAgentSkillFile } from "@/services/api/agent-skills";
import { analyzeCanvasVideo } from "@/services/api/canvas-video-analysis";
import { downloadRemoteMedia, resolveMediaUrl } from "@/services/file-storage";
import { canUseGlobalStorage, imageToDataUrl, loadStorageConfig, loadUserStorageProvider } from "@/services/image-storage";
import { useAssetStore } from "@/stores/use-asset-store";
import { useAgentSkillStore } from "@/stores/use-agent-skill-store";
import { useConfigStore, useEffectiveConfig } from "@/stores/use-config-store";
import { canvasModelConfig, designerModelsForTurn, type DesignerModelCooldown } from "../utils/canvas-model-selection";
import { useThemeStore } from "@/stores/use-theme-store";
import { useUserStore } from "@/stores/use-user-store";
import { createCanvasAgentState, designerAllowedSourceIds, planCanvasTurn, reviewDesignerImages, runCanvasAgent } from "../agent/canvas-agent-runtime";
import { imagePromptSections, referenceStyleIntent, type DesignerPlan } from "../agent/canvas-agent-skills";
import { useCodexAgent } from "../agent/use-codex-agent";
import { useCanvasStore } from "../stores/use-canvas-store";
import { useCanvasChatStore } from "../stores/use-canvas-chat-store";
import { canvasCornerImage, designerOutputIds, imageAtCanvasCorner, type CanvasAgentContext } from "../agent/canvas-agent-context";
import { deduplicateCanvasImageCalls, designerToolSourceError, parseAgentAskQuestions, type CanvasAgentAction, type CanvasAgentToolResult } from "../agent/canvas-agent-tools";
import {
    MAX_CANVAS_AGENT_SKILLS,
    CanvasNodeType,
    type CanvasAgentConfig,
    type CanvasAgentSkillSelection,
    type CanvasAgentState,
    type CanvasAssistantMessage,
    type CanvasAssistantQuestion,
    type CanvasAssistantReference,
    type CanvasAssistantSession,
    type CanvasConnection,
    type CanvasNodeData,
} from "../types";
import { isCanvasImageNodeType } from "../utils/canvas-panorama";
import { visibleCanvasImage } from "../utils/canvas-image-data";
import { isReviewImage, wantsSkillReview } from "../utils/canvas-skill-review";
import { IMAGE_MASK_EDIT_PROMPT_PREFIX, imageToolSuggestion } from "@/lib/image-reference-prompt";
import { ProductImageAction } from "./product-image-action";
import { assistantReferenceContentFromNode, buildAllCanvasResourceReferences, remapPromptReferences, type CanvasResourceReference } from "../utils/canvas-resource-references";
import { assistantToPromptReference, CanvasAssistantComposer } from "./canvas-assistant-composer";
import { CanvasCodexConnectView } from "./canvas-codex-connect-view";
import { CanvasPromptChipInput } from "./canvas-prompt-chip-input";

const CanvasAgentGuide = dynamic(() => import("./canvas-agent-guide"), { ssr: false });
const PANEL_MOTION_MS = 500;
const PANEL_MOTION_SECONDS = PANEL_MOTION_MS / 1000;
const ASSISTANT_NODE_TYPE_META = {
    [CanvasNodeType.Image]: { Icon: ImageIcon, label: "图片" },
    [CanvasNodeType.Panorama]: { Icon: ImageIcon, label: "全景图" },
    [CanvasNodeType.Video]: { Icon: Video, label: "视频" },
    [CanvasNodeType.Audio]: { Icon: Music2, label: "音频" },
    [CanvasNodeType.Text]: { Icon: Type, label: "文本" },
    [CanvasNodeType.Config]: { Icon: Settings2, label: "生成配置" },
    [CanvasNodeType.Director]: { Icon: Clapperboard, label: "导演台" },
    [CanvasNodeType.Group]: { Icon: Group, label: "组" },
};
const ASSISTANT_NODE_STATUS_COLOR: Record<string, string> = {
    success: "#22c55e",
    loading: "#f59e0b",
    error: "#ef4444",
};
const AGENT_CONFIG_HINT = "AI设计师需要文本模型来理解指令并操作画布。请在「模型与设置」中选择可用的文本模型和渠道后重试。";
const AGENT_CONFIG_ERROR_CODES = ["指定模型渠道不可用", "本地渠道不存在", "本地渠道配置不完整", "本地渠道不支持该模型", "缺少模型名称", "缺少模型渠道", "模型未开放", "没有可用模型渠道", "当前账号未开放云端渠道"];

type CanvasAssistantPanelProps = {
    openDesignerRef: Ref<() => boolean>;
    canvasId: string;
    onReviewSkill: (nodeId: string, intent?: string, onSaved?: (skill: CanvasAgentSkillSelection) => void) => void;
    nodes: CanvasNodeData[];
    selectedNodeIds: Set<string>;
    referenceNodeClick: { nodeId: string | null; version: number };
    activeSessionId: string | null;
    agentConfig: CanvasAgentConfig;
    width: number;
    onWidthChange: (width: number) => void;
    onFocusNode: (nodeId: string) => void;
    onMaskEdit: (node: CanvasNodeData, prompt: string) => void;
    onProductImages: (node: CanvasNodeData, prompts: string[]) => void;
    connections: CanvasConnection[];
    onNodePromptChange: (nodeId: string, prompt: string) => void;
    onGenerateDraftNode: (nodeId: string, prompt: string) => Promise<{ ok?: boolean } | void>;
    onSessionsChange: (sessions: CanvasAssistantSession[], activeSessionId: string | null) => void;
    onAgentConfigChange: (patch: Partial<CanvasAgentConfig>) => void;
    onPasteImage: (file: File) => Promise<string | undefined>;
    onOpenUpload: () => void;
    onOpenAssets: () => void;
    getAgentContext: (state: CanvasAgentState) => CanvasAgentContext;
    onExecuteAction: (action: CanvasAgentAction, messageReferenceNodeIds: string[], signal: AbortSignal, onProgress?: (label: string) => void, requireImageConfirmation?: boolean) => Promise<CanvasAgentToolResult>;
    onCollapseStart: () => void;
    onCollapse: () => void;
    open: boolean;
    initialRequest?: { prompt: string; references: CanvasAssistantReference[]; skills: CanvasAgentSkillSelection[] } | null;
    onInitialRequestConsumed?: () => void;
};

type PendingDeleteConfirmation = {
    title: string;
    resolve: (confirmed: boolean) => void;
};

type PanelCardAction = { label: string; onClick: () => void | Promise<void>; danger?: boolean };
type CodexConfirmation = { id: string; title: string; content: ReactNode; actions: PanelCardAction[] };

// 页面每次渲染传入的回调都是稳定引用，面板只在真正的输入变化时重渲染。
export const CanvasAssistantPanel = memo(function CanvasAssistantPanel({
    openDesignerRef,
    canvasId,
    onReviewSkill,
    nodes,
    selectedNodeIds,
    referenceNodeClick,
    activeSessionId,
    agentConfig,
    width,
    onWidthChange,
    onFocusNode,
    onMaskEdit,
    onProductImages,
    connections,
    onNodePromptChange,
    onGenerateDraftNode,
    onSessionsChange,
    onAgentConfigChange,
    onPasteImage,
    onOpenUpload,
    onOpenAssets,
    getAgentContext,
    onExecuteAction,
    onCollapseStart,
    onCollapse,
    open,
    initialRequest,
    onInitialRequestConsumed,
}: CanvasAssistantPanelProps) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const sessions = useCanvasChatStore((state) => state.sessions);
    const effectiveConfig = useEffectiveConfig();
    const loadingInitialSettings = useConfigStore((state) => !state.publicSettings && state.isPublicSettingsLoading);
    const actionLog = useCanvasStore((state) => state.projects.find((project) => project.id === canvasId)?.actionLog);
    const isAiConfigReady = useConfigStore((state) => state.isAiConfigReady);
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const cleanupImages = useAssetStore((state) => state.cleanupImages);
    const { message: appMessage } = App.useApp();
    const mode = agentConfig.mode || "api";
    const abortRef = useRef<AbortController | null>(null);
    const consumedInitialRequestRef = useRef<typeof initialRequest>(null);
    const pendingDeleteRef = useRef<PendingDeleteConfirmation | null>(null);
    const messageListRef = useRef<HTMLDivElement>(null);
    const followMessagesRef = useRef(true);
    const consumedReferenceNodeClickVersionRef = useRef(0);
    const [view, setView] = useState<"chat" | "history" | "connect">("chat");
    const [prompt, setPrompt] = useState("");
    const [isRunning, setIsRunning] = useState(false);
    const [lastOutputs, setLastOutputs] = useState<{ sessionId: string; ids: string[] }>();
    const [pendingPastes, setPendingPastes] = useState(0);
    const pasting = pendingPastes > 0;
    const [replyPreview, setReplyPreview] = useState<{ id: string; text: string } | null>(null);
    const [checkedChatIds, setCheckedChatIds] = useState<string[]>([]);
    const [deleteChatIds, setDeleteChatIds] = useState<string[]>([]);
    const [settingsOpen, setSettingsOpen] = useState(false);
    const [guideOpen, setGuideOpen] = useState(false);
    const [closing, setClosing] = useState(false);
    const [resizing, setResizing] = useState(false);
    const [composerReferenceIds, setComposerReferenceIds] = useState<string[]>([]);
    const [selectedSkills, setSelectedSkills] = useState<CanvasAgentSkillSelection[]>([]);
    const [removedReferenceIds, setRemovedReferenceIds] = useState<Set<string>>(new Set());
    const dismissedReferences = useRef(new Set<string>());
    const modelCooldowns = useRef(new Map<string, DesignerModelCooldown>());
    const coolPrimary = (sessionId: string, key: string) => {
        modelCooldowns.current.set(sessionId, { key, until: Date.now() + 5 * 60_000 });
    };
    const [pendingDelete, setPendingDelete] = useState<PendingDeleteConfirmation | null>(null);
    const [codexConfirmations, setCodexConfirmations] = useState<CodexConfirmation[]>([]);
    const [initialSession] = useState(() => createSession(mode));
    const lastSessionIds = useRef<Partial<Record<"api" | "codex", string>>>({});
    const drafts = useRef<Partial<Record<"api" | "codex", { prompt: string; references: string[]; skills: CanvasAgentSkillSelection[] }>>>({});
    const safeSessions = sessions.length ? sessions : [initialSession];
    const visibleSessions = safeSessions.filter((session) => (session.provider || "api") === mode);
    const rememberedId = lastSessionIds.current[mode] || activeSessionId;
    const resolvedActiveSessionId = visibleSessions.find((session) => session.id === rememberedId)?.id || visibleSessions[0]?.id || null;
    const sessionsRef = useRef<CanvasAssistantSession[]>(safeSessions);
    const activeSessionIdRef = useRef<string | null>(resolvedActiveSessionId);

    useEffect(() => {
        sessionsRef.current = safeSessions;
        activeSessionIdRef.current = resolvedActiveSessionId;
    }, [resolvedActiveSessionId, sessions]);

    useEffect(() => () => {
        abortRef.current?.abort();
        pendingDeleteRef.current?.resolve(false);
        pendingDeleteRef.current = null;
    }, []);

    const activeSession = visibleSessions.find((session) => session.id === resolvedActiveSessionId) || visibleSessions[0] || null;
    const historySessions = visibleSessions.filter((session) => session.messages.length > 0);
    const messages = activeSession?.messages || [];
    const displayedMessages = replyPreview ? messages.map((message) => message.id === replyPreview.id ? { ...message, text: replyPreview.text } : message) : messages;
    const hasMessages = messages.length > 0;
    const selectedNodeKey = useMemo(() => Array.from(selectedNodeIds).sort().join(","), [selectedNodeIds]);

    const resourceReferences = useMemo(() => buildAllCanvasResourceReferences(nodes), [nodes]);
    const resourceReferenceById = useMemo(() => new Map(resourceReferences.map((reference) => [reference.nodeId, reference])), [resourceReferences]);
    // 同批图片可能乱序完成。已选引用按节点 ID 重新编号，避免输入中的图片指向另一张成图。
    const previousResources = useRef(resourceReferenceById);
    useLayoutEffect(() => {
        const before = previousResources.current;
        previousResources.current = resourceReferenceById;
        if (!composerReferenceIds.some(id => before.get(id)?.label !== resourceReferenceById.get(id)?.label)) return;
        const bound = composerReferenceIds.flatMap(id => before.get(id) || []);
        setPrompt(value => remapPromptReferences(value, bound, resourceReferences));
    }, [composerReferenceIds, resourceReferenceById, resourceReferences]);
    const nodeById = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes]);
    const currentNodesRef = useRef(nodeById);
    const checkOutputs = useRef<(() => void) | null>(null);
    useLayoutEffect(() => {
        currentNodesRef.current = nodeById;
        checkOutputs.current?.();
    }, [nodeById]);

    // 复用画布本身的任务更新。只等本轮节点，组卡按子图计数。
    const waitForImages = async (ids: string[], signal: AbortSignal, onTracked?: (targets: { id: string; taskId: string }[]) => void) => {
        const deadline = AbortSignal.any([signal, AbortSignal.timeout(300000)]);
        deadline.throwIfAborted();
        const seen = new Map<string, string | undefined>();
        const ready = await new Promise<CanvasNodeData[]>((resolve, reject) => {
            const stop = () => reject(deadline.reason);
            deadline.addEventListener("abort", stop, { once: true });
            checkOutputs.current = () => {
                const nodes = currentNodesRef.current;
                const targets = designerOutputIds(ids, nodes);
                const completed: CanvasNodeData[] = [];
                for (const id of targets) {
                    const node = nodes.get(id);
                    const data = node?.metadata;
                    if (!node || !data) {
                        if (seen.has(id)) reject(new Error("结果节点已移除。"));
                        return;
                    }
                    const taskId = data.clientTaskId || data.imageTaskId;
                    if (seen.has(id) && seen.get(id) !== taskId) return reject(new Error("节点已切换到其他任务。"));
                    seen.set(id, taskId);
                    if (data.status === "error") return reject(new Error(data.errorDetails || "生成失败。"));
                    if (data.status === "stopped" || data.status === "stopping") return reject(new Error("图片生成已停止。"));
                    if (data.status === "success" && data.content) completed.push(node);
                }
                if (onTracked && [...seen.values()].every(Boolean)) {
                    onTracked(targets.map(id => ({ id, taskId: seen.get(id)! })));
                    onTracked = undefined;
                }
                if (completed.length !== targets.length) return;
                deadline.removeEventListener("abort", stop);
                resolve(completed);
            };
            checkOutputs.current();
        }).finally(() => { checkOutputs.current = null; });
        return Promise.all(ready.map(async (node, index): Promise<CanvasAssistantReference> => {
            const metadata = node.metadata!;
            const dataUrl = await imageToDataUrl({ dataUrl: metadata.content, storageKey: metadata.storageKey });
            deadline.throwIfAborted();
            if (!dataUrl.startsWith("data:image/")) throw new Error("未读到实际成图。");
            if (currentNodesRef.current.get(node.id)?.metadata?.content !== metadata.content) throw new Error("成图已变化。");
            return { id: node.id, type: node.type, title: node.title, label: "成图" + (index + 1), dataUrl };
        }));
    };
    const resolveReferences = useCallback((ids: string[]) => ids.flatMap((id) => {
        const node = nodeById.get(id);
        const resource = resourceReferenceById.get(id);
        const reference = node && resource ? nodeToReference(node, resource) : null;
        return reference ? [reference] : [];
    }), [nodeById, resourceReferenceById]);
    const composerReferences = useMemo(() => resolveReferences(composerReferenceIds), [composerReferenceIds, resolveReferences]);
    const outputNodes = lastOutputs && lastOutputs.sessionId === activeSession?.id ? lastOutputs.ids.map((id) => nodeById.get(id)) : [];
    const finishedImages = outputNodes.filter(isReviewImage);
    const draftImage = outputNodes.find(node => node?.type === CanvasNodeType.Image && !node.metadata?.content && (!node.metadata?.status || node.metadata.status === "idle"));
    const selectedImages = Array.from(selectedNodeIds, (id) => nodeById.get(id)).filter(isReviewImage);
    const reviewTargets = selectedImages.length ? selectedImages : finishedImages;
    const draftActions = useMemo(() => ({ onPromptChange: onNodePromptChange, onGenerate: onGenerateDraftNode }), [onNodePromptChange, onGenerateDraftNode]);
    const previousImage = finishedImages.length === 1 && outputNodes.length === 1 ? finishedImages[0] : undefined;
    const selectedImage = selectedNodeIds.size === 1 ? selectedImages[0] : undefined;
    const followImage = selectedImage || (!selectedNodeIds.size ? previousImage : undefined);
    const editTarget = composerReferenceIds.length === 1 ? nodeById.get(composerReferenceIds[0])
        : !composerReferenceIds.length && followImage && !removedReferenceIds.has(followImage.id) ? followImage : undefined;
    const editSuggestion = mode === "codex" && editTarget?.type === CanvasNodeType.Image && isReviewImage(editTarget)
        ? imageToolSuggestion(prompt, resourceReferenceById.get(editTarget.id)?.label || "图片1") : undefined;
    const inspectionIds = Array.from(selectedNodeIds).filter(id => {
        const node = nodeById.get(id);
        return node?.type === CanvasNodeType.Video ? node.metadata?.content && (!node.metadata.status || ["success", "idle"].includes(node.metadata.status)) : isReviewImage(node);
    });
    const inspectionPrompt = "成品验收：请对照原提示词与参考素材检查主体、构图和镜头连续性，列出可见证据、偏差及修改建议。看不到的内容标明无法判断。只检查，不修改或生成。";
    const pendingReferences = useMemo(() => {
        const pendingClickNodeId = referenceNodeClick.version > consumedReferenceNodeClickVersionRef.current ? referenceNodeClick.nodeId : null;
        // Shift 选图按点选顺序附图，素材列表顺序只用于画布标签。
        return Array.from(selectedNodeIds).flatMap(id => {
            if (composerReferenceIds.includes(id) || (removedReferenceIds.has(id) && id !== pendingClickNodeId)) return [];
            return resourceReferenceById.get(id) || [];
        });
    }, [composerReferenceIds, referenceNodeClick, removedReferenceIds, resourceReferenceById, selectedNodeIds]);
    const iconButtonStyle = { color: theme.node.muted };
    const settleDeleteConfirmation = (confirmed: boolean) => {
        const pending = pendingDeleteRef.current;
        if (!pending) return;
        pendingDeleteRef.current = null;
        setPendingDelete(null);
        pending.resolve(confirmed);
    };

    useEffect(() => {
        setRemovedReferenceIds(new Set());
        dismissedReferences.current.clear();
    }, [selectedNodeKey, mode]);

    const commitSessions = (nextSessions: CanvasAssistantSession[], nextActiveSessionId = activeSessionIdRef.current) => {
        sessionsRef.current = nextSessions;
        activeSessionIdRef.current = nextActiveSessionId;
        const selected = nextSessions.find((session) => session.id === nextActiveSessionId);
        if (selected) lastSessionIds.current[selected.provider || "api"] = selected.id;
        onSessionsChange(nextSessions, nextActiveSessionId);
    };

    const updateSession = (sessionId: string, updater: (session: CanvasAssistantSession) => CanvasAssistantSession) => {
        commitSessions(sessionsRef.current.map((session) => (session.id === sessionId ? updater(session) : session)));
    };

    const appendMessage = (sessionId: string, message: CanvasAssistantMessage) => {
        updateSession(sessionId, (session) => ({
            ...session,
            title: session.messages.length ? session.title : message.text.slice(0, 18) || "新对话",
            messages: [...session.messages, message],
            updatedAt: new Date().toISOString(),
        }));
    };

    const updateMessage = (sessionId: string, messageId: string, patch: Partial<CanvasAssistantMessage>) => {
        updateSession(sessionId, (session) => ({
            ...session,
            messages: session.messages.map((message) => (message.id === messageId ? { ...message, ...patch } : message)),
            updatedAt: new Date().toISOString(),
        }));
    };

    // 刷新后只读取原任务，绝不把原始请求交回工具循环。
    useEffect(() => {
        if (mode !== "api" || !activeSession || isRunning || abortRef.current) return;
        const index = messages.findIndex(item => item.status === "waiting" && item.pendingImageReview);
        const message = messages[index];
        const pending = message?.pendingImageReview;
        const user = messages[index - 1];
        const { token, user: account } = useUserStore.getState();
        if (!pending || pending.canvasId !== canvasId || !account || pending.userId !== String(account.id) || user?.role !== "user") return;
        const models = designerModelsForTurn({ ...effectiveConfig, apiMode: agentConfig.textApiMode }, activeSession.id, modelCooldowns.current);
        if (!isAiConfigReady(models.current, models.current.model)) return;
        const controller = new AbortController();
        const update = (patch: Partial<CanvasAssistantMessage>) => updateMessage(activeSession.id, message.id, patch);
        const ids = pending.targets.map(target => target.id);
        const sameTasks = () => pending.targets.every(target => {
            const data = currentNodesRef.current.get(target.id)?.metadata;
            return target.taskId && (data?.clientTaskId || data?.imageTaskId) === target.taskId;
        });
        const resume = async () => {
            if (!ids.length || !sameTasks()) throw new Error("原任务已变更，无法继续检查。");
            const images = await waitForImages(ids, controller.signal);
            if (images.length !== pending.checks.length) throw new Error("成图数量与原计划不一致。");
            const references = await Promise.all(pending.sources.map(async id => {
                const node = currentNodesRef.current.get(id);
                if (!isReviewImage(node)) throw new Error("原参考图已不可用。");
                return { id, type: node.type, title: node.title, dataUrl: await visibleCanvasImage(node) };
            }));
            const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(60000)]);
            signal.throwIfAborted();
            const text = await reviewDesignerImages({ userText: user.text, references, ...pending }, {
                ...models, onFallback: modelNotice => {
                    coolPrimary(activeSession.id, models.primaryKey);
                    update({ modelNotice });
                },
            }, images, signal);
            signal.throwIfAborted();
            if (!sameTasks() || !text) throw new Error("未取得原任务的有效检查结果。");
            updateSession(activeSession.id, session => ({ ...session,
                messages: session.messages.map(item => item.id === message.id
                    ? { ...item, text, status: "success", activity: undefined, pendingImageReview: undefined } : item),
                protocolMessages: [...session.protocolMessages, { role: "assistant", content: text }],
                updatedAt: new Date().toISOString(),
            }));
        };
        let disposed = false;
        queueMicrotask(async () => {
            if (disposed || abortRef.current || useUserStore.getState().token !== token) return;
            abortRef.current = controller;
            const unsubscribe = useUserStore.subscribe(state => {
                if (state.token !== token || state.user?.id !== account.id) controller.abort();
            });
            setIsRunning(true);
            update({ status: "running", text: "", activity: "正在恢复原任务的成图检查", modelNotice: models.notice });
            try {
                await resume();
            } catch (error) {
                if (useUserStore.getState().token !== token) return;
                update({ status: "waiting", activity: undefined, pendingImageReview: undefined,
                    text: controller.signal.aborted ? "已停止检查。" : "成图检查中断。" + (error instanceof Error ? error.message : "请查看结果节点。") });
            } finally {
                unsubscribe();
                if (abortRef.current === controller) abortRef.current = null;
                setIsRunning(false);
            }
        });
        return () => { disposed = true; };
    }, [activeSession, mode, effectiveConfig, isRunning, canvasId]);

    const resetComposer = (clearPrompt = false) => {
        if (clearPrompt) setPrompt("");
        setComposerReferenceIds([]);
        setSelectedSkills([]);
        setRemovedReferenceIds(new Set());
        dismissedReferences.current.clear();
        setReplyPreview(null);
    };

    const startChatSession = () => {
        resetComposer(true);
        if (activeSession && activeSession.messages.length === 0) {
            commitSessions(sessionsRef.current, activeSession.id);
            return;
        }
        const session = createSession(mode);
        commitSessions([session, ...sessionsRef.current], session.id);
    };

    const removeSessions = async (ids: string[]) => {
        const removing = sessionsRef.current.filter((session) => (session.provider || "api") === mode && ids.includes(session.id));
        await Promise.all(removing.filter((session) => session.codexThreadId).map((session) => codex.archive(session.codexThreadId!, session.codexServiceId)));
        removing.forEach(session => modelCooldowns.current.delete(session.id));
        const removingActive = removing.some((session) => session.id === activeSessionIdRef.current);
        const next = sessionsRef.current.filter((session) => !removing.some((item) => item.id === session.id));
        let selected = next.find((session) => session.id === activeSessionIdRef.current)
            || next.find((session) => (session.provider || "api") === mode);
        if (!selected) { selected = createSession(mode); next.unshift(selected); }
        commitSessions(next, selected.id);
        if (removingActive) resetComposer();
        if (!next.some((session) => (session.provider || "api") === mode && session.messages.length)) {
            const draft = drafts.current[mode];
            if (draft?.skills === selectedSkills) draft.skills = [];
            setSelectedSkills((current) => current === selectedSkills ? [] : current);
        }
        cleanupImages({ sessions: next });
        setCheckedChatIds((previous) => previous.filter((id) => !ids.includes(id)));
    };

    const selectComposerSkill = (skill: CanvasAgentSkillSelection) => {
        const existingIndex = selectedSkills.findIndex((selected) => selected.id === skill.id && selected.source === skill.source);
        if (existingIndex >= 0) {
            setSelectedSkills(selectedSkills.map((selected, index) => (index === existingIndex ? skill : selected)));
            return;
        }
        if (selectedSkills.length >= MAX_CANVAS_AGENT_SKILLS) {
            appMessage.warning(`最多选择 ${MAX_CANVAS_AGENT_SKILLS} 个 Skill`);
            return;
        }
        setSelectedSkills([...selectedSkills, skill]);
    };

    const removeComposerSkill = (id: string, source: CanvasAgentSkillSelection["source"]) => {
        setSelectedSkills((current) => current.filter((skill) => skill.id !== id || skill.source !== source));
    };

    const executeCanvasTool = async (action: CanvasAgentAction, messageReferenceNodeIds: string[], activeSkills: CanvasAgentSkillSelection[], provider: "api" | "codex", signal: AbortSignal, onProgress?: (label: string) => void): Promise<CanvasAgentToolResult> => {
        signal.throwIfAborted();
        if (action.name === "read_skill_file") {
            const skillId = typeof action.arguments.skillId === "string" ? action.arguments.skillId : "";
            const filePath = typeof action.arguments.path === "string" ? action.arguments.path : "";
            const activeSkill = activeSkills.find((skill) => skill.id === skillId);
            if (!activeSkill) return { ok: false, code: "skill_not_active", message: "只能读取当前激活 Skill 的文件" };
            try {
                if (activeSkill.source === "system") {
                    const file = await fetchSystemAgentSkillFile(skillId, filePath);
                    return { ok: true, skillId, path: file.path, content: file.content };
                }
                const token = useUserStore.getState().token;
                if (!token) return { ok: false, code: "login_required", message: "请先登录再读取 Skill 文件" };
                const file = await fetchUserAgentSkillFile(token, skillId, filePath);
                return { ok: true, skillId, path: file.path, content: file.content };
            } catch (error) {
                return { ok: false, code: "skill_file_not_found", message: error instanceof Error ? error.message : "Skill 文件读取失败" };
            }
        }
        if (action.name !== "delete_node") {
            const requireImageConfirmation = provider === "api" && !activeSkills.length;
            return onExecuteAction(action, messageReferenceNodeIds, signal, onProgress, requireImageConfirmation);
        }
        const nodeId = typeof action.arguments.nodeId === "string" ? action.arguments.nodeId : "";
        const node = nodes.find((item) => item.id === nodeId);
        let confirmed: boolean;
        if (provider === "codex") {
            confirmed = await confirmCodex(
                `删除「${node?.title || "未命名节点"}」？`,
                <div className="text-xs opacity-55">相关连线和任务记录将按现有逻辑清理</div>,
                signal, "确认删除", "取消", true,
            );
        } else {
            const cancel = () => settleDeleteConfirmation(false);
            signal.addEventListener("abort", cancel, { once: true });
            confirmed = await new Promise<boolean>((resolve) => {
                pendingDeleteRef.current?.resolve(false);
                const pending = { title: node?.title || "未命名节点", resolve };
                pendingDeleteRef.current = pending;
                setPendingDelete(pending);
            });
            signal.removeEventListener("abort", cancel);
        }
        signal.throwIfAborted();
        return confirmed ? onExecuteAction(action, messageReferenceNodeIds, signal) : { ok: false, code: "delete_cancelled", message: "用户取消删除，原节点已保留" };
    };

    const confirmCodex = (title: string, content: ReactNode, signal: AbortSignal, okText = "允许一次", cancelText = "拒绝", danger = false) => new Promise<boolean>((resolve) => {
        const finish = (allowed: boolean) => { signal.removeEventListener("abort", cancel); setCodexConfirmations((current) => current.filter((item) => item !== confirmation)); resolve(allowed); };
        const cancel = () => finish(false);
        const confirmation = { id: nanoid(), title, content, actions: [{ label: cancelText, onClick: cancel }, { label: okText, danger, onClick: () => finish(true) }] };
        setCodexConfirmations((current) => [...current, confirmation]);
        signal.addEventListener("abort", cancel, { once: true });
        if (signal.aborted) cancel();
    });
    const codex = useCodexAgent({
        canvasId,
        onBootstrap: () => { if (mode === "api") switchMode(); else setView("chat"); },
        readVideo: async (nodeId, signal) => {
            const node = currentNodesRef.current.get(nodeId);
            const metadata = node?.metadata;
            if (node?.type !== CanvasNodeType.Video || (!metadata?.content && !metadata?.storageKey)) {
                throw new Error("请选择当前画布上已有视频的节点");
            }
            const token = useUserStore.getState().token;
            const source = await resolveMediaUrl(metadata.storageKey, metadata.content || "");
            signal.throwIfAborted();
            if (!source) throw new Error("找不到原视频");
            const video = await downloadRemoteMedia(source, { signal, direct: true }).catch((error) => {
                const url = new URL(source, location.href);
                if (signal.aborted || !(error instanceof TypeError) ||
                    !["http:", "https:"].includes(url.protocol) || url.origin === location.origin) throw error;
                return url.href;
            });
            if (useUserStore.getState().token !== token) throw new Error("登录状态已变化，请重新发起视频分析");
            return video;
        },
        executeTool: async (action, signal) => {
            if (action.name === "arrange_nodes" && !(await confirmCodex("允许 Codex 整理画布？", <pre className="whitespace-pre-wrap break-words text-xs">{JSON.stringify(action.arguments, null, 2)}</pre>, signal))) return { ok: false, code: "action_not_requested", message: "未允许整理画布" };
            // 外部 MCP 调用没有面板会话引用，来源只取调用方显式传入的 sourceNodeIds，不套用会话白名单。
            return executeCanvasTool(action, [], [], "codex", signal);
        },
        onApproval: async ({ method, params }, signal) => {
            if (method === "mcpServer/elicitation/request") {
                const detail = typeof params.message === "string" ? params.message.trim() : "";
                appMessage.info(`Codex 工具请求了额外信息${detail ? `（${detail}）` : ""}，本次请求已取消`);
                return { action: "decline", content: null };
            }
            const questions = method === "item/tool/requestUserInput"
                ? params.questions as Array<{ id: string; question: string; options?: Array<{ label: string; description?: string }> }> : null;
            const answers: Record<string, { answers: string[] }> = {};
            const accepted = await confirmCodex(
                questions ? "Codex 需要补充信息" : "Codex 请求授权",
                questions ? <div className="space-y-3">{questions.map((question) => <div key={question.id}>
                    <div className="mb-1 text-sm">{question.question}</div>
                    <AutoComplete className="w-full" aria-label={question.question} options={question.options?.map((option) => ({ value: option.label, label: option.description ? `${option.label}：${option.description}` : option.label }))} onChange={(value) => { answers[question.id] = { answers: [value] }; }} />
                </div>)}</div> : <pre className="whitespace-pre-wrap break-words text-xs">{JSON.stringify(params, null, 2)}</pre>,
                signal, questions ? "提交" : "允许一次", questions ? "取消" : "拒绝",
            );
            return questions ? { answers: accepted ? answers : {} } : method === "item/permissions/requestApproval"
                ? { permissions: accepted ? params.permissions || {} : {}, scope: "turn" }
                : { decision: accepted ? "accept" : "decline" };
        },
    });
    const switchMode = () => {
        if (isRunning || pasting) return;
        const next = mode === "api" ? "codex" : "api";
        if (activeSessionIdRef.current) lastSessionIds.current[mode] = activeSessionIdRef.current;
        drafts.current[mode] = { prompt, references: composerReferenceIds, skills: selectedSkills };
        const nextSessions = sessionsRef.current.filter((session) => (session.provider || "api") === next);
        commitSessions(sessionsRef.current, nextSessions.find((session) => session.id === lastSessionIds.current[next])?.id || nextSessions[0]?.id || null);
        onAgentConfigChange({ mode: next });
        setView("chat");
        setPrompt(drafts.current[next]?.prompt || "");
        setComposerReferenceIds(drafts.current[next]?.references || []);
        setRemovedReferenceIds(new Set());
        setSelectedSkills(drafts.current[next]?.skills || []);
        setCheckedChatIds([]);
        setDeleteChatIds([]);
    };
    useImperativeHandle(openDesignerRef, () => () => {
        if (isRunning || abortRef.current || pasting || closing) return false;
        if (mode === "codex") switchMode();
        else setView("chat");
        return true;
    });
    const codexModel = codex.models.find((item) => item.model === agentConfig.codexModel) || codex.models.find((item) => item.isDefault) || codex.models[0];
    const effortLabels: Record<string, string> = { none: "不推理", minimal: "最低", low: "低", medium: "中", high: "高", xhigh: "极高", max: "最大", ultra: "超高" };
    const codexEffort = agentConfig.codexEffort || codexModel?.defaultReasoningEffort;
    const showCodexConnection = mode === "codex" && (view === "connect" || (view === "chat" && codex.status !== "ready"));
    useEffect(() => {
        followMessagesRef.current = true;
    }, [resolvedActiveSessionId, view, showCodexConnection]);
    useEffect(() => {
        if (view !== "chat" || showCodexConnection) return;
        const frame = window.requestAnimationFrame(() => {
            const element = messageListRef.current;
            if (element && followMessagesRef.current) element.scrollTop = element.scrollHeight;
        });
        return () => window.cancelAnimationFrame(frame);
    }, [displayedMessages, view, showCodexConnection, resolvedActiveSessionId]);
    const codexControls = mode === "codex" ? (
        <>
            <Dropdown trigger={["click"]} placement="topLeft" disabled={isRunning || !codex.models.length} menu={{ selectable: true, selectedKeys: codexModel ? [codexModel.model] : [], items: codex.models.map((item) => ({ key: item.model, label: item.displayName })), onClick: ({ key }) => onAgentConfigChange({ codexModel: key, codexEffort: undefined }) }}>
                <Button type="text" className="!h-9 !min-w-8 !shrink-0 !px-2" style={{ color: theme.node.text }} icon={<Cpu className="size-4" />} aria-label="选择 Codex 模型"><span className="hidden max-w-28 truncate @[660px]:inline">{codexModel?.displayName || "选择模型"}</span></Button>
            </Dropdown>
            <Dropdown trigger={["click"]} placement="topLeft" disabled={isRunning || !codexModel?.supportedReasoningEfforts.length} menu={{ selectable: true, selectedKeys: codexEffort ? [codexEffort] : [], items: codexModel?.supportedReasoningEfforts.map((item) => ({ key: item.reasoningEffort, label: effortLabels[item.reasoningEffort] || item.reasoningEffort })), onClick: ({ key }) => onAgentConfigChange({ codexEffort: key }) }}>
                <Button type="text" className="!h-9 !min-w-8 !shrink-0 !px-2" style={{ color: theme.node.text }} icon={<Gauge className="size-4" />} aria-label="选择 Codex 推理强度"><span className="hidden @[660px]:inline">{effortLabels[codexEffort || ""] || codexEffort}</span></Button>
            </Dropdown>
        </>
    ) : undefined;

    const sendMessage = async (text: string, savedReferences?: CanvasAssistantReference[], skillOverride?: CanvasAgentSkillSelection[] | null, showSelectedSkills = skillOverride === undefined && selectedSkills.length > 0) => {
        if (abortRef.current) return;
        let references = savedReferences || composerReferences;
        if (mode === "codex" && wantsSkillReview(text)) {
            const targets = references.length ? references.map(({ id }) => nodeById.get(id)).filter(isReviewImage) : reviewTargets;
            if (targets.length !== 1) return void appMessage.info("请只引用一张已完成的图片，再提炼 Skill");
            onReviewSkill(targets[0].id, text, (skill) => {
                selectComposerSkill(skill);
                setPrompt("");
                setComposerReferenceIds([]);
                setRemovedReferenceIds(new Set(selectedNodeIds));
            });
            return;
        }
        if (mode === "codex" && codex.status !== "ready") { setView("connect"); appMessage.info("请先连接本地 Codex 服务"); return; }
        const session = activeSession || createSession(mode);
        const activeSkills = skillOverride !== undefined ? skillOverride || [] : selectedSkills.length ? selectedSkills : session.activeSkills || [];
        let activeSkillContents: Array<{ id: string; source: CanvasAgentSkillSelection["source"]; name: string; content: string; hasFiles?: boolean }> = [];

        if (activeSkills.length) {
            const skillStore = useAgentSkillStore.getState();
            if (!skillStore.systemSkills.length && !skillStore.userSkills.length) {
                try {
                    await skillStore.loadSkills();
                } catch (error) {
                    appMessage.error(error instanceof Error ? error.message : "Skill 加载失败");
                    return;
                }
            }
            const availableSkills = [...useAgentSkillStore.getState().systemSkills, ...useAgentSkillStore.getState().userSkills];
            const latestSkills = activeSkills.map((selected) => availableSkills.find((skill) => skill.id === selected.id && skill.source === selected.source && skill.enabled));
            const unavailableSkill = activeSkills.find((_, index) => !latestSkills[index]);
            if (unavailableSkill) {
                appMessage.error(`Skill「${unavailableSkill.name}」已不可用，请重新选择`);
                return;
            }
            activeSkillContents = latestSkills.map((skill) => ({ id: skill!.id, source: skill!.source, name: skill!.name, content: skill!.content, hasFiles: skill!.hasFiles }));
        }

        if (abortRef.current) return;
        if (!activeSession) commitSessions([session, ...sessionsRef.current], session.id);
        updateSession(session.id, (current) => ({
            ...current,
            activeSkills,
            updatedAt: new Date().toISOString(),
        }));

        const userMessage: CanvasAssistantMessage = { id: nanoid(), role: "user", text, references, skills: activeSkills, skillsSelected: showSelectedSkills, status: "success" };
        const assistantId = nanoid();
        const outputGroups: string[][] = [];
        let outputs: string[] = [];
        let runningFlow = false;
        const dismissed = dismissedReferences.current;
        dismissedReferences.current = new Set();
        let reasoning = "";
        let questions: CanvasAssistantQuestion[] | undefined;
        followMessagesRef.current = true;
        appendMessage(session.id, userMessage);
        appendMessage(session.id, { id: assistantId, role: "assistant", text: "", status: "thinking" });
        setPrompt("");
        setComposerReferenceIds([]);
        setSelectedSkills([]);
        setRemovedReferenceIds(new Set(selectedNodeIds));

        const config = {
            ...effectiveConfig,
            apiMode: agentConfig.textApiMode,
            textStreaming: agentConfig.textStreaming === true,
            textReasoningEnabled: agentConfig.textReasoningEnabled === true,
        };
        const chosen = mode === "api" ? designerModelsForTurn(config, session.id, modelCooldowns.current) : undefined;
        const models = {
            ...(chosen ?? { current: canvasModelConfig(config, "text") }),
            onFallback: (modelNotice: string) => {
                if (chosen) coolPrimary(session.id, chosen.primaryKey);
                reasoning = "";
                updateMessage(session.id, assistantId, { modelNotice, reasoning });
            },
        };
        if ("notice" in models && models.notice) updateMessage(session.id, assistantId, { modelNotice: models.notice });
        const jsonToolFallbackKey = () => [models.current.apiMode, models.current.textChannelId, models.current.model].join("|");
        if (mode === "api" && (!models.current.activeChannelId || !isAiConfigReady(models.current, models.current.model))) {
            updateMessage(session.id, assistantId, {
                text: AGENT_CONFIG_HINT,
                status: "error",
                activity: undefined,
            });
            return;
        }

        const controller = new AbortController();
        const { token: initialToken, user: initialUser } = useUserStore.getState();
        const stopWatchingAccount = useUserStore.subscribe((state) => {
            if (state.token !== initialToken || state.user?.id !== initialUser?.id) controller.abort(new DOMException("登录状态已变化", "AbortError"));
        });
        abortRef.current = controller;
        setIsRunning(true);
        try {
            const previousOutputs = session.messages.findLast(item => item.outputNodeIds?.length)?.outputNodeIds ?? [];
            const context = getAgentContext({ ...session.agentState, referenceNodeIds: [
                ...references.map(ref => ref.id), ...previousOutputs, ...session.agentState.referenceNodeIds,
            ] });
            const cornerId = canvasCornerImage(text, context);
            const allowedSourceIds = designerAllowedSourceIds({
                references, messages: session.messages, agentState: session.agentState,
                selectedNodeIds, removedReferenceIds, dismissed, cornerId,
            });
            let plan = mode === "api" ? await planCanvasTurn(models, userMessage, context, session.messages, controller.signal, allowedSourceIds) : undefined;
            controller.signal.throwIfAborted();
            if (plan) {
                const clarify = (question: string) => updateMessage(session.id, assistantId, { text: question, status: "waiting" });
                if (activeSkills.length && (plan.task === "clarify" || plan.task === "reviewSkill")) {
                    plan = { ...plan, task: "image", imageCount: 0, outputs: [], skills: [], goal: text } as DesignerPlan;
                }
                if (plan.task === "clarify") return clarify(plan.goal);
                const implicitIds = new Set<string>();
                const resolvedIds = new Map<string, string>();
                for (const source of plan.sourceNodeIds) {
                    const id = source.startsWith("@") ? imageAtCanvasCorner(source.slice(1), context) : source;
                    if (!id) return clarify("请点选要处理的那张图，当前视野无法唯一定位目标。");
                    if (dismissed.has(id)) return clarify("这张图已从引用中移除，请重新点选要使用的素材。");
                    resolvedIds.set(source, id);
                    allowedSourceIds.add(id);
                    if (!references.some(ref => ref.id === id)) implicitIds.add(id);
                }
                if (implicitIds.size) {
                    const resolved = resolveReferences([...implicitIds]);
                    if (resolved.length !== implicitIds.size || resolved.some(ref => ref.type !== CanvasNodeType.Image)) {
                        return clarify("请重新选择要使用的素材，原引用已不可用。");
                    }
                    references = [...references, ...resolved];
                    updateMessage(session.id, userMessage.id, { references });
                }
                const attached = references.filter(ref => ref.type === CanvasNodeType.Image).map(ref => ref.id);
                for (const item of plan.outputs ?? []) {
                    const ids = item.sourceNodeIds ?? plan.sourceNodeIds;
                    const direct = new Set(ids.map(id => resolvedIds.get(id)));
                    item.sourceNodeIds = attached.filter(id => direct.has(id));
                    if (item.sourceNodeIds.length !== ids.length || (!ids.length && attached.length)) {
                        return clarify("请确认这张成图应该使用哪张原图。");
                    }
                }
                plan.sourceNodeIds = attached;
                if (plan.task === "reviewSkill") {
                    const targets = references.length ? references.map(ref => nodeById.get(ref.id)).filter(isReviewImage) : reviewTargets;
                    if (targets.length !== 1) return clarify("请只引用一张已完成的图片，再提炼 Skill");
                    onReviewSkill(targets[0].id, text, selectComposerSkill);
                    return clarify("请在提炼窗口核对这张图的制作过程。");
                }
            }
            const messageReferenceNodeIds = references.map(reference => reference.id);
            const videoAnalysisSkill = activeSkillContents.some(skill => skill.content.includes("analyze_video"));
            const enableVideoAnalysis = mode === "api" && Boolean(initialToken && initialUser && initialUser.role !== "guest") &&
                (references.some(ref => ref.type === CanvasNodeType.Video) || videoAnalysisSkill);
            const includeImages = !plan || plan.task === "image" || plan.task === "answer";
            const modelReferences = await Promise.all(
                references.map(async (reference) => {
                    if (!includeImages) return { ...reference, dataUrl: undefined };
                    const node = nodeById.get(reference.id);
                    if (node?.metadata?.layers?.length) {
                        return { ...reference, dataUrl: await visibleCanvasImage(node), storageKey: undefined, url: undefined, mimeType: "image/png" };
                    }
                    if (!reference.dataUrl) return reference;
                    try {
                        return { ...reference, dataUrl: await imageToDataUrl(reference) };
                    } catch {
                        return reference;
                    }
                }),
            );
            const styleIntent = mode === "codex" && !activeSkills.length ? referenceStyleIntent(text) : undefined;
            const visualIds = new Set(modelReferences.filter(ref => ref.dataUrl && /^(data:image\/|https?:\/\/)/.test(ref.dataUrl)).map(ref => ref.id));
            if (includeImages && plan && modelReferences.some(ref => ref.type === CanvasNodeType.Image && !visualIds.has(ref.id))) {
                throw new Error("无法读取引用图片，请重新选择已完成的图片");
            }
            if (styleIntent && !visualIds.size && (styleIntent === "inspect" || references.length || /参考图|第.张|图[一二三四五六七八九0-9]/.test(text))) {
                throw new Error("请引用要分析的图片，并选择支持识图的助手模型");
            }
            let enableRegionEdit = false;
            if (mode === "api" && (activeSkills.length || plan?.task === "image" || plan?.task === "media") &&
                Array.from(allowedSourceIds).some(id => nodeById.get(id)?.type === CanvasNodeType.Image)) {
                const storage = await loadStorageConfig();
                enableRegionEdit = canUseGlobalStorage(storage) || Boolean(storage.allowUserProvider && loadUserStorageProvider());
            }
            const execute = deduplicateCanvasImageCalls((action, signal) => executeCanvasTool(action, messageReferenceNodeIds, activeSkills, mode, signal,
                activity => updateMessage(session.id, assistantId, { status: "running", activity })));
            const run = mode === "codex" ? (input: Parameters<typeof runCanvasAgent>[0]) => codex.run({
                ...input, threadId: session.codexThreadId, serviceId: session.codexServiceId, model: codexModel?.model, effort: codexEffort,
                skillsSelected: input.skillsSelected || skillOverride !== undefined,
                onThread: (codexThreadId, codexServiceId) => updateSession(session.id, (current) => ({ ...current, codexThreadId, codexServiceId })),
                onText: (text) => updateMessage(session.id, assistantId, { text }),
            }) : (input: Parameters<typeof runCanvasAgent>[0]) => runCanvasAgent(input, models);
            let result = await run({
                config: models.current,
                plan,
                initialState: session.agentState,
                protocolMessages: session.protocolMessages,
                userText: text,
                references: modelReferences,
                activeSkillContents,
                enableRegionEdit,
                ...(enableVideoAnalysis ? { enableVideoAnalysis: true } : {}),
                skillsSelected: userMessage.skillsSelected,
                contextCheckpoint: session.contextCheckpoint,
                preferredJsonMode: session.jsonToolFallbackKey === jsonToolFallbackKey() ? session.jsonToolFallbackMode || "structured-json" : undefined,
                getContext: getAgentContext,
                waitForImages: ids => waitForImages(ids, controller.signal, targets => {
                    if (!plan || !initialUser || targets.length !== plan.imageCount) return;
                    outputs = targets.map(target => target.id);
                    updateMessage(session.id, assistantId, { outputNodeIds: outputs, pendingImageReview: {
                        canvasId, userId: String(initialUser.id), targets, sources: plan.sourceNodeIds, goal: plan.goal,
                        checks: plan.outputs?.flatMap(output => Array<string>(output.count).fill(output.goal)) ?? [],
                    } });
                }),
                executeAction: async (action, signal = controller.signal) => {
                    if (styleIntent === "inspect" && !/^(get_|query_|read_|present_choices$)/.test(action.name)) {
                        return { ok: false, code: "analysis_only", message: "本轮仅提取风格，请直接回复分析结果" };
                    }
                    if (action.name === "present_choices") {
                        signal.throwIfAborted();
                        const next = action.arguments.questions as CanvasAssistantQuestion[];
                        if (!next.length) return { ok: false, code: "invalid_choices", message: "每道题至少需要两个选项" };
                        questions = next;
                        return { ok: true };
                    }
                    if (mode !== "api" || action.name !== "analyze_video") {
                        const args = action.arguments;
                        if (plan?.task === "image" && plan.sourceNodeIds.some(id => {
                            const original = nodeById.get(id)?.metadata;
                            const current = currentNodesRef.current.get(id)?.metadata;
                            return !original || !current || original.content !== current.content || original.layers !== current.layers || original.storageKey !== current.storageKey;
                        })) return { ok: false, code: "image_changed", message: "原图已变化，请重新选择图片" };
                        if (action.name === "edit_image_region" && args.fromVision) {
                            const id = String(args.nodeId);
                            const source = nodeById.get(id)?.metadata;
                            const current = currentNodesRef.current.get(id)?.metadata;
                            if (!visualIds.has(id) || !source || !current || source.content !== current.content || source.layers !== current.layers) {
                                return { ok: false, code: "vision_reference_required", message: "请重新引用本次要定位的原图，禁止猜测坐标" };
                            }
                        }
                        runningFlow = action.name === "run_canvas_flow";
                        const sourceError = designerToolSourceError(action, allowedSourceIds);
                        if (sourceError) return { ok: false, code: "source_not_referenced", message: sourceError };
                        // 并行任务的回执可能乱序。按调用顺序预留位置，让下一轮的“第二张”与验收顺序一致。
                        const group: string[] = [];
                        outputGroups.push(group);
                        const result = await execute(action, signal);
                        signal.throwIfAborted();
                        runningFlow = false;
                        if (Array.isArray(result.createdNodeIds)) {
                            for (const id of result.createdNodeIds) if (typeof id === "string") allowedSourceIds.add(id);
                        }
                        if (Array.isArray(result.createdNodeIds) && (result.ok || plan?.task === "image")) {
                            for (const id of result.createdNodeIds) if (typeof id === "string") group.push(id);
                            outputs = designerOutputIds(outputGroups.flat(), currentNodesRef.current);
                            if (outputs.length) updateMessage(session.id, assistantId, { outputNodeIds: outputs });
                        }
                        return result;
                    }
                    signal.throwIfAborted();
                    const { nodeId, question, startMs, endMs, detailed } = action.arguments as {
                        nodeId: string; question: string; startMs?: number; endMs?: number; detailed?: boolean;
                    };
                    if (!enableVideoAnalysis || (!videoAnalysisSkill && !messageReferenceNodeIds.includes(nodeId))) {
                        return { ok: false, code: "video_reference_required", message: "请引用需要分析的视频" };
                    }
                    const node = currentNodesRef.current.get(nodeId);
                    const metadata = node?.metadata;
                    if (node?.type !== CanvasNodeType.Video || (!metadata?.content && !metadata?.storageKey)) {
                        return { ok: false, code: "video_required", message: "请选择当前画布上已有视频的节点" };
                    }
                    const { token, user } = useUserStore.getState();
                    if (!token || !user || user.role === "guest") {
                        return { ok: false, code: "login_required", message: "请先登录再分析视频" };
                    }
                    if (token !== initialToken) {
                        return { ok: false, code: "login_changed", message: "登录状态已变化，请重新发起视频分析" };
                    }
                    return analyzeCanvasVideo({
                        config: models.current,
                        signal,
                        token,
                        nodeId,
                        source: metadata.content || "",
                        storageKey: metadata.storageKey,
                        question,
                        startMs,
                        endMs,
                        detailed,
                    });
                },
                signal: controller.signal,
                onEvent: (event) => updateMessage(session.id, assistantId, { status: event.status, activity: event.label }),
                onText: mode === "api" && config.textStreaming && plan?.task !== "image"
                    ? (text) => setReplyPreview(text ? { id: assistantId, text } : null)
                    : undefined,
                onReasoning: (delta) => {
                    reasoning += delta;
                    updateMessage(session.id, assistantId, { reasoning });
                },
                onContextUsage: (usage) => updateSession(session.id, (current) => ({ ...current, contextUsage: usage })),
                onCheckpoint: (checkpoint) =>
                    updateSession(session.id, (current) => ({
                        ...current,
                        agentState: checkpoint.state,
                        protocolMessages: checkpoint.protocolMessages,
                        contextCheckpoint: checkpoint.contextCheckpoint,
                        jsonToolFallbackKey: checkpoint.jsonFallbackMode ? jsonToolFallbackKey() : undefined,
                        jsonToolFallbackMode: checkpoint.jsonFallbackMode,
                        updatedAt: new Date().toISOString(),
                    })),
            });
            if (mode === "codex" && activeSkills.length) {
                const parsed = parseAgentAskQuestions(result.reply);
                if (parsed.invalid) throw new Error("Skill 问卷格式不完整，请重试。");
                if (parsed.questions.length) {
                    questions = parsed.questions;
                    result = { ...result, reply: parsed.text || "请确认以下选项。", status: "waiting" };
                }
            }
            if (outputs.length && !controller.signal.aborted) setLastOutputs({ sessionId: session.id, ids: outputs });
            updateSession(session.id, (current) => ({
                ...current,
                agentState: result.state,
                protocolMessages: result.protocolMessages,
                contextCheckpoint: result.contextCheckpoint,
                jsonToolFallbackKey: result.jsonFallbackMode ? jsonToolFallbackKey() : undefined,
                jsonToolFallbackMode: result.jsonFallbackMode,
                messages: current.messages.map((message) =>
                    message.id === assistantId ? {
                        ...message,
                        text: controller.signal.aborted ? message.text : result.reply,
                        questions: controller.signal.aborted ? undefined : result.questions ?? questions,
                        status: "status" in result && result.status ? result.status : "success",
                        pendingImageReview: undefined,
                        activity: undefined,
                    } : message,
                ),
                updatedAt: new Date().toISOString(),
            }));
        } catch (error) {
            const stopped = error instanceof Error && error.name === "AbortError";
            const rawMessage = error instanceof Error ? error.message : "执行失败";
            const configError = AGENT_CONFIG_ERROR_CODES.some((code) => rawMessage.includes(code));
            updateMessage(session.id, assistantId, {
                ...(stopped || controller.signal.aborted
                    ? runningFlow ? { text: "已停止后续执行。已提交的任务可在节点查看。" }
                    : outputs.length ? { text: "已停止等待。请在结果节点查看图片任务的最新状态。" } : {}
                    : { text: configError ? AGENT_CONFIG_HINT : rawMessage }),
                status: stopped || controller.signal.aborted ? "waiting" : "error",
                pendingImageReview: undefined,
                activity: undefined,
            });
        } finally {
            setReplyPreview(null);
            stopWatchingAccount();
            if (abortRef.current === controller) abortRef.current = null;
            setIsRunning(false);
        }
    };

    useEffect(() => {
        if (!initialRequest || consumedInitialRequestRef.current === initialRequest) return;
        if (mode === "api" && loadingInitialSettings) return;
        consumedInitialRequestRef.current = initialRequest;
        onInitialRequestConsumed?.();
        void sendMessage(initialRequest.prompt, initialRequest.references, initialRequest.skills, initialRequest.skills.length > 0);
    }, [initialRequest, loadingInitialSettings, mode, onInitialRequestConsumed]);

    const submit = async (nextPrompt = prompt, referenceIds = composerReferenceIds) => {
        const text = nextPrompt.trim();
        if ((!text && !selectedSkills.length) || isRunning || pasting) return;
        if (mode === "codex" && !referenceIds.length && /画布的?[左右][上下]角的?(?:那张|这张|[^，。\s]{0,6}图)/.test(text)) {
            const id = canvasCornerImage(text, getAgentContext(activeSession?.agentState ?? createCanvasAgentState()));
            if (!id || removedReferenceIds.has(id)) {
                appMessage.info({ key: "canvas-corner-image", content: "无法确定是哪张图片，请点选要操作的图片" });
                return;
            }
            referenceIds = [id];
        }
        const followUp = mode === "codex" && !referenceIds.length && editTarget === previousImage && previousImage && /^(继续|接着|再把|再将|再改|上一张|刚才那张)/.test(text);
        await sendMessage(text, resolveReferences(followUp ? [previousImage.id] : referenceIds));
    };

    const retryMessage = (message: CanvasAssistantMessage) => {
        if (pasting) return;
        if (message.outputNodeIds?.length) {
            const existing = message.outputNodeIds.find(id => nodeById.has(id));
            if (existing) onFocusNode(existing);
            else appMessage.info("原结果已移除。如需重新生成，请发送新消息。");
            return;
        }
        const index = messages.findIndex((item) => item.id === message.id);
        const user = messages.slice(0, index).findLast((item) => item.role === "user");
        if (user) void sendMessage(user.text, user.references, user.skills || [], user.skillsSelected);
    };

    const startResize = () => {
        const move = (event: MouseEvent) => onWidthChange(Math.min(760, Math.max(320, window.innerWidth - event.clientX)));
        const stop = () => {
            setResizing(false);
            document.body.style.cursor = "";
            document.body.style.userSelect = "";
            document.removeEventListener("mousemove", move);
            document.removeEventListener("mouseup", stop);
        };
        setResizing(true);
        document.body.style.cursor = "col-resize";
        document.body.style.userSelect = "none";
        document.addEventListener("mousemove", move);
        document.addEventListener("mouseup", stop);
    };

    const closeTimerRef = useRef<number | undefined>(undefined);
    useEffect(() => {
        if (!open) return;
        window.clearTimeout(closeTimerRef.current);
        setClosing(false);
    }, [open]);
    useEffect(() => () => window.clearTimeout(closeTimerRef.current), []);
    const collapse = () => {
        setClosing(true);
        onCollapseStart();
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = window.setTimeout(onCollapse, PANEL_MOTION_MS);
    };

    return (
        <motion.div
            className="flex max-w-full shrink-0 max-md:fixed max-md:inset-y-0 max-md:right-0 max-md:z-[100]"
            initial={{ opacity: 0 }}
            animate={{ width: closing ? 0 : width + 1, opacity: closing ? 0 : 1 }}
            transition={{ duration: resizing ? 0 : PANEL_MOTION_SECONDS, ease: [0.22, 1, 0.36, 1] }}
            style={{ overflow: "clip", pointerEvents: closing ? "none" : undefined }}
        >
            <motion.aside
                data-canvas-agent-panel
                data-canvas-no-zoom
                className="relative flex max-w-[100vw] shrink-0 flex-col border-l"
                initial={{ x: 48 }}
                animate={{ x: closing ? 28 : 0 }}
                transition={{ duration: resizing ? 0 : PANEL_MOTION_SECONDS, ease: [0.22, 1, 0.36, 1] }}
                style={{ width, background: theme.node.panel, borderColor: theme.node.stroke, color: theme.node.text }}
            >
                <button type="button" className="absolute inset-y-0 left-0 z-40 hidden w-4 -translate-x-1/2 cursor-col-resize md:block" onMouseDown={(event) => { event.preventDefault(); startResize(); }} aria-label="调整右侧面板宽度" />
                <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2" style={{ borderColor: theme.node.stroke }}>
                    <div className="flex items-center gap-2 text-sm font-medium">
                        <Bot className="size-4" />
                        {view === "history" ? "历史记录" : mode === "codex" ? "Codex" : "AI 设计师"}
                        <Tooltip title={mode === "codex" ? "切换回AI设计师" : "切换到 Codex"}>
                            <Button size="small" className="!h-7 !rounded-md !px-2.5 !shadow-none" style={{ font: "inherit", color: theme.node.text, background: "transparent", borderColor: theme.node.stroke }} icon={<ArrowLeftRight className="size-3.5" />} disabled={isRunning || pasting} onClick={switchMode}>{mode === "codex" ? "AI设计师" : "Codex"}</Button>
                        </Tooltip>
                    </div>
                    <div className="flex items-center gap-1">
                        {mode === "codex" ? <Tooltip title="连接教程"><Button type="text" shape="circle" className="!h-8 !w-8 !min-w-8" style={iconButtonStyle} icon={<PlugZap className="size-4" />} aria-label="连接教程" disabled={isRunning || pasting} onClick={() => { setView("connect"); messageListRef.current?.scrollTo({ top: 0 }); }} /></Tooltip> : null}
                        {view === "history" ? (
                            <>
                                <Tooltip title="删除选中">
                                    <Button type="text" shape="circle" className="!h-8 !w-8 !min-w-8" style={iconButtonStyle} icon={<Trash2 className="size-4" />} disabled={!checkedChatIds.length} onClick={() => setDeleteChatIds(checkedChatIds)} />
                                </Tooltip>
                                <Tooltip title="删除全部">
                                    <Button type="text" shape="circle" className="!h-8 !w-8 !min-w-8" style={iconButtonStyle} icon={<X className="size-4" />} disabled={!historySessions.length} onClick={() => setDeleteChatIds(historySessions.map((session) => session.id))} />
                                </Tooltip>
                            </>
                        ) : null}
                        <Tooltip title={view === "history" ? "返回对话" : "历史记录"}>
                            <Button type="text" shape="circle" className="!h-8 !w-8 !min-w-8" style={iconButtonStyle} icon={<History className="size-4" />} disabled={pasting} onClick={() => setView(view === "history" ? "chat" : "history")} />
                        </Tooltip>
                        <Tooltip title="新对话">
                            <Button
                                type="text"
                                shape="circle"
                                className="!h-8 !w-8 !min-w-8"
                                style={iconButtonStyle}
                                icon={<Plus className="size-4" />}
                                disabled={pasting || !hasMessages}
                                onClick={() => {
                                    startChatSession();
                                    setView("chat");
                                }}
                            />
                        </Tooltip>
                        <Tooltip title="AI设计师设置">
                            <Button type="text" shape="circle" className="!h-8 !w-8 !min-w-8" style={iconButtonStyle} icon={<Settings2 className="size-4" />} onClick={() => setSettingsOpen(true)} />
                        </Tooltip>
                        <Tooltip title="功能演示">
                            <Button type="text" shape="circle" className="!h-8 !w-8 !min-w-8" style={iconButtonStyle} icon={<CirclePlay className="size-4" />} aria-label="观看 AI 设计师演示" onClick={() => setGuideOpen(true)} />
                        </Tooltip>
                        <Tooltip title="收起对话">
                            <Button type="text" shape="circle" className="!h-8 !w-8 !min-w-8" style={iconButtonStyle} icon={<PanelRightClose className="size-4" />} disabled={pasting} aria-label="收起助手" onClick={collapse} />
                        </Tooltip>
                    </div>
                </div>

                <div
                    ref={messageListRef}
                    className="thin-scrollbar min-h-0 flex-1 space-y-4 overflow-y-auto p-3 [overflow-wrap:anywhere] sm:p-4"
                    onScroll={(event) => {
                        if (view !== "chat" || showCodexConnection) return;
                        const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
                        followMessagesRef.current = scrollHeight - scrollTop - clientHeight <= 2;
                    }}
                >
                    {showCodexConnection ? <CanvasCodexConnectView agent={codex} onChat={() => setView("chat")} /> : view === "history" ? (
                        <AssistantHistory
                            sessions={historySessions}
                            activeSession={activeSession}
                            checkedIds={checkedChatIds.filter((id) => historySessions.some((session) => session.id === id))}
                            onToggleChecked={(id, checked) => setCheckedChatIds((previous) => (checked ? [...new Set([...previous, id])] : previous.filter((item) => item !== id)))}
                            onOpen={(id) => {
                                commitSessions(sessionsRef.current, id);
                                resetComposer();
                                setView("chat");
                            }}
                            onRename={(id, title) => updateSession(id, (session) => ({ ...session, title, updatedAt: new Date().toISOString() }))}
                            onDelete={(id) => setDeleteChatIds([id])}
                        />
                    ) : messages.length ? (
                        <AssistantMessages messages={displayedMessages} nodeById={nodeById} connections={connections} onFocusNode={onFocusNode} onRetry={retryMessage} onSubmitChoice={!isRunning ? submit : undefined} onOpenConfig={() => openConfigDialog()} draftActions={draftActions} />
                    ) : (
                        <div className="flex h-full flex-col items-center justify-center px-8 text-center">
                            <div className="grid size-12 place-items-center rounded-2xl" style={{ background: theme.node.fill }}>
                                <Sparkles className="size-5" />
                            </div>
                            <div className="mt-4 text-base font-medium">{selectedImages.length ? `已选 ${selectedImages.length} 张图片` : "从一个想法开始"}</div>
                            {selectedImages.length ? (
                                <Button type="text" className="mt-2" icon={<Sparkles className="size-4" />} onClick={() => {
                                    const ids = [...new Set([...composerReferenceIds, ...selectedNodeIds])];
                                    setComposerReferenceIds(ids);
                                    setPrompt([prompt, ...resolveReferences(ids).filter((ref) => !composerReferenceIds.includes(ref.id)).map((ref) => `@${ref.label}`), "请为所选素材规划三种设计方向，先给方案，不要生成。"].filter(Boolean).join(" "));
                                }}>规划设计方案</Button>
                            ) : (
                                    <div className="mt-2 flex max-w-[264px] flex-col items-center">
                                        <div className="text-[13px] leading-6" style={{ color: theme.node.muted }}>
                                            <div>你放在画布上的图我都能看见</div>
                                            <div>想做什么图、想改哪里，直接告诉我就行</div>
                                        </div>
                                        <Button type="link" size="small" className="mt-1" icon={<CirclePlay className="size-3.5" />} onClick={() => setGuideOpen(true)}>看功能演示</Button>
                                        <div className="mt-3 grid w-full grid-cols-2 gap-2">
                                        {[
                                            { label: "改字", text: "把图上的标题改成「新品上市」，其他地方都别动" },
                                            { label: "去字去线", text: "帮我把图上的多余文字和分割线去掉，产品本身别动" },
                                            { label: "换底色", text: "把背景换成干净的浅米色，产品的颜色和细节不变" },
                                            { label: "借配色", text: "拿第一张图当底，把第二张图的配色套上去，构图和字都别变" },
                                        ].map((item) => (
                                            <Button
                                                key={item.label}
                                                size="small"
                                                shape="round"
                                                className="!w-full !text-xs"
                                                onClick={(event) => {
                                                    setPrompt(item.text);
                                                    const root = event.currentTarget.closest(".ant-drawer-content") || document;
                                                    requestAnimationFrame(() => {
                                                        (root.querySelector('div[contenteditable="true"][role="textbox"][aria-label*="@ 引用画布图片"]') as HTMLElement | null)?.focus();
                                                    });
                                                }}
                                            >
                                                {item.label}
                                            </Button>
                                        ))}
                                    </div>
                                    <div className="mt-4 w-full rounded-xl border border-dashed px-3 pb-3 pt-2.5" style={{ borderColor: theme.node.stroke, background: theme.node.panel }}>
                                        <div className="flex items-center justify-center gap-2" aria-hidden="true">
                                            <div className="relative size-[52px] overflow-hidden rounded-xl" style={{ background: theme.node.fill }}>
                                                <span className="absolute left-[19px] top-[10px] size-4 rounded-full" style={{ background: "#3f7de0" }} />
                                                <span className="absolute bottom-0 left-0 h-[22px] w-full" style={{ background: "#3cb598", opacity: 0.55 }} />
                                            </div>
                                            <div className="grid size-[52px] place-items-center rounded-xl border-2" style={{ background: theme.node.panel, borderColor: theme.toolbar.localAccent }}>
                                                <span className="size-6 rounded-md" style={{ background: "#d97e55", opacity: 0.8 }} />
                                            </div>
                                            <div className="relative size-[52px] overflow-hidden rounded-xl" style={{ background: theme.node.fill }}>
                                                <span className="absolute left-[15px] top-[10px] h-3.5 w-5 rounded-full" style={{ background: "#d19136" }} />
                                                <span className="absolute bottom-0 left-0 h-[22px] w-full" style={{ background: "#8b7fd4", opacity: 0.45 }} />
                                            </div>
                                            <div className="grid size-[52px] place-items-center rounded-xl text-xs" style={{ background: theme.node.fill, color: theme.node.text }}>
                                                <span className="opacity-50">+2</span>
                                            </div>
                                        </div>
                                        <div className="mt-2.5 text-xs leading-4" style={{ color: theme.node.muted }}>点一张画布上的图，告诉我怎么改</div>
                                    </div>
                                </div>
                            )}
                        </div>
                    )}
                </div>

                {(mode === "api" ? pendingDelete : codexConfirmations.length) ? (
                    <div className="thin-scrollbar max-h-[50%] shrink-0 space-y-2 overflow-y-auto pb-2">
                        {mode === "api" && pendingDelete ? <AssistantPanelCard title={`删除「${pendingDelete.title}」？`} actions={[
                            { label: "取消", onClick: () => settleDeleteConfirmation(false) },
                            { label: "确认删除", danger: true, onClick: () => settleDeleteConfirmation(true) },
                        ]}><div className="text-xs opacity-55">相关连线和任务记录将按现有逻辑清理</div></AssistantPanelCard> : null}
                        {mode === "codex" ? codexConfirmations.map((confirmation) => <AssistantPanelCard key={confirmation.id} title={confirmation.title} actions={confirmation.actions}>{confirmation.content}</AssistantPanelCard>) : null}
                    </div>
                ) : null}
                {view === "chat" && !showCodexConnection && !isRunning && (editSuggestion || draftImage || reviewTargets.length > 0 || inspectionIds.length > 0) && (
                    <div className="thin-scrollbar mx-3 flex gap-2 overflow-x-auto py-1">
                        {editSuggestion && editTarget && <ProductImageAction key={editTarget.id} suggestion={editSuggestion}
                            onMaskEdit={text => onMaskEdit(editTarget, text)} onGenerate={prompts => onProductImages(editTarget, prompts)} />}
                        {draftImage && <Button type="link" size="small" onClick={() => onFocusNode(draftImage.id)}>图片待生成，定位节点</Button>}
                        {reviewTargets.length === 1 && !composerReferenceIds.includes(reviewTargets[0].id) && (
                            <Button type="link" size="small" className="self-center" onClick={() => {
                                const [image] = resolveReferences([reviewTargets[0].id]);
                                if (!image) return void appMessage.info("请先选择一张已完成的图片");
                                consumedReferenceNodeClickVersionRef.current = referenceNodeClick.version;
                                setComposerReferenceIds([...composerReferenceIds, image.id]);
                                setPrompt("@" + image.label + " " + prompt);
                            }}>继续改图</Button>
                        )}
                        {inspectionIds.length > 0 && <Button type="text" size="small" className="self-center" icon={<Clapperboard size={14} />} onClick={() => {
                            const added = resolveReferences(inspectionIds.filter(id => !composerReferenceIds.includes(id)));
                            consumedReferenceNodeClickVersionRef.current = referenceNodeClick.version;
                            setComposerReferenceIds([...composerReferenceIds, ...added.map(item => item.id)]);
                            setPrompt([prompt, ...added.map(item => `@${item.label}`), prompt.includes(inspectionPrompt) ? "" : inspectionPrompt].filter(Boolean).join(" "));
                        }}>成品验收</Button>}
                        {reviewTargets.length > 1 ? <span className="text-xs opacity-65">选择一张成品图，提炼为 Skill</span> : reviewTargets.map((node) => (
                            <button type="button" key={node.id} title={node.title} className="flex shrink-0 items-center gap-2 rounded-md p-1 text-xs hover:opacity-75" style={{ color: theme.node.text }} onClick={() => onReviewSkill(node.id, undefined, selectComposerSkill)}>
                                <img src={node.metadata?.content} alt={node.title} className="size-7 rounded object-contain" />提炼为 Skill
                            </button>
                        ))}
                    </div>
                )}
                {view === "chat" && !showCodexConnection ? (
                    <CanvasAssistantComposer
                        quickInsert
                        prompt={prompt}
                        isRunning={isRunning}
                        codexControls={codexControls}
                        contextUsage={mode !== "codex" || activeSession?.contextUsage?.threadId === activeSession?.codexThreadId ? activeSession?.contextUsage : undefined}
                        references={composerReferences}
                        availableReferences={resourceReferences}
                        pendingReferences={pendingReferences}
                        selectedSkills={selectedSkills}
                        canvasNodes={nodes}
                        actionLog={actionLog}
                        agentConfig={agentConfig}
                        onAgentConfigChange={onAgentConfigChange}
                        onPromptChange={setPrompt}
                        onSkillSelect={selectComposerSkill}
                        onSkillRemove={removeComposerSkill}
                        onReferenceIdsChange={(ids) => {
                            consumedReferenceNodeClickVersionRef.current = referenceNodeClick.version;
                            for (const id of composerReferenceIds) if (!ids.includes(id)) dismissedReferences.current.add(id);
                            for (const id of ids) dismissedReferences.current.delete(id);
                            const removedSelectedIds = composerReferenceIds.filter((id) => selectedNodeIds.has(id) && !ids.includes(id));
                            if (removedSelectedIds.length) setRemovedReferenceIds((previous) => new Set([...previous, ...removedSelectedIds]));
                            setComposerReferenceIds(ids);
                        }}
                        onSubmit={submit}
                        onStop={() => abortRef.current?.abort()}
                        onOpenUpload={onOpenUpload}
                        onOpenAssets={onOpenAssets}
                        pasting={pasting}
                        onPasteImage={async (file) => {
                            setPendingPastes((count) => count + 1);
                            try {
                                return await onPasteImage(file);
                            } finally {
                                setPendingPastes((count) => count - 1);
                            }
                        }}
                    />
                ) : null}

                <Modal
                    title="AI设计师设置"
                    open={settingsOpen}
                    centered
                    width={520}
                    onCancel={() => setSettingsOpen(false)}
                    footer={<Button type="primary" onClick={() => setSettingsOpen(false)}>完成</Button>}
                >
                    {mode !== "codex" ? <div className="flex items-center justify-between gap-6 py-2">
                        <div className="min-w-0">
                            <div className="text-sm font-medium">文本模型</div>
                            <div className="mt-1 text-xs leading-5 opacity-55">AI设计师用它理解指令并操作画布，请在「模型与设置」中配置</div>
                        </div>
                        <Button size="small" type="link" onClick={() => { setSettingsOpen(false); openConfigDialog(); }}>去配置</Button>
                    </div> : null}
                    {mode !== "codex" ? <div className="flex items-center justify-between gap-6 py-2">
                        <div className="min-w-0">
                            <div className="text-sm font-medium">文本接口</div>
                            <div className="mt-1 text-xs leading-5 opacity-55">第三方中转多只支持 Chat；官方接口可用 Responses</div>
                        </div>
                        <Segmented
                            value={agentConfig.textApiMode}
                            options={[{ label: "Chat", value: "chat" }, { label: "Responses", value: "responses" }]}
                            onChange={(textApiMode) => onAgentConfigChange({ textApiMode: textApiMode as CanvasAgentConfig["textApiMode"] })}
                        />
                    </div> : null}
                    {mode !== "codex" ? <div className="flex items-center justify-between gap-6 py-2">
                        <div className="min-w-0">
                            <div className="text-sm font-medium">流式响应</div>
                            <div className="mt-1 text-xs leading-5 opacity-55">开启后以流式读取文本模型回复</div>
                        </div>
                        <Switch checked={agentConfig.textStreaming === true} onChange={(textStreaming) => onAgentConfigChange({ textStreaming })} />
                    </div> : null}
                    <div className="flex items-center justify-between gap-6 py-2">
                        <div className="min-w-0">
                            <div className="text-sm font-medium">自动生成图片/视频/音频</div>
                            <div className="mt-1 text-xs leading-5 opacity-55">{mode === "api" ? "普通生图和改图始终先确认提示词。Skill 按自身流程执行，开启后可自动提交生成。" : "开启后，Codex 可直接提交图片、视频和音频生成。"}</div>
                        </div>
                        <Switch checked={agentConfig.autoGenerateMedia} onChange={(autoGenerateMedia) => onAgentConfigChange({ autoGenerateMedia })} />
                    </div>
                </Modal>

                <Modal
                    title="删除对话记录？"
                    open={deleteChatIds.length > 0}
                    centered
                    onCancel={() => setDeleteChatIds([])}
                    footer={
                        <>
                            <Button onClick={() => setDeleteChatIds([])}>取消</Button>
                            <Button
                                danger
                                type="primary"
                                onClick={async () => {
                                    try {
                                        await removeSessions(deleteChatIds);
                                        setDeleteChatIds((current) => current === deleteChatIds ? [] : current);
                                    } catch (error) { appMessage.error(error instanceof Error ? error.message : "删除会话失败"); }
                                }}
                            >
                                删除
                            </Button>
                        </>
                    }
                >
                    <p className="text-sm opacity-60">将删除 {deleteChatIds.length} 条对话记录，此操作不可撤销</p>
                </Modal>

                <Modal title="AI 设计师 · 功能演示" open={guideOpen} onCancel={() => setGuideOpen(false)} width={860} footer={null} centered destroyOnHidden>
                    {guideOpen && <CanvasAgentGuide onUse={() => setGuideOpen(false)} />}
                </Modal>
            </motion.aside>
        </motion.div>
    );
});

function AssistantPanelCard({ title, children, actions }: { title: string; children: ReactNode; actions: PanelCardAction[] }) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    return <section className="mx-2 overflow-hidden rounded-xl border" style={{ background: theme.node.fill, borderColor: theme.node.stroke }} aria-label={title}>
        <div className="min-w-0 px-3 py-2.5">
            <div className="break-words text-sm font-medium">{title}</div>
            <div className="mt-1">{children}</div>
        </div>
        <div className="flex border-t" style={{ borderColor: theme.node.stroke }}>
            {actions.map((action, index) => <button key={action.label} type="button" className={cn("h-9 min-w-0 flex-1 cursor-pointer bg-transparent text-sm", index > 0 && "border-l", action.danger && "font-medium")} style={{ borderColor: theme.node.stroke, color: action.danger ? "#ef4444" : theme.node.text }} onClick={action.onClick}>{action.label}</button>)}
        </div>
    </section>;
}

const ASSISTANT_MARKDOWN_COMPONENTS: Components = {
    a: ({ node: _node, ...props }) => <a {...props} target="_blank" rel="noreferrer" className="font-medium underline underline-offset-4" />,
};

// 消息里的节点卡片通过 context 读最新节点：节点变化时只有这些卡片重渲染，消息不必重新解析。
const AssistantNodeMapContext = createContext<ReadonlyMap<string, CanvasNodeData>>(new Map());

const AssistantMarkdown = memo(function AssistantMarkdown({ children, components }: { children: string; components: Components }) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];

    return (
        <div
            className={cn(
                "min-w-0 whitespace-normal break-words",
                "[&_p]:my-2 [&_p:first-child]:mt-0 [&_p:last-child]:mb-0",
                "[&_h1]:mb-2 [&_h1]:mt-4 [&_h1]:text-lg [&_h1]:font-semibold [&_h1:first-child]:mt-0",
                "[&_h2]:mb-2 [&_h2]:mt-4 [&_h2]:text-base [&_h2]:font-semibold [&_h2:first-child]:mt-0",
                "[&_h3]:mb-1.5 [&_h3]:mt-3 [&_h3]:font-semibold [&_h3:first-child]:mt-0",
                "[&_h4]:my-2 [&_h4]:font-semibold",
                "[&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_li]:my-1",
                "[&_blockquote]:my-2 [&_blockquote]:border-l-2 [&_blockquote]:border-[color:var(--agent-markdown-border)] [&_blockquote]:pl-3 [&_blockquote]:opacity-80",
                "[&_hr]:my-3 [&_hr]:border-0 [&_hr]:border-t [&_hr]:border-[color:var(--agent-markdown-border)]",
                "[&_code]:rounded [&_code]:bg-[var(--agent-markdown-surface)] [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[0.85em]",
                "[&_pre]:my-2 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-[var(--agent-markdown-surface)] [&_pre]:p-3",
                "[&_pre_code]:bg-transparent [&_pre_code]:p-0",
                "[&_table]:my-2 [&_table]:w-full [&_table]:border-collapse [&_th]:border-b [&_th]:border-[color:var(--agent-markdown-border)] [&_th]:px-2 [&_th]:py-1.5 [&_th]:text-left [&_td]:border-b [&_td]:border-[color:var(--agent-markdown-border)] [&_td]:px-2 [&_td]:py-1.5",
            )}
            style={
                {
                    "--agent-markdown-surface": theme.toolbar.itemHover,
                    "--agent-markdown-border": theme.node.stroke,
                } as CSSProperties
            }
        >
            <ReactMarkdown remarkPlugins={[remarkGfm]} components={components} skipHtml>
                {children}
            </ReactMarkdown>
        </div>
    );
});

function getAssistantCanvasNode(node: ExtraProps["node"], text: string, nodeById: ReadonlyMap<string, CanvasNodeData>) {
    return node?.position?.start.line === node?.position?.end.line ? nodeById.get(text.trim()) : undefined;
}

function choiceOptionLabel(option: CanvasAssistantQuestion["options"][number]) {
    return typeof option === "string" ? option : option.label;
}

function choiceOptionDescription(option: CanvasAssistantQuestion["options"][number]) {
    return typeof option === "string" ? "" : option.description || "";
}

function AssistantChoiceCard({ questions, onSubmit }: { questions: CanvasAssistantQuestion[]; onSubmit: (text: string) => Promise<void> }) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const [questionIndex, setQuestionIndex] = useState(0);
    const [answers, setAnswers] = useState<Record<number, number>>({});
    const [custom, setCustom] = useState<Record<number, string>>({});
    const { question, hint, options } = questions[questionIndex];
    const answerText = (index: number) => {
        const selected = answers[index];
        return custom[index]?.trim() || (selected === undefined ? "" : choiceOptionLabel(questions[index].options[selected]));
    };
    const allAnswered = questions.every((_, index) => answers[index] !== undefined || Boolean(custom[index]?.trim()));

    return (
        <form className="my-2 grid w-full gap-1 rounded-2xl border p-2.5 text-sm" style={{ background: theme.node.panel, borderColor: theme.node.stroke, "--choice-hover": theme.toolbar.itemHover, "--choice-active": theme.toolbar.activeBg, "--choice-number-bg": theme.node.text, "--choice-number-text": theme.node.panel } as CSSProperties}
            onSubmit={(event) => {
                event.preventDefault();
                if (allAnswered) void onSubmit(questions.map((_, index) => answerText(index)).join("\n"));
            }}
        >
            <div className="mb-1 flex items-start justify-between gap-2 px-2">
                <span className="min-w-0 break-words font-medium">{question}</span>
                {questions.length > 1 ? (
                    <div className="flex shrink-0 items-center gap-1 text-xs">
                        <button type="button" aria-label="上一题" disabled={questionIndex === 0} className="cursor-pointer disabled:cursor-default disabled:opacity-30" onClick={() => setQuestionIndex(questionIndex - 1)}><ChevronRight className="size-4 rotate-180" /></button>
                        <span aria-live="polite">{questionIndex + 1}/{questions.length}</span>
                        <button type="button" aria-label="下一题" disabled={questionIndex === questions.length - 1} className="cursor-pointer disabled:cursor-default disabled:opacity-30" onClick={() => setQuestionIndex(questionIndex + 1)}><ChevronRight className="size-4" /></button>
                    </div>
                ) : null}
            </div>
            {hint ? <div className="px-2 pb-1 text-xs leading-5 opacity-60">{hint}</div> : null}
            {options.map((option, index) => (
                <label key={index} className="flex cursor-pointer items-start gap-2 rounded-lg px-2 py-1.5 leading-5 hover:not-has-checked:bg-[var(--choice-hover)] has-checked:bg-[var(--choice-active)] has-checked:inset-ring-1 has-checked:inset-ring-[var(--choice-number-bg)] has-focus-visible:outline">
                    <input type="radio" name="choice" className="peer sr-only" checked={answers[questionIndex] === index} onChange={() => setAnswers((previous) => ({ ...previous, [questionIndex]: index }))} />
                    <span aria-hidden="true" className="mt-0.5 grid h-4 min-w-4 shrink-0 place-items-center rounded-sm bg-[var(--choice-active)] px-0.5 text-[11px] leading-none peer-checked:bg-[var(--choice-number-bg)] peer-checked:text-[color:var(--choice-number-text)]">{index + 1}</span>
                    <span className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">
                        <span>{choiceOptionLabel(option)}</span>
                        {choiceOptionDescription(option) ? <span className="mt-0.5 block text-xs opacity-60">{choiceOptionDescription(option)}</span> : null}
                    </span>
                </label>
            ))}
            <input value={custom[questionIndex] || ""} onChange={(event) => setCustom((previous) => ({ ...previous, [questionIndex]: event.target.value }))} placeholder="输入自己的答案" aria-label="输入自己的答案" className="mx-2 mt-1 rounded-lg border bg-transparent px-2 py-1 text-xs outline-none placeholder:opacity-50" style={{ borderColor: theme.node.stroke, color: theme.node.text }} />
            <button type="submit" disabled={!allAnswered} className="mt-2! h-[26px] w-11 justify-self-end cursor-pointer rounded-lg text-xs! font-medium disabled:cursor-default disabled:opacity-40" style={{ background: theme.node.text, color: theme.node.panel }}>发送</button>
        </form>
    );
}

type DraftCardActions = { onPromptChange: (nodeId: string, prompt: string) => void; onGenerate: (nodeId: string, prompt: string) => Promise<{ ok?: boolean } | void> };
const AssistantDraftActionsContext = createContext<DraftCardActions>({ onPromptChange: () => {}, onGenerate: async () => {} });

const AssistantDraftImageCard = memo(function AssistantDraftImageCard({ node, connections, onFocusNode }: { node: CanvasNodeData; connections: CanvasConnection[]; onFocusNode: (nodeId: string) => void }) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const nodeById = useContext(AssistantNodeMapContext);
    const actions = useContext(AssistantDraftActionsContext);
    const { message: appMessage } = App.useApp();
    const prompt = node.metadata?.prompt || "";
    const displayPrompt = prompt.startsWith(IMAGE_MASK_EDIT_PROMPT_PREFIX) ? prompt.slice(IMAGE_MASK_EDIT_PROMPT_PREFIX.length) : prompt;
    const sections = useMemo(() => imagePromptSections(displayPrompt), [displayPrompt]);
    const [editing, setEditing] = useState(false);
    const [draftText, setDraftText] = useState(displayPrompt);
    const [submitting, setSubmitting] = useState(false);
    const submittingRef = useRef(false);
    const references = useMemo(() => {
        const ids = connections.filter(link => link.toNodeId === node.id).map(link => link.fromNodeId);
        return ids.map(id => nodeById.get(id)).filter((item): item is CanvasNodeData => Boolean(item && isCanvasImageNodeType(item.type) && item.metadata?.content));
    }, [connections, node.id, nodeById]);
    const status = node.metadata?.status || "idle";
    const busy = submitting || status === "loading" || status === "stopping";
    const failed = !busy && status === "error";

    const generate = async () => {
        if (submittingRef.current || busy) return;
        const text = (editing ? draftText : displayPrompt).trim();
        if (!text) return void appMessage.warning("请先填写提示词");
        submittingRef.current = true;
        setSubmitting(true);
        try {
            if (editing && text !== displayPrompt.trim()) actions.onPromptChange(node.id, text);
            const result = await actions.onGenerate(node.id, text);
            if (result && result.ok === false) return;
            setEditing(false);
        } catch (error) {
            appMessage.error(error instanceof Error ? error.message : "提交生成失败");
        } finally {
            submittingRef.current = false;
            setSubmitting(false);
        }
    };

    return (
        <section className="w-full overflow-hidden rounded-xl border" style={{ background: theme.node.panel, borderColor: theme.node.stroke, "--draft-card-hover": theme.toolbar.itemHover } as CSSProperties} aria-label="待生成图片">
            <div className="px-3 pt-2.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="min-w-0 truncate font-medium" title={node.title}>{node.title || "待生成图片"}</span>
                    <span className="flex shrink-0 items-center gap-1 opacity-60">
                        {node.metadata?.count || 1} 张 ·
                        {busy ? <><LoaderCircle className="size-3 motion-safe:animate-spin" />生成中…</> : failed ? "生成失败" : "待确认"}
                    </span>
                </div>
                {references.length ? (
                    <div className="mt-2 flex items-center gap-1.5 overflow-x-auto">
                        {references.slice(0, 5).map(ref => (
                            <button key={ref.id} type="button" title={`参考图：${ref.title || "图片"}（点击定位）`} onClick={() => onFocusNode(ref.id)} className="size-10 shrink-0 cursor-pointer overflow-hidden rounded-md border" style={{ borderColor: theme.node.stroke }}>
                                <img src={ref.metadata?.content} alt={ref.title || "参考图"} className="size-full object-cover" />
                            </button>
                        ))}
                    </div>
                ) : null}
                <div className="py-2" onKeyDown={event => event.stopPropagation()} onKeyUp={event => event.stopPropagation()}>
                    {editing ? (
                        <Input.TextArea autoFocus autoSize={{ minRows: 2, maxRows: 8 }} value={draftText} disabled={busy} onChange={event => setDraftText(event.target.value)} />
                    ) : sections ? (
                        <dl className="m-0 max-h-72 space-y-2 overflow-y-auto text-sm leading-5">
                            {sections.map(({ label, content }, index) => (
                                <div key={index} className="flex gap-3">
                                    <dt className="w-14 shrink-0 text-xs leading-5" style={{ color: theme.node.muted }}>{label}</dt>
                                    <dd className="m-0 min-w-0 whitespace-pre-wrap break-words">{content}</dd>
                                </div>
                            ))}
                        </dl>
                    ) : (
                        <p className="max-h-40 overflow-y-auto whitespace-pre-wrap break-words text-xs leading-5 opacity-85">{displayPrompt || "（未填写提示词）"}</p>
                    )}
                    {failed && node.metadata?.errorDetails ? <p className="mt-1 text-xs text-red-500">{node.metadata.errorDetails}</p> : null}
                </div>
            </div>
            <div className="flex border-t" style={{ borderColor: theme.node.stroke }}>
                {editing ? (
                    <button type="button" disabled={busy} className="h-9 flex-1 cursor-pointer bg-transparent text-xs hover:bg-[var(--draft-card-hover)] disabled:cursor-default disabled:opacity-40" style={{ color: theme.node.text }} onClick={() => { setDraftText(displayPrompt); setEditing(false); }}>取消</button>
                ) : (
                    <button type="button" disabled={busy} className="h-9 flex-1 cursor-pointer bg-transparent text-xs hover:bg-[var(--draft-card-hover)] disabled:cursor-default disabled:opacity-40" style={{ color: theme.node.text }} onClick={() => { setDraftText(displayPrompt); setEditing(true); }}>编辑</button>
                )}
                <button type="button" disabled={busy} className="h-9 flex-1 cursor-pointer border-l bg-transparent text-xs font-medium hover:bg-[var(--draft-card-hover)] disabled:cursor-default disabled:opacity-40" style={{ borderColor: theme.node.stroke, color: theme.node.text }} onClick={() => void generate()}>
                    {editing ? "保存并生图" : failed ? "重新生成" : "确认生图"}
                </button>
            </div>
        </section>
    );
});

function AssistantMessages({ messages, nodeById, connections, draftActions, onFocusNode, onRetry, onSubmitChoice, onOpenConfig }: { messages: CanvasAssistantMessage[]; nodeById: ReadonlyMap<string, CanvasNodeData>; connections: CanvasConnection[]; draftActions: DraftCardActions; onFocusNode: (nodeId: string) => void; onRetry: (message: CanvasAssistantMessage) => void; onSubmitChoice?: (text: string) => Promise<void>; onOpenConfig: () => void }) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const copyText = useCopyText();
    const markdownComponents = useMemo<Components>(() => ({
        ...ASSISTANT_MARKDOWN_COMPONENTS,
        code: ({ node, className, children, ...props }) => {
            const canvasNode = getAssistantCanvasNode(node, String(children), useContext(AssistantNodeMapContext));
            if (canvasNode) {
                const { Icon, label: typeLabel } = ASSISTANT_NODE_TYPE_META[canvasNode.type];
                const hasImage = isCanvasImageNodeType(canvasNode.type) && canvasNode.metadata?.content;
                return (
                    <span className="my-1 flex w-full min-w-0 items-center rounded-lg transition-opacity hover:opacity-80" style={{ background: theme.toolbar.itemHover }}>
                        <button type="button" onClick={() => onFocusNode(canvasNode.id)} className="flex min-w-0 flex-1 items-center gap-3 px-2 py-2 text-left outline-none" title={`定位到画布节点：${canvasNode.title || typeLabel}`}>
                            <span className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-md">
                                {hasImage ? <img src={canvasNode.metadata?.content} alt={canvasNode.title || typeLabel} className="size-full object-cover" /> : <Icon className="size-5 opacity-60" />}
                            </span>
                            <span className="min-w-0 flex-1 space-y-0.5">
                                <span className="block truncate text-sm font-medium leading-snug">{canvasNode.title || `${typeLabel}节点`}</span>
                                <span className="block truncate text-xs leading-snug opacity-50">{canvasNode.type === CanvasNodeType.Text ? canvasNode.metadata?.content || canvasNode.metadata?.prompt || "" : typeLabel}</span>
                            </span>
                            {canvasNode.metadata?.status && canvasNode.metadata.status !== "idle" ? <span className="size-1.5 shrink-0 rounded-full" style={{ background: ASSISTANT_NODE_STATUS_COLOR[canvasNode.metadata.status] || "transparent" }} /> : null}
                        </button>
                    </span>
                );
            }
            return <code {...props} className={className}>{children}</code>;
        },
    }), [onFocusNode, theme]);
    let previousUserSkills: CanvasAgentSkillSelection[] = [];

    return (
        <AssistantNodeMapContext.Provider value={nodeById}>
            <AssistantDraftActionsContext.Provider value={draftActions}>
            {messages.map((message) => {
                const submitChoice = message.role === "assistant" && message === messages.at(-1)
                    && (message.status === "waiting" || message.status === "success") ? onSubmitChoice : undefined;
                const questions = submitChoice ? message.questions : undefined;
                const running = message.status === "thinking" || message.status === "running";
                const draftImages = !running && message.role === "assistant"
                    ? (message.outputNodeIds ?? []).map(id => nodeById.get(id)).filter((item): item is CanvasNodeData => Boolean(item && item.type === CanvasNodeType.Image && !item.metadata?.content))
                    : [];
                const reasoning = message.reasoning?.trim();
                const showSkills = message.skillsSelected ?? Boolean(message.skills?.length && !sameSkillSelections(message.skills, previousUserSkills));
                if (message.role === "user") previousUserSkills = message.skills || [];
                return (
                    <div key={message.id} className={cn("flex flex-col gap-2", message.role === "user" ? "items-end" : "items-start")}>
                        {message.modelNotice && <div className="text-xs opacity-65">{message.modelNotice}</div>}
                        {running ? (
                            <div className="w-full text-sm">
                                <div role="status" className="flex items-center gap-1.5 opacity-75">
                                    <span className="inline-flex motion-safe:animate-spin" aria-hidden="true"><LoaderCircle className="size-3.5" /></span>
                                    {message.activity || "思考中…"}
                                </div>
                                {reasoning ? (
                                    <div className="relative mt-1.5 h-20 overflow-hidden leading-5 opacity-65">
                                        <div className="absolute inset-x-0 bottom-0 min-h-full whitespace-pre-wrap [overflow-wrap:anywhere]">{reasoning}</div>
                                    </div>
                                ) : null}
                            </div>
                        ) : reasoning ? (
                            <details className="group w-full text-[13px] opacity-75 motion-safe:[interpolate-size:allow-keywords] details-content:h-0 details-content:overflow-clip open:details-content:h-auto motion-safe:details-content:transition-[height,content-visibility] motion-safe:details-content:transition-discrete">
                                <summary className="group/title flex! w-fit cursor-pointer list-none items-center gap-1.5 text-sm [&::-webkit-details-marker]:hidden">
                                    <Brain className="size-3.5" /> 思考过程
                                    <ChevronRight className="size-3 opacity-0 motion-safe:transition-opacity group-hover/title:opacity-100 group-open:rotate-90 group-open:opacity-100" aria-hidden="true" />
                                </summary>
                                <div className="mt-1.5 whitespace-pre-wrap leading-5 [overflow-wrap:anywhere]">{reasoning}</div>
                            </details>
                        ) : null}
                        {message.text || questions?.length || (message.role === "user" && showSkills && message.skills?.length) ? (
                            <div
                                className={cn("whitespace-pre-wrap rounded-2xl py-2 text-sm leading-6", questions?.length ? "w-full" : "max-w-[88%]", message.role === "user" && "px-3")}
                                style={
                                    message.role === "user"
                                        ? { background: theme.toolbar.activeBg, color: theme.toolbar.activeText }
                                        : { color: theme.node.text }
                                }
                            >
                                {message.role === "assistant" ? (
                                    <AssistantMarkdown components={markdownComponents}>{message.text}</AssistantMarkdown>
                                ) : <UserMessageContent message={message} showSkills={showSkills} />}
                                {submitChoice && questions?.length ? <AssistantChoiceCard questions={questions} onSubmit={submitChoice} /> : null}
                            </div>
                        ) : null}
                        {!running && message.text ? (
                            <div className={cn("flex items-center gap-1", message.role === "assistant" && "-mt-3")}>
                                <Button shape="circle" size="small" style={{ borderColor: theme.node.stroke }} icon={<Copy className="size-3.5" />} onClick={() => copyText(message.text, "消息已复制")} title="复制" />
                                {message.role === "assistant" && (message.outputNodeIds?.length
                                    ? <Button size="small" type="link" onClick={() => onRetry(message)}>定位结果</Button>
                                    : <Button shape="circle" size="small" style={{ borderColor: theme.node.stroke }} icon={<RotateCcw className="size-3.5" />} onClick={() => onRetry(message)} title="重试" />)}
                                {message.role === "assistant" && message.text === AGENT_CONFIG_HINT ? <Button size="small" style={{ borderColor: theme.node.stroke }} icon={<Settings2 className="size-3.5" />} onClick={onOpenConfig}>去配置</Button> : null}
                            </div>
                        ) : null}
                        {draftImages.length ? (
                            <div className="flex w-full flex-col gap-2">
                                {draftImages.map(node => <AssistantDraftImageCard key={node.id} node={node} connections={connections} onFocusNode={onFocusNode} />)}
                            </div>
                        ) : null}
                    </div>
                );
            })}
            </AssistantDraftActionsContext.Provider>
        </AssistantNodeMapContext.Provider>
    );
}

function AssistantHistory({
    sessions,
    activeSession,
    checkedIds,
    onToggleChecked,
    onOpen,
    onRename,
    onDelete,
}: {
    sessions: CanvasAssistantSession[];
    activeSession: CanvasAssistantSession | null;
    checkedIds: string[];
    onToggleChecked: (id: string, checked: boolean) => void;
    onOpen: (id: string) => void;
    onRename: (id: string, title: string) => void;
    onDelete: (id: string) => void;
}) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const [editingId, setEditingId] = useState<string | null>(null);

    return (
        <div className="space-y-1">
            {sessions.map((session) => (
                <div key={session.id} className="group flex items-center gap-2 rounded-lg px-2 py-1.5 transition" style={session.id === activeSession?.id ? { background: theme.node.fill } : undefined}>
                    <input type="checkbox" className="size-4" style={{ accentColor: theme.node.text }} checked={checkedIds.includes(session.id)} onChange={(event) => onToggleChecked(session.id, event.target.checked)} />
                    <div className="min-w-0 flex-1 text-sm">
                        {editingId === session.id ? (
                            <input
                                autoFocus
                                defaultValue={session.title}
                                onBlur={(event) => {
                                    const title = event.currentTarget.value.trim();
                                    if (title && title !== session.title) onRename(session.id, title);
                                    setEditingId(null);
                                }}
                                onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
                                className="block w-full rounded-sm bg-transparent outline-none"
                                style={{ color: theme.node.text, boxShadow: `inset 0 0 0 1px ${theme.node.muted}` }}
                            />
                        ) : (
                            <button type="button" className="block w-full text-left" onClick={() => onOpen(session.id)}>
                                <span className="block truncate">{session.title}</span>
                            </button>
                        )}
                        <span className="block text-xs opacity-50">{session.messages.length} 条消息</span>
                    </div>
                    <Button type="text" shape="circle" size="small" className="opacity-0 transition group-hover:opacity-100" icon={<Pencil className="size-3.5" />} onClick={() => setEditingId(session.id)} title="重命名" />
                    <Button type="text" shape="circle" size="small" className="opacity-0 transition group-hover:opacity-100" icon={<Trash2 className="size-3.5" />} onClick={() => onDelete(session.id)} title="删除" />
                </div>
            ))}
        </div>
    );
}

const UserMessageContent = memo(function UserMessageContent({ message, showSkills }: { message: CanvasAssistantMessage; showSkills: boolean }) {
    const references = useMemo(() => message.references?.map(assistantToPromptReference) || [], [message.references]);
    return <CanvasPromptChipInput value={message.text} references={references} skills={showSkills ? message.skills : undefined} onChange={ignorePromptChange} readOnly />;
});

function ignorePromptChange() {}

function sameSkillSelections(left: CanvasAgentSkillSelection[] = [], right: CanvasAgentSkillSelection[] = []) {
    return left.length === right.length && left.every((skill, index) => skill.id === right[index]?.id && skill.source === right[index]?.source);
}

function nodeToReference(node: CanvasNodeData, resource: CanvasResourceReference): CanvasAssistantReference | null {
    const content = assistantReferenceContentFromNode(node);
    return content ? { id: node.id, type: node.type, title: node.title, label: resource.label, ...content } : null;
}

function createSession(provider: "api" | "codex"): CanvasAssistantSession {
    const now = new Date().toISOString();
    return {
        id: nanoid(),
        provider,
        title: "新对话",
        messages: [],
        agentState: createCanvasAgentState(),
        protocolMessages: [],
        createdAt: now,
        updatedAt: now,
    };
}
