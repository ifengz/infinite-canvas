import assert from "node:assert/strict";
import test from "node:test";
import { defaultConfig, type AiConfig } from "@/stores/use-config-store";
import { canvasDesignerModels } from "./canvas-model-selection";
import { imageToolSuggestion, productImageDraft } from "@/lib/image-reference-prompt";
import { buildCanvasAgentContext, canvasAgentView, canvasAgentWindow, canvasCornerImage, designerOutputIds } from "../agent/canvas-agent-context";
import { buildCanvasAgentSkillPrompt, designerPlanSourceError, designerPrompt, imagePromptSections, parseDesignerPlan, referenceStyleIntent } from "../agent/canvas-agent-skills";
import { createCanvasAgentState, designerAllowedSourceIds, designerSourceHistory, parseImageReview, runCanvasAgent } from "../agent/canvas-agent-runtime";
import { deduplicateCanvasImageCalls, designerImageBatchError, designerImageCount, designerToolSourceError, designerTools, normalizeCanvasAgentAction, parseAgentAskQuestions, validateDesignerSources, type CanvasAgentActionName } from "../agent/canvas-agent-tools";
import { CORE_SKILL } from "../agent/skills/core";
import { VIDEO_SINGLE_SHOT_SKILL } from "../agent/skills/video-single-shot";
import { CanvasNodeType, type CanvasAssistantMessage, type CanvasAssistantReference, type CanvasNodeData } from "../types";
import { buildNodeGenerationContext } from "../components/canvas-node-generation";
import { availableCanvasReferences, buildAllCanvasResourceReferences, remapPromptReferences } from "./canvas-resource-references";
import { mediaPromptReferences, preservePromptReferences, promptIssue, togglePromptLine, visualPresets } from "./canvas-visual-prompt";

test("designer uses configured agent and fallback models, and keeps endpoint and channel for each", () => {
    const config: AiConfig = {
        ...defaultConfig, channelMode: "remote", apiMode: "responses", textModel: "gpt-4.1", textChannelId: "chat",
        agentModel: "vendor/deepseek-v4.1-flash", agentFallbackModel: "gpt-4o",
        models: ["gpt-image-2", "gpt-4o", "gpt-4.1", "vendor/deepseek-v4.1-flash"],
        publicChannels: [
            { id: "chat", models: ["gpt-image-2", "gpt-4o", "gpt-4.1"] },
            { id: "primary", models: ["vendor/deepseek-v4.1-flash"] },
        ],
    };
    const { current, fallback, notice } = canvasDesignerModels(config);
    assert.equal(current.model, "vendor/deepseek-v4.1-flash");
    assert.equal(current.textModel, current.model);
    assert.equal(current.apiMode, "chat");
    assert.equal(current.activeChannelId, "primary");
    assert.equal(current.textChannelId, "primary");
    assert.equal(fallback?.model, "gpt-4o");
    assert.equal(fallback?.textModel, fallback?.model);
    assert.equal(fallback?.textChannelId, "chat");
    assert.equal(fallback?.apiMode, "responses");
    assert.equal(notice, undefined);
    assert.equal(config.textModel, "gpt-4.1");
});

test("designer falls back to text model when agent model is unset and auto-picks a distinct fallback", () => {
    const models = ["gpt-image-2", "gemini-3-flash", "deepseek-flash", "gpt-6.1-terra"];
    const config = { ...defaultConfig, channelMode: "remote" as const, apiMode: "chat", textModel: "gemini-3-flash", models, publicChannels: [{ id: "one", models }] };
    const blank = canvasDesignerModels(config);
    assert.equal(blank.current.model, "gemini-3-flash");
    assert.equal(blank.current.apiMode, "chat");
    assert.ok(blank.fallback && blank.fallback.model !== blank.current.model);
    assert.notEqual(blank.fallback?.model, "gpt-image-2");

    const exact = canvasDesignerModels({ ...config, agentModel: "vendor/deepseek-flash", agentFallbackModel: "gemini-3-flash" });
    assert.equal(exact.current.model, "gemini-3-flash");
    assert.ok(exact.fallback && exact.fallback.model !== exact.current.model);
    const unavailableFallback = canvasDesignerModels({ ...config, agentModel: "gemini-3-flash", agentFallbackModel: "missing-model" });
    assert.ok(unavailableFallback.fallback && unavailableFallback.fallback.model !== unavailableFallback.current.model);
});

test("designer skips disabled channels and reports unavailable configured agent model", () => {
    const config: AiConfig = {
        ...defaultConfig, channelMode: "remote", textModel: "deepseek-v4.1", textChannelId: "off", agentModel: "deepseek-v4.1",
        models: ["deepseek-v4.1", "gpt-image-2", "gpt-4o"],
        publicChannels: [
            { id: "off", enabled: false, models: ["deepseek-v4.1"] },
            { id: "chat", models: ["gpt-image-2", "gpt-4o"] },
        ],
    };
    const models = canvasDesignerModels(config);
    assert.equal(models.current.textModel, "gpt-4o");
    assert.ok(models.notice);
    assert.equal(models.fallback, undefined);
    config.publicChannels.push({ id: "one", models: ["deepseek-v4.1"] }, { id: "two", models: ["deepseek-v4.1"] });
    const resolved = canvasDesignerModels(config);
    assert.equal(resolved.current.model, "deepseek-v4.1");
    assert.equal(resolved.current.activeChannelId, "one");
    assert.equal(resolved.notice, undefined);
});

