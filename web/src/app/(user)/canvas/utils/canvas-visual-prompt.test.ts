import assert from "node:assert/strict";
import test from "node:test";
import { defaultConfig } from "@/stores/use-config-store";
import { imageToolSuggestion, productImageDraft } from "@/lib/image-reference-prompt";
import { buildCanvasAgentContext } from "../agent/canvas-agent-context";
import { buildCanvasAgentSkillPrompt } from "../agent/canvas-agent-skills";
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
