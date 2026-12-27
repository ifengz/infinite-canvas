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

export function canvasModelConfig(config: AiConfig, mode: CanvasGenerationMode, metadata?: Pick<CanvasNodeMetadata, "model" | "channelId">): AiConfig {
    const model = mode === "text" ? resolveModelForCapability(config, metadata?.model, mode) : metadata?.model || config[`${mode}Model`];
    const channelKey = `${mode}ChannelId` as const;
    const preferred = metadata?.channelId || config[channelKey];
    const channels = config.channelMode === "remote" ? config.publicChannels : normalizeLocalChannels(config);
    const matches = channels.filter((channel) => channel.id && !isWorkflowProtocol(channel.protocol || "") && channel.models?.includes(model)
        && modelMatchesCapability(model, mode, channel.protocol, channel.modelCapabilities));
    const activeChannelId = matches.length === 1 ? matches[0].id || "" : matches.some((channel) => channel.id === preferred) ? preferred : "";
    return { ...config, model, activeChannelId, [channelKey]: activeChannelId };
}

// 只在画布设计师所用的当前渠道模式内选模型，保留用户在同系列中选定的版本和渠道。
export function canvasDesignerModels(config: AiConfig): { current: AiConfig; fallback?: AiConfig; notice?: string } {
    const available = config.channelMode === "remote"
        ? { ...config, publicChannels: config.publicChannels.filter(channel => channel.enabled !== false) }
        : config;
    const selected = canvasModelConfig(available, "text");
    const models = selectableModelsByCapability(available, "text");
    const ordered = models.includes(selected.model) ? [selected.model, ...models.filter(model => model !== selected.model)] : models;
    const { isAiConfigReady } = useConfigStore.getState();
    const resolve = (matches: (id: string) => boolean) => {
        for (const model of ordered) {
            const id = model.toLowerCase().split("/").at(-1)!;
            if (!matches(id)) continue;
            const candidate = canvasModelConfig(available, "text", { model });
            if (!candidate.activeChannelId || !isAiConfigReady(candidate, model)) continue;
            return { ...candidate, textModel: model };
        }
    };
    const deepseek = resolve(id => id === "deepseek-flash" || id === "deepseek-v4.1" || id.startsWith("deepseek-v4.1-"));
    const isChat = (id: string) => (id.startsWith("chatgpt-") || id.startsWith("gpt-")) &&
        !["codex", "image", "audio", "realtime"].some(kind => id.includes(kind));
    const gpt = resolve(id => isChat(id) && id === selected.model.toLowerCase().split("/").at(-1))
        ?? resolve(id => id === "gpt-6.1-terra") ?? resolve(isChat);
    if (deepseek) return { current: { ...deepseek, apiMode: "chat" }, fallback: gpt };
    const current = gpt ?? { ...selected, textModel: selected.model };
    return { current, notice: "DeepSeek V4.1 暂无可用渠道，使用 " + current.model };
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
