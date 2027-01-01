export type Position = {
    x: number;
    y: number;
};

export type ViewportTransform = {
    x: number;
    y: number;
    k: number;
};

export enum CanvasNodeType {
    Image = "image",
    Panorama = "panorama",
    Text = "text",
    Config = "config",
    Video = "video",
    Audio = "audio",
    Director = "director",
    Group = "group",
}

export type CanvasNodeStatus = "idle" | "success" | "loading" | "stopping" | "stopped" | "error";
export type CanvasGenerationMode = "text" | "image" | "video" | "audio";
export type CanvasImageGenerationType = "generation" | "edit";

export type CameraControlOptions = {
    enabled: boolean;
    camera: string;
    lens: string;
    focalLength: number;
    aperture: number;
};

// 拆层得到的一层。图层组节点仍是图片节点：content 保留原图供缩略图、下载和助手上下文使用，layers 自下而上叠放显示
export type CanvasNodeLayer = {
    id: string;
    offsetX?: number;
    offsetY?: number;
    title: string;
    content: string;
    storageKey?: string;
    visible: boolean;
    naturalWidth?: number;
    naturalHeight?: number;
};

export type CanvasNodeMetadata = {
    content?: string;
    sourceUrl?: string;
    sourceImageUrl?: string;
    screenshotHash?: string;
    groupId?: string;
    composerContent?: string;
    prompt?: string;
    excludeUpstreamText?: boolean;
    status?: CanvasNodeStatus;
    errorDetails?: string;
    progressNote?: string;
    fontSize?: number;
    generationMode?: CanvasGenerationMode;
    generationType?: CanvasImageGenerationType;
    maskStorageKey?: string;
    feature?: string;
    retryWithCurrentImageInputs?: boolean;
    model?: string;
    workflowRef?: import("@/lib/workflow-channel").WorkflowRef;
    queued?: boolean;
    queuePosition?: number;
    channelId?: string;
    size?: string;
    quality?: string;
    imageOutputFormat?: string;
    count?: number;
    seconds?: string;
    vquality?: string;
    mode?: string;
    negativePrompt?: string;
    generateAudio?: string;
    characterOrientation?: string;
    watermark?: string;
    audioVoice?: string;
    audioFormat?: string;
    audioSpeed?: string;
    audioInstructions?: string;
    grokTtsVoice?: string;
    grokTtsLanguage?: string;
    grokTtsFormat?: string;
    grokTtsSpeed?: string;
    glmTtsVoice?: string;
    glmTtsFormat?: string;
    glmTtsSpeed?: string;
    mimoTtsVoice?: string;
    mimoTtsFormat?: string;
    mimoVoiceDesignPrompt?: string;
    geminiTtsVoice?: string;
    miniMaxTtsVoice?: string;
    miniMaxTtsFormat?: string;
    miniMaxTtsSpeed?: string;
    ucloudTtsVoice?: string;
    ucloudTtsLanguage?: string;
    ucloudTtsSpeed?: string;
    mimoVoiceCloneAudioNodeId?: string;
    referenceAudioNodeId?: string;
    references?: string[];
    naturalWidth?: number;
    naturalHeight?: number;
    freeResize?: boolean;
    isBatchRoot?: boolean;
    batchRootId?: string;
    batchChildIds?: string[];
    batchUsesReferenceImages?: boolean;
    primaryImageId?: string;
    imageBatchExpanded?: boolean;
    // 图层组面板被收起时记住：随项目保存，刷新或切走再切回仍保持收起，只点左下角角标展开
    layerPanelCollapsed?: boolean;
    storageKey?: string;
    mimeType?: string;
    bytes?: number;
    durationMs?: number;
    startedAt?: number;
    progress?: number;
    clientTaskId?: string;
    taskBackend?: "account" | "workflow";
    imageTaskId?: string;
    imageTaskResultId?: string;
    audioTaskId?: string;
    audioTaskResultId?: string;
    videoTaskId?: string;
    videoDraft?: boolean;
    videoDraftTaskId?: string;
    videoTaskVideoId?: string;
    videoTaskTranslation?: import("@/services/api/video").VideoResponse["translationSnapshot"];
    firstFrameNodeId?: string;
    lastFrameNodeId?: string;
    multiShot?: string;
    shotType?: string;
    klingImageNodeIds?: string[];
    klingMultiPrompt?: { textNodeId?: string; duration?: string }[];
    klingElementList?: { name?: string; description?: string; nodeIds?: string[] }[];
    cameraControl?: CameraControlOptions;
    panoramaSourcePrompt?: string;
    panoramaFinalPrompt?: string;
    panoramaProjection?: "equirectangular";
    layers?: CanvasNodeLayer[];
    // 该节点的图片任务是拆层任务：多图结果落为图层组，而不是平铺的批量子节点
    layerDecomposition?: boolean;
    // 像素编辑合成的节点：有图层，但下方仍保留 prompt 面板用于继续交给 AI 迭代
    pixelEditComposite?: boolean;
    directorProject?: unknown;
};

