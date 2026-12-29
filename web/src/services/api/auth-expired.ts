import axios from "axios";

import { AUTH_TOKEN_KEY, type AuthUser } from "@/services/api/auth";
import { AUTH_USER_CACHE_KEY, useUserStore } from "@/stores/use-user-store";

export const AUTH_EXPIRED_EVENT = "infinite-canvas:auth-expired";

let lastHandledToken = "";

function headerToken(headers: unknown): string {
    if (!headers || typeof headers !== "object") return "";
    const source = headers as { get?: (name: string) => unknown; Authorization?: unknown; authorization?: unknown };
    const value = typeof source.get === "function" ? source.get("Authorization") : (source.Authorization ?? source.authorization);
    return typeof value === "string" && value.startsWith("Bearer ") ? value.slice(7).trim() : "";
}

// 只把「本系统后端接口 + HTTP 401 + 请求携带的仍是当前 token」认定为会话失效；渠道直连 401 与过期请求迟到不影响登录态。
export function handleUnauthorized(url: string | undefined, baseURL: string | undefined, status: number | undefined, requestToken: string) {
    if (status !== 401 || !requestToken || typeof window === "undefined") return;
    let target: URL;
    try {
        target = new URL(url || "", baseURL ? new URL(baseURL, window.location.origin).href : window.location.origin);
    } catch {
        return;
    }
    if (target.origin !== window.location.origin || !target.pathname.startsWith("/api/") || target.pathname.startsWith("/api/auth/")) return;

    const store = useUserStore.getState();
    if (store.token !== requestToken) return;

    // 其他标签页已登录拿到新 token 时同步新会话，不清掉新会话。
    try {
        const raw = window.localStorage.getItem(AUTH_TOKEN_KEY);
        const saved = raw ? (JSON.parse(raw) as { state?: { token?: string } }).state?.token : "";
        if (saved && saved !== requestToken) {
            const cachedRaw = window.localStorage.getItem(AUTH_USER_CACHE_KEY);
            const cached = cachedRaw ? (JSON.parse(cachedRaw) as AuthUser | null) : null;
            if (cached?.id) {
                // token 与用户必须一起替换，避免另一标签页换账号后旧账号缓存配新身份。
                useUserStore.getState().setSession(saved, cached);
            } else {
                store.clearSession();
                window.dispatchEvent(new Event(AUTH_EXPIRED_EVENT));
            }
            return;
        }
    } catch {
        // localStorage 不可用时按当前内存会话处理
    }

    if (lastHandledToken === requestToken) return;
    lastHandledToken = requestToken;
    store.clearSession();
    window.dispatchEvent(new Event(AUTH_EXPIRED_EVENT));
}

export function installAuthExpiredGuard() {
    const win = window as Window & { __authExpiredGuardInstalled?: boolean };
    if (win.__authExpiredGuardInstalled) return;
    win.__authExpiredGuardInstalled = true;

    const originalFetch = window.fetch.bind(window);
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
        const response = await originalFetch(input, init);
        if (response.status === 401) {
            const headers = new Headers(input instanceof Request ? input.headers : undefined);
            if (init?.headers) new Headers(init.headers).forEach((value, key) => headers.set(key, value));
            handleUnauthorized(input instanceof Request ? input.url : String(input), undefined, 401, headerToken(headers));
        }
        return response;
    };

    axios.interceptors.response.use(
        (response) => {
            handleUnauthorized(response.config?.url, response.config?.baseURL, response.status, headerToken(response.config?.headers));
            return response;
        },
        (error) => {
            if (axios.isAxiosError(error) && error.response) {
                handleUnauthorized(error.config?.url, error.config?.baseURL, error.response.status, headerToken(error.config?.headers));
            }
            return Promise.reject(error);
        },
    );
}

if (typeof window !== "undefined") installAuthExpiredGuard();
