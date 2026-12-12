"use client";

import { Drawer } from "antd";
import { LoaderCircle } from "lucide-react";
import Link, { useLinkStatus } from "next/link";

import { navigationHref, navigationTools, type NavigationToolSlug } from "@/constant/navigation-tools";
import { cn } from "@/lib/utils";

type MobileNavDrawerProps = {
    open: boolean;
    activeToolSlug?: NavigationToolSlug;
    onClose: () => void;
};

export function ToolLinkLabel({ label }: { label: string }) {
    const { pending } = useLinkStatus();
    return (
        <span className="relative inline-flex items-center gap-2">
            {label}
            {pending && (
                <span role="status" className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-normal text-muted-foreground md:absolute md:left-1/2 md:top-full md:mt-1 md:-translate-x-1/2">
                    <LoaderCircle className="size-3 animate-spin" />正在打开
                </span>
            )}
        </span>
    );
}

export function MobileNavDrawer({ open, activeToolSlug, onClose }: MobileNavDrawerProps) {
    return (
        <Drawer title="导航" placement="left" size={280} open={open} onClose={onClose} className="md:hidden">
            <div className="space-y-1">
                {navigationTools.map((tool) => {
                    const Icon = tool.icon;
                    const active = tool.slug === activeToolSlug;
                    const Entry = tool.slug === "gallery" || tool.slug === "prompts" ? "a" : Link;
                    return (
                        <Entry
                            key={tool.slug}
                            href={navigationHref(tool.slug)}
                            onClick={Entry === "a" ? onClose : undefined}
                            className={cn(
                                "flex items-center gap-3 rounded-lg px-3 py-3 text-base transition",
                                active ? "bg-stone-100 font-medium text-stone-950 dark:bg-stone-800 dark:text-stone-100" : "text-stone-600 hover:bg-stone-100 hover:text-stone-950 dark:text-stone-300 dark:hover:bg-stone-800 dark:hover:text-stone-100",
                            )}
                        >
                            <Icon className="size-5" />
                            {Entry === "a" ? tool.label : <ToolLinkLabel label={tool.label} />}
                        </Entry>
                    );
                })}
            </div>
        </Drawer>
    );
}
