"use client";

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Button, Input, Modal, Select, Slider, Switch } from "antd";
import { Brush, Eraser, Play, RotateCcw, X } from "lucide-react";

import { readImageMeta } from "@/lib/image-utils";
import type { WorkflowSummary } from "@/lib/workflow-channel";

const defaultBrushSize = 100;
const maskFillColor = "rgba(37, 99, 235, .38)";
const ratioOptions = ["1:1", "4:3", "3:4", "16:9", "9:16", "3:2", "2:3"].map((value) => ({ label: value, value }));

type DrawMode = "paint" | "erase";

export function CanvasLocalWorkflowDialog({
    open,
    workflow,
    dataUrl,
    initialPrompt,
    initialSize,
    onClose,
    onRun,
}: {
    open: boolean;
    workflow: WorkflowSummary | null;
    dataUrl: string;
    initialPrompt: string;
    initialSize?: string;
    onClose: () => void;
    onRun: (payload: { prompt: string; maskDataUrl?: string; size?: string; fieldValues?: Record<string, unknown> }) => void;
}) {
    const maskCanvasRef = useRef<HTMLCanvasElement>(null);
    const previewCanvasRef = useRef<HTMLCanvasElement>(null);
    const drawingRef = useRef<{ active: boolean; last: { x: number; y: number } | null }>({ active: false, last: null });
    const [image, setImage] = useState<{ width: number; height: number } | null>(null);
    const [prompt, setPrompt] = useState("");
    const [brushSize, setBrushSize] = useState(defaultBrushSize);
    const [mode, setMode] = useState<DrawMode>("paint");
    const [painted, setPainted] = useState(false);
    const [size, setSize] = useState("1:1");
    const [scale, setScale] = useState<number | string>(2);
    const [toggle, setToggle] = useState(true);
    const [error, setError] = useState("");

    const inputs = workflow?.inputs;
    const scaleOptions = inputs?.scale?.options || [];
    const showPrompt = Boolean(inputs?.prompt);
    const showMask = Boolean(inputs?.mask);
    const showSize = Boolean(inputs?.aspectRatio);
    const showScale = Boolean(inputs?.scale);
    const promptRequired = Boolean(inputs?.promptRequired);
    const maskRequired = Boolean(inputs?.maskRequired);

    useEffect(() => {
        if (!open) return;
        setPrompt(initialPrompt);
        setBrushSize(defaultBrushSize);
        setMode("paint");
        setPainted(false);
        setError("");
        setSize(initialSize && ratioOptions.some((option) => option.value === initialSize) ? initialSize : "1:1");
        const nextScale = workflow?.inputs?.scale;
        const options = nextScale?.options || [];
        const defaultText = String(nextScale?.default ?? 2);
        const matched = options.find((option) => option === defaultText || option === `x${defaultText}`);
        setScale(options.length ? (matched || options[0]) : String(nextScale?.default || 2));
        setToggle(workflow?.inputs?.toggle?.default ?? true);
        setImage(null);
        void readImageMeta(dataUrl).then(setImage);
    }, [dataUrl, initialPrompt, initialSize, open, workflow?.workflowId]);

    useEffect(() => {
        clearCanvas(maskCanvasRef.current);
        clearCanvas(previewCanvasRef.current);
        setPainted(false);
    }, [image, open, workflow?.workflowId]);

    const draw = (event: ReactPointerEvent<HTMLCanvasElement>) => {
        const point = readCanvasPoint(event.currentTarget, event.clientX, event.clientY);
        const maskCanvas = maskCanvasRef.current;
        const context = maskCanvas?.getContext("2d");
        if (!maskCanvas || !context) return;
        context.lineCap = "round";
        context.lineJoin = "round";
        context.lineWidth = brushSize;
        context.globalCompositeOperation = mode === "paint" ? "source-over" : "destination-out";
        context.strokeStyle = "#fff";
        context.fillStyle = "#fff";
        if (!drawingRef.current.last) drawMaskStroke(context, point, point, brushSize);
        else drawMaskStroke(context, drawingRef.current.last, point, brushSize);
        renderMaskPreview(maskCanvas, previewCanvasRef.current);
        drawingRef.current.last = point;
        if (mode === "paint") setError("");
    };

    const startDraw = (event: ReactPointerEvent<HTMLCanvasElement>) => {
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.setPointerCapture(event.pointerId);
        drawingRef.current = { active: true, last: null };
        draw(event);
    };

    const moveDraw = (event: ReactPointerEvent<HTMLCanvasElement>) => {
        if (!drawingRef.current.active) return;
        event.preventDefault();
        draw(event);
    };

    const stopDraw = () => {
        drawingRef.current = { active: false, last: null };
        setPainted(canvasHasPaint(maskCanvasRef.current));
    };

    const resetMask = () => {
        clearCanvas(maskCanvasRef.current);
        clearCanvas(previewCanvasRef.current);
        setPainted(false);
        setError("");
    };

    const submit = () => {
        const nextPrompt = prompt.trim();
        if (promptRequired && !nextPrompt) return setError("请填写提示词");
        if (maskRequired && !painted) return setError("请先涂抹要处理的区域");
        let maskDataUrl: string | undefined;
        if (showMask && painted && maskCanvasRef.current) maskDataUrl = buildMaskDataUrl(maskCanvasRef.current);
        const fieldValues: Record<string, unknown> = {};
        if (inputs?.scale) fieldValues[`field:${inputs.scale.nodeId}:${inputs.scale.fieldName}`] = scale;
        if (inputs?.toggle) fieldValues[`field:${inputs.toggle.nodeId}:${inputs.toggle.fieldName}`] = toggle;
        onRun({ prompt: nextPrompt, maskDataUrl, size: showSize ? size : undefined, fieldValues: Object.keys(fieldValues).length ? fieldValues : undefined });
    };

    const title = workflow ? `AI本地模型 · ${workflow.shortName || workflow.title || workflow.workflowId}` : "AI本地模型";

    return (
        <Modal title={title} open={open && Boolean(workflow)} onCancel={onClose} footer={null} width={showMask ? 940 : 560} centered destroyOnHidden>
            <div className={showMask ? "grid gap-5 lg:grid-cols-[minmax(340px,1fr)_320px]" : "space-y-4"}>
                {showMask ? (
                    <div className="flex min-h-[300px] items-center justify-center rounded-xl border border-black/10 bg-transparent p-0 dark:border-white/10">
                        <div className="relative inline-block max-w-full overflow-hidden rounded-lg bg-transparent select-none">
                            <img src={dataUrl} alt="" className="block max-h-[62vh] max-w-full bg-transparent" draggable={false} />
                            {image ? (
                                <>
                                    <canvas ref={maskCanvasRef} width={image.width} height={image.height} className="hidden" />
                                    <canvas
                                        ref={previewCanvasRef}
                                        width={image.width}
                                        height={image.height}
                                        className="absolute inset-0 h-full w-full cursor-crosshair touch-none"
                                        onPointerDown={startDraw}
                                        onPointerMove={moveDraw}
                                        onPointerUp={stopDraw}
                                        onPointerCancel={stopDraw}
                                    />
                                </>
                            ) : null}
                        </div>
                    </div>
                ) : null}

                <div className={showMask ? "flex min-h-[300px] flex-col gap-4" : "space-y-4"}>
                    <div className="text-xs opacity-60">将使用当前节点图片作为参考图</div>
                    {showPrompt ? (
                        <div className="space-y-2">
                            <div className="text-sm font-medium opacity-75">
                                提示词
                                {promptRequired ? (
                                    <span className="ml-0.5 text-[#ef4444]">*</span>
                                ) : (
                                    <span className="ml-1 text-xs font-normal opacity-60">（可选，留空使用工作流默认提示词）</span>
                                )}
                            </div>
                            <Input.TextArea
                                rows={showMask ? 4 : 5}
                                value={prompt}
                                status={error && promptRequired && !prompt.trim() ? "error" : undefined}
                                placeholder="描述你想怎么处理这张图片"
                                onChange={(event) => {
                                    setPrompt(event.target.value);
                                    setError("");
                                }}
                            />
                        </div>
                    ) : null}
                    {showSize ? (
                        <div className="space-y-2">
                            <div className="text-sm font-medium opacity-75">输出比例</div>
                            <Select className="w-full" value={size} options={ratioOptions} onChange={setSize} />
                        </div>
                    ) : null}
                    {showScale ? (
                        <div className="space-y-2">
                            <div className="text-sm font-medium opacity-75">放大倍数</div>
                            <Select
                                className="w-full"
                                value={scale}
                                options={scaleOptions.length ? scaleOptions.map((value) => ({ label: value, value })) : Array.from(new Set([2, 3, 4, Number(scale)])).sort((a, b) => a - b).map((value) => ({ label: `${value}x`, value: String(value) }))}
                                onChange={setScale}
                            />
                        </div>
                    ) : null}
                    {inputs?.toggle ? (
                        <div className="flex items-center justify-between gap-2">
                            <div className="min-w-0">
                                <div className="text-sm font-medium opacity-75">{inputs.toggle.label || "使用原图"}</div>
                                <div className="text-xs opacity-55">小于 1K 建议打开，大于 1K 建议关闭</div>
                            </div>
                            <Switch checked={toggle} onChange={setToggle} />
                        </div>
                    ) : null}
                    {showMask ? (
                        <>
                            <div>
                                <div className="text-sm font-medium opacity-75">
                                    涂抹区域
                                    {maskRequired ? <span className="ml-0.5 text-[#ef4444]">*</span> : null}
                                </div>
                                <div className="mt-1 text-xs opacity-60">{image ? `${image.width} x ${image.height}px · 用画笔涂抹要处理的区域` : "读取中"}</div>
                            </div>
                            <div className="grid grid-cols-2 gap-2">
                                <Button type={mode === "paint" ? "primary" : "default"} icon={<Brush className="size-4" />} onClick={() => setMode("paint")}>
                                    画笔
                                </Button>
                                <Button type={mode === "erase" ? "primary" : "default"} icon={<Eraser className="size-4" />} onClick={() => setMode("erase")}>
                                    擦除
                                </Button>
                            </div>
                            <div className="space-y-1">
                                <div className="flex items-center justify-between text-sm">
                                    <span className="font-medium opacity-75">笔刷大小</span>
                                    <span className="font-semibold">{brushSize}px</span>
                                </div>
                                <Slider min={8} max={160} step={2} value={brushSize} onChange={setBrushSize} />
                            </div>
                        </>
                    ) : null}
                    {error ? <div className="text-xs font-medium text-[#ef4444]">{error}</div> : null}
                    <div className="mt-auto flex items-center justify-between gap-2">
                        {showMask ? (
                            <Button icon={<RotateCcw className="size-4" />} onClick={resetMask}>
                                重置
                            </Button>
                        ) : (
                            <span />
                        )}
                        <div className="flex items-center gap-2">
                            <Button icon={<X className="size-4" />} onClick={onClose}>
                                取消
                            </Button>
                            <Button type="primary" icon={<Play className="size-4" />} onClick={submit}>
                                开始生成
                            </Button>
                        </div>
                    </div>
                </div>
            </div>
        </Modal>
    );
}

