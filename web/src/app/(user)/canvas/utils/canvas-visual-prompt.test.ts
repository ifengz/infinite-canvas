import assert from "node:assert/strict";
import test from "node:test";
import { defaultConfig } from "@/stores/use-config-store";
import { imageToolSuggestion, productImageDraft } from "@/lib/image-reference-prompt";
import { buildCanvasAgentContext, canvasAgentView, canvasAgentWindow, canvasCornerImage } from "../agent/canvas-agent-context";
import { buildCanvasAgentSkillPrompt, referenceStyleIntent } from "../agent/canvas-agent-skills";
import { deduplicateCanvasImageCalls, normalizeCanvasAgentAction } from "../agent/canvas-agent-tools";
import { CanvasNodeType, type CanvasNodeData } from "../types";
import { buildNodeGenerationContext } from "../components/canvas-node-generation";
import { availableCanvasReferences, buildAllCanvasResourceReferences, remapPromptReferences } from "./canvas-resource-references";
import { mediaPromptReferences, preservePromptReferences, promptIssue, togglePromptLine, visualPresets } from "./canvas-visual-prompt";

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
