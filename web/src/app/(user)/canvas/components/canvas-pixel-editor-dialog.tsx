"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState, type DragEvent as ReactDragEvent, type PointerEvent as ReactPointerEvent } from "react";
import { Button, Dropdown, Input, InputNumber, Modal, Segmented, Slider, Tooltip } from "antd";
import { ArrowDown, ArrowUp, Brush, Crop, Download, Eraser, Eye, EyeOff, FlipHorizontal, FlipVertical, ImagePlus, Info, Layers, Maximize2, MoreHorizontal, Move, RotateCcw, RotateCw, Trash2, Type, Undo2, X, ZoomIn, ZoomOut } from "lucide-react";

import { readImageMeta } from "@/lib/image-utils";
import type { CanvasNodeLayer } from "../types";
import { buildCanvasNodeLayers } from "../utils/canvas-layers";
import { buildPixelLayerSnapshots, compositePixelLayers, createTextLayerDataUrl, defaultCanvasTransform, defaultColorAdjust, layerHandlePoints, paintCompositeSync, previewToSource, resizeLayerFromCorner, sourceToPreview, transformedSize, type PixelCanvasTransform, type PixelColorAdjust, type PixelCompositeResult, type PixelCorner, type PixelEditLayer } from "../utils/canvas-pixel-edit";

export type PixelEditorConfirmPayload = {
    composite: PixelCompositeResult;
    layers: CanvasNodeLayer[];
};

type Tool = "move" | "eraser" | "text";
type HistoryEntry = { layers: PixelEditLayer[]; adjust: PixelColorAdjust; transform: PixelCanvasTransform };

const iconButton = "grid size-7 shrink-0 place-items-center rounded-lg transition hover:opacity-70 disabled:cursor-not-allowed disabled:opacity-25";
// 预览画布最长边限制：4K 原图不能整张画进预览，否则每次擦除都重绘几千万像素。
const PREVIEW_EDGE = 1400;
// 工作画布相对图片的放大系数：四周留白，图片可在其中自由移动/缩放，导出含留白。
const WORKSPACE_FACTOR = 1.5;
function makeWorkspace(meta: { width: number; height: number }) {
    const width = Math.round(meta.width * WORKSPACE_FACTOR);
    const height = Math.round(meta.height * WORKSPACE_FACTOR);
    return { width, height, x: Math.round((width - meta.width) / 2), y: Math.round((height - meta.height) / 2) };
}

