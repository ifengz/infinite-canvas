import { nanoid } from "nanoid";
import { parseDocument } from "yaml";

import { CanvasNodeType, type CanvasAgentPhase, type CanvasAssistantQuestion, type CanvasNodeData } from "../types";
import { isCanvasImageNodeType } from "../utils/canvas-panorama";
import type { DesignerPlan } from "./canvas-agent-skills";

export const CANVAS_AGENT_ACTION_NAMES = [
    "present_choices",
    "get_canvas_summary",
    "get_selected_nodes",
    "query_canvas_nodes",
    "get_node",
    "get_upstream_nodes",
    "get_downstream_nodes",
    "get_connected_nodes",
    "get_generation_config",
    "get_generation_task",
    "read_skill_file",
    "set_agent_state",
    "create_primary_script_node",
    "create_text_node",
    "update_text_node",
    "update_node",
    "delete_node",
    "create_connection",
    "delete_connection",
    "create_group",
    "update_node_layout",
    "focus_canvas",
    "run_canvas_flow",
    "arrange_nodes",
    "generate_image",
    "edit_image",
    "crop_image",
    "layout_image",
    "upscale_image",
    "split_image",
    "angle_image",
    "edit_image_region",
    "generate_video",
    "generate_audio",
    "get_media_task_status",
    "analyze_video",
] as const;

export type CanvasAgentActionName = (typeof CANVAS_AGENT_ACTION_NAMES)[number];

export type CanvasAgentAction = {
    id: string;
    name: CanvasAgentActionName;
    arguments: Record<string, unknown>;
};

export type CanvasAgentToolResult = {
    ok: boolean;
    code?: string;
    message?: string;
    [key: string]: unknown;
};

export type CanvasAgentToolDefinition = {
    type: "function";
    function: {
        name: CanvasAgentActionName;
        description: string;
        parameters: {
            type: "object";
            properties: Record<string, unknown>;
            required?: string[];
            additionalProperties: false;
        };
    };
};

export type ParsedCanvasAgentJson = {
    parsed: boolean;
    actions: CanvasAgentAction[];
    reply: string;
    error?: string;
};

const STRING = { type: "string" };
const STRING_ARRAY = { type: "array", items: { type: "string" }, maxItems: 50 };
const VISION_BOX = { type: "array", items: { type: "integer", minimum: 0, maximum: 1000 }, minItems: 4, maxItems: 4 };
const IMAGE_RECT = {
    type: "object",
    properties: { x: { type: "number", minimum: 0, maximum: 1 }, y: { type: "number", minimum: 0, maximum: 1 }, width: { type: "number", minimum: 0, maximum: 1 }, height: { type: "number", minimum: 0, maximum: 1 } },
    required: ["x", "y", "width", "height"],
    additionalProperties: false,
};
const UPSCALE_ALGORITHMS = ["high", "bilinear", "nearest"];
const PHASES: CanvasAgentPhase[] = ["intake", "concept", "script", "breakdown", "references", "storyboard", "video", "audio", "review", "complete"];
const NODE_TYPES = ["image", "panorama", "text", "config", "video", "audio", "director", "group"];
const ACTION_NAME_SET = new Set<string>(CANVAS_AGENT_ACTION_NAMES);

function defineTool(name: CanvasAgentActionName, description: string, properties: Record<string, unknown> = {}, required?: string[]): CanvasAgentToolDefinition {
    return {
        type: "function",
        function: {
            name,
            description,
            parameters: {
                type: "object",
                properties,
                required,
                additionalProperties: false,
            },
        },
    };
}

export const CANVAS_AGENT_SKILL_FILE_TOOL = defineTool("read_skill_file", "按相对路径读取当前激活 Skill 的附属 Markdown 或文本文件。仅当 SKILL.md 明确引用附属文件时使用。", { skillId: STRING, path: STRING }, ["skillId", "path"]);

export const CANVAS_AGENT_VIDEO_TOOL = defineTool(
    "analyze_video",
    "分析真实视频节点的画面，传 nodeId 和 question。默认每 1 秒取一帧。用户要求精细拆解，或问题需要看构图、表情、字幕或动作细节时，传 detailed: true，每 0.5 秒取一帧。只把视频作为生成参考时无需调用。",
    { nodeId: STRING, question: STRING, detailed: { type: "boolean" }, startMs: { type: "integer", minimum: 0 }, endMs: { type: "integer", minimum: 1 } },
    ["nodeId", "question"],
);

