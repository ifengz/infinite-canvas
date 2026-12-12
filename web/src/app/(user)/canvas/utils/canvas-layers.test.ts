import assert from "node:assert/strict";
import test from "node:test";

const { buildCanvasNodeLayers, moveCanvasNodeLayer, toggleCanvasNodeLayer } = await import(new URL("./canvas-layers.ts", import.meta.url).href);

const image = (index: number) => ({ content: `data:${index}`, storageKey: `key-${index}`, width: 10 * index, height: 10 });
const ids = (layers: { id: string }[]) => layers.map((layer) => layer.id);
const titles = (layers: { title: string }[]) => layers.map((layer) => layer.title);
const visible = (layers: { visible: boolean }[]) => layers.map((layer) => layer.visible);

test("layers are built bottom first: the background plate is named, the rest are numbered", () => {
    const layers = buildCanvasNodeLayers([image(1), image(2), image(3)]);
    assert.deepEqual(ids(layers), ["layer-0", "layer-1", "layer-2"]);
    assert.deepEqual(titles(layers), ["背景", "图层 1", "图层 2"]);
    assert.deepEqual(visible(layers), [true, true, true]);
    assert.equal(layers[1].naturalWidth, 20);
    assert.equal(layers[1].storageKey, "key-2");
    assert.equal(buildCanvasNodeLayers([image(1), image(2)], ["背景板", "人物"])[1].title, "人物");
});

test("moving swaps neighbours, clamps at both ends and never mutates the input", () => {
    const layers = buildCanvasNodeLayers([image(1), image(2), image(3)]);
    assert.equal(moveCanvasNodeLayer(layers, "layer-0", -1), layers);
    assert.equal(moveCanvasNodeLayer(layers, "layer-2", 1), layers);
    assert.equal(moveCanvasNodeLayer(layers, "missing", 1), layers);
    assert.deepEqual(ids(moveCanvasNodeLayer(layers, "layer-0", 1)), ["layer-1", "layer-0", "layer-2"]);
    assert.deepEqual(ids(moveCanvasNodeLayer(layers, "layer-2", -1)), ["layer-0", "layer-2", "layer-1"]);
    assert.deepEqual(ids(layers), ["layer-0", "layer-1", "layer-2"]);
});

test("toggling visibility never mutates the input", () => {
    const layers = buildCanvasNodeLayers([image(1), image(2)]);
    assert.deepEqual(visible(toggleCanvasNodeLayer(layers, "layer-1", false)), [true, false]);
    assert.deepEqual(visible(layers), [true, true]);
});
