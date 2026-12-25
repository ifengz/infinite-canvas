import type { ReactNode } from "react";
import { Compass, Focus, HelpCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { Button, Modal, Tabs, Tooltip } from "antd";

import { canvasThemes } from "@/lib/canvas-theme";
import { useThemeStore } from "@/stores/use-theme-store";
import { useCanvasStageStore } from "../stores/use-canvas-stage-store";
import { useCanvasGuide } from "../stores/use-canvas-guide";
import type { CanvasLesson } from "./canvas-guide";

const CanvasGuide = dynamic(() => import("./canvas-guide"), { ssr: false });

function replayTrail(lesson: CanvasLesson, source: DOMRect, help: HTMLElement, panel: DOMRect) {
    const target = help.getBoundingClientRect();
    const center = target.left + target.width / 2;
    const span = source.left + source.width / 2 - center;
    const rise = source.top + source.height / 2 - target.top - target.height / 2;
    const room = panel.left - center;
    const left = help.parentElement!.getBoundingClientRect().left - center;
    return [-3, -2, -1, 0, 1, 2, 3].map(offset => {
        if (lesson === "camera") {
            const sweep = rise < -32
                ? `M${span} ${rise + 10} C${span} -21 ${left - 10} ${-48 + offset} ${left - 10} 0 S${left * .65} ${37 + offset} ${left * .5} 37`
                : `M${span} 10 C${span - 20} ${55 + offset} ${span * .72} ${28 - offset * 3} ${span * .5} 37`;
            return `${sweep} C${span * .22} ${45 + offset * 3} 8 ${42 - offset * 3} 0 9`;
        }
        if (rise < -32) {
            const start = `M${span} ${rise + 10}`;
            if (lesson === "panorama") return `${start} C${span * .95} ${-26 + offset * 2} ${span * .08} ${-53 + offset * 2} 0 -9`;
            return `${start} C${span} -22 22 ${-43 + offset} 35 -24 C${58 + offset * 2} 9 9 18 10 0`;
        }
        const start = `M${span} -12 C${span - 32} ${-50 + offset} ${room + 52} ${-21 - offset} ${room} -35`;
        const bend = offset * 6;
        if (lesson === "panorama") return `${start} C${room * .78} -52 ${room * .91} ${-168 - bend} ${room * .5} ${-168 - bend}
            S${room * .02} ${-82 - bend} 0 -9`;
        return `${start} C${room * .76} ${-56 - bend} ${room * .49} ${-42 + bend} ${room * .45} -88
            C${room * .39} ${-162 - bend} ${room * .82} ${-128 + bend} ${room * .61} -83
            S${room * .14} ${-79 - bend} 9 -3`;
    });
}

type CanvasZoomControlsProps = {
    onScaleChange: (scale: number) => void;
    onReset: () => void;
    isMiniMapOpen: boolean;
    onToggleMiniMap: () => void;
};

export function CanvasZoomControls({ onScaleChange, onReset, isMiniMapOpen, onToggleMiniMap }: CanvasZoomControlsProps) {
    const helpOpen = useCanvasGuide((state) => state.open);
    const replay = useCanvasGuide((state) => state.replay);
    const helpRef = useRef<HTMLDivElement>(null);
    const [trail, setTrail] = useState<string[]>([]);
    const [showHint, setShowHint] = useState(false);
    useEffect(() => {
        if (!replay) return;
        const source = document.querySelector("[data-replay-source]");
        const panel = document.querySelector("[data-replay-panel]");
        const target = helpRef.current;
        const fly = source && panel && target && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        if (fly) setTrail(replayTrail(replay, source.getBoundingClientRect(), target, panel.getBoundingClientRect()));
        const delay = fly ? 1100 : 0;
        const arrival = window.setTimeout(() => setShowHint(true), delay);
        const finish = window.setTimeout(() => setShowHint(false), delay + 3200);
        return () => {
            window.clearTimeout(arrival);
            window.clearTimeout(finish);
            setTrail([]);
            setShowHint(false);
        };
    }, [replay]);
    useEffect(() => () => useCanvasGuide.setState({ open: false, replay: undefined, lesson: undefined }), []);
    const colorTheme = useThemeStore((state) => state.theme);
    const theme = canvasThemes[colorTheme];
    // 只订阅整数百分比，缩放过程中显示的数字变了才重渲染。
    const scale = useCanvasStageStore((state) => Math.round(state.viewport.k * 100)) / 100;
    const dockStyle = { background: theme.toolbar.panel, borderColor: theme.toolbar.border, color: theme.toolbar.item, boxShadow: colorTheme === "dark" ? "0 18px 45px rgba(0,0,0,.32)" : "0 16px 40px rgba(28,25,23,.12)" };
    const activeStyle = { background: theme.toolbar.activeBg, color: theme.toolbar.activeText };

    return (
        <div className="absolute bottom-5 left-5 z-50" onMouseDown={(event) => event.stopPropagation()} onPointerDown={(event) => event.stopPropagation()}>
            <div className="flex h-14 items-center gap-1 rounded-xl border px-2 shadow-lg backdrop-blur" style={dockStyle}>
                <Tooltip title={isMiniMapOpen ? "关闭小地图" : "打开小地图"}>
                    <Button
                        type="text"
                        className="!h-8 !w-8 !min-w-8 !p-0"
                        style={isMiniMapOpen ? activeStyle : { color: theme.toolbar.item }}
                        icon={<Compass className="size-4" />}
                        onClick={onToggleMiniMap}
                        aria-label={isMiniMapOpen ? "关闭小地图" : "打开小地图"}
                    />
                </Tooltip>
                <Tooltip title="重置视图">
                    <Button type="text" className="!h-8 !w-8 !min-w-8 !p-0" style={{ color: theme.toolbar.item }} icon={<Focus className="size-4" />} onClick={onReset} aria-label="重置视图" />
                </Tooltip>
                <Tooltip title="放大/缩小画布">
                    <input
                        type="range"
                        min="5"
                        max="500"
                        step="1"
                        value={Math.round(scale * 100)}
                        className="w-24"
                        style={{ accentColor: theme.node.activeStroke }}
                        onChange={(event) => onScaleChange(Number(event.target.value) / 100)}
                        onPointerUp={(event) => event.currentTarget.blur()}
                        aria-label="放大/缩小画布"
                    />
                </Tooltip>
                <span className="w-10 text-right text-xs tabular-nums" style={{ color: theme.node.muted }}>
                    {Math.round(scale * 100)}%
                </span>
                <div ref={helpRef} className="relative flex">
                    <Tooltip title={showHint || trail.length ? null : "使用帮助与快捷键"}>
                        <Button type="text" className="!h-8 !w-8 !min-w-8 !p-0" style={helpOpen || showHint ? activeStyle : { color: theme.toolbar.item }} icon={<HelpCircle className="size-4" />} onClick={() => useCanvasGuide.setState({ open: true, lesson: replay, replay: undefined })} aria-label="使用帮助与快捷键" />
                    </Tooltip>
                    {!!trail.length && !helpOpen && <svg aria-hidden data-replay-trail width="1" height="1" className="pointer-events-none absolute top-1/2 left-1/2 overflow-visible motion-reduce:hidden" fill="none" stroke="currentColor" strokeLinecap="round">
                        <style>{`@keyframes canvas-trail{0%{stroke-dashoffset:.6;opacity:0}20%,60%{opacity:1}100%{stroke-dashoffset:-1;opacity:0}}`}</style>
                        {trail.map((path, index) => <path key={index} d={path} pathLength="1" strokeDasharray=".6 1.1" strokeWidth="1" strokeOpacity={.55 - Math.abs(index - 3) * .11}
                            style={{ animation: `canvas-trail 1.6s ease-in-out ${index * 32}ms both` }}
                            onAnimationEnd={index === trail.length - 1 ? () => setTrail([]) : undefined} />)}
                    </svg>}
                </div>
            </div>
            {showHint && !helpOpen && <>
                <style>{`
                    @keyframes canvas-replay{0%,100%{opacity:0;transform:translateY(2px)}10%,87%{opacity:1;transform:none}}
                    [data-compact-dock=true] ~ div [data-replay-hint]{top:100%;bottom:auto;padding-block:0}
                `}</style>
                <span role="status" data-replay-hint className="pointer-events-none absolute right-2 bottom-[calc(100%+8px)] whitespace-nowrap rounded-md border px-3 py-1.5 text-xs motion-safe:animate-[canvas-replay_3.2s_ease-in-out_both]" style={dockStyle}>可在这里随时回看演示</span>
                <span aria-hidden className="pointer-events-none absolute top-4 right-[13px] size-6 rounded-full border opacity-60 motion-safe:animate-[ping_1.5s_ease-out_2_forwards]" style={{ borderColor: theme.toolbar.item }} />
            </>}
            <Modal title="使用帮助" open={helpOpen} onCancel={() => useCanvasGuide.setState({ open: false, lesson: undefined })} width={860} footer={null} centered destroyOnHidden>
                {helpOpen && <Tabs destroyOnHidden items={[
                    { key: "lessons", label: "功能演示", children: <CanvasGuide /> },
                    { key: "keys", label: "快捷键", children: <div className="space-y-3 text-sm">
                    <Shortcut label="Space + 拖动" value="临时反转选择/移动工具" />
                    <Shortcut label="滚轮 / 触控板" value="滚轮缩放；触控板双指横滑平移、捏合缩放" />
                    <Shortcut label="拖动" value="使用当前工具操作画布" />
                    <Shortcut label="Shift / Ctrl / Cmd + 点击" value="追加选择节点" />
                    <Shortcut label="Ctrl / Cmd + G" value="创建组" />
                    <Shortcut label="Ctrl / Cmd + C / V" value="复制 / 粘贴节点" />
                    <Shortcut label="Delete / Backspace" value="删除选中" />
                    </div> },
                ]} />}
            </Modal>
        </div>
    );
}

function Shortcut({ label, value }: { label: ReactNode; value: string }) {
    return (
        <div className="flex items-center justify-between gap-4">
            <span className="text-base font-medium">{label}</span>
            <span className="opacity-60">{value}</span>
        </div>
    );
}