export const CANVAS_AGENT_TOOLS: CanvasAgentToolDefinition[] = [
    defineTool("present_choices", "只在下一步确实需要用户做选择时调用。一次提交一道或多道单选题。", {
        questions: {
            type: "array",
            items: {
                type: "object",
                properties: { question: STRING, hint: STRING, options: { type: "array", items: STRING } },
                required: ["question", "options"],
                additionalProperties: false,
            },
        },
    }, ["questions"]),
    defineTool("get_canvas_summary", "读取当前画布摘要、节点、连线、模型配置和任务状态。"),
    defineTool("get_selected_nodes", "读取用户当前选中的真实画布节点。"),
    defineTool("query_canvas_nodes", "当默认上下文中没有目标节点 ID 时，按 ID、关键词或类型只读查询画布节点；找到 ID 后再用 get_node 读取详情。", {
        nodeId: STRING,
        keyword: STRING,
        type: { type: "string", enum: NODE_TYPES },
        page: { type: "integer", minimum: 1 },
        pageSize: { type: "integer", minimum: 1, maximum: 50 },
    }),
    defineTool("get_node", "按真实节点 ID 读取节点。", { nodeId: STRING }, ["nodeId"]),
    defineTool("get_upstream_nodes", "读取指定节点的所有直接上游节点。", { nodeId: STRING }, ["nodeId"]),
    defineTool("get_downstream_nodes", "读取指定节点的所有直接下游节点。", { nodeId: STRING }, ["nodeId"]),
    defineTool("get_connected_nodes", "读取指定节点直接连接的上下游节点。", { nodeId: STRING }, ["nodeId"]),
    defineTool("get_generation_config", "读取全局模型和渠道，以及当前画布 Agent 独立保存的图片质量、图片尺寸、视频清晰度、视频尺寸、时长和声音配置。"),
    defineTool("get_generation_task", "读取指定媒体节点的真实生成任务状态。", { nodeId: STRING }, ["nodeId"]),
    defineTool(
        "set_agent_state",
        "保存当前创作阶段、已确认方案和正式参考，供刷新后继续。",
        {
            phase: { type: "string", enum: PHASES },
            brief: STRING,
            targetDurationSeconds: { type: "number", minimum: 1 },
            approvedPlan: STRING,
            approvedNodeIds: STRING_ARRAY,
            referenceNodeIds: STRING_ARRAY,
        },
        ["phase"],
    ),
    defineTool(
        "create_primary_script_node",
        "仅用于新创作流程首次创建正式主剧本或总制作稿，固定使用主剧本节点尺寸。",
        { title: STRING, content: STRING, sourceNodeIds: STRING_ARRAY, projectTitle: STRING },
        ["title", "content", "projectTitle"],
    ),
    defineTool(
        "create_text_node",
        "创建镜头、角色、产品、场景、声音说明和其他普通文本节点；不得用于首次正式主剧本。",
        { title: STRING, content: STRING, sourceNodeIds: STRING_ARRAY },
        ["title", "content"],
    ),
    defineTool("update_text_node", "更新现有文本节点的标题或正文。", { nodeId: STRING, title: STRING, content: STRING }, ["nodeId"]),
    defineTool("update_node", "只更新现有节点标题；不允许任意字段覆盖。", { nodeId: STRING, title: STRING }, ["nodeId", "title"]),
    defineTool("delete_node", "使用画布现有删除链路删除节点及关联连线。", { nodeId: STRING }, ["nodeId"]),
    defineTool("create_connection", "在两个真实节点之间创建来源连线。", { fromNodeId: STRING, toNodeId: STRING }, ["fromNodeId", "toNodeId"]),
    defineTool("delete_connection", "删除指定真实连线。", { connectionId: STRING }, ["connectionId"]),
    defineTool("create_group", "把两个或更多节点放进本项目 group 节点。", { title: STRING, nodeIds: STRING_ARRAY }, ["nodeIds"]),
    defineTool(
        "update_node_layout",
        "移动节点或改变节点尺寸。position 为世界坐标左上角的 x、y；size 为 width、height（像素）。至少传一项。图片节点会按原始比例调整尺寸。",
        {
            nodeId: STRING,
            position: { type: "object", properties: { x: { type: "number" }, y: { type: "number" } }, required: ["x", "y"], additionalProperties: false },
            size: { type: "object", properties: { width: { type: "number", minimum: 80, maximum: 3000 }, height: { type: "number", minimum: 60, maximum: 3000 } }, required: ["width", "height"], additionalProperties: false },
        },
        ["nodeId"],
    ),
    defineTool(
        "focus_canvas",
        "控制画布视口。传 nodeIds 时把这些节点居中显示；否则可用 zoom 缩放（0.05-5），或用 center 指定画布世界坐标中心点。",
        {
            nodeIds: STRING_ARRAY,
            zoom: { type: "number", minimum: 0.05, maximum: 5 },
            center: { type: "object", properties: { x: { type: "number" }, y: { type: "number" } }, required: ["x", "y"], additionalProperties: false },
        },
    ),
    defineTool(
        "run_canvas_flow",
        "按连线拓扑顺序批量执行画布上已配置好的媒体节点。默认逐个等待完成再执行下游（链式依赖需要等待）；waitForCompletion=false 时只提交不等待。不传 nodeIds 时从当前所有待生成节点开始。只处理有提示词、尚无内容的 idle 图片/视频/音频节点。",
        { nodeIds: STRING_ARRAY, waitForCompletion: { type: "boolean" } },
    ),
    defineTool("arrange_nodes", "整理指定节点；不传 nodeIds 时整理当前画布顶层节点。", { nodeIds: STRING_ARRAY }),
    defineTool(
        "generate_image",
        "创建图片节点和来源连线，并按 Agent 自动生成设置决定是否提交现有图片任务链路。sourceNodeIds 只放真实直接来源，独立生成必须传空数组；其中图片按数组顺序编号为图片1、图片2。",
        {
            prompt: STRING,
            title: STRING,
            sourceNodeIds: STRING_ARRAY,
            size: STRING,
            count: { type: "integer", minimum: 1, maximum: 15 },
        },
        ["prompt", "sourceNodeIds"],
    ),
    defineTool(
        "edit_image",
        "创建图片编辑节点和来源连线，并按 Agent 自动生成设置决定是否提交现有图片编辑链路；必须提供至少一个真实图片来源节点，图片按 sourceNodeIds 顺序编号。",
        { prompt: STRING, title: STRING, sourceNodeIds: STRING_ARRAY, size: STRING, count: { type: "integer", minimum: 1, maximum: 15 } },
        ["prompt", "sourceNodeIds"],
    ),
    defineTool(
        "crop_image",
        "裁剪已有图片节点，生成一个新的图片子节点并连线。crop 为归一化比例（0-1），省略时居中裁成正方形。",
        { nodeId: STRING, crop: IMAGE_RECT, title: STRING },
        ["nodeId"],
    ),
    defineTool(
        "layout_image",
        "本地排版：将一张图片等比缩放、居中放到纯色底板，可加底部椭圆柔影，创建分层子节点，不重绘、不抠图。scale 是图片相对适配尺寸的比例；不透明图片只能添加留白，不能替换图内背景。",
        {
            nodeId: STRING, title: STRING, background: { type: "string", description: "#RRGGBB" },
            width: { type: "integer", minimum: 1, maximum: 4096 }, height: { type: "integer", minimum: 1, maximum: 4096 },
            scale: { type: "number", minimum: 0.01, maximum: 1 }, shadowOpacity: { type: "number", minimum: 0, maximum: 1 },
        },
        ["nodeId", "background"],
    ),
    defineTool(
        "upscale_image",
        "放大已有图片节点，生成一个新的图片子节点并连线。targetLongEdge 为放大后长边像素，最大 4096；algorithm 默认 high。",
        { nodeId: STRING, targetLongEdge: { type: "integer", minimum: 1, maximum: 4096 }, algorithm: { type: "string", enum: UPSCALE_ALGORITHMS }, title: STRING },
        ["nodeId"],
    ),
    defineTool(
        "split_image",
        "按切分线把已有图片节点切成多张图片，每张生成一个子节点并连线。horizontalLines / verticalLines 是 0-1 的归一化切分位置，最多 11 条。",
        { nodeId: STRING, horizontalLines: { type: "array", items: { type: "number", minimum: 0, maximum: 1 }, maxItems: 11 }, verticalLines: { type: "array", items: { type: "number", minimum: 0, maximum: 1 }, maxItems: 11 }, title: STRING },
        ["nodeId"],
    ),
    defineTool(
        "angle_image",
        "基于已有图片节点重新生成新视角，生成一个新的图片编辑子节点并连线。角度范围与画布界面一致；是否真正提交生成受 Agent 自动生成设置控制。",
        {
            nodeId: STRING,
            prompt: STRING,
            horizontalAngle: { type: "integer", minimum: -60, maximum: 60 },
            pitchAngle: { type: "integer", minimum: -45, maximum: 45 },
            cameraDistance: { type: "number", minimum: 1, maximum: 10 },
            wideAngle: { type: "boolean" },
            title: STRING,
        },
        ["nodeId"],
    ),
    defineTool(
        "edit_image_region",
        "局部重绘并创建关联子图。用户要求只改局部、保留面板数字/文字/图标等其他区域不变时优先用本工具，不要用 edit_image 或 generate_image 整图重画。按本轮附图视觉定位，三选一：Qwen3-VL 的 bbox_2d=[左,上,右,下] 或 Gemini 的 box_2d=[上,左,下,右] 均为 0-1000 整数；已知区域用 regions 数组，每项 x、y、width、height 均为 0-1。prompt 描述修改。遵循自动生成设置。",
        { nodeId: STRING, prompt: STRING, bbox_2d: VISION_BOX, box_2d: VISION_BOX, regions: { type: "array", items: IMAGE_RECT, minItems: 1, maxItems: 50 }, title: STRING },
        ["nodeId", "prompt"],
    ),
    defineTool(
        "generate_video",
        "创建视频节点和来源连线，并按 Agent 自动生成设置决定是否提交现有视频任务链路。sourceNodeIds 只放真实直接来源，独立生成必须传空数组；其中图片、视频、音频分别按各自顺序编号。",
        {
            prompt: { type: "string", description: "完整视频提示词，可包含多个内部镜头。有已确认定稿且用户未要求修改时，直接完整填入定稿，不得摘要、删减或另写一版；保留镜头顺序、时间区间、对白/旁白全文和资产引用说明。各镜头时长之和须等于本次视频总时长；不能将各镜统一改成默认 videoSeconds，也不因有分镜就强制拆成多个生成任务。" },
            model: { type: "string", description: "当前视频模型名称，仅用于标注；实际使用前端配置的模型，不覆盖配置。" },
            title: STRING,
            sourceNodeIds: STRING_ARRAY,
            size: STRING,
            seconds: { type: "integer", minimum: -1, maximum: 30, description: "本次视频任务的总时长（秒），不是每个内部镜头的时长。按 videoDuration 的合法范围或离散值填写已确认时长；仅省略时使用当前 videoSeconds 默认值，不得把默认值当成上限。-1 仅用于支持智能时长的模型。" },
            generateAudio: { type: "boolean", description: "仅在用户明确要求本次启用视频音频或将整个视频静音时传入。其余情况省略，沿用全局视频音频设置。无背景音乐和无字幕要求写入 prompt。" },
        },
        ["prompt", "sourceNodeIds"],
    ),
    defineTool(
        "generate_audio",
        "创建音频节点和来源连线，并按 Agent 自动生成设置决定是否提交现有音频任务链路。prompt 是实际朗读文本，instructions 是音色/演绎说明；sourceNodeIds 只放真实直接来源，独立生成必须传空数组。",
        { prompt: STRING, title: STRING, sourceNodeIds: STRING_ARRAY, voice: STRING, instructions: STRING },
        ["prompt", "sourceNodeIds"],
    ),
    defineTool("get_media_task_status", "读取图片、视频或音频节点的生成状态。", { nodeId: STRING }, ["nodeId"]),
];

