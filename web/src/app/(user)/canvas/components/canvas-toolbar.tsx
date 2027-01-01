import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { Button, Segmented, Switch, Tooltip, theme as antdTheme } from "antd";
import { Aperture, ArrowUpRight, Orbit, CircleDot, Ellipsis, Eraser, Globe2, Grid2x2, Hand, Image as ImageIcon, Library, Moon, MousePointer2, Music2, Palette, PersonStanding, Redo2, ScanLine, Settings2, SlidersHorizontal, Square, Sun, Trash2, Type, Undo2, Upload, Video, X, type LucideIcon } from "lucide-react";
import { canvasThemes, type CanvasBackgroundMode } from "@/lib/canvas-theme";
import { useThemeStore } from "@/stores/use-theme-store";
import { AnimatedThemeToggler } from "@/components/ui/animated-theme-toggler";
import { features, useCanvasPreference, useFeatureGuide, type Feature } from "../stores/use-canvas-guide";
import { CanvasNodeType, type CanvasNodeData, type CameraControlOptions } from "../types";
import { CanvasCameraControl } from "./canvas-camera-control";
import { canvasDockSpace } from "../utils/canvas-overlay";

const CanvasGuide = dynamic(() => import("./canvas-guide"), { ssr: false });
const defaults = ["audio", "config", "style"];
const validHidden = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === "string");
const descriptions = {
    camera: "调整光圈和焦距，突出产品细节",
    panorama: "导入 2:1 全景图，拖动环视四周",
    director: "选中产品图，换个角度拍摄",
};
type Tool = { id: string; label: string; icon: LucideIcon; run: () => void; feature?: Feature; disabled?: boolean };

