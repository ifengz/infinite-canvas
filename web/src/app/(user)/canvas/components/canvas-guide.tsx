"use client";

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import { Button, theme } from "antd";
import { ArrowRight, BookOpen, Bot, Box, Brush, Camera, Check, Copy, Crop, FolderPlus, Grid2x2, Group, Images, Layers, Pause, Play, RotateCcw, ScanText, Sparkles, Spline, SquareDashedMousePointer, Video, View, WandSparkles, type LucideIcon } from "lucide-react";
import { canvasThemes } from "@/lib/canvas-theme";
import { useThemeStore } from "@/stores/use-theme-store";
import { markGuideStep, useCanvasGuide, useGuideProgress } from "../stores/use-canvas-guide";
import { createFilm } from "./canvas-guide-film";

type Target = [number, number, number, number, number?, number?];
function lesson(title: string, description: string, icon: LucideIcon, steps: [string, string, string], targets: [Target, Target, Target], seconds = 7, frames = [0, 0.34, 0.67]) {
    return { title, description, icon, steps, targets, seconds, frames };
}

const tool: Target = [320, 44, 168, 44];
const submit: Target = [474, 263, 188, 46];
const input: Target = [320, 207, 414, 58];
const lessons = {
    link: lesson("拉线生成", "用参考图换个颜色", WandSparkles,
        ["从圆点向右拖到空白处", "选择「图片生成」", "用示例提示词生成薄荷绿相机"],
        [[274, 190, 52, 52, 354, 126], [472, 201, 216, 50], [515, 258, 118, 44]], 7, [0.13, 0.43, 0.71]),
    layers: lesson("拆图层", "单独隐藏海报文字", Layers,
        ["点击「拆图层」", "选中右边的图层组", "点击文字层的眼睛，隐藏文字"],
        [[320, 43, 140, 44], [460, 182, 220, 220], [540, 145, 46, 44]], 6, [0, 0.53, 0.76]),
    angle: lesson("换视角", "多视图生成与自由机位", Camera,
        ["选中产品图，点击「换视角」", "勾选视图，或在自由机位调整角度", "点击「AI 生成」，每个机位单独出图"],
        [[320, 43, 140, 44], [434, 160, 248, 28], [495, 270, 140, 44]], 8, [0, 0.36, 0.71]),
    camera: lesson("镜头风格", "调整光圈与焦距", Camera,
        ["选中图片，打开「镜头风格」", "开启镜头风格，调大光圈", "调长焦距，突出产品细节"],
        [[320, 290, 164, 46], [467, 160, 172, 46], [467, 225, 172, 46]], 6, [0, .32, .58]),
    maskEdit: lesson("局部编辑", "只改涂抹的区域", Brush,
        ["打开「局部编辑」", "向右涂抹相机上沿", "填好修改要求，点击「AI 修改」"],
        [tool, [97, 125, 48, 48, 260, 125], submit]),
    crop: lesson("裁剪", "截取镜头特写", Crop,
        ["打开「裁剪」", "向左上拖动右下角，缩小裁剪框", "确认裁剪，在新节点查看特写"],
        [tool, [301, 305, 50, 50, 234, 238], submit]),
    split: lesson("切图", "拆成四个子节点", Grid2x2,
        ["点击「切图」", "把网格设为 2 行、2 列", "点击「生成子节点」"],
        [tool, [474, 163, 190, 52], submit], 6),
    superResolve: lesson("超分", "增强图片细节", Sparkles,
        ["选中要处理的图片", "点击「超分」直接提交 AI 任务", "任务完成后选中右侧结果查看细节"],
        [[320, 200, 218, 218], tool, [460, 190, 218, 218]]),
    references: lesson("多图参考", "同时引用两张图", Images,
        ["在参考内容中点击加号", "选择第一张图片", "再选第二张，按 Esc 返回输入框"],
        [[144, 267, 50, 50], [203, 163, 164, 164], [437, 163, 164, 164]]),
    reversePrompt: lesson("反推提示词", "从成图提炼描述", ScanText,
        ["选中参考图片", "点击「反推提示词」创建文本与配置节点", "在反推提示词配置中点击生成"],
        [[320, 200, 218, 218], tool, submit], 8),
    batch: lesson("批量生成", "一次生成多个方案", Layers,
        ["打开图片节点的生成设置", "将生成张数设为 3", "点击生成，查看图片组"],
        [[187, 263, 154, 46], [422, 163, 48, 48], submit]),
    select: lesson("框选", "同时选中多个节点", SquareDashedMousePointer,
        ["在底栏切换到选择工具", "从左上空白处拖到右下，框住两张图", "向右拖动选中的图片，一起移动"],
        [[320, 308, 150, 44], [75, 70, 50, 50, 500, 260], [180, 165, 72, 72, 261, 165]], 8),
    group: lesson("编组", "把多个节点放进组", Group,
        ["选中第一张图片", "按住 Shift 再选第二张", "按 Ctrl / Cmd + G 创建组"],
        [[180, 165, 156, 156], [390, 165, 156, 156], [320, 307, 206, 46]]),
    connect: lesson("节点连接", "连到已有图片节点", Spline,
        ["选中左侧参考图", "把右侧圆点拖到目标节点左侧圆点", "选中目标节点，检查参考内容"],
        [[158, 165, 158, 158], [240, 165, 52, 52, 400, 165], [482, 165, 158, 158]]),
    copy: lesson("快捷复制", "保留原图再做调整", Copy,
        ["选中要复制的节点", "按 Ctrl / Cmd + C 复制", "按 Ctrl / Cmd + V 粘贴"],
        [[180, 165, 156, 156], [200, 307, 206, 46], [440, 307, 206, 46]], 6),
    director: lesson("3D 导演台", "将场景截图送回画布", Box,
        ["在导演台节点点击「打开导演台」", "布置场景后选择「当前视角截图」", "将截图发送到画布"],
        [[320, 240, 182, 46], [480, 48, 200, 46], submit], 8),
    panorama: lesson("360° 全景", "导入 2:1 环境图", View,
        ["在底栏点击「上传素材」", "选择宽高比正好为 2:1 的全景图片", "选择「作为全景图导入」"],
        [[320, 290, 164, 46], [320, 173, 320, 160], [320, 266, 224, 46]], 7, [0, .32, .58]),
    video: lesson("视频生成", "用文字描述镜头运动", Video,
        ["在底栏添加视频节点", "选择视频模型并填入示例镜头描述", "点击生成，在节点内预览视频"],
        [[320, 290, 164, 46], input, submit], 8),
    saveAsset: lesson("素材收藏", "保存到我的素材", FolderPlus,
        ["选中想复用的图片", "点击「存素材」", "在底栏打开「我的素材」查看"],
        [[320, 200, 218, 218], tool, [320, 290, 164, 46]], 6),
    prompts: lesson("提示词库", "套用现成的描述", BookOpen,
        ["点击节点输入框旁的提示词库", "按标题搜索示例关键词「相机」", "选择「使用此提示词」填入输入框"],
        [[187, 263, 154, 46], [320, 90, 420, 46], [460, 230, 200, 46]]),
    agent: lesson("Agent 操作画布", "让助手创建文本节点", Bot,
        ["点画布右上角的 Agent", "在对话框中说明要创建的节点和内容", "点击发送，在画布查看新增的文本节点"],
        [[531, 45, 144, 46], [462, 184, 260, 86], submit], 8),
};

