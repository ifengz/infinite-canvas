import { strict as assert } from "node:assert";
import { test } from "node:test";
import { buildNodeChatMessages } from "../components/canvas-node-generation";
import { canPreparePromptDraft, parseCanvasPromptResult, promptModelSupportsVision, resolvePromptTarget, shouldAttachCurrentImageToGeneration } from "./canvas-prompt-optimization";

test("only explicitly free cloud models pre-optimize, with a bounded image count", () => {
    const base = { isImageNode: true, hasImageContent: true, hasWorkflow: false, generating: false, stopping: false, channelMode: "remote", model: "vision-free", imageCount: 2 };
    for (const modelCosts of [undefined, [], [{ model: "vision-free", credits: 1 }], [{ model: "other", credits: 0 }]]) {
        assert.equal(canPreparePromptDraft({ ...base, modelCosts }), false);
    }
    assert.equal(canPreparePromptDraft({ ...base, modelCosts: [{ model: "vision-free", credits: 0 }] }), true);
    assert.equal(canPreparePromptDraft({ ...base, modelCosts: [{ model: "vision-free", credits: 0 }], imageCount: 8 }), true);
    assert.equal(canPreparePromptDraft({ ...base, modelCosts: [{ model: "vision-free", credits: 0, resolution: "720p" }] }), false);
    assert.equal(canPreparePromptDraft({ ...base, modelCosts: [{ model: "vision-free", credits: 0 }, { model: "vision-free", credits: 1 }] }), false);
    assert.equal(canPreparePromptDraft({ ...base, modelCosts: [{ model: "vision-free", credits: 0 }], channelMode: "local" }), false);
    assert.equal(canPreparePromptDraft({ ...base, modelCosts: [{ model: "vision-free", credits: 0 }], imageCount: 9 }), false);
});

test("current image attachment and vision checks match generation behavior", () => {
    const base = { behavior: "overwrite", hasImageInput: true, imageModel: "gpt-image-2" };
    assert.equal(shouldAttachCurrentImageToGeneration(base), false);
    assert.equal(shouldAttachCurrentImageToGeneration({ ...base, imageModel: "seedream/5-pro-layer-decomposition" }), true);
    assert.equal(shouldAttachCurrentImageToGeneration({ ...base, behavior: "new-node" }), true);
    assert.equal(shouldAttachCurrentImageToGeneration({ ...base, isBatchRoot: true }), true);
    assert.equal(promptModelSupportsVision("gpt-6.1-terra"), true);
    assert.equal(promptModelSupportsVision("codex-auto-review"), true);
    assert.equal(promptModelSupportsVision("gemini-3-flash"), true);
    assert.equal(promptModelSupportsVision("deepseek-v4.1"), false);
    assert.equal(promptModelSupportsVision("deepseek-v4.1-flash", ["deepseek-v4.1-flash"]), true);
    assert.equal(promptModelSupportsVision(" DeepSeek-V4.1-Flash ", ["deepseek-v4.1-flash"]), true);
});

test("uses only a single AI-provided target slot and a listed answer", () => {
    const result = { intent: "换色", preserve: ["光影"], prompt: "待定", question: "改哪里？", options: ["机身", "背景"], maskEdit: true };
    const draft = { ...result, prompt: "只将{{target}}改成绿色，其余不变。" };
    assert.deepEqual(resolvePromptTarget(draft, "背景"), {
        intent: "换色（背景）", preserve: ["光影"], prompt: "只将背景改成绿色，其余不变。", maskEdit: true,
    });
    assert.equal(resolvePromptTarget(draft, "镜头"), undefined);
    for (const prompt of ["", "{{target}}", "改{{target}}和{{target}}", "改机身"]) {
        assert.equal(resolvePromptTarget({ ...result, prompt }, "机身"), undefined);
    }
    assert.equal(resolvePromptTarget({ ...draft, options: ["其他"] }, "其他"), undefined);
    const resolved = resolvePromptTarget({ ...draft, preserve: ["保留{{target}}的纹理"] }, "背景");
    assert.deepEqual(resolved?.preserve, ["保留背景的纹理"]);
});

test("never treats an unanswered target slot as a finished prompt", () => {
    const result = { intent: "换色", preserve: [], prompt: "将{{target}}改成蓝色" };
    for (const question of [undefined, "", "   "]) {
        assert.throws(() => parseCanvasPromptResult(JSON.stringify({ ...result, question, options: ["背景"] })), /不完整/);
    }
    assert.throws(() => parseCanvasPromptResult(JSON.stringify({ ...result, question: "改哪里？", options: ["{{target}}"] })), /不完整/);
});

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
