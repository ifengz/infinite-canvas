import type { CanvasConnection, CanvasNodeData } from "../types";

export function isReviewImage(node?: CanvasNodeData): node is CanvasNodeData {
    return !!node && (node.type === "image" || node.type === "panorama") && !!node.metadata?.content && (!node.metadata.status || ["success", "idle"].includes(node.metadata.status));
}

export function wantsSkillReview(text: string) {
    return text.split(/[，,。；;！!？?\n]/).some((part) => {
        if (/不要|不用|别|无需|如何|怎么|怎样|(?:用|按|套用|调用).{0,8}(?:保存|提炼|生成)的\s*(?:skill|技能)/i.test(part)) return false;
        return /(?:提炼|沉淀|保存|总结|做成|存成|整理|生成|创建|导出)\s*(?:成|为)?\s*(?:一个)?\s*(?:可(?:以)?复用的?)?\s*(?:skill\b|技能)|(?:复盘|提炼|保存|总结).{0,12}(?:制作|创作|作图|修图|设计)(?:过程|流程|方法|步骤)|(?:制作|创作|作图|设计)(?:过程|流程|方法).{0,6}(?:保存|存下|提炼|复盘)|复盘.{0,6}(?:这张图|成品)/i.test(part);
    });
}

export function traceCanvasSkill(targetId: string, nodes: CanvasNodeData[], connections: CanvasConnection[]) {
    const byId = new Map(nodes.map((node) => [node.id, node]));
    const incoming = new Map<string, CanvasConnection[]>();
    for (const edge of connections) {
        const list = incoming.get(edge.toNodeId) || [];
        list.push(edge);
        incoming.set(edge.toNodeId, list);
    }
    const ordered = new Map<string, number>();
    const visiting = new Set<string>();
    const warnings = new Set<string>();
    const steps: { node: CanvasNodeData; index: number; inputs: number[]; role: string; prompt: string }[] = [];
    const visit = (id: string) => {
        if (ordered.has(id)) return;
        const node = byId.get(id);
        if (!node) return void warnings.add("部分来源节点已缺失");
        if (visiting.has(id)) return void warnings.add("存在循环连线，无法确定完整顺序");
        visiting.add(id);
        const edges = incoming.get(id) || [];
        edges.sort((left, right) => (left.referenceOrder ?? Infinity) - (right.referenceOrder ?? Infinity));
        const sources = new Set(edges.map((edge) => edge.fromNodeId));
        for (const source of sources) visit(source);
        visiting.delete(id);
        const inputs = [...sources].flatMap((source) => ordered.get(source) ?? []);
        const meta = node.metadata;
        const prompt = meta?.prompt?.trim() || (node.type === "text" && meta?.content?.trim()) || "";
        if (sources.size && !prompt && isReviewImage(node)) warnings.add("部分图片未记录提示词");
        const role = id === targetId ? "成品" : meta?.isBatchRoot ? "批次容器" : sources.size ? "中间步骤" : "输入素材";
        const index = steps.length + 1;
        ordered.set(id, index);
        steps.push({ node, index, inputs, role, prompt });
    };
    visit(targetId);
    if (steps.length === 1) warnings.add("未找到上游连线，仅能根据成品和补充说明提炼");
    return { steps, warnings: [...warnings] };
}

export function reviewRecords(steps: ReturnType<typeof traceCanvasSkill>["steps"], excluded: number[] = []) {
    const omitted = new Set(excluded);
    const hiddenText = new Set<number>();
    return steps.flatMap(({ node, index, inputs, role, prompt }) => {
        if ((omitted.has(index) && node.type === "text") || inputs.some((source) => hiddenText.has(source))) hiddenText.add(index);
        if (omitted.has(index)) return [];
        const { model, size, quality, generationType, status } = node.metadata || {};
        const text = hiddenText.has(index) ? {} : { title: node.title, prompt };
        return [{ index, role, inputs: inputs.map((source) => omitted.has(source) ? "已排除" : source), type: node.type, ...text, model, size, quality, generationType, status }];
    });
}
