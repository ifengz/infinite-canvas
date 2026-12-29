import assert from "node:assert/strict";
import test from "node:test";
import { defaultConfig, type AiConfig } from "@/stores/use-config-store";
import { useUserStore } from "@/stores/use-user-store";
import { canvasAgentModelFailure, requestCanvasAgentTurn } from "@/services/api/canvas-agent";
import { planCanvasTurn, reviewDesignerImages, runCanvasAgent } from "../agent/canvas-agent-runtime";
import { CanvasNodeType, type CanvasAssistantReference } from "../types";
import { designerModelsForTurn } from "./canvas-model-selection";

const modelConfig = {
    ...defaultConfig,
    channelMode: "remote" as const,
    model: "deepseek-v4.1",
    textModel: "deepseek-v4.1",
    activeChannelId: "ds",
    textChannelId: "ds",
    systemPrompt: "禁止输出 JSON，只用 Markdown 表格",
    systemPrompts: { ...defaultConfig.systemPrompts, text: "禁止输出 JSON，只用 Markdown 表格" },
};

function jsonTurn(content: string) {
    return Response.json({ choices: [{ finish_reason: "stop", message: { role: "assistant", content } }] });
}

async function withMockFetch<T>(handler: (url: string, init?: RequestInit) => Promise<Response>, run: () => Promise<T>) {
    const originalFetch = globalThis.fetch;
    const originalUser = useUserStore.getState();
    useUserStore.setState({ token: "test-token", user: { ...originalUser.user, id: "1", username: "t", role: "user" } as NonNullable<typeof originalUser.user> });
    globalThis.fetch = handler as typeof fetch;
    try {
        return await run();
    } finally {
        globalThis.fetch = originalFetch;
        useUserStore.setState(originalUser);
    }
}

test("wrapped model_not_found switches once and internal calls strip custom text system prompt", async () => {
    const seen: Array<{ model: string; system: string }> = [];
    const models = { current: modelConfig, fallback: { ...modelConfig, model: "gpt-4o", textModel: "gpt-4o", activeChannelId: "gpt", textChannelId: "gpt" } };
    const context = { view: { x: 0, y: 0, width: 100, height: 100, visibleCount: 0, visibleNodeIds: [] }, nodes: [], selectedNodeIds: [], connections: [] };
    await withMockFetch(async (_url, init) => {
        const body = JSON.parse(String(init?.body));
        seen.push({ model: body.model, system: body.messages[0].content });
        if (body.model === "deepseek-v4.1") {
            return new Response(JSON.stringify({ code: 1, msg: "Model deepseek-v4.1 not found" }), {
                status: 200, headers: { "Content-Type": "application/json", "X-AI-Upstream-Status": "400" },
            });
        }
        return jsonTurn(JSON.stringify({ task: "answer", imageCount: 0, outputs: [], skills: [], sourceNodeIds: [], goal: "回答用户" }));
    }, async () => {
        const plan = await planCanvasTurn(models, { id: "u", role: "user", text: "你好" } as never, context as never, [], new AbortController().signal);
        assert.equal(plan.task, "answer");
    });
    assert.deepEqual(seen.map(item => item.model), ["deepseek-v4.1", "gpt-4o"]);
    assert.ok(seen.every(item => !item.system.includes("禁止输出 JSON")));
    assert.equal(models.fallback, undefined);
});

test("failure classification distinguishes billing/auth from temporary and model outages", async () => {
    const cases: Array<{ header?: string; code?: string; status?: number; msg: string; image?: boolean; want?: string }> = [
        { status: 401, msg: "invalid key", want: undefined },
        { status: 400, code: "insufficient_quota", msg: "余额不足", want: undefined },
        { status: 429, msg: "rate limited", want: "请求限流" },
        { status: 503, msg: "upstream down", want: "服务暂不可用" },
        { status: 400, msg: "Model foo unavailable", want: "模型不可用" },
        { status: 400, msg: "image_url is not supported", image: true, want: "不支持本次图片输入" },
    ];
    for (const item of cases) {
        await withMockFetch(async () => new Response(JSON.stringify({ code: 1, msg: item.msg }), {
            status: 200,
            headers: {
                "Content-Type": "application/json",
                ...(item.status ? { "X-AI-Upstream-Status": String(item.status) } : {}),
                ...(item.code ? { "X-AI-Upstream-Code": item.code } : {}),
            },
        }), async () => {
            const messages = item.image
                ? [{ role: "user" as const, content: [{ type: "image_url" as const, image_url: { url: "data:image/png;base64,AA==" } }] }]
                : [{ role: "user" as const, content: "hi" }];
            try {
                await requestCanvasAgentTurn({ config: modelConfig, systemPrompt: "s", messages, tools: [], toolMode: "prompt-json" });
                assert.fail("expected rejection");
            } catch (error) {
                assert.equal(canvasAgentModelFailure(error), item.want, item.msg);
            }
        });
    }
});

