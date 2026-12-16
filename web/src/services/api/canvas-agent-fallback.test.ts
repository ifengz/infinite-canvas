import assert from "node:assert/strict";
import test from "node:test";

const { shouldFallbackResponsesToChat } = await import(new URL("./canvas-agent-fallback.ts", import.meta.url).href);

const err = (status: number, message: string, code?: string) => ({ name: "CanvasAgentRequestError", status, message, code });

test("404 and 405 mean the /responses endpoint is missing: fall back to chat", () => {
    assert.equal(shouldFallbackResponsesToChat(err(404, "Not Found")), true);
    assert.equal(shouldFallbackResponsesToChat(err(405, "Method Not Allowed")), true);
});

test("rate limit and auth errors are channel-level: no fallback", () => {
    for (const status of [401, 403, 408, 409, 429, 500, 502, 503]) {
        assert.equal(shouldFallbackResponsesToChat(err(status, "Rate limit reached. Please slow down.")), false, `status ${status}`);
    }
});

test("maintenance / upstream unavailable text does not trigger fallback", () => {
    assert.equal(shouldFallbackResponsesToChat(err(200, "该模型维护中")), false);
    assert.equal(shouldFallbackResponsesToChat(err(200, "Upstream service temporarily unavailable")), false);
});

test("empty /responses structure is an interface mismatch: fall back", () => {
    assert.equal(shouldFallbackResponsesToChat(err(200, "文本模型没有返回内容")), true);
    assert.equal(shouldFallbackResponsesToChat(err(400, "unsupported parameter: responses")), true);
});

test("stream already emitted text: no fallback, or the reply would be duplicated", () => {
    assert.equal(shouldFallbackResponsesToChat(err(200, "文本模型流式响应未完成")), false);
    assert.equal(shouldFallbackResponsesToChat(err(200, "文本模型输出未完成：failed")), false);
});

test("context limit is not an interface mismatch: no fallback", () => {
    assert.equal(shouldFallbackResponsesToChat(err(400, "context_length_exceeded")), false);
    assert.equal(shouldFallbackResponsesToChat(err(200, "输入过长")), false);
});

test("non agent errors and chat-mode-shaped errors never fall back", () => {
    assert.equal(shouldFallbackResponsesToChat(new Error("boom")), false);
    assert.equal(shouldFallbackResponsesToChat({ status: 404, message: "Not Found", name: "OtherError" }), false);
    assert.equal(shouldFallbackResponsesToChat(null), false);
});

test("underscored error codes still match endpoint mismatch after normalization", () => {
    assert.equal(shouldFallbackResponsesToChat(err(400, "Bad request", "invalid_request_error")), true);
    assert.equal(shouldFallbackResponsesToChat(err(400, "Bad request", "unsupported_parameter")), true);
});

test("never fall back once text was streamed to the UI, even for a normally-fallback error", () => {
    assert.equal(shouldFallbackResponsesToChat(err(200, "文本模型没有返回内容"), true), false);
    assert.equal(shouldFallbackResponsesToChat(err(404, "Not Found"), true), false);
    assert.equal(shouldFallbackResponsesToChat(err(400, "Bad request", "invalid_request_error"), true), false);
});
