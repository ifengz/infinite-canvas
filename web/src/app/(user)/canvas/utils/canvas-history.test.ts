import assert from "node:assert/strict";
import test from "node:test";

const { isProgressOnlyUpdate } = await import(new URL("./canvas-history.ts", import.meta.url).href);

const node = (id: string, metadata: Record<string, unknown>) => ({ id, type: "image", title: "", position: { x: 0, y: 0 }, width: 100, height: 100, metadata });

test("progress and duration changes from polling are not an edit", () => {
    const prev = [node("a", { status: "loading", content: "", progress: 10, durationMs: 1000 }), node("b", { status: "success", content: "a.png" })];
    const next = [node("a", { status: "loading", content: "", progress: 40, durationMs: 4000 }), prev[1]];
    assert.equal(isProgressOnlyUpdate(prev, next), true);
});

test("a finished image, a new node or a removed node still counts as an edit", () => {
    const prev = [node("a", { status: "loading", content: "" })];
    assert.equal(isProgressOnlyUpdate(prev, [node("a", { status: "success", content: "a.png", progress: 100 })]), false);
    assert.equal(isProgressOnlyUpdate(prev, [node("a", { status: "loading", content: "a.png" })]), false);
    assert.equal(isProgressOnlyUpdate(prev, []), false);
    assert.equal(isProgressOnlyUpdate([], [node("a", {})]), false);
});
