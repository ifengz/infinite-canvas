import assert from "node:assert/strict";
import test from "node:test";
import { IMAGE_MASK_EDIT_PROMPT_PREFIX, hasStrongLocalEditIntent } from "./image-reference-prompt";

test("hasStrongLocalEditIntent flags partial-edit instructions that forbid full-image redraw", () => {
    for (const prompt of [
        "以原图为底图进行局部重绘，严禁整图重绘。产品面板数字保持原样。",
        "将107修改为105，其他任何地方都不要改动",
        "只修改人物的衣服颜色，其他保持不变",
        "仅调整背景的光影，产品面板不要改",
    ]) {
        assert.equal(hasStrongLocalEditIntent(prompt), true, prompt);
    }
});

test("hasStrongLocalEditIntent ignores global edits, questions, negations and mask prompts", () => {
    for (const prompt of [
        "把整张图改成油画风格",
        "整体色调改成暖色",
        "只调整全图亮度",
        "如何局部重绘一张图？",
        "不要只修改局部，整体重新设计",
        `${IMAGE_MASK_EDIT_PROMPT_PREFIX}把选区改成红色`,
        "",
    ]) {
        assert.equal(hasStrongLocalEditIntent(prompt), false, prompt);
    }
});
