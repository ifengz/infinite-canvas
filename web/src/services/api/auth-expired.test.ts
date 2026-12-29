import assert from "node:assert/strict";
import test from "node:test";
import axios from "axios";

const storeBox = new Map<string, string>();
const events: string[] = [];
let onStorage: (event: Pick<StorageEvent, "key">) => void;

// 浏览器环境最小桩，必须在动态 import 被测模块前挂好。
(globalThis as Record<string, unknown>).window = {
    location: { origin: "http://localhost:2325" },
    addEventListener: (name: string, listener: typeof onStorage) => {
        if (name === "storage") onStorage = listener;
    },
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

const { AUTH_TOKEN_KEY } = await import("./auth");
const { useUserStore, AUTH_USER_CACHE_KEY } = await import("@/stores/use-user-store");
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

function saveOtherAccount() {
    storeBox.set(AUTH_USER_CACHE_KEY, JSON.stringify({ id: "u2", username: "other", role: "user" }));
    storeBox.set(AUTH_TOKEN_KEY, JSON.stringify({ state: { token: "token-other-tab", userId: "u2" }, version: 0 }));
}

test("另一标签页已写入新 token 时同步新 token 和对应用户，避免账号与缓存混用", () => {
    signIn("token-old");
    saveOtherAccount();
    handleUnauthorized("/api/v1/chat/completions", undefined, 401, "token-old");
    assert.equal(useUserStore.getState().token, "token-other-tab");
    assert.equal(useUserStore.getState().user?.id, "u2");
    assert.equal(events.length, 0);
});

test("另一标签页有新 token 但缺少用户缓存时清空会话，避免新旧身份混用", () => {
    signIn("token-old");
    storeBox.set("infinite-canvas-auth-token-v1", JSON.stringify({ state: { token: "token-other-tab" } }));
    storeBox.delete("infinite-canvas-auth-user-v1");
    handleUnauthorized("/api/v1/chat/completions", undefined, 401, "token-old");
    assert.equal(useUserStore.getState().token, "");
    assert.equal(useUserStore.getState().user, null);
    assert.deepEqual(events, [AUTH_EXPIRED_EVENT]);
});

test("两个缓存键来自不同账号时，旧页面不得混用身份或删除新凭证", () => {
    signIn("old");
    saveOtherAccount();
    storeBox.set(AUTH_USER_CACHE_KEY, JSON.stringify({ id: "u1", role: "admin" }));
    onStorage({ key: AUTH_TOKEN_KEY });
    assert.equal(useUserStore.getState().user, null);
    assert.equal(useUserStore.getState().token, "");
    assert.equal(JSON.parse(storeBox.get(AUTH_TOKEN_KEY)!).state.token, "token-other-tab");
    assert.deepEqual(events, [AUTH_EXPIRED_EVENT]);
});

test("跨页用户缓存缺失时可在当前页重新登录或注册", async () => {
    const original = axios.defaults.adapter;
    try {
        for (const action of ["login", "register"] as const) {
            signIn("old");
            saveOtherAccount();
            storeBox.delete(AUTH_USER_CACHE_KEY);
            onStorage({ key: AUTH_TOKEN_KEY });
            assert.equal(useUserStore.getState().token, "");
            axios.defaults.adapter = async (config) => {
                const data = { token: "fresh", user: { id: "u3", role: "user" } };
                return { config, status: 200, statusText: "OK", headers: {}, data: { code: 0, data } };
            };
            await useUserStore.getState()[action]({ username: "u3", password: "" });
            const { token, user, isLoading } = useUserStore.getState();
            assert.deepEqual([token, user?.id, isLoading], ["fresh", "u3", false]);
            assert.equal(JSON.parse(storeBox.get(AUTH_TOKEN_KEY)!).state.token, "fresh");
        }
    } finally {
        axios.defaults.adapter = original;
    }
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

test("切换账号后，旧用户请求的成功、访客和网络错误都不能覆盖新会话", async () => {
    const original = axios.defaults.adapter;
    try {
        for (const outcome of ["user", "guest", "offline"]) {
            for (const sync of ["pending", "storage", "401"]) {
                signIn("old");
                axios.defaults.adapter = async (config) => {
                    if (outcome === "offline") throw new Error("offline");
                    return { config, status: 200, statusText: "OK", headers: {}, data: { code: 0, data: { id: "u1", role: outcome } } };
                };
                const pending = useUserStore.getState().hydrateUser();
                saveOtherAccount();
                if (sync === "storage") onStorage({ key: AUTH_TOKEN_KEY });
                if (sync === "401") handleUnauthorized("/api/v1/canvas/projects", undefined, 401, "old");
                await pending;
                const { token, user, isLoading } = useUserStore.getState();
                assert.deepEqual([token, user?.id, isLoading], ["token-other-tab", "u2", false]);
                assert.equal(JSON.parse(storeBox.get(AUTH_TOKEN_KEY)!).state.token, "token-other-tab");
                assert.equal(JSON.parse(storeBox.get(AUTH_USER_CACHE_KEY)!).id, "u2");
                assert.deepEqual(events, []);
            }
        }
    } finally {
        axios.defaults.adapter = original;
    }
});

test("登录或注册的迟到成功和失败都不能写回旧会话", async () => {
    const original = axios.defaults.adapter;
    try {
        for (const action of ["login", "register"] as const) {
            for (const failed of [true, false]) {
                signIn("old");
                axios.defaults.adapter = async (config) => {
                    if (failed) throw new Error("offline");
                    const data = { token: "late", user: { id: "u3", role: "user" } };
                    return { config, status: 200, statusText: "OK", headers: {}, data: { code: 0, data } };
                };
                const pending = useUserStore.getState()[action]({ username: "u3", password: "" });
                saveOtherAccount();
                await assert.rejects(pending);
                assert.equal(JSON.parse(storeBox.get(AUTH_TOKEN_KEY)!).state.token, "token-other-tab");
                assert.equal(JSON.parse(storeBox.get(AUTH_USER_CACHE_KEY)!).id, "u2");
                assert.equal(useUserStore.getState().user?.id, "u2");
            }
        }
    } finally {
        axios.defaults.adapter = original;
    }
});

test("刷新时当前会话返回 guest，只提示一次，匿名访问不提示", async () => {
    const original = axios.defaults.adapter;
    try {
        signIn("expired");
        axios.defaults.adapter = async (config) => ({ config, status: 200, statusText: "OK", headers: {}, data: { code: 0, data: { role: "guest" } } });
        const { hydrateUser } = useUserStore.getState();
        await Promise.all([hydrateUser(), hydrateUser()]);
        await hydrateUser();
        assert.equal(useUserStore.getState().token, "");
        assert.equal(useUserStore.getState().user, null);
        assert.deepEqual(events, [AUTH_EXPIRED_EVENT]);
    } finally {
        axios.defaults.adapter = original;
    }
});
