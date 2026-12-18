import assert from "node:assert/strict";
import test from "node:test";

const m = await import(new URL("./canvas-selection-mask.ts", import.meta.url).href);

// 4x4 图：左半红(200,0,0)，右半蓝(0,0,200)
function twoColorImage() {
    const width = 4, height = 4;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        data[i] = x < 2 ? 200 : 0;
        data[i + 3] = 255;
    }
    return { data, width, height } as ImageData;
}

// 12x12 白底，中间红色方块(2..9)，方块内部 (5,5)-(6,6) 是黑色小孔
function blockImage() {
    const width = 12, height = 12;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        const inside = x >= 2 && x <= 9 && y >= 2 && y <= 9;
        const hole = x >= 5 && x <= 6 && y >= 5 && y <= 6;
        data[i] = inside && !hole ? 200 : inside ? 0 : 255;
        data[i + 1] = inside && !hole ? 0 : inside ? 0 : 255;
        data[i + 2] = inside && !hole ? 0 : inside ? 0 : 255;
        data[i + 3] = 255;
    }
    return { data, width, height } as ImageData;
}

function pick(image: ImageData, x: number, y: number, tolerance: number, fill: "all" | "small" | "auto" = "small") {
    const session = m.createQuickSelection(image, tolerance, 1024);
    session.addPoint(x, y, 1);
    return session.finish(fill);
}

test("魔棒只选连通同色区，不跨到另一色", () => {
    const mask = pick(twoColorImage(), 0, 0, 32);
    assert.equal(mask.data[0 * 4 + 0], 255);
    assert.equal(mask.data[0 * 4 + 1], 255);
    assert.equal(mask.data[0 * 4 + 2], 0);
    assert.equal(mask.data[3 * 4 + 3], 0);
});

test("容差为 0 时同色仍连通，异色不连通", () => {
    const mask = pick(twoColorImage(), 1, 1, 1);
    assert.equal(mask.data[1 * 4 + 1], 255);
    assert.equal(mask.data[1 * 4 + 2], 0);
});

test("透明区与非透明区不互通", () => {
    const width = 2, height = 1;
    const data = new Uint8ClampedArray([100, 100, 100, 255, 100, 100, 100, 0]);
    const mask = pick({ data, width, height } as ImageData, 0, 0, 200);
    assert.equal(mask.data[0], 255);
    assert.equal(mask.data[1], 0);
});

test("combineMasks：新选替换、加选并集、减选差集，无原选区时减选不变", () => {
    const image = twoColorImage();
    const left = pick(image, 0, 0, 32);
    const right = pick(image, 3, 3, 32);
    assert.equal(m.combineMasks(null, left, "new")!.data[0], 255);
    const added = m.combineMasks(left, right, "add")!;
    assert.equal(added.data[0 * 4 + 0], 255);
    assert.equal(added.data[3 * 4 + 3], 255);
    const subtracted = m.combineMasks(added, left, "subtract")!;
    assert.equal(subtracted.data[0 * 4 + 0], 0);
    assert.equal(subtracted.data[3 * 4 + 3], 255);
    assert.equal(m.combineMasks(null, left, "subtract"), null);
});

test("选区碰到边缘（选背景）时 auto 不吞掉被围住的对象，all 会填满", () => {
    const image = blockImage();
    const auto = pick(image, 0, 0, 32, "auto");
    assert.equal(auto.data[0], 255);
    assert.equal(auto.data[5 * 12 + 5], 0); // 内部红色方块不被当成孔洞填掉
    const all = pick(image, 0, 0, 32, "all");
    assert.equal(all.data[5 * 12 + 5], 255);
});

test("small 只填噪点级小孔洞，不吞掉大块内部对象", () => {
    // 20x20 白底，红色方块 2..17，内部 8x8 黑色大孔
    const width = 20, height = 20;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        const inside = x >= 2 && x <= 17 && y >= 2 && y <= 17;
        const hole = x >= 6 && x <= 13 && y >= 6 && y <= 13;
        data[i] = inside && !hole ? 200 : inside ? 0 : 255;
        data[i + 1] = data[i] === 200 ? 0 : data[i];
        data[i + 2] = data[i] === 200 ? 0 : data[i];
        data[i + 3] = 255;
    }
    const mask = pick({ data, width, height } as ImageData, 3, 3, 32, "small");
    assert.equal(mask.data[3 * 20 + 3], 255);
    assert.equal(mask.data[10 * 20 + 10], 0); // 8x8=64 像素大孔超过小孔阈值，不填
    assert.equal(mask.data[0], 0);
});

test("快速选择沿颜色生长出整个对象，并填补内部孔洞", () => {
    const session = m.createQuickSelection(blockImage(), 32, 1024);
    session.addPoint(3, 3, 1);
    const mask = session.finish();
    assert.equal(mask.data[3 * 12 + 3], 255); // 对象内
    assert.equal(mask.data[8 * 12 + 8], 255); // 对象远端
    assert.equal(mask.data[5 * 12 + 5], 255); // 内部黑孔被填上
    assert.equal(mask.data[0], 0); // 白色背景不选
    assert.equal(mask.data[11 * 12 + 11], 0);
});

test("快速选择分段推进与一次完成结果一致", () => {
    const direct = m.createQuickSelection(blockImage(), 32, 1024);
    direct.addPoint(3, 3, 1);
    const expected = direct.finish();
    const stepped = m.createQuickSelection(blockImage(), 32, 1024);
    stepped.addPoint(3, 3, 1);
    let guard = 0;
    while (stepped.step(1) && guard++ < 10000) { /* 每次只扩散一个像素 */ }
    const actual = stepped.finish();
    assert.deepEqual(Array.from(actual.data), Array.from(expected.data));
});

