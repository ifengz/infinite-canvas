"use client";

import { useEffect, type CSSProperties, type ReactNode } from "react";
import { BetweenHorizontalStart, GalleryHorizontal, GalleryHorizontalEnd, ClipboardCopy, Copy, Download, FolderPlus, Layers, MessageSquare, Settings2, Sparkles, Trash2 } from "lucide-react";

import { canvasThemes } from "@/lib/canvas-theme";
import { useThemeStore } from "@/stores/use-theme-store";
import type { ContextMenuState } from "../types";
import type { CanvasExportFormat } from "../utils/canvas-image-data";
import { clampOverlayStart, useOverlaySize } from "../utils/canvas-overlay";
import type { VideoFramePosition } from "../utils/canvas-video-frame";

export type ImageMenuAction = CanvasExportFormat | "copy" | "save" | "asset" | "designer";

export function CanvasNodeContextMenu({ menu, canCaptureVideoFrame, onClose, onCaptureVideoFrame, onDuplicate, onCopyGenerationConfig, onReviewSkill, onDelete, onImageAction, layerCount }: {
    menu: ContextMenuState;
    canCaptureVideoFrame: boolean;
    onClose: () => void;
    onCaptureVideoFrame: (position: VideoFramePosition) => void;
    onDuplicate: () => void;
    onCopyGenerationConfig?: () => void;
    onReviewSkill?: () => void;
    onDelete: () => void;
    onImageAction?: (action: ImageMenuAction) => void;
    layerCount?: number;
}) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const { ref: menuRef, size: menuSize } = useOverlaySize<HTMLDivElement>(menu);
    const divider = <div className="my-1 border-t" style={{ borderColor: theme.toolbar.border }} />;

    useEffect(() => {
        const close = (event: PointerEvent) => {
            const target = event.target;
            if (target instanceof Element && target.closest(".ant-popover")) return;
            onClose();
        };
        const escape = (event: KeyboardEvent) => {
            if (event.key !== "Escape") return;
            event.stopImmediatePropagation();
            onClose();
        };
        window.addEventListener("keydown", escape, true);
        window.addEventListener("pointerdown", close);
        return () => {
            window.removeEventListener("keydown", escape, true);
            window.removeEventListener("pointerdown", close);
        };
    }, [onClose]);

    return (
        <div
            ref={menuRef}
            className="thin-scrollbar fixed z-[80] max-h-[calc(100dvh-16px)] w-48 max-w-[calc(100vw-16px)] overflow-y-auto rounded-xl border p-1 shadow-2xl"
            style={{ left: clampOverlayStart(menu.x, menuSize.width || 192, window.innerWidth), top: clampOverlayStart(menu.y, menuSize.height || 160, window.innerHeight), background: theme.toolbar.panel, borderColor: theme.toolbar.border, color: theme.node.text, "--menu-hover": theme.toolbar.itemHover } as CSSProperties}
            onPointerDown={(event) => event.stopPropagation()}
        >
            {onImageAction && <>
                <MenuButton icon={<ClipboardCopy />} label="复制图片" onClick={() => onImageAction("copy")} />
                <MenuButton icon={<Download />} label="保存图片" onClick={() => onImageAction("save")} />
                <div role="group" aria-label="导出图片" className="mx-1 my-1 grid grid-cols-3 gap-1">
                    {([["png", "PNG"], ["jpeg", "JPEG"], ["webp", "WebP"]] as const).map(([format, label]) => (
                        <button key={format} type="button" title={`导出 ${label}${format === "jpeg" ? "（白底）" : ""}`} className="rounded-md border py-1.5 text-xs hover:bg-[var(--menu-hover)]" style={{ borderColor: theme.toolbar.border }} onClick={() => onImageAction(format)}>
                            {label}
                        </button>
                    ))}
                </div>
                <MenuButton icon={<Layers />} label="Photoshop PSD" hint={`${layerCount || 1} 层`} onClick={() => onImageAction("psd")} />
                <MenuButton icon={<FolderPlus />} label={layerCount ? "原图存入素材库" : "存入素材库"} onClick={() => onImageAction("asset")} />
                {divider}
                <MenuButton icon={<MessageSquare />} label="交给AI设计师" onClick={() => onImageAction("designer")} />
            </>}
            {canCaptureVideoFrame ? (
                <>
                    <MenuButton icon={<BetweenHorizontalStart className="size-4" />} label="截取首帧" onClick={() => onCaptureVideoFrame("first")} />
                    <MenuButton icon={<GalleryHorizontalEnd className="size-4" />} label="截取尾帧" onClick={() => onCaptureVideoFrame("last")} />
                    <MenuButton icon={<GalleryHorizontal className="size-4" />} label="截取当前帧" onClick={() => onCaptureVideoFrame("current")} />
                    {divider}
                </>
            ) : null}
            {onReviewSkill && <MenuButton icon={<Sparkles className="size-4" />} label="提炼为 Skill" onClick={onReviewSkill} />}
            {onImageAction && divider}
            {menu.type === "node" ? <MenuButton icon={<Copy />} label="创建副本" onClick={onDuplicate} /> : null}
            {onCopyGenerationConfig ? <MenuButton icon={<Settings2 />} label="复制生成配置" onClick={onCopyGenerationConfig} /> : null}
            <MenuButton icon={<Trash2 className="size-4" />} label="删除" onClick={onDelete} danger />
        </div>
    );
}

function MenuButton({ icon, label, hint, onClick, danger = false }: { icon: ReactNode; label: string; hint?: ReactNode; onClick: () => void; danger?: boolean }) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];

    return (
        <button type="button" className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors hover:bg-[var(--menu-hover)] [&_svg]:size-4" style={{ color: danger ? "#f87171" : theme.node.text }} onClick={onClick}>
            {icon}
            <span>{label}</span>
            {hint && <span className="ml-auto text-[11px] opacity-60">{hint}</span>}
        </button>
    );
}