test("review keeps source/result order without mixing persona and arrange sends no image bytes", async () => {
    const sources: CanvasAssistantReference[] = [{ id: "src", title: "原图", label: "图1", type: CanvasNodeType.Image, dataUrl: "data:image/png;base64,SRC" }];
    const results: CanvasAssistantReference[] = [{ id: "out", title: "成图", label: "成图1", type: CanvasNodeType.Image, dataUrl: "data:image/png;base64,OUT" }];
    const bodies: Array<Record<string, unknown>> = [];
    await withMockFetch(async (_url, init) => {
        bodies.push(JSON.parse(String(init?.body)));
        return jsonTurn(JSON.stringify({ reviews: [{ index: 1, verdict: "match", evidence: "一致", suggestion: "" }] }));
    }, async () => {
        await reviewDesignerImages({ userText: "改色", references: sources, goal: "改色", checks: ["改色"] }, { current: modelConfig }, results, new AbortController().signal);
    });
    const reviewMessages = bodies[0].messages as Array<{ role: string; content: unknown }>;
    assert.ok(!JSON.stringify(reviewMessages[0].content).includes("禁止输出 JSON"));
    const reviewParts = reviewMessages[1].content as Array<{ type: string; image_url?: { url: string } }>;
    assert.deepEqual(reviewParts.filter(part => part.type === "image_url").map(part => part.image_url?.url), ["data:image/png;base64,SRC", "data:image/png;base64,OUT"]);

    bodies.length = 0;
    await withMockFetch(async (_url, init) => {
        bodies.push(JSON.parse(String(init?.body)));
        return jsonTurn("已整理");
    }, async () => {
        const result = await runCanvasAgent({
            config: modelConfig,
            plan: { task: "arrange", sourceNodeIds: [], goal: "排成一行", skills: [] },
            initialState: { phase: "intake", referenceNodeIds: [], selectedNodeIds: [], outputNodeIds: [], constraints: [], pendingTaskIds: [], completedTaskIds: [] } as never,
            protocolMessages: [], userText: "排成一行", references: sources,
            getContext: () => ({}) as never,
            executeAction: async () => assert.fail("arrange 纯回复不应执行工具"),
        });
        assert.equal(result.reply, "已整理");
    });
    const userMessage = (bodies[0].messages as Array<{ role: string; content: unknown }>).findLast(message => message.role === "user");
    assert.equal(typeof userMessage?.content, "string");
});

test("规划误选未引用的画布旧图时带反馈重规划，仍不合法则转为追问", async () => {
    const localConfig: AiConfig = {
        ...defaultConfig, channelMode: "local", apiMode: "chat", textChannelId: "test", activeChannelId: "test",
        textModel: "gpt-4o", model: "gpt-4o", models: ["gpt-4o"],
        localChannels: [{ id: "test", name: "test", protocol: "openai", models: ["gpt-4o"], baseUrl: "https://test.invalid/v1", apiKey: "test" }],
    };
    const context = { view: { x: 0, y: 0, width: 100, height: 100, visibleCount: 0, visibleNodeIds: [] }, nodes: [], selectedNodeIds: [], connections: [] };
    const plan = (sourceNodeIds: string[]) => JSON.stringify({ task: "image", imageCount: 1, outputs: [{ goal: "印度风格场景图", count: 1, sourceNodeIds }], skills: [], sourceNodeIds, goal: "印度风格场景图" });
    const responses: string[][] = [["old-image"], [], ["old-image"], ["old-image"]];
    const prompts: string[] = [];
    await withMockFetch(async (_url, init) => {
        prompts.push(JSON.parse(String(init?.body)).messages[0].content);
        return jsonTurn(plan(responses.shift() || []));
    }, async () => {
        const retried = await planCanvasTurn({ current: localConfig }, { id: "u", role: "user", text: "生成一张电商场景图，要求印度风格", references: [] } as never, context as never, [], new AbortController().signal, new Set());
        assert.deepEqual(retried.sourceNodeIds, []);
        const clarified = await planCanvasTurn({ current: localConfig }, { id: "u", role: "user", text: "生成一张电商场景图", references: [] } as never, context as never, [], new AbortController().signal, new Set());
        assert.equal(clarified.task, "clarify");
        assert.deepEqual(clarified.sourceNodeIds, []);
    });
    assert.equal(prompts.length, 4);
    assert.match(prompts[1], /不是本轮引用/);
});

