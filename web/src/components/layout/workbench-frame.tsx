"use client";

import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { AssetPickerModal, type InsertAssetPayload } from "@/app/(user)/canvas/components/asset-picker-modal";
import { CanvasAssetsTab, CanvasPromptsTab, CreationSidePanel } from "@/app/(user)/canvas/components/canvas-side-panel";
import { PromptSelectDialog } from "@/components/prompts/prompt-select-dialog";
import { useCreationTheme } from "@/stores/use-theme-store";
import { useUserStore } from "@/stores/use-user-store";
import { UserPageHeader, UserPageToolsContext, UserPageToolsEndContext } from "./user-page-header";

export type WorkbenchPicker = "assets" | "prompts" | "works" | null;

type Props = {
    picker: WorkbenchPicker;
    onPickerChange: (picker: WorkbenchPicker) => void;
    onInsertAsset: (payload: InsertAssetPayload) => void;
    onSelectPrompt: (prompt: string) => void;
    works?: { id: string; title: string; detail: string; onOpen: () => void }[];
    children: ReactNode;
};

export function WorkbenchFrame({ picker, onPickerChange, onInsertAsset, onSelectPrompt, works, children }: Props) {
    const pathname = usePathname();
    const theme = useCreationTheme();
    const userId = useUserStore((state) => state.user?.id);
    const [toolsHost, setToolsHost] = useState<HTMLDivElement | null>(null);
    const [toolsEndHost, setToolsEndHost] = useState<HTMLDivElement | null>(null);
    const [desktop, setDesktop] = useState(() => typeof window !== "undefined" && window.matchMedia("(min-width: 640px)").matches);
    const [pinned, setPinned] = useState(false);
    const [width, setWidth] = useState(280);
    const close = useCallback(() => {
        setPinned(false);
        onPickerChange(null);
    }, [onPickerChange]);

    useEffect(() => {
        const screen = window.matchMedia("(min-width: 640px)");
        const sync = () => {
            setDesktop(screen.matches);
            if (!screen.matches) close();
        };
        sync();
        screen.addEventListener("change", sync);
        return () => screen.removeEventListener("change", sync);
    }, [close]);

    return (
        <div className="flex h-full overflow-hidden text-foreground" style={{ background: theme.canvas.background }}>
            {desktop ? (
                <CreationSidePanel workbench hideWorks={!works} tab={picker ?? "assets"} open={picker !== null} pinned={pinned} onPin={setPinned} width={width} onWidthChange={setWidth} onClose={close}
                    onSelect={(key) => { if (key !== "canvas" && key !== "inspiration") onPickerChange(key); }}>
                    <div className="min-h-0 flex-1">
                        {picker === "assets" && <CanvasAssetsTab theme={theme} onPick={(payload) => { onInsertAsset(payload); if (!pinned) close(); }} />}
                        {picker === "prompts" && userId && <CanvasPromptsTab key={userId} userId={userId} theme={theme} onPick={(prompt) => { onSelectPrompt(prompt); if (!pinned) close(); }} />}
                        {picker === "works" && works && <div className="thin-scrollbar h-full overflow-y-auto px-2 pb-3">
                            {works.length ? works.map((work) => (
                                <button key={work.id} type="button" title="复用生成参数" className="flex w-full flex-col gap-1 rounded-md px-2 py-2 text-left hover:bg-current/5" onClick={() => { work.onOpen(); if (!pinned) close(); }}>
                                    <span className="w-full truncate text-sm">{work.title}</span>
                                    <span className="text-xs text-muted-foreground">{work.detail}</span>
                                </button>
                            )) : <div className="pt-16 text-center text-sm text-muted-foreground">暂无作品</div>}
                        </div>}
                    </div>
                </CreationSidePanel>
            ) : <>
                <AssetPickerModal open={picker === "assets"} defaultTab="my-assets" onInsert={(payload) => { onInsertAsset(payload); close(); }} onClose={close} />
                <PromptSelectDialog open={picker === "prompts"} onOpenChange={(open) => onPickerChange(open ? "prompts" : null)} onSelect={onSelectPrompt} />
            </>}
            <div className="@container/main flex min-w-0 flex-1 flex-col">
                <UserPageHeader pathname={pathname} toolsRef={setToolsHost} toolsEndRef={setToolsEndHost} />
                <UserPageToolsContext.Provider value={toolsHost}>
                    <UserPageToolsEndContext.Provider value={toolsEndHost}>{children}</UserPageToolsEndContext.Provider>
                </UserPageToolsContext.Provider>
            </div>
        </div>
    );
}
