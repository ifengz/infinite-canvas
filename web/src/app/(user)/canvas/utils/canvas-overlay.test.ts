import assert from "node:assert/strict";
import test from "node:test";

const { canvasDockSpace, clampOverlayCenter, clampOverlayStart, controlPanelPosition, editorMaxHeight, layoutImageTools } = await import(new URL("./canvas-overlay.ts", import.meta.url).href);

test("prompt panel leaves room for the selected tools and both bottom rows", () => {
    for (const width of [390, 879, 880, 1280]) {
        assert.equal(canvasDockSpace(width), width < 880 ? 152 : 88);
        assert.equal(editorMaxHeight({ width, height: 380 }), width < 880 ? 108 : 172);
    }
});

test("canvas controls share the trigger gap, flip and keep a 12px viewport margin", () => {
    const button = { left: 530, top: 16, bottom: 48 };
    assert.deepEqual(controlPanelPosition(button, "bottomLeft", 1280, 720), { left: 530, top: 56, width: 368, maxHeight: 652 });
    for (const width of [390, 391, 392, 393]) {
        const panel = controlPanelPosition({ ...button, left: width - 40 }, "topLeft", width, 844);
        assert.equal(panel.width, Math.min(368, width - 24));
        assert.equal(panel.left + panel.width, width - 12);
        assert.equal(panel.top, 56);
    }
    assert.deepEqual(controlPanelPosition({ left: 0, top: 620, bottom: 660 }, "bottomLeft", 1024, 720), { left: 12, bottom: 108, width: 368, maxHeight: 600 });
});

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
