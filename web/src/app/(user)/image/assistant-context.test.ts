import assert from "node:assert/strict";
import test from "node:test";

const { parseWorkbenchReply, pickAssistantReferenceIds } = await import(new URL("./assistant-context.ts", import.meta.url).href);

test("reference priority: @ mentions beat current image, current requires switch", () => {
    assert.deepEqual(pickAssistantReferenceIds(["a", "b"], true, "focus"), { ids: ["a", "b"], usedCurrent: false });
    assert.deepEqual(pickAssistantReferenceIds([], true, "focus"), { ids: ["focus"], usedCurrent: true });
    assert.deepEqual(pickAssistantReferenceIds([], false, "focus"), { ids: [], usedCurrent: false });
    assert.deepEqual(pickAssistantReferenceIds([], true, undefined), { ids: [], usedCurrent: false });
});

test("parseWorkbenchReply keeps only workbench tools and normalizes arguments", () => {
    assert.deepEqual(parseWorkbenchReply("普通回复"), { reply: "普通回复", calls: [] });
    const fenced = '```json\n{"reply":"给你卡片","actions":[{"name":"generate_image","arguments":{"prompt":"猫","count":2}},{"name":"delete_node","arguments":{"nodeId":"x"}},{"tool":"suggest_prompt","arguments":"bad"}]}\n```';
    const parsed = parseWorkbenchReply(fenced);
    assert.equal(parsed.reply, "给你卡片");
    assert.deepEqual(parsed.calls.map((c: { name: string }) => c.name), ["generate_image", "suggest_prompt"]);
    assert.deepEqual(parsed.calls[0].arguments, { prompt: "猫", count: 2 });
    assert.deepEqual(parsed.calls[1].arguments, {});
    assert.ok(parsed.calls.every((c: { id: string }) => typeof c.id === "string" && c.id.length > 0));
});
