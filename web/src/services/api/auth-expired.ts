import axios from "axios";

import { AUTH_TOKEN_KEY } from "@/services/api/auth";
import { expireSession, syncChangedSession, useUserStore } from "@/stores/use-user-store";

export { AUTH_EXPIRED_EVENT } from "@/stores/use-user-store";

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

    if (!syncChangedSession(requestToken)) expireSession();
}

export function installAuthExpiredGuard() {
    const win = window as Window & { __authExpiredGuardInstalled?: boolean };
    if (win.__authExpiredGuardInstalled) return;
    win.__authExpiredGuardInstalled = true;
    window.addEventListener("storage", (event) => {
        if (event.key === AUTH_TOKEN_KEY || event.key === null) syncChangedSession(useUserStore.getState().token);
    });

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
