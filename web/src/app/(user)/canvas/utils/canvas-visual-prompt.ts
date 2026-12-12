import { buildNodeGenerationContext } from "../components/canvas-node-generation";
import { CanvasNodeType, type CanvasConnection, type CanvasNodeData } from "../types";
import { buildAllCanvasResourceReferences, getConnectedConfigResourceNodes, getContextResourceNodes, isCanvasReferenceNode, remapPromptReferences, type CanvasResourceReference } from "./canvas-resource-references";

export function getMediaReferencePanel(node: CanvasNodeData | undefined, nodes: CanvasNodeData[], connections: CanvasConnection[]) {
    if (node?.type !== CanvasNodeType.Image && node?.type !== CanvasNodeType.Video && node?.type !== CanvasNodeType.Config) return;
    const connected = getContextResourceNodes(node.id, nodes, connections);
    const configInputs = getConnectedConfigResourceNodes(node.id, nodes, connections);
    if (configInputs.length) return { connected, mentions: buildAllCanvasResourceReferences(configInputs) };
    const positions = new Map(connected.map((item, index) => [item.id, index]));
    if (positions.size !== connected.length) return { connected };
    const frameIds = new Set(node.type === CanvasNodeType.Config && node.metadata?.generationMode !== "video"
        ? []
        : [node.metadata?.firstFrameNodeId, node.metadata?.lastFrameNodeId, ...(node.metadata?.klingImageNodeIds ?? [])].filter(Boolean));
    const movableIds = new Set(connected.filter(item => !frameIds.has(item.id)).map(item => item.id));
    if (node.type === CanvasNodeType.Config || (!frameIds.size && !node.metadata?.klingElementList?.length) || !connections.some(link => link.toNodeId === node.id && link.referenceOrder !== undefined)) {
        return { connected, movableIds };
    }
    const { referenceImages, referenceVideos, referenceAudios } = buildNodeGenerationContext(node.id, nodes, connections, "");
    const inputs = node.type === CanvasNodeType.Video ? [...referenceImages, ...referenceVideos, ...referenceAudios] : referenceImages;
    const used = new Set(inputs.map(item => item.id));
    const numbered = [...inputs.map(item => connected[positions.get(item.id)!]), ...connected.filter(item => !used.has(item.id))];
    const mentions = buildAllCanvasResourceReferences(numbered)
        .map(item => ({ ...item, id: item.label }))
        .sort((left, right) => positions.get(left.nodeId)! - positions.get(right.nodeId)!);
    return { connected, movableIds, mentions };
}

export function mediaPromptReferences(node: CanvasNodeData, nodes: CanvasNodeData[], connections: CanvasConnection[]) {
    const panel = getMediaReferencePanel(node, nodes, connections);
    return panel?.mentions ?? buildAllCanvasResourceReferences(panel?.connected.length ? panel.connected : isCanvasReferenceNode(node) ? [node] : []);
}

export function preservePromptReferences(node: CanvasNodeData, nodes: CanvasNodeData[], before: CanvasConnection[], after: CanvasConnection[], updated = node) {
    if ((node.type !== CanvasNodeType.Image && node.type !== CanvasNodeType.Video) || !node.metadata?.prompt || !/(?:图片|视频|音频|文本)\d/.test(node.metadata.prompt)) return node;
    const previous = mediaPromptReferences(node, nodes, before);
    const next = mediaPromptReferences(updated, updated === node ? nodes : nodes.map(item => item.id === node.id ? updated : item), after);
    const prompt = remapPromptReferences(node.metadata.prompt, previous, next);
    return prompt === node.metadata.prompt ? node : { ...node, metadata: { ...node.metadata, prompt } };
}

export const visualPresets = {
    风格: ["商业摄影", "电影写实", "极简插画", "定格动画"],
    配色: ["暖灰色调", "冷青色调", "低饱和", "高对比"],
    构图: ["居中对称", "三分构图", "右侧留白", "俯拍平铺"],
    光影: ["柔和窗光", "侧逆光", "棚拍柔光", "轮廓光"],
    运镜: ["固定机位", "缓慢推进", "环绕主体", "平稳跟随"],
    节奏: ["舒缓长镜头", "逐渐加速", "快速切换", "慢动作"],
};

export const imageRoles = {
    商品: "保留外形、材质、颜色和商标位置",
    角色: "保持面部特征、发型和服饰一致",
    场景: "沿用空间布局和主光方向",
};

export function togglePromptLine(prompt: string, group: string, value: string, options: string[]) {
    const lines = prompt.split("\n");
    const prefix = `【${group}】`;
    const line = prefix + value;
    const index = lines.findIndex(text => text.startsWith(prefix) && options.includes(text.slice(prefix.length)));
    if (index < 0) return prompt ? `${prompt}${prompt.endsWith("\n") ? "" : "\n"}${line}` : line;
    if (lines[index] === line) lines.splice(index, 1);
    else lines[index] = line;
    return lines.join("\n");
}

export function promptIssue(prompt: string, references: CanvasResourceReference[], seconds?: string) {
    if (prompt.includes("【引用已断开：")) return "有引用已断开，请删除标记或重新选择素材";
    const labels = new Set(references.map(item => item.label));
    for (const match of prompt.matchAll(/@((?:图片|视频|音频|文本)\d+)/g)) {
        if (!labels.has(match[1])) return `找不到 ${match[0]}，请重新选择素材`;
    }
    const lines = prompt.split("\n");
    for (const [group, options] of Object.entries(visualPresets)) {
        if (options.filter(option => lines.includes(`【${group}】${option}`)).length > 1) return `有多个${group}预设，请保留一个或改写为具体描述`;
    }
    if (Number(seconds) > 0) {
        for (const match of prompt.matchAll(/(?:^|[，,；;。\n])\s*(?:(?:镜头|分镜)\s*\d*\s*[:：]?\s*)?[【\[(（]?((\d+(?:\.\d+)?)\s*(?:秒|s)?\s*[-~至–—]\s*(\d+(?:\.\d+)?)\s*(?:秒|s\b))/gi)) {
            if (Number(match[2]) >= Number(match[3]) || Number(match[3]) > Number(seconds)) return `请核对时间段 ${match[1]}，视频时长为 ${seconds} 秒`;
        }
    }
    return "";
}
