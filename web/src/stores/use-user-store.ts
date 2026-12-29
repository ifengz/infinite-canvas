"use client";

import { create } from "zustand";

import { AUTH_TOKEN_KEY, fetchCurrentUser, login, register, type AuthPayload, type AuthUser } from "@/services/api/auth";

export const AUTH_USER_CACHE_KEY = "infinite-canvas-auth-user-v1";
export const AUTH_EXPIRED_EVENT = "infinite-canvas:auth-expired";

function savedSession(): { token: string; userId?: string } {
    if (typeof window === "undefined") return { token: "" };
    try {
        const raw = window.localStorage.getItem(AUTH_TOKEN_KEY);
        const state = raw ? JSON.parse(raw)?.state : null;
        return typeof state?.token === "string" ? state : { token: "" };
    } catch {
        return { token: "" };
    }
}

// 两个缓存键可能分属不同轮登录。仅在用户 ID 一致时放行首屏。
function readCachedUser(userId?: string): AuthUser | null {
    if (!userId) return null;
    try {
        const raw = window.localStorage.getItem(AUTH_USER_CACHE_KEY);
        const user = raw ? JSON.parse(raw) : null;
        return user?.id === userId ? user : null;
    } catch {
        return null;
    }
}

type UserStore = {
    token: string;
    user: AuthUser | null;
    isReady: boolean;
    isLoading: boolean;
    setSession: (token: string, user: AuthUser) => void;
    clearSession: () => void;
    hydrateUser: () => Promise<void>;
    login: (payload: AuthPayload) => Promise<AuthUser>;
    register: (payload: AuthPayload) => Promise<AuthUser>;
};

// 只有登录和退出写凭证。加载状态、迟到响应和其他标签页的同步只更新内存。
export const useUserStore = create<UserStore>((set, get) => {
    async function authenticate(request: typeof login, payload: AuthPayload) {
        const token = get().token;
        // 缓存不完整时内存已退出，磁盘仍可能有凭证。仅拦截请求期间发生的切换。
        const savedToken = savedSession().token;
        set({ isLoading: true });
        try {
            const session = await request(payload);
            if (syncChangedSession(token, savedSession(), savedToken)) throw new Error("登录账号已切换，请确认当前账号");
            get().setSession(session.token, session.user);
            return session.user;
        } catch (error) {
            if (!syncChangedSession(token, savedSession(), savedToken)) set({ isLoading: false });
            throw error;
        }
    }

    return {
        token: savedSession().token,
        user: null,
        isReady: false,
        isLoading: false,
        setSession: (token, user) => {
            const state = { token, userId: user.id };
            window.localStorage.setItem(AUTH_USER_CACHE_KEY, JSON.stringify(user));
            window.localStorage.setItem(AUTH_TOKEN_KEY, JSON.stringify({ state, version: 0 }));
            set({ token, user, isReady: true, isLoading: false });
        },
        clearSession: () => {
            window.localStorage.removeItem(AUTH_USER_CACHE_KEY);
            window.localStorage.removeItem(AUTH_TOKEN_KEY);
            set({ token: "", user: null, isReady: true, isLoading: false });
        },
        hydrateUser: async () => {
            const token = get().token;
            const saved = savedSession();
            if (syncChangedSession(token, saved)) return;
            if (!token) {
                set({ user: null, isReady: true, isLoading: false });
                return;
            }
            const cached = get().user || readCachedUser(saved.userId);
            set({ user: cached, isReady: Boolean(cached), isLoading: true });
            let user: AuthUser;
            try {
                user = await fetchCurrentUser(token);
            } catch {
                if (!syncChangedSession(token)) get().clearSession();
                return;
            }
            if (syncChangedSession(token)) return;
            if (user?.role === "guest") return expireSession();
            if (!user?.id) return get().clearSession();
            set({ user, isReady: true, isLoading: false });
        },
        login: (payload) => authenticate(login, payload),
        register: (payload) => authenticate(register, payload),
    };
});

export function expireSession(): void {
    useUserStore.getState().clearSession();
    window.dispatchEvent(new Event(AUTH_EXPIRED_EVENT));
}

// storage 事件可能晚于请求返回，写回前同时核对内存和其他标签页保存的会话。
export function syncChangedSession(requestToken: string, saved = savedSession(), previousSavedToken = requestToken): boolean {
    if (useUserStore.getState().token !== requestToken) return true;
    const { token, userId } = saved;
    if (token === previousSavedToken) return false;
    const user = readCachedUser(userId);
    useUserStore.setState({ token: user ? token : "", user, isReady: true, isLoading: false });
    if (token && !user) window.dispatchEvent(new Event(AUTH_EXPIRED_EVENT));
    return true;
}
