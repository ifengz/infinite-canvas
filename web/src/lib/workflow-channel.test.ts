import assert from "node:assert/strict";
import test from "node:test";

const { workflowSummaryFromEntry } = await import(new URL("./workflow-channel.ts", import.meta.url).href);

test("personal workflow summaries derive dialog inputs and image slot count from enabled fields", () => {
    const summary = workflowSummaryFromEntry({
        provider: "comfyui", kind: "workflow", workflowId: "w1", title: "扩图", capability: "image", enabled: true,
        fields: [
            { nodeId: "1", fieldName: "text", source: "prompt", required: false },
            { nodeId: "2", fieldName: "image", source: "referenceImage", imageOrder: 2, sourceIndex: 1 },
            { nodeId: "3", fieldName: "mask", source: "mask", required: true },
            { nodeId: "4", fieldName: "ratio", source: "aspectRatio" },
            { nodeId: "5", fieldName: "off", source: "prompt", enabled: false },
        ],
    } as never);
    assert.deepEqual(summary.inputs, { prompt: true, promptRequired: true, imageSlots: 2, mask: true, maskRequired: true, aspectRatio: true });
    assert.equal(summary.title, "扩图");
});