function normalizeAssistantOptions(raw: unknown[]): CanvasAssistantQuestion["options"] {
    const options: CanvasAssistantQuestion["options"] = [];
    const seen = new Set<string>();
    for (const value of raw) {
        let option: CanvasAssistantQuestion["options"][number] | null = null;
        if (typeof value === "string") {
            if (value.trim()) option = value.trim();
        } else if (isRecord(value) && typeof value.label === "string" && value.label.trim()) {
            const label = value.label.trim();
            option = typeof value.description === "string" && value.description.trim() ? { label, description: value.description.trim() } : label;
        }
        if (!option) continue;
        const key = typeof option === "string" ? option : option.label;
        if (seen.has(key)) continue;
        seen.add(key);
        options.push(option);
    }
    return options;
}

function normalizeAssistantQuestion(item: unknown): CanvasAssistantQuestion | null {
    if (!isRecord(item) || typeof item.question !== "string" || !Array.isArray(item.options)) return null;
    const question = item.question.trim();
    const options = normalizeAssistantOptions(item.options);
    if (!question || options.length < 2) return null;
    return {
        question,
        ...(typeof item.hint === "string" && item.hint.trim() ? { hint: item.hint.trim() } : {}),
        options,
    };
}

// Skill 的 agent-ask 代码块按原样解析成选项卡，避免模型自行合并或丢失 hint / 选项描述。
export function parseAgentAskQuestions(text: string) {
    const questions: CanvasAssistantQuestion[] = [];
    const cleaned = text.replace(/```agent-ask[^\n]*\n([\s\S]*?)```/g, (match, body: string) => {
        try {
            const source = body.trim();
            let data: unknown;
            if (source.startsWith("{") || source.startsWith("[")) {
                data = JSON.parse(source);
            } else {
                const doc = parseDocument(source, { schema: "failsafe", maxAliasCount: 0 });
                if (doc.errors.length || doc.warnings.length) return match;
                data = doc.toJSON();
            }
            const items = Array.isArray(data) ? data : [data];
            const parsed = items.map(normalizeAssistantQuestion).filter((item): item is CanvasAssistantQuestion => Boolean(item));
            if (!parsed.length || parsed.length !== items.length) return match;
            questions.push(...parsed);
            return "";
        } catch {
            return match;
        }
    });
    // 未闭合或解析失败的题块仍在原文中，避免只显示部分题目。
    if (cleaned.includes("```agent-ask")) return { questions: [], text, invalid: true };
    return { questions, text: cleaned.replace(/\n{3,}/g, "\n\n").trim(), invalid: false };
}

