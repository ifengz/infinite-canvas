import type { ModelChannelProtocol } from "@/lib/model-channel";
import type { ModelCapabilities, ModelCapability } from "@/stores/use-config-store";
import type { WorkflowEntry, WorkflowSummary } from "@/lib/workflow-channel";
import { apiDelete, apiGet, apiPost, compactApiParams } from "@/services/api/request";
import type { Prompt, PromptListResponse } from "@/services/api/prompts";
import type { AgentSkill, AgentSkillFile } from "@/services/api/agent-skills";

export type AdminPromptCategory = {
    category: string;
    name: string;
    description: string;
    file: string;
    githubUrl: string;
    sourceUrl?: string;
    fieldMap?: Record<string, string>;
    remote: boolean;
    builtIn?: boolean;
    enabled?: boolean;
    updatedAt?: string;
};

export type DesktopDashboard = {
    address: string;
    enabled: boolean;
    online: boolean;
    state: string;
    checkedAt: string;
    active: string;
    positions: Record<string, number>;
    success: number;
    failed: number;
    average: number;
    tasks: { items: AdminImageTask[]; total: number };
};

export type DesktopDetail = { task: AdminImageTask; project?: string; original?: string; inputError?: string; saved?: boolean; layerTitles?: string[] };

const desktopPath = "/api/admin/gemini-desktop";

export function desktopDashboard(token: string, query: { keyword: string; type: string; date: string; page: number }, signal: AbortSignal) {
    return apiGet<DesktopDashboard>(desktopPath, { ...query, pageSize: 12 }, token, signal);
}

export function desktopDetail(token: string, id: string, signal: AbortSignal) {
    return apiGet<DesktopDetail>(desktopPath, { id }, token, signal);
}

export function desktopAction(token: string, action: "probe" | "save" | "retry" | "cancel", input: { address?: string; enabled?: boolean; id?: string }) {
    return apiPost<string>(desktopPath, { ...input, action }, token);
}

export type AdminUser = {
    id: string;
    username: string;
    email: string;
    displayName: string;
    avatarUrl: string;
    role: "user" | "admin";
    credits: number;
    linuxDoId: string;
    status: "active" | "ban";
    lastLoginAt: string;
    createdAt: string;
    updatedAt: string;
};

export type AdminUserListResponse = {
    items: AdminUser[];
    total: number;
};

export type AdminCreditLog = {
    id: string;
    userId: string;
    userDisplayName: string;
    type: string;
    amount: number;
    balance: number;
    relatedId: string;
    remark: string;
    extra: string;
    createdAt: string;
};

export type AdminCreditLogListResponse = {
    items: AdminCreditLog[];
    total: number;
};

export type AdminUserQuery = {
    keyword?: string;
    page?: number;
    pageSize?: number;
};

export async function fetchAdminUsers(token: string, query: AdminUserQuery = {}) {
    return apiGet<AdminUserListResponse>("/api/admin/users", compactApiParams(query), token);
}

export async function saveAdminUser(token: string, user: Partial<AdminUser> & { password?: string }) {
    return apiPost<AdminUser>("/api/admin/users", user, token);
}

export async function adjustAdminUserCredits(token: string, id: string, credits: number) {
    return apiPost<AdminUser>(`/api/admin/users/${encodeURIComponent(id)}/credits`, { credits }, token);
}

export async function deleteAdminUser(token: string, id: string) {
    return apiDelete<boolean>(`/api/admin/users/${encodeURIComponent(id)}`, token);
}

export async function fetchAdminCreditLogs(token: string, query: AdminUserQuery & { date?: string } = {}) {
    return apiGet<AdminCreditLogListResponse>("/api/admin/credit-logs", compactApiParams(query), token);
}

export async function saveAdminCreditLog(token: string, log: Partial<AdminCreditLog>) {
    return apiPost<AdminCreditLog>("/api/admin/credit-logs", log, token);
}

export async function deleteAdminCreditLog(token: string, id: string) {
    return apiDelete<boolean>(`/api/admin/credit-logs/${encodeURIComponent(id)}`, token);
}

