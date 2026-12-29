import { isWorkflowProtocol } from "@/lib/model-channel";
import type { WorkflowRef } from "@/lib/workflow-channel";
import { fetchUserConfig, syncUserModelConfig } from "@/services/api/user-config";
import { modelMatchesCapability, normalizeLocalChannels, resolveModelForCapability, selectableModelsByCapability, useConfigStore, type AiConfig } from "@/stores/use-config-store";
import { useUserStore } from "@/stores/use-user-store";
import { CanvasNodeType, type CanvasGenerationMode, type CanvasNodeData, type CanvasNodeMetadata } from "../types";
import { isCanvasImageNodeType } from "./canvas-panorama";

export function toolbarModelTarget(mode: CanvasGenerationMode, node?: CanvasNodeData) {
    if (!node || mode === "text" || node.metadata?.layers?.length) return undefined;
    const nodeMode = node.type === CanvasNodeType.Config ? node.metadata?.generationMode || "image" : isCanvasImageNodeType(node.type) ? "image" : node.type;
    return nodeMode === mode ? node : undefined;
}

export function sameWorkflow(first?: WorkflowRef, second?: WorkflowRef) {
    return first === second || Boolean(first && second && first.scope === second.scope && first.channelId === second.channelId && first.kind === second.kind && first.workflowId === second.workflowId);
}

function matchingChannels(config: AiConfig, mode: CanvasGenerationMode, model: string) {
    const channels = config.channelMode === "remote" ? config.publicChannels : normalizeLocalChannels(config);
    return channels.filter((channel) => channel.id && !("enabled" in channel && channel.enabled === false) && !isWorkflowProtocol(channel.protocol || "") && channel.models?.includes(model)
        && modelMatchesCapability(model, mode, channel.protocol, channel.modelCapabilities));
}

export function canvasModelConfig(config: AiConfig, mode: CanvasGenerationMode, metadata?: Pick<CanvasNodeMetadata, "model" | "channelId">): AiConfig {
    const model = mode === "text" ? resolveModelForCapability(config, metadata?.model, mode) : metadata?.model || config[`${mode}Model`];
    const channelKey = `${mode}ChannelId` as const;
    const preferred = metadata?.channelId || config[channelKey];
    const matches = matchingChannels(config, mode, model);
    const activeChannelId = matches.length === 1 ? matches[0].id || "" : matches.some((channel) => channel.id === preferred) ? preferred : "";
    return { ...config, model, activeChannelId, [channelKey]: activeChannelId };
}

export function canvasDesignerImageConfig(config: AiConfig): AiConfig {
    const model = config.agentImageModel;
    if (config.channelMode !== "remote" || !model) return config;
    const channels = matchingChannels(config, "image", model);
    const channel = channels.find(item => item.id === config.imageChannelId) || channels[0];
    if (!channel?.id) return config;
    return { ...config, imageModel: model, imageChannelId: channel.id, imageWorkflowRef: undefined };
}

function textModelWithChannel(config: AiConfig, model: string): AiConfig {
    const channels = config.channelMode === "remote" ? config.publicChannels : normalizeLocalChannels(config);
    const matches = channels.filter(item => item.id && !("enabled" in item && item.enabled === false) && !isWorkflowProtocol(item.protocol || "") && item.models?.includes(model));
    const channelId = matches.find(item => item.id === config.textChannelId)?.id || matches[0]?.id || "";
    return canvasModelConfig(config, "text", { model, ...(channelId ? { channelId } : {}) });
}

// 图片/视频下方输入框的提示词优化与草稿模型：优先后台提示词优化模型，留空回退文本模型。
export function canvasPromptModelConfig(config: AiConfig): AiConfig {
    if (config.promptModel && selectableModelsByCapability(config, "text").includes(config.promptModel)) {
        const routed = textModelWithChannel(config, config.promptModel);
        if (routed.model === config.promptModel && routed.activeChannelId) return routed;
    }
    return canvasModelConfig(config, "text");
}

