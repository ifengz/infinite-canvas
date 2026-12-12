import assert from "node:assert/strict";
import test from "node:test";

const { traceCanvasSkill, reviewRecords, wantsSkillReview, isReviewImage } = await import(new URL("./canvas-skill-review.ts", import.meta.url).href);
const nodes = ["raw", "edit", "ref", "final", "discard"].map((id) => ({ id, title: id, type: "image", metadata: { content: `blob:${id}`, prompt: `prompt-${id}` } }));
const edge = (fromNodeId: string, toNodeId: string, referenceOrder = 0) => ({ fromNodeId, toNodeId, referenceOrder });
const links = [edge("raw", "discard"), edge("raw", "edit"), edge("raw", "ref"), edge("ref", "final", 2), edge("edit", "final", 1)];

test("only upstream nodes, shared sources once, input order stable, no canvas mutations", () => {
    const before = structuredClone({ nodes, links });
    const trace = traceCanvasSkill("final", nodes, links);
    assert.deepEqual(trace, traceCanvasSkill("final", nodes, links));
    assert.deepEqual({ nodes, links }, before);
    const records = reviewRecords(trace.steps);
    assert.deepEqual(records.map((record: { title: string }) => record.title), ["raw", "edit", "ref", "final"]);
    assert.deepEqual(records.at(-1).inputs, [2, 3]);
    const limited = reviewRecords(trace.steps, [3]);
    assert.deepEqual(limited.at(-1).inputs, [2, "已排除"]);
    assert.doesNotMatch(JSON.stringify(limited), /blob:|prompt-ref|discard/);
});

test("excluded text stays out of downstream titles and prompts, even across an omitted step", () => {
    const copy = { id: "copy", type: "text", title: "文案", metadata: { content: "客户资料" } };
    const downstream = nodes.map((node) => ({ ...node, title: "客户资料", metadata: { ...node.metadata, prompt: "主图\n\n客户资料" } }));
    const trace = traceCanvasSkill("final", [copy, ...downstream], [...links, edge("copy", "raw")]);
    assert.match(JSON.stringify(reviewRecords(trace.steps)), /客户资料/);
    const limited = reviewRecords(trace.steps, [1, 2]);
    assert.doesNotMatch(JSON.stringify(limited), /客户资料/);
    assert.equal(limited.at(-1).prompt, undefined);
});

test("missing, circular, or absent sources are reported", () => {
    const trace = traceCanvasSkill("final", nodes, [...links, edge("final", "raw"), edge("missing", "final")]);
    assert.equal(trace.steps.length, 4);
    assert.match(trace.warnings.join(), /循环/);
    assert.match(trace.warnings.join(), /缺失/);
    assert.match(traceCanvasSkill("raw", nodes, links).warnings.join(), /未找到上游/);
    assert.equal(isReviewImage({ ...nodes[0], metadata: { content: "unfinished", status: "loading" } }), false);
});

test("review requests and designer requests stay distinct", () => {
    for (const text of ["把这个制作方法保存下来", "把这张图的制作过程做成一个 Skill", "提炼为技能", "帮我回顾这张图的制作步骤，做成一个可以复用的 Skill", "不要出图，提炼为 Skill"]) assert.equal(wantsSkillReview(text), true, text);
    for (const text of ["使用刚才的 Skill 换图", "用已保存的 Skill 生成图片", "生成产品图，使用我的 Skill", "不要提炼为 Skill", "换成自然光", "不要把这张图做成 Skill，帮我换成蓝色背景", "如何把这张图做成 Skill？"]) assert.equal(wantsSkillReview(text), false, text);
});
