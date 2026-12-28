"use client";

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { Button, theme } from "antd";
import { ArrowRight, Bot, Layers, MessageSquare, Pause, Play, RotateCcw, WandSparkles, type LucideIcon } from "lucide-react";
import { canvasThemes } from "@/lib/canvas-theme";
import { useThemeStore } from "@/stores/use-theme-store";
import { createAgentFilm } from "./canvas-agent-guide-film";

type FilmKind = "start" | "talk" | "prompt" | "plan";

const films: Record<FilmKind, { title: string; description: string; icon: LucideIcon; seconds: number; chapters: string[] }> = {
    start: {
        title: "快速上手",
        description: "打开助手、描述画面、出图改图",
        icon: Bot,
        seconds: 24,
        chapters: [
            "点画布右侧「AI 设计师」打开侧边栏",
            "点快捷胶囊，或直接描述想生成的画面",
            "助手按描述在画布生成图片节点",
            "继续说「主体别动，背景换浅米色」迭代出新版",
        ],
    },
    talk: {
        title: "沟通改图",
        description: "@ 引用、确认范围、按反馈微调",
        icon: MessageSquare,
        seconds: 21,
        chapters: [
            "用 @ 或点选图片，指明要改哪一张",
            "助手先确认保留项与修改范围，避免改错",
            "按反馈继续微调，型号与文字始终保留",
        ],
    },
    prompt: {
        title: "优化 Prompt",
        description: "把模糊想法变成准确描述",
        icon: WandSparkles,
        seconds: 21,
        chapters: [
            "「再高级一点」拆成配色、光线、留白等具体要求",
            "多图参考只迁移指定特征，其余沿用底图",
            "返工只改差异项，已确认的条件自动延续",
        ],
    },
    plan: {
        title: "方案与复用",
        description: "先定方向、多候选、沉淀 Skill",
        icon: Layers,
        seconds: 20,
        chapters: [
            "选中参考图，先让助手给几种设计方向",
            "选定方向后一次生成多张候选图",
            "把这套生图流程提炼成 Skill，下次直接复用",
        ],
    },
};

const kinds = Object.keys(films) as FilmKind[];

export default function CanvasAgentGuide({ onUse }: { onUse?: () => void }) {
    const [current, setCurrent] = useState<FilmKind>("start");
    const { token } = theme.useToken();
    return (
        <div className="grid gap-3 sm:grid-cols-[188px_minmax(0,1fr)]">
            <div className="grid grid-cols-2 content-start gap-1 sm:grid-cols-1" role="group" aria-label="演示主题">
                {kinds.map((kind) => {
                    const item = films[kind];
                    return (
                        <button key={kind} type="button" aria-pressed={kind === current}
                            className="flex flex-col items-center gap-1 rounded-lg p-2.5 text-left hover:opacity-80 sm:flex-row sm:items-center"
                            style={{ background: kind === current ? token.colorFillSecondary : undefined, color: token.colorText }}
                            onClick={() => setCurrent(kind)}>
                            <item.icon className="size-5 shrink-0" style={{ color: kind === current ? token.blue : token.colorTextSecondary }} />
                            <span className="min-w-0 text-center sm:text-left">
                                <strong className="block text-sm">{item.title}</strong>
                                <span className="hidden text-xs sm:block" style={{ color: token.colorTextSecondary }}>{item.description}</span>
                            </span>
                        </button>
                    );
                })}
            </div>
            <Film key={current} kind={current} onUse={onUse} />
        </div>
    );
}

