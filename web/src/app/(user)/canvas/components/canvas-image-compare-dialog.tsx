"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";
import { Button, Modal, Slider } from "antd";
import { canvasThemes } from "@/lib/canvas-theme";
import { useThemeStore } from "@/stores/use-theme-store";
import { getProxyUrl } from "@/services/image-storage";

export type CompareImage = { title: string; src: string };

const origin = { x: 0, y: 0 };

export default function CanvasImageCompareDialog({ images, onClose }: { images: [CompareImage, CompareImage]; onClose: () => void }) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const [split, setSplit] = useState(50);
    const [zoom, setZoom] = useState(100);
    const [pan, setPan] = useState(origin);
    const [swapped, setSwapped] = useState(false);
    const [failed, setFailed] = useState([false, false]);
    const drag = useRef<{ id: number; move: (x: number, y: number) => void } | null>(null);
    const frame = useRef(0);
    useEffect(() => () => cancelAnimationFrame(frame.current), []);
    const left = swapped ? 1 : 0;
    const right = 1 - left;

    const startDrag = (event: PointerEvent<HTMLDivElement>) => {
        if (event.button !== 0 || !event.isPrimary) return;
        const { currentTarget, clientX, clientY, pointerId } = event;
        const bounds = currentTarget.getBoundingClientRect();
        const divider = (event.target as Element).closest("[data-divider]");
        (divider ?? currentTarget).setPointerCapture(pointerId);
        if (zoom <= 100 || divider) {
            const move = (x: number) => setSplit(Math.max(0, Math.min(100, (x - bounds.left) / bounds.width * 100)));
            drag.current = { id: pointerId, move };
            move(clientX);
            return;
        }
        const limit = (value: number) => Math.max((100 - zoom) / 2, Math.min((zoom - 100) / 2, value));
        drag.current = { id: pointerId, move: (x, y) => setPan({
            x: limit(pan.x + (x - clientX) / bounds.width * 100),
            y: limit(pan.y + (y - clientY) / bounds.height * 100),
        }) };
    };
    const changeZoom = (value: number) => {
        setZoom(value);
        if (value <= 100) setPan(origin);
        else if (value < zoom) setPan({ x: pan.x * (value - 100) / (zoom - 100), y: pan.y * (value - 100) / (zoom - 100) });
    };

    return <Modal title="图片对比" open onCancel={onClose} footer={null} width="min(1000px, 95vw)" destroyOnHidden>
        <div className="mb-2 flex items-center gap-3 text-sm" style={{ color: theme.node.text }}>
            <span className="flex-1 truncate" title={images[left].title}>左图 · {images[left].title}</span>
            <Button size="small" onClick={() => setSwapped(value => !value)}>交换左右</Button>
            <span className="flex-1 truncate text-right" title={images[right].title}>右图 · {images[right].title}</span>
        </div>
        <div className="relative h-[60vh] touch-none select-none overflow-hidden rounded-lg" style={{ background: theme.node.fill, cursor: zoom > 100 ? "grab" : "ew-resize" }}
            onPointerDown={startDrag}
            onPointerMove={({ pointerId, clientX, clientY }) => {
                if (drag.current?.id !== pointerId) return;
                cancelAnimationFrame(frame.current);
                frame.current = requestAnimationFrame(() => drag.current?.move(clientX, clientY));
            }}
            onPointerUp={({ pointerId, clientX, clientY }) => {
                if (drag.current?.id === pointerId) drag.current.move(clientX, clientY);
            }}
            onLostPointerCapture={({ pointerId }) => {
                if (drag.current?.id !== pointerId) return;
                cancelAnimationFrame(frame.current);
                drag.current = null;
            }}>
            {images.map((image, index) => <div key={index} className="absolute inset-0 overflow-hidden"
                style={{ clipPath: index === left ? `inset(0 ${100 - split}% 0 0)` : `inset(0 0 0 ${split}%)` }}>
                {failed[index] ? <div role="alert" className="flex h-full items-center justify-center" style={{ color: theme.node.text }}>{image.title} 加载失败</div>
                    : <img src={getProxyUrl(image.src)} alt={(index === left ? "左图 " : "右图 ") + image.title} draggable={false}
                        className="h-full w-full object-contain" style={{ transform: `translate(${pan.x}%, ${pan.y}%) scale(${zoom / 100})` }}
                        onError={() => setFailed(prev => prev.map((value, i) => i === index || value))} />}
            </div>)}
            <div data-divider="" title="拖动分割线，双击居中" className="absolute inset-y-0 flex w-6 -translate-x-1/2 cursor-ew-resize justify-center"
                style={{ left: split + "%" }} onDoubleClick={() => setSplit(50)}>
                <div className="h-full w-0.5" style={{ background: theme.node.activeStroke }} />
            </div>
        </div>
        <div className="mt-3 flex items-center gap-3 text-sm" style={{ color: theme.node.text }}>
            <span>对比位置</span>
            <Slider className="flex-1" ariaLabelForHandle="对比位置" min={0} max={100} value={split} onChange={setSplit} />
        </div>
        <div className="mt-4 flex items-center gap-3 text-sm" style={{ color: theme.node.text }}>
            <span>同步缩放</span>
            <Slider className="flex-1" ariaLabelForHandle="同步缩放" min={50} max={300} value={zoom} onChange={changeZoom} />
            <span>{zoom}%</span>
            <Button onClick={() => { setSplit(50); changeZoom(100); }}>复位</Button>
        </div>
    </Modal>;
}
