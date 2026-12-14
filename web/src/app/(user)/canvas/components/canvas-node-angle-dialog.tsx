"use client";

import { useEffect, useRef, useState } from "react";
import { Button, Input, Segmented, Select, Slider } from "antd";
import { CheckCircle2, Grid3X3, Orbit, Plus, RotateCcw, WandSparkles, X } from "lucide-react";
import type { CanvasTheme } from "@/lib/canvas-theme";
import { getProxyUrl } from "@/services/image-storage";
import type { CanvasDirectorPanorama } from "../types";

export type CanvasImageAngleParams = {
    horizontalAngle: number;
    pitchAngle: number;
    cameraDistance: number;
    wideAngle: boolean;
};
export type ProductSource = Pick<CanvasDirectorPanorama, "sourceNodeId" | "fileName" | "imageUrl">;
export type ProductShot = { source: ProductSource; views: string[]; instructions: string; quality: string; size: string; signal: AbortSignal };

const initial = { horizontalAngle: 0, pitchAngle: 0, cameraDistance: 5, wideAngle: false };
const presets = [
    ["左前 45°", "向左 45°", -45, 0], ["顶视图", "向上 90°", 0, 90], ["右前 45°", "向右 45°", 45, 0],
    ["左视图", "向左 90°", -90, 0], ["右视图", "向右 90°", 90, 0],
    ["正视图", "保持原角度", 0, 0], ["底视图", "向下 90°", 0, -90], ["背视图", "反向 180°", 180, 0],
] as const;

function CameraSample({ yaw, pitch }: { yaw: number; pitch: number }) {
    const side = Math.abs(yaw) === 90;
    const angled = Math.abs(yaw) === 45;
    return <svg aria-hidden viewBox="0 0 120 84" className="min-h-0 w-full max-w-36 flex-1" fill="#254640">
        <g transform={yaw > 0 ? "translate(120 0) scale(-1 1)" : undefined}>
            {pitch ? <g transform={pitch < 0 ? "translate(0 84) scale(1 -1)" : undefined}>
                <rect x="18" y="13" width="84" height="34" rx="6" fill={pitch > 0 ? "#a6bfba" : "#254640"}/>
                <rect x="39" y="47" width="42" height="24" rx="4"/><path d="M39 64h42" stroke="#76938e" strokeWidth="4"/>
                {pitch > 0 ? <><circle cx="34" cy="30" r="9"/><circle cx="86" cy="30" r="7" fill="#d78343"/></> : <circle cx="60" cy="30" r="6" fill="#a6bfba"/>}
            </g> : side ? <><rect x="33" y="16" width="33" height="55" rx="5" fill="#507e74"/><rect x="66" y="25" width="23" height="42" rx="4"/><path d="M33 24h33" stroke="#a6bfba" strokeWidth="12"/></> : <>
                {angled && <path d="M15 22L41 15V71L15 65Z"/>}
                <g transform={angled ? "translate(26 0) scale(.76 1)" : undefined}>
                    <rect x="18" y="15" width="84" height="56" rx="5" fill="#45796d"/><path d="M18 22h84" stroke="#b2c9c5" strokeWidth="13"/>
                    <rect x="25" y="10" width="15" height="6" rx="2"/>
                    {yaw === 180 ? <><rect x="40" y="24" width="56" height="40" rx="3"/><rect x="45" y="29" width="46" height="30" fill="#91aca8"/><circle cx="29" cy="45" r="6"/></> : <>
                        {angled && <rect x="60" y="23" width="26" height="44"/>}
                        <circle cx={angled ? 83 : 60} cy="45" r="21" stroke="#73928e" strokeWidth="4"/><circle cx={angled ? 83 : 60} cy="45" r="13" fill="#132931"/><circle cx={angled ? 78 : 55} cy="40" r="4" fill="#b2c9c5"/>
                    </>}
                </g>
            </>}
        </g>
    </svg>;
}

