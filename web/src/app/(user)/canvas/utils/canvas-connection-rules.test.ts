import assert from "node:assert/strict";
import test from "node:test";
import { canvasConnectionTypeError } from "../agent/canvas-agent-tools";
import { CanvasNodeType, type CanvasNodeData } from "../types";

function node(id: string, type: CanvasNodeType): CanvasNodeData {
    return { id, type, title: id, position: { x: 0, y: 0 }, width: 100, height: 100, metadata: {} };
}

test("manual and agent endpoints share Config, Group and Director rules", () => {
    const image = node("image", CanvasNodeType.Image);
    const panorama = node("panorama", CanvasNodeType.Panorama);
    const config = node("config", CanvasNodeType.Config);
    const group = node("group", CanvasNodeType.Group);
    const director = node("director", CanvasNodeType.Director);
    const text = node("text", CanvasNodeType.Text);

    assert.equal(canvasConnectionTypeError(image, config), null);
    assert.ok(canvasConnectionTypeError(config, image));
    assert.ok(canvasConnectionTypeError(config, config));
    assert.ok(canvasConnectionTypeError(group, image));
    assert.ok(canvasConnectionTypeError(image, group));
    assert.equal(canvasConnectionTypeError(image, director), null);
    assert.equal(canvasConnectionTypeError(director, panorama), null);
    assert.ok(canvasConnectionTypeError(text, director));
    assert.ok(canvasConnectionTypeError(director, text));
    assert.ok(canvasConnectionTypeError(image, image));
    assert.ok(canvasConnectionTypeError(undefined, image));
});
