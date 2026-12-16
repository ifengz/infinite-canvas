import assert from "node:assert/strict";
import test from "node:test";

const g = await import(new URL("./canvas-pixel-geometry.ts", import.meta.url).href);

const near = (a: number, b: number, msg?: string) => assert.ok(Math.abs(a - b) < 1e-6, `${msg || ""} expected ${b}, got ${a}`);
const nearPoint = (a: { x: number; y: number }, b: { x: number; y: number }, msg?: string) => { near(a.x, b.x, `${msg} x`); near(a.y, b.y, `${msg} y`); };

const W = 1000, H = 600;
const transforms = [
    g.defaultCanvasTransform,
    { rotation: 90 as const, flipH: false, flipV: false },
    { rotation: 180 as const, flipH: true, flipV: false },
    { rotation: 270 as const, flipH: false, flipV: true },
];

test("previewToSource undoes sourceToPreview under rotation and flip", () => {
    for (const t of transforms) {
        const out = g.transformedSize(W, H, t);
        for (const p of [{ x: 0, y: 0 }, { x: 317, y: 208 }, { x: W, y: H }]) {
            const preview = g.sourceToPreview(p, W, H, t, 1, out.width, out.height);
            const back = g.previewToSource(preview, W, H, t, 1, out.width, out.height);
            nearPoint(back, p, `t=${t.rotation}/${t.flipH}/${t.flipV} p=${p.x},${p.y}`);
        }
    }
});

test("previewToSource undoes sourceToPreview at non-unit scale with pan", () => {
    const t = { rotation: 90 as const, flipH: true, flipV: false };
    const out = g.transformedSize(W, H, t);
    const p = { x: 250, y: 175 };
    const pan = { x: -80, y: 45 };
    const preview = g.sourceToPreview(p, W, H, t, 1.5, out.width, out.height, pan);
    nearPoint(g.previewToSource(preview, W, H, t, 1.5, out.width, out.height, pan), p);
});

test("transformedSize swaps width and height at 90/270 only", () => {
    assert.deepEqual(g.transformedSize(W, H, { rotation: 0, flipH: false, flipV: false }), { width: W, height: H });
    assert.deepEqual(g.transformedSize(W, H, { rotation: 180, flipH: false, flipV: false }), { width: W, height: H });
    assert.deepEqual(g.transformedSize(W, H, { rotation: 90, flipH: false, flipV: false }), { width: H, height: W });
    assert.deepEqual(g.transformedSize(W, H, { rotation: 270, flipH: false, flipV: false }), { width: H, height: W });
});

test("layerToImage maps layer center to image center regardless of rotation and flip", () => {
    const layer = { id: "l", title: "l", dataUrl: "data:", visible: true, x: 100, y: 80, width: 400, height: 200, rotation: 0, opacity: 1, flipH: false, flipV: false };
    const iw = 800, ih = 400;
    for (const angle of [0, 90, 180, 270]) {
        for (const flipH of [false, true]) {
            const l = { ...layer, rotation: angle, flipH };
            nearPoint(g.layerToImage({ x: l.x + l.width / 2, y: l.y + l.height / 2 }, l, iw, ih), { x: iw / 2, y: ih / 2 }, `angle=${angle} flipH=${flipH}`);
        }
    }
});

test("layerToImage maps the top-left corner at identity transform", () => {
    const layer = { id: "l", title: "l", dataUrl: "data:", visible: true, x: 100, y: 80, width: 400, height: 200, rotation: 0, opacity: 1, flipH: false, flipV: false };
    nearPoint(g.layerToImage({ x: layer.x, y: layer.y }, layer, 800, 400), { x: 0, y: 0 });
    nearPoint(g.layerToImage({ x: layer.x + layer.width, y: layer.y + layer.height }, layer, 800, 400), { x: 800, y: 400 });
});

test("resizeLayerFromCorner keeps the opposite corner fixed and respects min size", () => {
    const layer = { id: "l", title: "l", dataUrl: "data:", visible: true, x: 100, y: 100, width: 200, height: 100, rotation: 0, opacity: 1, flipH: false, flipV: false };
    // drag the "se" corner outward; "nw" corner stays put
    const next = g.resizeLayerFromCorner(layer, "se", { x: 400, y: 300 });
    near(next.x, layer.x);
    near(next.y, layer.y);
    assert.equal(next.width, 300);
    assert.equal(next.height, 200);
    // dragging past the opposite corner clamps to the minimum size, never zero/negative
    const tiny = g.resizeLayerFromCorner(layer, "se", { x: 100, y: 100 });
    assert.ok(tiny.width >= 16 && tiny.height >= 16);
});

test("resizeLayerFromCorner keeps ratio when keepRatio is set", () => {
    const layer = { id: "l", title: "l", dataUrl: "data:", visible: true, x: 0, y: 0, width: 200, height: 100, rotation: 0, opacity: 1, flipH: false, flipV: false };
    const next = g.resizeLayerFromCorner(layer, "se", { x: 500, y: 200 }, true);
    near(next.width / next.height, layer.width / layer.height);
});

test("findContentBounds trims transparent padding and returns null when fully transparent", () => {
    const W = 6, H = 5;
    const set = (buf: Uint8ClampedArray, x: number, y: number, a: number) => { const i = (y * W + x) * 4; buf[i] = 255; buf[i + 3] = a; };
    const data = new Uint8ClampedArray(W * H * 4);
    set(data, 2, 1, 255); set(data, 4, 3, 128); // 内容落在 x=2..4, y=1..3
    assert.deepEqual(g.findContentBounds(data, W, H), { x: 2, y: 1, width: 3, height: 3 });
    assert.equal(g.findContentBounds(new Uint8ClampedArray(W * H * 4), W, H), null);
    // 单个像素内容
    const one = new Uint8ClampedArray(W * H * 4); set(one, 0, 0, 255);
    assert.deepEqual(g.findContentBounds(one, W, H), { x: 0, y: 0, width: 1, height: 1 });
});

test("hasTransparentPixels detects any non-opaque alpha", () => {
    const rgba = (a: number) => new Uint8ClampedArray([0, 0, 0, a]);
    assert.equal(g.hasTransparentPixels(rgba(255)), false);
    assert.equal(g.hasTransparentPixels(rgba(254)), true);
    assert.equal(g.hasTransparentPixels(rgba(0)), true);
    const mixed = new Uint8ClampedArray([0, 0, 0, 255, 1, 2, 3, 255, 4, 5, 6, 128]);
    assert.equal(g.hasTransparentPixels(mixed), true);
});

test("zoomPanAt keeps the anchored screen point fixed while zooming", () => {
    const pan = { x: 30, y: -20 };
    const anchor = { x: 400, y: 300 };
    const next = g.zoomPanAt(pan, anchor, 1, 2);
    // 内容点在缩放前后映射到同一屏幕坐标：p = (anchor - pan) / scale
    const before = { x: (anchor.x - pan.x) / 1, y: (anchor.y - pan.y) / 1 };
    const after = { x: (anchor.x - next.x) / 2, y: (anchor.y - next.y) / 2 };
    near(after.x, before.x);
    near(after.y, before.y);
    assert.deepEqual(g.zoomPanAt({ x: 0, y: 0 }, anchor, 1, 1), { x: 0, y: 0 });
});

test("filterString is none at defaults and includes adjustments otherwise", () => {
    assert.equal(g.filterString(g.defaultColorAdjust), "none");
    const adjusted = g.filterString({ brightness: 120, contrast: 90, saturate: 130, temperature: 20 });
    assert.ok(adjusted.includes("brightness(120%)"));
    assert.ok(adjusted.includes("sepia("));
});
