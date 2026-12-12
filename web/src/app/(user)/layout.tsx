"use client";

import { useEffect, type ReactNode } from "react";
import { App } from "antd";
import { usePathname, useRouter } from "next/navigation";

import { AppConfigModal } from "@/components/layout/app-config-modal";
import { AppSidebar } from "@/components/layout/app-sidebar";
import { fetchUserConfig } from "@/services/api/user-config";
import { useUserStore } from "@/stores/use-user-store";
import { useCanvasStore } from "./canvas/stores/use-canvas-store";

const publicPaths = ["/", "/login", "/tokendance/callback"];

export default function UserLayout({ children }: { children: ReactNode }) {
    const pathname = usePathname();
    const router = useRouter();
    const user = useUserStore((state) => state.user);
    const isReady = useUserStore((state) => state.isReady);
    const { message } = App.useApp();
    const canvasError = useCanvasStore((state) => Object.values(state.errors).find(Boolean));
    const isCanvasEditor = /^\/canvas\/[^/]+/.test(pathname);
    const isProtectedPage = !publicPaths.includes(pathname);

    useEffect(() => {
        if (!isReady || !isProtectedPage || user) return;
        router.replace(`/login?redirect=${encodeURIComponent(pathname)}`);
    }, [isProtectedPage, isReady, pathname, router, user]);

    useEffect(() => {
        if (!canvasError) return;
        message.error({ key: "canvas-save", content: canvasError, duration: 0 });
        return () => message.destroy("canvas-save");
    }, [canvasError, message]);

    useEffect(() => {
        if (!isReady || !user) return;
        const token = useUserStore.getState().token;
        if (!token) return;
        fetchUserConfig(token).then(async (config) => {
            const syncEnabled = config.syncCapabilities?.userData === true;
            const { useAssetStore } = await import("@/stores/use-asset-store");
            if (token !== useUserStore.getState().token) return;
            void useAssetStore.getState().hydrateAccountAssets(token, syncEnabled);
        }).catch(() => { });
    }, [isReady, user]);

    return (
        <div className="flex h-dvh flex-col overflow-hidden bg-background text-foreground">
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row">
                {pathname !== "/" && !isCanvasEditor && <AppSidebar />}
                <div className="min-h-0 min-w-0 flex-1 overflow-hidden">
                    {isProtectedPage && (!isReady || !user) ? (
                        <div className="flex h-full items-center justify-center">
                            <div className="size-6 animate-spin rounded-full border-2 border-stone-200 border-t-stone-500 dark:border-stone-800 dark:border-t-stone-400" />
                        </div>
                    ) : children}
                </div>
            </div>
            <AppConfigModal />
        </div>
    );
}
