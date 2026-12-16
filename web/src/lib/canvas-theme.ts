export type CanvasColorTheme = "light" | "dark";
export type CanvasBackgroundMode = "dots" | "lines" | "blank";
export const DEFAULT_CANVAS_BACKGROUND: CanvasBackgroundMode = "dots";

export const canvasThemes = {
    light: {
        selectedOption: { background: "#292524", color: "#fbfaf7" },
        canvas: {
            background: "#f4f2ed",
            dot: "rgba(68,64,60,.28)",
            line: "rgba(68,64,60,.12)",
            selectionStroke: "#1c1917",
            selectionFill: "rgba(28,25,23,.06)",
        },
        node: {
            label: "#57534e",
            fill: "#e7e5df",
            panel: "#fbfaf7",
            stroke: "#d6d3ca",
            activeStroke: "#1c1917",
            placeholder: "#8a8479",
            text: "#292524",
            muted: "#78716c",
            faint: "#a8a29e",
            related: "#DEA47C",
        },
        toolbar: {
            panel: "rgba(251,250,247,.96)",
            border: "#d6d3ca",
            item: "#57534e",
            itemHover: "#e7e5df",
            activeBg: "#e7e5df",
            activeText: "#292524",
            localAccent: "#3f6fb5",
        },
    },
    dark: {
        selectedOption: { background: "var(--sidebar-accent)", color: "var(--foreground)", boxShadow: "inset 0 0 0 1px var(--color-stone-600)" },
        canvas: {
            background: "#201e1b",
            dot: "rgba(224,224,224,.20)",
            line: "rgba(224,224,224,.09)",
            selectionStroke: "#bcbcbc",
            selectionFill: "rgba(224,224,224,.09)",
        },
        node: {
            label: "#c3c3c3",
            fill: "#303030",
            panel: "#252525",
            stroke: "#494949",
            activeStroke: "#bcbcbc",
            placeholder: "#acacac",
            text: "#e0e0e0",
            muted: "#bcbcbc",
            faint: "#959595",
            related: "#D9A07E",
        },
        toolbar: {
            panel: "rgba(37,37,37,.96)",
            border: "#434343",
            item: "#c3c3c3",
            itemHover: "#303030",
            activeBg: "#3b3b3b",
            activeText: "#e0e0e0",
            localAccent: "#8ab0e0",
        },
    },
};

export type CanvasTheme = (typeof canvasThemes)[CanvasColorTheme];

function workbench(mode: CanvasColorTheme, background: string, panel: string, fill: string, border: string, text: string, muted: string, accent: string, active: string): CanvasTheme {
    const base = canvasThemes[mode];
    return {
        selectedOption: mode === "dark" ? { background: active, color: text, boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${accent} 40%, transparent)` } : { background: text, color: panel },
        canvas: { ...base.canvas, background, selectionStroke: accent, selectionFill: active },
        node: { label: muted, fill, panel, stroke: border, activeStroke: accent, text, muted, faint: muted, placeholder: muted, related: base.node.related },
        toolbar: { panel, border, item: text, itemHover: fill, activeBg: active, activeText: accent, localAccent: mode === "dark" ? "#8ab0e0" : "#3f6fb5" },
    };
}

const workbenchThemes = {
    "/image": {
        light: workbench("light", "#fbefe9", "#fffbf8", "#f8e9e1", "#e6cfc4", "#382725", "#795c55", "#974533", "#f5d9cd"),
        dark: workbench("dark", "#241c1b", "#302523", "#3b2e2a", "#58443e", "#f7eae5", "#d5b9ae", "#f2b19b", "#55382f"),
    },
    "/video": {
        light: workbench("light", "#eef3f9", "#f7faff", "#e7eff9", "#c8d7e9", "#1c3049", "#536a84", "#265a99", "#d7e7fa"),
        dark: workbench("dark", "#191c21", "#212832", "#2b3543", "#414f63", "#e2ebf8", "#a8bad2", "#a3c9fa", "#304765"),
    },
    "/3d": {
        light: workbench("light", "#f2eff8", "#fcfaff", "#eee9f7", "#d9d0e8", "#302743", "#68597e", "#684993", "#e6dff5"),
        dark: workbench("dark", "#1e1b25", "#2a2534", "#362e43", "#514762", "#f1eafa", "#c3b7d6", "#d4baf8", "#4a395f"),
    },
};

export function workbenchTheme(pathname: string, mode: CanvasColorTheme) {
    return pathname === "/image" || pathname === "/video" || pathname === "/3d" ? workbenchThemes[pathname][mode] : undefined;
}