test("localized color edits can omit the target color and preserve the full instruction", () => {
    for (const text of ["只修改婴儿衣服的颜色，其他不变", "修改衣服颜色", "把衣服的颜色调整一下", "仅调整袖口，保留其他细节"]) {
        assert.deepEqual(imageToolSuggestion(text, "图片1"), { tool: "涂选区域修改", text });
    }
    for (const text of ["不要修改衣服颜色", "不修改衣服的颜色", "修改整张图的颜色", "只调整全图亮度", "如何修改衣服的颜色？", "衣服颜色不变"]) {
        assert.equal(imageToolSuggestion(text, "图片1"), undefined);
    }
});

test("single product shortcuts exclude other references, global edits and negation", () => {
    const suggest = (text: string) => imageToolSuggestion(text, "图片6");
    for (const text of ["@图片60 改成蓝色", "不要改成蓝色", "把画面整体改成暖色调", "把图一换成图二", "如何去掉背景？"]) {
        assert.equal(suggest(text), undefined);
    }
    assert.deepEqual(suggest("图片6 把杯身换成红色，Logo不要改"), { tool: "涂选区域修改", text: "把杯身换成红色，Logo不要改" });
    assert.equal(suggest("@图片6 做一套商品图")?.tool, "商品套图");
    assert.equal(suggest("图片6 把机身换成黑色和绿色")?.tool, "SKU 批量替换");
    assert.deepEqual(productImageDraft("把红色机身换成黑色和绿色"), { common: "把红色机身换成指定颜色", items: "黑色\n绿色" });
});

const nodes: CanvasNodeData[] = ["front", "side", "target", "child", "leaf"].map(id => ({
    id, title: id, type: CanvasNodeType.Image, position: { x: 0, y: 0 }, width: 80, height: 80, metadata: { content: id },
}));

test("only unconnected upstream candidates are offered, even with a downstream cycle", () => {
    const links = [["front", "target"], ["target", "child"], ["child", "leaf"], ["leaf", "child"]].map(([fromNodeId, toNodeId]) => ({ id: fromNodeId, fromNodeId, toNodeId }));
    assert.deepEqual(availableCanvasReferences("target", nodes, links).map(item => item.nodeId), ["side"]);
});

test("reorder follows node identity, disconnect cannot silently reuse a number", () => {
    const pair = nodes.slice(0, 2);
    const before = buildAllCanvasResourceReferences(pair);
    const after = buildAllCanvasResourceReferences(pair.reverse());
    const prompt = "【商品】@图片1；场景图片2，@图片12";
    assert.equal(remapPromptReferences(prompt, before, after), "【商品】@图片2；场景图片1，@图片12");
    const broken = remapPromptReferences(prompt, before, after.slice(0, 1));
    assert.match(promptIssue(broken, after), /断开/);
    assert.match(promptIssue(prompt, before), /图片12/);
});

test("old continuation drafts never repeat the same frame as a reference, while Kling keeps its ordered list", () => {
    const links = ["front", "side"].map(id => ({ id, fromNodeId: id, toNodeId: "target" }));
    const video = { ...nodes[2], type: CanvasNodeType.Video, metadata: { klingImageNodeIds: ["front", "side"] } };
    const kling = buildNodeGenerationContext("target", [nodes[0], nodes[1], video], links, "");
    assert.deepEqual(kling.referenceImages.map(image => image.id), ["front", "side"]);
    assert.equal(kling.firstFrame, null);
    const metadata = { ...video.metadata, firstFrameNodeId: "front", lastFrameNodeId: "side" };
    for (const target of [{ ...video, metadata }, { ...video, type: CanvasNodeType.Config, metadata: { ...metadata, generationMode: "video" as const, composerContent: "描述" } }]) {
        const context = buildNodeGenerationContext("target", [nodes[0], nodes[1], target], links, "描述");
        assert.deepEqual(context.referenceImages, []);
        assert.equal(context.firstFrame?.id, "front");
        assert.equal(context.lastFrame?.id, "side");
    }
});

test("adding a numbered image keeps the pinned first frame in the product role", () => {
    const video: CanvasNodeData = { ...nodes[2], type: CanvasNodeType.Video, metadata: { firstFrameNodeId: "front", prompt: "【商品】@图片1" } };
    const canvas = [nodes[0], nodes[1], video];
    const before = [{ id: "a", fromNodeId: "front", toNodeId: video.id, referenceOrder: 0 }];
    const after = [...before, { id: "b", fromNodeId: "side", toNodeId: video.id }];
    const references = mediaPromptReferences(video, canvas, after);
    assert.deepEqual(references.map(item => [item.nodeId, item.label]), [["front", "图片2"], ["side", "图片1"]]);
    const updated = preservePromptReferences(video, canvas, before, after);
    assert.equal(updated.metadata?.prompt, "【商品】@图片2");
    const disconnected = preservePromptReferences(updated, canvas, after, after.slice(1));
    assert.match(promptIssue(disconnected.metadata!.prompt!, references), /断开/);
});

