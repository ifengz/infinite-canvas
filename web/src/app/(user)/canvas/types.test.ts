import assert from "node:assert/strict";
import test from "node:test";

const { nextCanvasAgentToolFallbackMode } = await import(new URL("./types.ts", import.meta.url).href);

test("empty agent tool replies walk through each json fallback once without looping", () => {
    const seen: string[] = [];
    let mode = nextCanvasAgentToolFallbackMode("native");
    while (mode) {
        seen.push(mode);
        mode = nextCanvasAgentToolFallbackMode(mode);
    }
    assert.deepEqual(seen, ["structured-json", "prompt-json"]);
});
