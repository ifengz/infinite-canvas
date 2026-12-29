import assert from "node:assert/strict";
import test from "node:test";

const storage = new Map<string, string>();
(globalThis as Record<string, unknown>).window = globalThis;
Object.defineProperty(globalThis, "location", { value: { href: "http://localhost:2325/", origin: "http://localhost:2325" }, configurable: true });
(globalThis as Record<string, unknown>).localStorage = {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
};

(globalThis as Record<string, unknown>).HTMLAnchorElement = class {};
(globalThis as Record<string, unknown>).document = { createElement: () => ({ click() {}, setAttribute() {}, style: {} }), createEvent: () => ({ initMouseEvent() {} }), body: { appendChild() {}, removeChild() {} } };
(globalThis as Record<string, unknown>).navigator = { ...(globalThis as Record<string, unknown>).navigator as object || {} };

const { useUserStore } = await import("@/stores/use-user-store");
useUserStore.setState({ token: "test-token", hydrateUser: async () => {} });
const { requestImageQuestion } = await import("./image.ts");

const config = { channelMode: "remote", model: "deepseek-v4.1-flash", activeChannelId: "ch1", baseUrl: "", apiKey: "", systemPrompt: "", systemPrompts: {}, localChannels: [], publicChannels: [{ id: "ch1", protocol: "openai", models: ["deepseek-v4.1-flash"] }] } as never;
const messages = [{ role: "user" as const, content: "润色" }];

function sseResponse(text: string) {
    const body = `data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`;
    return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });
}

function mockFetch(handler: (init: RequestInit) => Response) {
    const bodies: Record<string, unknown>[] = [];
    const original = globalThis.fetch;
    globalThis.fetch = (async (_url: unknown, init: RequestInit) => {
        const body = JSON.parse(String(init.body));
        bodies.push(body);
        return handler({ body });
    }) as typeof fetch;
    return { bodies, restore: () => { globalThis.fetch = original; } };
}

test("disableThinking 开启时发送 thinking.disabled 并返回正文", async () => {
    const m = mockFetch(() => sseResponse("{\"ok\":true}"));
    try {
        const answer = await requestImageQuestion(config, messages, () => {}, undefined, { disableThinking: true });
        assert.equal(answer, "{\"ok\":true}");
        assert.equal(m.bodies.length, 1);
        assert.deepEqual(m.bodies[0].thinking, { type: "disabled" });
    } finally { m.restore(); }
});

test("上游 400 报 thinking 参数不识别时自动去掉参数重试一次", async () => {
    const m = mockFetch((init) => {
        const body = init.body as Record<string, unknown>;
        if (body.thinking) return new Response(JSON.stringify({ error: { message: "Unrecognized request argument supplied: thinking" } }), { status: 400 });
        return sseResponse("ok-after-retry");
    });
    try {
        const answer = await requestImageQuestion(config, messages, () => {}, undefined, { disableThinking: true });
        assert.equal(answer, "ok-after-retry");
        assert.equal(m.bodies.length, 2);
        assert.deepEqual(m.bodies[0].thinking, { type: "disabled" });
        assert.equal("thinking" in m.bodies[1], false);
    } finally { m.restore(); }
});

test("400 与 thinking 无关时不重试直接报错", async () => {
    const m = mockFetch(() => new Response(JSON.stringify({ msg: "invalid image url" }), { status: 400 }));
    try {
        await assert.rejects(() => requestImageQuestion(config, messages, () => {}, undefined, { disableThinking: true }));
        assert.equal(m.bodies.length, 1);
    } finally { m.restore(); }
});

test("未传 disableThinking 选项时不带 thinking 参数也不触发重试", async () => {
    const m = mockFetch(() => new Response(JSON.stringify({ error: { message: "thinking is unsupported here" } }), { status: 400 }));
    try {
        await assert.rejects(() => requestImageQuestion(config, messages, () => {}));
        assert.equal(m.bodies.length, 1);
        assert.equal("thinking" in m.bodies[0], false);
    } finally { m.restore(); }
});
