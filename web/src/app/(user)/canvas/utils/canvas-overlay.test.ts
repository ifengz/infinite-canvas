import assert from "node:assert/strict";
import test from "node:test";

const { canvasDockSpace, clampOverlayCenter, clampOverlayStart, controlPanelPosition, editorMaxHeight, layoutImageTools } = await import(new URL("./canvas-overlay.ts", import.meta.url).href);
const { alignResize, calculateCanvasAlignment, createCanvasAlignmentContext } = await import(new URL("./canvas-alignment.ts", import.meta.url).href);
const { arrangeCanvasNodes, placeImageResults } = await import(new URL("./canvas-group.ts", import.meta.url).href);

function rectangle(id: string, left: number, top: number, width = 300, height = 200) {
    return { id, position: { x: left, y: top }, width, height };
}

test("arrangement respects mixed sizes, group offsets and unselected nodes", () => {
    const nodes = [rectangle("a", 30, 50, 100), rectangle("group", -10, 20, 400, 250),
        { ...rectangle("child", 0, 60), metadata: { groupId: "group" } }, rectangle("b", 0, -40), rectangle("other", 900, 300)];
    const ids = new Set(["a", "group", "child", "b"]);
    const grid = arrangeCanvasNodes(nodes, ids, "grid");
    assert.deepEqual(grid.slice(0, 4).map((node: typeof nodes[number]) => node.position), [
        { x: -10, y: -40 }, { x: 338, y: -40 }, { x: 348, y: 0 }, { x: -10, y: 258 },
    ]);
    assert.equal(grid[4], nodes[4]);
    assert.deepEqual(arrangeCanvasNodes(nodes, ids, "row")[3].position, { x: 586, y: -40 });
    const column = arrangeCanvasNodes(nodes, ids, "column");
    assert.deepEqual([column[0].position, column[1].position, column[3].position], [
        { x: -10, y: -40 }, { x: -10, y: 208 }, { x: -10, y: 506 },
    ]);
    assert.equal(column[2].metadata?.groupId, "group");
    assert.deepEqual(nodes[3].position, { x: 0, y: -40 });
});

test("arrangement reserves the whole batch even when its root is inside a selected group", () => {
    const root = { ...rectangle("root", 30, 25), metadata: { groupId: "group" } };
    const child = { ...rectangle("child", 450, 25), metadata: { batchRootId: "root" } };
    const nodes = [rectangle("before", 0, 0), rectangle("group", 0, 0, 360, 250), root, child, rectangle("after", 0, 0)];
    for (const ids of [["before", "root", "after"], ["before", "group", "after"], nodes.map((node) => node.id)]) {
        const [, , moved, result, after] = arrangeCanvasNodes(nodes, new Set(ids), "row");
        assert.equal(result.position.x - moved.position.x, 420);
        assert.equal(result.position.y, moved.position.y);
        assert.equal(after.position.x, result.position.x + result.width + 48);
    }
});

test("collage tiles share boundaries and thin images remain visible", async () => {
    const { collageImageRect } = await import(new URL("./canvas-image-data.ts", import.meta.url).href);
    const first = collageImageRect(6, 0, 800, 600);
    const middle = collageImageRect(6, 1, 800, 600);
    const last = collageImageRect(6, 2, 800, 600);
    assert.equal(first.x + first.width, middle.x);
    assert.equal(middle.x + middle.width, last.x);
    assert.equal(last.x + last.width, 2000);
    assert.equal(collageImageRect(15, 0, 1, 4096).width, 1);
    assert.equal(collageImageRect(15, 14, 4096, 1).height, 1);
});

test("image placement uses the current source bounds and the nearest free vertical interval", () => {
    const source = rectangle("source", -800, -100, 704, 400);
    const result = rectangle("result", 999, 999);
    const place = (...nodes: ReturnType<typeof rectangle>[]) => placeImageResults([source, ...nodes], source.id, result)[0].position;
    assert.deepEqual(place(), { x: 0, y: 0 });
    const first = rectangle("loading", 299, 0);
    const second = rectangle("lower", 0, 472);
    assert.deepEqual(place(second, first, rectangle("outside", 300, 210)), { x: 0, y: 236 });
    assert.deepEqual(place(rectangle("tight", 0, 471), first), { x: 0, y: 707 });
    const moved = rectangle("source", 120, 35, 460, 460);
    assert.deepEqual(placeImageResults([moved], source.id, result)[0].position, { x: 676, y: 165 });
});

test("collapsed batches reserve their children's positions until expanded again", () => {
    const root = { ...rectangle("root", 0, 0), metadata: { isBatchRoot: true, imageBatchExpanded: false, batchChildIds: ["first", "second"] } };
    const children = ["first", "second"].map((id, index) => ({ ...rectangle(id, 420 + index * 336, 0), metadata: { batchRootId: root.id } }));
    const [result] = placeImageResults([root, ...children], root.id, rectangle("new", 0, 0));
    assert.deepEqual(result.position, { x: 396, y: 236 });
});

test("image batches clear obstacles in both columns and keep manual positions on replay", () => {
    const source = rectangle("source", 0, 0);
    const root = rectangle("root", 0, 0);
    const children = Array.from({ length: 4 }, (_, index) => rectangle(`child-${index}`, 0, 0));
    const blocker = rectangle("blocker", 1400, 220);
    const placed = placeImageResults([source, blocker], source.id, root, children);
    assert.deepEqual(placed.map((node: typeof root) => node.position), [
        { x: 396, y: 0 }, { x: 816, y: 456 }, { x: 1152, y: 456 }, { x: 816, y: 692 }, { x: 1152, y: 692 },
    ]);
    placed[1] = rectangle(children[0].id, 2000, -400, 170, 110);
    assert.deepEqual(placeImageResults(placed, root.id, undefined, children), placed.slice(1));
    assert.deepEqual(placeImageResults(placed, root.id), []);
});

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

test("snapped axes hold within ten pixels and release at eleven", () => {
    const context = createCanvasAlignmentContext([rectangle("a", 0, 0, 100, 100), rectangle("b", 300, 500, 100, 100)], new Set(["a"]));
    const first = calculateCanvasAlignment(context, { x: 197, y: 700 }, 7);
    assert.equal(first.offset.x, 200);
    for (const [dx, expected] of [[6, 200], [10, 200], [11, 189]] as const) {
        const next = calculateCanvasAlignment(context, { x: 200 - dx, y: 700 }, 7, first);
        assert.equal(next.offset.x, expected);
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
    for (const width of [390, 880, 1099, 1100, 1101, 1280]) {
        assert.equal(canvasDockSpace(width), width < 1100 ? 152 : 88);
        assert.equal(editorMaxHeight({ width, height: 380 }), width < 1100 ? 108 : 172);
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

test("image editing and AI actions have independent width budgets", () => {
    const ids = ["crop", "split", "maskEdit", "angle"];
    const tools = ids.map(id => ({ id, label: "工具" }));
    // 260px 起显示 100px 行标签。编辑行放下两个 60px 工具至少需要 16 + 46 + 100 + 120 px。
    for (const width of [260, 281]) {
        const layout = layoutImageTools(tools, ids, true, width);
        assert.deepEqual(layout.toolbarTools, [tools[0], tools[2], tools[3]]);
        assert.deepEqual(layout.moreTools, [tools[1]]);
    }
    for (const width of [259, 282, 283]) {
        const layout = layoutImageTools(tools, ids, true, width);
        assert.deepEqual(layout.toolbarTools, tools);
        assert.deepEqual(layout.moreTools, []);
    }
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