test("an ordinary prompt skips graph scans when a shared source is deleted", () => {
    const target = { ...nodes[2], metadata: { prompt: "商品宣传图" } };
    const links = new Proxy([], { get() { throw new Error("unexpected graph access"); } });
    assert.equal(preservePromptReferences(target, nodes, links, []), target);
});

test("switch or remove presets without touching handwritten text", () => {
    const original = "商品展示\n【风格】保留手写的描述";
    const toggle = (text: string, value: string) => togglePromptLine(text, "风格", value, visualPresets.风格);
    const changed = toggle(toggle(original, "电影写实"), "商业摄影");
    assert.equal(changed, `${original}\n【风格】商业摄影`);
    assert.equal(toggle(changed, "商业摄影"), original);
    assert.match(promptIssue(`${changed}\n【风格】电影写实`, []), /多个风格/);
});

test("validate explicit time ranges only with a fixed duration", () => {
    assert.equal(promptIssue("0-2秒，2至6秒", [], "6"), "");
    assert.match(promptIssue("2-6.5s", [], "6"), /6.5s/);
    assert.match(promptIssue("5-3秒", [], "6"), /核对/);
    assert.match(promptIssue("0秒至9秒", [], "6"), /核对/);
    assert.match(promptIssue("镜头 2：0s-9s", [], "6"), /核对/);
    assert.equal(promptIssue("包装上印着「静置10-12秒」", [], "6"), "");
    assert.equal(promptIssue("秒表倒计时从 10 至 1 秒", [], "6"), "");
    assert.equal(promptIssue("0-10秒", [], "auto"), "");
});

test("director and inspection prompts respect the selected skill", () => {
    const context = buildCanvasAgentContext({ projectId: "project", projectTitle: "test", nodes, selectedNodeIds: [], connections: [], config: defaultConfig, autoGenerateMedia: false,
        agentState: { phase: "intake", approvedNodeIds: [], referenceNodeIds: [], pendingTaskIds: [], completedTaskIds: [] } });
    assert.match(buildCanvasAgentSkillPrompt("video", "品牌宣传片", context), /【导演调度】/);
    assert.match(buildCanvasAgentSkillPrompt("review", "成品验收", context), /【成品验收】只读检查/);
    assert.doesNotMatch(buildCanvasAgentSkillPrompt("video", "品牌宣传片", context, "自选规则"), /【导演调度】/);
});

test("视野按缩放和平移剔除屏外、边缘和折叠子图，重复读取不会改变顺序", () => {
    const layout = [99, 100, 440, 500, 900].map((x, i) => ({ ...nodes[i], position: { x, y: 80 }, width: 1 }));
    const read = () => canvasAgentView(layout, new Set(["side"]), { x: -200, y: -100, k: 2 }, { width: 800, height: 600 });
    assert.deepEqual(read(), { x: 100, y: 50, width: 400, height: 300, zoom: 2, visibleNodeIds: ["target"], visibleCount: 1 });
    assert.deepEqual(read(), read());
    const many = Array.from({ length: 160 }, (_, index) => ({ ...nodes[0], id: String(index) }));
    const result = canvasAgentWindow([...many, ...layout], ["leaf", "leaf"], read());
    assert.deepEqual(result.orderedNodes.slice(0, 2).map(n => n.id), ["leaf", "target"]);
    assert.equal(result.includedIds.size, 120);
});

test("只有明确且唯一的画布方位才自动附图，截断或多解时拒绝猜图", () => {
    const view = canvasAgentView(nodes, new Set(), { x: 0, y: 0, k: 1 }, { width: 400, height: 300 });
    const context = buildCanvasAgentContext({ projectId: "project", projectTitle: "test", nodes, selectedNodeIds: [], connections: [], view, config: defaultConfig, autoGenerateMedia: false,
        agentState: { phase: "intake", approvedNodeIds: [], referenceNodeIds: [], pendingTaskIds: [], completedTaskIds: [] } });
    context.nodes[0].bounds.x = 250;
    assert.equal(canvasCornerImage("分析画布右上角的商品图", context), "front");
    assert.equal(canvasCornerImage("分析商品右上角的标识", context), undefined);
    assert.equal(canvasCornerImage("画布右上角和左下角", context), undefined);
    assert.equal(canvasCornerImage("画布右上角", { ...context, view: { ...view, visibleCount: 121 } }), undefined);
    context.nodes[1].bounds.x = 230;
    assert.equal(canvasCornerImage("画布右上角", context), undefined);
});

