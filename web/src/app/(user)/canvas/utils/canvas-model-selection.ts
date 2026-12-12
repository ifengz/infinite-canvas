import { isWorkflowProtocol } from "@/lib/model-channel";
import type { WorkflowRef } from "@/lib/workflow-channel";
import { fetchUserConfig, syncUserModelConfig } from "@/services/api/user-config";
import { modelMatchesCapability, normalizeLocalChannels, resolveModelForCapability, useConfigStore, type AiConfig } from "@/stores/use-config-store";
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
