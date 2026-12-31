"use client";

import { Dropdown, Popover } from "antd";
import { ArrowLeft, Check, ChevronDown, Ellipsis, Home, LoaderCircle, Menu } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createContext, memo, useContext, useEffect, useState, useTransition, type ReactNode, type Ref } from "react";
import { createPortal } from "react-dom";

import { UserStatusActions } from "@/components/layout/user-status-actions";
import { navigationHref, navigationTools } from "@/constant/navigation-tools";

const pageTitles: Record<string, string> = {
    "/3d/modeling": "3D 建模",
    "/asset-library": "素材库",
    "/workflows": "创作工作流",
};

export const UserPageToolsContext = createContext<HTMLDivElement | null>(null);
export const UserPageToolsEndContext = createContext<HTMLDivElement | null>(null);

export function UserPageTools({ summary, layoutAction, children, end }: { summary: ReactNode; layoutAction?: ReactNode; children: ReactNode; end?: ReactNode }) {
    const host = useContext(UserPageToolsContext);
    const endHost = useContext(UserPageToolsEndContext);
    const [wide, setWide] = useState(false);
    const [open, setOpen] = useState(false);
    useEffect(() => {
        if (!host) return;
        const observer = new ResizeObserver(([entry]) => setWide(entry.contentRect.width >= 780));
        observer.observe(host);
        return () => observer.disconnect();
    }, [host]);
    if (!host) return null;

    const tools = wide ? (
        <>
            <div className="ml-2 flex min-w-0 items-center gap-2 border-l border-border pl-4 text-xs text-muted-foreground">{summary}</div>
            <div className="ml-auto flex shrink-0 items-center gap-1">{children}</div>
        </>
    ) : (
        <Popover trigger="click" placement="bottom" open={open} onOpenChange={setOpen} destroyOnHidden content={
            <div className="w-60 max-w-[75vw] space-y-3">
                <div className="flex items-center gap-2 text-xs text-muted-foreground">{summary}</div>
                <div className="flex flex-wrap items-center gap-2" onClick={(event) => {
                    if (event.target instanceof Element && event.target.closest("button")) setOpen(false);
                }}>{children}</div>
            </div>
        }>
            <button type="button" aria-label="更多工具" title="更多工具" aria-expanded={open} className="ml-auto grid size-8 shrink-0 place-items-center rounded-lg hover:bg-muted">
                <Ellipsis className="size-5" />
            </button>
        </Popover>
    );
    return <>{createPortal(<>{layoutAction}{tools}</>, host)}{end && endHost ? createPortal(end, endHost) : null}</>;
}

export const UserPageHeader = memo(function UserPageHeader({ pathname, toolsRef, toolsEndRef }: { pathname: string; toolsRef?: Ref<HTMLDivElement>; toolsEndRef?: Ref<HTMLDivElement> }) {
    const router = useRouter();
    const [pending, startTransition] = useTransition();
    const current = navigationTools.find(({ slug }) => navigationHref(slug) === pathname);
    const title = current?.label ?? pageTitles[pathname];
    const items = navigationTools.map(({ slug, label, icon: Icon }) => ({
        key: navigationHref(slug),
        icon: <Icon className="size-4" />,
        label: <span className="flex min-w-28 items-center justify-between">{label}{slug === current?.slug && <Check className="size-3.5" />}</span>,
    }));

    return (
        <header className={`flex shrink-0 items-center gap-1 whitespace-nowrap px-2 ${toolsRef ? "h-16 @min-[500px]/main:px-4" : "h-14 border-b border-border bg-background sm:px-5"}`}>
            {toolsRef ? (
                <div className="flex shrink-0 items-center gap-1 @min-[500px]/main:gap-3">
                    <Dropdown trigger={["click"]} placement="bottomLeft" menu={{
                        items: [{ key: "/", icon: <Home className="size-4" />, label: "主页" }, { type: "divider" }, ...items],
                        onClick: ({ key }) => startTransition(() => router.push(key)),
                    }}>
                        <button type="button" aria-label="打开工作台菜单" title="打开工作台菜单" aria-haspopup="menu" aria-busy={pending} className="grid size-7 place-items-center rounded-full transition hover:bg-current/5 @min-[500px]/main:size-9">
                            {pending ? <LoaderCircle className="size-5 animate-spin" /> : <Menu className="size-5" />}
                        </button>
                    </Dropdown>
                    <span className="text-base font-semibold @min-[500px]/main:text-lg">{title}</span>
                </div>
            ) : (
                <Link href="/" aria-label="返回首页" title="返回首页" className="inline-flex h-9 min-w-9 items-center justify-center gap-2 rounded-lg px-2 text-sm !text-muted-foreground transition-colors hover:bg-muted hover:!text-foreground">
                    <ArrowLeft className="size-[18px]" />
                    {!title && "返回首页"}
                </Link>
            )}
            {title && !toolsRef && (
                <Dropdown trigger={["click"]} placement="bottomLeft" menu={{ items, onClick: ({ key }) => startTransition(() => router.push(key)) }}>
                    <button type="button" aria-label={`切换页面，当前：${title}`} aria-haspopup="menu" aria-busy={pending} className="inline-flex h-9 items-center gap-1.5 rounded-lg px-2 text-base font-semibold transition-colors hover:bg-muted">
                        {title}
                        {pending ? <LoaderCircle className="size-4 animate-spin" /> : <ChevronDown className="size-4 text-muted-foreground" />}
                    </button>
                </Dropdown>
            )}
            {title && <>
                <div ref={toolsRef} className="flex min-w-0 flex-1 items-center gap-1 not-empty:mr-1 not-empty:border-r not-empty:border-border not-empty:pr-1 sm:not-empty:mr-2 sm:not-empty:pr-3" />
                <UserStatusActions variant={toolsRef ? "canvas" : "default"} showVersionAndGitHub={false} />
                {toolsEndRef && <div ref={toolsEndRef} className="flex shrink-0 items-center" />}
            </>}
        </header>
    );
});
