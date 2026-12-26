"use client";

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent as ReactDragEvent, type PointerEvent as ReactPointerEvent } from "react";
import { Button, Dropdown, Input, InputNumber, Modal, Segmented, Slider, Tooltip } from "antd";
import { ArrowDown, ArrowUp, Circle, Copy, Crop, Download, Eraser, Eye, EyeOff, FlipHorizontal, FlipVertical, ImagePlus, Layers, Lasso, Maximize2, Move, PaintBucket, Pipette, RotateCcw, RotateCw, Scan, Scissors, Sparkles, Square, SquareMinus, SquarePlus, Trash2, Type, Undo2, WandSparkles, ZoomIn, ZoomOut } from "lucide-react";

import { readImageMeta } from "@/lib/image-utils";
import { getProxyUrl } from "@/services/image-storage";
import { usePixelEditorStore, type PixelEditorImage } from "../stores/use-pixel-editor-store";
import type { CanvasNodeLayer } from "../types";
import { buildCanvasNodeLayers } from "../utils/canvas-layers";
import { psdFileToDataUrl, splitDataUrl } from "../utils/canvas-image-data";
import { buildPixelLayerSnapshots, compositePixelLayers, createTextLayerDataUrl, defaultCanvasTransform, defaultColorAdjust, findContentBounds, layerHandlePoints, layerToImage, paintCompositeSync, previewImage, previewToSource, resizeLayerFromCorner, sourceToPreview, transformedSize, zoomPanAt, type PixelCanvasTransform, type PixelColorAdjust, type PixelCompositeResult, type PixelCorner, type PixelEditLayer } from "../utils/canvas-pixel-edit";
import { combineMasks, createMaskTinter, createQuickSelection, maskHasPixels, maskToCanvas, maskVisual, prepareSelectionImage, selectRegionAt, upscaleMask, type MaskBuffer, type MaskVisual, type QuickSelection, type SelectMode } from "../utils/canvas-selection-mask";
import { wheelDeltaPixels } from "../utils/canvas-viewport";

export type PixelEditorConfirmPayload = {
    composite: PixelCompositeResult;
    layers: CanvasNodeLayer[];
};

type Tool = "move" | "eraser" | "text" | "marquee" | "lasso" | "picker" | "fill" | "wand" | "quick" | "object";
// mask 为图层原图像素级选区；points 选区保持原样。二者互斥：有 mask 时优先用 mask。
type Selection = { kind: "rect" | "ellipse" | "lasso" | "mask"; points: { x: number; y: number }[]; mask?: MaskBuffer };
type HistoryEntry = { layers: PixelEditLayer[]; adjust: PixelColorAdjust; transform: PixelCanvasTransform; size: { width: number; height: number } };
type EditorSnapshot = {
    size: { width: number; height: number };
    layers: PixelEditLayer[];
    selectedId: string | null;
    adjust: PixelColorAdjust;
    transform: PixelCanvasTransform;
    history: HistoryEntry[];
};

const colorPresets: Record<string, PixelColorAdjust> = {
    原色: defaultColorAdjust,
    明亮: { brightness: 112, contrast: 104, saturate: 103, temperature: 0 },
    暖调: { brightness: 104, contrast: 105, saturate: 108, temperature: 32 },
    黑白: { brightness: 100, contrast: 112, saturate: 0, temperature: 0 },
};

const iconButton = "grid size-7 shrink-0 place-items-center rounded-lg transition hover:opacity-70 disabled:cursor-not-allowed disabled:opacity-25";

const hexToRgb = (hex: string) => {
    const m = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex);
    return m ? `${parseInt(m[1], 16)}, ${parseInt(m[2], 16)}, ${parseInt(m[3], 16)}` : "255, 255, 255";
};

