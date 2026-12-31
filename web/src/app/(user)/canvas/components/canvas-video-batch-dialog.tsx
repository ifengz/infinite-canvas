"use client";

import { useState } from "react";
import { Button, Modal } from "antd";

import { canvasThemes } from "@/lib/canvas-theme";
import { useThemeStore } from "@/stores/use-theme-store";

export type VideoBatchSource = { id: string; title: string; prompt: string; preview: string };

export default function CanvasVideoBatchDialog({ mode, items, onClose, onSubmit }: {
    mode: "image" | "video";
    items: VideoBatchSource[];
    onClose: () => void;
    onSubmit: (prompts: Record<string, string>) => Promise<void>;
}) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const [prompts, setPrompts] = useState<Record<string, string>>(() => Object.fromEntries(items.map((item) => [item.id, item.prompt])));
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState("");
    const valid = items.every((item) => prompts[item.id]?.trim());

    return <Modal title={mode === "image" ? `批量图生视频（${items.length} 张首帧）` : `批量重拍镜头（${items.length} 个）`} open onCancel={() => { if (!submitting) onClose(); }} closable={!submitting} keyboard={!submitting} width={760}
        footer={<div className="flex items-center justify-between gap-3">
            <span className="text-xs" style={{ color: theme.node.muted }}>{error || (mode === "image" ? "每张图生成 1 个视频节点并作为参考图；可逐条改提示词。" : "每个镜头按当前参考与参数各生成一个新视频，不覆盖原镜头。")}</span>
            <div className="flex gap-2"><Button onClick={onClose} disabled={submitting}>取消</Button><Button type="primary" loading={submitting} disabled={!valid} onClick={async () => {
                setSubmitting(true);
                setError("");
                try { await onSubmit(prompts); onClose(); }
                catch (err) { setError(err instanceof Error ? err.message : "提交失败"); setSubmitting(false); }
            }}>确认提交 {items.length} 个任务</Button></div>
        </div>}>
        <div className="thin-scrollbar max-h-[62vh] space-y-2 overflow-y-auto" style={{ color: theme.node.text }}>
            {items.map((item, index) => (
                <div key={item.id} className="flex items-start gap-3 rounded-lg border p-2" style={{ borderColor: theme.toolbar.border, background: theme.node.fill }}>
                    <div className="relative size-14 shrink-0 overflow-hidden rounded-md bg-black">
                        {mode === "image" ? <img src={item.preview} alt={item.title} className="size-full object-cover" /> : <video src={item.preview} muted playsInline preload="metadata" className="size-full object-cover" />}
                    </div>
                    <div className="min-w-0 flex-1 space-y-1">
                        <div className="truncate text-xs font-medium">镜头 {index + 1} · {item.title || "未命名"}</div>
                        <textarea value={prompts[item.id] || ""} onChange={(event) => setPrompts((prev) => ({ ...prev, [item.id]: event.target.value }))}
                            rows={2} placeholder="填写这个镜头的动作与运镜提示词"
                            className="thin-scrollbar w-full resize-y rounded-md border bg-transparent px-2 py-1 text-xs outline-none"
                            style={{ borderColor: theme.toolbar.border, color: theme.node.text }} />
                    </div>
                </div>
            ))}
        </div>
    </Modal>;
}
