import { imageReferenceLabel } from "@/lib/image-reference-prompt";
import { seedanceReferenceLabel } from "@/lib/seedance-video";
import { CanvasNodeType, type CanvasAssistantReference, type CanvasConnection, type CanvasNodeData } from "../types";
import { isCanvasImageNodeType } from "./canvas-panorama";

export type CanvasResourceKind = "image" | "video" | "audio" | "text";

export type CanvasResourceReference = {
    id: string;
    nodeId: string;
    kind: CanvasResourceKind;
    label: string;
    title: string;
    previewUrl?: string;
    previewSource?: string;
    text?: string;
    active: boolean;
};

export function assistantReferenceContentFromNode(node: CanvasNodeData): Partial<CanvasAssistantReference> | null {
    const content = node.metadata?.content;
    if (node.type === CanvasNodeType.Text) {
        const text = content || node.metadata?.prompt;
        return text ? { text } : null;
    }
    if (!content) return null;
    if (isCanvasImageNodeType(node.type)) return { dataUrl: content, url: undefined, storageKey: node.metadata!.storageKey, mimeType: node.metadata!.mimeType };
    if (node.type === CanvasNodeType.Video || node.type === CanvasNodeType.Audio) return { dataUrl: undefined, url: content, storageKey: node.metadata!.storageKey, mimeType: node.metadata!.mimeType };
    return null;
}

export function buildCanvasResourceReferences(nodes: CanvasNodeData[], connections: CanvasConnection[], contextNodeId?: string | null) {
    const contextNodes = contextNodeId ? getMentionResourceNodes(contextNodeId, nodes, connections) : [];
    const globalReferences = labelResourceNodes(nodes.filter(isCanvasReferenceNode), false);
    const activeByNodeId = new Map(labelResourceNodes(contextNodes, true).map((reference) => [reference.nodeId, reference]));
    return globalReferences.map((reference) => activeByNodeId.get(reference.nodeId) || reference);
}

export function buildAllCanvasResourceReferences(nodes: CanvasNodeData[]) {
    return labelResourceNodes(nodes.filter(isCanvasReferenceNode), true);
}

export function availableCanvasReferences(target: string, nodes: CanvasNodeData[], connections: CanvasConnection[]) {
    const outgoing = new Map<string, string[]>();
    const connected = new Set<string>();
    for (const { fromNodeId, toNodeId } of connections) {
        if (toNodeId === target) connected.add(fromNodeId);
        if (!outgoing.has(fromNodeId)) outgoing.set(fromNodeId, []);
        outgoing.get(fromNodeId)!.push(toNodeId);
    }
    const downstream = new Set([target]);
    for (const id of downstream) {
        for (const child of outgoing.get(id) ?? []) downstream.add(child);
    }
    return labelResourceNodes(nodes.filter(node => !connected.has(node.id) && !downstream.has(node.id)), false);
}

export function remapPromptReferences(prompt: string, before: CanvasResourceReference[], after: CanvasResourceReference[]) {
    const oldIds = new Map(before.map(item => [item.label, item.nodeId]));
    const labels = new Map(after.map(item => [item.nodeId, item.label]));
    return prompt.replace(/(@?)((?:图片|视频|音频|文本)\d+)/g, (original, prefix, label) => {
        const id = oldIds.get(label);
        if (!id) return original;
        const next = labels.get(id);
        return next ? prefix + next : `【引用已断开：${label.replace(/\d+$/, " $&")}】`;
    });
}

export function getMentionResourceNodes(nodeId: string, nodes: CanvasNodeData[], connections: CanvasConnection[]) {
    const configInputs = getConnectedConfigResourceNodes(nodeId, nodes, connections);
    if (configInputs.length) return configInputs;
    const ownInputs = getContextResourceNodes(nodeId, nodes, connections);
    if (ownInputs.length) return ownInputs;
    const node = nodes.find((item) => item.id === nodeId);
    return node && isCanvasReferenceNode(node) ? [node] : [];
}

export function getGenerationResourceNodes(nodeId: string, nodes: CanvasNodeData[], connections: CanvasConnection[]) {
    const configInputs = getConnectedConfigResourceNodes(nodeId, nodes, connections);
    if (configInputs.length) return configInputs;
    const ownInputs = getContextResourceNodes(nodeId, nodes, connections);
    if (ownInputs.length) return ownInputs;
    return [];
}

export function getContextResourceNodes(nodeId: string, nodes: CanvasNodeData[], connections: CanvasConnection[]) {
    return connections
        .filter((connection) => connection.toNodeId === nodeId)
        .sort((left, right) => (left.referenceOrder ?? Number.MAX_SAFE_INTEGER) - (right.referenceOrder ?? Number.MAX_SAFE_INTEGER))
        .map((connection) => nodes.find((node) => node.id === connection.fromNodeId))
        .filter((node): node is CanvasNodeData => Boolean(node && isCanvasReferenceNode(node)));
}