function readCanvasPoint(canvas: HTMLCanvasElement, clientX: number, clientY: number) {
    const rect = canvas.getBoundingClientRect();
    return {
        x: ((clientX - rect.left) / Math.max(1, rect.width)) * canvas.width,
        y: ((clientY - rect.top) / Math.max(1, rect.height)) * canvas.height,
    };
}

function clearCanvas(canvas: HTMLCanvasElement | null) {
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    context.clearRect(0, 0, canvas.width, canvas.height);
}

function drawMaskStroke(context: CanvasRenderingContext2D, from: { x: number; y: number }, to: { x: number; y: number }, size: number) {
    if (from.x === to.x && from.y === to.y) {
        context.beginPath();
        context.arc(to.x, to.y, size / 2, 0, Math.PI * 2);
        context.fill();
        return;
    }
    context.beginPath();
    context.moveTo(from.x, from.y);
    context.lineTo(to.x, to.y);
    context.stroke();
}

function canvasHasPaint(canvas: HTMLCanvasElement | null) {
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return false;
    const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
    for (let index = 3; index < data.length; index += 4) {
        if (data[index] > 0) return true;
    }
    return false;
}

function renderMaskPreview(maskCanvas: HTMLCanvasElement, previewCanvas: HTMLCanvasElement | null) {
    const context = previewCanvas?.getContext("2d");
    if (!previewCanvas || !context) return;
    context.clearRect(0, 0, previewCanvas.width, previewCanvas.height);
    context.fillStyle = maskFillColor;
    context.fillRect(0, 0, previewCanvas.width, previewCanvas.height);
    context.globalCompositeOperation = "destination-in";
    context.drawImage(maskCanvas, 0, 0);
    context.globalCompositeOperation = "source-over";
}

function buildMaskDataUrl(maskCanvas: HTMLCanvasElement) {
    const canvas = document.createElement("canvas");
    canvas.width = maskCanvas.width;
    canvas.height = maskCanvas.height;
    const context = canvas.getContext("2d");
    if (!context) return maskCanvas.toDataURL("image/png");
    context.fillStyle = "#000";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(maskCanvas, 0, 0);
    return canvas.toDataURL("image/png");
}