export function CanvasPixelEditorDialog({ dataUrl, open, onClose, onConfirm }: {
    dataUrl: string;
    open: boolean;
    onClose: () => void;
    onConfirm: (payload: PixelEditorConfirmPayload) => void;
}) {
    const previewRef = useRef<HTMLCanvasElement>(null);
    const imageCache = useRef(new Map<string, HTMLImageElement>());
    const dragRef = useRef<{ id: string; startX: number; startY: number; originX: number; originY: number } | null>(null);
    const resizeRef = useRef<{ id: string; corner: PixelCorner } | null>(null);
    const drawRef = useRef(false);
    const lastDrawRef = useRef<{ x: number; y: number } | null>(null);
    const eraserRef = useRef<{ layerId: string; canvas: HTMLCanvasElement; toImage: (point: { x: number; y: number }) => { x: number; y: number }; lineWidth: number } | null>(null);
    const rafRef = useRef(0);
    // 高频绘制（擦除/拖动）直接走 rAF + 最新 render，不触发 React state，避免整弹窗每帧重渲染。
    const renderRef = useRef<() => void>(() => {});
    const scheduleRenderRef = useRef<() => void>(() => {});

    const [size, setSize] = useState({ width: 0, height: 0 });
    const [layers, setLayers] = useState<PixelEditLayer[]>([]);
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [tool, setTool] = useState<Tool>("move");
    const [brushSize, setBrushSize] = useState(60);
    const [adjust, setAdjust] = useState<PixelColorAdjust>(defaultColorAdjust);
    const [transform, setTransform] = useState<PixelCanvasTransform>(defaultCanvasTransform);
    const [history, setHistory] = useState<HistoryEntry[]>([]);
    const [textValue, setTextValue] = useState("");
    const [textColor, setTextColor] = useState("#1f2937");
    const [error, setError] = useState("");
    const [submitting, setSubmitting] = useState(false);
    const [viewScale, setViewScale] = useState(1); // 视图缩放（仅显示）
    const [viewLarge, setViewLarge] = useState(false); // 查看大图
    const [cropMode, setCropMode] = useState(false); // 裁剪模式
    const [cropRect, setCropRect] = useState<{ x: number; y: number; w: number; h: number } | null>(null); // 裁剪框（原图坐标）
    const [lockRatio, setLockRatio] = useState(true); // 裁剪锁定原图比例
    const cropStartRef = useRef<{ x: number; y: number } | null>(null);
    const cropRectRef = useRef<{ x: number; y: number; w: number; h: number } | null>(null);
    cropRectRef.current = cropRect;
    const shiftRef = useRef(false);

    useEffect(() => {
        if (!open) return;
        const down = (event: KeyboardEvent) => { shiftRef.current = event.shiftKey; };
        const up = (event: KeyboardEvent) => { shiftRef.current = event.shiftKey; };
        window.addEventListener("keydown", down);
        window.addEventListener("keyup", up);
        return () => { window.removeEventListener("keydown", down); window.removeEventListener("keyup", up); };
    }, [open]);

    const selected = useMemo(() => layers.find((layer) => layer.id === selectedId) || null, [layers, selectedId]);

    const pushHistory = useCallback(() => {
        setHistory((prev) => [...prev.slice(-29), { layers, adjust, transform }]);
    }, [layers, adjust, transform]);

    const loadImage = useCallback((src: string) => {
        const cached = imageCache.current.get(src);
        if (cached) return Promise.resolve(cached);
        return new Promise<HTMLImageElement>((resolve, reject) => {
            const image = new Image();
            image.onload = () => { imageCache.current.set(src, image); resolve(image); };
            image.onerror = () => reject(new Error("读取图片失败"));
            image.src = src;
        });
    }, []);

    const previewScale = size.width ? Math.min(1, PREVIEW_EDGE / Math.max(size.width, size.height)) : 1;

    const render = useCallback(() => {
        const canvas = previewRef.current;
        const context = canvas?.getContext("2d");
        if (!canvas || !context || !size.width) return;
        const out = transformedSize(size.width, size.height, transform);
        const drawScale = previewScale * viewScale;
        const pixelWidth = Math.max(1, Math.round(out.width * drawScale));
        const pixelHeight = Math.max(1, Math.round(out.height * drawScale));
        if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
            canvas.width = pixelWidth;
            canvas.height = pixelHeight;
        }
        const override = eraserRef.current && drawRef.current ? { layerId: eraserRef.current.layerId, source: eraserRef.current.canvas } : undefined;
        const pending = paintCompositeSync(context, layers, size.width, size.height, adjust, transform, drawScale, override, () => scheduleRenderRef.current());
        // 裁剪框（原图坐标 -> 预览像素坐标）
        const crop = cropRectRef.current;
        if (crop && crop.w > 2 && crop.h > 2 && !pending) {
            const a = sourceToPreview({ x: crop.x, y: crop.y }, size.width, size.height, transform, drawScale, out.width, out.height);
            const b = sourceToPreview({ x: crop.x + crop.w, y: crop.y + crop.h }, size.width, size.height, transform, drawScale, out.width, out.height);
            context.save();
            context.fillStyle = "rgba(0,0,0,0.45)";
            context.beginPath();
            context.rect(0, 0, canvas.width, canvas.height);
            context.rect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
            context.fill("evenodd");
            context.strokeStyle = "#3b82f6";
            context.lineWidth = 1.5;
            context.setLineDash([6, 4]);
            context.strokeRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
            context.restore();
        }
        // 选中图层画边框和四角拖拽手柄（move 工具下、非裁剪模式）
        const active = tool === "move" && !cropMode ? layers.find((layer) => layer.id === selectedId && layer.visible) : null;
        if (active && !pending && !override) {
            const points = layerHandlePoints(active, transform, drawScale, size.width, size.height);
            context.save();
            context.lineWidth = 1.5;
            context.strokeStyle = "#3b82f6";
            context.setLineDash([]);
            context.beginPath();
            context.moveTo(points[0].x, points[0].y);
            for (let i = 1; i < points.length; i++) context.lineTo(points[i].x, points[i].y);
            context.closePath();
            context.stroke();
            for (const point of points) {
                context.fillStyle = "#ffffff";
                context.fillRect(point.x - 4, point.y - 4, 8, 8);
                context.strokeRect(point.x - 4, point.y - 4, 8, 8);
            }
            context.restore();
        }
    }, [layers, size, adjust, transform, previewScale, viewScale, selectedId, tool, cropMode]);

    renderRef.current = render;

    useEffect(() => {
        if (!open) return;
        let cancelled = false;
        setHistory([]);
        setAdjust(defaultColorAdjust);
        setTransform(defaultCanvasTransform);
        setTool("move");
        setSelectedId(null);
        setError("");
        void readImageMeta(dataUrl).then((meta) => {
            if (cancelled) return;
            const ws = makeWorkspace(meta);
            const base: PixelEditLayer = {
                id: "layer-base", title: "原图", dataUrl, visible: true,
                x: ws.x, y: ws.y, width: meta.width, height: meta.height, rotation: 0, opacity: 1,
            };
            setSize({ width: ws.width, height: ws.height });
            setLayers([base]);
            setSelectedId(base.id);
        }).catch(() => setError("读取图片失败"));
        return () => { cancelled = true; };
    }, [dataUrl, open]);

    useEffect(() => {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = requestAnimationFrame(render);
        return () => cancelAnimationFrame(rafRef.current);
    }, [render]);

    // 高频绘制走 rAF，读最新 render，不触发 React 重渲染。
    const scheduleRender = useCallback(() => {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = requestAnimationFrame(() => renderRef.current());
    }, []);
    scheduleRenderRef.current = scheduleRender;

    const updateLayer = useCallback((id: string, patch: Partial<PixelEditLayer>) => {
        setLayers((prev) => prev.map((layer) => (layer.id === id ? { ...layer, ...patch } : layer)));
    }, []);

    const addImageLayer = useCallback(async (source: string, title: string) => {
        const meta = await readImageMeta(source);
        // 以原始像素尺寸放入，不强制缩小到 80%：用户可用四角手柄自由拉到任意大小。
        const width = meta.width;
        const height = meta.height;
        const layer: PixelEditLayer = {
            id: `layer-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, title, dataUrl: source, visible: true,
            x: Math.round((size.width - width) / 2), y: Math.round((size.height - height) / 2),
            width, height, rotation: 0, opacity: 1,
        };
        pushHistory();
        setLayers((prev) => [...prev, layer]);
        setSelectedId(layer.id);
        setTool("move");
    }, [size, pushHistory]);

    // 上传图片：作为新底图放入带留白的工作画布，可在其中自由移动/缩放，清空旧图层。
    const replaceCanvas = useCallback(async (source: string, title: string) => {
        const meta = await readImageMeta(source);
        const ws = makeWorkspace(meta);
        const base: PixelEditLayer = {
            id: "layer-base", title: title || "原图", dataUrl: source, visible: true,
            x: ws.x, y: ws.y, width: meta.width, height: meta.height, rotation: 0, opacity: 1,
        };
        setHistory([]);
        setAdjust(defaultColorAdjust);
        setTransform(defaultCanvasTransform);
        setSize({ width: ws.width, height: ws.height });
        setLayers([base]);
        setSelectedId(base.id);
        setTool("move");
        setViewScale(1);
        setError("");
    }, []);

    const handleFile = useCallback((file?: File) => {
        if (!file || !file.type.startsWith("image/")) return;
        const reader = new FileReader();
        reader.onload = () => { void replaceCanvas(String(reader.result), file.name.replace(/\.[^.]+$/, "")); };
        reader.readAsDataURL(file);
    }, [replaceCanvas]);

    // 拖图片进编辑区 / 直接粘贴剪贴板图片：都作为新画布载入
    const handleDrop = useCallback((event: ReactDragEvent<HTMLCanvasElement>) => {
        event.preventDefault();
        const file = Array.from(event.dataTransfer?.files || []).find((item) => item.type.startsWith("image/"));
        handleFile(file);
    }, [handleFile]);

    useEffect(() => {
        if (!open) return;
        const onPaste = (event: ClipboardEvent) => {
            const file = Array.from(event.clipboardData?.files || []).find((item) => item.type.startsWith("image/"));
            if (file) { event.preventDefault(); handleFile(file); }
        };
        window.addEventListener("paste", onPaste);
        return () => window.removeEventListener("paste", onPaste);
    }, [open, handleFile]);

    const deleteLayer = useCallback(() => {
        if (!selectedId || selectedId === "layer-base") return;
        pushHistory();
        setLayers((prev) => prev.filter((layer) => layer.id !== selectedId));
        setSelectedId("layer-base");
    }, [selectedId, pushHistory]);

    const moveLayer = useCallback((id: string, direction: -1 | 1) => {
        setLayers((prev) => {
            const index = prev.findIndex((layer) => layer.id === id);
            const target = index + direction;
            if (index < 0 || target < 0 || target >= prev.length) return prev;
            const next = [...prev];
            [next[index], next[target]] = [next[target], next[index]];
            return next;
        });
    }, []);

    const undo = useCallback(() => {
        setHistory((prev) => {
            const entry = prev[prev.length - 1];
            if (!entry) return prev;
            setLayers(entry.layers);
            setAdjust(entry.adjust);
            setTransform(entry.transform);
            return prev.slice(0, -1);
        });
    }, []);

    const pointerToPainted = (event: ReactPointerEvent<HTMLCanvasElement>) => {
        const canvas = previewRef.current;
        if (!canvas) return { x: 0, y: 0 };
        const rect = canvas.getBoundingClientRect();
        // canvas 用 object-contain 显示：内容按比例居中，需扣掉 letterbox 留白再换算到内部像素。
        const fit = Math.min(rect.width / Math.max(1, canvas.width), rect.height / Math.max(1, canvas.height));
        const shownW = canvas.width * fit, shownH = canvas.height * fit;
        const offsetX = (rect.width - shownW) / 2, offsetY = (rect.height - shownH) / 2;
        return {
            x: ((event.clientX - rect.left - offsetX) / Math.max(1, shownW)) * canvas.width,
            y: ((event.clientY - rect.top - offsetY) / Math.max(1, shownH)) * canvas.height,
        };
    };
    const pointerToCanvas = (event: ReactPointerEvent<HTMLCanvasElement>) => {
        const painted = pointerToPainted(event);
        const out = transformedSize(size.width, size.height, transform);
        return previewToSource(painted, size.width, size.height, transform, previewScale * viewScale, out.width, out.height);
    };

    const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        const point = pointerToCanvas(event);
        if (cropMode) {
            cropStartRef.current = point;
            setCropRect({ x: point.x, y: point.y, w: 0, h: 0 });
            return;
        }
        if (tool === "move") {
            const active = layers.find((layer) => layer.id === selectedId && layer.visible);
            if (active) {
                // 先检测四角手柄（预览像素坐标，命中半径 10px）
                const painted = pointerToPainted(event);
                const handle = layerHandlePoints(active, transform, previewScale * viewScale, size.width, size.height)
                    .find((item) => Math.abs(item.x - painted.x) <= 10 && Math.abs(item.y - painted.y) <= 10);
                if (handle) {
                    pushHistory();
                    resizeRef.current = { id: active.id, corner: handle.key };
                    return;
                }
            }
            const hit = [...layers].reverse().find((layer) => layer.visible && point.x >= layer.x && point.x <= layer.x + layer.width && point.y >= layer.y && point.y <= layer.y + layer.height);
            if (hit) {
                setSelectedId(hit.id);
                dragRef.current = { id: hit.id, startX: point.x, startY: point.y, originX: hit.x, originY: hit.y };
            }
            return;
        }
        if (tool === "eraser" && selected) {
            pushHistory();
            drawRef.current = true;
            lastDrawRef.current = point;
            void beginErase(selected, point);
        }
    };

    const beginErase = useCallback(async (layer: PixelEditLayer, point: { x: number; y: number }) => {
        const image = await loadImage(layer.dataUrl);
        const canvas = document.createElement("canvas");
        canvas.width = image.width;
        canvas.height = image.height;
        const context = canvas.getContext("2d");
        if (!context) return;
        context.drawImage(image, 0, 0);
        const toImage = (value: { x: number; y: number }) => {
            let dx = value.x - (layer.x + layer.width / 2);
            let dy = value.y - (layer.y + layer.height / 2);
            const angle = (-layer.rotation * Math.PI) / 180;
            const rx = dx * Math.cos(angle) - dy * Math.sin(angle);
            const ry = dx * Math.sin(angle) + dy * Math.cos(angle);
            dx = layer.flipH ? -rx : rx;
            dy = layer.flipV ? -ry : ry;
            return { x: ((dx + layer.width / 2) / layer.width) * image.width, y: ((dy + layer.height / 2) / layer.height) * image.height };
        };
        eraserRef.current = { layerId: layer.id, canvas, toImage, lineWidth: Math.max(1, (brushSize / layer.width) * image.width) };
        strokeErase(point, point);
    }, [brushSize, loadImage]);

    const strokeErase = (from: { x: number; y: number }, to: { x: number; y: number }) => {
        const buffer = eraserRef.current;
        const context = buffer?.canvas.getContext("2d");
        if (!buffer || !context) return;
        const a = buffer.toImage(from);
        const b = buffer.toImage(to);
        context.globalCompositeOperation = "destination-out";
        context.lineCap = "round";
        context.lineJoin = "round";
        context.lineWidth = buffer.lineWidth;
        context.beginPath();
        context.moveTo(a.x, a.y);
        context.lineTo(b.x, b.y);
        context.stroke();
        if (from.x === to.x && from.y === to.y) {
            context.beginPath();
            context.arc(a.x, a.y, context.lineWidth / 2, 0, Math.PI * 2);
            context.fill();
        }
        scheduleRender();
    };

    const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
        if (cropMode && cropStartRef.current) {
            const point = pointerToCanvas(event);
            const start = cropStartRef.current;
            let w = point.x - start.x;
            let h = point.y - start.y;
            if ((lockRatio || shiftRef.current) && size.width && size.height) {
                const ratio = size.width / size.height;
                if (Math.abs(w) / Math.abs(h || 1) > ratio) h = w / ratio; else w = h * ratio;
            }
            const x = w < 0 ? start.x + w : start.x;
            const y = h < 0 ? start.y + h : start.y;
            setCropRect({ x, y, w: Math.abs(w), h: Math.abs(h) });
            return;
        }
        if (resizeRef.current) {
            const resize = resizeRef.current;
            const layer = layers.find((item) => item.id === resize.id);
            if (layer) {
                const point = pointerToCanvas(event);
                updateLayer(resize.id, resizeLayerFromCorner(layer, resize.corner, point, shiftRef.current));
            }
            return;
        }
        if (!dragRef.current && !drawRef.current) return;
        const point = pointerToCanvas(event);
        if (dragRef.current) {
            const drag = dragRef.current;
            updateLayer(drag.id, { x: drag.originX + point.x - drag.startX, y: drag.originY + point.y - drag.startY });
            return;
        }
        if (drawRef.current && eraserRef.current && lastDrawRef.current) {
            strokeErase(lastDrawRef.current, point);
            lastDrawRef.current = point;
        }
    };

    const onPointerUp = () => {
        const buffer = eraserRef.current;
        resizeRef.current = null;
        dragRef.current = null;
        drawRef.current = false;
        lastDrawRef.current = null;
        eraserRef.current = null;
        if (!buffer) return;
        const id = buffer.layerId;
        const finished = buffer.canvas;
        // 擦除结果只挂 canvas 作为绘制源，绝不在交互路径里做 PNG 编码（4K PNG 编码 ~600ms）。
        // dataUrl 延后到「完成并合成」时一次性生成，保证每一笔擦除都跟手。
        setLayers((prev) => prev.map((layer) => (layer.id === id ? { ...layer, canvas: finished } : layer)));
        scheduleRender();
    };

    const addText = useCallback(() => {
        const text = textValue.trim();
        if (!text || !size.width) return;
        void createTextLayerDataUrl(text, { fontSize: Math.max(16, Math.round(size.width / 16)), color: textColor, x: size.width / 2, y: size.height / 2, bold: true }, size.width, size.height).then((dataUrl) => {
            void addImageLayer(dataUrl, text.slice(0, 12));
        });
        setTextValue("");
    }, [textValue, size, textColor, addImageLayer]);

    const rotateCanvas = (steps: number) => {
        pushHistory();
        setTransform((prev) => ({ ...prev, rotation: (((prev.rotation + steps * 90) % 360) + 360) % 360 as PixelCanvasTransform["rotation"] }));
    };

    // 应用裁剪：画布缩到裁剪框，所有图层相对裁剪起点平移
    const applyCrop = () => {
        const crop = cropRectRef.current;
        if (!crop || crop.w < 16 || crop.h < 16) { setError("裁剪区域太小"); return; }
        pushHistory();
        setLayers((prev) => prev.map((layer) => ({ ...layer, x: layer.x - crop.x, y: layer.y - crop.y })));
        setSize({ width: Math.round(crop.w), height: Math.round(crop.h) });
        setCropRect(null);
        setCropMode(false);
        cropStartRef.current = null;
        setViewScale(1);
    };
    const cancelCrop = () => { setCropMode(false); setCropRect(null); cropStartRef.current = null; };

    const getCompositeDataUrl = async () => {
        const result = await compositePixelLayers(layers, size.width, size.height, adjust, transform);
        return result.dataUrl;
    };
    const downloadImage = async () => {
        try {
            const url = await getCompositeDataUrl();
            const link = document.createElement("a");
            link.href = url;
            link.download = `pixel-edit-${Date.now()}.png`;
            link.click();
        } catch { setError("下载失败"); }
    };

    const submit = async () => {
        setError("");
        setSubmitting(true);
        try {
            const result = await compositePixelLayers(layers, size.width, size.height, adjust, transform);
            const snapshots = await buildPixelLayerSnapshots(layers, size.width, size.height, adjust, transform);
            const built = buildCanvasNodeLayers(snapshots.map((item) => ({ content: item.content, width: item.width, height: item.height })), snapshots.map((item) => item.title));
            onConfirm({ composite: result, layers: built });
        } catch {
            setError("合成失败，请重试");
        } finally {
            setSubmitting(false);
        }
    };

    const iconToolbar = "grid size-8 shrink-0 place-items-center rounded-md transition hover:bg-current/10 disabled:cursor-not-allowed disabled:opacity-30";
    const iconToolbarActive = "!bg-blue-500/15 !text-blue-500";
    const moreMenu = { items: [
        { key: "lock", label: `${lockRatio ? "取消" : "锁定"}比例`, icon: <Crop className="size-4" />, onClick: () => setLockRatio((v) => !v) },
        { key: "info", label: "图片信息", icon: <Info className="size-4" />, onClick: () => setViewLarge(true) },
        { key: "download", label: "下载图片", icon: <Download className="size-4" />, onClick: () => void downloadImage() },
        { type: "divider" as const },
        { key: "resetView", label: "重置视图", icon: <Maximize2 className="size-4" />, onClick: () => setViewScale(1) },
    ] };

    return (
        <Modal title={null} open={open} onCancel={onClose} footer={null} width={1600} styles={{ body: { paddingTop: 12 } }} centered destroyOnHidden>
            <div className="flex max-h-[86vh] flex-col gap-3">
                {/* 区域1：工具栏（PS 风格纯图标 + tooltip） */}
                <div className="flex flex-wrap items-center gap-0.5 rounded-lg border border-black/10 px-1.5 py-1 dark:border-white/10">
                    <Tooltip title="移动 (V)"><button type="button" className={`${iconToolbar} ${tool === "move" ? iconToolbarActive : ""}`} onClick={() => { setTool("move"); setCropMode(false); }}><Move className="size-4" /></button></Tooltip>
                    <Tooltip title="擦除 (E)"><button type="button" className={`${iconToolbar} ${tool === "eraser" ? iconToolbarActive : ""}`} onClick={() => { setTool("eraser"); setCropMode(false); }}><Eraser className="size-4" /></button></Tooltip>
                    <Tooltip title="文字 (T)"><button type="button" className={`${iconToolbar} ${tool === "text" ? iconToolbarActive : ""}`} onClick={() => { setTool("text"); setCropMode(false); }}><Type className="size-4" /></button></Tooltip>
                    <ToolDivider />
                    <Tooltip title="替换图片"><label className={`${iconToolbar} cursor-pointer`}><ImagePlus className="size-4" /><input type="file" accept="image/*" className="hidden" onChange={(event) => { handleFile(event.target.files?.[0]); event.target.value = ""; }} /></label></Tooltip>
                    <Tooltip title="裁剪 (C)"><button type="button" className={`${iconToolbar} ${cropMode ? iconToolbarActive : ""}`} onClick={() => cropMode ? cancelCrop() : (setTool("move"), setCropMode(true))}><Crop className="size-4" /></button></Tooltip>
                    <Tooltip title="下载图片"><button type="button" className={iconToolbar} onClick={() => void downloadImage()}><Download className="size-4" /></button></Tooltip>
                    <ToolDivider />
                    <Tooltip title="撤销 (Ctrl+Z)"><button type="button" className={iconToolbar} disabled={!history.length} onClick={undo}><Undo2 className="size-4" /></button></Tooltip>
                    <Tooltip title="逆时针旋转 90°"><button type="button" className={iconToolbar} onClick={() => rotateCanvas(-1)}><RotateCcw className="size-4" /></button></Tooltip>
                    <Tooltip title="顺时针旋转 90°"><button type="button" className={iconToolbar} onClick={() => rotateCanvas(1)}><RotateCw className="size-4" /></button></Tooltip>
                    <Tooltip title="水平翻转"><button type="button" className={iconToolbar} onClick={() => { pushHistory(); setTransform((prev) => ({ ...prev, flipH: !prev.flipH })); }}><FlipHorizontal className="size-4" /></button></Tooltip>
                    <Tooltip title="垂直翻转"><button type="button" className={iconToolbar} onClick={() => { pushHistory(); setTransform((prev) => ({ ...prev, flipV: !prev.flipV })); }}><FlipVertical className="size-4" /></button></Tooltip>
                    <ToolDivider />
                    <Tooltip title="缩小"><button type="button" className={iconToolbar} onClick={() => setViewScale((v) => Math.max(0.25, +(v - 0.25).toFixed(2)))}><ZoomOut className="size-4" /></button></Tooltip>
                    <span className="w-12 text-center text-xs tabular-nums opacity-70">{Math.round(viewScale * 100)}%</span>
                    <Tooltip title="放大"><button type="button" className={iconToolbar} onClick={() => setViewScale((v) => Math.min(3, +(v + 0.25).toFixed(2)))}><ZoomIn className="size-4" /></button></Tooltip>
                    <Tooltip title="适应窗口 (100%)"><button type="button" className={iconToolbar} onClick={() => setViewScale(1)}><Maximize2 className="size-4" /></button></Tooltip>
                    <Tooltip title="查看大图"><button type="button" className={iconToolbar} onClick={() => setViewLarge(true)}><Eye className="size-4" /></button></Tooltip>
                    <div className="ml-auto flex items-center gap-0.5">
                        <Dropdown trigger={["click"]} menu={moreMenu} placement="bottomRight">
                            <button type="button" className={iconToolbar}><MoreHorizontal className="size-4" /></button>
                        </Dropdown>
                        <Tooltip title="关闭"><button type="button" className={iconToolbar} onClick={onClose}><X className="size-4" /></button></Tooltip>
                    </div>
                </div>

                <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
                    {/* 区域2：编辑区 */}
                    <div className="flex min-h-[420px] min-w-0 flex-col gap-2">
                        <div className="relative flex min-h-[420px] min-w-0 flex-1 overflow-hidden rounded-xl border border-black/10 p-2 dark:border-white/10" style={{ backgroundImage: "linear-gradient(45deg, rgba(128,128,128,.15) 25%, transparent 25%, transparent 75%, rgba(128,128,128,.15) 75%), linear-gradient(45deg, rgba(128,128,128,.15) 25%, transparent 25%, transparent 75%, rgba(128,128,128,.15) 75%)", backgroundSize: "16px 16px", backgroundPosition: "0 0, 8px 8px" }}>
                            <canvas ref={previewRef} className="m-auto h-full w-full cursor-crosshair touch-none object-contain" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} onDragOver={(event) => event.preventDefault()} onDrop={handleDrop} />
                        </div>
                        {cropMode ? (
                            <div className="flex items-center justify-center gap-2 rounded-lg border border-blue-500/40 bg-blue-500/5 p-2 text-xs">
                                <span className="opacity-75">在图片上拖拽框选要保留的区域</span>
                                <Button size="small" onClick={() => setLockRatio((v) => !v)}>{lockRatio ? "锁定比例" : "自由比例"}</Button>
                                <Button size="small" type="primary" onClick={applyCrop}>应用裁剪</Button>
                                <Button size="small" onClick={cancelCrop}>取消</Button>
                            </div>
                        ) : null}
                        {tool === "eraser" ? (
                            <div className="flex items-center gap-3 rounded-lg border border-black/10 p-2 text-xs dark:border-white/10">
                                <span className="shrink-0 font-medium opacity-75">笔刷大小 {brushSize}px</span>
                                <Slider className="flex-1" min={8} max={400} value={brushSize} onChange={setBrushSize} />
                            </div>
                        ) : null}
                        {error ? <div className="text-xs text-red-500">{error}</div> : null}
                    </div>

                    {/* 右侧面板 */}
                    <div className="flex min-h-0 flex-col gap-2">
                        {/* 区域3：图片信息（紧凑两行） */}
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-black/10 px-3 py-2 text-xs dark:border-white/10">
                            <span className="opacity-60">尺寸 <b className="ml-1 font-medium tabular-nums opacity-100">{size.width ? `${size.width}×${size.height}` : "读取中"}</b></span>
                            <span className="opacity-60">图层 <b className="ml-1 font-medium opacity-100">{layers.length}</b></span>
                            <span className="opacity-60">处理 <b className="ml-1 font-medium opacity-100">本地</b></span>
                            <span className="opacity-60">缩放 <b className="ml-1 font-medium tabular-nums opacity-100">{Math.round(viewScale * 100)}%</b></span>
                        </div>

                        {/* 区域4：调色 + 选中图层控制（紧凑） */}
                        <div className="rounded-lg border border-black/10 p-2.5 dark:border-white/10">
                            <div className="mb-1.5 text-xs font-semibold">调色（整图）</div>
                            <div className="space-y-1">
                                {(["brightness", "contrast", "saturate", "temperature"] as const).map((key) => (
                                    <div key={key}>
                                        <div className="flex items-center justify-between text-xs"><span className="opacity-70">{{ brightness: "亮度", contrast: "对比度", saturate: "饱和度", temperature: "色温" }[key]}</span><span className="font-medium tabular-nums">{adjust[key]}</span></div>
                                        <Slider min={key === "temperature" ? -100 : 0} max={key === "temperature" ? 100 : 200} value={adjust[key]} onChange={(value) => setAdjust((prev) => ({ ...prev, [key]: value }))} onChangeComplete={pushHistory} />
                                    </div>
                                ))}
                            </div>
                            {selected ? (
                                <div className="mt-2 space-y-2 border-t border-black/10 pt-2 dark:border-white/10">
                                    <div className="text-xs font-medium opacity-75">选中图层 · {selected.title}</div>
                                    <div className="grid grid-cols-2 gap-2">
                                        <label className="flex items-center gap-2 text-xs"><span className="w-8 opacity-70">缩放</span><InputNumber size="small" min={10} max={400} value={Math.round((selected.width / Math.max(1, size.width)) * 100)} formatter={(value) => `${value}%`} parser={(value) => Number(value?.replace("%", "") || 100)} onChange={(value) => { if (value && value > 0) { const ratio = value / 100 / (selected.width / Math.max(1, size.width)); updateLayer(selected.id, { width: Math.round(selected.width * ratio), height: Math.round(selected.height * ratio) }); } }} /></label>
                                        <label className="flex items-center gap-2 text-xs"><span className="w-8 opacity-70">旋转</span><InputNumber size="small" min={-180} max={180} value={Math.round(selected.rotation)} onChange={(value) => updateLayer(selected.id, { rotation: value || 0 })} /></label>
                                    </div>
                                    <div className="flex items-center gap-2">
                                        <Tooltip title="水平翻转"><Button size="small" icon={<FlipHorizontal className="size-4" />} onClick={() => updateLayer(selected.id, { flipH: !selected.flipH })} /></Tooltip>
                                        <Tooltip title="垂直翻转"><Button size="small" icon={<FlipVertical className="size-4" />} onClick={() => updateLayer(selected.id, { flipV: !selected.flipV })} /></Tooltip>
                                        <Button size="small" icon={<Brush className="size-4" />} onClick={() => setTool("eraser")}>擦除</Button>
                                        {selected.id !== "layer-base" ? <Button size="small" danger icon={<Trash2 className="size-4" />} onClick={deleteLayer} /> : null}
                                    </div>
                                </div>
                            ) : null}
                            {tool === "text" ? (
                                <div className="mt-2 space-y-2 border-t border-black/10 pt-2 dark:border-white/10">
                                    <div className="text-xs font-medium opacity-75">添加文字水印</div>
                                    <div className="flex items-center gap-2">
                                        <input type="color" value={textColor} onChange={(event) => setTextColor(event.target.value)} className="size-9 shrink-0 cursor-pointer rounded-lg border border-black/10 bg-transparent p-1 dark:border-white/10" title="文字颜色" />
                                        <Input.TextArea rows={2} value={textValue} placeholder="输入文字作为水印" onChange={(event) => setTextValue(event.target.value)} onPressEnter={(event) => { event.preventDefault(); addText(); }} />
                                    </div>
                                    <Button block size="small" icon={<Type className="size-4" />} onClick={addText} disabled={!textValue.trim()}>添加文字图层</Button>
                                </div>
                            ) : null}
                        </div>

                        {/* 区域5：图层区（占满剩余高度） */}
                        <div className="flex min-h-[140px] flex-1 flex-col rounded-lg border border-black/10 p-2.5 dark:border-white/10">
                            <div className="mb-1.5 flex items-center justify-between text-xs"><span className="font-semibold">图层（{layers.length}）</span><Layers className="size-4 opacity-60" /></div>
                            <div className="thin-scrollbar min-h-0 flex-1 space-y-1 overflow-y-auto">
                                {[...layers].reverse().map((layer) => (
                                    <div key={layer.id} className={`flex cursor-pointer items-center gap-1.5 rounded-lg border px-2 py-1.5 text-xs ${layer.id === selectedId ? "border-blue-500" : "border-black/10 dark:border-white/10"}`} onClick={() => setSelectedId(layer.id)}>
                                        <LayerThumb layer={layer} />
                                        <span className="min-w-0 flex-1 truncate">{layer.title}</span>
                                        <button className={iconButton} title="上移" onClick={(event) => { event.stopPropagation(); moveLayer(layer.id, 1); }}><ArrowUp className="size-3" /></button>
                                        <button className={iconButton} title="下移" onClick={(event) => { event.stopPropagation(); moveLayer(layer.id, -1); }}><ArrowDown className="size-3" /></button>
                                        <button className={iconButton} title={layer.visible ? "隐藏" : "显示"} onClick={(event) => { event.stopPropagation(); updateLayer(layer.id, { visible: !layer.visible }); }}>{layer.visible ? <Eye className="size-3" /> : <EyeOff className="size-3" />}</button>
                                    </div>
                                ))}
                            </div>
                            <div className="mt-auto flex items-center justify-between gap-2 pt-3">
                                <Button size="small" icon={<RotateCcw className="size-4" />} onClick={undo} disabled={!history.length}>还原</Button>
                                <div className="flex items-center gap-2">
                                    <Button size="small" icon={<X className="size-4" />} onClick={onClose} disabled={submitting}>取消</Button>
                                    <Button size="small" type="primary" icon={<ImagePlus className="size-4" />} onClick={() => void submit()} loading={submitting}>完成并合成</Button>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            {/* 查看大图 */}
            <Modal open={viewLarge} onCancel={() => setViewLarge(false)} footer={null} width="90vw" centered title="查看大图">
                <img src={dataUrl} alt="预览" className="mx-auto max-h-[80vh] max-w-full object-contain" />
            </Modal>
        </Modal>
    );
}

// 图层缩略图：优先用内存 canvas（擦除后立即反映），否则从 dataUrl 解码。
// 单独 memo + 离屏 24px 绘制，避免把 4K dataUrl 直接塞进 <img> 反复解码。
const LayerThumb = memo(function LayerThumb({ layer }: { layer: PixelEditLayer }) {
    const ref = useRef<HTMLCanvasElement>(null);
    useEffect(() => {
        const canvas = ref.current;
        if (!canvas) return;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        let cancelled = false;
        const draw = (source: CanvasImageSource) => {
            if (cancelled) return;
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            const sw = "naturalWidth" in source ? source.naturalWidth : (source as HTMLCanvasElement).width;
            const sh = "naturalHeight" in source ? source.naturalHeight : (source as HTMLCanvasElement).height;
            if (!sw || !sh) return;
            const scale = Math.max(canvas.width / sw, canvas.height / sh);
            const w = sw * scale, h = sh * scale;
            ctx.drawImage(source, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
        };
        if (layer.canvas) { draw(layer.canvas); return; }
        const image = new Image();
        image.onload = () => draw(image);
        image.src = layer.dataUrl;
        return () => { cancelled = true; };
    }, [layer.canvas, layer.dataUrl]);
    return <canvas ref={ref} width={24} height={24} className="size-6 shrink-0 rounded object-cover" />;
});

function ToolDivider() {
    return <span className="mx-1 h-5 w-px shrink-0 bg-black/10 dark:bg-white/10" />;
}
