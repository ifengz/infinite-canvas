import assert from "node:assert/strict";
import test from "node:test";

const { batchTaskIds, findReviewLogImage, historyGroupId, matchesCategory, retryCount, reuseCount } = await import(new URL("./image-history.ts", import.meta.url).href);

test("each batch survives serialization and retries a single task", () => {
    for (let count = 1; count <= 10; count++) {
        const tasks = batchTaskIds(count).map((id: string) => ({ id, config: { count: "1" } }));
        const restored = JSON.parse(JSON.stringify(tasks));
        assert.equal(new Set(restored.map(historyGroupId)).size, 1);
        assert.equal(reuseCount(restored), String(count));
        assert.equal(retryCount({ ...tasks[0], config: { count: String(count) } }), 1);
        assert.notEqual(historyGroupId(tasks[0]), historyGroupId({ id: batchTaskIds(count)[0] }));
    }
});

test("partial batches keep their original count and split outputs do not add tasks", () => {
    const ids = batchTaskIds(4);
    const failed = { id: ids[1], status: "failed", config: { count: "4" } };
    const success = { id: ids[0], config: { count: "1" } };
    const extra = { ...success, id: `${success.id}:1` };
    assert.equal(historyGroupId(extra), historyGroupId(failed));
    assert.equal(reuseCount([success, extra]), "1");
    assert.equal(reuseCount([success, extra, failed]), "4");
    assert.equal(retryCount(failed), 1);
});

test("unrelated records do not merge by workflow definition or invalid batch prefix", () => {
    assert.equal(historyGroupId({ id: "batch_short_1", workflowId: "flow", workflowTaskId: "flow" }), "batch_short_1");
    assert.equal(historyGroupId({ id: "other", task: { parent_task_id: "parent" } }), "parent");
    assert.equal(reuseCount([{ id: "single", config: { count: "3" } }]), "3");
});

test("only uncategorized items match the category root", () => {
    assert.equal(matchesCategory(["A"], "B"), false);
    assert.equal(matchesCategory(["A", "B"], "B"), true);
    assert.equal(matchesCategory(["A"], null), false);
    assert.equal(matchesCategory([], null), true);
});

test("review image matches exact prompt and refs in order and picks latest success", () => {
    const refs = [{ storageKey: "s1" }, { storageKey: "s2" }];
    const base = { status: "成功", prompt: "画一只猫  蓝色", references: refs };
    const older = { ...base, id: "old", createdAt: 10, images: [{ dataUrl: "old", storageKey: "img-old" }] };
    const newer = { ...base, id: "new", createdAt: 20, images: [{ dataUrl: "new", storageKey: "img-new" }] };
    const failedNewer = { ...base, status: "失败", createdAt: 30, images: [{ dataUrl: "f", storageKey: "img-f" }] };
    assert.equal(findReviewLogImage([older, newer, failedNewer], " 画一只猫\n蓝色 ", refs)?.id, "new");
    assert.equal(findReviewLogImage([newer], "画一只猫", refs), null);
    assert.equal(findReviewLogImage([newer], "画一只猫 蓝色", [{ storageKey: "s2" }, { storageKey: "s1" }]), null);
    assert.equal(findReviewLogImage([newer], "画一只猫 蓝色", []), null);
});

test("review image falls back to dataUrl only when storageKey missing", () => {
    const refs = [{ dataUrl: "data:image/png;base64,AAA" }];
    const log = { status: "成功", createdAt: 5, prompt: "p", references: refs, images: [{ dataUrl: "out" }] };
    assert.equal(findReviewLogImage([log], "p", refs) !== null, true);
    assert.equal(findReviewLogImage([log], "p", [{ dataUrl: "other" }]), null);
    assert.equal(findReviewLogImage([log], "p", [{ storageKey: "server-only" }]), null);
});
