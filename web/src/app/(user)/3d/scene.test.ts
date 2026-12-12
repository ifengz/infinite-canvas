import assert from "node:assert/strict";
import test from "node:test";
import { applyModelEdits, parseScene, type SceneObject } from "./scene";

const cap: SceneObject = { id: "cap", name: "瓶盖", shape: "cylinder", position: [0, 2, 0], size: [1, 1, 1], color: "#FFA001", locked: false };
const body = { ...cap, id: "body", name: "瓶身", locked: true };

test("拒绝非法格式、重复 ID、越界尺寸和额外可执行字段", () => {
    assert.deepEqual(parseScene([]), []);
    assert.deepEqual(parseScene([cap, body]), [cap, body]);
    for (const invalid of [null, {}, [null], [cap, cap], Array(65).fill(cap)]) assert.throws(() => parseScene(invalid));
    for (const patch of [
        { name: " " }, { name: "a".repeat(61) }, { id: "a".repeat(65) }, { id: "../file" }, { script: "print(1)" },
        { shape: "plane" }, { size: [0, 1, 2] }, { size: [NaN, 1, 2] }, { position: [0, 1] },
        { position: [0, 0, Infinity] }, { position: [0, 0, -101] }, { color: "#000" }, { locked: 1 },
    ]) assert.throws(() => parseScene([{ ...cap, ...patch }]));
});

test("连续修改十次只更新选中对象，不改原始数据", () => {
    let scene = [body, cap];
    for (let index = 1; index <= 10; index++) {
        scene = applyModelEdits(scene, cap.id, JSON.stringify([{ ...cap, position: [0, index, 0] }]));
        assert.equal(scene[0], body);
        assert.equal(scene[1].position[1], index);
    }
    assert.equal(cap.position[1], 2);
});

test("拒绝修改锁定对象、越过选区、丢失选区、清空及无效响应", () => {
    const original = [cap, body];
    for (const answer of ["[]", "无内容", JSON.stringify([body]), JSON.stringify([cap, { ...cap, id: "new" }])]) {
        assert.throws(() => applyModelEdits(original, cap.id, answer));
    }
    assert.throws(() => applyModelEdits(original, "gone", JSON.stringify([{ ...cap, id: "gone" }])));
    assert.throws(() => applyModelEdits(original, null, JSON.stringify([{ ...cap, id: body.id }])));
    assert.throws(() => applyModelEdits(original, null, JSON.stringify([{ ...cap, locked: true }])));
});

test("合并部分改动保留其余对象，新增后总数不能超过 64", () => {
    const additions = Array.from({ length: 63 }, (_, index) => ({ ...cap, id: String(index) }));
    const scene = applyModelEdits([body], null, JSON.stringify(additions));
    assert.deepEqual(scene, [body, ...additions]);
    assert.throws(() => applyModelEdits(scene, null, JSON.stringify([cap])));
});
