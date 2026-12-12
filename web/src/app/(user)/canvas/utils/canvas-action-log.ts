import { nanoid } from "nanoid";

import { canvasAgentActionLabel, type CanvasAgentAction } from "../agent/canvas-agent-tools";
import type { CanvasAction, CanvasActionType } from "../types";

const AGENT_ACTION_TYPES: Partial<Record<CanvasAgentAction["name"], CanvasActionType>> = {
    generate_image: "generate", edit_image: "generate", generate_video: "generate", generate_audio: "generate",
    create_text_node: "create_node", create_primary_script_node: "create_node",
    crop_image: "create_node", layout_image: "create_node", upscale_image: "create_node", split_image: "create_node",
    update_text_node: "update_prompt", update_node: "update_prompt",
    delete_node: "delete_node", create_connection: "create_connection", delete_connection: "delete_connection",
    create_group: "group", arrange_nodes: "arrange",
};

export function agentActionToLog(action: CanvasAgentAction, ok: boolean): CanvasAction | null {
    const type = AGENT_ACTION_TYPES[action.name];
    if (!type) return null;
    const prompt = ["generate_image", "edit_image", "generate_video", "generate_audio"].includes(action.name) && typeof action.arguments.prompt === "string"
        ? (action.arguments.prompt as string).trim().slice(0, 500)
        : undefined;
    return {
        id: nanoid(),
        type,
        actor: "agent",
        at: new Date().toISOString(),
        summary: canvasAgentActionLabel(action).replace(/^正在/, "") || action.name,
        prompt,
        status: ok ? "success" : "failed",
    };
}

const TYPE_LABELS: Record<CanvasActionType, string> = {
    create_node: "新建节点",
    update_prompt: "改提示词",
    update_config: "调参数",
    create_connection: "连线",
    delete_connection: "删连线",
    delete_node: "删节点",
    generate: "生成",
    group: "分组",
    arrange: "整理画布",
    restore: "回滚",
};

export function actionsToRecords(actions: CanvasAction[]): string[] {
    return [...actions].sort((a, b) => a.at.localeCompare(b.at)).map((action) => [
        TYPE_LABELS[action.type] || action.type,
        action.actor === "agent" ? "助手" : "手动",
        action.summary,
        action.prompt ? `提示词：${action.prompt}` : "",
    ].filter(Boolean).join("｜"));
}
