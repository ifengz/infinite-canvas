"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";

import { AUTH_TOKEN_KEY, fetchCurrentUser, login, register, type AuthPayload, type AuthUser } from "@/services/api/auth";

// 单独缓存用户信息，仅用于刷新时先放行首屏。
// 不放进 zustand 持久化状态：持久化会在 React 水合前同步回填 user，
// 导致侧边栏、后台布局等组件首帧与服务端渲染不一致（hydration mismatch）。
export const AUTH_USER_CACHE_KEY = "infinite-canvas-auth-user-v1";

function readCachedUser(): AuthUser | null {
    if (typeof window === "undefined") return null;
    try {
        const raw = window.localStorage.getItem(AUTH_USER_CACHE_KEY);
        return raw ? (JSON.parse(raw) as AuthUser) : null;
    } catch {
        return null;
    }
}

function writeCachedUser(user: AuthUser | null) {
    if (typeof window === "undefined") return;
    try {
        if (user) window.localStorage.setItem(AUTH_USER_CACHE_KEY, JSON.stringify(user));
        else window.localStorage.removeItem(AUTH_USER_CACHE_KEY);
    } catch {
        // 隐私模式等场景下 localStorage 不可用，忽略即可。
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

export const useUserStore = create<UserStore>()(
    persist(
        (set, get) => ({
            token: "",
            user: null,
            isReady: false,
            isLoading: false,
            setSession: (token, user) => {
                writeCachedUser(user);
                set({ token, user, isReady: true });
            },
            clearSession: () => {
                writeCachedUser(null);
                set({ token: "", user: null, isReady: true });
            },
            hydrateUser: async () => {
                const token = get().token;
                if (!token) {
                    writeCachedUser(null);
                    set({ user: null, isReady: true });
                    return;
                }
                // 有缓存用户时先放行渲染，网络请求仅在后台刷新用户态；失效后照常清空并跳转登录。
                const cached = get().user || readCachedUser();
                set(cached ? { user: cached, isReady: true, isLoading: true } : { isLoading: true });
                try {
                    const user = await fetchCurrentUser(token);
                    if (user.role === "guest") {
                        writeCachedUser(null);
                        set({ token: "", user: null, isReady: true, isLoading: false });
                        return;
                    }
                    writeCachedUser(user);
                    set({ user, isReady: true, isLoading: false });
                } catch {
                    writeCachedUser(null);
                    set({ token: "", user: null, isReady: true, isLoading: false });
                }
            },
            login: async (payload) => {
                set({ isLoading: true });
                try {
                    const session = await login(payload);
                    writeCachedUser(session.user);
                    set({ token: session.token, user: session.user, isReady: true, isLoading: false });
                    return session.user;
                } catch (error) {
                    set({ isLoading: false });
                    throw error;
                }
            },
            register: async (payload) => {
                set({ isLoading: true });
                try {
                    const session = await register(payload);
                    writeCachedUser(session.user);
                    set({ token: session.token, user: session.user, isReady: true, isLoading: false });
                    return session.user;
                } catch (error) {
                    set({ isLoading: false });
                    throw error;
                }
            },
        }),
        {
            name: AUTH_TOKEN_KEY,
            // 只持久化 token；user 走 AUTH_USER_CACHE_KEY 单独缓存，避免水合首帧与服务端不一致。
            partialize: (state) => ({ token: state.token }),
            onRehydrateStorage: () => (state) => {
                if (state) state.isReady = false;
            },
        },
    ),
);