export type CanvasLesson = keyof typeof lessons;
const groups: Record<string, CanvasLesson[]> = {
    画布操作: ["link", "select", "group", "connect", "copy"],
    图片编辑: ["layers", "angle", "maskEdit", "crop", "split", "superResolve"],
    "AI 创作": ["references", "reversePrompt", "batch"],
    进阶工具: ["camera", "director", "panorama", "video"],
    素材与助手: ["saveAsset", "prompts", "agent"],
};

const lessonIds = Object.keys(lessons) as CanvasLesson[];

export default function CanvasGuide({ preview, onWatched }: { preview?: CanvasLesson; onWatched?: () => void }) {
    const [current, setCurrent] = useState<CanvasLesson>(() => useCanvasGuide.getState().lesson ?? "link");
    const progress = useGuideProgress(lessonIds);
    const { token } = theme.useToken();
    const selected = useThemeStore((state) => state.theme) === "dark" ? canvasThemes.dark.selectedOption : { background: token.colorText, color: token.colorBgElevated };
    if (preview) return <Film key={preview} lesson={preview} compact onWatched={onWatched} />;
    const activeGroup = Object.values(groups).find((ids) => ids.includes(current))!;
    return (
        <div className="grid gap-3 sm:grid-cols-[202px_minmax(0,1fr)]">
            <div className="flex flex-wrap items-center gap-1 sm:col-span-2" role="group" aria-label="演示分类">
                {Object.entries(groups).map(([name, ids]) => (
                    <button key={name} type="button" aria-pressed={ids === activeGroup} className="rounded-md px-2.5 py-1.5 text-sm hover:opacity-80" style={ids === activeGroup ? selected : { color: token.colorTextSecondary }} onClick={() => { if (ids !== activeGroup) setCurrent(ids[0]); }}>{name}</button>
                ))}
                <span className="ml-auto text-xs tabular-nums" style={{ color: token.colorTextSecondary }}>已完成 {lessonIds.filter((id) => progress?.[id]).length} / {lessonIds.length}</span>
            </div>
            <div className="grid grid-cols-2 content-start gap-1 sm:grid-cols-1" role="group" aria-label="功能列表">
                {activeGroup.map((id) => {
                    const item = lessons[id];
                    return (
                        <button key={id} type="button" aria-pressed={id === current} className="flex items-center justify-center gap-2 rounded-lg p-2 text-left hover:opacity-80 sm:justify-start" style={{ background: current === id ? token.colorFillSecondary : undefined, color: token.colorText }} onClick={() => setCurrent(id)}>
                            <item.icon className="hidden size-5 shrink-0 sm:mx-1 sm:block" style={{ color: current === id ? token.blue : token.colorTextSecondary }} />
                            <span className="min-w-0"><strong className="text-sm">{item.title}</strong><span className="hidden text-xs sm:block" style={{ color: token.colorTextSecondary }}>{item.description}</span></span>
                            {progress?.[id] && <Check className="size-4 shrink-0 sm:ml-auto" aria-label="已学会" style={{ color: token.colorSuccess }} />}
                        </button>
                    );
                })}
            </div>
            <Film key={current} lesson={current} />
        </div>
    );
}

