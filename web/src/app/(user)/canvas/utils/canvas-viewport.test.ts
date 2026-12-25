import assert from "node:assert/strict";
import test from "node:test";

const { CULL_PADDING, canvasCullKey, canvasViewRect, canvasVisibleNodeIds, wheelDeltaPixels } = await import(new URL("./canvas-viewport.ts", import.meta.url).href);

test("wheel deltas reported in lines or pages are scaled up to roughly one mouse notch in pixels", () => {
    assert.equal(wheelDeltaPixels(-100, 0), -100);
    assert.equal(wheelDeltaPixels(-3, 1), -120);
    assert.equal(wheelDeltaPixels(-1, 2), -800);
});

test("cull key only changes every half the padding, so the pre-mounted margin never runs out", () => {
    const changes: number[] = [];
    let previous = canvasCullKey({ x: 0, y: 0, k: 1 });
    for (let x = 1; x <= 1000; x += 1) {
        const next = canvasCullKey({ x, y: 0, k: 1 });
        if (next !== previous) changes.push(x);
        previous = next;
    }
    assert.deepEqual(changes.slice(0, 4), [70, 210, 350, 490]);
    assert.notEqual(canvasCullKey({ x: 0, y: 0, k: 1.03 }), canvasCullKey({ x: 0, y: 0, k: 1 }));
    assert.equal(canvasCullKey({ x: 0, y: 0, k: 1.01 }), canvasCullKey({ x: 0, y: 0, k: 1 }));
});

test("zooming out inside one zoom bucket never exposes more world than the padding covers", () => {
    // 裁剪范围在上一次关键字变化时算好；之后在同一档内继续缩小，新露出的范围必须还在留白以内，否则屏幕上的节点没被挂载。
    for (const [width, height] of [[1920, 1080], [2560, 1440], [3840, 2160]]) {
        for (const anchor of [{ x: 0, y: 0 }, { x: width, y: height }, { x: width / 2, y: height / 2 }]) {
            for (let k = 5; k >= 0.05; k /= 1.004) {
                const key = canvasCullKey({ x: 0, y: 0, k });
                let low = k;
                while (canvasCullKey({ x: 0, y: 0, k: low / 1.0005 }) === key) low /= 1.0005;
                // 以 anchor 为缩放锚点，从 k 缩小到本档下沿
                const view = { x: anchor.x - anchor.x * (low / k), y: anchor.y - anchor.y * (low / k), k: low };
                const culled = canvasViewRect({ x: 0, y: 0, k }, width, height);
                const visible = { left: -view.x / low, top: -view.y / low, right: (width - view.x) / low, bottom: (height - view.y) / low };
                assert.ok(visible.left >= culled.left && visible.right <= culled.right && visible.top >= culled.top && visible.bottom <= culled.bottom, `${width}x${height} anchor ${JSON.stringify(anchor)} k=${k.toFixed(4)} -> ${low.toFixed(4)}`);
            }
        }
    }
});

test("view rect keeps a constant screen-space padding at any zoom", () => {
    for (const k of [0.1, 1, 4]) {
        const { left, top, right, bottom } = canvasViewRect({ x: -500, y: -300, k }, 1200, 800);
        assert.equal(Math.round((500 / k - left) * k), CULL_PADDING);
        assert.equal(Math.round((300 / k - top) * k), CULL_PADDING);
        assert.equal(Math.round((right - (500 + 1200) / k) * k), CULL_PADDING);
        assert.equal(Math.round((bottom - (300 + 800) / k) * k), CULL_PADDING);
    }
});

test("visible node ids stay the same array while the visible set is unchanged, so subscribers do not re-render on every cull step", () => {
    const nodes = Array.from({ length: 12 }, (_, index) => ({ id: `n${index}`, position: { x: (index % 4) * 500, y: Math.floor(index / 4) * 500 }, width: 400, height: 300 }));
    const hidden = new Set<string>();
    // 整张图都在视野里：平移跨过裁剪档位，集合没变，返回同一个数组
    const all = canvasVisibleNodeIds(nodes, hidden, { x: 0, y: 0, k: 0.2 }, 1200, 800);
    assert.equal(all.length, 12);
    assert.equal(canvasVisibleNodeIds(nodes, hidden, { x: 60, y: 0, k: 0.2 }, 1200, 800), all);
    assert.equal(canvasVisibleNodeIds(nodes, hidden, { x: 200, y: 90, k: 0.2 }, 1200, 800), all);
    // 放大后只剩一部分在视野里：集合变了才是新数组
    const zoomed = canvasVisibleNodeIds(nodes, hidden, { x: -600, y: -600, k: 1 }, 1200, 800);
    assert.equal(zoomed.length, 8);
    assert.notEqual(zoomed, all);
    // 折叠起来的批量子节点不算可见
    assert.ok(!canvasVisibleNodeIds(nodes, new Set(["n5"]), { x: 0, y: 0, k: 0.2 }, 1200, 800).includes("n5"));
});


