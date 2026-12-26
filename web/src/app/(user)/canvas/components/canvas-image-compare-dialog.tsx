"use client";

import { useState } from "react";
import { Modal } from "antd";
import { canvasThemes } from "@/lib/canvas-theme";
import { useThemeStore } from "@/stores/use-theme-store";
import { getProxyUrl } from "@/services/image-storage";

export default function CanvasImageCompareDialog({ images, onClose }: { images: [string, string]; onClose: () => void }) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const [split, setSplit] = useState(50);
    const [zoom, setZoom] = useState(100);
    const [failed, setFailed] = useState<[boolean, boolean]>([false, false]);
    const imageStyle = { width: "100%", height: "100%", objectFit: "contain" as const, transform: `scale(${zoom / 100})` };

    return <Modal title="图片对比" open onCancel={onClose} footer={null} width="min(1000px, 95vw)" destroyOnHidden>
        <div className="relative h-[60vh] overflow-hidden rounded-lg" style={{ background: theme.node.fill }}>
            {failed[0] ? <div role="alert" className="flex h-full items-center justify-center" style={{ color: theme.node.text }}>图片一加载失败</div> : <img src={getProxyUrl(images[0])} alt="对比图片一" style={imageStyle} draggable={false} onError={() => setFailed(([_, second]) => [true, second])} />}
            <div className="absolute inset-0 overflow-hidden" style={{ clipPath: `inset(0 ${100 - split}% 0 0)`, background: theme.node.fill }}>
                {failed[1] ? <div role="alert" className="flex h-full items-center justify-center" style={{ color: theme.node.text }}>图片二加载失败</div> : <img src={getProxyUrl(images[1])} alt="对比图片二" style={imageStyle} draggable={false} onError={() => setFailed(([first]) => [first, true])} />}
            </div>
            <div className="pointer-events-none absolute inset-y-0 w-0.5" style={{ left: `${split}%`, background: theme.node.activeStroke }} />
            <input aria-label="对比位置" type="range" min="0" max="100" value={split} onChange={(event) => setSplit(Number(event.target.value))} className="absolute inset-0 h-full w-full cursor-ew-resize opacity-0" />
        </div>
        <div className="mt-4 flex items-center gap-3 text-sm" style={{ color: theme.node.text }}>
            <span>同步缩放</span>
            <input aria-label="同步缩放" type="range" min="50" max="300" value={zoom} onChange={(event) => setZoom(Number(event.target.value))} className="flex-1" />
            <span>{zoom}%</span>
            <button type="button" onClick={() => { setSplit(50); setZoom(100); }}>复位</button>
        </div>
    </Modal>;
}
