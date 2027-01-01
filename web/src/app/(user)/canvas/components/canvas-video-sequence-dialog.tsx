"use client";

import { Download, Play } from "lucide-react";
import { saveAs } from "file-saver";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Checkbox, Modal, Select } from "antd";

import { canvasThemes } from "@/lib/canvas-theme";
import { useThemeStore } from "@/stores/use-theme-store";
import { exportVideoSequenceMp4, type SequenceExportRatio } from "../utils/canvas-video-export";

export type CanvasVideoSequenceItem = {
    id: string;
    title: string;
    prompt?: string;
    src: string;
    seconds?: string;
    position: { x: number; y: number };
};

function secondsFromValue(value?: string) {
    const seconds = Number(value);
    return Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
}

function formatDuration(seconds: number) {
    const total = Math.max(0, Math.round(seconds));
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

export default function CanvasVideoSequenceDialog({ videos, onClose }: { videos: CanvasVideoSequenceItem[]; onClose: () => void }) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const ordered = useMemo(() => [...videos].sort((left, right) => left.position.x - right.position.x || left.position.y - right.position.y), [videos]);
    const [index, setIndex] = useState(0);
    const [durations, setDurations] = useState<Record<string, number>>(() => Object.fromEntries(ordered.map((item) => [item.id, secondsFromValue(item.seconds)])));
    const [autoPlay, setAutoPlay] = useState(false);
    const [playing, setPlaying] = useState(false);
    const [currentTime, setCurrentTime] = useState(0);
    const [failed, setFailed] = useState(false);
    const [exportRatio, setExportRatio] = useState<SequenceExportRatio>("16:9");
    const [includeAudio, setIncludeAudio] = useState(true);
    const [exporting, setExporting] = useState(false);
    const [exportLabel, setExportLabel] = useState("");
    const videoRef = useRef<HTMLVideoElement | null>(null);
    const exportAbortRef = useRef<AbortController | null>(null);
    const closeDialog = () => {
        exportAbortRef.current?.abort();
        onClose();
    };
    const current = ordered[index];

    useEffect(() => {
        setCurrentTime(0);
        setFailed(false);
    }, [index]);

    useEffect(() => {
        if (!autoPlay) return;
        void videoRef.current?.play().catch(() => setPlaying(false));
    }, [index, autoPlay]);

    useEffect(() => () => exportAbortRef.current?.abort(), []);

    if (!current) return null;
    const durationOf = (item: CanvasVideoSequenceItem) => durations[item.id] || secondsFromValue(item.seconds);
    const totalDuration = ordered.reduce((total, item) => total + durationOf(item), 0);
    const currentDuration = durationOf(current);
    const progress = currentDuration ? Math.min(100, currentTime / currentDuration * 100) : 0;

    const selectClip = (nextIndex: number) => {
        setAutoPlay(true);
        setPlaying(true);
        if (nextIndex !== index) {
            setIndex(nextIndex);
            return;
        }
        const video = videoRef.current;
        if (!video) return;
        video.currentTime = 0;
        void video.play().catch(() => setPlaying(false));
    };
    const playAll = () => {
        setAutoPlay(true);
        setPlaying(true);
        if (index !== 0) {
            setIndex(0);
            return;
        }
        const video = videoRef.current;
        if (!video) return;
        video.currentTime = 0;
        void video.play().catch(() => setPlaying(false));
    };

    return <Modal title={<div className="flex items-center gap-2">视频分镜<span className="text-xs font-normal opacity-60">{ordered.length} 个镜头</span></div>} open onCancel={closeDialog} footer={null} width="min(1080px, 96vw)" destroyOnHidden>
        <div className="thin-scrollbar max-h-[calc(100dvh-180px)] space-y-3 overflow-y-auto pr-1" style={{ color: theme.node.text }}>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="opacity-75">按画布从左到右排列 · 总时长 {formatDuration(totalDuration)}</span>
                <div className="flex flex-wrap items-center gap-2">
                    <Button size="small" type="primary" icon={<Play className="size-3.5" />} disabled={exporting} onClick={playAll}>{playing ? "从头连续播放" : "连续播放"}</Button>
                    <Select size="small" className="w-28" value={exportRatio} disabled={exporting} onChange={setExportRatio} options={[
                        { value: "16:9", label: "横版 16:9" },
                        { value: "1:1", label: "方图 1:1" },
                        { value: "9:16", label: "竖版 9:16" },
                        { value: "original", label: "原首段尺寸" },
                    ]} />
                    <Checkbox checked={includeAudio} disabled={exporting} onChange={(event) => setIncludeAudio(event.target.checked)}>保留声音</Checkbox>
                    <Button size="small" icon={<Download className="size-3.5" />} loading={exporting} onClick={async () => {
                        const controller = new AbortController();
                        exportAbortRef.current = controller;
                        setExporting(true);
                        setExportLabel("准备下载与编码…");
                        try {
                            const blob = await exportVideoSequenceMp4(ordered.map((item) => item.src), exportRatio, includeAudio, setExportLabel, controller.signal);
                            if (controller.signal.aborted) return;
                            saveAs(blob, `${ordered.length}镜头成片.mp4`);
                            setExportLabel("已导出 MP4");
                        } catch (err) {
                            if (!controller.signal.aborted) setExportLabel(err instanceof Error ? `导出失败：${err.message}` : "导出失败");
                        } finally {
                            if (!controller.signal.aborted) setExporting(false);
                        }
                    }}>导出 MP4</Button>
                </div>
            </div>
            {exportLabel ? <div className={`text-xs ${exportLabel.startsWith("导出失败") ? "text-red-500" : "opacity-65"}`}>{exportLabel}</div> : null}
            <div className="relative overflow-hidden rounded-xl border bg-black" style={{ borderColor: theme.toolbar.border }}>
                <video key={current.id} ref={videoRef} src={current.src} controls playsInline autoPlay={autoPlay} className="mx-auto max-h-[50vh] w-full object-contain"
                    onLoadedMetadata={(event) => {
                        const value = event.currentTarget.duration;
                        if (!Number.isFinite(value) || value <= 0) return;
                        setDurations((previous) => ({ ...previous, [current.id]: value }));
                    }}
                    onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
                    onPlay={() => setPlaying(true)}
                    onPause={() => setPlaying(false)}
                    onEnded={() => {
                        if (index < ordered.length - 1) {
                            setIndex(index + 1);
                            setAutoPlay(true);
                        } else setPlaying(false);
                    }}
                    onError={() => setFailed(true)}
                />
                <span className="pointer-events-none absolute left-3 top-3 rounded-full bg-black/65 px-2.5 py-1 text-xs text-white">镜头 {index + 1} / {ordered.length}</span>
                {failed ? <div role="alert" className="absolute inset-0 flex items-center justify-center bg-black/75 text-sm text-white">当前视频无法播放，请检查节点视频地址</div> : null}
            </div>
            <div>
                <div className="mb-1 flex items-center justify-between gap-3 text-xs">
                    <span className="truncate opacity-80">{current.title || `镜头 ${index + 1}`}</span>
                    <span className="shrink-0 tabular-nums opacity-60">{formatDuration(currentTime)} / {formatDuration(currentDuration)}</span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full" style={{ background: theme.toolbar.border }}>
                    <div className="h-full rounded-full transition-[width] duration-200" style={{ width: `${progress}%`, background: theme.node.activeStroke }} />
                </div>
            </div>
            {current.prompt?.trim() ? <div className="rounded-lg border px-3 py-2 text-xs leading-5" style={{ borderColor: theme.toolbar.border, background: theme.node.fill, color: theme.node.text }}>{current.prompt}</div> : null}
            <div className="thin-scrollbar flex gap-2 overflow-x-auto pb-1">
                {ordered.map((item, itemIndex) => {
                    const active = itemIndex === index;
                    return <button key={item.id} type="button" onClick={() => selectClip(itemIndex)}
                        className="w-44 shrink-0 cursor-pointer overflow-hidden rounded-lg border text-left transition hover:opacity-90"
                        style={{ borderColor: active ? theme.node.activeStroke : theme.toolbar.border, background: theme.node.fill, boxShadow: active ? `0 0 0 1px ${theme.node.activeStroke}` : undefined }}>
                        <div className="relative aspect-video overflow-hidden bg-black">
                            <video src={item.src} muted playsInline preload="metadata" className="size-full object-cover"
                                onLoadedMetadata={(event) => {
                                    const value = event.currentTarget.duration;
                                    if (!Number.isFinite(value) || value <= 0) return;
                                    setDurations((previous) => previous[item.id] === value ? previous : { ...previous, [item.id]: value });
                                }} />
                            <span className="absolute left-1.5 top-1.5 rounded bg-black/65 px-1.5 py-0.5 text-[10px] tabular-nums text-white">{String(itemIndex + 1).padStart(2, "0")}</span>
                            <span className="absolute bottom-1.5 right-1.5 rounded bg-black/65 px-1.5 py-0.5 text-[10px] tabular-nums text-white">{formatDuration(durationOf(item))}</span>
                        </div>
                        <div className="space-y-0.5 p-2">
                            <div className="truncate text-xs font-medium">{item.title || `镜头 ${itemIndex + 1}`}</div>
                            <div className="line-clamp-2 min-h-8 text-[11px] leading-4 opacity-65">{item.prompt || "未填写提示词"}</div>
                        </div>
                    </button>;
                })}
            </div>
            <div className="text-[11px] opacity-55">按画布节点从左到右排列；拖动节点位置后可重新打开调整镜头顺序。</div>
        </div>
    </Modal>;
}
