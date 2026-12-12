import assert from "node:assert/strict";
import test from "node:test";
import { readDraft, record, restoreOptions, versions } from "./editor-history";
import type { SceneObject } from "./scene";

const lid: SceneObject = { id: "lid", name: "瓶盖", shape: "cylinder", size: [1, 1, 1], position: [0, 2, 0], color: "#113355", locked: false };
const body: SceneObject = { ...lid, id: "body", name: "瓶身", shape: "box", position: [0, 0, 0] };

test("局部恢复只替换指定对象，后续修改和选中状态随草稿保留", () => {
    let draft = record(readDraft(null), [lid, body], lid.id);
    for (let step = 1; step <= 10; step++) draft = record(draft, [{ ...lid, size: [1, step + 1, 1] }, body]);
    const newerBody = { ...body, color: "#227799", locked: true };
    draft = readDraft(record(draft, [draft.frames[draft.index][0], newerBody]));
    const history = versions(draft, draft.frames[draft.index][0]);
    assert.equal(history.length, 10);
    const restored = record(draft, [history.at(-1)!.object, draft.frames[draft.index][1]]);
    assert.deepEqual(restored.frames[restored.index], [lid, newerBody]);
    assert.equal(restored.selectedId, lid.id);
});

test("撤销后的新修改丢弃旧重做分支，移除对象后清除选择", () => {
    const created = record(readDraft(null), [lid], lid.id);
    const updated = record(created, [lid, body]);
    const replaced = record({ ...updated, index: created.index }, [body]);
    assert.deepEqual(replaced.frames, [[], [lid], [body]]);
    assert.equal(replaced.selectedId, null);
});

test("只恢复旧颜色保留新尺寸和位置，不允许恢复锁定对象", () => {
    const created = record(readDraft(null), [lid], lid.id);
    const edited: SceneObject = { ...lid, color: "#aa4477", position: [1, 2, 3], size: [3, 2, 1] };
    const draft = record(created, [edited]);
    const restore = restoreOptions(draft, edited).find((item) => item.value === "1:color");
    assert.deepEqual(restore?.patch, { ...edited, color: lid.color });
    assert.deepEqual(restoreOptions(draft, { ...edited, locked: true }), []);
});

test("拒绝无效的历史索引、选择和场景内容", () => {
    const draft = record(readDraft(null), [lid], lid.id);
    assert.throws(() => readDraft({ ...draft, index: 2 }));
    assert.throws(() => readDraft({ ...draft, selectedId: "missing" }));
    assert.throws(() => readDraft({ ...draft, frames: [[lid, lid], [lid]] }));
});