function createStudio(three: typeof import("three"), canvas: HTMLCanvasElement) {
    const renderer = new three.WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer.setSize(960, 640, false);
    const scene = new three.Scene();
    const camera = new three.PerspectiveCamera(32, 1.5, 0.1, 30);
    const light = new three.DirectionalLight(0xffffff, 2);
    light.position.set(-3, 5, 4);
    scene.add(new three.HemisphereLight(0xffffff, 0x8796ad, 2), light);
    const meshes = new three.Group();
    scene.add(meshes);
    function part(shape: import("three").BufferGeometry, color: number, left: number, up: number, front: number) {
        const mesh = new three.Mesh(shape, new three.MeshStandardMaterial({ color }));
        mesh.position.set(left, up, front);
        meshes.add(mesh);
        return mesh;
    }
    part(new three.BoxGeometry(2, 1.24, .76), 0x376d63, 0, 0, 0);
    part(new three.BoxGeometry(2.01, .32, .77), 0xbacac9, 0, .47, 0);
    part(new three.BoxGeometry(1.4, .88, .09), 0x23383d, .16, 0, -.4);
    part(new three.BoxGeometry(1.25, .74, .05), 0x809fa1, .16, 0, -.45);
    part(new three.CylinderGeometry(.16, .16, .1, 32), 0xe89951, .68, .66, 0);
    part(new three.CylinderGeometry(.2, .2, .1, 32), 0x23383d, -.65, .66, 0);
    for (const [radius, depth, front, color] of [[.52, .5, .6, 0x23383d], [.49, .12, .85, 0x658382], [.42, .1, .94, 0x122532], [.27, .06, 1, 0x345669]]) {
        part(new three.CylinderGeometry(radius, radius, depth, 48), color, 0, -.04, front).rotation.x = Math.PI / 2;
    }
    return {
        render(params: CanvasImageAngleParams) {
            camera.fov = params.wideAngle ? 48 : 32;
            camera.updateProjectionMatrix();
            camera.position.setFromSphericalCoords(params.cameraDistance, three.MathUtils.degToRad(90 - params.pitchAngle), three.MathUtils.degToRad(params.horizontalAngle));
            camera.lookAt(0, 0, 0);
            renderer.render(scene, camera);
        },
        dispose() {
            for (const mesh of meshes.children) if (mesh instanceof three.Mesh) {
                mesh.geometry.dispose();
                mesh.material.dispose();
            }
            renderer.dispose();
        },
    };
}

function FreeCamera({ params, change }: { params: CanvasImageAngleParams; change: (value: CanvasImageAngleParams) => void }) {
    const canvas = useRef<HTMLCanvasElement>(null);
    const drag = useRef<{ left: number; top: number; start: CanvasImageAngleParams } | null>(null);
    const frame = useRef(0);
    const [studio, setStudio] = useState<ReturnType<typeof createStudio>>();
    const [error, setError] = useState(false);
    useEffect(() => {
        let disposed = false;
        let view: ReturnType<typeof createStudio> | undefined;
        import("three").then((three) => {
            if (disposed || !canvas.current) return;
            view = createStudio(three, canvas.current);
            setStudio(view);
        }).catch(() => setError(true));
        return () => {
            disposed = true;
            cancelAnimationFrame(frame.current);
            view?.dispose();
        };
    }, []);
    useEffect(() => { studio?.render(params); }, [studio, params]);
    return <div className="relative grid min-h-48 flex-1 place-items-center">
        <canvas ref={canvas} aria-label="自由机位示意" title="拖动环绕取景" className="absolute size-full cursor-grab touch-none object-contain active:cursor-grabbing"
            onPointerDown={(event) => {
                if (event.button !== 0 || !event.isPrimary) return;
                event.currentTarget.setPointerCapture(event.pointerId);
                drag.current = { left: event.clientX, top: event.clientY, start: params };
            }}
            onLostPointerCapture={() => { drag.current = null; }}
            onPointerMove={(event) => {
                const dragState = drag.current;
                if (!dragState || !event.isPrimary) return;
                const { left, top, start } = dragState;
                const yaw = Math.round(start.horizontalAngle + (left - event.clientX) * .5);
                const pitch = Math.round(start.pitchAngle + (event.clientY - top) * .5);
                cancelAnimationFrame(frame.current);
                frame.current = requestAnimationFrame(() => change({ ...start, horizontalAngle: ((yaw % 360 + 540) % 360) - 180, pitchAngle: Math.max(-90, Math.min(90, pitch)) }));
            }} />
        {!studio && <span>{error ? "无法加载 3D 示意，可用下方控件设置角度" : "正在加载机位…"}</span>}
    </div>;
}

