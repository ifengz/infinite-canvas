import assert from "node:assert/strict";
import test from "node:test";

const storeBox = new Map<string, string>();
const events: string[] = [];

// 浏览器环境最小桩，必须在动态 import 被测模块前挂好。
(globalThis as Record<string, unknown>).window = {
    location: { origin: "http://localhost:2325" },
    fetch: async () => new Response("{}", { status: 200 }),
    localStorage: {
        getItem: (key: string) => storeBox.get(key) ?? null,
        setItem: (key: string, value: string) => storeBox.set(key, value),
        removeItem: (key: string) => storeBox.delete(key),
    },
    dispatchEvent: (event: Event) => {
        events.push(event.type);
        return true;
    },
};

const { useUserStore } = await import("@/stores/use-user-store");
const { handleUnauthorized, installAuthExpiredGuard, AUTH_EXPIRED_EVENT } = await import("./auth-expired.ts");

const signIn = (token: string) => {
    useUserStore.getState().setSession(token, { id: "u1", username: "zinnia", role: "user" } as never);
    events.length = 0;
};

test("同源 API 401 且为当前 token：清理会话并只广播一次", () => {
    signIn("token-a");
    handleUnauthorized("/api/v1/chat/completions", undefined, 401, "token-a");
    handleUnauthorized("/api/v1/canvas/projects", undefined, 401, "token-a");
    assert.equal(useUserStore.getState().token, "");
    assert.deepEqual(events, [AUTH_EXPIRED_EVENT]);
});

test("第三方渠道 401、登录接口 401、过期请求的迟到 401 都不清会话", () => {
    signIn("token-b");
    handleUnauthorized("https://api.example.com/v1/chat/completions", undefined, 401, "token-b");
    handleUnauthorized("/api/auth/login", undefined, 401, "token-b");
    handleUnauthorized("/api/v1/chat/completions", undefined, 401, "old-token");
    assert.equal(useUserStore.getState().token, "token-b");
    assert.equal(events.length, 0);
});

test("另一标签页已写入新 token 时同步新 token 而不是清空", () => {
    signIn("token-old");
    storeBox.set("infinite-canvas-auth-token-v1", JSON.stringify({ state: { token: "token-other-tab" } }));
    handleUnauthorized("/api/v1/chat/completions", undefined, 401, "token-old");
    assert.equal(useUserStore.getState().token, "token-other-tab");
});

test("安装守卫后 fetch 返回 401 会同步清理会话", async () => {
    signIn("token-fetch");
    const win = window as Window & { __authExpiredGuardInstalled?: boolean };
    win.__authExpiredGuardInstalled = false;
    window.fetch = (async () => new Response(JSON.stringify({ code: 1, msg: "未登录或权限不足" }), { status: 401 })) as typeof fetch;
    installAuthExpiredGuard();
    const response = await window.fetch("/api/v1/chat/completions", { headers: { Authorization: "Bearer token-fetch" } });
    assert.equal(response.status, 401);
    assert.equal(useUserStore.getState().token, "");
});
