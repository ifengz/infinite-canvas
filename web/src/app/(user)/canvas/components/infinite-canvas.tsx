"use client";

import React, { forwardRef, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { theme as antdTheme } from "antd";

import { canvasThemes, DEFAULT_CANVAS_BACKGROUND, type CanvasBackgroundMode } from "@/lib/canvas-theme";
import { useThemeStore } from "@/stores/use-theme-store";
import { useCanvasStageStore, useCompactViewport } from "../stores/use-canvas-stage-store";
import { isTrackpadPanWheel, stepViewportZoom, wheelDeltaPixels } from "../utils/canvas-viewport";
import type { ViewportTransform } from "../types";

type InfiniteCanvasProps = {
    containerRef: React.RefObject<HTMLDivElement | null>;
    tool: "select" | "pan";
    backgroundMode?: CanvasBackgroundMode;
    onCanvasMouseDown?: (event: React.PointerEvent<HTMLDivElement>) => void;
    onCanvasDeselect?: () => void;
    onCanvasDoubleClick?: (event: React.MouseEvent<HTMLDivElement>) => void;
    onContextMenu?: (event: React.MouseEvent) => void;
    onDrop?: (event: React.DragEvent<HTMLDivElement>) => void;
    children: React.ReactNode;
};

// 平移用滚动位置实现：滚动范围从 0 起算，世界原点挪到滚动区域内。原点固定不动，缩放只改世界层的 scale。
const SCROLL_SIZE = 16_000_000;
const WORLD_ORIGIN = 1_536_000;

export function InfiniteCanvas({ containerRef, tool, backgroundMode = DEFAULT_CANVAS_BACKGROUND, onCanvasMouseDown, onCanvasDeselect, onCanvasDoubleClick, onContextMenu, onDrop, children }: InfiniteCanvasProps) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const panState = useRef({
        isPanning: false,
        startX: 0,
        startY: 0,
        initialX: 0,
        initialY: 0,
        hasMoved: false,
        startedOnBackground: false,
    });
    const frameRef = useRef<number | null>(null);
    const nextViewportRef = useRef<ViewportTransform | null>(null);
    const zoomTargetRef = useRef<ViewportTransform | null>(null);
    const zoomFrameRef = useRef<number | null>(null);
    const lastZoomViewportRef = useRef<ViewportTransform | null>(null);
    const scrollRef = useRef<HTMLDivElement>(null);

    const cancelZoomAnimation = useCallback(() => {
        zoomTargetRef.current = null;
        if (zoomFrameRef.current !== null) {
            cancelAnimationFrame(zoomFrameRef.current);
            zoomFrameRef.current = null;
        }
    }, []);
    // 平移、拖动、框选、调整大小期间用一层透明遮罩接住指针：指针下面换一个节点不该触发悬停（每次都整页重渲染）。
    const gesture = useCanvasStageStore((state) => state.panning || state.selectionBox !== null || state.resizePreview !== null || Object.keys(state.dragPositions).length > 0);

    // 平移只改滚动位置：滚动偏移由合成器直接接管，主线程不用重算合成层（改 transform 的话那一重的开销和节点数成正比）。
    // 浏览器把滚动位置取整到整像素，所以视口的 x、y 实际落在整像素上。
    const syncScroll = useCallback((viewport: ViewportTransform) => {
        const scroller = scrollRef.current;
        if (!scroller) return;
        const left = WORLD_ORIGIN - viewport.x;
        const top = WORLD_ORIGIN - viewport.y;
        if (scroller.scrollLeft !== left) scroller.scrollLeft = left;
        if (scroller.scrollTop !== top) scroller.scrollTop = top;
    }, []);

    useLayoutEffect(() => {
        syncScroll(useCanvasStageStore.getState().viewport);
        return useCanvasStageStore.subscribe((state, previous) => {
            if (state.viewport === previous.viewport) return;
            syncScroll(state.viewport);
            // 重置视图、聚焦补间、拖拽平移等外部写入直接生效，不被未播完的缩放动画拉回去。
            if (state.viewport !== lastZoomViewportRef.current) cancelZoomAnimation();
        });
    }, [syncScroll, cancelZoomAnimation]);
    const [isSpacePressed, setIsSpacePressed] = useState(false);
    const [fileDrag, setFileDrag] = useState(false);
    const isPanning = useCanvasStageStore((state) => state.panning);

    useEffect(
        () => () => {
            if (frameRef.current) cancelAnimationFrame(frameRef.current);
            cancelZoomAnimation();
        },
        [cancelZoomAnimation],
    );

    useEffect(() => {
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.code !== "Space") return;
            const target = event.target instanceof Element ? event.target : null;
            if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLSelectElement || target?.closest("[contenteditable='true']")) return;
            event.preventDefault();
            setIsSpacePressed(true);
        };

        const handleKeyUp = (event: KeyboardEvent) => {
            if (event.code === "Space") {
                const target = event.target instanceof Element ? event.target : null;
                if (!(event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLSelectElement || target?.closest("[contenteditable='true']"))) event.preventDefault();
                setIsSpacePressed(false);
            }
        };

        const handleBlur = () => {
            setIsSpacePressed(false);
            panState.current.isPanning = false;
            useCanvasStageStore.getState().setPanning(false);
            document.body.style.cursor = "";
        };

        window.addEventListener("keydown", handleKeyDown);
        window.addEventListener("keyup", handleKeyUp);
        window.addEventListener("blur", handleBlur);
        return () => {
            window.removeEventListener("keydown", handleKeyDown);
            window.removeEventListener("keyup", handleKeyUp);
            window.removeEventListener("blur", handleBlur);
        };
    }, []);

    const handleWheel = useCallback(
        (event: React.WheelEvent<HTMLDivElement> | WheelEvent) => {
            const target = event.target instanceof Element ? event.target : null;
            if (event instanceof WheelEvent) {
                if (!event.ctrlKey || !containerRef.current?.contains(target)) return;
                event.preventDefault();
                event.stopPropagation();
            } else if (target?.closest("[data-canvas-no-zoom],.ant-modal,.ant-popover,.ant-dropdown,.ant-select-dropdown,.ant-picker-dropdown")) return;

            const stage = useCanvasStageStore.getState();
            const viewport = stage.viewport;
            const rect = containerRef.current?.getBoundingClientRect();
            if (!rect) return;

            if (isTrackpadPanWheel(event)) {
                cancelZoomAnimation();
                stage.setViewport({ ...viewport, x: viewport.x - event.deltaX, y: viewport.y - event.deltaY });
                return;
            }

            // 滚轮连滚时累乘到目标倍率，屏幕上的倍率由 rAF 逐帧逼近，鼠标下的世界坐标保持不动。
            const base = zoomTargetRef.current ?? viewport;
            const delta = wheelDeltaPixels(event.deltaY, event.deltaMode);
            const newScale = Math.min(Math.max(base.k * (event.ctrlKey ? Math.exp(-delta * 0.0018) : Math.pow(1.1, -delta / 100)), 0.05), 5);
            const mouseX = event.clientX - rect.left;
            const mouseY = event.clientY - rect.top;
            const worldX = (mouseX - base.x) / base.k;
            const worldY = (mouseY - base.y) / base.k;
            zoomTargetRef.current = { x: mouseX - worldX * newScale, y: mouseY - worldY * newScale, k: newScale };
            if (zoomFrameRef.current !== null) return;

            const step = () => {
                const target = zoomTargetRef.current;
                if (!target) {
                    zoomFrameRef.current = null;
                    return;
                }
                const next = stepViewportZoom(useCanvasStageStore.getState().viewport, target);
                lastZoomViewportRef.current = next ?? target;
                useCanvasStageStore.getState().setViewport(lastZoomViewportRef.current);
                if (!next) {
                    zoomTargetRef.current = null;
                    zoomFrameRef.current = null;
                } else {
                    zoomFrameRef.current = requestAnimationFrame(step);
                }
            };
            zoomFrameRef.current = requestAnimationFrame(step);
        },
        [containerRef, cancelZoomAnimation],
    );

    const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
        const target = event.target instanceof Element ? event.target : null;
        const temporaryTool = isSpacePressed;
        const activeTool = temporaryTool ? (tool === "select" ? "pan" : "select") : tool;
        const shouldPan = event.button === 1 || (event.button === 0 && activeTool === "pan");
        if (activeTool === "pan" && (!target || !event.currentTarget.contains(target))) return;
        if (target?.closest("[data-canvas-no-zoom]") && activeTool !== "pan") return;
        if (target?.closest("[data-connection-create-menu]")) return;
        const isBackgroundClick = !target?.closest("[data-node-id],[data-connection-id]");
        if (event.button === 0 && isBackgroundClick && document.activeElement instanceof HTMLElement && (document.activeElement.isContentEditable || document.activeElement instanceof HTMLMediaElement)) document.activeElement.blur();

        if (shouldPan) {
            cancelZoomAnimation();
            event.preventDefault();
            if (activeTool === "pan") event.stopPropagation();
            event.currentTarget.setPointerCapture(event.pointerId);
            const viewport = useCanvasStageStore.getState().viewport;
            panState.current = {
                isPanning: true,
                startX: event.clientX,
                startY: event.clientY,
                initialX: viewport.x,
                initialY: viewport.y,
                hasMoved: false,
                startedOnBackground: isBackgroundClick,
            };
            useCanvasStageStore.getState().setPanning(true);
            document.body.style.cursor = "grabbing";
            return;
        }

        if (event.button === 0 && isBackgroundClick) {
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
            onCanvasMouseDown?.(event);
        }
    };

    const handleDoubleClick = (event: React.MouseEvent<HTMLDivElement>) => {
        const target = event.target instanceof Element ? event.target : null;
        if (target?.closest("[data-canvas-no-zoom],[data-node-id],[data-connection-id],[data-connection-create-menu]")) return;
        onCanvasDoubleClick?.(event);
    };

    useEffect(() => {
        const handlePointerMove = (event: PointerEvent) => {
            if (!panState.current.isPanning) return;
            if (event.buttons === 0) {
                panState.current.isPanning = false;
                useCanvasStageStore.getState().setPanning(false);
                document.body.style.cursor = "";
                return;
            }
            const dx = event.clientX - panState.current.startX;
            const dy = event.clientY - panState.current.startY;
            if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
                panState.current.hasMoved = true;
            }

            nextViewportRef.current = {
                x: panState.current.initialX + dx,
                y: panState.current.initialY + dy,
                k: useCanvasStageStore.getState().viewport.k,
            };
            if (frameRef.current) return;
            frameRef.current = requestAnimationFrame(() => {
                frameRef.current = null;
                const next = nextViewportRef.current;
                if (next) useCanvasStageStore.getState().setViewport(next);
            });
        };

        // 自己写滚动位置也会触发 scroll 事件：位置和 store 对得上就跳过，对不上说明是浏览器发起的滚动。
        const handleScroll = () => {
            const scroller = scrollRef.current;
            const viewport = useCanvasStageStore.getState().viewport;
            if (!scroller) return;
            const x = WORLD_ORIGIN - scroller.scrollLeft;
            const y = WORLD_ORIGIN - scroller.scrollTop;
            if (Math.abs(x - viewport.x) > 1 || Math.abs(y - viewport.y) > 1) useCanvasStageStore.getState().setViewport({ x, y, k: viewport.k });
        };

        const handlePointerUp = () => {
            if (!panState.current.isPanning) return;
            if (frameRef.current !== null) {
                cancelAnimationFrame(frameRef.current);
                frameRef.current = null;
                if (nextViewportRef.current) useCanvasStageStore.getState().setViewport(nextViewportRef.current);
            }

            if (!panState.current.hasMoved && panState.current.startedOnBackground) {
                onCanvasDeselect?.();
            }
            panState.current.isPanning = false;
            useCanvasStageStore.getState().setPanning(false);
            document.body.style.cursor = "";
        };

        window.addEventListener("pointermove", handlePointerMove);
        window.addEventListener("pointerup", handlePointerUp);
        window.addEventListener("pointercancel", handlePointerUp);
        scrollRef.current?.addEventListener("scroll", handleScroll);
        return () => {
            window.removeEventListener("pointermove", handlePointerMove);
            window.removeEventListener("pointerup", handlePointerUp);
            window.removeEventListener("pointercancel", handlePointerUp);
            scrollRef.current?.removeEventListener("scroll", handleScroll);
            document.body.style.cursor = "";
        };
    }, [onCanvasDeselect]);

    // 滚动容器必须“用户可滚动”才能走合成器滚动（见 CanvasScroller），代价是点过画布之后方向键、翻页键会原生滚动它。在这里挡掉，画布的键盘行为和以前一样。
    useEffect(() => {
        let pointerInCanvas = false;
        const trackPointer = (event: PointerEvent) => {
            pointerInCanvas = Boolean(containerRef.current?.contains(event.target as Node | null));
        };
        const keepCanvasScrollKeys = (event: KeyboardEvent) => {
            const target = event.target;
            if (!CANVAS_SCROLL_KEYS.has(event.key) || !(target instanceof HTMLElement) || target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target.isContentEditable) return;
            const inCanvas = Boolean(containerRef.current?.contains(target)) || ((target === document.body || target === document.documentElement) && pointerInCanvas);
            if (inCanvas) event.preventDefault();
        };

        document.addEventListener("pointerdown", trackPointer, true);
        window.addEventListener("keydown", keepCanvasScrollKeys, true);
        return () => {
            document.removeEventListener("pointerdown", trackPointer, true);
            window.removeEventListener("keydown", keepCanvasScrollKeys, true);
        };
    }, []);

    useEffect(() => {
        const container = containerRef.current;
        if (!container) return;

        const preventWheelScroll = (event: WheelEvent) => {
            const target = event.target instanceof Element ? event.target : null;
            if (target?.closest("[data-canvas-no-zoom],.ant-modal,.ant-popover,.ant-dropdown,.ant-select-dropdown,.ant-picker-dropdown")) return;
            event.preventDefault();
        };
        container.addEventListener("wheel", preventWheelScroll, { passive: false });
        document.addEventListener("wheel", handleWheel, { capture: true, passive: false });
        return () => {
            container.removeEventListener("wheel", preventWheelScroll);
            document.removeEventListener("wheel", handleWheel, true);
        };
    }, [containerRef, handleWheel]);

    const temporaryTool = isSpacePressed;
    const activeTool = temporaryTool ? (tool === "select" ? "pan" : "select") : tool;
    const cursor = isPanning ? "grabbing" : activeTool === "pan" ? "grab" : undefined;

    return (
        // tabIndex=-1：点画布时焦点落在这个容器上（它自己不可滚动）。否则焦点在 body 上，浏览器会让方向键去滚动下面的滚动容器。
        <div
            ref={containerRef}
            tabIndex={-1}
            className={`relative h-full w-full select-none overflow-hidden ${activeTool === "pan" ? "[&_*]:!cursor-[inherit]" : ""}`}
            style={{ background: theme.canvas.background, cursor }}
            onPointerDown={activeTool === "pan" ? undefined : handlePointerDown}
            onPointerDownCapture={activeTool === "pan" ? handlePointerDown : undefined}
            onDoubleClick={handleDoubleClick}
            onWheel={handleWheel}
            onContextMenu={onContextMenu}
            onDragOver={event => {
                event.preventDefault();
                if (!fileDrag && event.dataTransfer.types.includes("Files")) setFileDrag(true);
            }}
            onDragLeave={event => {
                if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) setFileDrag(false);
            }}
            onDrop={event => {
                setFileDrag(false);
                onDrop?.(event);
            }}
        >
            <CanvasScroller ref={scrollRef} mode={backgroundMode}>
                <CanvasWorld>{children}</CanvasWorld>
            </CanvasScroller>
            {fileDrag && <div className="pointer-events-none absolute inset-4 z-[80] flex items-center justify-center rounded-xl border-2 border-dashed" style={{ borderColor: theme.node.activeStroke }}>
                <span role="status" className="rounded-lg px-4 py-2 text-sm" style={{ background: theme.node.panel, color: theme.node.text }}>松开以导入图片、视频或音频</span>
            </div>}
            {gesture ? <div data-canvas-gesture-shield="" className="absolute inset-0 z-[80]" /> : null}
            <CanvasAlignmentGuides />
        </div>
    );
}