test("规划来源只接受本轮引用、同会话承接、当前选中和画布方位，拒绝自选画布旧图", () => {
    const view = canvasAgentView(nodes, new Set(), { x: 0, y: 0, k: 1 }, { width: 400, height: 300 });
    const context = buildCanvasAgentContext({ projectId: "project", projectTitle: "test", nodes, selectedNodeIds: [], connections: [], view, config: defaultConfig, autoGenerateMedia: false,
        agentState: { phase: "intake", approvedNodeIds: [], referenceNodeIds: [], pendingTaskIds: [], completedTaskIds: [] } });
    context.nodes[0].bounds.x = 250;
    const plan = (sourceNodeIds: string[]) => ({ task: "image" as const, imageCount: 1, outputs: [{ goal: "新场景", count: 1, sourceNodeIds }], skills: [], sourceNodeIds, goal: "新场景" });
    const allowed = new Set(["side", "front"]);
    assert.equal(designerPlanSourceError(plan(["side"]), context, allowed), "");
    assert.match(designerPlanSourceError(plan(["target"]), context, allowed), /不是本轮引用/);
    assert.equal(designerPlanSourceError(plan(["@右上"]), context, allowed), "");
    assert.match(designerPlanSourceError(plan(["@左上"]), context, allowed), /无法唯一定位/);
});

test("本轮允许来源按引用、会话历史、正式参考、选中与画布方位计算，已移除或取消的选中节点不算", () => {
    const references: CanvasAssistantReference[] = [{ id: "ref", type: CanvasNodeType.Image, title: "引用", label: "图片1" }];
    const messages = [
        { id: "m1", role: "user", text: "改图", references: [{ id: "old-ref", type: CanvasNodeType.Image, title: "旧引用", label: "图片2" }] },
        { id: "m2", role: "assistant", text: "好了", outputNodeIds: ["out"] },
    ] as CanvasAssistantMessage[];
    const agentState = { ...createCanvasAgentState(), referenceNodeIds: ["formal"], approvedNodeIds: ["approved"] };
    const allowed = designerAllowedSourceIds({
        references, messages, agentState,
        selectedNodeIds: ["selected", "removed", "dismissed"], removedReferenceIds: new Set(["removed"]), dismissed: new Set(["dismissed"]), cornerId: "corner",
    });
    for (const id of ["ref", "old-ref", "out", "formal", "approved", "selected", "corner"]) assert.ok(allowed.has(id), id);
    for (const id of ["removed", "dismissed", "other"]) assert.ok(!allowed.has(id), id);
});

test("工具来源校验拦住未引用的画布节点，放行允许来源和非媒体工具", () => {
    const allowed = new Set(["ref", "new-node"]);
    const action = (name: CanvasAgentActionName, args: Record<string, unknown>) => ({ id: "a", name, arguments: args });
    assert.equal(designerToolSourceError(action("generate_image", { prompt: "p", sourceNodeIds: ["ref"] }), allowed), "");
    assert.match(designerToolSourceError(action("generate_video", { prompt: "p", sourceNodeIds: ["old"] }), allowed), /不是本轮引用/);
    assert.match(designerToolSourceError(action("crop_image", { nodeId: "old" }), allowed), /不是本轮引用/);
    assert.equal(designerToolSourceError(action("crop_image", { nodeId: "new-node" }), allowed), "");
    assert.equal(designerToolSourceError(action("create_connection", { fromNodeId: "old", toNodeId: "new-node" }), allowed), "");
});

test("两种视觉框与手绘矩形归一化结果一致，拒绝越界、空框、混用坐标", () => {
    const parse = (box: object) => normalizeCanvasAgentAction("edit_image_region", { nodeId: "target", prompt: "绿色", ...box }).arguments;
    const regions = [{ x: 0.1, y: 0.2, width: 0.4, height: 0.6 }];
    const qwen = { bbox_2d: [100, 200, 500, 800] };
    const gemini = { box_2d: [200, 100, 800, 500] };
    assert.deepEqual(parse(qwen), parse(gemini));
    assert.deepEqual(parse(qwen).regions, regions);
    assert.equal(parse(qwen).fromVision, true);
    assert.deepEqual(parse({ regions }).regions, regions);
    for (const invalid of [{}, { ...qwen, ...gemini }, { ...qwen, regions }, { regions: [] }, { box_2d: [0, 10, 0, 30] },
        { bbox_2d: [-1, 1, 2, 3] }, { box_2d: [4, 6, 5, 2] }, { bbox_2d: [0, 0, 1001, 30] }, { bbox_2d: [1, 2, 3] }, { box_2d: [1, 2, "42", 50] }]) {
        assert.throws(() => parse(invalid));
    }
});

