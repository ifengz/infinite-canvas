import assert from "node:assert/strict";
import test from "node:test";

const { needsArchiveRepair, repairedImageURLs, replaceArchivedImages } = await import(new URL("./canvas-archive-repair.ts", import.meta.url).href);

const node = (id: string, metadata: Record<string, unknown>) => ({ id, type: "image", title: "", position: { x: 0, y: 0 }, width: 100, height: 100, metadata });
const done = { status: "success", imageTaskId: "task-1" };
const o0 = "/api/files/o0/content";
const o2 = "/api/files/o2/content";

test("only finished task nodes still pointing at an unsaved upstream link need repair", () => {
    assert.equal(needsArchiveRepair(node("a", { ...done, content: "https://up/0.png" })), true);
    assert.equal(needsArchiveRepair(node("b", { ...done, content: "https://up/0.png", storageKey: "server:o" })), false);
    assert.equal(needsArchiveRepair(node("c", { ...done, content: o0 })), false);
    assert.equal(needsArchiveRepair(node("d", { ...done, content: "https://up/0.png", workflowRef: "wf" })), false);
    assert.equal(needsArchiveRepair(node("e", { status: "loading", imageTaskId: "task-1", content: "https://up/0.png" })), false);
    assert.equal(needsArchiveRepair(node("f", { ...done, content: "/api/files/src/content", layers: [{ id: "layer-0", title: "背景", content: "https://up/3.png", visible: true }] })), true);
    assert.equal(needsArchiveRepair(node("g", { ...done, content: "/api/files/src/content", layers: [{ id: "layer-0", title: "背景", content: "https://up/3.png", storageKey: "server:o", visible: true }] })), false);
    // 从图层组提取出来的单层没有任务 ID，自己不会被选中，靠图层组节点修复时按旧链接一并替换。
    assert.equal(needsArchiveRepair(node("h", { status: "success", content: "https://up/0.png" })), false);
});

test("upstream links map to server addresses after result links are deduplicated", () => {
    // 两条不同的上游链接字节相同，归档去重成同一个对象：两条都要映射到它。
    const same = { image_url: o0, image_urls: [o0, o0], source_urls: ["https://up/0.png", "https://up/1.png"] };
    assert.deepEqual(repairedImageURLs(same, [o0]), { "https://up/0.png": o0, "https://up/1.png": o0 });
    // 同一条链接出现两次：去重后位置前移，原链接要跟着走；只有归档就绪的位置才换。
    const mixed = { image_url: o0, image_urls: [o0, o0, "https://up/1.png"], source_urls: ["https://up/0.png", "https://up/0.png", "https://up/1.png"] };
    assert.deepEqual(repairedImageURLs(mixed, [o0, "https://up/1.png"]), { "https://up/0.png": o0 });
    // 没有归档、这次前端转存成功的外链结果也要映射。
    assert.deepEqual(repairedImageURLs({ image_url: "https://up/0.png", image_urls: ["https://up/0.png", "https://up/1.png"] }, [o0, o2]), { "https://up/0.png": o0, "https://up/1.png": o2 });
    // 单张结果、什么都没换时分别为一条和空。
    assert.deepEqual(repairedImageURLs({ url: o0, source_urls: ["https://up/0.png"] }, [o0]), { "https://up/0.png": o0 });
    assert.deepEqual(repairedImageURLs({ url: "https://up/0.png" }, ["https://up/0.png"]), {});
});

test("upstream links are swapped for server addresses wherever they are referenced", () => {
    const repaired = { "https://up/0.png": o0 };
    const group = node("group", { ...done, content: "/api/files/src/content", naturalWidth: 800, layers: [{ id: "layer-0", title: "背景", content: "https://up/0.png", visible: true }, { id: "layer-1", title: "图层 1", content: "https://up/9.png", visible: true }] });
    const extracted = node("extracted", { status: "success", content: "https://up/0.png", naturalHeight: 600 });
    // 有图层但一处都没换的节点保持原对象，不跟着重渲染。
    const untouched = node("other", { ...done, content: "/api/files/src/content", layers: [{ id: "layer-0", title: "背景", content: "https://up/9.png", visible: true }] });
    const prev = [group, extracted, untouched];
    const next = replaceArchivedImages(prev, repaired);
    assert.equal(next[0].metadata.layers[0].content, o0);
    assert.equal(next[0].metadata.layers[0].storageKey, "server:o0");
    assert.equal(next[0].metadata.layers[1], group.metadata.layers[1]);
    assert.equal(next[0].metadata.content, "/api/files/src/content");
    assert.equal(next[1].metadata.content, o0);
    assert.equal(next[1].metadata.storageKey, "server:o0");
    assert.equal(next[1].metadata.naturalHeight, 600);
    assert.equal(next[2], untouched);
    assert.equal(prev[1].metadata.content, "https://up/0.png");
    // 没有任何替换时返回原数组。
    assert.equal(replaceArchivedImages(prev, {}), prev);
});