// 编辑内容：持有全部 state 与 UI，用 memo 隔离。open 由外层壳控制，切换显示时不重渲染这 35 个控件。
const PixelEditorContent = memo(function PixelEditorContent({ onClose, onConfirm, closeRef }: {
    onClose: () => void;
    onConfirm: (imageId: string, payload: PixelEditorConfirmPayload) => void;
    closeRef: React.MutableRefObject<() => void>;
}) {
    const images = usePixelEditorStore((s) => s.images);
    const previewRef = useRef<HTMLCanvasElement>(null);
    const stageRef = useRef<HTMLDivElement>(null);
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

    const [activeIndex, setActiveIndex] = useState(0);
    const statesRef = useRef(new Map<string, EditorSnapshot>());
    const dirtyRef = useRef(new Set<string>());
    const savedRef = useRef(new Set<string>());
    const [savedVersion, setSavedVersion] = useState(0); // 触发保存状态 UI 刷新
    const activeImage = images[activeIndex] || images[0] || null;
    const activeImageIdRef = useRef(activeImage?.id);
    activeImageIdRef.current = activeImage?.id;

    const [size, setSize] = useState({ width: 0, height: 0 }); // 工作画布 = 编辑区容器尺寸
    const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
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
    const [pan, setPan] = useState({ x: 0, y: 0 }); // 视图平移（仅显示），与缩放配合实现指针中心缩放/拖拽平移
    const panRef = useRef(pan);
    panRef.current = pan;
    const spaceRef = useRef(false);
    const panGestureRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
    const scaleRef = useRef(viewScale);
    scaleRef.current = viewScale;
    const [viewLarge, setViewLarge] = useState(false); // 查看大图
    const [largeSrc, setLargeSrc] = useState<string>(""); // 大图内容：选中图层或合成图
    const [dragOver, setDragOver] = useState(false); // 拖拽悬停高亮
    const [selection, setSelection] = useState<Selection | null>(null); // 选区（原图坐标）
    const selectionRef = useRef<Selection | null>(null);
    selectionRef.current = selection;
    const [tolerance, setTolerance] = useState(32); // 魔棒/快速选择颜色容差
    const [quickRadius, setQuickRadius] = useState(30); // 快速选择笔刷半径（画布像素）
    const [selectMode, setSelectMode] = useState<SelectMode>("new"); // 新选区 / 添加 / 减去
    const selectModeRef = useRef(selectMode);
    selectModeRef.current = selectMode;
    const altRef = useRef(false);
    // 智能选择缓存与状态（均用 ref，避免拖动过程中触发重渲染）
    const sourceCacheRef = useRef<{ key: unknown; canvas: HTMLCanvasElement; image: ImageData } | null>(null); // 图层原图像素缓存
    const visualCacheRef = useRef<{ mask: MaskBuffer; visual: MaskVisual } | null>(null); // mask 可视化缓存：视图变化不重建
    const quickRef = useRef<QuickSelection | null>(null); // 快速选择会话
    const quickMetaRef = useRef<{ layer: PixelEditLayer; imageW: number; imageH: number; radius: number; base: MaskBuffer | null; mode: SelectMode } | null>(null);
    const quickPreviewRef = useRef<MaskBuffer | null>(null); // 拖动中的实时预览选区（降采样尺寸，共享会话缓冲）
    const quickTintRef = useRef<ReturnType<typeof createMaskTinter> | null>(null); // 预览着色画布（每帧复用）
    const quickModeRef = useRef<SelectMode>("new"); // 当前快速选择拖动使用的选区模式（决定预览颜色）
    const quickPendingRef = useRef<{ x: number; y: number }[]>([]); // 待加入会话的笔画点（画布坐标）
    const quickLastRef = useRef<{ x: number; y: number } | null>(null); // 上一个采样点
    const quickCursorRef = useRef<{ x: number; y: number } | null>(null); // 笔刷光标（预览画布像素坐标）
    const quickActiveRef = useRef(false); // 快速选择是否正在拖动
    const quickPumpRef = useRef(0); // 快速选择生长 rAF
    const [marqueeShape, setMarqueeShape] = useState<"rect" | "ellipse">("rect");
    const [pickedColor, setPickedColor] = useState("#ffffff"); // 填充颜色
    const selectStartRef = useRef<{ x: number; y: number } | null>(null);
    const captureIdRef = useRef<number | null>(null); // 正在捕获的指针 id，松手/取消时释放，避免捕获卡在 canvas 上吃掉后续点击
    const [cropMode, setCropMode] = useState(false); // 裁剪模式
    const [cropRect, setCropRect] = useState<{ x: number; y: number; w: number; h: number } | null>(null); // 裁剪框（原图坐标）
    const [lockRatio, setLockRatio] = useState(true); // 裁剪锁定原图比例
    const cropStartRef = useRef<{ x: number; y: number } | null>(null);
    const cropRectRef = useRef<{ x: number; y: number; w: number; h: number } | null>(null);
    cropRectRef.current = cropRect;
    const shiftRef = useRef(false);
    // 裁剪快捷键：确认/取消经 ref 转发，避免键盘监听依赖后面定义的 applyCrop/cancelCrop。
    const cropHandlerRef = useRef<{ confirm: () => void; cancel: () => void; active: boolean } | null>(null);

    // 松手丢失时的统一清理：释放捕获 + 清掉所有拖拽/绘制状态，避免捕获卡住吃掉点击、指针移动继续画框。
    const clearPointerState = useCallback(() => {
        const canvas = previewRef.current;
        if (canvas && captureIdRef.current !== null && canvas.hasPointerCapture?.(captureIdRef.current)) {
            canvas.releasePointerCapture(captureIdRef.current);
        }
        captureIdRef.current = null;
        selectStartRef.current = null;
        cropStartRef.current = null;
        dragRef.current = null;
        drawRef.current = false;
        lastDrawRef.current = null;
        eraserRef.current = null;
        panGestureRef.current = null;
    }, []);
    // 兜底：松手落在弹窗外时 canvas 收不到 pointerup，捕获会残留并吃掉后续点击。
    useEffect(() => {
        window.addEventListener("pointerup", clearPointerState);
        window.addEventListener("pointercancel", clearPointerState);
        return () => { window.removeEventListener("pointerup", clearPointerState); window.removeEventListener("pointercancel", clearPointerState); };
    }, [clearPointerState]);

    useEffect(() => {
        const down = (event: KeyboardEvent) => {
            shiftRef.current = event.shiftKey;
            altRef.current = event.altKey;
            if (event.code === "Space" && !(event.target instanceof HTMLElement && /INPUT|TEXTAREA/.test(event.target.tagName))) {
                spaceRef.current = true;
                event.preventDefault();
            }
            const h = cropHandlerRef.current;
            if (h?.active) {
                if (event.key === "Enter") { event.preventDefault(); h.confirm(); }
                else if (event.key === "Escape") { event.preventDefault(); h.cancel(); }
            }
        };
        const up = (event: KeyboardEvent) => { shiftRef.current = event.shiftKey; altRef.current = event.altKey; if (event.code === "Space") spaceRef.current = false; };
        window.addEventListener("keydown", down);
        window.addEventListener("keyup", up);
        return () => { window.removeEventListener("keydown", down); window.removeEventListener("keyup", up); };
    }, []);

    // 滚轮以指针为中心缩放：缩放前后指针下的内容点保持不动。
    const onWheel = (event: React.WheelEvent<HTMLCanvasElement>) => {
        event.preventDefault();
        const rect = event.currentTarget.getBoundingClientRect();
        const anchor = { x: event.clientX - rect.left, y: event.clientY - rect.top };
        const cur = scaleRef.current;
        const next = Math.min(3, Math.max(0.25, +(cur * Math.exp(-wheelDeltaPixels(event.deltaY, event.deltaMode) * 0.0015)).toFixed(3)));
        if (next === cur) return;
        setPan((prev) => zoomPanAt(prev, anchor, cur, next));
        setViewScale(next);
    };
    const fitView = useCallback(() => { setViewScale(1); setPan({ x: 0, y: 0 }); }, []);

    // 工作画布跟随编辑区容器尺寸：图片可在整个容器自由移动，缩放直接作用于绘制。
    // 用 callback ref 在容器挂载时立即测量（destroyOnHidden 下 effect 执行时 stageRef 可能仍为 null）。
    const stageObserverRef = useRef<ResizeObserver | null>(null);
    const setStageRef = useCallback((el: HTMLDivElement | null) => {
        stageRef.current = el;
        stageObserverRef.current?.disconnect();
        stageObserverRef.current = null;
        if (!el) return;
        const measure = () => {
            // 常驻挂载下弹窗隐藏时容器 clientWidth/Height 为 0，忽略该伪尺寸，
            // 否则会写成 1×1 并让图片按 1×1 初始化（显示空白）。
            if (el.clientWidth <= 0 || el.clientHeight <= 0) return;
            const width = Math.round(el.clientWidth);
            const height = Math.round(el.clientHeight);
            setStageSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
        };
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(el);
        stageObserverRef.current = observer;
    }, []);
    useEffect(() => () => stageObserverRef.current?.disconnect(), []);

    const selected = useMemo(() => layers.find((layer) => layer.id === selectedId) || null, [layers, selectedId]);

    const pushHistory = useCallback(() => {
        setHistory((prev) => [...prev.slice(-29), { layers, adjust, transform, size }]);
    }, [layers, adjust, transform, size]);

    const loadImage = useCallback((src: string) => {
        const cached = imageCache.current.get(src);
        if (cached) return Promise.resolve(cached);
        return new Promise<HTMLImageElement>((resolve, reject) => {
            const image = new Image();
            image.onload = () => { imageCache.current.set(src, image); resolve(image); };
            image.onerror = () => reject(new Error("读取图片失败"));
            // 非 dataurl 的 http(s) 图走代理，避免跨域/鉴权失败。
            image.src = src.startsWith("data:") ? src : getProxyUrl(src);
        });
    }, []);

    // canvas 内部像素 = 工作画布（容器）尺寸；viewScale 只作用于绘制内容，放大后超出部分裁剪，CSS 1:1 显示，缩放真正生效。
    const previewScale = 1;

    const render = useCallback(() => {
        const canvas = previewRef.current;
        const context = canvas?.getContext("2d");
        if (!canvas || !context || !size.width) return;
        const out = transformedSize(size.width, size.height, transform);
        const pixelWidth = Math.max(1, Math.round(out.width));
        const pixelHeight = Math.max(1, Math.round(out.height));
        if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
            canvas.width = pixelWidth;
            canvas.height = pixelHeight;
        }
        const drawScale = viewScale;
        const override = eraserRef.current && drawRef.current ? { layerId: eraserRef.current.layerId, source: eraserRef.current.canvas } : undefined;
        const pending = paintCompositeSync(context, layers, size.width, size.height, adjust, transform, drawScale, override, () => scheduleRenderRef.current(), pan);
        // 裁剪框（原图坐标 -> 预览像素坐标）
        const crop = cropRectRef.current;
        if (crop && crop.w > 2 && crop.h > 2) {
            const a = sourceToPreview({ x: crop.x, y: crop.y }, size.width, size.height, transform, drawScale, out.width, out.height, pan);
            const b = sourceToPreview({ x: crop.x + crop.w, y: crop.y + crop.h }, size.width, size.height, transform, drawScale, out.width, out.height, pan);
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
            const points = layerHandlePoints(active, transform, drawScale, size.width, size.height, pan);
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
        // 智能选择（魔棒/快速选择/对象选择）：像素 mask 画成淡蓝填充 + 黑白蚂蚁线，只绘制选区外接矩形。
        // 拖动快速选择时用轻量着色画布实时叠加预览，不重建整张 maskVisual。
        const sel = selectionRef.current;
        const previewMask = quickPreviewRef.current;
        const maskLayer = selectedId ? layers.find((layer) => layer.id === selectedId) : null;
        if (maskLayer && !pending && (sel?.mask || previewMask)) {
            context.save();
            context.translate(pan.x, pan.y);
            context.scale(drawScale, drawScale);
            context.translate(out.width / 2, out.height / 2);
            if (transform.flipH) context.scale(-1, 1);
            if (transform.flipV) context.scale(1, -1);
            context.rotate((transform.rotation * Math.PI) / 180);
            context.translate(-size.width / 2, -size.height / 2);
            const cx = maskLayer.x + maskLayer.width / 2, cy = maskLayer.y + maskLayer.height / 2;
            context.translate(cx, cy);
            context.rotate((maskLayer.rotation * Math.PI) / 180);
            if (maskLayer.flipH) context.scale(-1, 1);
            if (maskLayer.flipV) context.scale(1, -1);
            const drawMask = (canvas: HTMLCanvasElement, vx: number, vy: number, vw: number, vh: number, mw: number, mh: number) => {
                if (!vw || !vh) return;
                const kx = maskLayer.width / mw, ky = maskLayer.height / mh;
                context.drawImage(canvas, -maskLayer.width / 2 + vx * kx, -maskLayer.height / 2 + vy * ky, vw * kx, vh * ky);
            };
            if (sel?.mask) {
                // mask 引用不变时复用可视化结果；平移/缩放每帧都会走这里。
                if (visualCacheRef.current?.mask !== sel.mask) visualCacheRef.current = { mask: sel.mask, visual: maskVisual(sel.mask) };
                const visual = visualCacheRef.current.visual;
                drawMask(visual.canvas, visual.x, visual.y, visual.w, visual.h, sel.mask.width, sel.mask.height);
            }
            if (previewMask) {
                if (!quickTintRef.current) quickTintRef.current = createMaskTinter();
                // 新选/加选预览蓝色，减选预览红色（ImageData 为小端 0xAABBGGRR），松手后合并到真实选区。
                const canvas = quickTintRef.current(previewMask, quickModeRef.current === "subtract" ? 0x5a4444ef : 0x3cf6823b);
                drawMask(canvas, 0, 0, previewMask.width, previewMask.height, previewMask.width, previewMask.height);
            }
            context.restore();
        }
        // 快速选择笔刷光标：跟随指针显示笔刷范围。
        const cursor = quickCursorRef.current;
        if (tool === "quick" && cursor && !pending) {
            context.save();
            context.beginPath();
            context.arc(cursor.x, cursor.y, Math.max(2, quickRadius * viewScale), 0, Math.PI * 2);
            context.lineWidth = 2;
            context.strokeStyle = "rgba(255,255,255,0.9)";
            context.stroke();
            context.lineWidth = 1;
            context.strokeStyle = "#2563eb";
            context.setLineDash([4, 4]);
            context.stroke();
            context.restore();
        }
        // 选区（蚂蚁线）：原图坐标 -> 预览像素坐标
        if (sel && !sel.mask && sel.points.length >= 2 && !pending && (tool === "marquee" || tool === "lasso" || tool === "fill")) {
            const pts = sel.points.map((p) => sourceToPreview(p, size.width, size.height, transform, drawScale, out.width, out.height, pan));
            context.save();
            // 蚂蚁线：先画白色衬底再画蓝色虚线，保证在任意底色/图片上都看得清。
            context.strokeStyle = "rgba(255,255,255,0.9)";
            context.lineWidth = 3;
            context.setLineDash([]);
            context.beginPath();
            if (sel.kind === "ellipse") {
                const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
                const x0 = Math.min(...xs), y0 = Math.min(...ys), x1 = Math.max(...xs), y1 = Math.max(...ys);
                context.ellipse((x0 + x1) / 2, (y0 + y1) / 2, Math.max(1, (x1 - x0) / 2), Math.max(1, (y1 - y0) / 2), 0, 0, Math.PI * 2);
            } else {
                context.moveTo(pts[0].x, pts[0].y);
                for (let i = 1; i < pts.length; i++) context.lineTo(pts[i].x, pts[i].y);
                // 套索按用户手绘的线显示，不自动闭合（执行填充/复制等操作时内部再闭合）。
                if (sel.kind === "rect") {
                    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
                    const x0 = Math.min(...xs), y0 = Math.min(...ys), x1 = Math.max(...xs), y1 = Math.max(...ys);
                    context.rect(x0, y0, x1 - x0, y1 - y0);
                }
            }
            context.stroke(); // 白色衬底
            context.strokeStyle = "#2563eb";
            context.lineWidth = 1.5;
            context.setLineDash([6, 4]);
            context.stroke(); // 蓝色虚线
            context.restore();
        }
    }, [layers, size, adjust, transform, viewScale, pan, selectedId, tool, cropMode, selection, cropRect, quickRadius]);

    renderRef.current = render;

    const applySnapshot = (snap: EditorSnapshot) => {
        setSize(snap.size);
        setLayers(snap.layers);
        setSelectedId(snap.selectedId);
        setAdjust(snap.adjust);
        setTransform(snap.transform);
        setHistory(snap.history);
        fitView();
        setCropMode(false);
        setCropRect(null);
    };
    const captureSnapshot = (): EditorSnapshot => ({ size, layers, selectedId, adjust, transform, history });
    const initialStatesRef = useRef(new Map<string, string>());
    const fingerprint = (snap: EditorSnapshot) => JSON.stringify({
        size: snap.size,
        layers: snap.layers.map((layer) => ({ ...layer, canvas: layer.canvas ? "canvas" : null })),
        adjust: snap.adjust,
        transform: snap.transform,
    });

    // 把图片按容器 contain 缩放（留 8% 边距），完整自适应显示；用户可用四角手柄再放大。
    const fitToStage = (w: number, h: number, stage: { width: number; height: number }) => {
        const scale = Math.min((stage.width * 0.92) / Math.max(1, w), (stage.height * 0.92) / Math.max(1, h), 1);
        const fw = Math.max(1, Math.round(w * scale));
        const fh = Math.max(1, Math.round(h * scale));
        return { x: Math.round((stage.width - fw) / 2), y: Math.round((stage.height - fh) / 2), width: fw, height: fh };
    };

    const initializedRef = useRef<PixelEditorImage[] | null>(null);
    const initialLayersRef = useRef<PixelEditLayer[] | null>(null);
    const doInit = useCallback(() => {
        // 同步 initHook 在 set({images}) 后当帧调用，此时 React 尚未重渲染，闭包里的 images
        // 可能是上次 hover 预热的旧值。必须读 store 当前值，否则会用上一张图初始化图层 → 保存错图。
        const currentImages = usePixelEditorStore.getState().images;
        if (!currentImages.length) {
            initializedRef.current = null;
            return;
        }
        if (initializedRef.current === currentImages) return;
        const firstImage = previewImage(currentImages[0].dataUrl);
        if (stageSize.width <= 1 || stageSize.height <= 1) return;
        initializedRef.current = currentImages;
        setActiveIndex(0);
        setTool("move");
        setError("");
        setSelection(null);
        quickPreviewRef.current = null;
        quickActiveRef.current = false;
        quickRef.current = null;
        statesRef.current.clear();
        initialStatesRef.current.clear();
        dirtyRef.current.clear();
        savedRef.current.clear();
        setSavedVersion((v) => v + 1);
        // 同步建立图层：按容器自适应缩放，完整显示；再异步用真实图片尺寸校正。
        const snapshots = currentImages.map((img, index) => {
            const decoded = index === 0 ? firstImage : null;
            const w = decoded?.naturalWidth || img.width || 1024, h = decoded?.naturalHeight || img.height || 1024;
            const fit = fitToStage(w, h, stageSize);
            const base: PixelEditLayer = {
                id: "layer-base", title: "原图", dataUrl: img.dataUrl, visible: true,
                x: fit.x, y: fit.y, width: fit.width, height: fit.height, rotation: 0, opacity: 1,
            };
            return { img, snapshot: {
                size: stageSize, layers: [base], selectedId: base.id,
                adjust: defaultColorAdjust, transform: defaultCanvasTransform, history: [],
            } as EditorSnapshot };
        });
        for (const { img, snapshot } of snapshots) {
            statesRef.current.set(img.id, snapshot);
            initialStatesRef.current.set(img.id, fingerprint(snapshot));
        }
        initialLayersRef.current = snapshots[0].snapshot.layers;
        applySnapshot(snapshots[0].snapshot);
        // 尺寸可能在切图或编辑后才返回。只替换仍指向原始图层的引用，避免恢复整份旧快照。
        for (const { img, snapshot } of snapshots) {
            if (firstImage && img === currentImages[0]) continue;
            const base = snapshot.layers[0];
            void loadImage(img.dataUrl).then(({ naturalWidth: width, naturalHeight: height }) => {
                if (usePixelEditorStore.getState().images !== currentImages) return;
                const fit = fitToStage(width, height, snapshot.size);
                if (Math.abs(base.width - fit.width) <= 1 && Math.abs(base.height - fit.height) <= 1) return;
                const corrected = { ...base, ...fit };
                const correct = (layers: PixelEditLayer[]) => {
                    const layer = layers[0];
                    if (!layer || layer.id !== base.id || layer.dataUrl !== base.dataUrl || layer.width !== base.width || layer.height !== base.height || layer.canvas) return layers;
                    return [{ ...layer, width: fit.width, height: fit.height, x: layer.x === base.x ? fit.x : layer.x, y: layer.y === base.y ? fit.y : layer.y }, ...layers.slice(1)];
                };
                const saved = statesRef.current.get(img.id);
                if (saved) saved.layers = correct(saved.layers);
                initialStatesRef.current.set(img.id, fingerprint({ ...snapshot, layers: [corrected] }));
                if (activeImageIdRef.current === img.id) setLayers(correct);
            }).catch(() => {
                if (usePixelEditorStore.getState().images === currentImages) setError(`${img.title || "图片"}读取失败，请关闭后重试`);
            });
        }
    }, [images, loadImage, stageSize]);
    // 有可用尺寸时在预热阶段准备图层，直接点击时复用同一初始化流程。
    useLayoutEffect(() => {
        usePixelEditorStore.getState().setInitHook(doInit);
        doInit();
        return () => usePixelEditorStore.getState().setInitHook(null);
    }, [doInit]);

    useLayoutEffect(() => {
        cancelAnimationFrame(rafRef.current);
        // 首次显示或预热只绘制一次。调整图层、选区等高频更新仍按帧合并。
        if (initialLayersRef.current === layers) {
            initialLayersRef.current = null;
            render();
        } else {
            rafRef.current = requestAnimationFrame(render);
        }
        return () => cancelAnimationFrame(rafRef.current);
    }, [layers, render]);

    // 高频绘制走 rAF，读最新 render，不触发 React 重渲染。
    const scheduleRender = useCallback(() => {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = requestAnimationFrame(() => renderRef.current());
    }, []);
    scheduleRenderRef.current = scheduleRender;

    const updateLayer = useCallback((id: string, patch: Partial<PixelEditLayer>) => {
        setLayers((prev) => prev.map((layer) => (layer.id === id ? { ...layer, ...patch } : layer)));
    }, []);

    // 复制图层：克隆图层并复制离屏 canvas（避免共享引用），稍微错开位置便于区分。
    const duplicateLayer = useCallback((id: string) => {
        const source = layers.find((layer) => layer.id === id);
        if (!source) return;
        let canvasCopy: HTMLCanvasElement | undefined;
        if (source.canvas) {
            canvasCopy = document.createElement("canvas");
            canvasCopy.width = source.canvas.width;
            canvasCopy.height = source.canvas.height;
            canvasCopy.getContext("2d")?.drawImage(source.canvas, 0, 0);
        }
        const clone: PixelEditLayer = {
            ...source,
            id: `layer-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            title: `${source.title} 副本`,
            canvas: canvasCopy,
            x: source.x + 24, y: source.y + 24,
        };
        pushHistory();
        setLayers((prev) => [...prev, clone]);
        setSelectedId(clone.id);
    }, [layers, pushHistory]);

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

    // 上传/拖拽/粘贴图片：作为新图层以原始尺寸居中放入工作画布，可自由移动/缩放。
    const addPastedImage = useCallback(async (source: string, title: string) => {
        const meta = await readImageMeta(source);
        const fit = fitToStage(meta.width, meta.height, size);
        const layer: PixelEditLayer = {
            id: `layer-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            title: title || "图片", dataUrl: source, visible: true,
            x: fit.x, y: fit.y, width: fit.width, height: fit.height, rotation: 0, opacity: 1,
        };
        pushHistory();
        setLayers((prev) => [...prev, layer]);
        setSelectedId(layer.id);
        setTool("move");
        setError("");
    }, [size, pushHistory]);

    const isImageFile = (file?: File) => Boolean(file && (
        file.type.startsWith("image/") || /\.(psd|png|jpe?g|webp|gif|bmp|avif|svg)$/i.test(file.name)
    ));
    const handleFile = useCallback((file?: File) => {
        if (!isImageFile(file)) return;
        const title = file!.name.replace(/\.[^.]+$/, "");
        setError("");
        if (/\.psd$/i.test(file!.name) || file!.type === "image/vnd.adobe.photoshop") {
            void psdFileToDataUrl(file!).then((url) => addPastedImage(url, title)).catch(() => setError("PSD 读取失败"));
            return;
        }
        const reader = new FileReader();
        reader.onload = () => { void addPastedImage(String(reader.result), title); };
        reader.readAsDataURL(file!);
    }, [addPastedImage]);

    // 拖图片进整个编辑区容器（含空白区）/ 直接粘贴剪贴板图片
    const handleDrop = useCallback((event: ReactDragEvent<HTMLDivElement>) => {
        event.preventDefault();
        setDragOver(false);
        const file = Array.from(event.dataTransfer?.files || []).find(isImageFile);
        handleFile(file);
    }, [handleFile]);

    useEffect(() => {
        const onPaste = (event: ClipboardEvent) => {
            if (!usePixelEditorStore.getState().open) return;
            let file = Array.from(event.clipboardData?.files || []).find(isImageFile);
            if (!file) {
                const item = Array.from(event.clipboardData?.items || []).find((it) => it.kind === "file" && it.type.startsWith("image/"));
                file = item?.getAsFile() || undefined;
            }
            if (file) { event.preventDefault(); handleFile(file); }
        };
        window.addEventListener("paste", onPaste);
        return () => window.removeEventListener("paste", onPaste);
    }, [handleFile]);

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
            setSize(entry.size);
            return prev.slice(0, -1);
        });
    }, []);

    const pointerToPainted = (event: ReactPointerEvent<HTMLCanvasElement>) => {
        const canvas = previewRef.current;
        if (!canvas) return { x: 0, y: 0 };
        const rect = canvas.getBoundingClientRect();
        // canvas CSS 尺寸 = 内部像素尺寸，1:1 换算。
        return {
            x: ((event.clientX - rect.left) / Math.max(1, rect.width)) * canvas.width,
            y: ((event.clientY - rect.top) / Math.max(1, rect.height)) * canvas.height,
        };
    };
    const pointerToCanvas = (event: ReactPointerEvent<HTMLCanvasElement>) => {
        const painted = pointerToPainted(event);
        const out = transformedSize(size.width, size.height, transform);
        return previewToSource(painted, size.width, size.height, transform, viewScale, out.width, out.height, panRef.current);
    };

    const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        captureIdRef.current = event.pointerId;
        // 空格 + 左键 或 中键：平移视图（不占用任何工具）
        if (spaceRef.current || event.button === 1) {
            const p = pointerToPainted(event);
            const cur = panRef.current;
            panGestureRef.current = { x: p.x, y: p.y, panX: cur.x, panY: cur.y };
            return;
        }
        const point = pointerToCanvas(event);
        if (cropMode) {
            cropStartRef.current = point;
            setCropRect({ x: point.x, y: point.y, w: 0, h: 0 });
            return;
        }
        if (tool === "picker") {
            const painted = pointerToPainted(event);
            const context = previewRef.current?.getContext("2d");
            if (context) {
                const px = Math.max(0, Math.min(context.canvas.width - 1, Math.round(painted.x)));
                const py = Math.max(0, Math.min(context.canvas.height - 1, Math.round(painted.y)));
                const data = context.getImageData(px, py, 1, 1).data;
                if (data[3] > 0) setPickedColor(`#${[data[0], data[1], data[2]].map((v) => v.toString(16).padStart(2, "0")).join("")}`);
            }
            return;
        }
        if (tool === "wand" || tool === "object") {
            const mode: SelectMode = shiftRef.current ? "add" : altRef.current ? "subtract" : selectModeRef.current;
            void (tool === "wand" ? runWand(point, mode) : runObjectSelect(point, mode));
            return;
        }
        if (tool === "quick") {
            if (!selected) return;
            const mode: SelectMode = shiftRef.current ? "add" : altRef.current ? "subtract" : selectModeRef.current;
            if (mode === "new") {
                setSelection(null);
                selectionRef.current = null;
            }
            quickPreviewRef.current = null;
            quickModeRef.current = mode;
            quickActiveRef.current = true;
            quickPendingRef.current = [point];
            quickLastRef.current = point;
            quickCursorRef.current = pointerToPainted(event);
            void startQuick(selected, mode);
            return;
        }
        if (tool === "marquee" || tool === "lasso" || tool === "fill") {
            selectStartRef.current = point;
            setSelection({ kind: tool === "lasso" ? "lasso" : marqueeShape, points: [point, point] });
            return;
        }
        if (tool === "move") {
            const active = layers.find((layer) => layer.id === selectedId && layer.visible);
            if (active) {
                // 先检测四角手柄（预览像素坐标，命中半径 10px）
                const painted = pointerToPainted(event);
                const handle = layerHandlePoints(active, transform, viewScale, size.width, size.height, panRef.current)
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
        // 累计擦除：优先基于已有 canvas（上次擦除结果）继续，否则从原始图开始。
        let iw: number, ih: number;
        if (layer.canvas) {
            iw = layer.canvas.width; ih = layer.canvas.height;
        } else {
            const image = await loadImage(layer.dataUrl);
            iw = image.width; ih = image.height;
        }
        const canvas = document.createElement("canvas");
        canvas.width = iw;
        canvas.height = ih;
        const context = canvas.getContext("2d");
        if (!context) return;
        if (layer.canvas) context.drawImage(layer.canvas, 0, 0);
        else context.drawImage(await loadImage(layer.dataUrl), 0, 0);
        const toImage = (value: { x: number; y: number }) => layerToImage(value, layer, iw, ih);
        eraserRef.current = { layerId: layer.id, canvas, toImage, lineWidth: Math.max(1, (brushSize / layer.width) * iw) };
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
        // 自愈：按键已松开(buttons=0)却仍有绘制状态，说明 pointerup 丢失（如松手在浏览器窗口外）。
        // 不清理会让捕获卡住、点击被吃、指针移动继续画框。
        if (event.buttons === 0 && captureIdRef.current !== null) {
            if (tool === "quick" && quickActiveRef.current) finishQuick();
            clearPointerState();
            return;
        }
        const panning = panGestureRef.current;
        if (panning) {
            const p = pointerToPainted(event);
            setPan({ x: panning.panX + p.x - panning.x, y: panning.panY + p.y - panning.y });
            return;
        }
        if (tool === "quick") {
            quickCursorRef.current = pointerToPainted(event);
            scheduleRender();
            if (quickActiveRef.current) {
                const point = pointerToCanvas(event);
                const last = quickLastRef.current;
                // 按笔刷半径 35% 采样路径点，点太多会拖慢生长，太少会漏掉颜色变化。
                if (!last || Math.abs(point.x - last.x) + Math.abs(point.y - last.y) >= quickRadius * 0.35) {
                    quickLastRef.current = point;
                    quickPendingRef.current.push(point);
                    if (!quickPumpRef.current) quickPumpRef.current = requestAnimationFrame(pumpQuick);
                }
            }
            return;
        }
        if ((tool === "marquee" || tool === "lasso" || tool === "fill") && selectStartRef.current) {
            const point = pointerToCanvas(event);
            const start = selectStartRef.current;
            if (tool === "lasso") {
                setSelection((prev) => prev ? { ...prev, points: [...prev.points, point] } : prev);
            } else {
                setSelection({ kind: marqueeShape, points: [start, point] });
            }
            return;
        }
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
            let dx = point.x - drag.startX, dy = point.y - drag.startY;
            // Shift 拖拽约束到水平/垂直/45°（与 PS 一致）
            if (shiftRef.current) {
                const ax = Math.abs(dx), ay = Math.abs(dy);
                if (ax > ay * 2) dy = 0;
                else if (ay > ax * 2) dx = 0;
                else { const m = (ax + ay) / 2; dx = Math.sign(dx) * m; dy = Math.sign(dy) * m; }
            }
            updateLayer(drag.id, { x: drag.originX + dx, y: drag.originY + dy });
            return;
        }
        if (drawRef.current && eraserRef.current && lastDrawRef.current) {
            strokeErase(lastDrawRef.current, point);
            lastDrawRef.current = point;
        }
    };

    const onPointerUp = (event?: ReactPointerEvent<HTMLCanvasElement>) => {
        // 释放指针捕获：松手若落在弹窗外，pointerup 可能不落到 canvas，捕获会一直卡住吃掉后续点击。
        if (event && captureIdRef.current !== null && event.currentTarget.hasPointerCapture?.(captureIdRef.current)) {
            event.currentTarget.releasePointerCapture(captureIdRef.current);
        }
        captureIdRef.current = null;
        const buffer = eraserRef.current;
        if (tool === "quick" && quickActiveRef.current) finishQuick();
        // fill 工具单击（未拖拽）= 油漆桶填充点下连通区；拖拽则是选区填充，二者分开。
        if (tool === "fill" && !cropMode && !panGestureRef.current && selectionRef.current) {
            const pts = selectionRef.current.points;
            if (pts.length >= 2) {
                const a = pts[0], b = pts[pts.length - 1];
                if (Math.abs(b.x - a.x) < 6 && Math.abs(b.y - a.y) < 6) void fillAtPoint(a);
            }
        }
        panGestureRef.current = null;
        selectStartRef.current = null;
        // 拖完裁剪框松手后必须清空起点，否则鼠标再移动会用旧起点不断重画框（看起来框一直在变）。
        cropStartRef.current = null;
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
        setLayers((prev) => prev.map((layer) => (layer.id === id ? { ...layer, canvas: finished, rev: (layer.rev || 0) + 1 } : layer)));
        scheduleRender();
    };

    // 对选区执行删除(擦成透明)/填充。作用在选中图层的离屏 canvas 上。
    const applySelection = async (op: "delete" | "fill") => {
        const sel = selectionRef.current;
        if (!sel || (!sel.mask && sel.points.length < 2) || !selected) { setError("请先在图片上框选区域"); return; }
        const layer = selected;
        // 始终新建 canvas 复制内容再改：绝不原地改 layer.canvas，否则会污染 pushHistory 里保存的同一引用，撤销失效。
        let source: CanvasImageSource;
        if (layer.canvas) source = layer.canvas;
        else source = await loadImage(layer.dataUrl);
        const canvas = document.createElement("canvas");
        canvas.width = "naturalWidth" in source ? source.naturalWidth : source.width;
        canvas.height = "naturalHeight" in source ? source.naturalHeight : source.height;
        const context = canvas.getContext("2d");
        if (!context) return;
        context.drawImage(source, 0, 0);
        if (sel.mask) {
            if (sel.mask.width !== canvas.width || sel.mask.height !== canvas.height) { setError("选区与当前图层尺寸不符，请重新选择"); return; }
            if (!maskHasPixels(sel.mask)) { setError("选区内没有内容"); return; }
            pushHistory();
            const tint = maskToCanvas(sel.mask);
            if (op === "delete") {
                context.globalCompositeOperation = "destination-out";
                context.drawImage(tint, 0, 0);
            } else {
                const solid = document.createElement("canvas");
                solid.width = canvas.width; solid.height = canvas.height;
                const sctx = solid.getContext("2d")!;
                sctx.fillStyle = pickedColor;
                sctx.fillRect(0, 0, solid.width, solid.height);
                sctx.globalCompositeOperation = "destination-in";
                sctx.drawImage(tint, 0, 0);
                context.drawImage(solid, 0, 0);
            }
            setLayers((prev) => prev.map((item) => (item.id === layer.id ? { ...item, canvas, rev: (item.rev || 0) + 1 } : item)));
            setSelection(null);
            scheduleRender();
            return;
        }
        pushHistory();
        const pts = sel.points.map((p) => layerToImage(p, layer, canvas.width, canvas.height));
        context.save();
        context.beginPath();
        if (sel.kind === "ellipse") {
            const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
            const x0 = Math.min(...xs), y0 = Math.min(...ys), x1 = Math.max(...xs), y1 = Math.max(...ys);
            context.ellipse((x0 + x1) / 2, (y0 + y1) / 2, Math.max(1, (x1 - x0) / 2), Math.max(1, (y1 - y0) / 2), 0, 0, Math.PI * 2);
        } else {
            context.moveTo(pts[0].x, pts[0].y);
            for (let i = 1; i < pts.length; i++) context.lineTo(pts[i].x, pts[i].y);
            context.closePath();
        }
        context.clip();
        if (op === "delete") {
            context.clearRect(0, 0, canvas.width, canvas.height);
        } else {
            context.fillStyle = pickedColor;
            context.fillRect(0, 0, canvas.width, canvas.height);
        }
        context.restore();
        setLayers((prev) => prev.map((item) => (item.id === layer.id ? { ...item, canvas, rev: (item.rev || 0) + 1 } : item)));
        setSelection(null);
        scheduleRender();
    };

    // 取图层原图像素数据（智能选择的输入）。按 canvas/dataUrl 引用缓存，避免每次点击都全图 getImageData。
    const layerPixels = async (layer: PixelEditLayer) => {
        const key = layer.canvas ?? layer.dataUrl;
        const cached = sourceCacheRef.current;
        if (cached?.key === key) return cached;
        let source: CanvasImageSource;
        if (layer.canvas) source = layer.canvas;
        else source = await loadImage(layer.dataUrl);
        const canvas = document.createElement("canvas");
        canvas.width = "naturalWidth" in source ? source.naturalWidth : source.width;
        canvas.height = "naturalHeight" in source ? source.naturalHeight : source.height;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (!context) return null;
        context.drawImage(source, 0, 0);
        const entry = { key, canvas, image: context.getImageData(0, 0, canvas.width, canvas.height) };
        sourceCacheRef.current = entry;
        return entry;
    };

    // 按选区模式合并到现有选区：new 替换、add 并集、subtract 减去（原选区为空时保持原样）。
    // 合并结果为空（减选减光、点在透明区等）时清掉选区，避免空 mask 被当成有效选区（添加蒙版会清空整层）。
    const applySelectMask = (mask: MaskBuffer, mode: SelectMode) => {
        const base = selectionRef.current?.mask ?? null;
        if (mode === "subtract" && !base) return;
        const next = combineMasks(base, mask, mode);
        if (next && maskHasPixels(next)) {
            setSelection({ kind: "mask", points: [], mask: next });
            scheduleRender();
            return;
        }
        if (mode === "add") return; // 加选不会清掉已有选区（含框选/套索 points 选区）
        setSelection(null);
        scheduleRender();
    };

    // 魔棒：单击一点，按容差选出连通同色区。
    const runWand = async (point: { x: number; y: number }, mode: SelectMode) => {
        const layer = selected;
        if (!layer) return;
        const pixels = await layerPixels(layer);
        if (!pixels) return;
        const { image } = pixels;
        const p = layerToImage(point, layer, image.width, image.height);
        if (p.x < 0 || p.y < 0 || p.x >= image.width || p.y >= image.height) return;
        applySelectMask(selectRegionAt(image, p.x, p.y, tolerance, 0.01, "small"), mode);
    };

    // 快速选择：降采样图上按笔画增量区域生长，拖动中每帧推进生长并实时刷新预览，松手放大回原图尺寸。
    const pumpQuick = useCallback(() => {
        quickPumpRef.current = 0;
        const session = quickRef.current;
        const meta = quickMetaRef.current;
        if (!session || !meta || !quickActiveRef.current) return;
        const pending = quickPendingRef.current;
        if (pending.length) {
            for (const p of pending) {
                const q = layerToImage(p, meta.layer, meta.imageW, meta.imageH);
                session.addPoint(q.x, q.y, meta.radius);
            }
            quickPendingRef.current = [];
        }
        const more = session.step(50000);
        quickPreviewRef.current = session.peek();
        scheduleRender();
        if (more) quickPumpRef.current = requestAnimationFrame(pumpQuick);
    }, [scheduleRender]);

    const startQuick = async (layer: PixelEditLayer, mode: SelectMode) => {
        const pixels = await layerPixels(layer);
        if (!pixels || !quickActiveRef.current) return;
        const { image } = pixels;
        const base = mode !== "new" ? selectionRef.current?.mask ?? null : null;
        const radius = Math.max(1, (quickRadius / layer.width) * image.width);
        quickMetaRef.current = { layer, imageW: image.width, imageH: image.height, radius, base, mode };
        quickRef.current = createQuickSelection(image, tolerance, 1024);
        if (!quickPumpRef.current) quickPumpRef.current = requestAnimationFrame(pumpQuick);
    };

    const finishQuick = useCallback(() => {
        quickActiveRef.current = false;
        if (quickPumpRef.current) { cancelAnimationFrame(quickPumpRef.current); quickPumpRef.current = 0; }
        quickCursorRef.current = null;
        const session = quickRef.current;
        const meta = quickMetaRef.current;
        const pending = quickPendingRef.current;
        quickRef.current = null;
        quickMetaRef.current = null;
        quickPendingRef.current = [];
        quickLastRef.current = null;
        if (session && meta) {
            for (const p of pending) {
                const q = layerToImage(p, meta.layer, meta.imageW, meta.imageH);
                session.addPoint(q.x, q.y, meta.radius);
            }
            const small = session.finish("auto");
            const full = upscaleMask(small, meta.imageW, meta.imageH);
            const next = combineMasks(meta.base, full, meta.mode);
            quickPreviewRef.current = null;
            if (next && maskHasPixels(next)) setSelection({ kind: "mask", points: [], mask: next });
            else if (next && meta.mode !== "add") setSelection(null); // 新选/减选结果为空 → 取消选区
        } else {
            quickPreviewRef.current = null;
        }
        scheduleRender();
    }, [scheduleRender]);

    // 对象选择：单击一点，以点击处小圆盘为前景种子，按颜色边界生长出整个对象（与快速选择同一套算法，点击即出结果）。
    const runObjectSelect = async (point: { x: number; y: number }, mode: SelectMode) => {
        const layer = selected;
        if (!layer) return;
        const pixels = await layerPixels(layer);
        if (!pixels) return;
        const { image } = pixels;
        const p = layerToImage(point, layer, image.width, image.height);
        if (p.x < 0 || p.y < 0 || p.x >= image.width || p.y >= image.height) return;
        applySelectMask(selectRegionAt(image, p.x, p.y, tolerance + 10, 0.04), mode);
    };
    useEffect(() => () => {
        cancelAnimationFrame(quickPumpRef.current);
    }, []);
    // 选中智能选择工具后预读图层像素并提前降采样，第一次点击不用等 getImageData / 降采样。
    useEffect(() => {
        if (tool !== "wand" && tool !== "quick" && tool !== "object") return;
        if (!selected) return;
        let cancelled = false;
        const timer = window.setTimeout(() => {
            void layerPixels(selected).then((entry) => {
                if (!cancelled && entry) prepareSelectionImage(entry.image, 1024);
            });
        }, 0);
        return () => { cancelled = true; window.clearTimeout(timer); };
    }, [tool, selected]);
    // 切走快速选择工具时收掉未完成的拖动与预览。
    useEffect(() => {
        if (tool === "quick") return;
        if (quickPumpRef.current) { cancelAnimationFrame(quickPumpRef.current); quickPumpRef.current = 0; }
        quickActiveRef.current = false;
        quickRef.current = null;
        quickMetaRef.current = null;
        quickPendingRef.current = [];
        quickLastRef.current = null;
        quickCursorRef.current = null;
        if (quickPreviewRef.current) { quickPreviewRef.current = null; scheduleRender(); }
    }, [tool, scheduleRender]);

    // 油漆桶：fill 工具单击时，从点击像素做 flood fill 填充连通的同色区域。
    const fillAtPoint = async (point: { x: number; y: number }) => {
        const layer = selected;
        if (!layer) return;
        let source: CanvasImageSource;
        if (layer.canvas) source = layer.canvas;
        else source = await loadImage(layer.dataUrl);
        const canvas = document.createElement("canvas");
        canvas.width = "naturalWidth" in source ? source.naturalWidth : source.width;
        canvas.height = "naturalHeight" in source ? source.naturalHeight : source.height;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (!context) return;
        context.drawImage(source, 0, 0);
        const p = layerToImage(point, layer, canvas.width, canvas.height);
        const sx = Math.floor(p.x), sy = Math.floor(p.y);
        if (sx < 0 || sy < 0 || sx >= canvas.width || sy >= canvas.height) return;
        const data = context.getImageData(0, 0, canvas.width, canvas.height);
        const px = data.data;
        const at = (x: number, y: number) => (y * canvas.width + x) * 4;
        const start = at(sx, sy);
        const tr = px[start], tg = px[start + 1], tb = px[start + 2], ta = px[start + 3];
        const hex = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(pickedColor);
        const fill = hex ? [parseInt(hex[1], 16), parseInt(hex[2], 16), parseInt(hex[3], 16), 255] : [255, 255, 255, 255];
        if (Math.abs(tr - fill[0]) < 2 && Math.abs(tg - fill[1]) < 2 && Math.abs(tb - fill[2]) < 2 && Math.abs(ta - fill[3]) < 2) return;
        // 容差 32：颜色距离小于该值视为同色；透明区与非透明区绝不互通。
        // 用标量局部变量而非数组索引，热循环里省掉属性查找与函数调用。
        const opaque = ta > 0;
        const near = (i: number) => (px[i + 3] > 0) === opaque
            && Math.abs(px[i] - tr) < 32 && Math.abs(px[i + 1] - tg) < 32
            && Math.abs(px[i + 2] - tb) < 32 && Math.abs(px[i + 3] - ta) < 32;
        // 32 位像素视图：按平台字节序组装填充色，保证 RGBA 写回顺序正确。
        const px32 = new Uint32Array(data.data.buffer);
        const orderProbe = new Uint8Array(new Uint32Array([0x01020304]).buffer);
        const fill32 = orderProbe[0] === 4
            ? ((fill[3] << 24) | (fill[2] << 16) | (fill[1] << 8) | fill[0]) >>> 0
            : ((fill[0] << 24) | (fill[1] << 16) | (fill[2] << 8) | fill[3]) >>> 0;
        // Scanline flood fill：整行连续段一次填充，栈只存段起点。
        // 逐像素版对 300 万像素要入栈上千万次；scanline 只在段的上下边界换行，栈操作降到行数级。
        const w = canvas.width, h = canvas.height;
        const seen = new Uint8Array(w * h);
        const stack: number[] = [sy * w + sx];
        const isFillable = (idx: number) => !seen[idx] && near(idx * 4);
        while (stack.length) {
            const seed = stack.pop()!;
            const y = (seed / w) | 0, seedX = seed - y * w;
            if (!isFillable(seed)) continue;
            // 向左右扩展出该行连续可填段
            let left = seedX, right = seedX;
            while (left > 0 && isFillable(y * w + left - 1)) left--;
            while (right < w - 1 && isFillable(y * w + right + 1)) right++;
            // 整段填充并标记：用 32 位视图一次写一个像素（4 次字节写降到 1 次）。
            const rowBase = y * w;
            for (let x = left; x <= right; x++) {
                seen[rowBase + x] = 1;
                px32[rowBase + x] = fill32;
            }
            // 相邻两行在 [left,right] 内找可填段的起点入栈（每段只压一个点）
            for (const ny of [y - 1, y + 1]) {
                if (ny < 0 || ny >= h) continue;
                let x = left;
                while (x <= right) {
                    if (isFillable(ny * w + x)) {
                        stack.push(ny * w + x);
                        while (x <= right && isFillable(ny * w + x)) x++;
                    } else x++;
                }
            }
        }
        context.putImageData(data, 0, 0);
        pushHistory();
        setLayers((prev) => prev.map((item) => (item.id === layer.id ? { ...item, canvas, rev: (item.rev || 0) + 1 } : item)));
        setSelection(null);
        scheduleRender();
    };

    // 复制选区：把选区内的像素提取成一个新图层，可独立移动/编辑。
    const copySelection = async () => {
        const sel = selectionRef.current;
        if (!sel || (!sel.mask && sel.points.length < 2) || !selected) { setError("请先框选区域"); return; }
        const layer = selected;
        let source: HTMLCanvasElement;
        if (layer.canvas) source = layer.canvas;
        else {
            const image = await loadImage(layer.dataUrl);
            source = document.createElement("canvas");
            source.width = image.width; source.height = image.height;
            source.getContext("2d")?.drawImage(image, 0, 0);
        }
        if (sel.mask) {
            if (sel.mask.width !== source.width || sel.mask.height !== source.height) { setError("选区与当前图层尺寸不符，请重新选择"); return; }
            const picked = document.createElement("canvas");
            picked.width = source.width; picked.height = source.height;
            const pctx = picked.getContext("2d");
            if (!pctx) return;
            pctx.drawImage(source, 0, 0);
            pctx.globalCompositeOperation = "destination-in";
            pctx.drawImage(maskToCanvas(sel.mask), 0, 0);
            const bounds = findContentBounds(pctx.getImageData(0, 0, picked.width, picked.height).data, picked.width, picked.height);
            if (!bounds) { setError("选区内没有内容"); return; }
            const cut = document.createElement("canvas");
            cut.width = bounds.width; cut.height = bounds.height;
            cut.getContext("2d")?.drawImage(picked, -bounds.x, -bounds.y);
            const box = fitToStage(bounds.width, bounds.height, size);
            const newLayer: PixelEditLayer = {
                id: `layer-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                title: "复制选区", dataUrl: cut.toDataURL("image/png"), canvas: cut, visible: true,
                x: box.x, y: box.y, width: box.width, height: box.height, rotation: 0, opacity: 1,
            };
            pushHistory();
            setLayers((prev) => [...prev, newLayer]);
            setSelectedId(newLayer.id);
            setSelection(null);
            setTool("move");
            scheduleRender();
            return;
        }
        const toImage = (value: { x: number; y: number }) => layerToImage(value, layer, source.width, source.height);
        const imgPts = sel.points.map(toImage);
        const xs = imgPts.map((p) => p.x), ys = imgPts.map((p) => p.y);
        const bx = Math.max(0, Math.floor(Math.min(...xs))), by = Math.max(0, Math.floor(Math.min(...ys)));
        const bw = Math.min(source.width - bx, Math.ceil(Math.max(...xs) - bx));
        const bh = Math.min(source.height - by, Math.ceil(Math.max(...ys) - by));
        if (bw < 1 || bh < 1) { setError("选区无效"); return; }
        const cut = document.createElement("canvas");
        cut.width = bw; cut.height = bh;
        const cctx = cut.getContext("2d");
        if (!cctx) return;
        cctx.save();
        cctx.beginPath();
        if (sel.kind === "ellipse") {
            cctx.ellipse((Math.min(...xs) + Math.max(...xs)) / 2 - bx, (Math.min(...ys) + Math.max(...ys)) / 2 - by, bw / 2, bh / 2, 0, 0, Math.PI * 2);
        } else {
            cctx.moveTo(imgPts[0].x - bx, imgPts[0].y - by);
            for (let i = 1; i < imgPts.length; i++) cctx.lineTo(imgPts[i].x - bx, imgPts[i].y - by);
            cctx.closePath();
        }
        cctx.clip();
        cctx.drawImage(source, -bx, -by);
        cctx.restore();
        // 新图层放到画布中央偏下，便于看到并拖动
        const box = fitToStage(bw, bh, size);
        const newLayer: PixelEditLayer = {
            id: `layer-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            title: "复制选区", dataUrl: cut.toDataURL("image/png"), canvas: cut, visible: true,
            x: box.x, y: box.y, width: box.width, height: box.height, rotation: 0, opacity: 1,
        };
        pushHistory();
        setLayers((prev) => [...prev, newLayer]);
        setSelectedId(newLayer.id);
        setSelection(null);
        setTool("move");
        scheduleRender();
    };

    // 添加蒙版：保留选区内内容，选区外擦成透明（等效于建立选区蒙版）。
    const addMask = async () => {
        const sel = selectionRef.current;
        if (!sel || (!sel.mask && sel.points.length < 2) || !selected) { setError("请先框选要保留的区域"); return; }
        const layer = selected;
        let source: HTMLCanvasElement;
        if (layer.canvas) source = layer.canvas;
        else {
            const image = await loadImage(layer.dataUrl);
            source = document.createElement("canvas");
            source.width = image.width; source.height = image.height;
            source.getContext("2d")?.drawImage(image, 0, 0);
        }
        if (sel.mask) {
            if (sel.mask.width !== source.width || sel.mask.height !== source.height) { setError("选区与当前图层尺寸不符，请重新选择"); return; }
            if (!maskHasPixels(sel.mask)) { setError("选区内没有内容"); return; }
            const masked = document.createElement("canvas");
            masked.width = source.width; masked.height = source.height;
            const mctx = masked.getContext("2d");
            if (!mctx) return;
            mctx.drawImage(source, 0, 0);
            mctx.globalCompositeOperation = "destination-in";
            mctx.drawImage(maskToCanvas(sel.mask), 0, 0);
            pushHistory();
            setLayers((prev) => prev.map((item) => (item.id === layer.id ? { ...item, canvas: masked, rev: (item.rev || 0) + 1 } : item)));
            setSelection(null);
            scheduleRender();
            return;
        }
        const toImage = (value: { x: number; y: number }) => layerToImage(value, layer, source.width, source.height);
        const pts = sel.points.map(toImage);
        const masked = document.createElement("canvas");
        masked.width = source.width; masked.height = source.height;
        const mctx = masked.getContext("2d");
        if (!mctx) return;
        mctx.drawImage(source, 0, 0);
        mctx.globalCompositeOperation = "destination-in";
        mctx.beginPath();
        if (sel.kind === "ellipse") {
            const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
            mctx.ellipse((Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2, (Math.max(...xs) - Math.min(...xs)) / 2, (Math.max(...ys) - Math.min(...ys)) / 2, 0, 0, Math.PI * 2);
        } else {
            mctx.moveTo(pts[0].x, pts[0].y);
            for (let i = 1; i < pts.length; i++) mctx.lineTo(pts[i].x, pts[i].y);
            mctx.closePath();
        }
        mctx.fill();
        mctx.globalCompositeOperation = "source-over";
        pushHistory();
        setLayers((prev) => prev.map((item) => (item.id === layer.id ? { ...item, canvas: masked, rev: (item.rev || 0) + 1 } : item)));
        setSelection(null);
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

    // 旋转：有选中图层则只转该图层（PS 行为），否则转整张画布。
    const rotateSelection = (steps: number) => {
        pushHistory();
        if (selected) {
            updateLayer(selected.id, { rotation: selected.rotation + steps * 90 });
        } else {
            setTransform((prev) => ({ ...prev, rotation: (((prev.rotation + steps * 90) % 360) + 360) % 360 as PixelCanvasTransform["rotation"] }));
        }
    };
    // 翻转：有选中图层则只翻该图层，否则翻整张画布。
    const flipSelection = (axis: "h" | "v") => {
        pushHistory();
        if (selected) {
            updateLayer(selected.id, axis === "h" ? { flipH: !selected.flipH } : { flipV: !selected.flipV });
        } else {
            setTransform((prev) => (axis === "h" ? { ...prev, flipH: !prev.flipH } : { ...prev, flipV: !prev.flipV }));
        }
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
    cropHandlerRef.current = { confirm: applyCrop, cancel: cancelCrop, active: cropMode };

    // 切图：把选中图层按网格切成多个图层，平铺在工作画布上。
    const splitLayer = async (cols: number, rows: number) => {
        if (!selected) { setError("请先选中要切图的图层"); return; }
        setSubmitting(true);
        setError("");
        try {
            const source = selected.canvas ? selected.canvas.toDataURL("image/png") : selected.dataUrl;
            const pieces = await splitDataUrl(source, {
                verticalLines: Array.from({ length: cols - 1 }, (_, i) => (i + 1) / cols),
                horizontalLines: Array.from({ length: rows - 1 }, (_, i) => (i + 1) / rows),
            });
            // 切片紧密排列在原图范围内（不加间隙），避免散出画布/覆盖其它区域。
            const pw = selected.width / cols, ph = selected.height / rows;
            const newLayers: PixelEditLayer[] = pieces.map((piece, index) => ({
                id: `layer-${Date.now()}-${index}`,
                title: `切片 ${index + 1}`,
                dataUrl: piece.dataUrl, visible: true,
                x: Math.round(selected.x + (index % cols) * pw),
                y: Math.round(selected.y + Math.floor(index / cols) * ph),
                width: pw, height: ph, rotation: 0, opacity: 1,
            }));
            pushHistory();
            setLayers((prev) => [...prev.filter((layer) => layer.id !== selected.id), ...newLayers]);
            setSelectedId(newLayers[0]?.id || null);
        } catch { setError("切图失败"); }
        finally { setSubmitting(false); }
    };

    // 查看大图：优先显示当前选中图层的原始内容，否则显示整张合成图。
    const openViewLarge = async () => {
        if (selected) {
            if (selected.canvas) { setLargeSrc(selected.canvas.toDataURL("image/png")); setViewLarge(true); return; }
            if (selected.dataUrl) {
                const src = selected.dataUrl.startsWith("data:") || selected.dataUrl.startsWith("blob:") ? selected.dataUrl : getProxyUrl(selected.dataUrl);
                setLargeSrc(src); setViewLarge(true); return;
            }
        }
        try {
            const result = await compositePixelLayers(layers, size.width, size.height, adjust, transform);
            setLargeSrc(result.dataUrl);
            setViewLarge(true);
        } catch { setError("生成预览失败"); }
    };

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

    // 保存当前图：合成后生成新节点，并标记为已保存。
    const saveCurrent = async () => {
        if (!activeImage) return;
        setError("");
        setSubmitting(true);
        try {
            // 保存时裁掉四周透明留白，节点不再带容器棋盘格；各图层用同一裁剪框保证叠加对齐。
            const result = await compositePixelLayers(layers, size.width, size.height, adjust, transform, true);
            const snapshots = await buildPixelLayerSnapshots(layers, size.width, size.height, adjust, transform, result.bounds);
            const built = buildCanvasNodeLayers(snapshots.map((item) => ({ content: item.content, width: item.width, height: item.height })), snapshots.map((item) => item.title));
            onConfirm(activeImage.id, { composite: result, layers: built });
            savedRef.current.add(activeImage.id);
            statesRef.current.set(activeImage.id, captureSnapshot());
            initialStatesRef.current.set(activeImage.id, fingerprint(captureSnapshot()));
            setSavedVersion((v) => v + 1);
        } catch {
            setError("合成失败，请重试");
        } finally {
            setSubmitting(false);
        }
    };

    // 切换图片：先保存当前编辑状态到缓存，再加载目标图状态。
    const switchImage = (index: number) => {
        if (index === activeIndex || !activeImage || !images[index]) return;
        statesRef.current.set(activeImage.id, captureSnapshot());
        const target = images[index];
        const snap = statesRef.current.get(target.id);
        if (snap) applySnapshot(snap);
        setActiveIndex(index);
        setSelection(null); // mask 选区绑定图层尺寸，切图后失效
        quickPreviewRef.current = null;
        quickActiveRef.current = false;
        quickRef.current = null;
        setError("");
    };

    // 关闭：检查有改动但未保存的图，提示确认。
    const requestClose = () => {
        statesRef.current.set(activeImage?.id || "", captureSnapshot());
        const unsaved = images.filter((img) => {
            const snap = statesRef.current.get(img.id);
            const init = initialStatesRef.current.get(img.id);
            return snap && init && fingerprint(snap) !== init && !savedRef.current.has(img.id);
        });
        if (unsaved.length) {
            Modal.confirm({
                title: "有未保存的修改",
                content: `${unsaved.map((img) => img.title).join("、")} 尚未保存。关闭后这些修改将丢失，确定关闭吗？`,
                okText: "仍然关闭", okType: "danger", cancelText: "返回继续编辑",
                onOk: () => onClose(),
            });
            return;
        }
        onClose();
    };
    closeRef.current = requestClose;

    const iconToolbar = "grid size-8 shrink-0 place-items-center rounded-md transition hover:bg-current/10 disabled:cursor-not-allowed disabled:opacity-30";
    const iconToolbarActive = "!bg-blue-500/15 !text-blue-500";
    const splitMenu = { items: ([
        [2, 2], [3, 2], [2, 3], [3, 3], [4, 4],
    ] as const).map(([cols, rows]) => ({ key: `${cols}x${rows}`, label: `${cols} × ${rows} 网格`, onClick: () => void splitLayer(cols, rows) })) };

    return (
        <>
            <div className="flex h-[92vh] min-h-[560px] flex-col gap-3">
                {/* 区域1：工具栏（PS 风格纯图标 + tooltip） */}
                <div className="flex flex-wrap items-center gap-0.5 rounded-lg border border-black/10 px-1.5 py-1 dark:border-white/10">
                    <Tooltip title="移动 (V)"><button type="button" className={`${iconToolbar} ${tool === "move" ? iconToolbarActive : ""}`} onClick={() => { setTool("move"); setCropMode(false); }}><Move className="size-4" /></button></Tooltip>
                    <Tooltip title="擦除 (E)"><button type="button" className={`${iconToolbar} ${tool === "eraser" ? iconToolbarActive : ""}`} onClick={() => { setTool("eraser"); setCropMode(false); }}><Eraser className="size-4" /></button></Tooltip>
                    <Tooltip title="文字 (T)"><button type="button" className={`${iconToolbar} ${tool === "text" ? iconToolbarActive : ""}`} onClick={() => { setTool("text"); setCropMode(false); }}><Type className="size-4" /></button></Tooltip>
                    <Dropdown trigger={["click"]} menu={{ items: [
                        { key: "rect", label: "矩形选框", icon: <Square className="size-4" />, onClick: () => { setMarqueeShape("rect"); setTool("marquee"); setCropMode(false); } },
                        { key: "ellipse", label: "椭圆选框", icon: <Circle className="size-4" />, onClick: () => { setMarqueeShape("ellipse"); setTool("marquee"); setCropMode(false); } },
                    ] }}>
                        <button type="button" title="选框 (M)" aria-label="选框 (M)" className={`${iconToolbar} ${tool === "marquee" ? iconToolbarActive : ""}`}><Square className="size-4" /></button>
                    </Dropdown>
                    <Tooltip title="套索 (L)"><button type="button" className={`${iconToolbar} ${tool === "lasso" ? iconToolbarActive : ""}`} onClick={() => { setTool("lasso"); setCropMode(false); }}><Lasso className="size-4" /></button></Tooltip>
                    <Dropdown trigger={["click"]} menu={{ items: [
                        { key: "wand", label: "魔棒工具（点击选同色区）", icon: <WandSparkles className="size-4" />, onClick: () => { setTool("wand"); setCropMode(false); } },
                        { key: "quick", label: "快速选择（拖动涂抹选取）", icon: <Sparkles className="size-4" />, onClick: () => { setTool("quick"); setCropMode(false); } },
                        { key: "object", label: "对象选择（点击智能抠出对象）", icon: <Scan className="size-4" />, onClick: () => { setTool("object"); setCropMode(false); } },
                    ] }}>
                        <button type="button" title="智能选择（魔棒 / 快速选择 / 对象选择）" aria-label="智能选择（魔棒 / 快速选择 / 对象选择）" className={`${iconToolbar} ${tool === "wand" || tool === "quick" || tool === "object" ? iconToolbarActive : ""}`}><WandSparkles className="size-4" /></button>
                    </Dropdown>
                    <Tooltip title="取色器 (I)"><button type="button" className={`${iconToolbar} ${tool === "picker" ? iconToolbarActive : ""}`} onClick={() => { setTool("picker"); setCropMode(false); }}><Pipette className="size-4" /></button></Tooltip>
                    <Tooltip title="填充 (G)"><button type="button" className={`${iconToolbar} ${tool === "fill" ? iconToolbarActive : ""}`} onClick={() => { setTool("fill"); setCropMode(false); }}><PaintBucket className="size-4" /></button></Tooltip>
                    <ToolDivider />
                    <Tooltip title="添加图片 / PSD"><label className="flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-md px-1.5 text-xs transition hover:bg-current/10"><ImagePlus className="size-4" />添加图片<input type="file" accept="image/*,.psd,image/vnd.adobe.photoshop" className="hidden" onChange={(event) => { handleFile(event.target.files?.[0]); event.target.value = ""; }} /></label></Tooltip>
                    <Tooltip title="裁剪 (C)"><button type="button" className={`${iconToolbar} ${cropMode ? iconToolbarActive : ""}`} onClick={() => cropMode ? cancelCrop() : (setTool("move"), setCropMode(true))}><Crop className="size-4" /></button></Tooltip>
                    <Dropdown trigger={["click"]} menu={splitMenu} placement="bottomRight">
                        <button type="button" title="切图（切片）" aria-label="切图（切片）" className={iconToolbar}><Scissors className="size-4" /></button>
                    </Dropdown>
                    <Tooltip title="下载图片"><button type="button" className={iconToolbar} onClick={() => void downloadImage()}><Download className="size-4" /></button></Tooltip>
                    <ToolDivider />
                    <Tooltip title={selected ? "逆时针旋转 90°（选中图层）" : "逆时针旋转 90°（整图）"}><button type="button" className={iconToolbar} onClick={() => rotateSelection(-1)}><RotateCcw className="size-4" /></button></Tooltip>
                    <Tooltip title={selected ? "顺时针旋转 90°（选中图层）" : "顺时针旋转 90°（整图）"}><button type="button" className={iconToolbar} onClick={() => rotateSelection(1)}><RotateCw className="size-4" /></button></Tooltip>
                    <Tooltip title={selected ? "水平翻转（选中图层）" : "水平翻转（整图）"}><button type="button" className={iconToolbar} onClick={() => flipSelection("h")}><FlipHorizontal className="size-4" /></button></Tooltip>
                    <Tooltip title={selected ? "垂直翻转（选中图层）" : "垂直翻转（整图）"}><button type="button" className={iconToolbar} onClick={() => flipSelection("v")}><FlipVertical className="size-4" /></button></Tooltip>
                    <ToolDivider />
                    <Tooltip title="缩小"><button type="button" className={iconToolbar} onClick={() => setViewScale((v) => Math.max(0.25, +(v - 0.25).toFixed(2)))}><ZoomOut className="size-4" /></button></Tooltip>
                    <span className="w-12 text-center text-xs tabular-nums opacity-70">{Math.round(viewScale * 100)}%</span>
                    <Tooltip title="放大"><button type="button" className={iconToolbar} onClick={() => setViewScale((v) => Math.min(3, +(v + 0.25).toFixed(2)))}><ZoomIn className="size-4" /></button></Tooltip>
                    <Tooltip title="适应窗口 (100%) · 双击画布"><button type="button" className={iconToolbar} onClick={fitView}><Maximize2 className="size-4" /></button></Tooltip>
                    <Tooltip title={selected ? `查看大图（${selected.title}）` : "查看大图（合成图）"}><button type="button" className={iconToolbar} onClick={() => void openViewLarge()}><Eye className="size-4" /></button></Tooltip>
                    <Tooltip title={lockRatio ? "裁剪：锁定比例（点击取消）" : "裁剪：自由比例（点击锁定）"}><button type="button" className={`${iconToolbar} ${lockRatio ? iconToolbarActive : ""}`} onClick={() => setLockRatio((v) => !v)}><Scan className="size-4" /></button></Tooltip>
                    <ToolDivider />
                    <Tooltip title="还原 (Ctrl+Z)"><button type="button" className={iconToolbar} disabled={!history.length} onClick={undo}><Undo2 className="size-4" /></button></Tooltip>
                </div>

                <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
                    {/* 区域2：编辑区 */}
                    <div className="flex min-h-[420px] min-w-0 flex-col gap-2">
                        <div ref={setStageRef}
                            className={`relative flex min-h-[420px] min-w-0 flex-1 items-center justify-center overflow-hidden rounded-xl border bg-[#d9d9d9] dark:bg-[#2b2b2b] p-2 transition-colors ${dragOver ? "border-blue-500 ring-2 ring-inset ring-blue-500/50" : "border-black/10 dark:border-white/10"}`}
                            onDragEnter={(event) => { event.preventDefault(); setDragOver(true); }}
                            onDragOver={(event) => { event.preventDefault(); setDragOver(true); }}
                            onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragOver(false); }}
                            onDrop={handleDrop}>
                            <canvas ref={previewRef} className="block cursor-crosshair touch-none rounded-sm" style={{ width: size.width || "100%", height: size.height || "100%" }} onWheel={onWheel} onDoubleClick={fitView} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} onPointerLeave={() => { if (quickCursorRef.current) { quickCursorRef.current = null; scheduleRender(); } }} />
                        </div>
                        {cropMode ? (
                            <div className="flex items-center justify-center gap-2 rounded-lg border border-blue-500/40 bg-blue-500/5 p-2 text-xs">
                                <span className="opacity-75">在图片上拖拽框选要保留的区域</span>
                                <Button size="small" onClick={() => setLockRatio((v) => !v)}>{lockRatio ? "锁定比例" : "自由比例"}</Button>
                                <Button size="small" type="primary" onClick={applyCrop}>应用裁剪</Button>
                                <Button size="small" onClick={cancelCrop}>取消</Button>
                            </div>
                        ) : null}
                        {images.length > 1 ? (
                            <div className="thin-scrollbar flex items-center gap-2 overflow-x-auto rounded-lg border border-black/10 p-2 dark:border-white/10">
                                <span className="shrink-0 text-xs opacity-60">图片</span>
                                {images.map((img, index) => {
                                    const snap = statesRef.current.get(img.id);
                                    const isSaved = savedRef.current.has(img.id);
                                    const dirty = snap && initialStatesRef.current.get(img.id) && fingerprint(snap) !== initialStatesRef.current.get(img.id);
                                    return (
                                        <button key={img.id} type="button" onClick={() => switchImage(index)}
                                            className={`relative flex shrink-0 items-center gap-1.5 rounded-md border px-1.5 py-1 text-xs transition ${index === activeIndex ? "border-blue-500 bg-blue-500/10" : "border-black/10 hover:bg-current/5 dark:border-white/10"}`}>
                                            <img src={img.dataUrl} alt="" className="size-7 rounded object-cover" />
                                            <span className="max-w-24 truncate">{img.title}</span>
                                            {dirty && !isSaved ? <span className="size-1.5 rounded-full bg-amber-500" title="未保存" /> : null}
                                            {isSaved ? <span className="text-[10px] text-green-500">✓</span> : null}
                                        </button>
                                    );
                                })}
                            </div>
                        ) : null}
                        {tool === "marquee" || tool === "lasso" || tool === "fill" || tool === "picker" || tool === "wand" || tool === "quick" || tool === "object" ? (
                            <div className="flex flex-col gap-2 rounded-lg border border-black/10 p-2 text-xs dark:border-white/10">
                                {(tool === "wand" || tool === "quick" || tool === "object") ? (
                                    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                                        <input type="color" value={pickedColor} onChange={(e) => setPickedColor(e.target.value)} className="size-7 cursor-pointer rounded border border-black/10 bg-transparent p-0.5 dark:border-white/10" title="填充颜色" />
                                        <span className="font-mono tabular-nums">rgb({hexToRgb(pickedColor)})</span>
                                        <span className="h-5 w-px bg-black/10 dark:bg-white/10" />
                                        <div className="flex items-center gap-0.5 rounded-md border border-black/10 p-0.5 dark:border-white/10">
                                            {([
                                                { key: "new", icon: <Square className="size-3.5" />, title: "新选区" },
                                                { key: "add", icon: <SquarePlus className="size-3.5" />, title: "添加到选区 (Shift)" },
                                                { key: "subtract", icon: <SquareMinus className="size-3.5" />, title: "从选区减去 (Alt)" },
                                            ] as const).map((item) => (
                                                <Tooltip key={item.key} title={item.title}>
                                                    <button type="button" aria-label={item.title} aria-pressed={selectMode === item.key}
                                                        className={`grid size-6 place-items-center rounded transition ${selectMode === item.key ? "bg-blue-500 text-white" : "hover:bg-black/5 dark:hover:bg-white/10"}`}
                                                        onClick={() => { selectModeRef.current = item.key; setSelectMode(item.key); }}>
                                                        {item.icon}
                                                    </button>
                                                </Tooltip>
                                            ))}
                                        </div>
                                        <span className="h-5 w-px bg-black/10 dark:bg-white/10" />
                                        <div className="flex items-center gap-2">
                                            <span className="opacity-70">容差</span>
                                            <Slider className="w-48" min={2} max={100} value={tolerance} onChange={setTolerance} tooltip={{ formatter: (v) => `${v}` }} />
                                            <span className="w-6 text-right tabular-nums opacity-70">{tolerance}</span>
                                        </div>
                                        {tool === "quick" ? (
                                            <div className="flex items-center gap-2">
                                                <span className="opacity-70">笔刷</span>
                                                <Slider className="w-48" min={8} max={120} value={quickRadius} onChange={setQuickRadius} tooltip={{ formatter: (v) => `${v}` }} />
                                                <span className="w-7 text-right tabular-nums opacity-70">{quickRadius}</span>
                                            </div>
                                        ) : null}
                                    </div>
                                ) : null}
                                <div className="flex flex-wrap items-center gap-2">
                                    {tool !== "wand" && tool !== "quick" && tool !== "object" ? <>
                                        <input type="color" value={pickedColor} onChange={(e) => setPickedColor(e.target.value)} className="size-7 cursor-pointer rounded border border-black/10 bg-transparent p-0.5 dark:border-white/10" title="填充颜色" />
                                        <span className="font-mono tabular-nums">rgb({hexToRgb(pickedColor)})</span>
                                        <span className="mx-1 h-5 w-px bg-black/10 dark:bg-white/10" />
                                    </> : null}
                                    <Button size="small" icon={<Copy className="size-3.5" />} onClick={() => void copySelection()} disabled={!selection}>复制选区</Button>
                                    <Button size="small" icon={<Eye className="size-3.5" />} onClick={() => void addMask()} disabled={!selection}>添加蒙版</Button>
                                    <Button size="small" icon={<Trash2 className="size-3.5" />} onClick={() => void applySelection("delete")} disabled={!selection}>删除选区</Button>
                                    <Button size="small" icon={<PaintBucket className="size-3.5" />} onClick={() => void applySelection("fill")} disabled={!selection}>填充选区</Button>
                                    <span className="opacity-45">{tool === "picker" ? "点击图片取色，显示 RGB" : tool === "fill" ? "框选后填充" : tool === "wand" ? "点击选取同色区域；Shift 加选 / Alt 减选" : tool === "quick" ? "按住拖动画笔涂抹，实时生成选区；Shift 加选 / Alt 减选" : tool === "object" ? "点击对象智能抠出；Shift 加选 / Alt 减选" : "拖拽框选 / 套索绘制"}</span>
                                </div>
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

                        {tool === "eraser" ? (
                            <div className="rounded-lg border border-black/10 px-3 py-2 dark:border-white/10">
                                <div className="mb-1 flex items-center justify-between text-xs"><span className="opacity-70">笔刷大小</span><span className="font-medium tabular-nums">{brushSize}px</span></div>
                                <Slider min={8} max={400} value={brushSize} onChange={setBrushSize} />
                            </div>
                        ) : null}

                        {/* 区域4：调色 + 选中图层控制（紧凑） */}
                        <div className="rounded-lg border border-black/10 p-2.5 dark:border-white/10">
                            <div className="mb-1.5 text-xs font-semibold">调色（整图）</div>
                            <div className="mb-2 grid grid-cols-4 gap-1">
                                {Object.entries(colorPresets).map(([label, preset]) => (
                                    <Button key={label} size="small" onClick={() => { pushHistory(); setAdjust(preset); }}>{label}</Button>
                                ))}
                            </div>
                            <div className="space-y-1">
                                {(["brightness", "contrast", "saturate", "temperature"] as const).map((key) => (
                                    <div key={key} className="flex items-center gap-2">
                                        <span className="w-12 shrink-0 text-xs opacity-70">{{ brightness: "亮度", contrast: "对比度", saturate: "饱和度", temperature: "色温" }[key]}</span>
                                        <Slider className="min-w-0 flex-1" min={key === "temperature" ? -100 : 0} max={key === "temperature" ? 100 : 200} value={adjust[key]} onChange={(value) => setAdjust((prev) => ({ ...prev, [key]: value }))} onChangeComplete={pushHistory} />
                                        <InputNumber size="small" className="w-12 shrink-0" min={key === "temperature" ? -100 : 0} max={key === "temperature" ? 100 : 200} value={adjust[key]} onChange={(value) => setAdjust((prev) => ({ ...prev, [key]: value ?? 0 }))} />
                                    </div>
                                ))}
                            </div>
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
                                        <button className={iconButton} title="复制图层" onClick={(event) => { event.stopPropagation(); duplicateLayer(layer.id); }}><Copy className="size-3" /></button>
                                        <button className={iconButton} title="上移" onClick={(event) => { event.stopPropagation(); moveLayer(layer.id, 1); }}><ArrowUp className="size-3" /></button>
                                        <button className={iconButton} title="下移" onClick={(event) => { event.stopPropagation(); moveLayer(layer.id, -1); }}><ArrowDown className="size-3" /></button>
                                        <button className={iconButton} title={layer.visible ? "隐藏" : "显示"} onClick={(event) => { event.stopPropagation(); updateLayer(layer.id, { visible: !layer.visible }); }}>{layer.visible ? <Eye className="size-3" /> : <EyeOff className="size-3" />}</button>
                                        {layer.id !== "layer-base" ? <button className={`${iconButton} text-red-500`} title="删除图层" onClick={(event) => { event.stopPropagation(); pushHistory(); setLayers((prev) => prev.filter((item) => item.id !== layer.id)); if (selectedId === layer.id) setSelectedId("layer-base"); }}><Trash2 className="size-3" /></button> : null}
                                    </div>
                                ))}
                            </div>
                            <div className="mt-auto flex justify-end gap-2 pt-3">
                                <Button size="small" type="primary" icon={<ImagePlus className="size-4" />} onClick={() => void saveCurrent()} loading={submitting}>保存并添加至画布</Button>
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            {/* 查看大图 */}
            <Modal open={viewLarge} onCancel={() => setViewLarge(false)} footer={null} width="90vw" centered title={selected ? `查看大图 · ${selected.title}` : "查看大图 · 合成图"}>
                {largeSrc ? <img src={largeSrc} alt="预览" className="mx-auto max-h-[80vh] max-w-full object-contain" /> : null}
            </Modal>
        </>
    );
});

// 外层薄壳：只订阅 open 并渲染 Modal。切换显示时 <PixelEditorContent/> 的 element 引用稳定，
// memo 会跳过整个编辑内容（35 个控件）的重渲染，点击响应不再受内容体量影响。
export const CanvasPixelEditorDialog = memo(function CanvasPixelEditorDialog({ onClose, onConfirm }: {
    onClose: () => void;
    onConfirm: (imageId: string, payload: PixelEditorConfirmPayload) => void;
}) {
    const open = usePixelEditorStore((s) => s.open);
    const closeRef = useRef<() => void>(() => onClose());
    return (
        <Modal title={null} open={open} onCancel={() => closeRef.current()} footer={null} width={1600} transitionName="" styles={{ body: { paddingTop: 12 }, close: { top: 14, right: 14, zIndex: 2 } }} centered forceRender>
            <PixelEditorContent onClose={onClose} onConfirm={onConfirm} closeRef={closeRef} />
        </Modal>
    );
});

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