/** 世界层自己订阅视口：平移缩放不经过页面渲染树，节点不参与，只有网格、悬停工具栏、小地图视口框等少数订阅者跟着更新。 */
function CanvasWorld({ children }: { children: React.ReactNode }) {
    const scale = useCanvasStageStore((state) => state.viewport.k);
    const compact = useCompactViewport();
    const { node } = canvasThemes[useThemeStore((state) => state.theme)];
    return (
        // 平移不经过这一层（见 CanvasScroller），它只管缩放。缩放倍数的倒数也不放在这里：自定义属性会继承给全部节点，每缩放一格都要重算整棵子树的样式。
        // 手势期间也不用在这里切换节点的 pointer-events：那会让整棵子树重算样式（开销和节点数成正比），悬停由上面的透明遮罩挡住。
        <div data-canvas-world="" data-compact={compact} className="absolute origin-top-left will-change-transform" style={{ left: WORLD_ORIGIN, top: WORLD_ORIGIN, transform: `scale(${scale})` }}>
            <style>{`[data-canvas-world] { --canvas-image-border: ${node.faint}; }
            [data-canvas-world] > [data-inline-text] {
                background: ${node.fill};
                border-color: ${node.stroke};
                color: ${node.text};
                --canvas-text-placeholder: ${node.placeholder};
            }
            [data-canvas-world][data-compact="false"] > [data-idle-title]::before {
                content: attr(data-idle-title);
                color: ${node.text};
                position: absolute;
                left: 10px;
                top: -30px;
                max-width: calc(100% - 20px);
                overflow: hidden;
                text-overflow: ellipsis;
                white-space: nowrap;
                font: 500 12px/22px system-ui, sans-serif;
                opacity: .75;
            }`}</style>
            {children}
        </div>
    );
}