test("单轮并发、协议重试和等价视觉框只提交一次，新消息、不同选区及不同参考顺序独立执行", async () => {
    const signal = new AbortController().signal;
    let calls = 0;
    const run = async () => ({ ok: true, nodeId: String(++calls) });
    const execute = deduplicateCanvasImageCalls(run);
    const box = (region: object) => normalizeCanvasAgentAction("edit_image_region", { nodeId: "front", prompt: "换色", ...region });
    const qwen = box({ bbox_2d: [100, 200, 500, 800] });
    const gemini = box({ box_2d: [200, 100, 800, 500] });
    const [first, second] = await Promise.all([execute(qwen, signal), execute(gemini, signal)]);
    assert.equal(first, second);
    assert.equal(await execute(qwen, signal), first);
    assert.equal(await execute(box({ regions: [{ x: 0.1, y: 0.2, width: 0.4, height: 0.6 }] }), signal), first);
    assert.equal(await execute(box({ title: "换个标题", box_2d: [200, 100, 800, 500] }), signal), first);
    await execute(box({ bbox_2d: [110, 200, 500, 800] }), signal);
    await deduplicateCanvasImageCalls(run)(qwen, signal);
    assert.equal(calls, 3);
    const transfer = (sourceNodeIds: string[]) => normalizeCanvasAgentAction("edit_image", { sourceNodeIds, prompt: "迁移光线" });
    await Promise.all([execute(transfer(["front", "side"]), signal), execute(transfer(["front", "side"]), signal)]);
    await execute(transfer(["side", "front"]), signal);
    assert.equal(calls, 5);
    const read = normalizeCanvasAgentAction("get_canvas_summary", {});
    await execute(read, signal);
    await execute(read, signal);
    assert.equal(calls, 7);
});

test("设计师按模型给定的交付类型开放工具，文字运镜可以加载技能但不能提交媒体", () => {
    const plan = { task: "answer", skills: ["singleShot"], sourceNodeIds: ["poster"], goal: "给它写个五秒运镜提示词" };
    const parsed = parseDesignerPlan(JSON.stringify(plan));
    assert.ok(parsed);
    assert.ok(designerPrompt(parsed).includes(VIDEO_SINGLE_SHOT_SKILL));
    assert.ok(!designerPrompt(parsed).includes(CORE_SKILL));
    for (const invalid of [{ task: "edit_image" }, { sourceNodeIds: [null] }, { goal: "" }]) {
        assert.equal(parseDesignerPlan(JSON.stringify({ ...plan, ...invalid })), undefined);
    }
    assert.deepEqual(parseDesignerPlan(JSON.stringify({ ...plan, skills: ["singleShot", "电商场景技能", "constructor"] }))?.skills, ["singleShot"]);
    const names = (task: Parameters<typeof designerTools>[0]) => designerTools(task).map(tool => tool.function.name);
    assert.ok(names("answer").includes("get_node"));
    const readOnly = names("answer");
    for (const tool of ["edit_image", "generate_image", "generate_video", "delete_node", "run_canvas_flow"] as const) {
        assert.ok(!readOnly.includes(tool));
    }
    assert.ok(names("image").includes("edit_image"));
    assert.ok(!names("image").includes("arrange_nodes"));
    assert.ok(names("arrange").includes("arrange_nodes"));
});

test("每张成图必须有对应的视觉证据，偏差和不确定结论必须附修正建议", () => {
    const match = { index: 1, verdict: "match", evidence: "镜头中心为翠绿色" };
    const revise = { index: 2, verdict: "revise", evidence: "镜头仍为蓝色", suggestion: "只调整镜头玻璃为翠绿。" };
    const review = (reviews: unknown[]) => parseImageReview(JSON.stringify({ reviews }), 2);
    assert.ok(review([match, revise])?.includes(revise.suggestion));
    for (const invalid of [[match], [revise, match], [match, match], [match, { ...revise, evidence: "" }], [match, { ...revise, suggestion: "" }]]) {
        assert.equal(review(invalid), undefined);
    }
    assert.equal(parseImageReview("已提交，等待处理", 1), undefined);
    assert.equal(parseImageReview('{"actions":[{"name":"edit_image"}]}', 1), undefined);
});

test("系列改稿只追溯选中版本的上游，分支、环和截断不串入其他商品", () => {
    const nodes = ["source", "v1", "v2", "other"].map(id => ({
        id, title: id, type: CanvasNodeType.Image, bounds: { x: 0, y: 0, width: 50, height: 50 }, prompt: id,
    }));
    const connections = [["source", "v1"], ["v1", "v2"], ["source", "other"], ["v2", "source"]]
        .map(([fromNodeId, toNodeId], index) => ({ id: String(index), fromNodeId, toNodeId }));
    const history = () => designerSourceHistory({ nodes, connections }, ["v2", "v2"]);
    assert.deepEqual(history().map(item => item.prompt), ["v2", "v1", "source"]);
    nodes[0].prompt = "字".repeat(10000);
    assert.equal(history().at(-1)?.truncated, true);
    assert.equal(history().reduce((sum, item) => sum + item.prompt.length, 0), 10000);
});

test("视野满载时优先保留三层上游和最新修订，长稿省略必须可见", () => {
    const agentState = createCanvasAgentState();
    const visible = Array.from({ length: 121 }, (_, i) => ({ ...nodes[0], id: String(i) }));
    const chain = ["a", "b", "c", "d"].map(id => ({ ...nodes[0], id, metadata: { prompt: "字".repeat(4000) + id } }));
    const context = buildCanvasAgentContext({ projectId: "p", projectTitle: "test", agentState, nodes: [...visible, ...chain],
        connections: chain.slice(1).map(({ id }, i) => ({ id, fromNodeId: chain[i].id, toNodeId: id })),
        selectedNodeIds: ["d"], config: defaultConfig, autoGenerateMedia: true,
        view: { x: 0, y: 0, width: 100, height: 100, zoom: 1, visibleCount: 121, visibleNodeIds: visible.map(node => node.id) },
    });
    assert.deepEqual(context.nodes.slice(0, 4).map(n => n.id), ["d", "c", "b", "a"]);
    const history = designerSourceHistory(context, ["d"]);
    assert.equal(history[0].prompt.at(-1), "d");
    assert.equal(history[0].truncated, true);
});

