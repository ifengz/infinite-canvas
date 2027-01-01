"use client";

import { type ReactNode, useState } from "react";
import { ConfigProvider, Switch } from "antd";

import { type CanvasTheme } from "@/lib/canvas-theme";
import { useConfigStore, type AiConfig } from "@/stores/use-config-store";

const qualityOptions = [
    { value: "auto", label: "自动" },
    { value: "high", label: "高 · 4K" },
    { value: "medium", label: "中 · 2K" },
    { value: "low", label: "低 · 1K" },
];
const DIMENSION_STEP = 16;

const aspectOptions = [
    { value: "1:1", label: "1:1", width: 1024, height: 1024, icon: "square" },
    { value: "3:2", label: "3:2", width: 1536, height: 1024, icon: "landscape" },
    { value: "2:3", label: "2:3", width: 1024, height: 1536, icon: "portrait" },
    { value: "4:3", label: "4:3", width: 1024, height: 768, icon: "landscape" },
    { value: "3:4", label: "3:4", width: 768, height: 1024, icon: "portrait" },
    { value: "16:9", label: "16:9", width: 1920, height: 1080, icon: "landscape" },
    { value: "9:16", label: "9:16", width: 1080, height: 1920, icon: "portrait" },
    { value: "21:9", label: "21:9", width: 1568, height: 672, icon: "landscape" },
    { value: "1:1-2k", label: "1:1(2k)", size: "2048x2048", width: 2048, height: 2048, icon: "square" },
    { value: "16:9-2k", label: "16:9(2k)", size: "2048x1152", width: 2048, height: 1152, icon: "landscape" },
    { value: "9:16-2k", label: "9:16(2k)", size: "1152x2048", width: 1152, height: 2048, icon: "portrait" },
    { value: "21:9-2k", label: "21:9(2k)", size: "3136x1344", width: 3136, height: 1344, icon: "landscape" },
    { value: "16:9-4k", label: "16:9(4k)", size: "3840x2160", width: 3840, height: 2160, icon: "landscape" },
    { value: "9:16-4k", label: "9:16(4k)", size: "2160x3840", width: 2160, height: 3840, icon: "portrait" },
    { value: "21:9-4k", label: "21:9(4k)", size: "6272x2688", width: 6272, height: 2688, icon: "landscape" },
    { value: "auto", label: "auto", width: 0, height: 0, icon: "auto" },
];

export const imageSizeOptions = aspectOptions.map((item) => ({
    value: item.size || item.value,
    label: item.label,
}));

const amazonSizeGroups = [
    {
        key: "listing",
        label: "主图副图",
        items: [
            { label: "主图标准", size: "2000x2000" },
            { label: "主图方图", size: "1000x1000" },
            { label: "竖版主图", size: "1500x2000" },
            { label: "横版主图", size: "2000x1500" },
        ],
    },
    {
        key: "aplus",
        label: "A+",
        items: [
            { label: "头部横幅", size: "970x600" },
            { label: "图文叠加", size: "970x300" },
            { label: "品牌Logo", size: "600x180" },
            { label: "侧边主图", size: "300x400" },
            { label: "边栏小图", size: "300x175" },
            { label: "三图模块", size: "300x300" },
            { label: "四图模块", size: "220x200" },
            { label: "四宫格", size: "135x135" },
            { label: "对比表", size: "150x300" },
        ],
    },
    {
        key: "premium",
        label: "高级 A+",
        items: [
            { label: "全宽桌面", size: "1464x600" },
            { label: "全宽手机", size: "600x450" },
            { label: "单图文", size: "800x600" },
            { label: "双图文", size: "650x350" },
            { label: "四栏图", size: "300x225" },
            { label: "对比轮播", size: "488x700" },
            { label: "对比滚动", size: "200x225" },
        ],
    },
    {
        key: "store",
        label: "旗舰店",
        items: [
            { label: "顶部主图", size: "3000x600" },
            { label: "品牌Logo", size: "400x400" },
            { label: "全宽高清", size: "3000x1500" },
            { label: "中图模块", size: "1500x750" },
            { label: "大图模块", size: "1500x1500" },
            { label: "小图模块", size: "750x750" },
        ],
    },
];