export async function fetchAdminPromptCategories(token: string) {
    return apiGet<AdminPromptCategory[]>("/api/admin/prompt-categories", undefined, token);
}

/** 新增或更新提示词来源配置。 */
export async function saveAdminPromptCategory(token: string, category: Partial<AdminPromptCategory> & { isNew?: boolean }) {
    return apiPost<AdminPromptCategory[]>("/api/admin/prompt-categories", category, token);
}

/** 删除自定义提示词来源配置。 */
export async function deleteAdminPromptCategory(token: string, category: string) {
    return apiDelete<AdminPromptCategory[]>(`/api/admin/prompt-categories/${encodeURIComponent(category)}`, token);
}

export async function syncAdminPromptCategory(token: string, category: string) {
    return apiPost<AdminPromptCategory[]>("/api/admin/prompt-categories/sync", { category }, token);
}

export async function syncAdminPromptCategoriesAll(token: string) {
    return apiPost<AdminPromptCategory[]>("/api/admin/prompt-categories/sync-all", {}, token);
}

export type AdminPromptQuery = {
    keyword?: string;
    category?: string;
    tag?: string[];
    page?: number;
    pageSize?: number;
};

export type AdminAsset = {
    id: string;
    title: string;
    type: "text" | "image" | "video" | "audio";
    coverUrl: string;
    tags: string[];
    category: string;
    description: string;
    content: string;
    url: string;
    createdAt: string;
    updatedAt: string;
};

export type AdminAssetListResponse = {
    items: AdminAsset[];
    tags: string[];
    total: number;
};

export async function fetchAdminPrompts(token: string, query: AdminPromptQuery = {}) {
    return apiGet<PromptListResponse>("/api/admin/prompts", compactApiParams(query), token);
}

export async function saveAdminPrompt(token: string, prompt: Partial<Prompt>) {
    return apiPost<Prompt>("/api/admin/prompts", prompt, token);
}

export async function deleteAdminPrompt(token: string, id: string) {
    return apiDelete<boolean>(`/api/admin/prompts/${encodeURIComponent(id)}`, token);
}

export async function deleteAdminPrompts(token: string, ids: string[]) {
    return apiPost<boolean>("/api/admin/prompts/batch-delete", { ids }, token);
}

export function fetchAdminAgentSkills(token: string) {
    return apiGet<AgentSkill[]>("/api/admin/agent-skills", undefined, token);
}

export function saveAdminAgentSkill(token: string, skill: Partial<AgentSkill>) {
    return apiPost<AgentSkill>("/api/admin/agent-skills", skill, token);
}

export function fetchAdminAgentSkillFiles(token: string, id: string) {
    return apiGet<AgentSkillFile[]>(`/api/admin/agent-skills/${encodeURIComponent(id)}/files`, undefined, token);
}

export function deleteAdminAgentSkill(token: string, id: string) {
    return apiDelete<boolean>(`/api/admin/agent-skills/${encodeURIComponent(id)}`, token);
}

export type AdminAssetQuery = {
    keyword?: string;
    type?: string;
    tag?: string[];
    page?: number;
    pageSize?: number;
};

export async function fetchAdminAssets(token: string, query: AdminAssetQuery = {}) {
    return apiGet<AdminAssetListResponse>("/api/admin/assets", compactApiParams(query), token);
}

export async function saveAdminAsset(token: string, asset: Partial<AdminAsset>) {
    return apiPost<AdminAsset>("/api/admin/assets", asset, token);
}

export async function deleteAdminAsset(token: string, id: string) {
    return apiDelete<boolean>(`/api/admin/assets/${encodeURIComponent(id)}`, token);
}

export type AdminModelChannelBilling = {
    unit?: "image" | "request" | "second";
    pointsPerUnit?: number;
    pointsPerCny?: number;
    unitPriceCny?: number;
    costPath?: string;
    note?: string;
};