function imageTurnInput() {
    const config: AiConfig = {
        ...defaultConfig, channelMode: "local", apiMode: "chat", textChannelId: "test", activeChannelId: "test",
        textModel: "gpt-4o", model: "gpt-4o", models: ["gpt-4o"],
        localChannels: [{ id: "test", name: "test", protocol: "openai", models: ["gpt-4o"], baseUrl: "https://test.invalid/v1", apiKey: "test" }],
    };
    const initialState = createCanvasAgentState();
    return { config, initialState, protocolMessages: [], userText: "做张海报", references: [],
        getContext: () => buildCanvasAgentContext({ projectId: "p", projectTitle: "test", nodes: [], selectedNodeIds: [], connections: [],
            config, autoGenerateMedia: true, agentState: initialState }),
        executeAction: async () => { throw new Error("不应执行操作"); },
    };
}

test("要求出图时纯文本不能报完成，只纠正一次，咨询仍可正常答复", async () => {
    const input = imageTurnInput();
    const original = globalThis.fetch;
    let calls = 0;
    try {
        globalThis.fetch = Object.assign(async () => {
            calls++;
            return Response.json({ choices: [{ finish_reason: "stop", message: { role: "assistant", content: "图已做好" } }] });
        }, original);
        const plan = { task: "image" as const, sourceNodeIds: [], goal: "海报", skills: [], imageCount: 1, outputs: [{ goal: "海报", count: 1 }] };
        await assert.rejects(runCanvasAgent({ ...input, plan }), /未收到图片工具指令/);
        assert.equal(calls, 2);
        const answer = await runCanvasAgent({ ...input, plan: { task: "answer", sourceNodeIds: [], goal: "复述原文", skills: [] } });
        assert.equal(answer.reply, "图已做好");
        const executed: string[] = [];
        const actions = [
            { name: "present_choices", arguments: { questions: [{ question: "底色？", options: ["白色", "黑色"] }] } },
            { name: "generate_image", arguments: { prompt: "黑底海报", sourceNodeIds: [] } },
        ];
        globalThis.fetch = Object.assign(async () => Response.json({ choices: [{ finish_reason: "tool_calls", message: {
            role: "assistant", tool_calls: actions.map((item, index) => ({ id: String(index), type: "function",
                function: { name: item.name, arguments: JSON.stringify(item.arguments) } })),
        } }] }), original);
        const waiting = await runCanvasAgent({ ...input, plan, executeAction: async action => {
            executed.push(action.name);
            return { ok: true };
        } });
        assert.deepEqual(executed, ["present_choices"]);
        assert.equal(waiting.status, "waiting");
        assert.ok(!JSON.stringify(waiting.protocolMessages).includes("黑底海报"));
    } finally {
        globalThis.fetch = original;
    }
});

test("Skill 只在支持保存蒙版时提供局部编辑，两种环境都可普通改图", async () => {
    const original = globalThis.fetch;
    try {
        for (const enableRegionEdit of [false, true]) {
            let tools: string[] = [];
            globalThis.fetch = Object.assign(async (_url: unknown, init?: RequestInit) => {
                const request = JSON.parse(String(init?.body));
                tools = request.tools.map((tool: { function: { name: string } }) => tool.function.name);
                return Response.json({ choices: [{ finish_reason: "stop", message: { role: "assistant", content: "请选择颜色" } }] });
            }, original);
            await runCanvasAgent({
                ...imageTurnInput(), enableRegionEdit,
                activeSkillContents: [{ id: "icon", source: "system", name: "图标设计技能", content: "先问颜色" }],
                plan: { task: "answer", sourceNodeIds: [], goal: "确认颜色", skills: [] },
            });
            assert.ok(tools.includes("edit_image"));
            assert.equal(tools.includes("edit_image_region"), enableRegionEdit);
        }
    } finally {
        globalThis.fetch = original;
    }
});

