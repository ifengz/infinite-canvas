"use client";

import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Settings2, X } from "lucide-react";
import { Button } from "antd";

import { ImageSettingsPanel, imageQualityLabel, imageSizeLabel } from "@/components/image-settings-panel";
import { isKIESeedreamLayerDecompositionModel } from "@/lib/kie-models";
import { useCreationTheme } from "@/stores/use-theme-store";
import type { AiConfig } from "@/stores/use-config-store";
import { controlPanelPosition } from "../utils/canvas-overlay";

type CanvasImageSettingsPopoverProps = {
    config: AiConfig;
    onConfigChange: (key: "quality" | "size" | "count", value: string) => void;
    toolbarScope?: string;
    onOpenChange?: (open: boolean) => void;
    buttonClassName?: string;
    placement?: "topLeft" | "bottomLeft";
    showSize?: boolean;
    showCount?: boolean;
    buttonIcon?: ReactNode;
};

export function CanvasImageSettingsPopover({ config, onConfigChange, onOpenChange, buttonClassName, placement = "topLeft", showSize = true, showCount = true, buttonIcon, toolbarScope }: CanvasImageSettingsPopoverProps) {
    const theme = useCreationTheme();
    const buttonRef = useRef<HTMLSpanElement>(null);
    const [open, setOpen] = useState(false);
    const quality = config.quality || "auto";
    const count = Math.max(1, Math.min(15, Math.floor(Math.abs(Number(config.count)) || 1)));
    const activeSize = config.size || "auto";
    const layerDecomposition = isKIESeedreamLayerDecompositionModel(config.model);
    const effectiveShowSize = showSize && !layerDecomposition;
    const effectiveShowCount = showCount && !layerDecomposition;
    const summary = [imageQualityLabel(quality), effectiveShowSize && (activeSize === "auto" ? "自动尺寸" : imageSizeLabel(activeSize)), effectiveShowCount && `${count} 张`].filter(Boolean).join(" · ");
    const updateOpen = (nextOpen: boolean) => {
        setOpen(nextOpen);
        onOpenChange?.(nextOpen);
    };

    return (
        <>
            <span ref={buttonRef} className={toolbarScope ? "inline-flex shrink-0" : "inline-flex min-w-0"}>
                {toolbarScope ? (
                    <button type="button" data-canvas-no-zoom aria-expanded={open} aria-label="生图设置" title={`${toolbarScope} · ${summary}`}
                        className="flex items-center gap-1.5 rounded-md px-2 py-1.5 text-[13px] hover:bg-current/5"
                        style={open ? { background: theme.toolbar.activeBg, color: theme.toolbar.activeText } : { color: theme.toolbar.item }}
                        onPointerDown={(event) => event.stopPropagation()} onMouseDown={(event) => event.stopPropagation()} onClick={() => updateOpen(!open)}>
                        <Settings2 className="size-4" />
                        <span className="hidden whitespace-nowrap tabular-nums @[800px]:inline">
                            生图设置
                            {effectiveShowSize && <> · 比例{activeSize === "auto" ? "自动" : imageSizeLabel(activeSize)}</>}
                            {effectiveShowCount && <> · 数量{count} 张</>}
                        </span>
                        <ChevronDown className={`hidden size-3 @[800px]:inline ${open ? "rotate-180" : ""}`} />
                    </button>
                ) : (
                    <Button size="small" type="text" aria-expanded={open} title={summary} className={buttonClassName || "!h-8 !max-w-[180px] !justify-start !rounded-full !px-2.5"} style={{ background: theme.node.fill, color: theme.node.text }} icon={buttonIcon || <Settings2 className="size-3.5" />} onClick={() => updateOpen(!open)}>
                        <span className="truncate">{summary}</span>
                    </Button>
                )}
            </span>
            {open && <CanvasControlPanel trigger={buttonRef} placement={placement} title={toolbarScope ? "生图设置" : "生图参数"} scope={toolbarScope} onClose={() => updateOpen(false)}>
                <ImageSettingsPanel compact config={config} onConfigChange={onConfigChange} theme={theme} className="space-y-3.5" showTitle={false} showSize={effectiveShowSize} showCount={effectiveShowCount} quickCount={4} />
            </CanvasControlPanel>}
        </>
    );
}

