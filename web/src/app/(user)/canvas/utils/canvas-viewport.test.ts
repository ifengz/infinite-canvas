import assert from "node:assert/strict";
import test from "node:test";

const { CULL_PADDING, canvasCullKey, canvasViewRect, canvasVisibleNodeIds } = await import(new URL("./canvas-viewport.ts", import.meta.url).href);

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
