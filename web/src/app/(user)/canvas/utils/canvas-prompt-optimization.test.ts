import { strict as assert } from "node:assert";
import { test } from "node:test";
import { buildNodeChatMessages } from "../components/canvas-node-generation";
import { parseCanvasPromptResult } from "./canvas-prompt-optimization";

test("places each role immediately before its image and preserves unlabeled inputs", () => {
    const prompt = "匹配机身颜色";
    const referenceImages = [
        { dataUrl: "orange", roleLabel: "图片1（参考图）" },
        { dataUrl: "mint", roleLabel: "图片2（当前图）" },
    ];
    const text = { type: "text", text: prompt };
    const orange = { type: "image_url", image_url: { url: "orange" } };
    assert.deepEqual(buildNodeChatMessages({ prompt, referenceImages })[0].content, [
        text, { type: "text", text: "图片1（参考图）" }, orange,
        { type: "text", text: "图片2（当前图）" }, { type: "image_url", image_url: { url: "mint" } },
    ]);
    assert.deepEqual(buildNodeChatMessages({ prompt, referenceImages: [{ dataUrl: "orange" }] })[0].content, [text, orange]);
    assert.equal(buildNodeChatMessages({ prompt, referenceImages: [] })[0].content, prompt);
});

test("parses plain and fenced responses with a question", () => {
    const result = { intent: "调整光线", preserve: ["商品结构"], prompt: "柔和光线", question: "调整哪里？", options: ["背景", "商品"], maskEdit: false };
    assert.deepEqual(parseCanvasPromptResult(JSON.stringify(result)), result);
    assert.deepEqual(parseCanvasPromptResult("\x60\x60\x60json\n" + JSON.stringify(result) + "\n\x60\x60\x60"), result);
});

test("rejects malformed and incomplete responses", () => {
    assert.throws(() => parseCanvasPromptResult("not json"), /无法读取/);
    assert.throws(() => parseCanvasPromptResult("null"), /不完整/);
    for (const value of [
        { intent: "意图", preserve: [], prompt: " " },
        { intent: "意图", preserve: [], prompt: "稿", question: "哪种？", options: [] },
        { intent: "意图", preserve: [], prompt: "稿", maskEdit: "false" },
    ]) assert.throws(() => parseCanvasPromptResult(JSON.stringify(value)), /不完整/);
});