function Film({ kind, onUse }: { kind: FilmKind; onUse?: () => void }) {
    const item = films[kind];
    const canvas = canvasThemes[useThemeStore((state) => state.theme)];
    const { token } = theme.useToken();
    const host = useRef<HTMLDivElement>(null);
    const draw = useRef<(time: number) => void>(() => {});
    const start = useRef(0);
    const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
    const [playing, setPlaying] = useState(() => !window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    const [time, setTime] = useState(0);
    const chapter = Math.min(item.chapters.length - 1, Math.floor(time * item.chapters.length));
    const colors = { "--paper": canvas.canvas.background, "--grid": canvas.canvas.dot, "--panel": canvas.node.panel, "--fill": canvas.node.fill, "--ink": canvas.node.text, "--muted": canvas.node.muted, "--line": canvas.node.stroke, "--blue": token.blue } as CSSProperties;

    useLayoutEffect(() => {
        const container = host.current!;
        draw.current = createAgentFilm(container, kind);
        let active = true;
        const sources = new Set(Array.from(container.querySelectorAll("image"), (image) => image.href.baseVal));
        Promise.all(Array.from(sources, (src) => {
            const image = new Image();
            image.src = src;
            return image.decode();
        })).then(
            () => { if (active) setStatus("ready"); },
            () => { if (active) setStatus("error"); },
        );
        return () => { active = false; };
    }, [kind]);

    useLayoutEffect(() => {
        draw.current(time);
    }, [time]);

    useEffect(() => {
        if (!playing || status !== "ready") return;
        start.current = performance.now() - time * item.seconds * 1000;
        let frame: number;
        const tick = (now: number) => {
            const next = Math.min(1, Math.max(0, (now - start.current) / (item.seconds * 1000)));
            setTime(next);
            if (next < 1) frame = requestAnimationFrame(tick);
            else setPlaying(false);
        };
        const pause = () => { if (document.hidden) setPlaying(false); };
        document.addEventListener("visibilitychange", pause);
        frame = requestAnimationFrame(tick);
        return () => {
            cancelAnimationFrame(frame);
            document.removeEventListener("visibilitychange", pause);
        };
    }, [playing, item, status]);

    function togglePlay() {
        if (time === 1) {
            start.current = performance.now();
            setTime(0);
            setPlaying(true);
        } else setPlaying(!playing);
    }
    function jump(index: number) {
        const next = index / item.chapters.length;
        start.current = performance.now() - next * item.seconds * 1000;
        setTime(next);
        setPlaying(true);
    }
    const stamp = (seconds: number) => `0:${String(Math.floor(seconds)).padStart(2, "0")}`;
    const segment = 1 / item.chapters.length;

    return (
        <div className="min-w-0" data-canvas-no-zoom>
            <div className="relative aspect-video overflow-hidden rounded-lg border" style={{ ...colors, borderColor: canvas.node.stroke }}>
                <div className="size-full" ref={host} style={{ visibility: status === "ready" ? "visible" : "hidden" }} />
                {status !== "ready" && <span role="status" className="absolute inset-0 grid place-items-center text-sm">{status === "loading" ? "正在加载演示…" : "演示图片加载失败，请重新打开"}</span>}
            </div>
            <div className={status === "ready" ? undefined : "invisible"}>
                <div className="my-2 flex items-center gap-2 text-xs tabular-nums">
                    <Button type="text" aria-label={playing ? "暂停演示" : "播放演示"} icon={playing ? <Pause size={16} /> : <Play size={16} />} onClick={togglePlay} />
                    <div className="flex min-w-0 flex-1 items-center gap-1" role="group" aria-label="演示分段">
                        {item.chapters.map((label, index) => (
                            <button key={label} type="button" title={label} aria-label={`第 ${index + 1} 段：${label}`} onClick={() => jump(index)}
                                className="h-2 min-w-0 flex-1 cursor-pointer overflow-hidden rounded-full" style={{ background: token.colorFillSecondary }}>
                                <span className="block h-full rounded-full" style={{ width: `${Math.max(0, Math.min(1, (time - index * segment) / segment)) * 100}%`, background: token.blue }} />
                            </button>
                        ))}
                    </div>
                    {stamp(time * item.seconds)} / {stamp(item.seconds)}
                    <Button type="text" aria-label="重播" icon={<RotateCcw size={16} />} onClick={() => jump(0)} />
                </div>
                <div className="my-3 font-medium" aria-live="polite">{chapter + 1} / {item.chapters.length}　{item.chapters[chapter]}</div>
                <div className="flex items-center justify-between gap-2">
                    <span className="text-xs" style={{ color: token.colorTextSecondary }}>示例演示，不消耗额度</span>
                    <Button type="primary" icon={<ArrowRight size={16} />} onClick={onUse}>去用一下</Button>
                </div>
            </div>
        </div>
    );
}