/**
 * 平移用滚动实现：视口的 x、y 对应滚动位置（见 InfiniteCanvas 的 syncScroll）。
 * 容器必须是“用户可滚动”的（overflow: auto）：浏览器只给这种容器走合成器滚动，overflow: hidden 的滚动在主线程完成，每帧都要重画并重算合成层。
 * 滚动条隐藏、触摸和方向键的原生滚动都挡掉，画布上的滚轮仍然由 InfiniteCanvas 处理成缩放。
 * 网格画在滚动容器自己的背景上（background-attachment: local），随内容一起滚；缩放才换格子尺寸，
 * 同时用 background-position 把格子挪回世界坐标的整线上（世界原点不在滚动区域的 0 点）。
 */
const CANVAS_SCROLL_KEYS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "PageUp", "PageDown", "Home", "End"]);

const CanvasScroller = forwardRef<HTMLDivElement, { mode: CanvasBackgroundMode; children: React.ReactNode }>(function CanvasScroller({ mode, children }, ref) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const scale = useCanvasStageStore((state) => state.viewport.k);
    const gridSize = 48 * scale;
    const dotSize = scale < 0.12 ? 0.8 : 1.15;
    const backgroundImage =
        mode === "blank"
            ? undefined
            : mode === "dots"
              ? `radial-gradient(circle, color-mix(in srgb, ${theme.canvas.dot} 40%, transparent) ${dotSize}px, transparent ${dotSize + 0.2}px)`
              : `linear-gradient(color-mix(in srgb, ${theme.canvas.line} 65%, transparent) 1px, transparent 1px), linear-gradient(90deg, color-mix(in srgb, ${theme.canvas.line} 65%, transparent) 1px, transparent 1px)`;
    const gridOffset = `${WORLD_ORIGIN % gridSize}px`;

    return (
        <div
            ref={ref}
            className="absolute inset-0 cursor-auto overflow-auto hide-scrollbar"
            style={{ overflowAnchor: "none", scrollbarWidth: "none", touchAction: "none", backgroundImage, backgroundSize: `${gridSize}px ${gridSize}px`, backgroundPosition: backgroundImage ? `${gridOffset} ${gridOffset}` : undefined, backgroundAttachment: backgroundImage ? "local" : undefined }}
        >
            <div className="relative" style={{ width: SCROLL_SIZE, height: SCROLL_SIZE }}>
                {children}
            </div>
        </div>
    );
});