export type CanvasDirectorPanorama = {
    edgeId: string;
    sourceNodeId: string;
    imageUrl: string;
    fileName: string;
    projectionMode: "equirectangular" | "backdrop";
};

export type CanvasDirectorCapture = {
    dataUrl: string;
    fileName: string;
};

export type CanvasDirectorVideo = {
    blob: Blob;
    fileName: string;
    width: number;
    height: number;
    durationSeconds: number;
};

export type CanvasNodeData = {
    id: string;
    type: CanvasNodeType;
    title: string;
    position: Position;
    width: number;
    height: number;
    metadata?: CanvasNodeMetadata;
};

export type CanvasConnection = {
    id: string;
    fromNodeId: string;
    toNodeId: string;
    referenceOrder?: number;
};

export type CanvasAssistantReference = {
    id: string;
    type: CanvasNodeType;
    title: string;
    label?: string;
    dataUrl?: string;
    url?: string;
    storageKey?: string;
    mimeType?: string;
    text?: string;
};

export type InsertAssetPayload =
    | { kind: "text"; content: string; title: string; assetId?: string; source?: "asset" | "library" }
    | { kind: "image"; dataUrl: string; title: string; storageKey?: string; assetId?: string; width?: number; height?: number; bytes?: number; mimeType?: string; source?: "asset" | "library" }
    | { kind: "video"; url: string; title: string; storageKey?: string; assetId?: string; width?: number; height?: number; bytes?: number; mimeType?: string; source?: "asset" | "library" }
    | { kind: "audio"; url: string; title: string; storageKey?: string; assetId?: string; bytes?: number; mimeType?: string; durationMs?: number; source?: "asset" | "library" };

export type PendingAgentAsset = {
    nodeId: string;
    payload: InsertAssetPayload;
    reference: CanvasAssistantReference;
};

export type CanvasPendingAgentRequest = {
    prompt: string;
    assets: PendingAgentAsset[];
    skills: CanvasAgentSkillSelection[];
};

export type CanvasAssistantImage = {
    id: string;
    dataUrl: string;
    storageKey?: string;
    prompt: string;
    source?: "asset" | "library";
};

export type CanvasAgentSkillSelection = {
    id: string;
    name: string;
    source: "system" | "user";
};

export type CanvasActionType =
    | "create_node" | "update_prompt" | "update_config"
    | "create_connection" | "delete_connection" | "delete_node"
    | "generate" | "group" | "arrange" | "restore";

export type CanvasAction = {
    id: string;
    type: CanvasActionType;
    actor: "user" | "agent";
    at: string;
    summary: string;
    prompt?: string;
    status?: "success" | "failed" | "running";
};

export const MAX_CANVAS_AGENT_SKILLS = 5;

export type CanvasAgentPhase =
    | "intake"
    | "concept"
    | "script"
    | "breakdown"
    | "references"
    | "storyboard"
    | "video"
    | "audio"
    | "review"
    | "complete";

