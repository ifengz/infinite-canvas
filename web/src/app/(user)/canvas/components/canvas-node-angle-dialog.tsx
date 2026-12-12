"use client";

import { useEffect, useRef, useState } from "react";
import { Button, Segmented, Slider } from "antd";
import { Box, Cylinder, Orbit, RotateCcw, WandSparkles } from "lucide-react";
import type { CanvasTheme } from "@/lib/canvas-theme";
import { getProxyUrl } from "@/services/image-storage";
import type { CanvasDirectorPanorama } from "../types";

const THREE = require("three");

export type CanvasImageAngleParams = {
    horizontalAngle: number;
    pitchAngle: number;
    cameraDistance: number;
    wideAngle: boolean;
};

export type ProductSource = Pick<CanvasDirectorPanorama, "sourceNodeId" | "fileName" | "imageUrl">;
export type ProductShot = { source: ProductSource; params: CanvasImageAngleParams; guide: string; signal: AbortSignal };

const initialCamera: CanvasImageAngleParams = { horizontalAngle: 0, pitchAngle: 0, cameraDistance: 4.8, wideAngle: false };
const presets = [
    ["正面", 0, 0], ["左前 45°", -45, 0], ["右前 45°", 45, 0], ["侧面", 90, 0],
    ["背面", 180, 0], ["俯拍", 0, 65], ["仰拍", 0, -30], ["特写", 0, 0, 3],
] as const;

function createStudio(canvas: HTMLCanvasElement, image: HTMLImageElement, round: boolean) {
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer.setSize(900, 900, false);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 30);
    const light = new THREE.DirectionalLight(0xffffff, 2);
    light.position.set(-3, 5, 4);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x8796ad, 1.7), light);

    const scale = 2.2 / Math.max(image.naturalWidth, image.naturalHeight);
    const width = image.naturalWidth * scale;
    const height = image.naturalHeight * scale;
    const depth = Math.min(width, height) * 0.65;
    const body = new THREE.Mesh(
        round ? new THREE.CylinderGeometry(width / 2, width / 2, height, 64) : new THREE.BoxGeometry(width, height, depth),
        new THREE.MeshStandardMaterial({ color: 0xa9b6c7 }),
    );
    const texture = new THREE.Texture(image);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.needsUpdate = true;
    const face = new THREE.Mesh(
        round ? new THREE.CylinderGeometry(width / 2 + 0.003, width / 2 + 0.003, height, 64, 1, true, -Math.PI / 2, Math.PI) : new THREE.PlaneGeometry(width, height),
        new THREE.MeshBasicMaterial({ map: texture, transparent: true }),
    );
    if (!round) face.position.z = depth / 2 + 0.003;
    scene.add(body, face);

    function render(params: CanvasImageAngleParams) {
        camera.fov = params.wideAngle ? 58 : 40;
        camera.updateProjectionMatrix();
        camera.position.setFromSphericalCoords(params.cameraDistance, THREE.MathUtils.degToRad(90 - params.pitchAngle), THREE.MathUtils.degToRad(params.horizontalAngle));
        camera.lookAt(0, 0, 0);
        renderer.render(scene, camera);
    }

    return {
        render,
        capture(params: CanvasImageAngleParams) {
            if (renderer.getContext().isContextLost()) throw new Error("3D 视口已失效，请重新打开产品模式");
            renderer.setClearColor(0xf5f6f8, 1);
            try {
                render(params);
                return canvas.toDataURL("image/png");
            } finally {
                renderer.setClearAlpha(0);
                render(params);
            }
        },
        dispose() {
            texture.dispose();
            for (const mesh of [body, face]) {
                mesh.geometry.dispose();
                mesh.material.dispose();
            }
            renderer.dispose();
        },
    };
}

