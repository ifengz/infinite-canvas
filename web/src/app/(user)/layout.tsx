"use client";

import { useEffect, useState, type ReactNode } from "react";
import { App } from "antd";
import dynamic from "next/dynamic";
import { usePathname, useRouter } from "next/navigation";

import { UserPageHeader } from "@/components/layout/user-page-header";
import { fetchUserConfig } from "@/services/api/user-config";
import { useConfigStore } from "@/stores/use-config-store";
import { useUserStore } from "@/stores/use-user-store";
import { ensureCanvasLibrary, useCanvasStore } from "./canvas/stores/use-canvas-store";

const publicPaths = ["/", "/login", "/tokendance/callback"];
const AppConfigModal = dynamic(() => import("@/components/layout/app-config-modal").then((module) => module.AppConfigModal), { ssr: false });

export default function UserLayout({ children }: { children: ReactNode }) {
    const pathname = usePathname();
    const router = useRouter();
    const userId = useUserStore((state) => state.user?.id);
    const signedIn = useUserStore((state) => Boolean(state.user));
    const admin = useUserStore(state => state.user?.role === "admin");
    const token = useUserStore((state) => state.token);
    const isReady = useUserStore((state) => state.isReady);
    const configOpen = useConfigStore((state) => state.isConfigOpen);
    const [configMounted, setConfigMounted] = useState(false);
    const { message } = App.useApp();
    const canvasError = useCanvasStore((state) => Object.values(state.errors).find(Boolean));
    const isCanvasEditor = /^\/canvas\/[^/]+/.test(pathname);
    const isWorkbench = pathname === "/image" || pathname === "/video" || pathname === "/3d";
    const isProtectedPage = !publicPaths.includes(pathname);

    useEffect(() => {
        if (signedIn && !isCanvasEditor) void ensureCanvasLibrary();
    }, [signedIn, isCanvasEditor]);

    useEffect(() => {
        if (configOpen) setConfigMounted(true);
    }, [configOpen]);

    useEffect(() => {
        if (!isReady || !isProtectedPage || signedIn) return;
        router.replace(`/login?redirect=${encodeURIComponent(pathname)}`);
    }, [isProtectedPage, isReady, pathname, router, signedIn]);

    useEffect(() => {
        if (!canvasError) return;
        message.error({ key: "canvas-save", content: canvasError, duration: 0 });
        return () => message.destroy("canvas-save");
    }, [canvasError, message]);

    useEffect(() => {
        if (!isReady || !userId || !token) return;
        let canceled = false;
        fetchUserConfig(token, "startup").then(async (config) => {
            if (canceled) return;
            const syncEnabled = config.syncCapabilities?.userData === true;
            const { useAssetStore } = await import("@/stores/use-asset-store");
            if (canceled || token !== useUserStore.getState().token) return;
            void useAssetStore.getState().hydrateAccountAssets(token, syncEnabled);
        }).catch(() => { });
        return () => { canceled = true; };
    }, [isReady, token, userId]);

    if (isReady && signedIn && (pathname === "/3d" || pathname.startsWith("/3d/")) && (!admin || process.env.NODE_ENV !== "development")) {
        return <div className="p-6 text-center">导演台仅供开发环境管理员试用。<a href="/">返回首页</a></div>;
    }
    return (
        <div className="flex h-dvh flex-col overflow-hidden bg-background text-foreground">
            {pathname !== "/" && !isCanvasEditor && !isWorkbench && <UserPageHeader pathname={pathname} />}
            <div className="min-h-0 min-w-0 flex-1 overflow-hidden">
                {isProtectedPage && (!isReady || !signedIn) ? (
                    <div role="status" className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground">
                        <span className="size-4 animate-spin rounded-full border-2 border-border border-t-current" />
                        {isReady ? "正在前往登录页" : "正在加载"}
                    </div>
                ) : children}
            </div>
            {(configOpen || configMounted) && <AppConfigModal />}
        </div>
    );
}