export type CanvasAgentConfig = {
    mode?: "api" | "codex";
    codexModel?: string;
    codexEffort?: string;
    textApiMode: "chat" | "responses";
    textStreaming?: boolean;
    textReasoningEnabled?: boolean;
    autoGenerateMedia: boolean;
    imageQuality: string;
    imageSize: string;
    videoQuality: string;
    videoSize: string;
};

export type CanvasAgentState = {
    phase: CanvasAgentPhase;
    brief?: string;
    targetDurationSeconds?: number;
    approvedPlan?: string;
    approvedNodeIds: string[];
    referenceNodeIds: string[];
    pendingTaskIds: string[];
    completedTaskIds: string[];
};

export type CanvasAgentContent =
    | string
    | Array<
        | { type: "text"; text: string }
        | { type: "image_url"; image_url: { url: string } }
    >;

export type CanvasAgentToolCall = {
    id: string;
    name: string;
    arguments: Record<string, unknown>;
    argumentsError?: string;
};

export type CanvasAgentProtocolMessage =
    | { role: "user" | "system"; content: CanvasAgentContent; contextCompaction?: string }
    | { role: "assistant"; content?: string; reasoningContent?: string; responseItems?: unknown[]; toolCalls?: CanvasAgentToolCall[] }
    | { role: "tool"; content: string; toolCallId: string; name: string };

export type CanvasAssistantMessageStatus = "thinking" | "running" | "waiting" | "success" | "error";

export type CanvasAssistantQuestionOption = string | { label: string; description?: string };

export type CanvasAssistantQuestion = {
    question: string;
    hint?: string;
    options: CanvasAssistantQuestionOption[];
};

export type CanvasAssistantMessage = {
    id: string;
    role: "user" | "assistant";
    text: string;
    questions?: CanvasAssistantQuestion[];
    status?: CanvasAssistantMessageStatus;
    activity?: string;
    reasoning?: string;
    references?: CanvasAssistantReference[];
    outputNodeIds?: string[];
    pendingImageReview?: {
        canvasId: string;
        userId: string;
        targets: { id: string; taskId: string }[];
        sources: string[];
        goal: string;
        checks: string[];
    };
    modelNotice?: string;
    images?: CanvasAssistantImage[];
    skills?: CanvasAgentSkillSelection[];
    skillsSelected?: boolean;
};

export type CanvasAgentJsonFallbackMode = "structured-json" | "prompt-json";
export type CanvasAgentToolMode = "native" | CanvasAgentJsonFallbackMode;

/** 原生工具调用不可用时的下一档兼容协议：native → structured-json → prompt-json。 */
export function nextCanvasAgentToolFallbackMode(mode: CanvasAgentToolMode): CanvasAgentToolMode | null {
    return mode === "native" ? "structured-json" : mode === "structured-json" ? "prompt-json" : null;
}

export type CanvasAgentContextUsage = { tokens: number; contextWindow?: number | null; threadId?: string };

export type CanvasAssistantSession = {
    provider?: "api" | "codex";
    codexThreadId?: string;
    codexServiceId?: string;
    id: string;
    title: string;
    messages: CanvasAssistantMessage[];
    agentState: CanvasAgentState;
    protocolMessages: CanvasAgentProtocolMessage[];
    jsonToolFallbackKey?: string;
    jsonToolFallbackMode?: CanvasAgentJsonFallbackMode;
    activeSkills?: CanvasAgentSkillSelection[];
    contextCheckpoint?: string;
    contextUsage?: CanvasAgentContextUsage;
    createdAt: string;
    updatedAt: string;
};

export type ConnectionHandle = {
    nodeId: string;
    handleType: "source" | "target";
};

export type SelectionBox = {
    startWorldX: number;
    startWorldY: number;
    currentWorldX: number;
    currentWorldY: number;
    additive: boolean;
    initialSelectedNodeIds: string[];
};

export type ContextMenuState =
    | { type: "canvas"; x: number; y: number }
    | {
        type: "node";
        x: number;
        y: number;
        nodeId: string;
    }
    | {
        type: "connection";
        x: number;
        y: number;
        connectionId: string;
    };
