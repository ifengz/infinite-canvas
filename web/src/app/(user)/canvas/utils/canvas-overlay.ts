import { useLayoutEffect, useRef, useState } from "react";

const aiTools = ["maskEdit", "superResolve", "layers", "angle", "reversePrompt"];
const imageToolPriority = ["retry", "pixelEdit", "replace", "crop", "split", "upscale", "resize", "view", "download", "saveAsset", "uploadImageToCloud", ...aiTools];

export function isAIImageTool(id: string) {
    return aiTools.includes(id);
}

export function canvasDockSpace(width: number) {
    return width < 1100 ? 152 : 88;
}

const editorTop = 120;

export function editorMaxHeight(viewport: { width: number; height: number }) {
    return Math.max(64, viewport.height - canvasDockSpace(viewport.width) - editorTop);
}

export function editorOffset(nodeBottom: number, viewport: { width: number; height: number }) {
    const available = viewport.height - canvasDockSpace(viewport.width) - nodeBottom;
    return `max(${editorTop - 16 - nodeBottom}px, min(0px, ${available}px - 100%))`;
}

export function layoutImageTools<T extends { id: string; label: string }>(tools: T[], selected: string[], showLabels: boolean, viewportWidth: number) {
    const rank = (tool: T) => imageToolPriority.includes(tool.id) ? imageToolPriority.indexOf(tool.id) : imageToolPriority.length;
    const toolbarTools: T[] = [];
    const moreTools: T[] = [];
    const widthLimit = Math.min(520, viewportWidth - 16);
    const labelWidth = viewportWidth >= 260 ? 100 : 0;
    const remaining = { edit: widthLimit - 46 - labelWidth, ai: widthLimit - 14 - labelWidth };
    for (const tool of [...tools].sort((first, second) => rank(first) - rank(second))) {
        const width = showLabels ? 36 + tool.label.length * 12 : 32;
        const row = isAIImageTool(tool.id) ? "ai" : "edit";
        if (width <= remaining[row] && (tool.id === "retry" || tool.id === "uploadImageToCloud" || selected.includes(tool.id))) {
            toolbarTools.push(tool);
            remaining[row] -= width;
        } else moreTools.push(tool);
    }
    return { toolbarTools, moreTools };
}

/** Keep a floating layer's center inside the visible canvas/window. */
export function clampOverlayCenter(center: number, size: number, viewportSize: number, margin = 8) {
    const min = size / 2 + margin;
    return Math.min(Math.max(center, min), Math.max(min, viewportSize - size / 2 - margin));
}

/** Clamp a layer whose style left/top is its top-left corner. */
export function clampOverlayStart(start: number, size: number, viewportSize: number, margin = 8) {
    const max = Math.max(margin, viewportSize - size - margin);
    return Math.min(Math.max(start, margin), max);
}

export function controlPanelPosition(button: Pick<DOMRect, "top" | "bottom" | "left">, placement: "topLeft" | "bottomLeft", viewportWidth: number, viewportHeight: number) {
    const gap = 8;
    const margin = 12;
    const width = Math.min(368, viewportWidth - margin * 2);
    const above = button.top - margin - gap;
    const below = viewportHeight - button.bottom - margin - gap;
    const openAbove = placement === "topLeft" ? above >= 540 || above > below : below < 540 && above > below;
    return {
        width,
        left: clampOverlayStart(button.left, width, viewportWidth, margin),
        ...(openAbove ? { bottom: viewportHeight - button.top + gap, maxHeight: above } : { top: button.bottom + gap, maxHeight: below }),
    };
}

/** Measure an overlay so clamping uses its real size (tool counts vary). */
export function useOverlaySize<T extends HTMLElement>(key?: string | boolean | object) {
    const ref = useRef<T>(null);
    const [size, setSize] = useState({ width: 0, height: 0 });

    // Measure in a layout effect: the corrected position is then committed in the same task as
    // the DOM. A passive effect's state update is flushed in a later task, so the browser can
    // paint the stale position first (size 0, or the previous layer's) and the layer jumps.
    useLayoutEffect(() => {
        const element = ref.current;
        if (!element) return;
        const update = () => {
            const next = { width: element.offsetWidth, height: element.offsetHeight };
            setSize((current) => (current.width === next.width && current.height === next.height ? current : next));
        };
        update();
        const observer = new ResizeObserver(update);
        observer.observe(element);
        return () => observer.disconnect();
    }, [key]);

    return { ref, size };
}
