import { isGlmTtsModel } from "@/lib/audio-generation";
import { isGrok2APITtsConfig } from "@/lib/grok-tts";
import { isGeminiConfig, isGeminiTtsModel } from "@/lib/gemini";
import { type AiConfig } from "@/stores/use-config-store";
import { CanvasNodeType, type CanvasAgentState, type CanvasConnection, type CanvasNodeData, type ViewportTransform } from "../types";

export type CanvasAgentContextNode = {
    id: string;
    type: CanvasNodeType;
    title: string;
    bounds: { x: number; y: number; width: number; height: number };
    text?: string;
    mediaUrl?: string;
    hasMedia?: boolean;
    status?: string;
    prompt?: string;
    truncated?: boolean;
    model?: string;
    size?: string;
    seconds?: string;
    generateAudio?: string;
    taskId?: string;
    error?: string;
    groupId?: string;
};

export type CanvasAgentContext = {
    project: {
        id: string;
        title: string;
        nodeCount: number;
        connectionCount: number;
    };
    agentState: CanvasAgentState;
    selectedNodeIds: string[];
    view?: CanvasAgentView;
    nodes: CanvasAgentContextNode[];
    connections: CanvasConnection[];
    generation: {
        autoGenerateMedia: boolean;
        textModel: string;
        imageModel: string;
        videoModel: string;
        audioModel: string;
        imageQuality: string;
        imageSize: string;
        videoQuality: string;
        videoSize: string;
        imageCount: string;
        videoSeconds: string;
        videoGenerateAudio: string;
        audioVoice: string;
        audioLanguage: string;
        audioFormat: string;
        audioSpeed: string;
    };
    tasks: Array<{
        nodeId: string;
        type: CanvasNodeType;
        status: string;
        taskId: string;
        progress?: number;
        error?: string;
    }>;
};

type BuildCanvasAgentContextInput = {
    projectId: string;
    projectTitle: string;
    nodes: CanvasNodeData[];
    connections: CanvasConnection[];
    selectedNodeIds: Iterable<string>;
    view?: CanvasAgentView;
    config: AiConfig;
    autoGenerateMedia: boolean;
    agentState: CanvasAgentState;
};

const MAX_CONTEXT_NODES = 120;
const MAX_TEXT_LENGTH = 4000;

// 批次父节点只展示首张预览，交付顺序以子图为准。
export function designerOutputIds(ids: string[], nodes: ReadonlyMap<string, CanvasNodeData>) {
    return [...new Set(ids.flatMap(id => {
        const data = nodes.get(id)?.metadata;
        return data?.isBatchRoot && data.batchChildIds?.length ? data.batchChildIds : [id];
    }))];
}

type CanvasAgentView = {
    x: number;
    y: number;
    width: number;
    height: number;
    zoom: number;
    visibleNodeIds: string[];
    visibleCount: number;
};

// 视野不含舞台为平移预挂载的屏外区域。
export function canvasAgentView(nodes: CanvasNodeData[], hidden: ReadonlySet<string>, viewport: ViewportTransform, size: { width: number; height: number }): CanvasAgentView {
    const { k } = viewport;
    const x = -viewport.x / k;
    const y = -viewport.y / k;
    const width = size.width / k;
    const height = size.height / k;
    const visible = nodes.filter(node => !hidden.has(node.id)
        && node.position.x < x + width && node.position.x + node.width > x
        && node.position.y < y + height && node.position.y + node.height > y);
    return { x, y, width, height, zoom: k, visibleNodeIds: visible.map(node => node.id), visibleCount: visible.length };
}

export function canvasAgentBounds(node: CanvasNodeData) {
    return { x: node.position.x, y: node.position.y, width: node.width, height: node.height };
}

// 只有明确指向画布且该象限内仅有一张可用图片时，才自动附上原图。
export function canvasCornerImage(text: string, context: CanvasAgentContext) {
    const corners = text.match(/[左右][上下]角/g);
    if (!text.includes("画布") || corners?.length !== 1) return;
    return imageAtCanvasCorner(corners[0].slice(0, 2), context);
}

export function imageAtCanvasCorner(corner: string, context: CanvasAgentContext) {
    const view = context.view;
    if (!["左上", "右上", "左下", "右下"].includes(corner) || !view || view.visibleCount !== view.visibleNodeIds.length) return;
    const indexed = new Set(context.nodes.map(node => node.id));
    if (view.visibleNodeIds.some(id => !indexed.has(id))) return;
    const [horizontal, vertical] = corner;
    const visible = new Set(view.visibleNodeIds);
    const candidates = context.nodes.filter(node => {
        if (!visible.has(node.id) || node.type !== CanvasNodeType.Image || !node.hasMedia) return false;
        const { x, y, width, height } = node.bounds;
        const dx = x + width / 2 - (view.x + view.width / 2);
        const dy = y + height / 2 - (view.y + view.height / 2);
        return (horizontal === "左" ? dx < 0 : dx > 0) && (vertical === "上" ? dy < 0 : dy > 0);
    });
    if (candidates.length === 1 && !["loading", "error"].includes(candidates[0].status || "")) return candidates[0].id;
}

export function canvasAgentWindow(nodes: CanvasNodeData[], selected: Iterable<string>, view?: CanvasAgentView, priority: Iterable<string> = []) {
    const byId = new Map(nodes.map(node => [node.id, node]));
    const order = new Set([...selected, ...(view?.visibleNodeIds ?? []), ...priority, ...byId.keys()]);
    const orderedNodes: CanvasNodeData[] = [];
    for (const id of order) {
        const node = byId.get(id);
        if (node) orderedNodes.push(node);
        if (orderedNodes.length === MAX_CONTEXT_NODES) break;
    }
    const includedIds = new Set(orderedNodes.map(node => node.id));
    return { orderedNodes, includedIds, view: view && { ...view, visibleNodeIds: view.visibleNodeIds.filter(id => includedIds.has(id)) } };
}

