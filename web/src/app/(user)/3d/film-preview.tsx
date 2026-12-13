import { Player, type PlayerRef } from "@remotion/player";
import { useCurrentFrame, useVideoConfig } from "remotion";
import { useEffect, useRef } from "react";
import { lengthOf, type Range, type Shot } from "./storyboard";

type Film = { images: string[]; shots: Shot[] };

function Composition({ images, shots }: Film) {
    const { width, height, fps } = useVideoConfig();
    let frame = useCurrentFrame();
    const shot = shots.find(item => {
        if (frame < item.seconds * fps) return true;
        frame -= item.seconds * fps;
        return false;
    });
    if (!shot) return null;
    const { motion, caption } = shot;
    const time = (frame + (shot.offset ?? 0) * fps) / ((shot.duration ?? shot.seconds) * fps - 1);
    const scale = motion === "still" ? 1 : motion === "in" ? 1 + time * .15 : motion === "out" ? 1.15 - time * .15 : 1.15;
    const shift = (motion === "left" ? .5 - time : motion === "right" ? time - .5 : 0) * width * .15;
    const fontSize = Math.round(Math.min(Math.min(width, height) * .05, width * .88 / Array.from(caption).length));
    return <div style={{ width, height, overflow: "hidden", background: "white" }}>
        <img alt="商品画面" src={images[shot.image]} style={{ width, height, objectFit: "contain", transform: `translateX(${shift}px) scale(${scale})` }} />
        {caption && <div style={{ position: "absolute", bottom: "7%", left: "50%", transform: "translateX(-50%)", fontSize, fontFamily: "Microsoft YaHei, sans-serif", lineHeight: 1.1, padding: Math.round(fontSize * .3), background: "rgba(0,0,0,.68)", color: "white", whiteSpace: "pre" }}>{caption}</div>}
    </div>;
}

export function FilmPreview({ images, shots, width, height, range, select }: Film & {
    width: number; height: number; range: Range | null; select: (range: Range | null) => void;
}) {
    const player = useRef<PlayerRef>(null);
    const start = useRef<number | null>(null);
    const endFrame = useRef<number | null>(null);
    const total = lengthOf(shots);
    useEffect(() => {
        const preview = player.current;
        if (!preview) return;
        endFrame.current = null;
        preview.pause();
        preview.seekTo((range?.start ?? 0) * 25);
        const stop = () => {
            if (endFrame.current === null || preview.getCurrentFrame() < endFrame.current) return;
            const last = endFrame.current;
            endFrame.current = null;
            preview.pause();
            preview.seekTo(last);
        };
        preview.addEventListener("frameupdate", stop);
        return () => preview.removeEventListener("frameupdate", stop);
    }, [range, shots]);
    const ratio = width / height;
    return <>
        <div className="@container/preview grid min-h-40 flex-1 place-items-center overflow-hidden [container-type:size]">
            <Player ref={player} component={Composition} inputProps={{ images, shots }} compositionWidth={width} compositionHeight={height}
                durationInFrames={total * 25} fps={25} controls showVolumeControls={false} style={{ width: `min(100%, ${100 * ratio}cqh)`, aspectRatio: ratio, borderRadius: 8 }} />
        </div>
        <div className="flex items-center gap-2 text-xs tabular-nums">
            <span className="mr-auto">{range ? `选段 ${range.start}–${range.end} 秒` : `全片 · ${total} 秒`}</span>
            {range && <button className="hover:underline" onClick={() => select(null)}>取消选段</button>}
            <button className="font-medium hover:underline" onClick={() => {
                endFrame.current = range ? range.end * 25 - 1 : null;
                player.current?.seekTo((range?.start ?? 0) * 25);
                player.current?.play();
            }}>{range ? "播放选段" : "从头播放"}</button>
        </div>
        <div aria-label="分镜时间轴" title="点击选镜头，拖动选时间段" className="relative flex h-14 shrink-0 touch-none select-none overflow-hidden rounded-lg bg-muted"
            onPointerDown={event => {
                if (event.button !== 0) return;
                start.current = event.clientX;
                event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerCancel={() => { start.current = null; }}
            onPointerUp={event => {
                const from = start.current;
                start.current = null;
                if (from === null) return;
                const rect = event.currentTarget.getBoundingClientRect();
                const second = (pixel: number) => Math.min(total, Math.max(0, Math.round((pixel - rect.left) * total / rect.width)));
                const first = second(Math.min(from, event.clientX));
                const last = second(Math.max(from, event.clientX));
                if (first < last && Math.abs(from - event.clientX) > 5) select({ start: first, end: last });
                else {
                    const point = (from - rect.left) * total / rect.width;
                    const index = shots.findIndex((_, position) => point < lengthOf(shots.slice(0, position + 1)));
                    if (index >= 0) select({ start: lengthOf(shots.slice(0, index)), end: lengthOf(shots.slice(0, index + 1)) });
                }
            }}>
            {shots.map((shot, index) => {
                const before = lengthOf(shots.slice(0, index));
                return <button key={index} aria-label={`镜头 ${index + 1}，${before} 至 ${before + shot.seconds} 秒`} className="relative min-w-0 cursor-crosshair overflow-hidden border-r border-background bg-background" style={{ flex: shot.seconds }}
                    onClick={event => { if (!event.detail) select({ start: before, end: before + shot.seconds }); }}>
                    <img src={images[shot.image]} alt="" className="pointer-events-none size-full object-cover" />
                    <span className="pointer-events-none absolute bottom-1 left-1 rounded bg-black/65 px-1 text-xs text-white">{shot.seconds}s</span>
                </button>;
            })}
            {range && <div className="pointer-events-none absolute inset-y-0 rounded border-2 border-primary bg-primary/10 shadow-[0_0_0_100vw_#0004]" style={{ left: `${range.start / total * 100}%`, width: `${(range.end - range.start) / total * 100}%` }} />}
        </div>
    </>;
}
