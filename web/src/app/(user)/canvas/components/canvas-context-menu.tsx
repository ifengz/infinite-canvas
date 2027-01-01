"use client";

import { useEffect, type CSSProperties, type ReactNode } from "react";
import { BetweenHorizontalStart, Clapperboard, Focus, GalleryHorizontal, GalleryHorizontalEnd, GalleryVerticalEnd, ClipboardCopy, ClipboardPaste, Copy, Download, FolderPlus, Grid2X2, Images, Layers, Maximize, MessageSquare, Plus, RotateCcw, Scan, Scissors, Settings2, Sparkles, Trash2, Upload, Video } from "lucide-react";

import { canvasThemes } from "@/lib/canvas-theme";
import { useThemeStore } from "@/stores/use-theme-store";
import type { ContextMenuState } from "../types";
import type { CanvasExportFormat } from "../utils/canvas-image-data";
import { clampOverlayStart, useOverlaySize } from "../utils/canvas-overlay";
import type { VideoFramePosition } from "../utils/canvas-video-frame";

export type ImageMenuAction = CanvasExportFormat | "copy" | "save" | "asset" | "designer";

export type CanvasMenuAction = "create" | "upload" | "library" | "paste" | "pasteNodes" | "selectAll" | "fit" | "reset";

export function CanvasNodeContextMenu({ menu, canCaptureVideoFrame, onClose, onCaptureVideoFrame, onContinueVideo, onCompare, onVideoSequence, onBatchImageVideo, onBatchVideoRetry, onTrimVideo, onDuplicate, onCopyGenerationConfig, onReviewSkill, onDelete, onImageAction, layerCount, onCanvasAction, hasCopiedNodes, onArrange, onCollage, onToggleSoloGroup, soloGroupActive }: {
    menu: ContextMenuState;
    onCanvasAction: (action: CanvasMenuAction) => void;
    hasCopiedNodes: boolean;
    onArrange?: (mode: "row" | "column" | "grid") => void;
    onToggleSoloGroup?: () => void;
    soloGroupActive?: boolean;
    onCollage?: () => void;
    onCompare?: () => void;
    onVideoSequence?: () => void;
    onBatchImageVideo?: () => void;
    onBatchVideoRetry?: () => void;
    onTrimVideo?: () => void;
    onContinueVideo: (position: "current" | "last") => void;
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
            {menu.type === "canvas" ? <>
                <MenuButton icon={<Plus />} label="添加节点" onClick={() => onCanvasAction("create")} />
                <MenuButton icon={<Upload />} label="上传" onClick={() => onCanvasAction("upload")} />
                <MenuButton icon={<Images />} label="从素材库选择" onClick={() => onCanvasAction("library")} />
                {divider}
                {hasCopiedNodes && <MenuButton icon={<Copy />} label="粘贴画布节点" onClick={() => onCanvasAction("pasteNodes")} />}
                <MenuButton icon={<ClipboardPaste />} label="粘贴" hint="Ctrl+V" onClick={() => onCanvasAction("paste")} />
                <MenuButton icon={<Scan />} label="全选" hint="Ctrl+A" onClick={() => onCanvasAction("selectAll")} />
                {divider}
                <MenuButton icon={<Maximize />} label="查看全部节点" hint="Shift+1" onClick={() => onCanvasAction("fit")} />
                <MenuButton icon={<RotateCcw />} label="重置视图" hint="100%" onClick={() => onCanvasAction("reset")} />
            </> : onArrange ? <>
                <MenuButton icon={<GalleryHorizontal />} label="排成一行" onClick={() => onArrange("row")} />
                <MenuButton icon={<GalleryVerticalEnd />} label="排成一列" onClick={() => onArrange("column")} />
                <MenuButton icon={<Grid2X2 />} label="网格排列" onClick={() => onArrange("grid")} />
                {onCollage && <MenuButton icon={<Images />} label="多图拼接" hint="2000 × 2000" onClick={onCollage} />}
                {onCompare && <MenuButton icon={<Images />} label="图片对比" onClick={onCompare} />}
                {onBatchImageVideo && <MenuButton icon={<Video />} label="批量图生视频" onClick={onBatchImageVideo} />}
                {onBatchVideoRetry && <MenuButton icon={<Video />} label="批量重拍镜头" onClick={onBatchVideoRetry} />}
                {onVideoSequence && <MenuButton icon={<Clapperboard />} label="视频分镜" hint="连续播放" onClick={onVideoSequence} />}
                {divider}
                <MenuButton icon={<Trash2 />} label="删除所选节点" onClick={onDelete} danger />
            </> : <>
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
                    {onTrimVideo && <MenuButton icon={<Scissors />} label="裁剪片段" onClick={onTrimVideo} />}
                    <MenuButton icon={<BetweenHorizontalStart className="size-4" />} label="截取首帧" onClick={() => onCaptureVideoFrame("first")} />
                    <MenuButton icon={<GalleryHorizontalEnd className="size-4" />} label="截取尾帧" onClick={() => onCaptureVideoFrame("last")} />
                    <MenuButton icon={<GalleryHorizontal className="size-4" />} label="截取当前帧" onClick={() => onCaptureVideoFrame("current")} />
                    <MenuButton icon={<GalleryHorizontal className="size-4" />} label="从当前帧续拍" onClick={() => onContinueVideo("current")} />
                    <MenuButton icon={<GalleryHorizontalEnd className="size-4" />} label="从尾帧续拍" onClick={() => onContinueVideo("last")} />
                    {divider}
                </>
            ) : null}
            {onReviewSkill && <MenuButton icon={<Sparkles className="size-4" />} label="提炼为 Skill" onClick={onReviewSkill} />}
            {onImageAction && divider}
            {menu.type === "node" ? <MenuButton icon={<Copy />} label="创建副本" onClick={onDuplicate} /> : null}
            {onToggleSoloGroup ? <MenuButton icon={<Focus />} label={soloGroupActive ? "退出单独查看" : "单独查看此组"} onClick={onToggleSoloGroup} /> : null}
            {onCopyGenerationConfig ? <MenuButton icon={<Settings2 />} label="复制生成配置" onClick={onCopyGenerationConfig} /> : null}
            <MenuButton icon={<Trash2 className="size-4" />} label="删除" onClick={onDelete} danger />
            </>}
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