function Film({ lesson, compact = false, onWatched }: { lesson: CanvasLesson; compact?: boolean; onWatched?: () => void }) {
    const item = lessons[lesson];
    const canvas = canvasThemes[useThemeStore((state) => state.theme)];
    const { token } = theme.useToken();
    const host = useRef<HTMLDivElement>(null);
    const draw = useRef<(time: number, practice?: boolean) => void>(() => {});
    const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
    const start = useRef(0);
    const [playing, setPlaying] = useState(() => !window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    const [practice, setPractice] = useState<number | null>(null);
    const [time, setTime] = useState(0);
    const step = practice ?? (time < 0.32 ? 0 : time < 0.67 ? 1 : 2);
    const finished = practice === 3;
    const [left, top, width, height, endLeft, endTop] = item.targets[Math.min(step, 2)];
    const target = { left: `${left / 6.4}%`, top: `${top / 3.6}%`, width: `${width / 6.4}%`, height: `${height / 3.6}%` };
    const colors = { "--paper": canvas.canvas.background, "--grid": canvas.canvas.dot, "--panel": canvas.node.panel, "--ink": canvas.node.text, "--muted": canvas.node.muted, "--line": canvas.node.stroke, "--blue": token.blue } as CSSProperties;

    useLayoutEffect(() => {
        const container = host.current!;
        draw.current = createFilm(container, lesson, item.targets);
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
    }, [lesson, item]);
    useLayoutEffect(() => {
        draw.current(practice === null ? time : item.frames[practice] ?? 1, practice !== null);
    }, [time, practice, item]);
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

    useEffect(() => {
        if (time === 1) onWatched?.();
    }, [time, onWatched]);

    function advance() {
        if (step === 2) markGuideStep(lesson);
        setPractice(step + 1);
    }
    function dragPosition(event: MouseEvent<HTMLButtonElement>) {
        const rect = host.current!.getBoundingClientRect();
        return { x: (event.clientX - rect.left) * 640 / rect.width, y: (event.clientY - rect.top) * 360 / rect.height };
    }
    function validDrop(event: MouseEvent<HTMLButtonElement>) {
        if (!event.detail || endLeft === undefined || endTop === undefined) return true;
        const { x, y } = dragPosition(event);
        if (x < 0 || x > 640 || y < 0 || y > 360) return false;
        if (lesson === "connect") {
            const [centerX, centerY, nodeWidth, nodeHeight] = item.targets[2];
            return Math.hypot(x - endLeft, y - endTop) <= 26 || (Math.abs(x - centerX) <= nodeWidth / 2 && Math.abs(y - centerY) <= nodeHeight / 2);
        }
        if (lesson === "link") return x > left + 32;
        if (lesson === "select" && step === 1) return x >= 468 && y >= 243;
        if (lesson === "select") return x > left + 48 && Math.abs(y - top) <= height / 2;
        return Math.abs(x - endLeft) <= width / 2 && Math.abs(y - endTop) <= height / 2;
    }
    useEffect(() => {
        if (practice === null || finished) return;
        const key = lesson === "copy" ? ["", "c", "v"][step] : lesson === "group" && step === 2 ? "g" : "";
        if (!key) return;
        const handleKey = (event: KeyboardEvent) => {
            if (event.repeat || !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== key) return;
            event.preventDefault();
            advance();
        };
        window.addEventListener("keydown", handleKey);
        return () => window.removeEventListener("keydown", handleKey);
    }, [practice, finished, lesson, step]);
    function replay() {
        start.current = performance.now();
        setPractice(null);
        setTime(0);
        setPlaying(true);
    }

    return (
        <div className="min-w-0" data-canvas-no-zoom>
            <div className="relative aspect-video overflow-hidden rounded-lg border" style={{ ...colors, borderColor: canvas.node.stroke }}>
                <div className="size-full" ref={host} style={{ visibility: status === "ready" ? "visible" : "hidden" }} />
                {status !== "ready" && <span role="status" className="absolute inset-0 grid place-items-center">{status === "loading" ? "正在加载演示…" : "演示图片加载失败，请重新打开"}</span>}
                {practice !== null && !finished && (lesson === "angle" && step === 1 ? (
                    <input type="range" min="0" max="45" defaultValue="0" aria-label="左右角度" className="absolute -translate-y-1/2 cursor-pointer" style={{ left: "66.6%", top: "44.44%", width: "17.5%", accentColor: token.blue }} onChange={(event) => {
                        const value = Number(event.target.value);
                        draw.current(0.39 + 0.21 * value / 45, true);
                        if (value === 45) advance();
                    }} />
                ) : (
                    <button key={step} type="button" aria-label={item.steps[step]} className="absolute -translate-x-1/2 -translate-y-1/2 touch-none rounded-xl border-2 border-dashed motion-safe:animate-pulse" style={{ ...target, borderColor: token.blue }}
                        onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
                        onPointerMove={(event) => {
                            if (endLeft === undefined || endTop === undefined || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
                            const { x, y } = dragPosition(event);
                            const ratioX = (x - left) / (endLeft - left);
                            const ratioY = endTop === top || lesson === "link" ? ratioX : (y - top) / (endTop - top);
                            const ratio = Math.max(0, Math.min(0.999, ratioX, ratioY));
                            draw.current(lesson === "link" ? 0.145 + 0.155 * ratio : step * 0.32 + 0.13 + 0.11 * ratio, true);
                        }}
                        onPointerCancel={() => draw.current(item.frames[step], true)}
                        onClick={(event) => {
                            if (!validDrop(event)) draw.current(item.frames[step], true);
                            else advance();
                        }} />
                ))}
                {compact && status === "ready" && <Button className="!absolute right-2 bottom-2" size="small" shape="circle" aria-label={time === 1 ? "重新播放" : playing ? "暂停演示" : "播放演示"} icon={time === 1 ? <RotateCcw size={14} /> : playing ? <Pause size={14} /> : <Play size={14} />} onClick={() => time === 1 ? replay() : setPlaying(!playing)} />}
            </div>
            {!compact && <div className={status === "ready" ? undefined : "invisible"}>
                {practice === null && <div className="my-2 flex items-center gap-2 text-xs tabular-nums">
                    <Button type="text" aria-label={playing ? "暂停演示" : "播放演示"} icon={playing ? <Pause size={16} /> : <Play size={16} />} onClick={() => time === 1 ? replay() : setPlaying(!playing)} />
                    <input type="range" className="min-w-0 flex-1" aria-label="演示进度" min="0" max="1" step="0.001" value={time} onChange={(event) => { setPlaying(false); setTime(Number(event.target.value)); }} />
                    0:0{Math.floor(time * item.seconds)} / 0:0{item.seconds}
                    <Button type="text" aria-label="重播" icon={<RotateCcw size={16} />} onClick={replay} />
                </div>}
                <div className="my-3 font-medium" aria-live="polite">{finished ? `${item.title}练习完成` : `${step + 1} / 3　${item.steps[step]}`}</div>
                <div className="flex items-center justify-between gap-2">
                    <span className="text-xs" style={{ color: token.colorTextSecondary }}>{(groups.图片编辑.includes(lesson) || lesson === "reversePrompt" || lesson === "saveAsset") && "图片工具栏或「更多」 · "}示例练习，不消耗额度</span>
                    {practice === null ? <Button type="primary" icon={<ArrowRight size={16} />} onClick={() => { setPlaying(false); setPractice(0); }}>自己试试</Button> : <Button icon={<RotateCcw size={16} />} onClick={replay}>再看演示</Button>}
                </div>
            </div>}
        </div>
    );
}