export type AdminModelChannel = {
    id: string;
    protocol: ModelChannelProtocol;
    name: string;
    baseUrl: string;
    apiKey: string;
    apiKeys?: string[];
    headers?: Record<string, string>;
    models: string[];
    modelCapabilities?: ModelCapabilities;
    parameterTranslation?: string;
    costProvider?: string;
    billing?: AdminModelChannelBilling;
    weight: number;
    timeout: number;
    enabled: boolean;
    remark: string;
    uploadApiKey?: string;
    bridgeId?: string;
    comfyMode?: string;
    comfyUrl?: string;
    workflowDir?: string;
    workflows?: WorkflowEntry[];
};

export type AdminPublicModelChannelSettings = {
    availableModels: string[];
    visionModels: string[];
    availableWorkflows: string[];
    modelCosts: AdminModelCost[];
    modelPrices: AdminModelPrice[];
    modelDescriptions?: Record<string, string>;
    channels: AdminPublicModelChannelInfo[];
    defaultModel: string;
    defaultImageModel: string;
    defaultVideoModel: string;
    defaultTextModel: string;
    defaultLayerModel: string;
    desktopEnabled?: boolean;
    defaultAgentModel: string;
    defaultAgentFallbackModel: string;
    defaultAgentImageModel: string;
    defaultPromptModel: string;
    promptThinkingEnabled?: boolean;
    defaultAudioModel: string;
    systemPrompt: string;
    systemPrompts: {
        image: string;
        video: string;
        text: string;
        workflow: string;
        workflowAgent: string;
    };
    allowCustomChannel: boolean;
    allowUserRemoteChannel: boolean;
};

export type AdminModelCost = {
    model: string;
    resolution?: string;
    credits: number;
};

export type AdminModelPrice = {
    model: string;
    provider?: string;
    resolution?: string;
    quality?: string;
    unitPrice: number;
    source?: string;
    updatedAt?: string;
};

export type AdminModelPriceSync = {
    enabled: boolean;
    cron: string;
    lastSyncAt?: string;
    lastSyncNote?: string;
};

export type AdminPublicModelChannelInfo = {
	parameterTranslationModels?: string[];
    id: string;
    protocol: AdminModelChannel["protocol"];
    name: string;
    baseUrl: string;
    models: string[];
    modelCapabilities?: ModelCapabilities;
    costProvider?: string;
    weight: number;
    timeout: number;
    enabled: boolean;
    remark: string;
    workflows?: WorkflowSummary[];
};

export type AdminPublicSettings = {
    modelChannel: AdminPublicModelChannelSettings;
    auth: {
        allowRegister: boolean;
        linuxDo: {
            enabled: boolean;
        };
    };
    storage: {
        mode: string;
        allowUserProvider: boolean;
    };
};

export type AdminStorageProvider = {
    id: string;
    name: string;
    type: "s3" | "webdav";
    endpoint: string;
    allowPrivateNetwork?: boolean;
    region: string;
    bucket: string;
    bucketInHost: boolean;
    accessKeyId: string;
    secretAccessKey: string;
    publicBaseUrl: string;
    pathPrefix: string;
    username: string;
    password: string;
    weight: number;
    enabled: boolean;
    ownerUserId: string;
    capacityBytes: number;
    capacityCheckedAt: string;
    capacityExceeded: boolean;
};

export type AdminComfyUISetting = {
    name: string;
    enabled: boolean;
    url: string;
    timeout: number;
    workflows: WorkflowEntry[];
};

export type AdminPrivateSettings = {
    channels: AdminModelChannel[];
    comfyui: AdminComfyUISetting;
    promptSync: {
        enabled: boolean;
        cron: string;
    };
    modelPriceSync: AdminModelPriceSync;
    aiLog: {
        localDirectReportEnabled: boolean;
        cleanup: {
            enabled: boolean;
            retentionDays: number;
            cron: string;
        };
    };
    auth: {
        linuxDo: {
            clientId: string;
            clientSecret: string;
        };
    };
    storage: {
        mode: string;
        allowUserProvider: boolean;
        allowUserGlobalProvider: boolean;
        autoSyncAllAssets: boolean;
        providers: AdminStorageProvider[];
        roundRobinCursor: number;
        capacityCheck: {
            enabled: boolean;
            cron: string;
        };
        capacityLimitBytes: number;
    };
};