export default function ProductStudio({ products, theme, onGenerate }: {
    products: ProductSource[];
    theme: CanvasTheme;
    onGenerate: (shot: ProductShot) => Promise<void>;
}) {
    const [sourceId, setSourceId] = useState(products[0]?.sourceNodeId);
    const source = products.find((item) => item.sourceNodeId === sourceId);
    const [params, setParams] = useState(initialCamera);
    const [round, setRound] = useState(false);
    const [error, setError] = useState("");
    const [busy, setBusy] = useState(false);
    const [studio, setStudio] = useState<ReturnType<typeof createStudio> | null>(null);
    const canvas = useRef<HTMLCanvasElement>(null);
    const drag = useRef<{ left: number; top: number; yaw: number; pitch: number } | null>(null);
    const frame = useRef(0);
    const pending = useRef<AbortController | null>(null);

    useEffect(() => {
        setStudio(null);
        setError("");
        if (!source || !canvas.current) return;
        const target = canvas.current;
        const image = new Image();
        let view: ReturnType<typeof createStudio> | undefined;
        image.crossOrigin = "anonymous";
        image.onload = () => {
            try {
                view = createStudio(target, image, round);
                setStudio(view);
            } catch {
                setError("无法启动 3D 视口，请检查浏览器的硬件加速设置");
            }
        };
        image.onerror = () => setError("原图加载失败，请检查图片或重新导入");
        image.src = getProxyUrl(source.imageUrl);
        return () => {
            image.onload = image.onerror = null;
            cancelAnimationFrame(frame.current);
            pending.current?.abort();
            view?.dispose();
        };
    }, [source?.imageUrl, round]);

    useEffect(() => { studio?.render(params); }, [studio, params]);

    async function generate() {
        if (!source || !studio || pending.current) return;
        const controller = new AbortController();
        pending.current = controller;
        setBusy(true);
        setError("");
        try {
            await onGenerate({ source, params, guide: studio.capture(params), signal: controller.signal });
        } catch (reason) {
            if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "生成失败，请重试");
        } finally {
            pending.current = null;
            setBusy(false);
        }
    }

    const controls = [
        ["左右角度", "horizontalAngle", -180, 180, 1],
        ["俯仰角度", "pitchAngle", -89, 89, 1],
        ["镜头距离", "cameraDistance", 2.5, 9, 0.1],
    ] as const;

    return (
        <div className="grid min-h-0 flex-1 grid-rows-[minmax(168px,40%)_1fr] @min-[720px]:grid-cols-[1fr_304px] @min-[720px]:grid-rows-1">
            <div className="relative grid min-h-0 min-w-0 place-items-center overflow-hidden" style={{ background: theme.canvas.background }}>
                <canvas ref={canvas} aria-label="产品环绕取景" title="拖动环绕取景" className="absolute size-full cursor-grab touch-none object-contain active:cursor-grabbing"
                    onPointerDown={(event) => {
                        if (event.button !== 0 || !event.isPrimary) return;
                        event.currentTarget.setPointerCapture(event.pointerId);
                        drag.current = { left: event.clientX, top: event.clientY, yaw: params.horizontalAngle, pitch: params.pitchAngle };
                    }}
                    onLostPointerCapture={() => { drag.current = null; }}
                    onPointerMove={(event) => {
                        const start = drag.current;
                        if (!start || !event.isPrimary) return;
                        const yaw = Math.round(start.yaw + (start.left - event.clientX) * 0.5);
                        const pitch = Math.round(start.pitch + (event.clientY - start.top) * 0.5);
                        cancelAnimationFrame(frame.current);
                        frame.current = requestAnimationFrame(() => setParams((current) => ({ ...current, horizontalAngle: THREE.MathUtils.euclideanModulo(yaw + 180, 360) - 180, pitchAngle: Math.max(-89, Math.min(89, pitch)) })));
                    }} />
                <span className="pointer-events-none absolute top-3 left-4 flex items-center gap-2 text-xs" style={{ color: theme.node.muted }}><Orbit size={16} />构图示意</span>
                {!studio && <span className="relative text-sm">{!source ? "请选择产品原图" : error || "正在加载原图…"}</span>}
            </div>
            <div className="flex min-h-0 flex-col">
                <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-3">
                    <div className="flex items-center gap-3">
                        {source && <img className="size-12 shrink-0 rounded-md object-contain" src={getProxyUrl(source.imageUrl)} alt="产品原图" />}
                        <div className="min-w-0 flex-1">
                            <div className="mb-1 text-xs" style={{ color: theme.node.muted }}>产品原图</div>
                            {products.length > 1 || !source ? <select className="w-full truncate" aria-label="产品原图" value={source?.sourceNodeId || ""} onChange={(event) => setSourceId(event.target.value)}>
                                {!source && <option value="" disabled>选择原图</option>}
                                {products.map((item) => <option key={item.sourceNodeId} value={item.sourceNodeId}>{item.fileName}</option>)}
                            </select> : <div className="truncate font-medium" title={source.fileName}>{source.fileName}</div>}
                        </div>
                    </div>
                    <Segmented block value={round ? "round" : "box"} onChange={(value) => setRound(value === "round")} options={[
                        { value: "box", label: "方盒", icon: <Box className="inline" size={15} /> }, { value: "round", label: "圆柱", icon: <Cylinder className="inline" size={15} /> },
                    ]} />
                    <div>
                        <div className="mb-2 flex items-center justify-between font-medium">机位预设<Button type="text" size="small" title="重置机位" aria-label="重置机位" icon={<RotateCcw size={15} />} onClick={() => setParams(initialCamera)} /></div>
                        <div className="grid grid-cols-4 gap-1.5">
                            {presets.map(([name, horizontalAngle, pitchAngle, cameraDistance = initialCamera.cameraDistance]) => {
                                const active = horizontalAngle === params.horizontalAngle && pitchAngle === params.pitchAngle && cameraDistance === params.cameraDistance;
                                return <Button key={name} size="small" style={{ paddingInline: 0, fontSize: 12, height: 30 }} type={active ? "primary" : "default"} aria-pressed={active} onClick={() => setParams({ ...params, horizontalAngle, pitchAngle, cameraDistance })}>{name}</Button>;
                            })}
                        </div>
                    </div>
                    {controls.map(([label, key, min, max, step]) => <div key={key}>
                        <div className="flex justify-between text-xs"><span>{label}</span><output className="tabular-nums">{step === 1 ? `${params[key]}°` : params[key].toFixed(1)}</output></div>
                        <Slider ariaLabelForHandle={label} min={min} max={max} step={step} value={params[key]} onChange={(value) => setParams((current) => ({ ...current, [key]: value }))} />
                    </div>)}
                    <Segmented block value={params.wideAngle ? "wide" : "standard"} options={[{ label: "标准镜头", value: "standard" }, { label: "广角镜头", value: "wide" }]} onChange={(value) => setParams({ ...params, wideAngle: value === "wide" })} />
                </div>
                <div className="shrink-0 px-5 pt-2 pb-4">
                    <p className="mb-2 text-xs leading-5" style={{ color: theme.node.muted }}>{error && studio ? error : "原图 + 构图参考 · 1 张。原图不可见的细节由 AI 推测。"}</p>
                    <Button block type="primary" size="large" loading={busy} disabled={!source || !studio} icon={<WandSparkles size={17} />} onClick={generate}>AI 生成</Button>
                </div>
            </div>
        </div>
    );
}