test("大笔刷只取落笔点附近的颜色，不把旁边对象带进选区", () => {
    // 20x10：左半红(200,0,0)，右半蓝(0,0,200)。落笔在红块靠边界处，笔刷半径 8 覆盖到蓝块。
    const width = 20, height = 10;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        data[i] = x < 10 ? 200 : 0;
        data[i + 2] = x < 10 ? 0 : 200;
        data[i + 3] = 255;
    }
    const session = m.createQuickSelection({ data, width, height } as ImageData, 32, 1024);
    session.addPoint(8, 5, 8);
    const mask = session.finish("all");
    assert.equal(mask.data[5 * 20 + 8], 255);
    assert.equal(mask.data[5 * 20 + 15], 0);
});

test("超过 1024 的大图降采样后仍按颜色分区选中", () => {
    // 2048x64：左半红，右半蓝，长边超过 1024 会走面积平均降采样。
    const width = 2048, height = 64;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        data[i] = x < 1024 ? 200 : 0;
        data[i + 2] = x < 1024 ? 0 : 200;
        data[i + 3] = 255;
    }
    const mask = pick({ data, width, height } as ImageData, 100, 10, 32);
    assert.equal(mask.width, 1024);
    assert.equal(mask.data[10 * 1024 + 50], 255); // 落笔点附近
    assert.equal(mask.data[10 * 1024 + 900], 0); // 右半蓝块不选
});

test("peek 在 finish 前随生长实时更新，与 finish 结果一致", () => {
    const session = m.createQuickSelection(blockImage(), 32, 1024);
    session.addPoint(3, 3, 1);
    const view = session.peek();
    assert.equal(view.width, 12);
    assert.equal(view.data[3 * 12 + 3], 255);
    assert.equal(view.data[8 * 12 + 8], 0);
    let guard = 0;
    while (session.step(100) && guard++ < 1000) { /* 推进到生长结束 */ }
    assert.equal(view.data[8 * 12 + 8], 255); // 未 finish 预览已包含远端
    const final = session.finish();
    assert.deepEqual(Array.from(final.data), Array.from(view.data));
});

test("透明处落笔不取色，后续笔画不会带入附近深色像素", () => {
    // 8x4：第 0 列透明；1-2 列深灰；3-7 列红。
    const width = 8, height = 4;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        if (x === 0) continue;
        if (x <= 2) { data[i] = 10; data[i + 1] = 10; data[i + 2] = 10; }
        else data[i] = 200;
        data[i + 3] = 255;
    }
    const session = m.createQuickSelection({ data, width, height } as ImageData, 32, 1024);
    session.addPoint(0, 1, 3); // 点在透明处
    session.addPoint(5, 1, 1); // 点在红色处
    const mask = session.finish("all");
    assert.equal(mask.data[1 * 8 + 5], 255);
    assert.equal(mask.data[1 * 8 + 2], 0); // 深灰块不被带选
    assert.equal(mask.data[1 * 8 + 0], 0);
});

test("selectRegionAt 单点入口：魔棒只选同色区，对象选择填满内部孔洞", () => {
    const wand = m.selectRegionAt(twoColorImage(), 0, 0, 32, 0.01, "small");
    assert.equal(wand.data[0], 255);
    assert.equal(wand.data[3], 0);
    const object = m.selectRegionAt(blockImage(), 3, 3, 42, 0.04);
    assert.equal(object.data[8 * 12 + 8], 255);
    assert.equal(object.data[5 * 12 + 5], 255);
    assert.equal(object.data[0], 0);
});

test("平滑不会擦掉 2x2 小物体与 1px 细线，极小选区原样保留", () => {
    // 20x20 白底：红 2x2 块、蓝 1px 竖线、绿 1x2 极小选区。
    const width = 20, height = 20;
    const data = new Uint8ClampedArray(width * height * 4);
    const put = (x: number, y: number, r: number, g: number, b: number) => {
        const i = (y * width + x) * 4;
        data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255;
    };
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) put(x, y, 255, 255, 255);
    for (let y = 3; y <= 4; y++) for (let x = 3; x <= 4; x++) put(x, y, 200, 0, 0);
    for (let y = 3; y <= 10; y++) put(10, y, 0, 0, 200);
    put(15, 3, 0, 200, 0); put(15, 4, 0, 200, 0);
    const image = { data, width, height } as ImageData;

    const block = pick(image, 3, 3, 32);
    for (const [x, y] of [[3, 3], [4, 3], [3, 4], [4, 4]]) assert.equal(block.data[y * width + x], 255);
    const line = pick(image, 10, 6, 32);
    assert.equal(line.data[6 * width + 10], 255);
    assert.equal(line.data[4 * width + 10], 255);
    const tiny = pick(image, 15, 3, 32);
    assert.equal(tiny.data[3 * width + 15], 255);
    assert.equal(tiny.data[4 * width + 15], 255);
});

test("maskHasPixels：减选减光后的空 mask 不算有效选区", () => {
    const image = twoColorImage();
    const left = pick(image, 0, 0, 32);
    assert.equal(m.maskHasPixels(left), true);
    const empty = m.combineMasks(left, left, "subtract")!;
    assert.equal(m.maskHasPixels(empty), false);
    const none = pick(image, 0, 0, 32, "small");
    none.data.fill(0);
    assert.equal(m.maskHasPixels(none), false);
});

test("快速选择不越过颜色边界", () => {
    const session = m.createQuickSelection(twoColorImage(), 32, 1024);
    session.addPoint(0, 0, 1);
    const mask = session.finish();
    assert.equal(mask.data[0], 255);
    assert.equal(mask.data[3], 0);
});
