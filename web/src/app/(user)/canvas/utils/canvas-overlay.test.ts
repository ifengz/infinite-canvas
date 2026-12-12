import assert from "node:assert/strict";
import test from "node:test";

const { clampOverlayCenter, clampOverlayStart, layoutImageTools } = await import(new URL("./canvas-overlay.ts", import.meta.url).href);

test("image toolbar and settings use the same priority, width and overflow", () => {
    const ids = ["download", "crop", "retry", "delete", "uploadImageToCloud"];
    const tools = ids.map((id) => ({ id, label: "工具" }));
    const selected = ["crop", "download"];
    const narrow = layoutImageTools(tools, selected, true, 182);
    assert.deepEqual(narrow.toolbarTools, [tools[2], tools[1]]);
    assert.deepEqual(narrow.moreTools, [tools[0], tools[4], tools[3]]);
    assert.deepEqual(layoutImageTools(tools, selected, false, 182).toolbarTools, [tools[2], tools[1], tools[0]]);
    assert.deepEqual(layoutImageTools(tools, [], true, 800).toolbarTools, [tools[2], tools[4]]);
    assert.deepEqual(tools.map((tool) => tool.id), ids);
});

test("center clamp keeps a layer inside the visible area", () => {
    assert.equal(clampOverlayCenter(-50, 200, 800), 108);
    assert.equal(clampOverlayCenter(900, 200, 800), 692);
    assert.equal(clampOverlayCenter(400, 200, 800), 400);
    // A layer wider than the area still keeps its left edge inside.
    assert.equal(clampOverlayCenter(0, 900, 800), 458);
});

test("start clamp keeps a top-left positioned layer inside the visible area", () => {
    assert.equal(clampOverlayStart(-20, 176, 800), 8);
    assert.equal(clampOverlayStart(700, 176, 800), 616);
    assert.equal(clampOverlayStart(300, 176, 800), 300);
    assert.equal(clampOverlayStart(10, 900, 800), 8);
});