// AI设计师主/备用模型：优先后台配置的助手模型；主模型留空跟随文本模型，备用留空自动挑其他可用文本模型。
export function canvasDesignerModels(config: AiConfig): { current: AiConfig; fallback?: AiConfig; notice?: string } {
    const available = config.channelMode === "remote"
        ? { ...config, publicChannels: config.publicChannels.filter(channel => channel.enabled !== false) }
        : config;
    const selected = canvasModelConfig(available, "text");
    const models = selectableModelsByCapability(available, "text");
    const { isAiConfigReady } = useConfigStore.getState();
    const resolve = (model: string) => {
        if (!model) return undefined;
        const candidate = textModelWithChannel(available, model);
        if (candidate.model !== model || !candidate.activeChannelId || !isAiConfigReady(candidate, model)) return undefined;
        return { ...candidate, textModel: model, ...(model.toLowerCase().includes("deepseek") ? { apiMode: "chat" } : {}) };
    };
    const primary = resolve(config.agentModel);
    const current = primary ?? resolve(selected.model) ?? { ...selected, textModel: selected.model };
    const preferredFallback = resolve(config.agentFallbackModel);
    let fallback = preferredFallback && preferredFallback.model !== current.model ? preferredFallback : undefined;
    if (!fallback) {
        for (const id of models) {
            const candidate = resolve(id);
            if (candidate && candidate.model !== current.model) {
                fallback = candidate;
                break;
            }
        }
    }
    const notice = config.agentModel && !primary ? `助手主模型 ${config.agentModel} 当前不可用，已使用 ${current.model}` : undefined;
    return { current, fallback, notice };
}

export type DesignerModelCooldown = { key: string; until: number };

// 主模型在冷却期内直接从备用模型起步；渠道或模型配置变化时 primaryKey 不同，自动失效。
export function designerModelsForTurn(config: AiConfig, sessionId: string, cooldowns: Map<string, DesignerModelCooldown>, now = Date.now()) {
    const models = canvasDesignerModels(config);
    const primaryKey = [config.channelMode, models.current.activeChannelId, models.current.model].join("|");
    const cooldown = cooldowns.get(sessionId);
    if (cooldown?.key === primaryKey && cooldown.until > now && models.fallback) {
        return { current: models.fallback, notice: "主模型暂时不可用，使用 " + (models.fallback.textModel || models.fallback.model), primaryKey, cooling: true };
    }
    cooldowns.delete(sessionId);
    return { ...models, primaryKey, cooling: false };
}

export async function saveCanvasDefault(mode: CanvasGenerationMode, option: { model: string; channelId?: string; workflowRef?: WorkflowRef }) {
    const { token, user } = useUserStore.getState();
    if (!token || !user || !useConfigStore.getState().config.workflowSyncTouched) throw new Error("账号配置未就绪，请稍后重试");
    const checkAccount = () => {
        const current = useUserStore.getState();
        if (current.token !== token || current.user?.id !== user.id) throw new Error("账号已切换，请重新选择");
    };
    const patch: Partial<AiConfig> = {};
    if (!option.workflowRef) {
        if (!option.model || !option.channelId) throw new Error("请选择可用的模型渠道");
        patch[`${mode}Model`] = option.model;
        patch[`${mode}ChannelId`] = option.channelId;
    }
    if (mode !== "text") patch[`${mode}WorkflowRef`] = option.workflowRef;
    const { modelConfig } = await fetchUserConfig(token);
    checkAccount();
    const { modelConfig: saved } = await syncUserModelConfig(token, { ...modelConfig, ...patch });
    checkAccount();
    if (!saved || (mode !== "text" && !sameWorkflow(saved[`${mode}WorkflowRef`], option.workflowRef))
        || (!option.workflowRef && (saved[`${mode}Model`] !== option.model || saved[`${mode}ChannelId`] !== option.channelId))) {
        throw new Error("账号未确认默认模型，请重新选择");
    }
    useConfigStore.setState((state) => ({ config: { ...state.config, ...patch } }));
}