export function CanvasControlPanel({ trigger, placement, title, scope, onClose, children }: {
    trigger: RefObject<HTMLElement | null>;
    placement: "topLeft" | "bottomLeft";
    title: string;
    scope?: ReactNode;
    onClose: () => void;
    children: ReactNode;
}) {
    const theme = useCreationTheme();
    const panelRef = useRef<HTMLDivElement>(null);
    const [buttonRect, setButtonRect] = useState<DOMRect | null>(null);
    useLayoutEffect(() => {
        const button = trigger.current;
        if (!button) return;
        const syncPosition = (event?: Event) => {
            if (event?.target instanceof Node && panelRef.current?.contains(event.target)) return;
            setButtonRect(button.getBoundingClientRect());
        };
        syncPosition();
        const observer = new ResizeObserver(() => syncPosition());
        observer.observe(button);
        window.addEventListener("resize", syncPosition);
        window.addEventListener("scroll", syncPosition, true);
        return () => {
            observer.disconnect();
            window.removeEventListener("resize", syncPosition);
            window.removeEventListener("scroll", syncPosition, true);
        };
    }, [trigger]);

    useLayoutEffect(() => {
        const closeOnEscape = (event: KeyboardEvent) => {
            if (event.key !== "Escape") return;
            event.stopPropagation();
            onClose();
            const button = trigger.current;
            (button instanceof HTMLButtonElement ? button : button?.querySelector("button"))?.focus();
        };
        const closeOutside = (event: Event) => {
            const target = event.target;
            if (!(target instanceof Node) || trigger.current?.contains(target) || panelRef.current?.contains(target)) return;
            if (document.activeElement instanceof HTMLElement && panelRef.current?.contains(document.activeElement)) document.activeElement.blur();
            onClose();
        };
        window.addEventListener("pointerdown", closeOutside, true);
        window.addEventListener("focusin", closeOutside, true);
        window.addEventListener("keydown", closeOnEscape, true);
        return () => {
            window.removeEventListener("pointerdown", closeOutside, true);
            window.removeEventListener("focusin", closeOutside, true);
            window.removeEventListener("keydown", closeOnEscape, true);
        };
    }, [trigger, onClose]);

    const positioned = Boolean(buttonRect);
    useLayoutEffect(() => {
        if (positioned) panelRef.current?.focus({ preventScroll: true });
    }, [positioned]);

    if (!buttonRect) return null;
    const style = {
        position: "fixed",
        zIndex: 1300,
        ...controlPanelPosition(buttonRect, placement, window.innerWidth, window.innerHeight),
        background: theme.node.panel,
        borderColor: theme.toolbar.border,
        overflowY: "auto",
        color: theme.node.text,
    } as const;

    return createPortal(
        <div
            ref={panelRef}
            data-canvas-no-zoom
            role="dialog" aria-label={title} tabIndex={-1}
            className="thin-scrollbar overscroll-contain rounded-[12px] border p-4 text-[13px] shadow-lg outline-none motion-safe:animate-in motion-safe:fade-in motion-safe:duration-[120ms]"
            style={style}
            onKeyDown={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
            onMouseDown={(event) => event.stopPropagation()}
            onClick={(event) => event.stopPropagation()}
            onWheel={(event) => event.stopPropagation()}
        >
            <div className="mb-3 flex min-h-6 items-center gap-2">
                <strong className="mr-auto shrink-0 text-sm font-semibold">{title}</strong>
                <div className="min-w-0 text-xs" style={{ color: theme.node.muted }}>{scope}</div>
                <button type="button" title="关闭" aria-label={`关闭${title}`} className="grid size-6 shrink-0 place-items-center rounded-md hover:bg-current/5" onClick={onClose}><X className="size-4" /></button>
            </div>
            {children}
        </div>,
        document.body,
    );
}
