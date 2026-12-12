export type CanvasColorTheme = "light" | "dark";
export type CanvasBackgroundMode = "dots" | "lines" | "blank";
export const DEFAULT_CANVAS_BACKGROUND: CanvasBackgroundMode = "dots";

export const canvasThemes = {
    light: {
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
        },
        toolbar: {
            panel: "rgba(251,250,247,.96)",
            border: "#d6d3ca",
            item: "#57534e",
            itemHover: "#e7e5df",
            activeBg: "#e7e5df",
            activeText: "#292524",
        },
    },
    dark: {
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
        },
        toolbar: {
            panel: "rgba(37,37,37,.96)",
            border: "#434343",
            item: "#c3c3c3",
            itemHover: "#303030",
            activeBg: "#3b3b3b",
            activeText: "#e0e0e0",
        },
    },
} as const;

export type CanvasTheme = (typeof canvasThemes)[CanvasColorTheme];