export function CanvasToolbar(props: {
    selectedCount: number;
    viewportWidth: number;
    selectedNode?: CanvasNodeData;
    onCameraChange: (nodeId: string, patch: { cameraControl: CameraControlOptions }) => void;
    canvasTool: "select" | "pan";
    canUndo: boolean;
    canRedo: boolean;
    backgroundMode: CanvasBackgroundMode;
    showImageInfo: boolean;
    snapEnabled: boolean;
    onSnapChange: (enabled: boolean) => void;
    onPixelEdit: () => void;
    onPixelEditPrewarm: () => void;
    onAddImage: () => void;
    onAddVideo: () => void;
    onAddAudio: () => void;
    onAddText: () => void;
    onAddPanorama: () => void;
    onAddDirector: () => void;
    onOpenPoseStudio: () => void;
    onAddConfig: () => void;
    onUndo: () => void;
    onRedo: () => void;
    onUpload: () => void;
    onAnonymousUpload: () => void;
    onDelete: () => void;
    onClear: () => void;
    onCanvasToolChange: (tool: "select" | "pan") => void;
    onBackgroundModeChange: (mode: CanvasBackgroundMode) => void;
    onShowImageInfoChange: (show: boolean) => void;
    onOpenMyAssets: () => void;
}) {
    const root = useRef<HTMLDivElement>(null);
    const compact = canvasDockSpace(props.viewportWidth) > 88;
    const colorTheme = useThemeStore(state => state.theme);
    const setTheme = useThemeStore(state => state.setTheme);
    const { toolbar, node } = canvasThemes[colorTheme];
    const { token } = antdTheme.useToken();
    const [hidden, saveHidden] = useCanvasPreference("hidden-tools", defaults, validHidden);
    const { unseen, watched, reminders, acknowledge } = useFeatureGuide(hidden);
    const [panel, setPanel] = useState<"more" | "settings" | "style" | "upload" | "lens" | Feature | null>(null);
    const [anchor, setAnchor] = useState(0);
    const selected = props.selectedNode;
    const cameraNode = selected && !selected.metadata?.layers?.length && (selected.type === CanvasNodeType.Image || selected.type === CanvasNodeType.Video) ? selected : null;
    const preview = features.find(feature => feature === panel);
    const dock = { background: toolbar.panel, borderColor: toolbar.border, color: toolbar.item };
    const tools: Tool[] = [
        { id: "undo", label: "撤销", icon: Undo2, run: props.onUndo, disabled: !props.canUndo },
        { id: "redo", label: "重做", icon: Redo2, run: props.onRedo, disabled: !props.canRedo },
        { id: "image", label: "图片", icon: ImageIcon, run: props.onAddImage },
        { id: "video", label: "视频", icon: Video, run: props.onAddVideo },
        { id: "text", label: "文本", icon: Type, run: props.onAddText },
        { id: "audio", label: "音频", icon: Music2, run: props.onAddAudio },
        { id: "upload", label: "上传素材", icon: Upload, run: () => setPanel("upload") },
        { id: "assets", label: "我的素材", icon: Library, run: props.onOpenMyAssets },
        { id: "config", label: "生成配置", icon: Settings2, run: props.onAddConfig },
        { id: "style", label: "画布外观", icon: Palette, run: () => setPanel("style") },
        { id: "pose", label: "摆姿势", icon: PersonStanding, run: props.onOpenPoseStudio },
        { id: "camera", feature: "camera", label: "镜头风格", icon: Aperture, run: () => setPanel("lens") },
        { id: "panorama", feature: "panorama", label: "360° 全景", icon: Globe2, run: props.onAddPanorama },
        { id: "director", feature: "director", label: "换视角", icon: Orbit, run: props.onAddDirector },
    ];
    // 窄窗口把放不下的工具收进「更多」，不用横向滚动条（内容宽度变化会让滚动条反复显隐、闪烁）。
    // 可用宽度 = 视口减去两侧 inset；固定项(PS编辑/选择/分隔/更多/内边距)约 210px，每个工具 36px+4px 间隔。
    const dockAvail = props.viewportWidth - (compact ? 24 : 600);
    const capacity = Math.max(0, Math.floor((dockAvail - 210 - (props.selectedCount ? 40 : 0)) / 40));
    const sortedTools = tools.filter(tool => !hidden.includes(tool.id)).sort((first, second) => compact ? Number(!!second.feature) - Number(!!first.feature) : 0);
    const visibleTools = sortedTools.slice(0, capacity);
    const collapsedTools = sortedTools.slice(capacity);
    const moreTools = tools.filter(tool => hidden.includes(tool.id) || collapsedTools.includes(tool));
    const run = (action: () => void) => { setPanel(null); action(); };
    const open = (tool: Tool) => {
        setPanel(null);
        if (panel === tool.id || (panel === "lens" && tool.id === "camera")) return;
        if (tool.feature && (unseen(tool.feature) || reminders[tool.feature])) {
            acknowledge(tool.feature);
            setPanel(tool.feature);
        } else tool.run();
    };
    const featureTool = preview && tools.find(tool => tool.feature === preview);
    useEffect(() => {
        if (!panel) return;
        const outside = (event: PointerEvent) => {
            if (root.current?.contains(event.target as Node) || (event.target as Element).closest("[data-camera-panel]")) return;
            setPanel(null);
        };
        const escape = (event: KeyboardEvent) => { if (event.key === "Escape") setPanel(null); };
        document.addEventListener("pointerdown", outside, true);
        document.addEventListener("keydown", escape);
        return () => {
            document.removeEventListener("pointerdown", outside, true);
            document.removeEventListener("keydown", escape);
        };
    }, [panel]);
    const row = "flex min-h-9 w-full items-center gap-2 rounded-lg px-2 text-sm hover:bg-current/5 disabled:opacity-40";
    const width = preview ? 370 : 264;
    return (
        <div ref={root} aria-label="画布底部工具栏" role="toolbar" data-canvas-no-zoom data-compact-dock={compact} className="pointer-events-none absolute z-[75] flex justify-center" style={{ insetInline: compact ? 12 : 300, bottom: compact ? 84 : 20 }}>
            <style>{`@keyframes canvas-discover{0%,100%{opacity:.26;transform:scale(.9)}45%{opacity:.95;transform:scale(1.12)}}`}</style>
            <div className="pointer-events-auto flex h-14 max-w-full items-center gap-1 rounded-xl border px-2 shadow-lg backdrop-blur" style={dock}>
                <div className="flex min-w-0 items-center gap-1 py-2 [&>*]:shrink-0">
                    <Tooltip title="PS编辑（像素编辑）">
                        <button type="button" aria-label="PS编辑" className="flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-2 text-xs hover:bg-current/5" onPointerEnter={() => props.onPixelEditPrewarm()} onFocus={() => props.onPixelEditPrewarm()} onClick={() => run(props.onPixelEdit)}>
                            <ScanLine size={17} />PS编辑
                        </button>
                    </Tooltip>
                    <span className="mx-0.5 h-6 w-px shrink-0" style={{ background: toolbar.border }} />
                    <Tooltip title={props.canvasTool === "select" ? "选择" : "移动"}>
                        <Button type="text" aria-label={props.canvasTool === "select" ? "选择" : "移动"} style={{ background: toolbar.activeBg, color: toolbar.activeText }} icon={props.canvasTool === "select" ? <MousePointer2 size={18} /> : <Hand size={18} />} onClick={() => run(() => props.onCanvasToolChange(props.canvasTool === "select" ? "pan" : "select"))} />
                    </Tooltip>
                    {visibleTools.map(tool => (
                        <Tooltip key={tool.id} title={panel ? null : tool.label}>
                            <button type="button" aria-label={tool.label} data-replay-source={tool.feature === preview ? preview : undefined} disabled={tool.disabled} className="group relative grid size-9 place-items-center rounded-lg hover:bg-current/5 disabled:opacity-30" onClick={event => {
                                const rect = event.currentTarget.getBoundingClientRect();
                                setAnchor(rect.left + rect.width / 2 - root.current!.getBoundingClientRect().left);
                                open(tool);
                            }}>
                                {tool.feature && unseen(tool.feature) && <span aria-hidden data-discover={tool.id} className="pointer-events-none absolute inset-0.5 rounded-full border-[1.5px] motion-safe:animate-[canvas-discover_3s_ease-in-out_infinite] group-hover:[animation-play-state:paused]" style={{ borderColor: token.colorPrimary, animationDelay: `${-features.indexOf(tool.feature)}s` }} />}
                                {tool.feature && reminders[tool.feature] && <span aria-hidden data-reminder={tool.feature} className="pointer-events-none absolute inset-0.5 rounded-full border-[1.5px] opacity-75 motion-safe:animate-spin" style={{ borderColor: toolbar.item, maskImage: "conic-gradient(transparent, black)", animationDuration: "4s" }} />}
                                <tool.icon size={18} />
                            </button>
                        </Tooltip>
                    ))}
                    {props.selectedCount > 0 && <Tooltip title="删除选中"><Button type="text" danger aria-label="删除选中" icon={<Trash2 size={18} />} onClick={() => run(props.onDelete)} /></Tooltip>}
                </div>
                <span className="h-5 border-l" style={{ borderColor: toolbar.border }} />
                <Button type="text" aria-label="更多画布工具" data-replay-source={preview && moreTools.some(tool => tool.feature === preview) ? preview : undefined} aria-expanded={panel === "more"} icon={<Ellipsis size={18} />} onClick={event => {
                    setAnchor(event.currentTarget.getBoundingClientRect().left + 16 - root.current!.getBoundingClientRect().left);
                    setPanel(panel === "more" ? null : "more");
                }} />
            </div>
            {panel === "lens" && cameraNode ? <CanvasCameraControl key={cameraNode.id} dockRef={root} onClose={() => setPanel(null)} value={cameraNode.metadata?.cameraControl} onChange={cameraControl => props.onCameraChange(cameraNode.id, { cameraControl })} /> : panel && (
                <div data-replay-panel={preview} className="thin-scrollbar pointer-events-auto absolute bottom-[66px] max-w-full -translate-x-1/2 overflow-y-auto rounded-xl border p-3 shadow-xl backdrop-blur" style={{ ...dock, width, maxHeight: `calc(100dvh - ${compact ? 170 : 106}px)`, left: `clamp(min(50%, ${width / 2}px), ${anchor}px, 100% - ${width / 2}px)` }}>
                    {panel === "more" && <>
                        {moreTools.map(tool => <button key={tool.id} type="button" className={row} disabled={tool.disabled} onClick={() => open(tool)}><tool.icon size={16} />{tool.label}</button>)}
                        <hr className="my-1" style={{ borderColor: toolbar.border }} />
                        <button type="button" className={row} onClick={() => setPanel("settings")}><SlidersHorizontal size={16} />自定义底部工具栏</button>
                        <button type="button" className={row} style={{ color: token.colorError }} onClick={() => run(props.onClear)}><Eraser size={16} />清空画布</button>
                    </>}
                    {panel === "settings" && <>
                        <div className="flex items-center justify-between px-2 pb-2 text-sm font-medium">自定义底部工具栏<Button size="small" type="link" onClick={() => saveHidden(defaults)}>恢复默认</Button></div>
                        {tools.map(tool => <label key={tool.id} className={row}><tool.icon size={16} />{tool.label}<Switch className="ml-auto" size="small" aria-label={`显示${tool.label}`} checked={!hidden.includes(tool.id)} onChange={visible => saveHidden(visible ? hidden.filter(id => id !== tool.id) : [...hidden, tool.id])} /></label>)}
                    </>}
                    {panel === "upload" && <>
                        <button className={row} type="button" onClick={() => run(props.onUpload)}><Upload size={16} />本地上传</button>
                        <button className={row} type="button" onClick={() => run(props.onAnonymousUpload)}><Upload size={16} />匿名公网上传</button>
                    </>}
                    {panel === "style" && <div className="grid gap-3 text-sm">
                        <div className="grid grid-cols-2 gap-1 rounded-lg p-1" style={{ background: toolbar.itemHover }}>
                            {(["light", "dark"] as const).map(target => <AnimatedThemeToggler key={target} theme={colorTheme} targetTheme={target} onThemeChange={setTheme} className="flex h-8 items-center justify-center gap-2 rounded-md" style={colorTheme === target ? { background: toolbar.activeBg, color: toolbar.activeText } : { color: toolbar.item }} aria-label={target === "light" ? "切换到浅色主题" : "切换到深色主题"}>
                                {target === "light" ? <><Sun size={16} />浅色</> : <><Moon size={16} />深色</>}
                            </AnimatedThemeToggler>)}
                        </div>
                        <Segmented block value={props.backgroundMode} onChange={props.onBackgroundModeChange} options={[{ value: "dots", label: "点", icon: <CircleDot size={14} className="inline" /> }, { value: "lines", label: "线", icon: <Grid2x2 size={14} className="inline" /> }, { value: "blank", label: "空白", icon: <Square size={14} className="inline" /> }]} />
                        <label className="flex items-center justify-between">图片信息<Switch size="small" checked={props.showImageInfo} onChange={props.onShowImageInfoChange} /></label>
                        <label className="flex items-center justify-between">智能吸附<Tooltip title="按住 Alt 临时关闭吸附"><Switch aria-label="智能吸附" size="small" checked={props.snapEnabled} onChange={props.onSnapChange} /></Tooltip></label>
                    </div>}
                    {panel === "lens" && <>
                        <div className="px-2 pb-2 text-sm">{props.selectedCount ? "请选择单张图片或视频" : "镜头风格"}</div>
                        <button type="button" className={row} onClick={props.onAddImage}><ImageIcon size={16} />新建图片</button>
                        <button type="button" className={row} onClick={props.onAddVideo}><Video size={16} />新建视频</button>
                    </>}
                    {preview && featureTool && <>
                        <div className="mb-2 flex items-center gap-2 text-sm font-medium"><featureTool.icon size={16} />{featureTool.label}
                            <Button className="!ml-auto" type="text" size="small" aria-label="关闭演示" icon={<X size={15} />} onClick={() => setPanel(null)} />
                        </div>
                        <CanvasGuide key={preview} preview={preview === "director" ? "angle" : preview} onWatched={() => watched(preview)} />
                        <div className="mt-2 flex items-center justify-between gap-2 text-xs" style={{ color: node.muted }}>
                            {descriptions[preview]}
                            <Button type="link" className="!px-0" size="small" icon={<ArrowUpRight size={14} />} onClick={() => run(featureTool.run)}>立即体验</Button>
                        </div>
                    </>}
                </div>
            )}
        </div>
    );
}