export type AdminAICallLog = {
    id: string;
    userId: string;
    userDisplayName: string;
    endpoint: string;
    method: string;
    model: string;
    channelId: string;
    channelName: string;
    status: number;
    failed: boolean;
    durationMs: number;
    credits: number;
    requestBody: string;
    responseBody: string;
    error: string;
    createdAt: string;
};

export type AdminAICallLogListResponse = {
    items: AdminAICallLog[];
    total: number;
};

export async function fetchAdminAICallLogs(token: string, query: AdminUserQuery = {}) {
    return apiGet<AdminAICallLogListResponse>("/api/admin/ai-logs", compactApiParams(query), token);
}

export type UsageSummary = Pick<AdminImageTask, "userId" | "userDisplayName" | "model" | "channelId" | "channelName"> & {
    kind: string;
    date: string;
    count: number;
    actual: number;
    estimated: number;
    actualCount: number;
    estimatedCount: number;
};

export async function fetchAdminUsage(token: string, from: string, to: string) {
    const rows = await apiGet<UsageSummary[]>("/api/admin/ai-logs", { type: "usage", from, to }, token);
    if (!Array.isArray(rows)) throw new Error("使用统计响应格式异常，请检查后端版本后刷新");
    return rows;
}

type TaskQuery = AdminUserQuery & { date?: string; from?: string; to?: string };

async function* exportTaskPages<Task extends { id: string }>(path: string, token: string, query: TaskQuery, total: number) {
    const seen = new Set<string>();
    const pageSize = 50;
    for (let page = 1; seen.size < total; page++) {
        const batch = await apiGet<Task[]>(path, compactApiParams({ ...query, page, pageSize }), token);
        if (batch.length !== Math.min(pageSize, total - seen.size)) throw new Error("记录数量已变化，请重新查询后导出");
        for (const row of batch) {
            if (!row.id || seen.has(row.id)) throw new Error("导出期间记录发生变化，请重新查询后导出");
            seen.add(row.id);
        }
        yield batch;
    }
}

export type AdminImageTask = {
    progressNote?: string;
    archives?: { position: number; status: "pending" | "ready" | "failed"; attempts: number; error?: string }[];
    id: string;
    userId: string;
    userDisplayName: string;
    source: string;
    sourceId: string;
    nodeId: string;
    prompt: string;
    feature: string;
    model: string;
    channelId: string;
    channelName: string;
    workflowRef: string;
    credits: number;
    amountCny: number;
    upstreamBilling?: string;
    upstreamPoints?: number;
    costSource?: string;
    status: string;
    progress: number;
    generationType: string;
    endpoint: string;
    contentType: string;
    error: string;
    errorDetail: string;
    requestBody: string;
    responseBody: string;
    imageUrl: string;
    imageUrls: string[];
    storageKey: string;
    hasImage?: boolean;
    width: number;
    height: number;
    mimeType: string;
    bytes: number;
    createdAt: string;
    updatedAt: string;
    startedAt: string;
    completedAt: string;
};

export async function fetchAdminImageTasks(token: string, query: AdminUserQuery & { date?: string; from?: string; to?: string } = {}) {
    return apiGet<{ items: AdminImageTask[]; total: number }>("/api/admin/image-tasks", compactApiParams(query), token);
}

export function fetchAdminImageTasksExport(token: string, query: TaskQuery, total: number) {
    return exportTaskPages<AdminImageTask>("/api/admin/image-tasks/export", token, query, total);
}

export async function fetchAdminImageTask(token: string, id: string) {
    return apiGet<AdminImageTask>(`/api/admin/image-tasks/${encodeURIComponent(id)}`, undefined, token);
}

