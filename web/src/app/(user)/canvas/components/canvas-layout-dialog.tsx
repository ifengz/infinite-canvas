"use client";

import { useEffect, useState } from "react";
import { Button, Modal, Segmented, Slider } from "antd";
import { LayoutTemplate } from "lucide-react";

import { readImageMeta } from "@/lib/image-utils";

type Ratio = "original" | "1:1" | "4:3" | "3:4" | "16:9";

export type CanvasLayoutParams = { background: string; width?: number; height?: number; scale: number; shadowOpacity: number };

const ratios: Array<{ label: string; value: Ratio }> = [
    { label: "原比例", value: "original" },
    { label: "1:1", value: "1:1" },
    { label: "4:3", value: "4:3" },
    { label: "3:4", value: "3:4" },
    { label: "16:9", value: "16:9" },
];

export function CanvasNodeLayoutDialog({ dataUrl, open, onClose, onConfirm }: { dataUrl: string; open: boolean; onClose: () => void; onConfirm: (params: CanvasLayoutParams) => void | Promise<void> }) {
    const [image, setImage] = useState<{ width: number; height: number } | null>(null);
    const [ratio, setRatio] = useState<Ratio>("1:1");
    const [background, setBackground] = useState("#ffffff");
    const [scale, setScale] = useState(0.85);
    const [shadowOpacity, setShadowOpacity] = useState(0.2);
    const [submitting, setSubmitting] = useState(false);

    useEffect(() => {
        if (!open) return;
        setRatio("1:1");
        setBackground("#ffffff");
        setScale(0.85);
        setShadowOpacity(0.2);
        setSubmitting(false);
        setImage(null);
        void readImageMeta(dataUrl).then(setImage);
    }, [dataUrl, open]);

    const size = (() => {
        if (!image) return null;
        const longEdge = Math.min(2048, Math.max(512, Math.max(image.width, image.height)));
        if (ratio === "original") return { width: Math.min(4096, image.width), height: Math.min(4096, image.height) };
        const [rw, rh] = ratio.split(":").map(Number);
        return rw >= rh ? { width: Math.round(longEdge), height: Math.round((longEdge * rh) / rw) } : { width: Math.round((longEdge * rw) / rh), height: Math.round(longEdge) };
    })();

    const run = async () => {
        setSubmitting(true);
        try {
            await onConfirm({ background, width: size?.width, height: size?.height, scale, shadowOpacity });
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <Modal title={null} open={open && Boolean(dataUrl)} onCancel={onClose} footer={null} width={520} centered destroyOnHidden>
            <div className="space-y-5">
                <div>
                    <h2 className="text-lg font-semibold">本地排版加底板</h2>
                    <p className="mt-1 text-xs opacity-60">本地合成底色与柔影，生成带图层的新图片节点（可导出 PSD），不调用模型、不消耗算力点。</p>
                </div>
                <div className="space-y-2">
                    <div className="text-sm font-medium opacity-75">画布比例</div>
                    <Segmented block value={ratio} options={ratios} onChange={(value) => setRatio(value as Ratio)} />
                    <div className="text-xs opacity-60">输出尺寸：{size ? `${size.width} × ${size.height} px` : "读取中"}</div>
                </div>
                <div className="flex items-center justify-between gap-3">
                    <span className="text-sm font-medium opacity-75">底板颜色</span>
                    <label className="flex items-center gap-2 text-xs">
                        <input type="color" value={background} onChange={(event) => setBackground(event.target.value)} className="h-8 w-12 cursor-pointer rounded border p-0.5" />
                        {background}
                    </label>
                </div>
                <div className="space-y-1">
                    <div className="flex justify-between text-sm"><span className="opacity-75">主体大小</span><span className="opacity-60">{Math.round(scale * 100)}%</span></div>
                    <Slider min={0.3} max={1} step={0.05} value={scale} onChange={setScale} />
                </div>
                <div className="space-y-1">
                    <div className="flex justify-between text-sm"><span className="opacity-75">底部柔影</span><span className="opacity-60">{shadowOpacity === 0 ? "关闭" : `${Math.round(shadowOpacity * 100)}%`}</span></div>
                    <Slider min={0} max={0.6} step={0.05} value={shadowOpacity} onChange={setShadowOpacity} />
                </div>
                <div className="flex justify-end">
                    <Button type="primary" icon={<LayoutTemplate className="size-4" />} loading={submitting} disabled={!size} onClick={() => void run()}>生成排版</Button>
                </div>
            </div>
        </Modal>
    );
}