test("Skill 问卷与生图指令同时返回时保留方案并等待回答，残缺问卷整批拦截", async () => {
    const input = {
        ...imageTurnInput(),
        activeSkillContents: [{ id: "icon", source: "system" as const, name: "图标设计技能", content: "先问风格" }],
        plan: { task: "image" as const, sourceNodeIds: [], goal: "海报", skills: [], imageCount: 1, outputs: [{ goal: "海报", count: 1 }] },
    };
    const original = globalThis.fetch;
    const fence = "```";
    let content = "方案为蓝色帆船。\n" + fence + 'agent-ask\n{"question":"风格？","options":["手绘","线稿"]}\n' + fence;
    try {
        globalThis.fetch = Object.assign(async () => Response.json({ choices: [{ finish_reason: "tool_calls", message: {
            role: "assistant", content, tool_calls: [{ id: "one", type: "function", function: {
                name: "generate_image", arguments: JSON.stringify({ prompt: "直接生图", sourceNodeIds: [] }),
            } }],
        } }] }), original);
        const result = await runCanvasAgent(input);
        assert.equal(result.status, "waiting");
        assert.equal(result.questions?.[0].question, "风格？");
        assert.equal(result.protocolMessages.at(-1)?.content, content);
        assert.ok(!JSON.stringify(result.protocolMessages).includes("直接生图"));
        content += "\n" + fence + "agent-ask\n{bad}";
        await assert.rejects(runCanvasAgent(input), /问卷格式不完整/);
        content += "\n" + fence;
        await assert.rejects(runCanvasAgent(input), /问卷格式不完整/);
    } finally {
        globalThis.fetch = original;
    }
});

test("普通图片草稿至少有两个不同分项，保留多行文案与数字", () => {
    assert.equal(imagePromptSections("只有一段"), null);
    assert.equal(imagePromptSections("修改：背景\n修改：光线"), null);
    assert.deepEqual(imagePromptSections("修改：背景\r\n保留: 50%\n第二行"), [
        { label: "修改", content: "背景" }, { label: "保留", content: "50%\n第二行" },
    ]);
});

test("同图多候选按子图顺序定位，父节点和重复回执不占交付序号", () => {
    const root = { ...nodes[0], id: "root", metadata: { isBatchRoot: true, batchChildIds: ["one", "two"] } };
    const byId = new Map([[root.id, root]]);
    assert.deepEqual(designerOutputIds(["root", "two", "one", "third"], byId), ["one", "two", "third"]);
    assert.deepEqual(designerOutputIds(["root"], byId), ["one", "two"]);
});

test("双款独立交付逐项核对底图，拒绝串款和未绑定来源，允许合用参考", () => {
    const sourceNodeIds = ["orange", "mint"];
    const outputs = sourceNodeIds.map(id => ({ goal: id, count: 1, sourceNodeIds: [id] }));
    const plan = { task: "image" as const, goal: "两款独立交付", skills: [], imageCount: 2, sourceNodeIds, outputs };
    const edit = (ids: string[], prompt: string) => normalizeCanvasAgentAction("edit_image", { prompt, sourceNodeIds: ids });
    const batch = (a: string, b: string) => designerImageBatchError([edit([a], "SUNSET"), edit([b], "MINT")], plan);
    assert.ok(parseDesignerPlan(JSON.stringify(plan)));
    for (const ids of [undefined, [], ["other"], ["mint", "mint"]]) {
        assert.equal(parseDesignerPlan(JSON.stringify({ ...plan, outputs: [outputs[0], { ...outputs[1], sourceNodeIds: ids }] })), undefined);
    }
    assert.equal(batch("orange", "mint"), undefined);
    assert.ok(batch("orange", "orange"));
    assert.ok(batch("mint", "orange"));
    assert.equal(designerImageBatchError([edit(sourceNodeIds, "借色")], { ...plan, imageCount: 1,
        outputs: [{ goal: "借色", count: 1, sourceNodeIds }] }), undefined);
});

test("套图按不同画面分别出图，相同提示词的多候选可以合并", () => {
    const plan = { task: "image" as const, sourceNodeIds: ["front"], goal: "系列图", skills: [], imageCount: 2,
        outputs: [{ goal: "正面", count: 1 }, { goal: "特写", count: 1 }] };
    const edit = (prompt: string, count = 1) => normalizeCanvasAgentAction("edit_image", { sourceNodeIds: ["front"], prompt, count });
    assert.ok(designerImageBatchError([edit("正面", 2)], plan));
    assert.equal(designerImageBatchError([edit("正面"), edit("特写")], plan), undefined);
    assert.equal(designerImageBatchError([edit("正面", 2)], { ...plan, outputs: [{ goal: "正面", count: 2 }] }), undefined);
    for (const outputs of [undefined, [null], [{ count: 2, goal: "" }], [{ count: 1, goal: "正面" }]]) {
        assert.equal(parseDesignerPlan(JSON.stringify({ ...plan, outputs })), undefined);
    }
});

test("按不同生成指令和实际张数计数，重复调用改标题不增加张数", () => {
    const edit = (id: string, title: string, count?: number) => normalizeCanvasAgentAction("edit_image", {
        sourceNodeIds: [id], prompt: "米白背景", title, count,
    });
    assert.equal(designerImageCount([edit("front", "A"), edit("front", "B", 1)]), 1);
    assert.equal(designerImageCount([edit("front", "A"), edit("side", "B", 2)]), 3);
    assert.equal(parseDesignerPlan(JSON.stringify({ task: "image", imageCount: -1, skills: [], sourceNodeIds: [], goal: "生成商品图" })), undefined);
});