export function buildCanvasAgentContext(input: BuildCanvasAgentContextInput): CanvasAgentContext {
    const selectedNodeIds = Array.from(input.selectedNodeIds);
    const anchors = [...input.agentState.referenceNodeIds, ...selectedNodeIds, ...input.agentState.approvedNodeIds];
    // 在视野节点占满窗口之前保留引用分支，连线存储顺序不影响追溯。
    const upstream = new Set(anchors);
    for (let depth = 0; depth < 3 && upstream.size < MAX_CONTEXT_NODES; depth++) {
        const parents = input.connections.filter(edge => upstream.has(edge.toNodeId) && !upstream.has(edge.fromNodeId));
        if (!parents.length) break;
        for (const edge of parents) upstream.add(edge.fromNodeId);
    }
    const prioritizedIds = new Set(anchors);
    input.connections.forEach((connection) => {
        if (prioritizedIds.has(connection.fromNodeId) || prioritizedIds.has(connection.toNodeId)) {
            prioritizedIds.add(connection.fromNodeId);
            prioritizedIds.add(connection.toNodeId);
        }
    });
    input.nodes.forEach((node) => {
        if (node.metadata?.status === "loading" || node.metadata?.status === "error") prioritizedIds.add(node.id);
    });

    const { orderedNodes, includedIds, view } = canvasAgentWindow(input.nodes, upstream, input.view, prioritizedIds);
    const videoModel = input.config.videoModel || input.config.model;
    const audioModel = input.config.audioModel;
    const audioConfig = { ...input.config, model: audioModel, activeChannelId: input.config.audioChannelId || input.config.activeChannelId };
    const grokTts = isGrok2APITtsConfig(audioConfig, audioModel);

    return {
        project: {
            id: input.projectId,
            title: input.projectTitle,
            nodeCount: input.nodes.length,
            connectionCount: input.connections.length,
        },
        agentState: input.agentState,
        selectedNodeIds,
        view,
        nodes: orderedNodes.map(summarizeNode),
        connections: input.connections.filter((connection) => includedIds.has(connection.fromNodeId) && includedIds.has(connection.toNodeId)),
        generation: {
            autoGenerateMedia: input.autoGenerateMedia,
            textModel: input.config.textModel || input.config.model,
            imageModel: input.config.imageModel || input.config.model,
            videoModel,
            audioModel,
            imageQuality: input.config.quality,
            imageSize: input.config.size,
            videoQuality: input.config.vquality,
            videoSize: input.config.videoSize,
            imageCount: input.config.canvasImageCount || input.config.count,
            videoSeconds: input.config.videoSeconds,
            videoGenerateAudio: input.config.videoGenerateAudio,
            audioVoice: isGeminiTtsModel(audioModel) && isGeminiConfig(audioConfig, audioModel) ? input.config.geminiTtsVoice : isGlmTtsModel(audioModel) ? input.config.glmTtsVoice : grokTts ? input.config.grokTtsVoice : input.config.audioVoice,
            audioLanguage: grokTts ? input.config.grokTtsLanguage : "",
            audioFormat: isGlmTtsModel(audioModel) ? input.config.glmTtsFormat : grokTts ? input.config.grokTtsFormat : input.config.audioFormat,
            audioSpeed: isGlmTtsModel(audioModel) ? input.config.glmTtsSpeed : grokTts ? input.config.grokTtsSpeed : input.config.audioSpeed,
        },
        tasks: orderedNodes.flatMap((node) => {
            const taskId = mediaTaskId(node);
            if (!taskId) return [];
            return [
                {
                    nodeId: node.id,
                    type: node.type,
                    status: node.metadata?.status || "idle",
                    taskId,
                    progress: node.metadata?.progress,
                    error: node.metadata?.errorDetails,
                },
            ];
        }),
    };
}

export function serializeCanvasAgentContext(context: CanvasAgentContext) {
    return JSON.stringify(context);
}

function summarizeNode(node: CanvasNodeData): CanvasAgentContextNode {
    const content = node.metadata?.content || "";
    const isText = node.type === CanvasNodeType.Text;
    const mediaUrl = !isText && content && !content.startsWith("data:") ? content : undefined;
    return {
        id: node.id,
        type: node.type,
        title: node.title,
        bounds: canvasAgentBounds(node),
        text: isText && content ? content.slice(-MAX_TEXT_LENGTH) : undefined,
        mediaUrl,
        hasMedia: !isText ? Boolean(content) : undefined,
        status: node.metadata?.status,
        prompt: node.metadata?.prompt?.slice(-MAX_TEXT_LENGTH),
        truncated: (node.metadata?.prompt || (isText ? content : "")).length > MAX_TEXT_LENGTH || undefined,
        model: node.metadata?.model,
        size: node.metadata?.size,
        seconds: node.metadata?.seconds,
        generateAudio: node.metadata?.generateAudio,
        taskId: mediaTaskId(node) || undefined,
        error: node.metadata?.errorDetails,
        groupId: node.metadata?.groupId,
    };
}

function mediaTaskId(node: CanvasNodeData) {
    if (node.type === CanvasNodeType.Video) return node.metadata?.videoTaskId || "";
    if (node.type === CanvasNodeType.Audio) return node.metadata?.audioTaskId || "";
    if (node.type === CanvasNodeType.Image || node.type === CanvasNodeType.Panorama) return node.metadata?.imageTaskId || "";
    return "";
}