export function normalizeCanvasAgentAction(name: unknown, args: unknown, id = nanoid()): CanvasAgentAction {
    if (typeof name !== "string" || !ACTION_NAME_SET.has(name)) throw new Error("模型返回了不允许的工具");
    if (name === "present_choices") {
        const items = isRecord(args) && Array.isArray(args.questions) ? args.questions : [];
        const questions = items.map(normalizeAssistantQuestion).filter((item): item is CanvasAssistantQuestion => Boolean(item));
        return { id, name, arguments: { questions } };
    }
    if (args !== undefined && !isRecord(args)) throw new Error(name + " 的 arguments 必须是对象");
    const input = isRecord(args) ? args : {};
    const definition = canvasAgentToolDefinition(name);
    const { properties, required = [] } = definition.function.parameters;
    const unknownKeys = Object.keys(input).filter((key) => !Object.prototype.hasOwnProperty.call(properties, key));
    if (unknownKeys.length) throw new Error(name + " 不支持参数：" + unknownKeys.join("、"));
    const missingKeys = required.filter((key) => input[key] === undefined);
    if (missingKeys.length) throw new Error(name + " 的 arguments 缺少必填参数：" + missingKeys.join("、"));
    const actionName = name as CanvasAgentActionName;
    let normalized: Record<string, unknown> = {};

    switch (actionName) {
        case "get_canvas_summary":
        case "get_selected_nodes":
        case "get_generation_config":
            break;
        case "query_canvas_nodes": {
            const nodeType = optionalString(input.type);
            if (nodeType && !NODE_TYPES.includes(nodeType)) throw new Error("无效的节点类型");
            normalized = {
                ...(optionalString(input.nodeId) ? { nodeId: optionalString(input.nodeId) } : {}),
                ...(optionalString(input.keyword) ? { keyword: optionalString(input.keyword) } : {}),
                ...(nodeType ? { type: nodeType } : {}),
                page: boundedInteger(input.page, 1, Number.MAX_SAFE_INTEGER) || 1,
                pageSize: boundedInteger(input.pageSize, 1, 50) || 20,
            };
            break;
        }
        case "get_node":
        case "get_upstream_nodes":
        case "get_downstream_nodes":
        case "get_connected_nodes":
        case "get_generation_task":
        case "get_media_task_status":
        case "delete_node":
            normalized = { nodeId: requiredString(input.nodeId, "nodeId") };
            break;
        case "read_skill_file":
            normalized = { skillId: requiredString(input.skillId, "skillId"), path: requiredString(input.path, "path") };
            break;
        case "analyze_video": {
            const { startMs, endMs, detailed } = input;
            if (detailed !== undefined && typeof detailed !== "boolean") throw new Error("detailed 必须是布尔值");
            if ((startMs !== undefined || endMs !== undefined) && (
                typeof startMs !== "number" || typeof endMs !== "number" ||
                !Number.isSafeInteger(startMs) || !Number.isSafeInteger(endMs) || startMs < 0 || endMs <= startMs
            )) {
                throw new Error("请提供有效的视频起止时间");
            }
            normalized = {
                nodeId: requiredString(input.nodeId, "nodeId"),
                question: requiredString(input.question, "question"),
                ...(detailed === true ? { detailed } : {}),
                ...(startMs !== undefined ? { startMs, endMs } : {}),
            };
            break;
        }
        case "delete_connection":
            normalized = { connectionId: requiredString(input.connectionId, "connectionId") };
            break;
        case "create_connection":
            normalized = {
                fromNodeId: requiredString(input.fromNodeId, "fromNodeId"),
                toNodeId: requiredString(input.toNodeId, "toNodeId"),
            };
            break;
        case "create_primary_script_node":
            normalized = {
                title: requiredString(input.title, "title"),
                content: requiredString(input.content, "content"),
                sourceNodeIds: stringArray(input.sourceNodeIds),
                projectTitle: requiredString(input.projectTitle, "projectTitle"),
            };
            break;
        case "create_text_node":
            normalized = {
                title: requiredString(input.title, "title"),
                content: requiredString(input.content, "content"),
                sourceNodeIds: stringArray(input.sourceNodeIds),
            };
            break;
        case "update_text_node":
            normalized = {
                nodeId: requiredString(input.nodeId, "nodeId"),
                ...(optionalString(input.title) ? { title: optionalString(input.title) } : {}),
                ...(optionalString(input.content) ? { content: optionalString(input.content) } : {}),
            };
            if (!normalized.title && !normalized.content) throw new Error("update_text_node 缺少 title 或 content");
            break;
        case "update_node":
            normalized = { nodeId: requiredString(input.nodeId, "nodeId"), title: requiredString(input.title, "title") };
            break;
        case "set_agent_state": {
            const phase = requiredString(input.phase, "phase") as CanvasAgentPhase;
            if (!PHASES.includes(phase)) throw new Error("无效的 Agent 创作阶段");
            const targetDurationSeconds = positiveNumber(input.targetDurationSeconds);
            normalized = {
                phase,
                ...(optionalString(input.brief) ? { brief: optionalString(input.brief) } : {}),
                ...(targetDurationSeconds !== undefined ? { targetDurationSeconds } : {}),
                ...(optionalString(input.approvedPlan) ? { approvedPlan: optionalString(input.approvedPlan) } : {}),
                ...(input.approvedNodeIds !== undefined ? { approvedNodeIds: stringArray(input.approvedNodeIds) } : {}),
                ...(input.referenceNodeIds !== undefined ? { referenceNodeIds: stringArray(input.referenceNodeIds) } : {}),
            };
            break;
        }
        case "create_group": {
            const nodeIds = stringArray(input.nodeIds);
            if (nodeIds.length < 2) throw new Error("create_group 至少需要两个节点");
            normalized = { nodeIds, ...(optionalString(input.title) ? { title: optionalString(input.title) } : {}) };
            break;
        }
        case "update_node_layout": {
            const position = layoutPair(input.position, "position");
            const size = sizePair(input.size);
            if (!position && !size) throw new Error("update_node_layout 至少传 position 或 size");
            normalized = { nodeId: requiredString(input.nodeId, "nodeId"), ...(position ? { position } : {}), ...(size ? { size } : {}) };
            break;
        }
        case "focus_canvas": {
            const zoom = boundedNumber(input.zoom, 0.05, 5);
            const center = layoutPair(input.center, "center");
            normalized = { ...(input.nodeIds !== undefined ? { nodeIds: stringArray(input.nodeIds) } : {}), ...(zoom !== undefined ? { zoom } : {}), ...(center ? { center } : {}) };
            break;
        }
        case "run_canvas_flow": {
            if (input.waitForCompletion !== undefined && typeof input.waitForCompletion !== "boolean") throw new Error("waitForCompletion 必须是布尔值");
            normalized = { ...(input.nodeIds !== undefined ? { nodeIds: stringArray(input.nodeIds) } : {}), ...(typeof input.waitForCompletion === "boolean" ? { waitForCompletion: input.waitForCompletion } : {}) };
            break;
        }
        case "arrange_nodes":
            normalized = { nodeIds: stringArray(input.nodeIds) };
            break;
        case "generate_image":
        case "edit_image": {
            const sourceNodeIds = optionalStringArray(input.sourceNodeIds, "sourceNodeIds");
            normalized = {
                prompt: requiredString(input.prompt, "prompt"),
                ...(sourceNodeIds ? { sourceNodeIds } : {}),
                ...(optionalString(input.title) ? { title: optionalString(input.title) } : {}),
                ...(optionalString(input.size) ? { size: optionalString(input.size) } : {}),
                ...(boundedInteger(input.count, 1, 15) ? { count: boundedInteger(input.count, 1, 15) } : {}),
            };
            if (actionName === "edit_image" && sourceNodeIds && !sourceNodeIds.length) throw new Error("edit_image 缺少图片来源节点");
            break;
        }
        case "crop_image": {
            normalized = { nodeId: requiredString(input.nodeId, "nodeId"), ...(input.crop !== undefined ? { crop: imageRect(input.crop, "crop") } : {}), ...(optionalString(input.title) ? { title: optionalString(input.title) } : {}) };
            break;
        }
        case "layout_image": {
            const background = requiredString(input.background, "background");
            if (!/^#[\da-f]{6}$/i.test(background)) throw new Error("底色必须是 #RRGGBB");
            const width = boundedInteger(input.width, 1, 4096);
            const height = boundedInteger(input.height, 1, 4096);
            if (Boolean(width) !== Boolean(height)) throw new Error("请同时指定宽度和高度");
            normalized = {
                nodeId: requiredString(input.nodeId, "nodeId"), background, width, height,
                scale: boundedNumber(input.scale, 0.01, 1) ?? 1,
                shadowOpacity: boundedNumber(input.shadowOpacity, 0, 1) ?? 0,
                title: optionalString(input.title),
            };
            break;
        }
        case "upscale_image": {
            const algorithm = optionalString(input.algorithm);
            if (algorithm && !UPSCALE_ALGORITHMS.includes(algorithm)) throw new Error("无效的放大算法");
            const targetLongEdge = boundedInteger(input.targetLongEdge, 1, 4096);
            normalized = {
                nodeId: requiredString(input.nodeId, "nodeId"),
                ...(targetLongEdge !== undefined ? { targetLongEdge } : {}),
                ...(algorithm ? { algorithm } : {}),
                ...(optionalString(input.title) ? { title: optionalString(input.title) } : {}),
            };
            break;
        }
        case "split_image": {
            normalized = {
                nodeId: requiredString(input.nodeId, "nodeId"),
                ...(input.horizontalLines !== undefined ? { horizontalLines: splitLines(input.horizontalLines, "horizontalLines") } : {}),
                ...(input.verticalLines !== undefined ? { verticalLines: splitLines(input.verticalLines, "verticalLines") } : {}),
                ...(optionalString(input.title) ? { title: optionalString(input.title) } : {}),
            };
            break;
        }
        case "angle_image": {
            const horizontalAngle = boundedInteger(input.horizontalAngle, -60, 60);
            const pitchAngle = boundedInteger(input.pitchAngle, -45, 45);
            const cameraDistance = boundedNumber(input.cameraDistance, 1, 10);
            if (input.wideAngle !== undefined && typeof input.wideAngle !== "boolean") throw new Error("wideAngle 必须是布尔值");
            normalized = {
                nodeId: requiredString(input.nodeId, "nodeId"),
                ...(optionalString(input.prompt) ? { prompt: optionalString(input.prompt) } : {}),
                ...(horizontalAngle !== undefined ? { horizontalAngle } : {}),
                ...(pitchAngle !== undefined ? { pitchAngle } : {}),
                ...(cameraDistance !== undefined ? { cameraDistance } : {}),
                ...(typeof input.wideAngle === "boolean" ? { wideAngle: input.wideAngle } : {}),
                ...(optionalString(input.title) ? { title: optionalString(input.title) } : {}),
            };
            break;
        }
        case "edit_image_region": {
            normalized = {
                nodeId: requiredString(input.nodeId, "nodeId"),
                prompt: requiredString(input.prompt, "prompt"),
                regions: imageEditRegions(input),
                ...(input.regions === undefined ? { fromVision: true } : {}),
                ...(optionalString(input.title) ? { title: optionalString(input.title) } : {}),
            };
            break;
        }
        case "generate_video": {
            const sourceNodeIds = optionalStringArray(input.sourceNodeIds, "sourceNodeIds");
            const seconds = boundedInteger(input.seconds, -1, 30);
            if (input.model !== undefined) optionalString(input.model);
            if (input.generateAudio !== undefined && typeof input.generateAudio !== "boolean") throw new Error("generateAudio 必须是布尔值");
            normalized = {
                prompt: requiredString(input.prompt, "prompt"),
                ...(sourceNodeIds ? { sourceNodeIds } : {}),
                ...(optionalString(input.title) ? { title: optionalString(input.title) } : {}),
                ...(optionalString(input.size) ? { size: optionalString(input.size) } : {}),
                ...(seconds !== undefined ? { seconds } : {}),
                ...(typeof input.generateAudio === "boolean" ? { generateAudio: input.generateAudio } : {}),
            };
            break;
        }
        case "generate_audio": {
            const sourceNodeIds = optionalStringArray(input.sourceNodeIds, "sourceNodeIds");
            normalized = {
                prompt: requiredString(input.prompt, "prompt"),
                ...(sourceNodeIds ? { sourceNodeIds } : {}),
                ...(optionalString(input.title) ? { title: optionalString(input.title) } : {}),
                ...(optionalString(input.voice) ? { voice: optionalString(input.voice) } : {}),
                ...(optionalString(input.instructions) ? { instructions: optionalString(input.instructions) } : {}),
            };
            break;
        }
    }

    return { id, name: actionName, arguments: normalized };
}

export async function parseCanvasAgentJson(content: string, { allowRepair = false }: { allowRepair?: boolean } = {}): Promise<ParsedCanvasAgentJson> {
    const json = extractJsonObject(content);
    let actionPayload = /[{,]\s*["']?actions["']?\s*:/.test(content);
    if (!json && !actionPayload) return { parsed: false, actions: [], reply: content.trim() };
    try {
        let payload: unknown;
        try {
            payload = JSON.parse(json);
        } catch {
            if (!allowRepair) throw new Error("工具 JSON 不是合法 JSON");
            const repairSource = json || stripJsonFence(content);
            const sourceStructure = inspectJsonStructure(repairSource);
            if (!sourceStructure.complete) throw new Error("JSON 输出被截断，本批操作未执行");
            const { jsonrepair } = await import("jsonrepair");
            const repaired = jsonrepair(repairSource);
            if (inspectJsonStructure(repaired).tokens !== sourceStructure.tokens) throw new Error("JSON 修复改变了操作结构，本批操作未执行");
            payload = JSON.parse(repaired);
        }
        if (!isRecord(payload) || !Object.prototype.hasOwnProperty.call(payload, "actions")) return { parsed: false, actions: [], reply: content.trim() };
        actionPayload = true;
        if (!Array.isArray(payload.actions)) throw new Error("actions 必须是数组");
        let hasChoiceCall = false;
        const batch = payload.actions.filter((item) => {
            if (!isRecord(item) || (item.tool || item.name) !== "present_choices") return true;
            if (hasChoiceCall) return false;
            hasChoiceCall = true;
            return true;
        });
        const canvasActionCount = batch.length - (hasChoiceCall ? 1 : 0);
        if (canvasActionCount > 12) throw new Error("单次最多执行 12 个画布操作，请拆分调用");
        const outerKeys = Object.keys(payload).filter((key) => key !== "actions" && key !== "reply");
        if (outerKeys.length) throw new Error("JSON 外层不支持字段：" + outerKeys.join("、") + "；工具参数必须放在对应 action 的 arguments 中");
        const actions = batch.map((item) => {
            if (!isRecord(item)) throw new Error("actions 中的每项必须是工具调用对象");
            const name = item.tool || item.name;
            const misplacedKeys = Object.keys(item).filter((key) => !["id", "tool", "name", "arguments"].includes(key));
            let args = item.arguments;
            if (misplacedKeys.length && name !== "present_choices") {
                if (typeof name !== "string" || !ACTION_NAME_SET.has(name)) throw new Error("模型返回了不允许的工具");
                if (args !== undefined && !isRecord(args)) throw new Error(name + " 的 arguments 必须是对象");
                const supported = canvasAgentToolDefinition(name).function.parameters.properties;
                const unsupported = misplacedKeys.filter((key) => !Object.prototype.hasOwnProperty.call(supported, key));
                if (unsupported.length) throw new Error(name + " 不支持参数：" + unsupported.join("、"));
                const normalizedArgs = { ...(isRecord(args) ? args : {}) };
                const conflicts = misplacedKeys.filter((key) => Object.prototype.hasOwnProperty.call(normalizedArgs, key));
                if (conflicts.length) throw new Error(conflicts.join("、") + " 同时出现在 arguments 内外层");
                misplacedKeys.forEach((key) => { normalizedArgs[key] = item[key]; });
                args = normalizedArgs;
            }
            return normalizeCanvasAgentAction(name, args, typeof item.id === "string" && item.id ? item.id : nanoid());
        });
        return { parsed: true, actions, reply: typeof payload.reply === "string" ? payload.reply.trim() : "" };
    } catch (error) {
        if (actionPayload) return { parsed: false, actions: [], reply: "", error: error instanceof Error ? error.message : "工具 JSON 格式错误" };
        return { parsed: false, actions: [], reply: content.trim() };
    }
}

function canvasAgentToolDefinition(name: string) {
    if (name === "analyze_video") return CANVAS_AGENT_VIDEO_TOOL;
    return name === "read_skill_file" ? CANVAS_AGENT_SKILL_FILE_TOOL : CANVAS_AGENT_TOOLS.find((tool) => tool.function.name === name)!;
}

// 手动连线（先按端口定方向）与 Agent create_connection 共用的端点类型规则。
export function canvasConnectionTypeError(from: CanvasNodeData | undefined, to: CanvasNodeData | undefined) {
    if (!from || !to) return "找不到节点";
    if (from.id === to.id) return "节点不能连接到自身";
    if (from.type === CanvasNodeType.Group || to.type === CanvasNodeType.Group) return "分组节点不能作为连线端点";
    if (from.type === CanvasNodeType.Config) return "配置节点只能接收输入，不能作为上游";
    if (from.type === CanvasNodeType.Director || to.type === CanvasNodeType.Director) {
        const other = from.type === CanvasNodeType.Director ? to.type : from.type;
        if (!isCanvasImageNodeType(other)) return "3D 导演台只能连接图片节点";
    }
    return null;
}

export function canvasConnectionCreatesCycle(connections: Array<{ fromNodeId: string; toNodeId: string }>, fromNodeId: string, toNodeId: string) {
    const adjacency = new Map<string, string[]>();
    connections.forEach((connection) => adjacency.set(connection.fromNodeId, [...(adjacency.get(connection.fromNodeId) || []), connection.toNodeId]));
    const stack = [toNodeId];
    const visited = new Set<string>();
    while (stack.length) {
        const current = stack.pop()!;
        if (current === fromNodeId) return true;
        if (visited.has(current)) continue;
        visited.add(current);
        stack.push(...(adjacency.get(current) || []));
    }
    return false;
}

export function canvasAgentActionLabel(action: CanvasAgentAction) {
    const labels: Record<CanvasAgentActionName, string> = {
        present_choices: "正在准备选项",
        get_canvas_summary: "正在读取画布",
        get_selected_nodes: "正在读取选中节点",
        query_canvas_nodes: "正在查找画布节点",
        get_node: "正在读取节点",
        get_upstream_nodes: "正在读取上游节点",
        get_downstream_nodes: "正在读取下游节点",
        get_connected_nodes: "正在读取关联节点",
        get_generation_config: "正在读取生成配置",
        get_generation_task: "正在读取任务状态",
        read_skill_file: "正在读取 Skill 文件",
        set_agent_state: "正在保存创作进度",
        create_primary_script_node: "正在创建主剧本节点",
        create_text_node: "正在创建文本节点",
        update_text_node: "正在更新文本节点",
        update_node: "正在更新节点",
        delete_node: "正在删除节点",
        update_node_layout: "正在调整节点位置尺寸",
        focus_canvas: "正在调整画布视口",
        run_canvas_flow: "正在按连线执行画布",
        create_connection: "正在创建连线",
        delete_connection: "正在删除连线",
        create_group: "正在创建分组",
        arrange_nodes: "正在整理画布",
        generate_image: "正在创建图片节点",
        edit_image: "正在创建图片编辑节点",
        crop_image: "正在裁剪图片",
        layout_image: "正在分层排版",
        upscale_image: "正在放大图片",
        split_image: "正在切分图片",
        angle_image: "正在生成新视角",
        edit_image_region: "正在局部改图",
        generate_video: "正在创建视频节点",
        generate_audio: "正在创建音频节点",
        get_media_task_status: "正在读取媒体任务",
        analyze_video: "正在分析视频画面",
    };
    return labels[action.name];
}

export function isCanvasAgentMediaAction(action: CanvasAgentAction) {
    return action.name === "generate_image" || action.name === "edit_image" || action.name === "generate_video" || action.name === "generate_audio";
}

export function isDesignerImageRequest(action: CanvasAgentAction) {
    return action.name === "edit_image_region" || action.name === "edit_image" || action.name === "generate_image" || action.name === "angle_image";
}

function imageRequestKey(action: CanvasAgentAction) {
    return JSON.stringify([action.name, { ...action.arguments, title: undefined, fromVision: undefined, count: action.arguments.count ?? 1 }]);
}

function designerImageRequests(actions: CanvasAgentAction[]) {
    const requests = new Map<string, CanvasAgentAction>();
    for (const action of actions.filter(isDesignerImageRequest)) requests.set(imageRequestKey(action), action);
    return [...requests.values()];
}

export function designerImageCount(actions: CanvasAgentAction[]) {
    return designerImageRequests(actions).reduce((sum, action) => sum + Number(action.arguments.count ?? 1), 0);
}

export function designerImageBatchError(actions: CanvasAgentAction[], plan: DesignerPlan, nonImages: string[] = []) {
    const requests = designerImageRequests(actions);
    const counts = requests.map(action => Number(action.arguments.count ?? 1));
    if (!counts.length) return;
    const total = counts.reduce((sum, count) => sum + count, 0);
    const expected = plan.imageCount ?? 1;
    if (total !== expected) return "本轮计划生成 " + expected + " 张，工具请求了 " + total + " 张，请按计划一次提交。";
    const outputs = plan.outputs;
    if (outputs && (outputs.length !== counts.length || outputs.some((output, index) => output.count !== counts[index]))) {
        return "请按交付顺序给每种画面各写一条独立指令，只有同一画面的多个候选才合并为 count。";
    }
    for (const [index, action] of requests.entries()) {
        const expectedIds = outputs?.[index].sourceNodeIds ?? plan.sourceNodeIds;
        const actual = imageSources(action, plan.sourceNodeIds, nonImages);
        if (actual.length !== expectedIds.length || actual.some((id, i) => id !== expectedIds[i])) {
            return "第 " + (index + 1) + " 项的直接来源必须按顺序为 " + JSON.stringify(expectedIds) + "，请修正后整批提交。";
        }
    }
}

// 每条用户消息独立缓存。工具调用 ID 会随重试变化，使用归一化参数识别同一次生成。
export function deduplicateCanvasImageCalls(execute: (action: CanvasAgentAction, signal: AbortSignal) => Promise<CanvasAgentToolResult>) {
    const calls = new Map<string, Promise<CanvasAgentToolResult>>();
    return (action: CanvasAgentAction, signal: AbortSignal) => {
        if (!isDesignerImageRequest(action)) return execute(action, signal);
        const key = imageRequestKey(action);
        const existing = calls.get(key);
        if (existing) return existing;
        const result = execute(action, signal);
        calls.set(key, result);
        return result;
    };
}

const readTools = new Set(["present_choices", "get_canvas_summary", "get_selected_nodes", "get_node", "query_canvas_nodes",
    "get_upstream_nodes", "get_downstream_nodes", "get_connected_nodes", "get_generation_config", "get_generation_task",
    "get_media_task_status", "read_skill_file", "analyze_video"]);
const imageTools = new Set(["edit_image", "generate_image", "edit_image_region", "crop_image", "layout_image", "upscale_image", "split_image", "angle_image"]);

export function designerTools(task: DesignerPlan["task"]) {
    return CANVAS_AGENT_TOOLS.filter(({ function: tool }) => {
        if (readTools.has(tool.name)) return true;
        if (task === "image") return imageTools.has(tool.name);
        if (task === "arrange") return ["arrange_nodes", "update_node_layout", "create_group", "focus_canvas"].includes(tool.name);
        if (tool.name === "arrange_nodes") return false;
        if (task === "canvas") return !imageTools.has(tool.name) && !["generate_video", "generate_audio", "run_canvas_flow"].includes(tool.name);
        return task === "media";
    });
}

export function isDesignerWrite(action: CanvasAgentAction) {
    return !readTools.has(action.name);
}

function imageSources(action: CanvasAgentAction, images: string[], nonImages: string[]): string[] {
    const { nodeId, sourceNodeIds } = action.arguments;
    return Array.isArray(sourceNodeIds) ? sourceNodeIds.filter(id => !nonImages.includes(id))
        : nodeId ? [String(nodeId)] : images;
}

// 工具使用的图片可以是系列中的一部分，但必须与实际发给模型的图片顺序一致。
export function validateDesignerSources(action: CanvasAgentAction, images: string[], nonImages: string[]) {
    if (!imageTools.has(action.name)) return;
    const sources = imageSources(action, images, nonImages);
    if (!sources.length && (images.length || action.name !== "generate_image")) return "图片操作缺少本轮原图";
    let previous = -1;
    for (const id of sources) {
        const index = images.indexOf(id);
        if (index <= previous) return "图片来源或顺序与本轮附图不一致，请核对后重新调用";
        previous = index;
    }
}

const mediaSourceActions = new Set<CanvasAgentActionName>(["generate_image", "edit_image", "generate_video", "generate_audio", "crop_image", "layout_image", "upscale_image", "split_image", "angle_image", "edit_image_region"]);

// 媒体和图片工具的直接来源只能是本轮允许的来源，不能从画布节点索引里自选旧图。
export function designerToolSourceError(action: CanvasAgentAction, allowedSourceIds: ReadonlySet<string>) {
    if (!mediaSourceActions.has(action.name)) return "";
    const { sourceNodeIds, nodeId } = action.arguments;
    const ids = Array.isArray(sourceNodeIds) ? sourceNodeIds.filter((id): id is string => typeof id === "string") : typeof nodeId === "string" ? [nodeId] : [];
    const blocked = ids.find(id => !allowedSourceIds.has(id));
    return blocked ? "节点 " + blocked + " 不是本轮引用、选中或同一对话承接的图片，请先让用户点选或引用该图片" : "";
}

function extractJsonObject(content: string) {
    const trimmed = stripJsonFence(content);
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    return start >= 0 && end > start ? trimmed.slice(start, end + 1) : "";
}

function stripJsonFence(content: string) {
    return content.trim().replace(/^\x60\x60\x60(?:json)?\s*/i, "").replace(/\s*\x60\x60\x60$/, "");
}

function inspectJsonStructure(value: string) {
    const start = value.indexOf("{");
    if (start < 0) return { complete: false, tokens: "" };
    const stack: string[] = [];
    let quote = "";
    let escaped = false;
    let tokens = "";
    let rootEnd = -1;

    for (let index = start; index < value.length; index++) {
        const char = value[index];
        if (rootEnd >= 0) continue;
        if (quote) {
            if (escaped) escaped = false;
            else if (char === "\\") escaped = true;
            else if (char === quote) quote = "";
            continue;
        }
        if (char === '"' || char === "'") {
            quote = char;
            continue;
        }
        if (char === "{" || char === "[") {
            stack.push(char);
            tokens += char;
            continue;
        }
        if (char !== "}" && char !== "]") continue;
        tokens += char;
        const open = stack.pop();
        if ((char === "}" && open !== "{") || (char === "]" && open !== "[")) return { complete: false, tokens };
        if (!stack.length) rootEnd = index;
    }
    return { complete: rootEnd >= 0 && !value.slice(rootEnd + 1).trim(), tokens };
}

function requiredString(value: unknown, key: string) {
    if (typeof value !== "string") throw new Error(key + " 必须是字符串");
    const text = value.trim();
    if (!text) throw new Error(key + " 不能为空");
    return text;
}

function optionalString(value: unknown) {
    if (value === undefined) return "";
    if (typeof value !== "string") throw new Error("可选文本参数必须是字符串");
    return value.trim();
}

function stringArray(value: unknown, key = "节点 ID") {
    if (value === undefined) return [];
    if (!Array.isArray(value)) throw new Error(key + " 必须是字符串数组");
    if (value.length > 50) throw new Error("节点 ID 数组最多允许 50 项，请拆分调用");
    return [...new Set(value.map((item) => {
        if (typeof item !== "string" || !item.trim()) throw new Error(key + " 必须是字符串数组");
        return item.trim();
    }))];
}

function optionalStringArray(value: unknown, key: string) {
    if (value === undefined) return undefined;
    return stringArray(value, key);
}

function positiveNumber(value: unknown) {
    if (value === undefined) return undefined;
    if (typeof value !== "number" || !Number.isFinite(value) || value < 1) throw new Error("数值必须是大于等于 1 的数字");
    return value;
}

function boundedInteger(value: unknown, min: number, max: number) {
    const number = boundedNumber(value, min, max);
    if (number !== undefined && !Number.isInteger(number)) throw new Error("数值必须是整数");
    return number;
}

function boundedNumber(value: unknown, min: number, max: number) {
    if (value === undefined) return undefined;
    if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) throw new Error("数值必须在 " + min + " 到 " + max + " 之间");
    return value;
}

function imageEditRegions(input: Record<string, unknown>) {
    const { regions, bbox_2d, box_2d } = input;
    if ([regions, bbox_2d, box_2d].filter(value => value !== undefined).length !== 1) throw new Error("局部修改必须且只能提供一种选区");
    if (regions !== undefined) {
        if (!Array.isArray(regions) || regions.length < 1 || regions.length > 50) throw new Error("regions 需要 1 到 50 个区域");
        return regions.map(region => imageRect(region, "region"));
    }
    const box = bbox_2d ?? box_2d;
    if (!Array.isArray(box) || box.length !== 4 || !box.every(n => Number.isInteger(n) && n >= 0 && n <= 1000)) {
        throw new Error("视觉定位框需要四个 0 到 1000 的整数");
    }
    const [left, top, right, bottom] = bbox_2d ? box : [box[1], box[0], box[3], box[2]];
    if (right <= left || bottom <= top) throw new Error("视觉定位框宽高必须为正");
    return [{ x: left / 1000, y: top / 1000, width: (right - left) / 1000, height: (bottom - top) / 1000 }];
}

function imageRect(value: unknown, key: string) {
    if (!isRecord(value)) throw new Error(key + " 必须包含 x、y、width、height");
    const x = boundedNumber(value.x, 0, 1);
    const y = boundedNumber(value.y, 0, 1);
    const width = boundedNumber(value.width, 0, 1);
    const height = boundedNumber(value.height, 0, 1);
    if (x === undefined || y === undefined || width === undefined || height === undefined) throw new Error(key + " 缺少 x、y、width 或 height");
    if (width <= 0 || height <= 0 || x + width > 1 || y + height > 1) throw new Error(key + " 必须落在图片范围内且宽高大于 0");
    return { x, y, width, height };
}

function layoutPair(value: unknown, key: string, min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER) {
    if (value === undefined) return undefined;
    if (!isRecord(value)) throw new Error(key + " 必须是对象");
    const x = boundedNumber(value.x, min, max);
    const y = boundedNumber(value.y, min, max);
    if (x === undefined || y === undefined) throw new Error(key + " 缺少 x 或 y");
    return { x, y };
}

function sizePair(value: unknown) {
    if (value === undefined) return undefined;
    if (!isRecord(value)) throw new Error("size 必须是对象");
    const width = boundedNumber(value.width, 80, 3000);
    const height = boundedNumber(value.height, 60, 3000);
    if (width === undefined || height === undefined) throw new Error("size 缺少 width 或 height");
    return { width, height };
}

function splitLines(value: unknown, key: string) {
    if (!Array.isArray(value) || value.length > 11) throw new Error(key + " 最多 11 条切分线");
    const lines = value.map((line) => {
        const position = boundedNumber(line, 0, 1);
        if (position === undefined || position <= 0 || position >= 1) throw new Error(key + " 必须大于 0 且小于 1");
        return position;
    });
    return [...new Set(lines)].sort((left, right) => left - right);
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
