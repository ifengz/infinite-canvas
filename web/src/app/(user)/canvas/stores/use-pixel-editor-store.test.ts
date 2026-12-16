import assert from "node:assert/strict";
import test from "node:test";

const { usePixelEditorStore } = await import(new URL("./use-pixel-editor-store.ts", import.meta.url).href);

const img = (id: string) => ({ id, title: id, dataUrl: `data:image/png;base64,${id}` });

function reset() {
    const s = usePixelEditorStore.getState();
    s.close();
    s.setInitHook(null);
}

test("openWith updates images before firing initHook synchronously", () => {
    reset();
    let seen: string[] = [];
    usePixelEditorStore.getState().setInitHook(() => { seen = usePixelEditorStore.getState().images.map((i) => i.id); });
    usePixelEditorStore.getState().openWith([img("B")]);
    assert.deepEqual(seen, ["B"], "同步 hook 必须读到新 images，否则 dialog 用旧图初始化");
    assert.equal(usePixelEditorStore.getState().open, true);
    reset();
});

test("openIfReady with different images still updates store before hook", () => {
    reset();
    usePixelEditorStore.getState().prewarm([img("A")]);
    let seen: string[] = [];
    usePixelEditorStore.getState().setInitHook(() => { seen = usePixelEditorStore.getState().images.map((i) => i.id); });
    // 模拟 hover 预热 A 后改选 B：openIfReady 命中不同 images 分支
    usePixelEditorStore.getState().openIfReady([img("B")]);
    assert.deepEqual(seen, ["B"], "预热 A 后打开 B，hook 必须读到 B 而非 A");
    reset();
});

test("openIfReady with same images opens without replacing the array", () => {
    reset();
    const a = [img("A")];
    usePixelEditorStore.getState().prewarm(a);
    const before = usePixelEditorStore.getState().images;
    usePixelEditorStore.getState().openIfReady([img("A")]);
    assert.equal(usePixelEditorStore.getState().images, before, "命中预热时不应替换 images 引用");
    assert.equal(usePixelEditorStore.getState().open, true);
    reset();
});
