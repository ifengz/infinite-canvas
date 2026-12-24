"use client";

import { Button, Input, Modal } from "antd";
import { Brush, Images } from "lucide-react";
import { useState } from "react";
import { imageToolSuggestion, productImageDraft } from "@/lib/image-reference-prompt";

const productViews = [
    "白底主图，商品完整居中，保留自然阴影",
    "使用场景图，展示商品的实际用途，比例真实",
    "细节特写，突出参考图中可见的材质和工艺",
];

export function ProductImageAction({ suggestion, onMaskEdit, onGenerate }: {
    suggestion: NonNullable<ReturnType<typeof imageToolSuggestion>>;
    onMaskEdit: (prompt: string) => void;
    onGenerate: (prompts: string[]) => void;
}) {
    const { tool, text } = suggestion;
    const [open, setOpen] = useState(false);
    const [common, setCommon] = useState("");
    const [items, setItems] = useState("");
    if (tool === "涂选区域修改") {
        return <Button type="link" size="small" icon={<Brush size={14} />} onClick={() => onMaskEdit(text)}>{tool}</Button>;
    }
    const sku = tool === "SKU 批量替换";
    const start = () => {
        const draft = sku ? productImageDraft(text) : { common: text, items: productViews.join("\n") };
        setItems(draft.items);
        setCommon(draft.common);
        setOpen(true);
    };
    const lines = items.split("\n").map(line => line.trim()).filter(Boolean);
    const invalid = new Set(lines).size !== lines.length ? "有重复的要求，请每行填写一个不同的版本" : lines.length > 10 ? "每批最多 10 张" : "";
    const submit = () => {
        if (invalid || !lines.length) return;
        const rule = sku ? "仅替换指定属性，保持原图的构图、背景和光影。" : "保持同一商品和统一视觉风格，仅展示有依据的细节。";
        const prompts = lines.map(line => [line, common.trim(), rule + "保留商品结构、比例、Logo 和原有文字。仅输出第一行要求的一张独立商品图，禁止拼图。"].filter(Boolean).join("\n"));
        setOpen(false);
        onGenerate(prompts);
    };
    return <>
        <Button type="link" size="small" icon={<Images size={14} />} onClick={start}>{tool}</Button>
        <Modal title={tool} open={open} onCancel={() => setOpen(false)} onOk={submit} okText={`确认生成 ${lines.length} 张`} cancelText="取消" okButtonProps={{ disabled: !!invalid || !lines.length }}>
            <div className="space-y-4 py-2" data-canvas-no-zoom onWheel={event => event.stopPropagation()}>
                <label className="block space-y-1"><span>共同要求</span>
                    <Input.TextArea value={common} onChange={event => setCommon(event.target.value)} autoSize={{ minRows: 2, maxRows: 5 }} />
                </label>
                <label className="block space-y-1"><span>{sku ? "颜色或规格" : "每张图的用途和要求"} · 每行生成一张</span>
                    <Input.TextArea value={items} onChange={event => setItems(event.target.value)} placeholder={sku ? "哑光黑\n奶油白" : "白底主图\n场景图"} autoSize={{ minRows: 4, maxRows: 10 }} />
                </label>
                {invalid ? <div role="alert">{invalid}</div> : <div className="text-xs opacity-75">每张图都使用同一张商品参考图，出图后请核对商品细节和文字。</div>}
            </div>
        </Modal>
    </>;
}
