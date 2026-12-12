import assert from "node:assert/strict";
import test from "node:test";
import { CanvasNodeType, type CanvasNodeData, type CanvasNodeMetadata } from "../types";
import { canvasWorks, currentRetry, groupWorks, rememberPrompt, workPage, workStatus } from "./canvas-works";

const node = (id: string, metadata: CanvasNodeMetadata, type = CanvasNodeType.Image): CanvasNodeData => ({ id, type, metadata, title: id, position: { x: 0, y: 0 }, width: 100, height: 100 });

test("works skip uploads, config and duplicate covers; sort actual tasks by start time", () => {
    const nodes = [node("upload", { status: "success", content: "photo" }), node("config", { imageTaskId: "a" }, CanvasNodeType.Config),
        node("root", { isBatchRoot: true, generationType: "generation" }), node("first", { imageTaskResultId: "a", batchRootId: "root" }),
        node("video", { videoTaskId: "b", startedAt: 100 }, CanvasNodeType.Video), node("audio", { audioTaskResultId: "c", startedAt: 50 }, CanvasNodeType.Audio),
        node("second", { generationType: "edit", batchRootId: "root", startedAt: 200 }, CanvasNodeType.Panorama)];
    const groups = groupWorks(canvasWorks(nodes));
    assert.deepEqual(groups.map((group) => group.map((item) => item.id)), [["second", "first"], ["video"], ["audio"]]);
    assert.equal(nodes[0].id, "upload");
});

test("page boundaries retain each item exactly once, even when a batch spans pages", () => {
    for (const length of [35, 36, 37, 2000]) {
        const works = Array.from({ length }, (_, index) => node(`${index}`, { imageTaskId: `${index}`, batchRootId: index % 2 ? "batch" : undefined }));
        const count = Math.ceil(length / 36);
        const pages = Array.from({ length: count }, (_, index) => {
            const { current, sections } = workPage(works, index + 1);
            assert.equal(current, index + 1);
            const items = sections.flatMap((section) => section.visible);
            assert.equal(items.length, Math.min(36, length - 36 * index));
            return items;
        }).flat();
        assert.equal(workPage(works, count + 1).current, count);
        assert.equal(new Set(pages.map((item) => item.id)).size, length);
        assert.equal(pages.length, length);
    }
});

test("loading, failed, stopping, stopped and missing results are distinct", () => {
    const states = ["loading", "error", "stopping", "stopped", "success"] as const;
    assert.deepEqual(states.map((status) => workStatus(node("1", { status }))), ["生成中", "失败", "停止中", "已停止", "缺少内容"]);
    assert.equal(workStatus(node("1", { status: "success", content: "image" })), "已完成");
});

test("stale retry confirmation cannot start a different job or replace a completed result", () => {
    const failed = node("1", { status: "error", clientTaskId: "old" });
    assert.equal(currentRetry(failed, [failed]), failed);
    assert.equal(currentRetry(failed, []), undefined);
    assert.equal(currentRetry(failed, [node("1", { status: "success", clientTaskId: "old" })]), undefined);
    assert.equal(currentRetry(failed, [node("1", { status: "error", clientTaskId: "new" })]), undefined);
});

test("repeated use does not duplicate a prompt; latest version wins", () => {
    const first = { id: "1", prompt: "old" };
    const latest = { id: "1", prompt: "new" };
    const other = { id: "2", prompt: "new" };
    const result = rememberPrompt([other, first], latest);
    assert.deepEqual(result, [latest, other]);
    assert.deepEqual(rememberPrompt(result, latest), result);
});