type ImageSettingsPanelProps = {
    config: AiConfig;
    onConfigChange: (key: "quality" | "size" | "count", value: string) => void;
    onOutputFormatChange?: (format: string) => void;
    theme: CanvasTheme;
    showTitle?: boolean;
    compact?: boolean;
    showSize?: boolean;
    showCount?: boolean;
    className?: string;
    maxCount?: number;
    quickCount?: number;
};

export function ImageSettingsPanel({ config, onConfigChange, onOutputFormatChange, theme, compact = false, showTitle = true, showSize = true, showCount = true, className = "w-[320px] space-y-4 rounded-2xl px-1 py-0.5", maxCount = 15, quickCount = 10 }: ImageSettingsPanelProps) {
    const [snapDimensionToStep, setSnapDimensionToStep] = useState(true);
    const [amazonTab, setAmazonTab] = useState(() => amazonSizeGroups.find((group) => group.items.some((item) => item.size === config.size))?.key || "aplus");
    const quality = config.quality || "auto";
    const outputFormat = useConfigStore((state) => (onOutputFormatChange ? config : state.config).imageOutputFormat || "");
    const count = Math.max(1, Math.min(maxCount, Math.floor(Math.abs(Number(config.count)) || 1)));
    const activeSize = config.size || "auto";
    const selectedAspect = aspectOptions.find((item) => (item.size || item.value) === activeSize || item.value === activeSize);
    const dimensions = readSizeDimensions(activeSize, selectedAspect || aspectOptions[0]);
    const row = compact ? "space-y-1.5" : "space-y-2.5";
    const segments = compact ? "grid gap-0.5 rounded-lg bg-current/5 p-0.5" : "grid gap-2.5";
    const selectAspect = (value: string) => {
        const option = aspectOptions.find((item) => item.value === value);
        onConfigChange("size", option?.size || option?.value || "auto");
    };
    const updateDimension = (key: "width" | "height", value: number | null) => {
        const next = Math.max(1, Math.floor(value || dimensions[key] || 1024));
        const width = key === "width" ? next : dimensions.width;
        const height = key === "height" ? next : dimensions.height;
        onConfigChange("size", `${alignDimension(width, snapDimensionToStep)}x${alignDimension(height, snapDimensionToStep)}`);
    };

    return (
        <ImageSettingsTheme theme={theme}>
            <div
                className={className}
                style={{ color: theme.node.text }}
                onMouseDown={(event) => {
                    event.stopPropagation();
                    if (event.target instanceof HTMLInputElement) return;
                    if (document.activeElement instanceof HTMLInputElement && event.currentTarget.contains(document.activeElement)) document.activeElement.blur();
                }}
            >
                {showTitle ? <div className="text-lg font-semibold">图像设置</div> : null}
                <div className={row}>
                    <SettingTitle color={theme.node.muted}>{compact ? "画质" : "质量"}</SettingTitle>
                    <div className={`${segments} grid-cols-4`}>
                        {qualityOptions.map((item) => (
                            <OptionPill compact={compact} key={item.value} selected={quality === item.value} theme={theme} onClick={() => onConfigChange("quality", item.value)}>
                                {item.label}
                            </OptionPill>
                        ))}
                    </div>
                </div>
                {showSize ? (
                    <>
                        <div className={row}>
                            <div className="flex items-center justify-between gap-3">
                                <SettingTitle color={theme.node.muted}>尺寸</SettingTitle>
                                <div className="flex items-center gap-2">
                                    <span className="text-xs font-medium" style={{ color: theme.node.muted }}>
                                        {compact ? "16 倍数对齐" : "16倍数对齐"}
                                    </span>
                                    <span title="输入完成后自动向上补成 16 的倍数" onMouseDown={(event) => event.stopPropagation()}>
                                        <Switch aria-label="16 倍数对齐" size="small" checked={snapDimensionToStep} onChange={setSnapDimensionToStep} />
                                    </span>
                                </div>
                            </div>
                            <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2.5">
                                <DimensionInput prefix="W" value={dimensions.width} disabled={activeSize === "auto"} theme={theme} alignToStep={snapDimensionToStep} onChange={(value) => updateDimension("width", value)} />
                                <span className="text-lg opacity-45">{compact ? "×" : "↔"}</span>
                                <DimensionInput prefix="H" value={dimensions.height} disabled={activeSize === "auto"} theme={theme} alignToStep={snapDimensionToStep} onChange={(value) => updateDimension("height", value)} />
                            </div>
                        </div>
                        <div className={row}>
                            <SettingTitle color={theme.node.muted}>{compact ? "画面比例" : "宽高比"}</SettingTitle>
                            <div className={compact ? "grid grid-cols-4 gap-1" : "grid grid-cols-4 gap-2.5"}>
                                {aspectOptions.map((item) => {
                                    const active = selectedAspect?.value === item.value;
                                    return (
                                    <button
                                        key={item.value}
                                        type="button"
                                        aria-pressed={active}
                                        title={item.width ? `${item.width} × ${item.height}` : "自动尺寸"}
                                        className={compact ? "flex h-12 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-md bg-current/5 !text-xs tabular-nums transition-colors hover:bg-current/10" : "flex h-[72px] cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border bg-transparent text-sm transition hover:opacity-80"}
                                        style={compact ? active ? theme.selectedOption : undefined : { borderColor: active ? theme.node.text : theme.node.stroke, color: theme.node.text }}
                                        onMouseDown={(event) => event.stopPropagation()}
                                        onClick={() => selectAspect(item.value)}
                                    >
                                        <AspectIcon compact={compact} type={item.icon} width={item.width} height={item.height} />
                                        <span>{compact ? item.value === "auto" ? "自动" : item.value.replace("-", " ").toUpperCase() : item.label}</span>
                                    </button>
                                    );
                                })}
                            </div>
                        </div>
                        <div className={row}>
                            <div className="flex items-center justify-between gap-3">
                                <span title="Nano Banana 3 原生接口按精确像素直出；chat 及其他模式按最接近画幅比例与清晰度档位出图，实际文件像素取决于模型">
                                    <SettingTitle color={theme.node.muted}>Amazon 尺寸</SettingTitle>
                                </span>
                                <div className="flex flex-wrap items-center justify-end gap-1">
                                    {amazonSizeGroups.map((group) => (
                                        <button
                                            key={group.key}
                                            type="button"
                                            aria-pressed={amazonTab === group.key}
                                            className="h-6 cursor-pointer rounded-md px-1.5 text-xs transition-colors hover:bg-current/10"
                                            style={amazonTab === group.key ? theme.selectedOption : { color: theme.node.muted }}
                                            onMouseDown={(event) => event.stopPropagation()}
                                            onClick={() => setAmazonTab(group.key)}
                                        >
                                            {group.label}
                                        </button>
                                    ))}
                                </div>
                            </div>
                            <div className={compact ? "grid grid-cols-4 gap-1" : "grid grid-cols-4 gap-2.5"}>
                                {(amazonSizeGroups.find((group) => group.key === amazonTab) || amazonSizeGroups[0]).items.map((item) => {
                                    const active = activeSize === item.size;
                                    return (
                                        <button
                                            key={item.size}
                                            type="button"
                                            aria-pressed={active}
                                            title={`${item.label} · ${item.size.replace("x", " × ")}（直接写入精确宽高，不做 16 倍数对齐）`}
                                            className={compact ? "flex h-12 cursor-pointer flex-col items-center justify-center gap-1 rounded-md bg-current/5 transition-colors hover:bg-current/10" : "flex h-16 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border bg-transparent transition hover:opacity-80"}
                                            style={compact ? active ? theme.selectedOption : undefined : { borderColor: active ? theme.node.text : theme.node.stroke, color: theme.node.text }}
                                            onMouseDown={(event) => event.stopPropagation()}
                                            onClick={() => onConfigChange("size", item.size)}
                                        >
                                            <span className={`${compact ? "text-[11px]" : "text-xs"} leading-none opacity-70`}>{item.label}</span>
                                            <span className="text-xs leading-none tabular-nums">{item.size.replace("x", "×")}</span>
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                    </>
                ) : null}
                <div className={row}>
                    <SettingTitle color={theme.node.muted}>{compact ? "输出格式 · 全局" : "输出格式"}</SettingTitle>
                    <div className={`${segments} ${compact ? "grid-cols-6" : "grid-cols-3"}`}>
                        {["", "png", "jpeg", "webp", "gif", "svg"].map((format) => (
                            <OptionPill compact={compact} key={format} selected={outputFormat === format} theme={theme} onClick={() => onOutputFormatChange ? onOutputFormatChange(format) : useConfigStore.getState().updateConfig("imageOutputFormat", format)}>
                                {format ? imageFormatLabel(format) : "默认"}
                            </OptionPill>
                        ))}
                    </div>
                </div>
                {showCount ? (
                    <div className={row}>
                        <SettingTitle color={theme.node.muted}>生成张数</SettingTitle>
                        <div className={`${segments} ${compact ? "grid-cols-6" : "grid-cols-4"}`}>
                            {Array.from({ length: quickCount }, (_, index) => index + 1).map((value) => (
                                <OptionPill compact={compact} key={value} selected={count === value} theme={theme} onClick={() => onConfigChange("count", String(value))}>
                                    {value} 张
                                </OptionPill>
                            ))}
                            {compact ? (
                                <label className="col-span-2 flex items-center gap-1 rounded-md border px-2 text-xs focus-within:border-current" style={{ borderColor: theme.node.stroke }}>
                                    <input type="number" aria-label="自定义张数" min={1} max={maxCount} key={count} defaultValue={count}
                                        className="min-w-0 flex-1 text-center tabular-nums outline-none"
                                        onFocus={(event) => event.target.select()}
                                        onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
                                        onBlur={(event) => {
                                            const next = Math.max(1, Math.min(maxCount, Math.floor(event.target.valueAsNumber || count)));
                                            event.target.value = String(next);
                                            if (next !== count) onConfigChange("count", String(next));
                                        }} />
                                    <span className="opacity-65">张</span>
                                </label>
                            ) : <CountInput value={count} max={maxCount} theme={theme} onChange={(value) => onConfigChange("count", String(value || 1))} />}
                        </div>
                    </div>
                ) : null}
            </div>
        </ImageSettingsTheme>
    );
}

export function ImageSettingsTheme({ theme, children }: { theme: CanvasTheme; children: ReactNode }) {
    return (
        <ConfigProvider
            theme={{
                token: { colorBgContainer: theme.toolbar.panel, colorBgElevated: theme.toolbar.panel, colorBorder: theme.node.stroke, colorPrimary: theme.node.activeStroke, colorText: theme.node.text, colorTextLightSolid: theme.node.panel },
                components: {
                    Button: { defaultBg: theme.toolbar.panel, defaultBorderColor: theme.node.stroke, defaultColor: theme.node.text },
                    Slider: { railBg: theme.node.stroke, railHoverBg: theme.node.stroke, trackBg: theme.node.activeStroke, trackHoverBg: theme.node.activeStroke, handleColor: theme.node.text, handleActiveColor: theme.node.text },
                },
            }}
        >
            {children}
        </ConfigProvider>
    );
}

export function imageQualityLabel(value: string) {
    return ({ auto: "自动", high: "高 · 4K", medium: "中 · 2K", low: "低 · 1K" } as Record<string, string>)[value] || value;
}

export function imageSizeLabel(size: string) {
    return aspectOptions.find((item) => (item.size || item.value) === size || item.value === size)?.label || size;
}

function OptionPill({ compact, selected, theme, onClick, children }: { compact: boolean; selected: boolean; theme: CanvasTheme; onClick: () => void; children: ReactNode }) {
    return (
        <button
            type="button"
            aria-pressed={selected}
            className={compact ? "h-7 cursor-pointer rounded-md !text-xs transition-colors hover:bg-current/5 aria-pressed:font-semibold" : "h-9 cursor-pointer rounded-full border px-2 text-sm transition hover:opacity-80"}
            style={compact ? selected ? theme.selectedOption : undefined : { background: "transparent", borderColor: selected ? theme.node.text : theme.node.stroke, color: theme.node.text }}
            onMouseDown={(event) => event.stopPropagation()}
            onClick={onClick}
        >
            {children}
        </button>
    );
}

function DimensionInput({ prefix, value, disabled, theme, alignToStep, onChange }: { prefix: string; value: number; disabled: boolean; theme: CanvasTheme; alignToStep: boolean; onChange: (value: number | null) => void }) {
    const commit = (input: HTMLInputElement) => {
        const next = alignDimension(Math.max(1, Math.floor(Number(input.value) || value || 1024)), alignToStep);
        input.value = String(next);
        onChange(next);
    };

    return (
        <label className="flex h-9 overflow-hidden rounded-xl text-sm" style={{ background: theme.node.fill, color: theme.node.text, opacity: disabled ? 0.55 : 1 }}>
            <span className="grid w-9 place-items-center" style={{ color: theme.node.muted }}>
                {prefix}
            </span>
            <input
                type="number"
                min={1}
                disabled={disabled}
                className="min-w-0 flex-1 bg-transparent px-2 outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                defaultValue={value || ""}
                key={`${prefix}-${value}`}
                onBlur={(event) => commit(event.currentTarget)}
                onKeyDown={(event) => {
                    if (event.key === "Enter") event.currentTarget.blur();
                }}
                onMouseDown={(event) => event.stopPropagation()}
            />
        </label>
    );
}

function CountInput({ value, max, theme, onChange }: { value: number; max: number; theme: CanvasTheme; onChange: (value: number | null) => void }) {
    return (
        <label className="col-span-2 flex h-9 overflow-hidden rounded-full border text-sm" style={{ borderColor: theme.node.stroke, color: theme.node.text }}>
            <input
                type="number"
                min={1}
                max={max}
                className="min-w-0 flex-1 bg-transparent px-3 text-center outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                style={{ color: theme.node.text, WebkitTextFillColor: theme.node.text }}
                value={value || ""}
                onChange={(event) => onChange(Number(event.target.value) || null)}
                onMouseDown={(event) => event.stopPropagation()}
            />
        </label>
    );
}

function AspectIcon({ type, width, height, compact }: { type: string; width: number; height: number; compact: boolean }) {
    if (type === "auto") return compact ? <span className="my-0.5 h-4 w-5 rounded-[3px] border border-current border-dashed" /> : null;
    const ratio = width / Math.max(1, height);
    const side = compact ? 18 : 24;
    const boxWidth = ratio >= 1 ? side : Math.max(8, side * ratio);
    const boxHeight = ratio >= 1 ? Math.max(8, side / ratio) : side;
    return (
        <span className={compact ? "grid h-5 place-items-center" : "grid h-7 w-9 place-items-center"}>
            <span className={compact ? "rounded-[2px] border-[1.5px] bg-current/10" : "border-2"} style={{ width: boxWidth, height: boxHeight, borderColor: "currentColor" }} />
        </span>
    );
}

function SettingTitle({ children, color }: { children: string; color: string }) {
    return (
        <div className="text-xs font-medium" style={{ color }}>
            {children}
        </div>
    );
}

function readSizeDimensions(size: string, fallback: { width: number; height: number }) {
    const match = size?.match(/^(\d+)x(\d+)$/);
    return {
        width: match ? Number(match[1]) : fallback.width,
        height: match ? Number(match[2]) : fallback.height,
    };
}

function alignDimension(value: number, enabled: boolean) {
    return enabled ? Math.ceil(value / DIMENSION_STEP) * DIMENSION_STEP : value;
}

export function imageFormatLabel(format: string) {
    const map: Record<string, string> = { png: "PNG", jpeg: "JPEG", webp: "WebP", gif: "GIF", svg: "SVG" };
    return map[format] || format;
}
