"use client";

import { useState } from "react";
import { Button, InputNumber, Modal } from "antd";

import { validateVideoTrimRange } from "../utils/canvas-video-export";

export default function CanvasVideoTrimDialog({ title, src, onClose, onConfirm }: {
    title: string;
    src: string;
    onClose: () => void;
    onConfirm: (start: number, end: number) => Promise<void>;
}) {
    const [start, setStart] = useState(0);
    const [duration, setDuration] = useState(0);
    const [end, setEnd] = useState(0);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const invalid = validateVideoTrimRange(start, end, duration || end || 0);

    return <Modal title={`裁剪视频片段 · ${title || "未命名"}`} open onCancel={() => { if (!busy) onClose(); }} closable={!busy} keyboard={!busy} width={520}
        footer={<div className="flex items-center justify-between gap-3"><span className="text-xs text-muted-foreground">{error || invalid}</span><div className="flex gap-2"><Button onClick={onClose} disabled={busy}>取消</Button><Button type="primary" loading={busy} disabled={Boolean(invalid)} onClick={async () => {
            setBusy(true);
            setError("");
            try { await onConfirm(start, end); onClose(); }
            catch (err) { setError(err instanceof Error ? err.message : "裁剪失败"); setBusy(false); }
        }}>裁剪并生成新视频</Button></div></div>}>
        <video src={src} controls playsInline preload="metadata" className="mb-3 max-h-64 w-full rounded-lg bg-black"
            onLoadedMetadata={(event) => { const value = event.currentTarget.duration; if (Number.isFinite(value) && value > 0) { setDuration(value); setEnd(Number(value.toFixed(2))); } }} />
        <div className="flex items-center gap-3 text-sm">
            <label className="flex items-center gap-2">开始（秒）<InputNumber min={0} max={end || undefined} step={0.1} value={start} onChange={(value) => setStart(Number(value || 0))} /></label>
            <label className="flex items-center gap-2">结束（秒）<InputNumber min={0.5} step={0.1} value={end} onChange={(value) => setEnd(Number(value || 0))} /></label>
            {duration > 0 ? <span className="text-xs text-muted-foreground">总长 {duration.toFixed(1)}s</span> : null}
        </div>
    </Modal>;
}