export function adminImageThumbUrl(id: string, position = 0) {
    return `/api/image-tasks/${encodeURIComponent(id)}/thumb${position ? `?position=${position}` : ""}`;
}

export function adminImageMediaUrl(id: string, position = 0) {
    return `/api/image-tasks/${encodeURIComponent(id)}/image${position ? `?position=${position}` : ""}`;
}

export type AdminVideoTask = {
    id: string;
    userId: string;
    userDisplayName: string;
    model: string;
    channelId: string;
    channelName: string;
    workflowRef: string;
    source: string;
    source_id?: string;
    upstreamTaskId: string;
    status: string;
    progress: number;
    seconds: string;
    size: string;
    videoUrl: string;
    error: string;
    errorDetail: string;
    requestBody: string;
    responseBody: string;
    credits: number;
    amountCny: number;
    upstreamBilling?: string;
    upstreamPoints?: number;
    costSource?: string;
    createdAt: string;
    updatedAt: string;
    startedAt: string;
    completedAt: string;
};

export async function fetchAdminVideoTasks(token: string, query: AdminUserQuery & { date?: string; from?: string; to?: string } = {}) {
    return apiGet<{ items: AdminVideoTask[]; total: number }>("/api/admin/video-tasks", compactApiParams(query), token);
}

export function fetchAdminVideoTasksExport(token: string, query: TaskQuery, total: number) {
    return exportTaskPages<AdminVideoTask>("/api/admin/video-tasks/export", token, query, total);
}

export type AdminSettings = {
    public: AdminPublicSettings;
    private: AdminPrivateSettings;
};

type SettingsVersions = { publicVersion: string; privateVersion: string };

export async function fetchAdminSettings(token: string) {
    return apiGet<AdminSettings & SettingsVersions>("/api/admin/settings", undefined, token);
}

export async function saveAdminSettings(token: string, settings: Partial<AdminSettings> & SettingsVersions & { channels?: AdminModelChannel[] }) {
    if (!settings.publicVersion || !settings.privateVersion) throw new Error("缺少配置版本，请刷新页面后重试");
    return apiPost<AdminSettings & SettingsVersions>("/api/admin/settings", settings, token);
}

export async function listComfyUIWorkflows(token: string, url?: string) {
    return apiGet<string[]>(`/api/admin/comfyui/workflows${url ? `?url=${encodeURIComponent(url)}` : ""}`, undefined, token);
}

export async function inspectComfyUIWorkflow(token: string, name: string, url?: string) {
    return apiPost<WorkflowEntry>("/api/admin/comfyui/workflows/inspect", { name, url }, token);
}

export async function saveModelCapabilities(token: string, channel: AdminModelChannel, draft: ModelCapabilities) {
    const changes: Record<string, { before: ModelCapability | "auto"; after: ModelCapability | "auto" }> = {};
    for (const model of channel.models) {
        const before = channel.modelCapabilities?.[model] ?? "auto";
        const after = draft[model] ?? "auto";
        if (before !== after) changes[model] = { before, after };
    }
    const saved = await apiPost<boolean>("/api/admin/settings/model-capabilities", { channelId: channel.id, changes }, token);
    if (saved !== true) throw new Error("未确认模型分类保存结果，请刷新后检查");
}

export type AdminChannelActionRequest = {
    index?: number;
    channel: AdminModelChannel;
    model?: string;
};

export async function fetchChannelModels(token: string, payload: AdminChannelActionRequest) {
    return apiPost<string[]>("/api/admin/settings/channel-models", payload, token);
}

export async function testChannelModel(token: string, payload: AdminChannelActionRequest) {
    return apiPost<string>("/api/admin/settings/channel-test", payload, token);
}

export type StorageCapacityResult = {
    bytes: number;
    limitBytes: number;
    overLimit: boolean;
    checkedAt: string;
    providerName: string;
};

export async function measureAdminStorageProvider(token: string, payload: { index: number; provider: AdminStorageProvider }) {
    return apiPost<StorageCapacityResult>("/api/admin/storage/measure", payload, token);
}
