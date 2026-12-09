import { useEffect, useRef, useState } from "react";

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

/** Measure an overlay so clamping uses its real size (tool counts vary). */
export function useOverlaySize<T extends HTMLElement>(key?: string | boolean | object) {
    const ref = useRef<T>(null);
    const [size, setSize] = useState({ width: 0, height: 0 });

    useEffect(() => {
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