export function setNodeReferenceOrder(connections: CanvasConnection[], nodeId: string, orderedIds: string[]) {
    const ranks = new Map(orderedIds.map((id, index) => [id, index]));
    return connections.map((connection) => {
        const referenceOrder = connection.toNodeId === nodeId ? ranks.get(connection.fromNodeId) : undefined;
        return referenceOrder === undefined || referenceOrder === connection.referenceOrder ? connection : { ...connection, referenceOrder };
    });
}

export function getConnectedConfigResourceNodes(nodeId: string, nodes: CanvasNodeData[], connections: CanvasConnection[]) {
    const configConnection = connections.find((connection) => connection.fromNodeId === nodeId && nodes.find((node) => node.id === connection.toNodeId)?.type === CanvasNodeType.Config);
    if (!configConnection) return [];
    return getContextResourceNodes(configConnection.toNodeId, nodes, connections).filter((node) => node.id !== nodeId);
}

/**
 * 逐节点算出输入资源节点（规则同 getGenerationResourceNodes）。
 * 先把入边按目标节点建索引再查：每个节点都全表扫描连线的话，节点上千时一次节点变化就要几百毫秒。
 */
export function buildInputResourceNodesByNodeId(nodes: CanvasNodeData[], connections: CanvasConnection[]) {
    const nodeById = new Map(nodes.map((node) => [node.id, node]));
    const incoming = new Map<string, CanvasConnection[]>();
    const configTargetByNodeId = new Map<string, string>();
    connections.forEach((connection) => {
        const list = incoming.get(connection.toNodeId);
        if (list) list.push(connection);
        else incoming.set(connection.toNodeId, [connection]);
        if (!configTargetByNodeId.has(connection.fromNodeId) && nodeById.get(connection.toNodeId)?.type === CanvasNodeType.Config) configTargetByNodeId.set(connection.fromNodeId, connection.toNodeId);
    });
    incoming.forEach((list) => list.sort((left, right) => (left.referenceOrder ?? Number.MAX_SAFE_INTEGER) - (right.referenceOrder ?? Number.MAX_SAFE_INTEGER)));
    const contextByNodeId = new Map<string, CanvasNodeData[]>();
    const contextNodes = (nodeId: string) => {
        let context = contextByNodeId.get(nodeId);
        if (!context) {
            context = (incoming.get(nodeId) || []).map((connection) => nodeById.get(connection.fromNodeId)).filter((node): node is CanvasNodeData => Boolean(node && isCanvasReferenceNode(node)));
            contextByNodeId.set(nodeId, context);
        }
        return context;
    };
    const map = new Map<string, CanvasNodeData[]>();
    nodes.forEach((node) => {
        const configTargetId = configTargetByNodeId.get(node.id);
        const configInputs = configTargetId ? contextNodes(configTargetId).filter((item) => item.id !== node.id) : [];
        map.set(node.id, configInputs.length ? configInputs : contextNodes(node.id));
    });
    return map;
}

function labelResourceNodes(nodes: CanvasNodeData[], active: boolean) {
    const counts: Record<CanvasResourceKind, number> = { image: 0, video: 0, audio: 0, text: 0 };
    return nodes.flatMap((node): CanvasResourceReference[] => {
        const kind = resourceKind(node);
        if (!kind) return [];
        const index = counts[kind]++;
        const label = canvasResourceLabel(kind, index);
        return [
            {
                id: node.id,
                nodeId: node.id,
                kind,
                label,
                title: node.title || label,
                previewUrl: node.metadata?.content,
                previewSource: `${node.metadata?.primaryImageId || ""}:${node.metadata?.imageTaskResultId || ""}:${node.metadata?.storageKey || node.metadata?.content || ""}`,
                text: node.type === CanvasNodeType.Text ? node.metadata?.content || node.metadata?.prompt : undefined,
                active,
            },
        ];
    });
}

export function canvasResourceLabel(kind: CanvasResourceKind, index: number) {
    if (kind === "image") return imageReferenceLabel(index);
    if (kind === "video") return seedanceReferenceLabel("video", index);
    if (kind === "audio") return seedanceReferenceLabel("audio", index);
    return `文本${index + 1}`;
}

export function isCanvasReferenceNode(node: CanvasNodeData) {
    return Boolean(resourceKind(node));
}

function resourceKind(node: CanvasNodeData): CanvasResourceKind | null {
    if (isCanvasImageNodeType(node.type) && node.metadata?.content) return "image";
    if (node.type === CanvasNodeType.Video && node.metadata?.content) return "video";
    if (node.type === CanvasNodeType.Audio && node.metadata?.content) return "audio";
    if (node.type === CanvasNodeType.Text && (node.metadata?.content || node.metadata?.prompt)) return "text";
    return null;
}
