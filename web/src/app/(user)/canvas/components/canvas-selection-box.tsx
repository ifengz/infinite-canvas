"use client";

import { canvasThemes } from "@/lib/canvas-theme";
import { useThemeStore } from "@/stores/use-theme-store";
import { useCanvasStageStore } from "../stores/use-canvas-stage-store";

/** 框选矩形。每帧都在变，所以自己订阅舞台 store，页面不用跟着重渲染。 */
export function CanvasSelectionBox() {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const box = useCanvasStageStore((state) => state.selectionBox);
    const scale = useCanvasStageStore((state) => state.viewport.k);
    if (!box) return null;

    return (
        <svg
            className="pointer-events-none absolute z-[100] overflow-visible"
            style={{
                left: Math.min(box.startWorldX, box.currentWorldX),
                top: Math.min(box.startWorldY, box.currentWorldY),
                width: Math.abs(box.currentWorldX - box.startWorldX),
                height: Math.abs(box.currentWorldY - box.startWorldY),
            }}
        >
            <rect width="100%" height="100%" fill={theme.canvas.selectionFill} stroke={theme.canvas.selectionStroke} strokeWidth={1.5 / scale} strokeDasharray={`${10 / scale} ${6 / scale}`} />
        </svg>
    );
}
