import assert from "node:assert/strict";
import test from "node:test";
import { parsePlan, type Plan, type Part } from "./code-film";
import { planMessages, readPlan, supportsDirectorImages } from "./director-model";

const base = { name: "支架", position: [0, 0, 0], material: "steel", color: "#383838" };
const rail: Part = { ...base, shape: "tube", radius: 0.3, points: [[0, 0, 0], [0, 2, 0], [1, 2, 1], [0, 0, 0]] };
const bowl: Part = { ...base, name: "碗", material: "ceramic", shape: "lathe", profile: [[0, 0], [3, 0], [6, 4], [5, 4], [0, 1]] };
const plan: Plan = {
    product: "沥水架", setting: "厨房", camera: { eye: [0, -80, 70], target: [0, 0, 20], lens: 50 },
    objects: [rail, bowl, { ...base, shape: "box", size: [12, 5, 1], bevel: 0.2 }, { ...base, shape: "sphere", rotation: [0, 0, 45], size: [1, 2, 1] }],
};
const input = { prompt: "调浅支架颜色", purpose: "商品展示", images: ["data:image/jpeg;base64,QUJD"], attach: false, selected: null };

test("推荐词只发送必要的商品信息，局部建议不含其他部件，图片需明确勾选", () => {
    const messages = planMessages({ ...input, plan }, true);
    assert.deepEqual(JSON.parse(String(messages[1].content)), { prompt: input.prompt, purpose: input.purpose, product: plan.product, setting: plan.setting });
    assert.ok(!JSON.stringify(messages).includes(input.images[0]));
    const part = planMessages({ ...input, plan, selected: 1 }, true);
    assert.deepEqual(JSON.parse(String(part[1].content)).part, bowl);
    assert.ok(!String(part[1].content).includes('"objects"'));
    assert.ok(JSON.stringify(planMessages({ ...input, attach: true }, true)).includes(input.images[0]));
});

test("已知视觉渠道勾选后才发送本地图片，全场调整带原始场景", () => {
    assert.ok(supportsDirectorImages("gpt-6.3-astra", "openai"));
    assert.ok(supportsDirectorImages("gemini-2.5-pro", "gemini"));
    assert.ok(!supportsDirectorImages("gpt-6.3-astra", "comfyui"));
    assert.ok(!supportsDirectorImages("deepseek-chat", "openai"));
    const messages = planMessages({ ...input, plan });
    assert.deepEqual(JSON.parse(String(messages[1].content)).plan, plan);
    assert.ok(!JSON.stringify(messages).includes(input.images[0]));
    const content = planMessages({ ...input, attach: true })[1].content;
    assert.deepEqual(content[1], { type: "image_url", image_url: { url: input.images[0] } });
    assert.throws(() => planMessages({ ...input, attach: true, images: ["https://example.org/image"] }));
});

test("接受四种部件、闭环管件、旋转体轴心、尺寸及相机边界", () => {
    assert.deepEqual(readPlan(JSON.stringify(plan)), plan);
    for (const lens of [18, 120]) {
        parsePlan({ ...plan, camera: { ...plan.camera, lens }, objects: [{ ...rail, position: [-2000, 0, 2000], radius: 0.001 }] });
    }
});

test("禁止旧程序、任意字段、外部资源和无效相机", () => {
    for (const patch of [{ objects: [] }, { scenes: [] }, { script: "code" }, { camera: null }, { product: "" }]) {
        assert.throws(() => parsePlan({ ...plan, ...patch }));
    }
    for (const patch of [{ lens: 121 }, { lens: 17.9 }, { eye: plan.camera.target }, { target: [1, 2] }, { url: "file" }]) {
        assert.throws(() => parsePlan({ ...plan, camera: { ...plan.camera, ...patch } }));
    }
    for (const patch of [{ source: "code" }, { material: "texture" }, { shape: "mesh" }, { color: "#abcd" }, { position: [0, NaN, 0] }, { rotation: [1, 2] }]) {
        assert.throws(() => parsePlan({ ...plan, objects: [{ ...rail, ...patch }] }));
    }
    assert.throws(() => readPlan("not-json"), SyntaxError);
});

test("拒绝退化轮廓、无效半径、超出范围的尺寸和混用部件属性", () => {
    for (const invalid of [
        { ...rail, radius: 0 }, { ...rail, points: [[1, 2, 3], [1, 2, 3]] }, { ...rail, points: [[1, 2], [3, 4]] },
        { ...bowl, profile: [[0, 0], [-1, 1]] }, { ...bowl, profile: [[0, 0], [0, 1]] }, { ...bowl, profile: [[2, 2001], [3, 2]] },
        { ...plan.objects[2], bevel: 0.6 }, { ...plan.objects[2], size: [0.0009, 1, 2] }, { ...plan.objects[3], bevel: 1 },
    ]) assert.throws(() => parsePlan({ ...plan, objects: [invalid] }));
});

test("部件数、单个轮廓和整场预算分别受限，局部编辑也不例外", () => {
    const points = Array.from({ length: 96 }, (_, index) => [index, 0, 0]);
    const longRail = { ...rail, points };
    assert.throws(() => parsePlan({ ...plan, objects: [{ ...rail, points: [...points, [96, 0, 0]] }] }));
    assert.throws(() => parsePlan({ ...plan, objects: Array(751).fill(rail) }));
    const full = parsePlan({ ...plan, objects: [...Array(145).fill(longRail), { ...rail, points: points.slice(0, 80) }] });
    assert.throws(() => readPlan(JSON.stringify(longRail), full, 145), /14000/);
});

test("连续十次修改首个部件，不发送旁支数据且其余部件与相机不变", () => {
    const context = JSON.parse(String(planMessages({ ...input, plan, selected: 0 })[1].content));
    assert.deepEqual(context, { prompt: input.prompt, purpose: input.purpose, part: rail });
    let current = plan;
    for (let index = 1; index <= 10; index++) {
        current = readPlan(JSON.stringify({ ...rail, radius: index }), current, 0);
        assert.deepEqual(current.objects[0], { ...rail, radius: index });
        assert.equal(current.objects[1], bowl);
        assert.equal(current.camera, plan.camera);
    }
    assert.equal(rail.radius, 0.3);
    for (const value of [plan, [rail, bowl], { ...rail, camera: plan.camera }, { ...rail, index: 1 }]) {
        assert.throws(() => readPlan(JSON.stringify(value), current, 0));
    }
    for (const selected of [-1, 0.5, plan.objects.length]) {
        assert.throws(() => planMessages({ ...input, plan, selected }));
        assert.throws(() => readPlan(JSON.stringify(rail), plan, selected));
    }
});