test("panning keeps nearby nodes mounted on reversal and restores normal culling on release", () => {
    const nodes = Array.from({ length: 100 }, (_, index) => ({ id: String(index), position: { x: index * 50, y: 0 }, width: 40, height: 40 }));
    const hidden = new Set<string>();
    const visible = (offset: number, panning: boolean) => canvasVisibleNodeIds(nodes, hidden, { x: offset, y: 0, k: 1 }, 800, 600, panning);
    const initial = visible(0, false);
    const moved = visible(-410, true);
    assert.ok(moved.includes("0") && moved.includes("24"));
    assert.equal(visible(0, true), moved);
    assert.deepEqual(visible(0, false), initial);
    assert.ok(!visible(-3000, true).includes("0"));
});

test("panning covers the viewport across jumps, zoom and hidden-node changes", () => {
    const nodes = Array.from({ length: 5000 }, (_, index) => ({ id: String(index), position: { x: index % 70 * 250, y: Math.floor(index / 70) * 185 }, width: 180, height: 120 }));
    const hidden = new Set(["1", "70"]);
    for (const scale of [1, 0.085, 0.5]) {
        for (const offset of [0, -130, -410, -1200, -120, 0]) {
            const viewport = { x: offset, y: offset, k: scale };
            const ids = new Set(canvasVisibleNodeIds(nodes, hidden, viewport, 1400, 905, true));
            for (const node of nodes) {
                const left = node.position.x * scale + offset;
                const top = node.position.y * scale + offset;
                if (left < 1400 && left + node.width * scale > 0 && top < 905 && top + node.height * scale > 0) {
                    assert.equal(ids.has(node.id), !hidden.has(node.id));
                }
            }
        }
    }
    const origin = { x: 0, y: 0, k: 1 };
    assert.ok(!canvasVisibleNodeIds(nodes, hidden, origin, 1400, 905, true).includes("1"));
    assert.ok(canvasVisibleNodeIds(nodes, new Set<string>(), origin, 1400, 905, true).includes("1"));
});

test("fractional edge nodes stay visible on pan reversal and release", () => {
    const hidden = new Set<string>();
    for (const scale of [0.085, 0.5, 1]) {
        const distance = scale < 1 ? 420 : 280;
        for (const direction of [-1, 1]) {
            const edge = direction < 0 ? 800 + distance + 0.25 : -distance - 0.25 - 12;
            const nodes = [{ id: "edge", position: { x: edge / scale, y: 0 }, width: 12 / scale, height: 12 / scale }];
            const visible = (offset: number, panning: boolean) => canvasVisibleNodeIds(nodes, hidden, { x: direction * offset, y: 0, k: scale }, 800, 600, panning);
            visible(0, false);
            assert.deepEqual(visible(distance + 0.5, true), ["edge"]);
            assert.deepEqual(visible(distance + 0.5, false), ["edge"]);
            assert.deepEqual(visible(-800, true), []);
        }
    }
});

test("trackpad two-finger gestures pan while mouse notches and pinch-to-zoom still zoom", async () => {
    const { isTrackpadPanWheel } = await import(new URL("./canvas-viewport.ts", import.meta.url).href);
    assert.equal(isTrackpadPanWheel({ deltaX: 0, deltaY: -100, deltaMode: 0, ctrlKey: false }), false);
    assert.equal(isTrackpadPanWheel({ deltaX: 0, deltaY: 24, deltaMode: 0, ctrlKey: false }), false);
    assert.equal(isTrackpadPanWheel({ deltaX: 0, deltaY: -3, deltaMode: 1, ctrlKey: false }), false);
    assert.equal(isTrackpadPanWheel({ deltaX: 0, deltaY: 8, deltaMode: 0, ctrlKey: true }), false);
    assert.equal(isTrackpadPanWheel({ deltaX: 12, deltaY: 3, deltaMode: 0, ctrlKey: false }), true);
    // 真实回归：鼠标滚轮被平滑拆成非整数 deltaY（如 -200 拆成 -51.85/-96.29/-51.85）仍必须走缩放，不能判为平移。
    assert.equal(isTrackpadPanWheel({ deltaX: 0, deltaY: -51.851851851687995, deltaMode: 0, ctrlKey: false }), false);
    assert.equal(isTrackpadPanWheel({ deltaX: 0, deltaY: -2.5, deltaMode: 0, ctrlKey: false }), false);
});

test("zoom interpolation keeps the cursor anchor fixed and terminates exactly on target", async () => {
    const { stepViewportZoom } = await import(new URL("./canvas-viewport.ts", import.meta.url).href);
    const worldX = 420, worldY = -180, anchorX = 640, anchorY = 360;
    let current = { x: anchorX - worldX * 0.8, y: anchorY - worldY * 0.8, k: 0.8 };
    const target = { x: anchorX - worldX * 1.9, y: anchorY - worldY * 1.9, k: 1.9 };
    for (let frame = 0; frame < 200; frame += 1) {
        const next = stepViewportZoom(current, target);
        if (!next) break;
        assert.ok(Math.abs(next.x + worldX * next.k - anchorX) < 1e-9);
        assert.ok(Math.abs(next.y + worldY * next.k - anchorY) < 1e-9);
        current = next;
    }
    assert.equal(stepViewportZoom({ ...target, k: target.k * 1.0005 }, target), null);
    assert.notEqual(stepViewportZoom({ ...target, k: target.k * 1.01 }, target), null);
});