export default function ProductStudio({ products, theme, onGenerate }: {
    products: ProductSource[];
    theme: CanvasTheme;
    onGenerate: (shot: ProductShot) => Promise<void>;
}) {
    const [sourceId, setSourceId] = useState(products[0]?.sourceNodeId);
    const source = products.find((item) => item.sourceNodeId === sourceId);
    const [free, setFree] = useState(false);
    const [relative, setRelative] = useState(false);
    const [front, setFront] = useState("");
    const [extra, setExtra] = useState("");
    const [background, setBackground] = useState("保留原场景");
    const [subject, setSubject] = useState("全部内容");
    const [quality, setQuality] = useState("auto");
    const [size, setSize] = useState("auto");
    const [selected, setSelected] = useState([5]);
    const [params, setParams] = useState(initial);
    const [saved, setSaved] = useState<CanvasImageAngleParams[]>([]);
    const [error, setError] = useState("");
    const [busy, setBusy] = useState(false);
    const pending = useRef<AbortController | null>(null);
    useEffect(() => () => pending.current?.abort(), [source?.imageUrl]);
    const label = (index: number) => presets[index][relative ? 1 : 0];
    const yawOf = (shot: CanvasImageAngleParams) => shot.horizontalAngle === -180 ? 180 : shot.horizontalAngle;
    const duplicate = saved.some(item => yawOf(item) === yawOf(params) && item.pitchAngle === params.pitchAngle && item.cameraDistance === params.cameraDistance && item.wideAngle === params.wideAngle);
    const describe = (shot: CanvasImageAngleParams) => {
        const index = presets.findIndex(([, , yaw, pitch]) => yawOf(shot) === yaw && shot.pitchAngle === pitch);
        const angle = index < 0 ? `水平${yawOf(shot)}°，俯仰${shot.pitchAngle}°` : label(index);
        return `${angle} · 距离 ${shot.cameraDistance} · ${shot.wideAngle ? "广角" : "标准"}`;
    };
    const views = free ? (saved.length ? saved : [params]).map(describe) : selected.map(label);
    const controls = [["水平角度", "horizontalAngle", -180, 180, 1], ["俯仰角度", "pitchAngle", -90, 90, 1], ["镜头距离", "cameraDistance", 3, 9, .1]] as const;
    async function generate() {
        if (!source || !views.length || pending.current) return;
        const controller = new AbortController();
        pending.current = controller;
        setBusy(true);
        setError("");
        const basis = relative ? "以原图拍摄方向为水平和俯仰零点，不自动转正" : `以产品实际正面平视为零点，校正原图的斜拍角度。${front.trim() ? `正面特征：${front}` : "根据产品结构判断正面"}`;
        try {
            const framing = size === "auto" ? "保持原图画幅比例" : `画幅比例 ${size}`;
            await onGenerate({ source, views, quality, size, instructions: `${basis}。水平正值为相机向右，俯仰正值为从上方俯拍，距离5为正常构图，数值越小越近。${framing}，${background}，${subject}。${extra}`, signal: controller.signal });
        } catch (reason) {
            if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "生成失败，请重试");
        } finally {
            pending.current = null;
            setBusy(false);
        }
    }
    return <div className="grid min-h-0 flex-1 overflow-y-auto @min-[760px]:grid-cols-[minmax(0,1fr)_320px] @min-[760px]:grid-rows-1" style={{ color: theme.node.text }}>
        <div className="flex min-w-0 flex-col gap-3 overflow-y-auto p-3 @min-[760px]:p-5" style={{ background: theme.canvas.background }}>
            <Segmented className="mx-auto" value={free ? "free" : "multi"} onChange={value => setFree(value === "free")} options={[
                { value: "multi", label: "多视图生成", icon: <Grid3X3 className="inline" size={15}/> }, { value: "free", label: "自由机位", icon: <Orbit className="inline" size={15}/> },
            ]}/>
            {free ? <>
                <FreeCamera params={params} change={setParams}/>
                <div className="mx-auto flex w-full max-w-2xl flex-col gap-3">
                    <div className="flex flex-wrap justify-center gap-1">{presets.map(([, , horizontalAngle, pitchAngle], index) => <Button size="small" key={index} type={yawOf(params) === horizontalAngle && params.pitchAngle === pitchAngle ? "primary" : "default"} onClick={() => setParams({ ...params, horizontalAngle, pitchAngle })}>{label(index)}</Button>)}</div>
                    {controls.map(([name, key, min, max, step]) => <div key={key} className="grid grid-cols-[auto_1fr_44px] items-center gap-3 text-xs">
                        {name}<Slider style={{ marginBlock: 0 }} ariaLabelForHandle={name} min={min} max={max} step={step} value={params[key]} onChange={value => setParams({ ...params, [key]: value })}/><output className="text-right tabular-nums">{params[key]}{step === 1 && "°"}</output>
                    </div>)}
                    <div className="flex flex-wrap items-center justify-between gap-1">
                        <Segmented size="small" options={["标准镜头", "广角镜头"]} value={params.wideAngle ? "广角镜头" : "标准镜头"} onChange={value => setParams({ ...params, wideAngle: value === "广角镜头" })}/>
                        <Button size="small" type="text" title="重置机位" aria-label="重置机位" icon={<RotateCcw size={15}/>} onClick={() => setParams(initial)}/>
                        <Button size="small" icon={<Plus size={15}/>} disabled={saved.length >= 8 || duplicate} onClick={() => setSaved([...saved, params])}>添加机位</Button>
                    </div>
                </div>
            </> : <>
                <div className="flex flex-wrap justify-center gap-2">{Object.entries({ 四面图: [5, 7, 3, 4], 六面图: [5, 7, 3, 4, 1, 6], 全选: presets.map((_, index) => index), 清空: [] }).map(([name, group]) => <Button key={name} size="small" type="text" onClick={() => setSelected(group)}>{name}</Button>)}</div>
                <div className="mx-auto grid min-h-72 w-full max-w-3xl flex-1 grid-cols-3 grid-rows-3 gap-2 @min-[760px]:gap-4">
                    {source && <img src={getProxyUrl(source.imageUrl)} alt="产品原图" className="col-start-2 row-start-2 size-full min-h-0 rounded-lg object-contain"/>}
                    {presets.map(([, , yaw, pitch], index) => {
                        const active = selected.includes(index);
                        return <button key={index} aria-pressed={active} className="relative flex min-h-0 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border p-2 text-xs hover:brightness-95" style={{ background: active ? theme.toolbar.activeBg : theme.node.panel, borderColor: active ? theme.node.activeStroke : theme.node.stroke }} onClick={() => setSelected(active ? selected.filter(value => value !== index) : [...selected, index])}>
                            {active && <CheckCircle2 className="absolute top-1 right-1" size={16} color={theme.node.activeStroke}/>}
                            <CameraSample yaw={yaw} pitch={pitch}/>{label(index)}
                        </button>;
                    })}
                </div>
            </>}
            <div className="text-center text-xs" style={{ color: theme.node.muted }}>机位示意 · 镜头面为正面，屏幕面为背面</div>
        </div>
        <div className="flex min-h-0 flex-col">
            <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-5 py-4">
                <div className="flex items-center gap-2">
                    {source && <img className="size-10 rounded object-contain" alt="原图" src={getProxyUrl(source.imageUrl)}/>}
                    {products.length > 1 || !source ? <select className="min-w-0 flex-1 truncate" aria-label="产品原图" value={source?.sourceNodeId || ""} onChange={event => { setSourceId(event.target.value); setFront(""); }}>
                        {!source && <option disabled value="">选择原图</option>}
                        {products.map(item => <option key={item.sourceNodeId} value={item.sourceNodeId}>{item.fileName}</option>)}
                    </select> : <span className="truncate">{source.fileName}</span>}
                </div>
                <div className="space-y-2">视角基准
                    <Segmented block options={["产品正面", "原图视角"]} value={relative ? "原图视角" : "产品正面"} onChange={value => setRelative(value === "原图视角")}/>
                    <p className="text-xs leading-5" style={{ color: theme.node.muted }}>{relative ? "以当前拍摄方向为 0°，原图斜拍也不转正。" : "以产品本身为准。生成时 AI 才判断正面，斜拍图会尝试转正。"}</p>
                    {!relative && <Input aria-label="正面特征" placeholder="选填，例如：带抽屉的一面是正面" value={front} onChange={event => setFront(event.target.value)}/>}
                </div>
                {free && saved.length > 0 && <div className="space-y-1 text-xs">仅生成已添加机位（{saved.length}/8）{saved.map((item, index) => <div className="flex items-center justify-between" key={index}>{describe(item)}<Button type="text" size="small" aria-label={`移除机位 ${index + 1}`} icon={<X size={14}/>} onClick={() => setSaved(saved.filter(value => value !== item))}/></div>)}</div>}
                <div>画质<Segmented block options={[{ label: "自动", value: "auto" }, { label: "1K", value: "low" }, { label: "2K", value: "medium" }, { label: "4K", value: "high" }]} value={quality} onChange={setQuality}/></div>
                <div className="flex items-center justify-between">画面比例<Select aria-label="画面比例" className="w-36" value={size} onChange={setSize} options={["auto", "1:1", "4:3", "3:4", "16:9", "9:16"].map(value => ({ value, label: value === "auto" ? "跟随原图" : value }))}/></div>
                <div>背景<Segmented block options={["保留原场景", "纯白背景", "自定义"]} value={background} onChange={setBackground}/></div>
                <div>主体保留<Segmented block options={["全部内容", "仅产品主体"]} value={subject} onChange={setSubject}/></div>
                <label className="flex min-h-28 flex-1 flex-col gap-2">补充要求<Input.TextArea style={{ flex: 1, resize: "none" }} placeholder={background === "自定义" ? "描述需要的背景" : "选填，例如：保持金属支架层数不变"} value={extra} onChange={event => setExtra(event.target.value)}/></label>
            </div>
            <div className="shrink-0 space-y-2 px-5 py-3">
                <div className="text-xs leading-5" role="status" style={{ color: theme.node.muted }}>{error || "沿用画布模型 · 不可见的细节由 AI 推测"}</div>
                <Button block type="primary" size="large" loading={busy} disabled={!source || !views.length || (background === "自定义" && !extra.trim())} icon={<WandSparkles size={17}/>} onClick={generate}>AI 生成 {views.length} 张</Button>
            </div>
        </div>
    </div>;
}