test("来源被拒后第二次请求报错时切换备用模型继续规划", async () => {
    const localConfig: AiConfig = {
        ...defaultConfig, channelMode: "local", apiMode: "chat", textChannelId: "test", activeChannelId: "test",
        textModel: "gpt-4o", model: "gpt-4o", models: ["gpt-4o", "gpt-4o-mini"],
        localChannels: [{ id: "test", name: "test", protocol: "openai", models: ["gpt-4o", "gpt-4o-mini"], baseUrl: "https://test.invalid/v1", apiKey: "test" }],
    };
    const context = { view: { x: 0, y: 0, width: 100, height: 100, visibleCount: 0, visibleNodeIds: [] }, nodes: [], selectedNodeIds: [], connections: [] };
    const plan = (sourceNodeIds: string[]) => JSON.stringify({ task: "image", imageCount: 1, outputs: [{ goal: "场景图", count: 1, sourceNodeIds }], skills: [], sourceNodeIds, goal: "场景图" });
    const responses: Array<string | Response> = [
        plan(["old-image"]),
        new Response(JSON.stringify({ error: { message: "service unavailable" } }), { status: 503, headers: { "Content-Type": "application/json" } }),
        plan([]),
    ];
    const seen: string[] = [];
    await withMockFetch(async (_url, init) => {
        seen.push(JSON.parse(String(init?.body)).model);
        const next = responses.shift()!;
        return typeof next === "string" ? jsonTurn(next) : next;
    }, async () => {
        const models = { current: localConfig, fallback: { ...localConfig, model: "gpt-4o-mini", textModel: "gpt-4o-mini" } };
        const result = await planCanvasTurn(models, { id: "u", role: "user", text: "生成一张场景图", references: [] } as never, context as never, [], new AbortController().signal, new Set());
        assert.deepEqual(result.sourceNodeIds, []);
    });
    assert.deepEqual(seen, ["gpt-4o", "gpt-4o", "gpt-4o-mini"]);
});

test("session cooldown skips failing primary until expiry or channel change", () => {
    const config = {
        ...defaultConfig,
        channelMode: "remote" as const,
        textModel: "gpt-4o",
        agentModel: "deepseek-v4.1",
        agentFallbackModel: "gpt-4o",
        models: ["deepseek-v4.1", "gpt-4o"],
        publicChannels: [{ id: "all", models: ["deepseek-v4.1", "gpt-4o"] }],
    };
    const cooldowns = new Map<string, { key: string; until: number }>();
    const first = designerModelsForTurn(config, "A", cooldowns, 1000);
    assert.equal(first.cooling, false);
    assert.equal(first.current.model, "deepseek-v4.1");
    assert.ok(first.primaryKey && first.fallback);
    cooldowns.set("A", { key: first.primaryKey, until: 2000 });
    assert.equal(designerModelsForTurn(config, "B", cooldowns, 1500).current.model, "deepseek-v4.1");
    const cooling = designerModelsForTurn(config, "A", cooldowns, 1500);
    assert.equal(cooling.cooling, true);
    assert.equal(cooling.current.model, "gpt-4o");
    assert.equal(cooling.fallback, undefined);
    assert.equal(designerModelsForTurn(config, "A", cooldowns, 2000).cooling, false);
    cooldowns.set("A", { key: "other-channel|model", until: 3000 });
    assert.equal(designerModelsForTurn(config, "A", cooldowns, 2500).cooling, false);
    assert.equal(cooldowns.size, 0);
});
