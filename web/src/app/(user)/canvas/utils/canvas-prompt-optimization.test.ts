import { strict as assert } from "node:assert";
import { test } from "node:test";
import { parseCanvasPromptResult } from "./canvas-prompt-optimization";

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
