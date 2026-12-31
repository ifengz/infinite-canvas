import assert from "node:assert/strict";
import test from "node:test";

const { parseWorkbenchReply, pickAssistantReferenceIds, readAssistantSettings, writeAssistantSettings } = await import(new URL("./assistant-context.ts", import.meta.url).href);

test("assistant settings fall back to defaults when localStorage is unavailable", () => {
    assert.deepEqual(readAssistantSettings(), { textApiMode: "chat", attachCurrent: true });
    assert.deepEqual(writeAssistantSettings({ textApiMode: "responses" }), { textApiMode: "responses", attachCurrent: true });
});

test("assistant settings roundtrip in localStorage and survive corrupted JSON", () => {
    const data = new Map<string, string>();
    globalThis.localStorage = {
        getItem: (k: string) => data.get(k) ?? null,
        setItem: (k: string, v: string) => { data.set(k, v); },
    } as Storage;
    try {
        writeAssistantSettings({ textApiMode: "responses", attachCurrent: false });
        assert.deepEqual(readAssistantSettings(), { textApiMode: "responses", attachCurrent: false });
        writeAssistantSettings({ textApiMode: "chat" });
        assert.deepEqual(readAssistantSettings(), { textApiMode: "chat", attachCurrent: false });
        globalThis.localStorage.setItem("infinite-canvas:image-assistant-settings-v1", "{bad json");
        assert.deepEqual(readAssistantSettings(), { textApiMode: "chat", attachCurrent: true });
    } finally {
        delete (globalThis as { localStorage?: Storage }).localStorage;
    }
});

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