test("规划 JSON 容忍尾部 </br> 与夹杂文字，仍拒绝字段非法", () => {
    const plan = { task: "answer", skills: [], sourceNodeIds: [], goal: "回答用户" };
    const json = JSON.stringify(plan);
    assert.deepEqual(parseDesignerPlan(json + "</br>"), plan);
    assert.deepEqual(parseDesignerPlan("规划结果：\n" + json + "\n</br>"), plan);
    assert.deepEqual(parseDesignerPlan("示例 {x} 结果：\n" + json + "\n</br>"), plan);
    assert.deepEqual(parseDesignerPlan("```json\n" + json + "\n```</br>"), plan);
    assert.equal(parseDesignerPlan(json.slice(0, -10)), undefined);
    assert.deepEqual(parseDesignerPlan(JSON.stringify({ ...plan, skills: ["unknown"] }) + "</br>"), { ...plan, skills: [] });
});

test("分镜 YAML 问卷保留比例和说明，混入残缺 JSON 时整批拦截", () => {
    const ask = [
        "```agent-ask", "question: 选择比例", "hint: 画面尺寸", "options:",
        "  - label: 16:9", "    description: 横屏", "  - label: 9:16", "```",
    ].join("\n");
    const result = parseAgentAskQuestions(ask);
    assert.equal(result.invalid, false);
    assert.equal(result.questions[0].hint, "画面尺寸");
    assert.deepEqual(result.questions[0].options, [{ label: "16:9", description: "横屏" }, "9:16"]);
    assert.equal(parseAgentAskQuestions(ask + "\n```agent-ask\n{bad}\n```").invalid, true);
});

test("Skill 的 agent-ask 代码块解析为带 hint 与选项描述的题目", () => {
    const text = "前文\n```agent-ask\n{\"question\":\"机位？\",\"hint\":\"提示\",\"options\":[{\"label\":\"中机位\",\"description\":\"默认\"},{\"label\":\"低机位\"}]}\n```\n```agent-ask\n{\"question\":\"焦距？\",\"options\":[\"50mm\",\"85mm\"]}\n```\n后文";
    const parsed = parseAgentAskQuestions(text);
    assert.deepEqual(parsed.questions, [
        { question: "机位？", hint: "提示", options: [{ label: "中机位", description: "默认" }, "低机位"] },
        { question: "焦距？", options: ["50mm", "85mm"] },
    ]);
    assert.equal(parsed.text, "前文\n\n后文");
    assert.deepEqual(parseAgentAskQuestions("```agent-ask\n{bad}\n```").questions, []);
});

test("自动备用模型排除 realtime 音频模型", () => {
    const models = ["codex-auto-review", "gpt-4o-realtime-preview", "gpt-6.1-terra"];
    const config = { ...defaultConfig, channelMode: "remote" as const, textModel: "codex-auto-review", models, publicChannels: [{ id: "one", models }] };
    assert.equal(canvasDesignerModels(config).fallback?.model, "gpt-6.1-terra");
});

test("校验每张成品引用的实际图片，系列允许子集，拒绝猜图和擅自对调", () => {
    const validate = (sourceNodeIds: string[]) => validateDesignerSources(
        normalizeCanvasAgentAction("edit_image", { sourceNodeIds, prompt: "统一光影" }), ["side", "front"], ["brief"],
    );
    assert.equal(validate(["brief", "side", "front"]), undefined);
    assert.equal(validate(["front"]), undefined);
    assert.ok(validate(["front", "side"]));
    assert.ok(validate(["other"]));
    assert.ok(validate(["brief"]));
    const region = normalizeCanvasAgentAction("edit_image_region", { nodeId: "side", prompt: "修复", bbox_2d: [30, 50, 80, 100] });
    assert.ok(validateDesignerSources(region, ["front"], []));
});

test("按需提取和迁移风格，普通对话和用户指定的 Skill 优先", () => {
    for (const text of ["只提取参考图风格，不要生成", "分析参考图的风格", "对照参考图做风格纠偏", "如何借用图片风格"]) {
        assert.equal(referenceStyleIntent(text), "inspect");
    }
    assert.equal(referenceStyleIntent("把第二张的风格用到第一张"), "apply");
    assert.equal(referenceStyleIntent("提取参考图风格并生成一张，别修改商品"), "apply");
    for (const text of ["风格不变只改颜色", "不要分析配色", "分析视频风格", "修改标题", "画布整理"]) assert.equal(referenceStyleIntent(text), undefined);
    const context = buildCanvasAgentContext({ projectId: "p", projectTitle: "test", nodes, selectedNodeIds: ["front"], connections: [], config: defaultConfig, autoGenerateMedia: false,
        agentState: { phase: "intake", approvedNodeIds: [], referenceNodeIds: [], pendingTaskIds: [], completedTaskIds: [] } });
    const prompt = () => buildCanvasAgentSkillPrompt("intake", "提取风格", context);
    assert.equal(prompt().split("【参考图风格提取】").length, 2);
    assert.equal(prompt(), prompt());
    assert.doesNotMatch(buildCanvasAgentSkillPrompt("intake", "提取风格", context, "自选"), /【参考图风格提取】/);
});
