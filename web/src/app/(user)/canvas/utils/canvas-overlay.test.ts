import assert from "node:assert/strict";
import test from "node:test";

const { canvasDockSpace, clampOverlayCenter, clampOverlayStart, controlPanelPosition, editorMaxHeight, layoutImageTools } = await import(new URL("./canvas-overlay.ts", import.meta.url).href);
const { alignResize, calculateCanvasAlignment, createCanvasAlignmentContext } = await import(new URL("./canvas-alignment.ts", import.meta.url).href);

function rectangle(id: string, left: number, top: number, width = 300, height = 200) {
    return { id, position: { x: left, y: top }, width, height };
}

test("opposing edges snap at seven screen pixels and release beyond the threshold", () => {
    const context = createCanvasAlignmentContext([rectangle("a", 0, 0), rectangle("b", 500, 500)], new Set(["a"]));
    for (const zoom of [0.5, 1, 2]) {
        const threshold = 7 / zoom;
        const aligned = calculateCanvasAlignment(context, { x: 200 - threshold, y: 700 + threshold }, threshold);
        assert.deepEqual(aligned.offset, { x: 200, y: 700 });
        assert.deepEqual(aligned.guides, { vertical: 500, horizontal: 700 });
        const beyond = { x: 200 - 8 / zoom, y: 700 + 8 / zoom };
        assert.deepEqual(calculateCanvasAlignment(context, beyond, threshold).offset, beyond);
    }
});

test("equal gaps insert, extend and preserve multi-selection bounds", () => {
    const context = createCanvasAlignmentContext([rectangle("a", 0, 0), rectangle("b", 648, 0, 400), rectangle("moving", 0, 0)], new Set(["moving"]));
    const row = calculateCanvasAlignment(context, { x: 329, y: 4 }, 7);
    assert.deepEqual(row.offset, { x: 324, y: 0 });
    assert.equal(row.guides.spacing.gap, 24);
    assert.deepEqual(row.guides.spacing.starts, [300, 624]);
    assert.equal(calculateCanvasAlignment(context, { x: 329, y: 55 }, 7).guides.spacing, undefined);
    const column = createCanvasAlignmentContext([rectangle("a", 0, 0), rectangle("b", 0, 230), rectangle("first", 0, 0), rectangle("last", 0, 210)], new Set(["first", "last"]));
    assert.equal(calculateCanvasAlignment(column, { x: 0, y: 464 }, 7).offset.y, 460);
    assert.equal(calculateCanvasAlignment(column, { x: 0, y: -443 }, 7).offset.y, -440);
});

test("resize snaps the moving corner without changing the locked ratio", () => {
    const context = createCanvasAlignmentContext([rectangle("a", 0, 0), rectangle("b", 400, 205)], new Set(["a"]));
    const locked = alignResize(context, 404, 202, false, false, 2, 7);
    assert.deepEqual(locked, { width: 400, height: 200, guides: { vertical: 400 } });
    const free = alignResize(context, 404, 202, false, false, 0, 7);
    assert.deepEqual(free, { width: 400, height: 205, guides: { vertical: 400, horizontal: 205 } });
    const wide = alignResize(context, 2000, 200, false, false, 10, 7);
    assert.deepEqual(wide, { width: 2000, height: 200, guides: {} });
});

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