function CanvasAlignmentGuides() {
    const verticalRef = useRef<HTMLDivElement>(null);
    const horizontalRef = useRef<HTMLDivElement>(null);
    const { token } = antdTheme.useToken();
    const spacing = useCanvasStageStore(state => state.alignmentGuides?.spacing);
    const viewport = useCanvasStageStore(state => state.alignmentGuides?.spacing ? state.viewport : null);
    useLayoutEffect(() => {
        const sync = ({ alignmentGuides, viewport }: ReturnType<typeof useCanvasStageStore.getState>) => {
            const vertical = verticalRef.current;
            const horizontal = horizontalRef.current;
            if (!vertical || !horizontal) return;
            const { x, y, k } = viewport;
            const column = alignmentGuides?.vertical;
            const row = alignmentGuides?.horizontal;
            if (vertical.hidden !== (column === undefined)) vertical.hidden = column === undefined;
            if (horizontal.hidden !== (row === undefined)) horizontal.hidden = row === undefined;
            if (column !== undefined) vertical.style.transform = "translateX(" + (x + column * k) + "px)";
            if (row !== undefined) horizontal.style.transform = "translateY(" + (y + row * k) + "px)";
        };
        sync(useCanvasStageStore.getState());
        return useCanvasStageStore.subscribe((state, previous) => {
            if (state.alignmentGuides !== previous.alignmentGuides || (state.alignmentGuides && state.viewport !== previous.viewport)) sync(state);
        });
    }, []);
    return (
        <>
            <div ref={verticalRef} hidden data-guide="vertical" className="pointer-events-none absolute inset-y-0 left-0 z-[90] w-px opacity-80" style={{ background: token.magenta }} />
            <div ref={horizontalRef} hidden data-guide="horizontal" className="pointer-events-none absolute inset-x-0 top-0 z-[90] h-px opacity-80" style={{ background: token.magenta }} />
            {spacing && viewport && spacing.starts.map((start, index) => {
                const row = spacing.axis === "x";
                const length = spacing.gap * viewport.k;
                return <div key={index} data-guide="spacing" className="pointer-events-none absolute z-[90]" style={{
                    left: viewport.x + (row ? start : spacing.cross) * viewport.k,
                    top: viewport.y + (row ? spacing.cross : start) * viewport.k,
                    width: row ? length : 1, height: row ? 1 : length, background: token.magenta,
                }}>
                    <span className={`absolute rounded px-1 text-[11px] leading-4 whitespace-nowrap tabular-nums ${row ? "bottom-1 left-1/2 -translate-x-1/2" : "top-1/2 left-1 -translate-y-1/2"}`} style={{ background: token.colorBgElevated, color: token.magenta }}>{Math.round(spacing.gap * 10) / 10} px</span>
                </div>;
            })}
        </>
    );
}
